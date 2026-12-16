-- A conta da compradora nasce com a compra (plano v2.1, 01/12/2026).
-- A compra passa a valer só pelo número da conta (user_id), nunca pelo e-mail.
-- Pode rodar mais de uma vez. Na primeira, para se já houver compra: elas não têm conta conferida.

-- 1) Toda compra tem conta e número do pedido -----------------------------------------
DO $$
BEGIN
  LOCK TABLE public.program_access IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'public.program_access'::regclass AND attname = 'user_id' AND NOT attnotnull
  ) THEN
    IF EXISTS (SELECT 1 FROM public.program_access) THEN
      RAISE EXCEPTION 'Já existe compra gravada. Pare e analise antes de aplicar esta migração.';
    END IF;
    ALTER TABLE public.program_access
      ALTER COLUMN user_id SET NOT NULL,
      ALTER COLUMN order_ref SET NOT NULL,
      ADD CONSTRAINT program_access_order_ref_limpo
        CHECK (order_ref <> '' AND order_ref = regexp_replace(order_ref, '^\s+|\s+$', '', 'g'));
  END IF;
END $$;
-- compra cancelada não conta: o mesmo pedido pode ser liberado de novo no e-mail certo
CREATE UNIQUE INDEX IF NOT EXISTS uq_program_access_pedido ON public.program_access(order_ref) WHERE revoked_at IS NULL;

-- 2) Sai tudo o que ligava ou procurava a compra pelo e-mail ----------------------------
DROP FUNCTION IF EXISTS public.admin_release_access(text, text);

