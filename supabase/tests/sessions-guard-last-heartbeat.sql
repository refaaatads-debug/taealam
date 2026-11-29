-- Scratch test: a participant cannot write sessions.last_heartbeat_at directly;
-- the heartbeat_session RPC still updates it. Run on a SCRATCH database after migration 20261129130000.
BEGIN;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users(id) VALUES ('00000000-0000-0000-0000-0000000000a1'),('00000000-0000-0000-0000-0000000000ff');
INSERT INTO public.profiles(user_id, full_name) SELECT id, 'scratch' FROM auth.users;
INSERT INTO public.bookings(id, student_id, teacher_id, scheduled_at, status, teacher_hourly_rate_snapshot)
VALUES ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000ff', now() - interval '30 minutes','confirmed',40);
INSERT INTO public.sessions(booking_id, started_at, last_heartbeat_at)
VALUES ('00000000-0000-0000-0000-000000000101', now() - interval '30 minutes', now() - interval '20 minutes');
SET LOCAL session_replication_role = origin;

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, UPDATE ON public.sessions, public.bookings TO authenticated;
GRANT SELECT ON public.user_roles TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated;

-- 1) direct participant write of last_heartbeat_at is ignored
SET LOCAL request.jwt.claim.role = 'authenticated';
SET LOCAL request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
SET LOCAL ROLE authenticated;
UPDATE public.sessions SET last_heartbeat_at = now() - interval '29 minutes 59 seconds', counted_seconds = 9999
WHERE booking_id = '00000000-0000-0000-0000-000000000101';
RESET ROLE;
DO $$ BEGIN
  IF (SELECT last_heartbeat_at FROM public.sessions WHERE booking_id = '00000000-0000-0000-0000-000000000101') <> now() - interval '20 minutes' THEN
    RAISE EXCEPTION 'direct write of last_heartbeat_at was NOT ignored';
  END IF;
  IF (SELECT counted_seconds FROM public.sessions WHERE booking_id = '00000000-0000-0000-0000-000000000101') <> 0 THEN
    RAISE EXCEPTION 'counted_seconds changed by direct write';
  END IF;
END $$;

-- 2) the real heartbeat RPC (participant) still moves last_heartbeat_at and counted_seconds
SET LOCAL request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
SET LOCAL ROLE authenticated;
SELECT public.heartbeat_session('00000000-0000-0000-0000-000000000101'::uuid, 600);
RESET ROLE;
DO $$ BEGIN
  IF (SELECT last_heartbeat_at FROM public.sessions WHERE booking_id = '00000000-0000-0000-0000-000000000101') <> now() THEN
    RAISE EXCEPTION 'heartbeat_session no longer updates last_heartbeat_at';
  END IF;
  IF (SELECT counted_seconds FROM public.sessions WHERE booking_id = '00000000-0000-0000-0000-000000000101') <> 600 THEN
    RAISE EXCEPTION 'heartbeat_session no longer updates counted_seconds';
  END IF;
END $$;
SELECT 'sessions-guard-last-heartbeat: OK' AS result;
ROLLBACK;
