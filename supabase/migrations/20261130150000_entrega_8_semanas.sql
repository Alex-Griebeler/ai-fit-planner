-- Entrega do Treino de Hipertrofia em 8 Semanas.
-- Vale para conta nova e para quem tiver compra liberada. As contas que já
-- existiam ficam na lista legacy_accounts e seguem como antes.

-- 1) Contas que já existiam (lista feita uma única vez) -----------------------
DO $$
BEGIN
  IF to_regclass('public.legacy_accounts') IS NULL THEN
    CREATE TABLE public.legacy_accounts (
      user_id uuid PRIMARY KEY,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    INSERT INTO public.legacy_accounts(user_id) SELECT id FROM auth.users;
  END IF;
END $$;

-- Premium grátis para conta nova: desligado. Assinaturas existentes não mudam.
UPDATE public.beta_premium_config SET is_active = false, ended_at = now(), updated_at = now()
WHERE id = 1 AND is_active;

-- 2) Tabelas ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trainer_credentials (
  user_id uuid PRIMARY KEY,
  full_name text NOT NULL,
  cref text NOT NULL
);
INSERT INTO public.trainer_credentials(user_id, full_name, cref)
SELECT r.user_id, 'Alex Fonseca Chaves Griebeler', '009091-G/DF'
FROM public.user_roles r
WHERE r.user_id = '52dc8c97-d467-4b6a-bb28-1872bea9436a' AND r.role = 'admin'
ON CONFLICT (user_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.service_terms (
  version text PRIMARY KEY,
  sections jsonb NOT NULL,
  privacy_sections jsonb NOT NULL,
  content_hash text NOT NULL,
  effective_at date NOT NULL,
  is_current boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX IF NOT EXISTS service_terms_one_current ON public.service_terms(is_current) WHERE is_current;

CREATE TABLE IF NOT EXISTS public.service_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  account_email text,
  kind text NOT NULL CHECK (kind IN ('accept', 'withdraw')),
  term_version text NOT NULL REFERENCES public.service_terms(version),
  content_hash text NOT NULL,
  accepted_service boolean NOT NULL,
  accepted_health_data boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  seq bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX IF NOT EXISTS idx_service_consents_user ON public.service_consents(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.program_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (email = lower(btrim(email))),
  order_ref text,
  user_id uuid,
  released_by uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  delivered_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text,
  records_deleted_at timestamptz,
  seq bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX IF NOT EXISTS idx_program_access_email ON public.program_access(email);
CREATE INDEX IF NOT EXISTS idx_program_access_user ON public.program_access(user_id);

CREATE TABLE IF NOT EXISTS public.health_clearances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  par_q_id uuid NOT NULL,
  user_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('cleared', 'denied')),
  note text,
  decided_by uuid NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  seq bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX IF NOT EXISTS idx_health_clearances_parq ON public.health_clearances(par_q_id, decided_at DESC);

-- "seq" desempata registros com o mesmo horário: vale o gravado por último.
ALTER TABLE public.par_q_responses
  ADD COLUMN IF NOT EXISTS seq bigint GENERATED ALWAYS AS IDENTITY;

-- A triagem é registro do atendimento e fica guardada pelo prazo da Política de Privacidade,
-- mesmo depois de a conta ser excluída: ela deixa de ser apagada junto com a conta.
DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con
    WHERE con.conrelid = 'public.par_q_responses'::regclass AND con.contype = 'f'
      AND con.confrelid = 'auth.users'::regclass
  LOOP
    EXECUTE format('ALTER TABLE public.par_q_responses DROP CONSTRAINT %I', c);
  END LOOP;
END $$;

ALTER TABLE public.workout_plans
  ADD COLUMN IF NOT EXISTS access_id uuid REFERENCES public.program_access(id),
  ADD COLUMN IF NOT EXISTS block smallint CHECK (block IN (1, 2)),
  ADD COLUMN IF NOT EXISTS block_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS block_valid_until timestamptz,
  ADD COLUMN IF NOT EXISTS approved_by_name text,
  ADD COLUMN IF NOT EXISTS approved_by_cref text;
CREATE INDEX IF NOT EXISTS idx_workout_plans_access ON public.workout_plans(access_id) WHERE access_id IS NOT NULL;

-- Rascunho completo (8 semanas): só o treinador lê, pelo painel.
CREATE TABLE IF NOT EXISTS public.program_drafts (
  plan_id uuid PRIMARY KEY REFERENCES public.workout_plans(id) ON DELETE CASCADE,
  access_id uuid NOT NULL REFERENCES public.program_access(id),
  plan_data jsonb NOT NULL,
  input jsonb NOT NULL,
  rules_version text NOT NULL,
  model text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS public.block2_requests (
  plan_id uuid PRIMARY KEY REFERENCES public.workout_plans(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  notes text,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Registro do atendimento: cada aprovação fica guardada como foi feita.
CREATE TABLE IF NOT EXISTS public.plan_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL,
  user_id uuid NOT NULL,
  access_id uuid,
  kind text NOT NULL CHECK (kind IN ('legacy', 'block_1', 'block_2', 'edit_block_1', 'edit_block_2')),
  modality text,
  objective text,
  anamnese jsonb,
  par_q jsonb,
  par_q_id uuid,
  clearance_id uuid,
  consent_id uuid,
  loads jsonb,
  student_notes text,
  plan_data jsonb NOT NULL,
  trainer_note text,
  rules_version text,
  model text,
  approver_id uuid NOT NULL,
  approver_name text,
  approver_cref text,
  valid_until timestamptz,
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  seq bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX IF NOT EXISTS idx_plan_approvals_user ON public.plan_approvals(user_id, approved_at);

-- Cada carga nova vira uma linha; nenhuma apaga a anterior.
CREATE TABLE IF NOT EXISTS public.exercise_load_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  plan_id uuid NOT NULL REFERENCES public.workout_plans(id) ON DELETE CASCADE,
  workout_day text NOT NULL,
  exercise_name text NOT NULL,
  load_value text NOT NULL,
  load_date date NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  seq bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX IF NOT EXISTS idx_load_history_plan
  ON public.exercise_load_history(plan_id, workout_day, exercise_name, recorded_at DESC);

CREATE TABLE IF NOT EXISTS public.data_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz,
  resolved_by uuid
);
CREATE UNIQUE INDEX IF NOT EXISTS data_requests_one_open ON public.data_requests(user_id) WHERE resolved_at IS NULL;

-- Nada é lido nem gravado direto pelo app; só pelas funções abaixo.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['legacy_accounts','trainer_credentials','service_terms','service_consents',
    'program_access','health_clearances','program_drafts','block2_requests','plan_approvals',
    'exercise_load_history','data_requests'] LOOP
    -- ordem exigida pelo Lovable: acesso (GRANT), depois RLS, depois políticas
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
    IF t = 'service_terms' THEN
      EXECUTE 'GRANT SELECT ON public.service_terms TO anon, authenticated';
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
DROP POLICY IF EXISTS "Anyone can read service terms" ON public.service_terms;
CREATE POLICY "Anyone can read service terms" ON public.service_terms FOR SELECT USING (true);

-- 3) Registros que não mudam ----------------------------------------------------
CREATE OR REPLACE FUNCTION public.block_record_change()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  IF TG_TABLE_NAME = 'service_terms' AND TG_OP = 'UPDATE' THEN
    -- só a marca de "versão atual" pode mudar; o texto, não
    IF (to_jsonb(NEW) - 'is_current') = (to_jsonb(OLD) - 'is_current') THEN
      RETURN NEW;
    END IF;
  END IF;
  -- única exceção: a limpeza de 12 meses (admin_purge_old_records)
  IF TG_OP = 'DELETE' AND TG_TABLE_NAME <> 'service_terms'
     AND current_setting('entrega.limpeza_12_meses', true) = 'sim' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Este registro não pode ser alterado nem apagado';
END;
$function$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['service_terms','service_consents','health_clearances','plan_approvals','par_q_responses'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_record_locked ON public.%I', t);
    EXECUTE format('CREATE TRIGGER trg_record_locked BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.block_record_change()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_record_no_truncate ON public.%I', t);
    EXECUTE format('CREATE TRIGGER trg_record_no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.block_record_change()', t);
  END LOOP;
END $$;

-- 4) Situação de cada conta -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.require_trainer()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'Acesso restrito ao treinador';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.program_access_is_open(p_access_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT EXISTS (
    SELECT 1 FROM program_access a
    WHERE a.id = p_access_id AND a.revoked_at IS NULL
      AND (a.expires_at IS NULL OR a.expires_at > now())
  )
$function$;

-- Compra que vale para a conta: a já ligada a ela ou a do mesmo e-mail confirmado.
CREATE OR REPLACE FUNCTION public.current_program_access(p_user_id uuid)
RETURNS SETOF public.program_access LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT a.* FROM program_access a
  WHERE a.user_id = p_user_id
     OR (a.user_id IS NULL AND EXISTS (
       SELECT 1 FROM auth.users u
       WHERE u.id = p_user_id AND u.email_confirmed_at IS NOT NULL AND lower(btrim(u.email)) = a.email
     ))
  ORDER BY (a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > now())) DESC, a.created_at DESC, a.seq DESC
  LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public.uses_program(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT NOT public.has_role(p_user_id, 'admin'::app_role)
     AND (
       NOT EXISTS (SELECT 1 FROM legacy_accounts l WHERE l.user_id = p_user_id)
       OR EXISTS (SELECT 1 FROM public.current_program_access(p_user_id) a WHERE public.program_access_is_open(a.id))
     )
$function$;

CREATE OR REPLACE FUNCTION public.current_consent_id(p_user_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT c.id FROM (
    SELECT * FROM service_consents WHERE user_id = p_user_id ORDER BY created_at DESC, seq DESC LIMIT 1
  ) c
  JOIN service_terms t ON t.version = c.term_version AND t.is_current
  WHERE c.kind = 'accept' AND c.accepted_service AND c.accepted_health_data
$function$;

-- 'missing', 'blocked' ou 'ok'. Um "sim" sem liberação continua bloqueando mesmo depois de 90 dias.
CREATE OR REPLACE FUNCTION public.par_q_state(p_user_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_q par_q_responses%ROWTYPE;
  v_decision text;
BEGIN
  SELECT * INTO v_q FROM par_q_responses WHERE user_id = p_user_id ORDER BY submitted_at DESC, seq DESC LIMIT 1;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF v_q.any_yes THEN
    SELECT decision INTO v_decision FROM health_clearances WHERE par_q_id = v_q.id ORDER BY decided_at DESC, seq DESC LIMIT 1;
    IF v_decision IS DISTINCT FROM 'cleared' THEN RETURN 'blocked'; END IF;
  END IF;
  IF v_q.version <> 1 OR v_q.submitted_at < now() - interval '90 days' THEN RETURN 'missing'; END IF;
  RETURN 'ok';
END;
$function$;

-- NULL = liberada; senão, o motivo da trava.
CREATE OR REPLACE FUNCTION public.program_gate(p_user_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_access program_access%ROWTYPE;
  v_parq text;
BEGIN
  SELECT * INTO v_access FROM public.current_program_access(p_user_id);
  IF v_access.id IS NULL THEN RETURN 'COMPRA_NAO_LIBERADA'; END IF;
  IF v_access.revoked_at IS NOT NULL THEN RETURN 'COMPRA_CANCELADA'; END IF;
  IF v_access.expires_at IS NOT NULL AND v_access.expires_at <= now() THEN RETURN 'ACESSO_ENCERRADO'; END IF;
  IF public.current_consent_id(p_user_id) IS NULL THEN RETURN 'TERMO_PENDENTE'; END IF;
  v_parq := public.par_q_state(p_user_id);
  IF v_parq = 'blocked' THEN RETURN 'TRIAGEM_BLOQUEADA'; END IF;
  IF v_parq = 'missing' THEN RETURN 'TRIAGEM_PENDENTE'; END IF;
  RETURN NULL;
END;
$function$;

-- Uma ação por vez para cada aluna (triagem, rascunho e aprovação não se atropelam).
CREATE OR REPLACE FUNCTION public.lock_student(p_user_id uuid)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT pg_advisory_xact_lock(hashtextextended('entrega:' || p_user_id::text, 0))
$function$;

CREATE OR REPLACE FUNCTION public.my_program_status()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_access program_access%ROWTYPE;
  v_plan workout_plans%ROWTYPE;
  v_code text;
  v_requested timestamptz;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Entre na sua conta'; END IF;
  IF NOT public.uses_program(v_uid) THEN
    RETURN jsonb_build_object('uses_program', false, 'code', NULL);
  END IF;

  v_code := public.program_gate(v_uid);
  IF v_code = 'COMPRA_NAO_LIBERADA'
     AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = v_uid AND u.email_confirmed_at IS NULL) THEN
    v_code := 'EMAIL_NAO_CONFIRMADO';
  END IF;

  SELECT * INTO v_access FROM public.current_program_access(v_uid);
  SELECT * INTO v_plan FROM workout_plans
  WHERE user_id = v_uid AND access_id = v_access.id AND is_active ORDER BY created_at DESC LIMIT 1;
  SELECT requested_at INTO v_requested FROM block2_requests WHERE plan_id = v_plan.id;

  RETURN jsonb_build_object(
    'uses_program', true,
    'code', v_code,
    'term_version', (SELECT version FROM service_terms WHERE is_current),
    'delivered_at', v_access.delivered_at,
    'expires_at', v_access.expires_at,
    'plan_id', v_plan.id,
    'plan_status', v_plan.review_status,
    'block', v_plan.block,
    'block_started_at', v_plan.block_started_at,
    'block_valid_until', v_plan.block_valid_until,
    'block2_requested_at', CASE WHEN v_plan.block = 1 THEN v_requested END,
    'can_request_block2', coalesce(
      v_code IS NULL AND v_plan.block = 1 AND v_requested IS NULL
      AND now() >= v_plan.block_started_at + interval '26 days', false),
    'deletion_requested_at', (SELECT requested_at FROM data_requests WHERE user_id = v_uid AND resolved_at IS NULL)
  );
END;
$function$;

-- 5) Aceite -------------------------------------------------------------------------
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
  UPDATE program_access SET user_id = v_uid WHERE id = v_access.id AND user_id IS NULL;
  INSERT INTO service_consents(user_id, account_email, kind, term_version, content_hash, accepted_service, accepted_health_data)
  VALUES (v_uid, (SELECT email FROM auth.users WHERE id = v_uid), 'accept', v_term.version, v_term.content_hash, true, true)
  RETURNING * INTO v_consent;
  RETURN jsonb_build_object('term_version', v_consent.term_version, 'accepted_at', v_consent.created_at);
END;
$function$;

CREATE OR REPLACE FUNCTION public.withdraw_service_consent()
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Entre na sua conta'; END IF;
  PERFORM public.lock_student(v_uid);
  INSERT INTO service_consents(user_id, account_email, kind, term_version, content_hash, accepted_service, accepted_health_data)
  SELECT v_uid, c.account_email, 'withdraw', c.term_version, c.content_hash, false, false
  FROM service_consents c WHERE c.id = public.current_consent_id(v_uid);
END;
$function$;

-- 6) Dados de saúde só depois da compra liberada e do aceite --------------------------
CREATE OR REPLACE FUNCTION public.enforce_health_data_consent()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_gate text;
BEGIN
  IF public.is_plan_reviewer() OR NOT public.uses_program(NEW.user_id) THEN RETURN NEW; END IF;
  v_gate := public.program_gate(NEW.user_id);
  IF v_gate IN ('COMPRA_NAO_LIBERADA', 'COMPRA_CANCELADA', 'ACESSO_ENCERRADO') THEN
    RAISE EXCEPTION '%', v_gate;
  ELSIF v_gate = 'TERMO_PENDENTE' THEN
    RAISE EXCEPTION 'Aceite o termo antes de responder sobre saúde';
  END IF;
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS trg_health_data_consent ON public.user_onboarding_data;
CREATE TRIGGER trg_health_data_consent BEFORE INSERT OR UPDATE ON public.user_onboarding_data
FOR EACH ROW EXECUTE FUNCTION public.enforce_health_data_consent();

CREATE OR REPLACE FUNCTION public.enforce_par_q()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_gate text;
  v_key text;
BEGIN
  IF public.is_plan_reviewer() OR NOT public.uses_program(NEW.user_id) THEN RETURN NEW; END IF;
  PERFORM public.lock_student(NEW.user_id);
  v_gate := public.program_gate(NEW.user_id);
  IF v_gate IN ('COMPRA_NAO_LIBERADA', 'COMPRA_CANCELADA', 'ACESSO_ENCERRADO') THEN
    RAISE EXCEPTION '%', v_gate;
  ELSIF v_gate = 'TERMO_PENDENTE' THEN
    RAISE EXCEPTION 'Aceite o termo antes de responder sobre saúde';
  ELSIF v_gate = 'TRIAGEM_BLOQUEADA' THEN
    RAISE EXCEPTION 'Sua triagem aguarda a liberação médica';
  END IF;
  NEW.any_yes := false;
  FOREACH v_key IN ARRAY ARRAY['q1','q2','q3','q4','q5','q6','q7'] LOOP
    IF jsonb_typeof(NEW.answers -> v_key) IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'Responda às sete perguntas da triagem';
    END IF;
    IF (NEW.answers ->> v_key)::boolean THEN NEW.any_yes := true; END IF;
  END LOOP;
  NEW.version := 1;
  NEW.submitted_at := clock_timestamp();
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS trg_enforce_par_q ON public.par_q_responses;
CREATE TRIGGER trg_enforce_par_q BEFORE INSERT ON public.par_q_responses
FOR EACH ROW EXECUTE FUNCTION public.enforce_par_q();

-- 7) Plano: só o servidor grava e só o treinador altera --------------------------------
CREATE OR REPLACE FUNCTION public.enforce_workout_plan_review()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_keep workout_plans%ROWTYPE;
BEGIN
  IF public.is_plan_reviewer() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF public.uses_program(NEW.user_id) THEN
      RAISE EXCEPTION 'Este treino só pode ser gravado pelo servidor';
    END IF;
    NEW.review_status := 'pending_review';
    NEW.reviewed_at := NULL;
    NEW.reviewed_by := NULL;
    NEW.trainer_note := NULL;
    NEW.access_id := NULL;
    NEW.block := NULL;
    NEW.block_started_at := NULL;
    NEW.block_valid_until := NULL;
    NEW.approved_by_name := NULL;
    NEW.approved_by_cref := NULL;
    RETURN NEW;
  END IF;

  IF NEW.plan_data IS DISTINCT FROM OLD.plan_data THEN
    RAISE EXCEPTION 'O plano só pode ser alterado pelo treinador';
  END IF;

  IF OLD.access_id IS NOT NULL THEN
    -- treino vendido: a aluna só muda a própria avaliação
    v_keep := OLD;
    v_keep.user_rating := NEW.user_rating;
    v_keep.rating_notes := NEW.rating_notes;
    v_keep.rated_at := NEW.rated_at;
    RETURN v_keep;
  END IF;

  NEW.review_status := OLD.review_status;
  NEW.reviewed_at := OLD.reviewed_at;
  NEW.reviewed_by := OLD.reviewed_by;
  NEW.trainer_note := OLD.trainer_note;
  NEW.access_id := OLD.access_id;
  NEW.block := OLD.block;
  NEW.block_started_at := OLD.block_started_at;
  NEW.block_valid_until := OLD.block_valid_until;
  NEW.approved_by_name := OLD.approved_by_name;
  NEW.approved_by_cref := OLD.approved_by_cref;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.protect_program_plan_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF OLD.access_id IS NOT NULL AND NOT public.is_plan_reviewer() THEN
    RAISE EXCEPTION 'Este plano só pode ser apagado pelo treinador';
  END IF;
  RETURN OLD;
END;
$function$;
DROP TRIGGER IF EXISTS trg_protect_program_plan_delete ON public.workout_plans;
CREATE TRIGGER trg_protect_program_plan_delete BEFORE DELETE ON public.workout_plans
FOR EACH ROW EXECUTE FUNCTION public.protect_program_plan_delete();

-- Fim dos 60 dias ou reembolso: o plano deixa de aparecer.
DROP POLICY IF EXISTS "Program plan needs open access" ON public.workout_plans;
CREATE POLICY "Program plan needs open access" ON public.workout_plans
AS RESTRICTIVE FOR SELECT USING (access_id IS NULL OR public.program_access_is_open(access_id));

CREATE OR REPLACE FUNCTION public.enforce_session_plan_approved()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_plan workout_plans%ROWTYPE;
  v_gate text;
BEGIN
  IF public.is_plan_reviewer() THEN
    RETURN NEW;
  END IF;

  IF NEW.workout_plan_id IS NULL THEN
    IF TG_OP = 'UPDATE'
       AND OLD.workout_plan_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM workout_plans wp WHERE wp.id = OLD.workout_plan_id) THEN
      RETURN NEW; -- plano excluído: histórico preservado sem vínculo
    END IF;
    RAISE EXCEPTION 'Sessão de treino precisa de um plano aprovado';
  END IF;

  SELECT * INTO v_plan FROM workout_plans wp
  WHERE wp.id = NEW.workout_plan_id AND wp.user_id = NEW.user_id AND wp.review_status = 'approved';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Este plano ainda está com o treinador para revisão';
  END IF;

  -- Treino vendido: confere ao COMEÇAR. O que já tinha começado pode ser concluído.
  IF v_plan.access_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.workout_plan_id IS DISTINCT FROM OLD.workout_plan_id) THEN
    IF NOT v_plan.is_active OR NOT public.program_access_is_open(v_plan.access_id) THEN
      RAISE EXCEPTION 'Seu acesso a este treino terminou';
    END IF;
    v_gate := public.program_gate(NEW.user_id);
    IF v_gate IS NOT NULL THEN
      RAISE EXCEPTION '%', v_gate;
    END IF;
    -- mesma conta da tela: 4 semanas de calendário desde a entrega (decisão do treinador, 30/11)
    IF v_plan.block = 1
       AND (v_plan.block_started_at AT TIME ZONE 'America/Sao_Paulo')::date + 28 <= (now() AT TIME ZONE 'America/Sao_Paulo')::date
    THEN
      RAISE EXCEPTION 'As semanas 5 a 8 abrem depois do ajuste do treinador';
    END IF;
    IF v_plan.block_valid_until IS NULL OR v_plan.block_valid_until <= now() THEN
      IF v_plan.block = 1 THEN
        RAISE EXCEPTION 'As semanas 5 a 8 abrem depois do ajuste do treinador';
      END IF;
      RAISE EXCEPTION 'O prazo deste treino terminou';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- 8) Geração (só o servidor chama) -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.program_generation_check(p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_code text;
  v_access_id uuid;
BEGIN
  IF NOT public.uses_program(p_user_id) THEN
    RETURN jsonb_build_object('allowed', true, 'uses_program', false);
  END IF;
  v_code := public.program_gate(p_user_id);
  IF v_code IS NULL THEN
    SELECT id INTO v_access_id FROM public.current_program_access(p_user_id);
    IF EXISTS (SELECT 1 FROM workout_plans WHERE access_id = v_access_id AND review_status = 'approved') THEN
      v_code := 'TREINO_JA_ENTREGUE';
    ELSIF (SELECT count(*) FROM program_drafts WHERE access_id = v_access_id) >= 3 THEN
      v_code := 'LIMITE_RASCUNHOS';
    END IF;
  END IF;
  RETURN jsonb_build_object('allowed', v_code IS NULL, 'uses_program', true, 'code', v_code);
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
  UPDATE program_access SET user_id = p_user_id WHERE id = v_access.id AND user_id IS NULL;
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

-- 9) Aprovação do treinador ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.without_weeks_5_to_8(p_plan_data jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $function$
  SELECT CASE WHEN jsonb_typeof(p_plan_data -> 'progressionPlan') = 'object'
    THEN jsonb_set(p_plan_data, '{progressionPlan}',
      (p_plan_data -> 'progressionPlan') - ARRAY['week5', 'week6', 'week7', 'week8'])
    ELSE p_plan_data END
$function$;

-- Rascunho do ajuste: treino em uso + texto das semanas 5 a 8 que estava guardado.
CREATE OR REPLACE FUNCTION public.block2_draft(p_plan_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT jsonb_set(wp.plan_data, '{progressionPlan}',
    coalesce(d.plan_data -> 'progressionPlan', '{}'::jsonb) || coalesce(wp.plan_data -> 'progressionPlan', '{}'::jsonb))
  FROM workout_plans wp JOIN program_drafts d ON d.plan_id = wp.id
  WHERE wp.id = p_plan_id
$function$;

CREATE OR REPLACE FUNCTION public.record_plan_approval(p_plan_id uuid, p_kind text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_plan workout_plans%ROWTYPE;
  v_draft program_drafts%ROWTYPE;
  v_q par_q_responses%ROWTYPE;
  v_onb jsonb;
BEGIN
  SELECT * INTO v_plan FROM workout_plans WHERE id = p_plan_id;
  IF v_plan.access_id IS NULL THEN
    INSERT INTO plan_approvals(plan_id, user_id, kind, plan_data, trainer_note, approver_id)
    VALUES (v_plan.id, v_plan.user_id, 'legacy', v_plan.plan_data, v_plan.trainer_note, auth.uid());
    RETURN;
  END IF;
  SELECT * INTO v_draft FROM program_drafts WHERE plan_id = p_plan_id;
  SELECT * INTO v_q FROM par_q_responses WHERE user_id = v_plan.user_id ORDER BY submitted_at DESC, seq DESC LIMIT 1;
  SELECT to_jsonb(o) - 'id' - 'user_id' INTO v_onb FROM user_onboarding_data o WHERE o.user_id = v_plan.user_id;

  INSERT INTO plan_approvals(plan_id, user_id, access_id, kind, modality, objective, anamnese, par_q, par_q_id,
    clearance_id, consent_id, loads, student_notes, plan_data, trainer_note, rules_version, model,
    approver_id, approver_name, approver_cref, valid_until)
  VALUES (v_plan.id, v_plan.user_id, v_plan.access_id, p_kind,
    'Teleconsulta personalizada a distância, em forma assíncrona',
    coalesce(nullif(v_draft.input ->> 'goals', '[]'), v_draft.input ->> 'goal', v_onb ->> 'goal', 'não informado'),
    jsonb_build_object('input', v_draft.input, 'onboarding', v_onb,
      'profile', (SELECT jsonb_build_object('name', p.name, 'gender', p.gender, 'birth_date', p.birth_date,
        'age', p.age, 'height', p.height, 'weight', p.weight) FROM profiles p WHERE p.user_id = v_plan.user_id)),
    jsonb_build_object('answers', v_q.answers, 'any_yes', v_q.any_yes, 'submitted_at', v_q.submitted_at),
    v_q.id,
    (SELECT id FROM health_clearances WHERE par_q_id = v_q.id ORDER BY decided_at DESC, seq DESC LIMIT 1),
    public.current_consent_id(v_plan.user_id),
    CASE WHEN p_kind <> 'block_1' THEN (
      SELECT jsonb_agg(jsonb_build_object('day', h.workout_day, 'exercise', h.exercise_name, 'load', h.load_value, 'date', h.load_date)
        ORDER BY h.recorded_at, h.seq)
      FROM exercise_load_history h WHERE h.plan_id = v_plan.id) END,
    (SELECT notes FROM block2_requests WHERE plan_id = v_plan.id),
    v_plan.plan_data, v_plan.trainer_note, v_draft.rules_version, v_draft.model,
    v_plan.reviewed_by, v_plan.approved_by_name, v_plan.approved_by_cref, v_plan.block_valid_until);
END;
$function$;

-- Confere tudo o que precisa estar em dia para aprovar um treino vendido.
CREATE OR REPLACE FUNCTION public.assert_program_approvable(p_plan public.workout_plans)
RETURNS public.trainer_credentials LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_access program_access%ROWTYPE;
  v_trainer trainer_credentials%ROWTYPE;
  v_gate text;
BEGIN
  SELECT * INTO v_trainer FROM trainer_credentials WHERE user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Falta o nome e o CREF de quem aprova'; END IF;
  IF NOT coalesce(p_plan.is_active, false) THEN RAISE EXCEPTION 'Este rascunho foi substituído por um mais novo'; END IF;
  SELECT * INTO v_access FROM program_access WHERE id = p_plan.access_id;
  IF v_access.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'COMPRA_CANCELADA'; END IF;
  IF NOT public.program_access_is_open(p_plan.access_id) THEN RAISE EXCEPTION 'ACESSO_ENCERRADO'; END IF;
  v_gate := public.program_gate(p_plan.user_id);
  IF v_gate IS NOT NULL THEN RAISE EXCEPTION '%', v_gate; END IF;
  RETURN v_trainer;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_approve_plan(
  p_plan_id uuid,
  p_plan_data jsonb DEFAULT NULL,
  p_trainer_note text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_plan workout_plans%ROWTYPE;
  v_trainer trainer_credentials%ROWTYPE;
  v_data jsonb;
  v_kind text := 'legacy';
  v_now timestamptz := clock_timestamp();
  v_user uuid;
BEGIN
  PERFORM public.require_trainer();
  SELECT user_id INTO v_user FROM workout_plans WHERE id = p_plan_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Plano não encontrado'; END IF;
  PERFORM public.lock_student(v_user);
  SELECT * INTO v_plan FROM workout_plans WHERE id = p_plan_id FOR UPDATE;

  v_data := coalesce(p_plan_data,
    CASE WHEN v_plan.access_id IS NOT NULL AND v_plan.review_status = 'pending_review'
      THEN (SELECT plan_data FROM program_drafts WHERE plan_id = p_plan_id) END,
    v_plan.plan_data);
  IF (p_plan_data IS NOT NULL OR v_plan.access_id IS NOT NULL) AND (
    jsonb_typeof(v_data -> 'workouts') IS DISTINCT FROM 'array' OR jsonb_array_length(v_data -> 'workouts') = 0
  ) THEN
    RAISE EXCEPTION 'Plano inválido: sem treinos';
  END IF;

  IF v_plan.access_id IS NOT NULL THEN
    v_trainer := public.assert_program_approvable(v_plan);
    IF coalesce(v_plan.block, 1) = 1 THEN v_data := public.without_weeks_5_to_8(v_data); END IF;
    IF v_plan.review_status = 'pending_review' THEN
      v_kind := 'block_1';
      UPDATE program_access
      SET user_id = v_plan.user_id, delivered_at = v_now, expires_at = v_now + interval '60 days'
      WHERE id = v_plan.access_id AND delivered_at IS NULL;
    ELSE
      v_kind := 'edit_block_' || v_plan.block;
    END IF;
  END IF;

  UPDATE workout_plans
  SET plan_data = v_data,
      review_status = 'approved',
      reviewed_at = v_now,
      reviewed_by = auth.uid(),
      trainer_note = nullif(btrim(coalesce(p_trainer_note, '')), ''),
      block = CASE WHEN v_kind = 'block_1' THEN 1 ELSE block END,
      block_started_at = CASE WHEN v_kind = 'block_1' THEN v_now ELSE block_started_at END,
      block_valid_until = CASE WHEN v_kind = 'block_1' THEN v_now + interval '30 days' ELSE block_valid_until END,
      approved_by_name = CASE WHEN access_id IS NULL THEN approved_by_name ELSE v_trainer.full_name END,
      approved_by_cref = CASE WHEN access_id IS NULL THEN approved_by_cref ELSE v_trainer.cref END
  WHERE id = p_plan_id
  RETURNING * INTO v_plan;

  PERFORM public.record_plan_approval(p_plan_id, v_kind);
  RETURN jsonb_build_object('id', v_plan.id, 'review_status', v_plan.review_status, 'reviewed_at', v_plan.reviewed_at);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_approve_block2(
  p_plan_id uuid,
  p_plan_data jsonb DEFAULT NULL,
  p_trainer_note text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_plan workout_plans%ROWTYPE;
  v_trainer trainer_credentials%ROWTYPE;
  v_data jsonb;
  v_now timestamptz := clock_timestamp();
  v_user uuid;
  v_week int;
BEGIN
  PERFORM public.require_trainer();
  SELECT user_id INTO v_user FROM workout_plans WHERE id = p_plan_id AND access_id IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Plano não encontrado'; END IF;
  PERFORM public.lock_student(v_user);
  SELECT * INTO v_plan FROM workout_plans WHERE id = p_plan_id FOR UPDATE;
  IF v_plan.block IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'Este treino não está nas semanas 1 a 4';
  END IF;
  IF v_now < v_plan.block_started_at + interval '26 days' THEN
    RAISE EXCEPTION 'O ajuste é feito no fim da semana 4';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM block2_requests WHERE plan_id = p_plan_id) THEN
    RAISE EXCEPTION 'A aluna ainda não pediu o ajuste da semana 4';
  END IF;
  v_trainer := public.assert_program_approvable(v_plan);

  v_data := coalesce(p_plan_data, public.block2_draft(p_plan_id));
  IF jsonb_typeof(v_data -> 'workouts') IS DISTINCT FROM 'array' OR jsonb_array_length(v_data -> 'workouts') = 0
     OR jsonb_typeof(v_data -> 'progressionPlan') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Plano inválido: sem treinos ou sem as semanas';
  END IF;
  -- as semanas 1 a 4 ficam como foram aprovadas
  v_data := jsonb_set(v_data, '{progressionPlan}',
    (v_data -> 'progressionPlan') || coalesce(v_plan.plan_data -> 'progressionPlan', '{}'::jsonb));
  FOR v_week IN 5..8 LOOP
    IF coalesce(btrim(v_data -> 'progressionPlan' ->> ('week' || v_week)), '') = '' THEN
      RAISE EXCEPTION 'Plano inválido: falta a semana %', v_week;
    END IF;
  END LOOP;

  UPDATE workout_plans
  SET plan_data = v_data, block = 2, block_started_at = v_now,
      block_valid_until = least(v_now + interval '30 days',
        (SELECT expires_at FROM program_access WHERE id = v_plan.access_id)),
      reviewed_at = v_now, reviewed_by = auth.uid(),
      trainer_note = nullif(btrim(coalesce(p_trainer_note, '')), ''),
      approved_by_name = v_trainer.full_name, approved_by_cref = v_trainer.cref
  WHERE id = p_plan_id
  RETURNING * INTO v_plan;

  PERFORM public.record_plan_approval(p_plan_id, 'block_2');
  RETURN jsonb_build_object('id', v_plan.id, 'block', v_plan.block, 'reviewed_at', v_plan.reviewed_at);
END;
$function$;

CREATE OR REPLACE FUNCTION public.request_block2_review(p_plan_id uuid, p_notes text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_plan workout_plans%ROWTYPE;
  v_gate text;
  v_at timestamptz;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Entre na sua conta'; END IF;
  PERFORM public.lock_student(v_uid);
  SELECT * INTO v_plan FROM workout_plans
  WHERE id = p_plan_id AND user_id = v_uid AND access_id IS NOT NULL AND is_active AND review_status = 'approved';
  IF NOT FOUND THEN RAISE EXCEPTION 'Treino não encontrado'; END IF;
  IF NOT public.program_access_is_open(v_plan.access_id) THEN RAISE EXCEPTION 'Seu acesso a este treino terminou'; END IF;
  v_gate := public.program_gate(v_uid);
  IF v_gate IS NOT NULL THEN RAISE EXCEPTION '%', v_gate; END IF;
  IF v_plan.block IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'O ajuste das semanas 5 a 8 já foi feito'; END IF;
  IF now() < v_plan.block_started_at + interval '26 days' THEN
    RAISE EXCEPTION 'O ajuste pode ser pedido no fim da semana 4';
  END IF;
  INSERT INTO block2_requests(plan_id, user_id, notes)
  VALUES (p_plan_id, v_uid, nullif(left(btrim(coalesce(p_notes, '')), 2000), ''))
  ON CONFLICT (plan_id) DO NOTHING;
  SELECT requested_at INTO v_at FROM block2_requests WHERE plan_id = p_plan_id;
  RETURN jsonb_build_object('requested_at', v_at);
END;
$function$;

-- 10) Painel do treinador ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_plans_for_review(p_include_reviewed boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.require_trainer();
  RETURN coalesce((
    SELECT jsonb_agg(s.obj ORDER BY s.pending DESC, s.waiting_since)
    FROM (
      SELECT
        (wp.review_status = 'pending_review' OR (wp.block = 1 AND r.plan_id IS NOT NULL)) AS pending,
        coalesce(CASE WHEN wp.block = 1 THEN r.requested_at END, wp.created_at) AS waiting_since,
        jsonb_build_object(
          'id', wp.id,
          'user_id', wp.user_id,
          'plan_name', wp.plan_name,
          'description', wp.description,
          'weekly_frequency', wp.weekly_frequency,
          'session_duration', wp.session_duration,
          'created_at', wp.created_at,
          'review_status', wp.review_status,
          'reviewed_at', wp.reviewed_at,
          'trainer_note', wp.trainer_note,
          'plan_data', CASE
            WHEN wp.access_id IS NOT NULL AND wp.review_status = 'pending_review' THEN coalesce(d.plan_data, wp.plan_data)
            WHEN wp.block = 1 AND r.plan_id IS NOT NULL THEN coalesce(public.block2_draft(wp.id), wp.plan_data)
            ELSE wp.plan_data END,
          'review_kind', CASE
            WHEN wp.access_id IS NULL THEN 'legacy'
            WHEN wp.review_status = 'pending_review' THEN 'block_1'
            WHEN wp.block = 1 AND r.plan_id IS NOT NULL THEN 'block_2'
            ELSE 'edit' END,
          'block', wp.block,
          'block_valid_until', wp.block_valid_until,
          'block2_requested_at', r.requested_at,
          'block2_notes', r.notes,
          'access_open', CASE WHEN wp.access_id IS NULL THEN NULL ELSE public.program_access_is_open(wp.access_id) END,
          'consent_ok', public.current_consent_id(wp.user_id) IS NOT NULL,
          'parq_state', public.par_q_state(wp.user_id),
          'email', (SELECT u.email FROM auth.users u WHERE u.id = wp.user_id),
          'student', (
            SELECT jsonb_build_object(
              'name', p.name, 'gender', p.gender, 'birth_date', p.birth_date,
              'age', p.age, 'height', p.height, 'weight', p.weight
            )
            FROM profiles p WHERE p.user_id = wp.user_id LIMIT 1
          ),
          'onboarding', (
            SELECT to_jsonb(o) - 'id' - 'user_id'
            FROM user_onboarding_data o
            WHERE o.user_id = wp.user_id
            ORDER BY o.updated_at DESC NULLS LAST
            LIMIT 1
          ),
          'par_q', (
            SELECT jsonb_build_object('any_yes', q.any_yes, 'answers', q.answers, 'submitted_at', q.submitted_at)
            FROM par_q_responses q
            WHERE q.user_id = wp.user_id
            ORDER BY q.submitted_at DESC, q.seq DESC
            LIMIT 1
          )
        ) AS obj
      FROM workout_plans wp
      LEFT JOIN program_drafts d ON d.plan_id = wp.id
      LEFT JOIN block2_requests r ON r.plan_id = wp.id
      WHERE wp.is_active = true
        AND (wp.access_id IS NULL OR public.program_access_is_open(wp.access_id))
        AND (
          wp.review_status = 'pending_review'
          OR (wp.block = 1 AND r.plan_id IS NOT NULL)
          OR (p_include_reviewed AND (wp.access_id IS NOT NULL OR wp.reviewed_at > now() - interval '30 days'))
        )
    ) s
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_release_access(p_email text, p_order_ref text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_row program_access%ROWTYPE;
BEGIN
  PERFORM public.require_trainer();
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Confira o e-mail da compra'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('compra:' || v_email, 0));
  IF EXISTS (SELECT 1 FROM program_access a WHERE a.email = v_email AND public.program_access_is_open(a.id)) THEN
    RAISE EXCEPTION 'Este e-mail já está liberado';
  END IF;
  INSERT INTO program_access(email, order_ref, released_by)
  VALUES (v_email, nullif(btrim(coalesce(p_order_ref, '')), ''), auth.uid())
  RETURNING * INTO v_row;
  RETURN jsonb_build_object('id', v_row.id, 'email', v_row.email);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_revoke_access(p_access_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.require_trainer();
  UPDATE program_access
  SET revoked_at = now(), revoke_reason = nullif(btrim(coalesce(p_reason, '')), '')
  WHERE id = p_access_id AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Compra não encontrada ou já cancelada'; END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_decide_clearance(p_par_q_id uuid, p_decision text, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_q par_q_responses%ROWTYPE;
BEGIN
  PERFORM public.require_trainer();
  SELECT * INTO v_q FROM par_q_responses WHERE id = p_par_q_id;
  IF NOT FOUND OR NOT v_q.any_yes THEN RAISE EXCEPTION 'Esta triagem não precisa de liberação'; END IF;
  PERFORM public.lock_student(v_q.user_id);
  IF EXISTS (
    SELECT 1 FROM par_q_responses q
    WHERE q.user_id = v_q.user_id AND (q.submitted_at, q.seq) > (v_q.submitted_at, v_q.seq)
  ) THEN
    RAISE EXCEPTION 'Há uma triagem mais recente desta aluna';
  END IF;
  INSERT INTO health_clearances(par_q_id, user_id, decision, note, decided_by)
  VALUES (v_q.id, v_q.user_id, p_decision, nullif(btrim(coalesce(p_note, '')), ''), auth.uid());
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
      'email_confirmed', CASE WHEN u.id IS NOT NULL THEN true
        ELSE (SELECT au.email_confirmed_at IS NOT NULL FROM auth.users au
              WHERE a.user_id IS NULL AND lower(btrim(au.email)) = a.email LIMIT 1) END,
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
    -- só mostra dados da conta já ligada à compra ou com o mesmo e-mail confirmado
    LEFT JOIN auth.users u ON u.id = a.user_id
      OR (a.user_id IS NULL AND u.email_confirmed_at IS NOT NULL AND lower(btrim(u.email)) = a.email)
    LEFT JOIN profiles p ON p.user_id = u.id
    LEFT JOIN LATERAL (
      SELECT * FROM par_q_responses pq WHERE pq.user_id = u.id ORDER BY pq.submitted_at DESC, pq.seq DESC LIMIT 1
    ) q ON true
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_plan_loads(p_plan_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.require_trainer();
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('workout_day', h.workout_day, 'exercise_name', h.exercise_name,
      'load_value', h.load_value, 'load_date', h.load_date)
      ORDER BY h.workout_day, h.exercise_name, h.recorded_at, h.seq)
    FROM exercise_load_history h WHERE h.plan_id = p_plan_id
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_plan_history(p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.require_trainer();
  RETURN coalesce((
    SELECT jsonb_agg(to_jsonb(h) ORDER BY h.approved_at, h.seq) FROM plan_approvals h WHERE h.user_id = p_user_id
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_data_requests()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.require_trainer();
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('user_id', x.user_id, 'email', x.email, 'requested_at', x.requested_at)
      ORDER BY x.requested_at)
    FROM (
      -- uma linha por conta: o pedido aberto, ou o já atendido com a conta de login ainda lá (falhou na API; repetir)
      SELECT DISTINCT ON (d.user_id) d.user_id, u.email, d.requested_at
      FROM data_requests d JOIN auth.users u ON u.id = d.user_id
      WHERE d.resolved_at IS NULL OR d.resolved_by IS NOT NULL
      ORDER BY d.user_id, (d.resolved_at IS NULL) DESC, d.requested_at DESC
    ) x
  ), '[]'::jsonb);
END;
$function$;

-- 11) Cargas -----------------------------------------------------------------------------------------
-- Guarda a carga se ela mudou no dia; repetir o mesmo valor no mesmo dia não duplica.
CREATE OR REPLACE FUNCTION public.add_load_history(p_user_id uuid, p_plan_id uuid, p_day text, p_exercise text, p_load text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_last text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM workout_plans WHERE id = p_plan_id AND user_id = p_user_id AND access_id IS NOT NULL) THEN
    RETURN;
  END IF;
  SELECT load_value INTO v_last FROM exercise_load_history
  WHERE plan_id = p_plan_id AND workout_day = p_day AND exercise_name = p_exercise AND load_date = v_today
  ORDER BY recorded_at DESC, seq DESC LIMIT 1;
  IF v_last IS DISTINCT FROM p_load THEN
    INSERT INTO exercise_load_history(user_id, plan_id, workout_day, exercise_name, load_value, load_date)
    VALUES (p_user_id, p_plan_id, p_day, p_exercise, p_load, v_today);
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.capture_load_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.add_load_history(NEW.user_id, NEW.workout_plan_id, NEW.workout_day, NEW.exercise_name, NEW.load_value);
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS trg_capture_load_history ON public.exercise_loads;
CREATE TRIGGER trg_capture_load_history AFTER INSERT OR UPDATE OF load_value ON public.exercise_loads
FOR EACH ROW EXECUTE FUNCTION public.capture_load_history();

-- Treino concluído com a mesma carga da vez anterior também entra (a aluna não digita de novo).
CREATE OR REPLACE FUNCTION public.capture_session_loads()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed'
     AND jsonb_typeof(NEW.exercises_data) = 'array' THEN
    PERFORM public.add_load_history(NEW.user_id, NEW.workout_plan_id, NEW.workout_day, e.item ->> 'name', btrim(e.item ->> 'load'))
    FROM jsonb_array_elements(NEW.exercises_data) AS e(item)
    WHERE jsonb_typeof(e.item) = 'object'
      AND coalesce(e.item ->> 'name', '') <> '' AND coalesce(btrim(e.item ->> 'load'), '') <> ''
      AND coalesce(e.item ->> 'completedSets', '0') <> '0';
  END IF;
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS trg_capture_session_loads ON public.workout_sessions;
CREATE TRIGGER trg_capture_session_loads AFTER UPDATE ON public.workout_sessions
FOR EACH ROW EXECUTE FUNCTION public.capture_session_loads();

-- 12) Cópia e exclusão dos dados ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_data_export()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Entre na sua conta'; END IF;
  RETURN jsonb_build_object(
    'generated_at', now(),
    'account', (SELECT jsonb_build_object('email', u.email, 'created_at', u.created_at) FROM auth.users u WHERE u.id = v_uid),
    'profile', (SELECT to_jsonb(p) FROM profiles p WHERE p.user_id = v_uid),
    'onboarding', (SELECT to_jsonb(o) FROM user_onboarding_data o WHERE o.user_id = v_uid),
    'access', coalesce((SELECT jsonb_agg(to_jsonb(a) - 'released_by') FROM program_access a WHERE a.user_id = v_uid), '[]'::jsonb),
    'consents', coalesce((SELECT jsonb_agg(to_jsonb(c) || jsonb_build_object('text', t.sections, 'privacy', t.privacy_sections) ORDER BY c.created_at, c.seq)
      FROM service_consents c JOIN service_terms t ON t.version = c.term_version WHERE c.user_id = v_uid), '[]'::jsonb),
    'par_q', coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.submitted_at, q.seq) FROM par_q_responses q WHERE q.user_id = v_uid), '[]'::jsonb),
    'clearances', coalesce((SELECT jsonb_agg(to_jsonb(h) - 'decided_by' ORDER BY h.decided_at, h.seq) FROM health_clearances h WHERE h.user_id = v_uid), '[]'::jsonb),
    'plans', coalesce((SELECT jsonb_agg(to_jsonb(w) - 'reviewed_by' ORDER BY w.created_at) FROM workout_plans w WHERE w.user_id = v_uid), '[]'::jsonb),
    'approvals', coalesce((SELECT jsonb_agg(to_jsonb(h) - 'approver_id' ORDER BY h.approved_at, h.seq) FROM plan_approvals h WHERE h.user_id = v_uid), '[]'::jsonb),
    'block2_requests', coalesce((SELECT jsonb_agg(to_jsonb(b)) FROM block2_requests b WHERE b.user_id = v_uid), '[]'::jsonb),
    'sessions', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.started_at) FROM workout_sessions s WHERE s.user_id = v_uid), '[]'::jsonb),
    'loads', coalesce((SELECT jsonb_agg(to_jsonb(l)) FROM exercise_loads l WHERE l.user_id = v_uid), '[]'::jsonb),
    'load_history', coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.load_date, l.recorded_at, l.seq) FROM exercise_load_history l WHERE l.user_id = v_uid), '[]'::jsonb),
    'feedback', coalesce((SELECT jsonb_agg(to_jsonb(f)) FROM prescription_feedback f WHERE f.user_id = v_uid), '[]'::jsonb),
    'learning_context', coalesce((SELECT jsonb_agg(to_jsonb(f)) FROM learning_context_logs f WHERE f.user_id = v_uid), '[]'::jsonb),
    'notifications', coalesce((SELECT jsonb_agg(to_jsonb(f)) FROM notifications f WHERE f.user_id = v_uid), '[]'::jsonb),
    'data_requests', coalesce((SELECT jsonb_agg(to_jsonb(d) - 'resolved_by') FROM data_requests d WHERE d.user_id = v_uid), '[]'::jsonb)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.request_data_deletion()
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_at timestamptz;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Entre na sua conta'; END IF;
  INSERT INTO data_requests(user_id) VALUES (v_uid)
  ON CONFLICT (user_id) WHERE resolved_at IS NULL DO NOTHING;
  SELECT requested_at INTO v_at FROM data_requests WHERE user_id = v_uid AND resolved_at IS NULL;
  RETURN jsonb_build_object('requested_at', v_at);
