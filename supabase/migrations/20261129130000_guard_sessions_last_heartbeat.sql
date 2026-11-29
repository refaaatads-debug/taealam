BEGIN;

CREATE OR REPLACE FUNCTION public.guard_sessions_client_writes()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  -- Only direct client writes (PostgREST roles). RPCs/triggers run as owner, service_role is exempt.
  IF current_user NOT IN ('authenticated','anon') THEN RETURN NEW; END IF;
  IF auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::public.app_role) THEN RETURN NEW; END IF;

  IF OLD.ended_at IS NOT NULL THEN
    -- already settled: billing and timing fields are frozen
    NEW.started_at := OLD.started_at;
    NEW.ended_at := OLD.ended_at;
    NEW.duration_seconds := OLD.duration_seconds;
    NEW.duration_minutes := OLD.duration_minutes;
  ELSE
    IF NEW.started_at IS DISTINCT FROM OLD.started_at THEN
      IF OLD.started_at IS NOT NULL THEN
        NEW.started_at := OLD.started_at;
      ELSIF NEW.started_at IS NOT NULL THEN
        NEW.started_at := LEAST(GREATEST(NEW.started_at, now() - interval '10 minutes'), now());
      END IF;
    END IF;
    IF NEW.ended_at IS NOT NULL THEN
      -- client is ending the session: server clock decides the end and the duration
      NEW.ended_at := now();
      NEW.duration_seconds := public.session_billable_seconds(NEW.started_at, now(), OLD.counted_seconds, OLD.last_heartbeat_at);
    ELSE
      NEW.duration_seconds := OLD.duration_seconds;
      NEW.duration_minutes := OLD.duration_minutes;
    END IF;
  END IF;
  NEW.deducted_minutes := OLD.deducted_minutes;
  NEW.teacher_earning := OLD.teacher_earning;
  NEW.short_session := OLD.short_session;
  NEW.gross_amount := OLD.gross_amount;
  NEW.platform_fee := OLD.platform_fee;
  NEW.teacher_base_amount := OLD.teacher_base_amount;
  NEW.vat_amount := OLD.vat_amount;
  NEW.net_amount := OLD.net_amount;
  NEW.platform_fee_rate_snapshot := OLD.platform_fee_rate_snapshot;
  NEW.vat_rate_snapshot := OLD.vat_rate_snapshot;
  NEW.counted_seconds := OLD.counted_seconds;
  -- heartbeat time is server-written only (heartbeat_session); a client must not move it
  NEW.last_heartbeat_at := OLD.last_heartbeat_at;
  RETURN NEW;
END;
$function$;

COMMIT;
