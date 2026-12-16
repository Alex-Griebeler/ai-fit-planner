-- Limpeza de 12 meses passa a rodar sozinha, todo dia, sem depender de o painel do treinador ser aberto.
-- A regra não muda: o corpo de purge_old_records() é o mesmo de admin_purge_old_records(), sem a checagem de treinador.
-- admin_purge_old_records() continua existindo para o painel, agora só checa o treinador e chama a função interna.
-- Pode rodar mais de uma vez: CREATE OR REPLACE e cron.schedule com nome fixo (substitui o agendamento de mesmo nome).

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

CREATE OR REPLACE FUNCTION public.purge_old_records()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  a program_access%ROWTYPE;
  v_count int := 0;
BEGIN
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

-- Ninguém do app chama a função interna: só o agendamento (postgres) e o painel, pela função abaixo.
REVOKE ALL ON FUNCTION public.purge_old_records() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_purge_old_records()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.require_trainer();
  RETURN public.purge_old_records();
END;
$function$;

-- Todo dia às 06:15 UTC (03:15 em Brasília).
SELECT cron.schedule('limpeza-12-meses', '15 6 * * *', $$SELECT public.purge_old_records()$$);