END;
$function$;

-- Apaga a conta e os dados de uso. Ficam o aceite, a triagem, as aprovações e a compra
-- (registro do atendimento), pelo prazo da Política de Privacidade.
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

  -- encerra a compra da conta, inclusive a liberada para o e-mail confirmado e ainda sem vínculo (exclusão antes do aceite)
  UPDATE program_access SET revoked_at = coalesce(revoked_at, now()), revoke_reason = coalesce(revoke_reason, 'conta excluída a pedido')
  WHERE user_id = p_user_id
     OR (user_id IS NULL AND email = v_email
         AND EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id AND email_confirmed_at IS NOT NULL));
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

-- Limpeza do prazo da Política de Privacidade: 12 meses depois da entrega (ou do cancelamento,
-- se não houve entrega). O painel do treinador chama ao abrir. Os dados da compra ficam.
CREATE OR REPLACE FUNCTION public.admin_purge_old_records()
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  a program_access%ROWTYPE;
  v_count int := 0;
BEGIN
  PERFORM public.require_trainer();
  PERFORM set_config('entrega.limpeza_12_meses', 'sim', true);
  FOR a IN
    SELECT * FROM program_access
    WHERE records_deleted_at IS NULL AND coalesce(delivered_at, revoked_at) < now() - interval '12 months'
    ORDER BY created_at
  LOOP
    DELETE FROM plan_approvals WHERE access_id = a.id;
    DELETE FROM workout_plans WHERE access_id = a.id; -- leva junto rascunho, pedido da semana 4 e cargas
    UPDATE program_access SET records_deleted_at = now() WHERE id = a.id;
    -- aceite e triagem valem para todas as compras da pessoa: saem com a última
    IF a.user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM program_access o WHERE o.user_id = a.user_id AND o.records_deleted_at IS NULL
    ) AND NOT EXISTS (
      SELECT 1 FROM public.current_program_access(a.user_id) o WHERE o.records_deleted_at IS NULL
    ) THEN
      DELETE FROM health_clearances WHERE user_id = a.user_id;
      DELETE FROM service_consents WHERE user_id = a.user_id;
      -- conta antiga: só a triagem respondida durante as compras
      DELETE FROM par_q_responses q WHERE q.user_id = a.user_id AND (
        NOT EXISTS (SELECT 1 FROM legacy_accounts l WHERE l.user_id = a.user_id)
        OR EXISTS (SELECT 1 FROM program_access o WHERE o.user_id = a.user_id
                   AND q.submitted_at BETWEEN o.created_at AND coalesce(o.revoked_at, o.expires_at)));
    END IF;
    v_count := v_count + 1;
  END LOOP;
  PERFORM set_config('entrega.limpeza_12_meses', '', true);
  RETURN v_count;
