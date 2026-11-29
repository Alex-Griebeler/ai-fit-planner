-- Trava de aprovação do treinador + fecha a brecha do premium.
--
-- 1) subscriptions: a aluna só LÊ a própria assinatura. Quem grava é o
--    servidor (trigger SECURITY DEFINER de novo usuário e funções admin com
--    service role). Antes, qualquer aluna logada conseguia se dar premium.
-- 2) workout_plans: todo plano novo nasce "pending_review". Só o treinador
--    (admin) ou o servidor aprovam. A aluna não muda o status nem o conteúdo
--    do plano. Planos já existentes ficam "approved" (não mudam para ninguém).

-- 1) subscriptions -----------------------------------------------------------
DROP POLICY IF EXISTS "Users can insert own subscription" ON public.subscriptions;
DROP POLICY IF EXISTS "Users can update own subscription" ON public.subscriptions;

-- 2) workout_plans: colunas de revisão --------------------------------------
ALTER TABLE public.workout_plans
  ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid,
  ADD COLUMN IF NOT EXISTS trainer_note text;

-- Existentes ficaram 'approved' pelo default acima; daqui em diante o padrão é revisão.
ALTER TABLE public.workout_plans ALTER COLUMN review_status SET DEFAULT 'pending_review';

ALTER TABLE public.workout_plans DROP CONSTRAINT IF EXISTS workout_plans_review_status_check;
ALTER TABLE public.workout_plans
  ADD CONSTRAINT workout_plans_review_status_check
  CHECK (review_status IN ('pending_review', 'approved'));

CREATE INDEX IF NOT EXISTS idx_workout_plans_review_pending
  ON public.workout_plans(created_at)
  WHERE review_status = 'pending_review' AND is_active = true;

-- Quem pode aprovar/alterar plano: treinador (admin), service role ou conexão
-- direta do banco (sem usuário de app).
CREATE OR REPLACE FUNCTION public.is_plan_reviewer()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT coalesce(auth.role(), '') = 'service_role'
      OR auth.uid() IS NULL
      OR public.has_role(auth.uid(), 'admin'::app_role)
$function$;

CREATE OR REPLACE FUNCTION public.enforce_workout_plan_review()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF public.is_plan_reviewer() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.review_status := 'pending_review';
    NEW.reviewed_at := NULL;
    NEW.reviewed_by := NULL;
    NEW.trainer_note := NULL;
    RETURN NEW;
  END IF;

  -- UPDATE feito pela aluna: conteúdo e revisão são do treinador.
  IF NEW.plan_data IS DISTINCT FROM OLD.plan_data THEN
    RAISE EXCEPTION 'O plano só pode ser alterado pelo treinador';
  END IF;

  NEW.review_status := OLD.review_status;
  NEW.reviewed_at := OLD.reviewed_at;
  NEW.reviewed_by := OLD.reviewed_by;
  NEW.trainer_note := OLD.trainer_note;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_enforce_workout_plan_review ON public.workout_plans;
CREATE TRIGGER trg_enforce_workout_plan_review
BEFORE INSERT OR UPDATE ON public.workout_plans
FOR EACH ROW
EXECUTE FUNCTION public.enforce_workout_plan_review();