-- Compra que vale para a conta: só a ligada a ela.
CREATE OR REPLACE FUNCTION public.current_program_access(p_user_id uuid)
RETURNS SETOF public.program_access LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT a.* FROM program_access a
  WHERE a.user_id = p_user_id
  ORDER BY (a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > now())) DESC, a.created_at DESC, a.seq DESC
  LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public.accept_service_terms(p_version text, p_accept_service boolean, p_accept_health_data boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_term service_terms%ROWTYPE;
  v_access program_access%ROWTYPE;
  v_consent service_consents%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Entre na sua conta'; END IF;
  PERFORM public.lock_student(v_uid);
  IF p_accept_service IS NOT TRUE OR p_accept_health_data IS NOT TRUE THEN
    RAISE EXCEPTION 'É preciso aceitar o termo e autorizar o uso dos dados de saúde';
  END IF;
  SELECT * INTO v_term FROM service_terms WHERE is_current;
  IF v_term.version IS DISTINCT FROM p_version THEN
    RAISE EXCEPTION 'O termo tem uma versão mais nova. Atualize a página e leia de novo.';
  END IF;
  SELECT * INTO v_access FROM public.current_program_access(v_uid);
  IF v_access.id IS NULL OR NOT public.program_access_is_open(v_access.id) THEN
    RAISE EXCEPTION 'COMPRA_NAO_LIBERADA';
  END IF;
  INSERT INTO service_consents(user_id, account_email, kind, term_version, content_hash, accepted_service, accepted_health_data)
  VALUES (v_uid, (SELECT email FROM auth.users WHERE id = v_uid), 'accept', v_term.version, v_term.content_hash, true, true)
  RETURNING * INTO v_consent;
  RETURN jsonb_build_object('term_version', v_consent.term_version, 'accepted_at', v_consent.created_at);
END;
$function$;

CREATE OR REPLACE FUNCTION public.save_program_draft(
  p_user_id uuid, p_plan jsonb, p_input jsonb, p_rules_version text, p_model text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_check jsonb;
  v_access program_access%ROWTYPE;
  v_plan workout_plans%ROWTYPE;
  v_week int;
BEGIN
  PERFORM public.lock_student(p_user_id);
  v_check := public.program_generation_check(p_user_id);
  IF NOT (v_check ->> 'uses_program')::boolean THEN RAISE EXCEPTION 'COMPRA_NAO_LIBERADA'; END IF;
  IF NOT (v_check ->> 'allowed')::boolean THEN RAISE EXCEPTION '%', v_check ->> 'code'; END IF;

  IF jsonb_typeof(p_plan -> 'workouts') IS DISTINCT FROM 'array' OR jsonb_array_length(p_plan -> 'workouts') = 0 THEN
    RAISE EXCEPTION 'Plano inválido: sem treinos';
  END IF;
  FOR v_week IN 1..8 LOOP
    IF coalesce(btrim(p_plan -> 'progressionPlan' ->> ('week' || v_week)), '') = '' THEN
      RAISE EXCEPTION 'Plano inválido: falta a semana %', v_week;
    END IF;
  END LOOP;

  SELECT * INTO v_access FROM public.current_program_access(p_user_id);
  UPDATE workout_plans SET is_active = false WHERE user_id = p_user_id AND is_active;

  INSERT INTO workout_plans(user_id, plan_name, description, weekly_frequency, session_duration,
    periodization, plan_data, is_active, review_status, access_id)
  VALUES (p_user_id, coalesce(p_plan ->> 'planName', 'Treino de hipertrofia'), p_plan ->> 'description',
    coalesce((p_plan ->> 'weeklyFrequency')::int, jsonb_array_length(p_plan -> 'workouts')), coalesce(p_plan ->> 'sessionDuration', '60min'),
    p_plan ->> 'periodization', '{"workouts": []}'::jsonb, true, 'pending_review', v_access.id)
  RETURNING * INTO v_plan;

  INSERT INTO program_drafts(plan_id, access_id, plan_data, input, rules_version, model)
  VALUES (v_plan.id, v_access.id,
    jsonb_strip_nulls(jsonb_build_object(
      'workouts', p_plan -> 'workouts', 'weeklyVolume', p_plan -> 'weeklyVolume',
      'progressionPlan', p_plan -> 'progressionPlan', 'warnings', p_plan -> 'warnings',
      'motivationalMessage', p_plan -> 'motivationalMessage')),
    p_input, p_rules_version, p_model);

  RETURN jsonb_build_object('id', v_plan.id, 'review_status', v_plan.review_status, 'created_at', v_plan.created_at);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_program_buyers()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.require_trainer();
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'access_id', a.id, 'email', a.email, 'order_ref', a.order_ref, 'created_at', a.created_at,
      'delivered_at', a.delivered_at, 'expires_at', a.expires_at, 'revoked_at', a.revoked_at,
      'access_state', CASE
        WHEN a.revoked_at IS NOT NULL THEN 'revoked'
        WHEN a.expires_at IS NOT NULL AND a.expires_at <= now() THEN 'expired'
        WHEN a.delivered_at IS NOT NULL THEN 'active' ELSE 'released' END,
      'user_id', u.id, 'name', p.name,
      'email_confirmed', CASE WHEN u.id IS NOT NULL THEN u.email_confirmed_at IS NOT NULL END,
      'consent_ok', u.id IS NOT NULL AND public.current_consent_id(u.id) IS NOT NULL,
      'parq_state', CASE WHEN u.id IS NOT NULL THEN public.par_q_state(u.id) END,
      'parq_id', q.id, 'parq_answers', CASE WHEN q.any_yes THEN q.answers END,
      'clearance', (SELECT jsonb_build_object('decision', c.decision, 'note', c.note, 'decided_at', c.decided_at)
        FROM health_clearances c WHERE c.par_q_id = q.id ORDER BY c.decided_at DESC, c.seq DESC LIMIT 1),
      'plan', (SELECT jsonb_build_object('id', w.id, 'status', w.review_status, 'block', w.block, 'valid_until', w.block_valid_until)
        FROM workout_plans w WHERE w.access_id = a.id AND w.is_active ORDER BY w.created_at DESC LIMIT 1),
      'deletion_requested_at', (SELECT dr.requested_at FROM data_requests dr WHERE dr.user_id = u.id AND dr.resolved_at IS NULL)
    ) ORDER BY a.created_at DESC, a.seq DESC)
    FROM program_access a
    LEFT JOIN auth.users u ON u.id = a.user_id
    LEFT JOIN profiles p ON p.user_id = u.id
    LEFT JOIN LATERAL (
      SELECT * FROM par_q_responses pq WHERE pq.user_id = u.id ORDER BY pq.submitted_at DESC, pq.seq DESC LIMIT 1
    ) q ON true
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_delete_student(p_user_id uuid, p_email text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_email text;
BEGIN
  PERFORM public.require_trainer();
  IF public.has_role(p_user_id, 'admin'::app_role) THEN RAISE EXCEPTION 'Conta do treinador não pode ser apagada aqui'; END IF;
  PERFORM public.lock_student(p_user_id);
  SELECT lower(btrim(email)) INTO v_email FROM auth.users WHERE id = p_user_id;
  IF v_email IS NULL OR v_email <> lower(btrim(coalesce(p_email, ''))) THEN
    RAISE EXCEPTION 'O e-mail digitado não confere com o da conta';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM data_requests WHERE user_id = p_user_id AND resolved_at IS NULL) THEN
    -- dados do app já apagados numa tentativa anterior: falta só a conta de login, que a função apaga
    IF EXISTS (SELECT 1 FROM data_requests WHERE user_id = p_user_id AND resolved_by IS NOT NULL) THEN RETURN; END IF;
    RAISE EXCEPTION 'Não há pedido de exclusão desta conta';
  END IF;

  -- encerra só as compras ligadas a esta conta, nunca as de mesmo e-mail
  UPDATE program_access SET revoked_at = coalesce(revoked_at, now()), revoke_reason = coalesce(revoke_reason, 'conta excluída a pedido')
  WHERE user_id = p_user_id;
  DELETE FROM prescription_feedback WHERE user_id = p_user_id;
  DELETE FROM learning_context_logs WHERE user_id = p_user_id;
  DELETE FROM notifications WHERE user_id = p_user_id;
  DELETE FROM notification_preferences WHERE user_id = p_user_id;
  DELETE FROM push_subscriptions WHERE user_id = p_user_id;
  DELETE FROM rate_limits WHERE user_id = p_user_id;
  DELETE FROM subscriptions WHERE user_id = p_user_id;
  DELETE FROM workout_sessions WHERE user_id = p_user_id;
  DELETE FROM exercise_loads WHERE user_id = p_user_id;
  DELETE FROM workout_plans WHERE user_id = p_user_id;
  UPDATE data_requests SET resolved_at = now(), resolved_by = auth.uid() WHERE user_id = p_user_id AND resolved_at IS NULL;
  -- a conta de login (auth.users) é apagada em seguida pela função admin-delete-student, com a API de administração