END;
$function$;

-- 13) Quem pode chamar cada função -------------------------------------------------------------------------
DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN (
      'block_record_change','require_trainer','program_access_is_open','current_program_access','uses_program',
      'current_consent_id','par_q_state','program_gate','lock_student','my_program_status','accept_service_terms',
      'withdraw_service_consent','enforce_health_data_consent','enforce_par_q','protect_program_plan_delete',
      'enforce_workout_plan_review','enforce_session_plan_approved',
      'program_generation_check','save_program_draft','without_weeks_5_to_8','block2_draft','record_plan_approval',
      'assert_program_approvable','admin_approve_plan','admin_approve_block2','request_block2_review',
      'admin_plans_for_review','admin_release_access','admin_revoke_access','admin_decide_clearance',
      'admin_program_buyers','admin_plan_loads','admin_plan_history','admin_data_requests','capture_load_history',
      'capture_session_loads','add_load_history','admin_purge_old_records','my_data_export','request_data_deletion','admin_delete_student')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    IF f.proname LIKE 'admin\_%' OR f.proname IN ('my_program_status','accept_service_terms','withdraw_service_consent',
      'request_block2_review','my_data_export','request_data_deletion') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    ELSIF f.proname IN ('program_generation_check', 'save_program_draft') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
    ELSIF f.proname = 'program_access_is_open' THEN
      -- usada na regra de leitura dos planos; só responde sim ou não
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', f.sig);
    END IF;
  END LOOP;