-- replace_active_plan passa a devolver o status de revisão ---------------------
CREATE OR REPLACE FUNCTION public.replace_active_plan(
  p_plan_name text,
  p_description text DEFAULT NULL::text,
  p_weekly_frequency integer DEFAULT 3,
  p_session_duration text DEFAULT '60min'::text,
  p_periodization text DEFAULT NULL::text,
  p_plan_data jsonb DEFAULT '{}'::jsonb,
  p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid;
  v_new_plan record;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  UPDATE workout_plans
  SET is_active = false
  WHERE user_id = v_user_id AND is_active = true;

  INSERT INTO workout_plans (
    user_id, plan_name, description, weekly_frequency,
    session_duration, periodization, plan_data, is_active, expires_at
  )
  VALUES (
    v_user_id, p_plan_name, p_description, p_weekly_frequency,
    p_session_duration, p_periodization, p_plan_data, true, p_expires_at
  )
  RETURNING * INTO v_new_plan;

  RETURN jsonb_build_object(
    'id', v_new_plan.id,
    'user_id', v_new_plan.user_id,
    'plan_name', v_new_plan.plan_name,
    'description', v_new_plan.description,
    'weekly_frequency', v_new_plan.weekly_frequency,
    'session_duration', v_new_plan.session_duration,
    'periodization', v_new_plan.periodization,
    'plan_data', v_new_plan.plan_data,
    'is_active', v_new_plan.is_active,
    'created_at', v_new_plan.created_at,
    'expires_at', v_new_plan.expires_at,
    'review_status', v_new_plan.review_status,
    'reviewed_at', v_new_plan.reviewed_at,
    'trainer_note', v_new_plan.trainer_note
  );
END;
$function$;

-- Painel do treinador ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_plans_for_review(p_include_reviewed boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'Acesso restrito ao treinador';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(s.obj ORDER BY s.pending DESC, s.created_at)
    FROM (
      SELECT
        (wp.review_status = 'pending_review') AS pending,
        wp.created_at,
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
          'plan_data', wp.plan_data,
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
            ORDER BY q.submitted_at DESC
            LIMIT 1
          )
        ) AS obj
      FROM workout_plans wp
      WHERE wp.is_active = true
        AND (
          wp.review_status = 'pending_review'
          OR (p_include_reviewed AND wp.reviewed_at > now() - interval '30 days')
        )
    ) s
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_approve_plan(
  p_plan_id uuid,
  p_plan_data jsonb DEFAULT NULL,
  p_trainer_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_plan record;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'Acesso restrito ao treinador';
  END IF;

  IF p_plan_data IS NOT NULL AND (
    jsonb_typeof(p_plan_data->'workouts') IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_plan_data->'workouts') = 0
  ) THEN
    RAISE EXCEPTION 'Plano inválido: sem treinos';
  END IF;

  UPDATE workout_plans
  SET plan_data = coalesce(p_plan_data, plan_data),
      review_status = 'approved',
      reviewed_at = now(),
      reviewed_by = auth.uid(),
      trainer_note = nullif(btrim(coalesce(p_trainer_note, '')), '')
  WHERE id = p_plan_id
  RETURNING id, review_status, reviewed_at INTO v_plan;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plano não encontrado';
  END IF;

  RETURN jsonb_build_object('id', v_plan.id, 'review_status', v_plan.review_status, 'reviewed_at', v_plan.reviewed_at);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_plans_for_review(boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_approve_plan(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_plans_for_review(boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_approve_plan(uuid, jsonb, text) TO authenticated;
REVOKE ALL ON FUNCTION public.is_plan_reviewer() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_plan_reviewer() TO authenticated, service_role;

-- Sessão de treino só em plano aprovado (trava também pela API, não só na tela).
-- A aluna não cria sessão sem plano, nem em plano que não é dela ou não aprovado.
-- Exceção: o banco zera o vínculo (ON DELETE SET NULL) quando um plano é excluído.
CREATE OR REPLACE FUNCTION public.enforce_session_plan_approved()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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

  IF NOT EXISTS (
    SELECT 1 FROM workout_plans wp
    WHERE wp.id = NEW.workout_plan_id
      AND wp.user_id = NEW.user_id
      AND wp.review_status = 'approved'
  ) THEN
    RAISE EXCEPTION 'Este plano ainda está com o treinador para revisão';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_enforce_session_plan_approved ON public.workout_sessions;
CREATE TRIGGER trg_enforce_session_plan_approved
BEFORE INSERT OR UPDATE ON public.workout_sessions
FOR EACH ROW
EXECUTE FUNCTION public.enforce_session_plan_approved();
