-- Cópia reduzida do banco em uso (30/11/2026), só para testar a migração fora do app.
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE TABLE auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb, created_at timestamptz DEFAULT now());
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.role', true), '') $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO anon, authenticated, service_role;
CREATE TYPE public.app_role AS ENUM ('admin', 'user');
CREATE TABLE user_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, role app_role NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id, role));
CREATE TABLE profiles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE, name text NOT NULL, gender text, age int, height int, weight numeric, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), terms_accepted_at timestamptz, privacy_accepted_at timestamptz, terms_version text DEFAULT '1.0', avatar_url text, birth_date date);
CREATE TABLE beta_premium_config (id int PRIMARY KEY DEFAULT 1, is_active boolean NOT NULL DEFAULT false, max_slots int NOT NULL DEFAULT 30, slots_used int NOT NULL DEFAULT 0, default_duration_days int NOT NULL DEFAULT 30, started_at timestamptz, ended_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE subscriptions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL UNIQUE, stripe_customer_id text, stripe_subscription_id text, plan_type text NOT NULL DEFAULT 'free', status text NOT NULL DEFAULT 'active', current_period_start timestamptz, current_period_end timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), is_beta_grant boolean NOT NULL DEFAULT false);
CREATE TABLE user_onboarding_data (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE, goal text, goals text[] DEFAULT '{}', has_health_conditions boolean DEFAULT false, health_description text DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE par_q_responses (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, version int NOT NULL, answers jsonb NOT NULL DEFAULT '{}', any_yes boolean NOT NULL DEFAULT false, submitted_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE workout_plans (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, plan_name text NOT NULL, description text, weekly_frequency int NOT NULL, session_duration text NOT NULL, periodization text, plan_data jsonb NOT NULL, is_active boolean DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz, user_rating int, rating_notes text, rated_at timestamptz);
CREATE TABLE workout_sessions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, workout_plan_id uuid REFERENCES workout_plans(id) ON DELETE SET NULL, workout_day text NOT NULL, workout_name text NOT NULL, started_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz, duration_minutes int, total_sets int NOT NULL DEFAULT 0, completed_sets int NOT NULL DEFAULT 0, exercises_data jsonb, status text NOT NULL DEFAULT 'in_progress', created_at timestamptz NOT NULL DEFAULT now(), perceived_effort int, session_notes text);
CREATE TABLE exercise_loads (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, workout_plan_id uuid NOT NULL REFERENCES workout_plans(id) ON DELETE CASCADE, workout_day text NOT NULL, exercise_name text NOT NULL, load_value text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id, workout_plan_id, workout_day, exercise_name));
CREATE TABLE learning_context_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL);
CREATE TABLE notification_preferences (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL UNIQUE);
CREATE TABLE notifications (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL);
CREATE TABLE prescription_feedback (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL);
CREATE TABLE push_subscriptions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL);
CREATE TABLE rate_limits (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL);
CREATE TABLE user_achievements (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE);
CREATE TABLE user_streaks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE);
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['workout_plans','workout_sessions','exercise_loads','profiles','user_onboarding_data'] LOOP
    EXECUTE format('CREATE POLICY own ON public.%I FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)', t);
  END LOOP;
END $$;
CREATE POLICY r ON par_q_responses FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY i ON par_q_responses FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY r ON subscriptions FOR SELECT USING (auth.uid() = user_id);
CREATE FUNCTION public.has_role(_user_id uuid, _role app_role) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$ SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role) $$;
CREATE FUNCTION public.handle_new_user() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$ BEGIN INSERT INTO public.profiles(user_id, name) VALUES (NEW.id, coalesce(NEW.email, 'Usuário')); RETURN NEW; END $$;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
CREATE FUNCTION public.handle_new_user_subscription() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_config RECORD; v_grant_premium BOOLEAN := false; v_period_end TIMESTAMPTZ := NULL;
BEGIN
  SELECT * INTO v_config FROM public.beta_premium_config WHERE id = 1 FOR UPDATE;
  IF FOUND AND v_config.is_active AND v_config.slots_used < v_config.max_slots THEN
    v_grant_premium := true; v_period_end := now() + (v_config.default_duration_days || ' days')::interval;
  END IF;
  IF v_grant_premium THEN
    INSERT INTO public.subscriptions (user_id, plan_type, status, is_beta_grant, current_period_start, current_period_end) VALUES (NEW.user_id, 'premium', 'active', true, now(), v_period_end);
    UPDATE public.beta_premium_config SET slots_used = slots_used + 1 WHERE id = 1;
  ELSE
    INSERT INTO public.subscriptions (user_id, plan_type, status) VALUES (NEW.user_id, 'free', 'active');
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER on_profile_created_create_subscription AFTER INSERT ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.handle_new_user_subscription();
CREATE FUNCTION public.enforce_workout_plan_limit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_count int; v_premium boolean;
BEGIN
  SELECT (plan_type = 'premium' AND status = 'active') INTO v_premium FROM public.subscriptions WHERE user_id = NEW.user_id;
  IF v_premium IS TRUE THEN RETURN NEW; END IF;
  SELECT count(*) INTO v_count FROM public.workout_plans WHERE user_id = NEW.user_id AND is_active = true;
  IF v_count >= 1 THEN RAISE EXCEPTION 'Free users are limited to 1 active workout plan.'; END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER enforce_plan_limit_trigger BEFORE INSERT ON public.workout_plans FOR EACH ROW EXECUTE FUNCTION public.enforce_workout_plan_limit();
INSERT INTO beta_premium_config(id, is_active, slots_used) VALUES (1, true, 4);
INSERT INTO auth.users(id, email, email_confirmed_at) VALUES ('52dc8c97-d467-4b6a-bb28-1872bea9436a', 'treinador@teste.local', now());
INSERT INTO user_roles(user_id, role) VALUES ('52dc8c97-d467-4b6a-bb28-1872bea9436a', 'admin');
INSERT INTO auth.users(id, email, email_confirmed_at) SELECT ('00000000-0000-4000-8000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'antiga' || i || '@teste.local', now() FROM generate_series(1, 14) i;