END $$;

-- 14) Termo e Política de Privacidade, versão 2 ---------------------------------------------------------------
WITH texto AS (
  SELECT
$termo$[
 {"title":"1. O que é o serviço","body":["Plano individual de treino de hipertrofia de 8 semanas, para academia, montado a partir das suas respostas no aplicativo. Um rascunho é gerado com apoio de inteligência artificial. O profissional revisa e aprova o treino antes de ele aparecer para você, com o nome dele, o registro no CREF e a data da aprovação.","O plano é feito em duas partes, cada uma com validade de até 30 dias: semanas 1 a 4 e semanas 5 a 8. A primeira parte é entregue em até 48 horas depois do questionário completo e da triagem aprovada. O acesso ao aplicativo vale por 60 dias a partir dessa entrega.","Na semana 4, você pede a revisão no aplicativo. Suas cargas já ficam registradas; no pedido, você escreve as repetições e o que sentiu. O profissional ajusta e libera as semanas 5 a 8 em até 48 horas depois do pedido. Sem essa revisão, as semanas 5 a 8 não abrem.","Está incluída 1 troca de exercício por e-mail em até 14 dias. Não estão incluídos acompanhamento semanal, avaliação física presencial, plano alimentar nem atendimento por WhatsApp."]},
 {"title":"2. Como é o atendimento a distância","body":["O atendimento é uma teleconsulta individual feita em forma assíncrona: você responde no aplicativo e o profissional analisa depois, sem encontro ao vivo. O profissional não vê você treinar. A técnica depende da sua execução e das orientações escritas.","Suas respostas precisam ser verdadeiras e completas. Responda em um lugar com privacidade. Você precisa de internet e de um celular ou computador para usar o aplicativo; o profissional responde por manter o atendimento disponível do lado dele.","Se tiver dúvida sobre um exercício, escreva para o e-mail de contato antes de fazer. Pare o exercício e procure atendimento médico se sentir dor no peito, falta de ar fora do normal, tontura ou dor que piora durante o movimento."]},
 {"title":"3. Suas escolhas","body":["Você pode recusar o atendimento a distância e pode interrompê-lo a qualquer momento. O profissional também pode interromper, recomendar atendimento presencial ou pedir atestado médico quando a sua segurança exigir. O atendimento presencial não faz parte deste serviço. Se houver interrupção, as condições são combinadas por e-mail, sem tirar os seus direitos de consumidora ou consumidor.","Você pode pedir esclarecimentos antes ou depois de aceitar este termo e pode baixar uma cópia do seu registro no próprio aplicativo."]},
 {"title":"4. Triagem de saúde","body":["Se a triagem indicar a necessidade de liberação médica, o treino não é montado até o profissional receber e analisar essa liberação, enviada por e-mail. Você pode esperar a liberação ou pedir o reembolso integral."]},
 {"title":"5. Sigilo: nada de gravação","body":["O atendimento envolve dados pessoais e de saúde. Por isso, você e o profissional não podem gravar, fotografar, capturar a tela nem compartilhar o conteúdo que mostre esses dados. Isso não impede você de baixar e guardar a cópia do seu próprio registro. Qualquer gravação sem dados pessoais ou de saúde precisa ser combinada por escrito antes."]},
 {"title":"6. Sem promessa de resultado","body":["O resultado depende da sua frequência, alimentação, sono e saúde. O profissional não garante mudança de peso, de medidas ou ausência de dor."]},
 {"title":"7. Registro do atendimento","body":["Ficam registrados o seu aceite, com versão, data e hora; as respostas do questionário e da triagem; o objetivo; a forma de atendimento; as cargas anotadas; e cada treino aprovado, com nome, CREF, data e validade. O registro é guardado em ambiente com acesso restrito, pelo prazo da Política de Privacidade."]},
 {"title":"8. Preço e arrependimento","body":["O preço e a forma de pagamento são os que você viu na página de compra. O pagamento é único. Você pode desistir em até 7 dias após a compra e receber o valor integral (art. 49 do Código de Defesa do Consumidor), pelo e-mail de contato."]},
 {"title":"9. Dados pessoais","body":["Os dados são tratados como descrito na Política de Privacidade. O uso dos dados de saúde tem uma autorização separada, que você pode retirar a qualquer momento no aplicativo ou por e-mail. Sem essa autorização, não é possível montar nem ajustar o treino."]},
 {"title":"Profissional responsável","body":["Alex Fonseca Chaves Griebeler, treinador, CREF 009091-G/DF, CPF 086.420.837-51. Contato: alex@fabrikbrasil.com e WhatsApp (61) 99974-3974."]}
]$termo$::jsonb AS sections,
$priv$[
 {"title":"Quem cuida dos seus dados","body":["Alex Fonseca Chaves Griebeler, CREF 009091-G/DF, CPF 086.420.837-51. Contato: alex@fabrikbrasil.com e WhatsApp (61) 99974-3974."]},
 {"title":"Que dados coletamos","body":["Dados da conta: nome, e-mail e, se você escolher, foto. Dados do treino: sexo, data de nascimento, idade, altura, peso, objetivo, rotina, experiência, preferências, treinos feitos, cargas, esforço e observações.","Dados de saúde: respostas da triagem, dores, lesões, o que você escrever sobre a sua saúde, sono, estresse e a decisão sobre a liberação médica. A LGPD trata dados de saúde como sensíveis (art. 5º, II)."]},
 {"title":"Para que usamos","body":["Para montar, revisar e ajustar o seu treino, manter o registro do atendimento e responder a dúvidas, trocas e reembolsos. Usamos os dados de saúde com a sua autorização específica (art. 11, I, da LGPD). Não vendemos seus dados, não usamos para propaganda e não publicamos nada sobre você."]},
 {"title":"Com quem compartilhamos","body":["Kiwify, para o pagamento. Lovable Cloud, onde o aplicativo e os dados ficam guardados. Google, se você escolher entrar com a conta Google. Serviço de e-mail, quando você escreve para nós.","Para gerar o rascunho, o Lovable AI Gateway repassa o pedido a modelos da OpenAI, do Google ou da Anthropic, que podem processar os dados fora do Brasil. Enviamos sexo, idade, altura, peso, objetivo, rotina, experiência, preferências de treino e de aparelhos, sono, estresse, dores, lesões e o texto que você escrever sobre a sua saúde. Em contas criadas antes desta versão, também pode ir um resumo dos treinos já feitos, com frequência, esforço e cargas. Não enviamos os campos de nome e e-mail nem as respostas da triagem. Não escreva nomes, documentos ou contatos no campo de saúde. Essas medidas reduzem, mas não eliminam, a chance de você ser identificada ou identificado."]},
 {"title":"Por quanto tempo guardamos","body":["O registro do atendimento (aceite, triagem, liberação médica e treinos aprovados) fica guardado por até 12 meses após a entrega e depois é apagado. Os dados da compra ficam pelo prazo exigido pela lei fiscal. Se você pedir a exclusão, apagamos a conta e os dados de uso; o registro do atendimento e os dados da compra ficam só pelos prazos acima e pelos motivos que a lei permite."]},
 {"title":"Seus direitos","body":["Em Configurações, você pode baixar uma cópia dos dados, pedir a exclusão e retirar a autorização de uso dos dados de saúde. Também pode pedir acesso, correção ou informações pelo e-mail de contato. Respondemos em até 15 dias. Se retirar a autorização, não conseguimos montar nem ajustar o treino."]},
 {"title":"Segurança","body":["O acesso do profissional é feito com conta própria. O rascunho não aparece para você antes da aprovação. Cada pessoa só acessa os próprios dados. Não envie dados de saúde por WhatsApp. A liberação médica deve ser enviada só por e-mail."]}
]$priv$::jsonb AS privacy_sections
), novo AS (
  INSERT INTO public.service_terms(version, sections, privacy_sections, content_hash, effective_at, is_current)
  SELECT '2', sections, privacy_sections,
    encode(sha256(convert_to(sections::text || privacy_sections::text, 'UTF8')), 'hex'), DATE '2026-11-30',
    NOT EXISTS (SELECT 1 FROM public.service_terms WHERE is_current)
  FROM texto
  ON CONFLICT (version) DO NOTHING
  RETURNING 1
)
SELECT count(*) FROM novo;