END;
$function$;

-- 3) Liberação (só o servidor chama, pela função admin-release-student) -------------------
-- Acha a conta pelo e-mail e confere o pedido antes de o servidor criar uma conta. NULL = não há conta.
-- "delivery": conta criada pelo servidor (marca em app_metadata, que a pessoa não consegue gravar) e confirmada.
-- "blocked": conta antiga ou do treinador. A marca só identifica a conta; quem dá acesso é a compra.
CREATE OR REPLACE FUNCTION public.release_find_account(p_email text, p_order_ref text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_order text := regexp_replace(coalesce(p_order_ref, ''), '^\s+|\s+$', '', 'g');
  v_ids uuid[];
  v_result jsonb;
BEGIN
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Confira o e-mail da compra'; END IF;
  IF v_order = '' THEN RAISE EXCEPTION 'Informe o número do pedido da Kiwify'; END IF;

  SELECT array_agg(u.id) INTO v_ids FROM auth.users u WHERE lower(btrim(u.email)) = v_email;
  IF cardinality(v_ids) > 1 THEN
    RAISE EXCEPTION 'Há mais de uma conta com este e-mail. O caso precisa de análise.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM program_access a
    WHERE (a.email = v_email OR a.order_ref = v_order) AND public.program_access_is_open(a.id)
      AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = a.user_id)
  ) THEN
    RAISE EXCEPTION 'Há uma compra aberta sem conta. O caso precisa de análise.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM program_access a
    WHERE a.order_ref = v_order AND a.revoked_at IS NULL AND a.user_id IS DISTINCT FROM v_ids[1]
  ) THEN
    RAISE EXCEPTION 'Este pedido já foi usado em outra conta';
  END IF;

  SELECT jsonb_build_object(
    'user_id', u.id,
    'delivery', u.email_confirmed_at IS NOT NULL
      AND coalesce(u.raw_app_meta_data -> 'delivery_account_v1' = 'true'::jsonb, false),
    'blocked', public.has_role(u.id, 'admin'::app_role)
      OR EXISTS (SELECT 1 FROM legacy_accounts l WHERE l.user_id = u.id)
  ) INTO v_result
  FROM auth.users u WHERE u.id = v_ids[1];
  RETURN v_result;
END;
$function$;

-- Grava a compra já ligada à conta. Confere tudo de novo aqui, com a trava do pedido e depois a da conta.
CREATE OR REPLACE FUNCTION public.release_program_access(
  p_user_id uuid, p_email text, p_order_ref text, p_released_by uuid
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_order text := regexp_replace(coalesce(p_order_ref, ''), '^\s+|\s+$', '', 'g');
  v_account jsonb;
  v_row program_access%ROWTYPE;
BEGIN
  IF p_released_by IS NULL OR public.has_role(p_released_by, 'admin'::app_role) IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso restrito ao treinador';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pedido:' || v_order, 0));
  PERFORM public.lock_student(p_user_id);

  v_account := public.release_find_account(v_email, v_order);
  IF v_account IS NULL OR (v_account ->> 'user_id')::uuid IS DISTINCT FROM p_user_id
     OR NOT (v_account ->> 'delivery')::boolean OR (v_account ->> 'blocked')::boolean THEN
    RAISE EXCEPTION 'Este e-mail já tem uma conta que precisa de análise. Nada foi liberado.';
  END IF;
  -- pedido aberto, ou já atendido com o login ainda por apagar
  IF EXISTS (
    SELECT 1 FROM data_requests d
    WHERE d.user_id = p_user_id AND (d.resolved_at IS NULL OR d.resolved_by IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'Esta conta tem um pedido de exclusão. Conclua a exclusão antes de liberar.';
  END IF;

  SELECT * INTO v_row FROM program_access WHERE order_ref = v_order AND revoked_at IS NULL;
  IF FOUND THEN
    IF NOT public.program_access_is_open(v_row.id) THEN
      RAISE EXCEPTION 'O acesso deste pedido já terminou';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM program_access a WHERE a.user_id = p_user_id AND public.program_access_is_open(a.id)) THEN
      RAISE EXCEPTION 'Este e-mail já está liberado com outro pedido';
    END IF;
    INSERT INTO program_access(email, order_ref, user_id, released_by)
    VALUES (v_email, v_order, p_user_id, p_released_by)
    RETURNING * INTO v_row;
  END IF;
  RETURN jsonb_build_object('id', v_row.id, 'email', v_row.email);
END;
$function$;

-- As funções refeitas acima mantêm as permissões que já tinham.
REVOKE ALL ON FUNCTION public.release_find_account(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_program_access(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_find_account(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_program_access(uuid, text, text, uuid) TO service_role;
