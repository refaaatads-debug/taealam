-- Scratch test: sessions are billed on actual used (counted) time, never above wall-clock.
-- Run after migration 20261129120000 on a SCRATCH database only. Everything rolls back.
BEGIN;
SET LOCAL session_replication_role = replica;  -- skip FKs/triggers only while inserting fixtures

INSERT INTO auth.users(id) VALUES
  ('00000000-0000-0000-0000-0000000000a1'),('00000000-0000-0000-0000-0000000000a2'),
  ('00000000-0000-0000-0000-0000000000a3'),('00000000-0000-0000-0000-0000000000a4'),
  ('00000000-0000-0000-0000-0000000000ff');

INSERT INTO public.profiles(user_id, full_name)
SELECT id, 'scratch ' || right(id::text, 2) FROM auth.users;

-- four students, each with one 500-minute package and one live booking/session started 30 min ago
INSERT INTO public.user_subscriptions(user_id, ends_at, remaining_minutes, is_active)
SELECT u, now() + interval '30 days', 500, true
FROM (VALUES ('00000000-0000-0000-0000-0000000000a1'::uuid),('00000000-0000-0000-0000-0000000000a2'),
             ('00000000-0000-0000-0000-0000000000a3'),('00000000-0000-0000-0000-0000000000a4')) v(u);

INSERT INTO public.bookings(id, student_id, teacher_id, scheduled_at, status, teacher_hourly_rate_snapshot)
SELECT ('00000000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid,
       ('00000000-0000-0000-0000-0000000000a' || n)::uuid,
       '00000000-0000-0000-0000-0000000000ff', now() - interval '30 minutes', 'confirmed', 40
FROM generate_series(1,4) n;

-- 1 normal: counted 600 s, last beat 5 s ago     -> 605 s (11 min), wall is 1800 s (30 min)
-- 2 no counted_seconds (mobile / old row)         -> wall 1800 s (30 min), unchanged behaviour
-- 3 client stopped beating 25 min ago at 60 s     -> 60 + 1500 = 1560 s (26 min), no free time
-- 4 direct client write (fallback path), counted 300, beat 5 s ago -> 305 s (6 min)
INSERT INTO public.sessions(booking_id, started_at, counted_seconds, last_heartbeat_at)
SELECT ('00000000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid,
       now() - interval '30 minutes', c, now() - make_interval(secs => hb)
FROM (VALUES (1, 600, 5), (2, 0, 5), (3, 60, 1500), (4, 300, 5)) v(n, c, hb);
SET LOCAL session_replication_role = origin;

-- helper: pure assertions
DO $$ BEGIN
  IF public.session_billable_seconds(now()-interval '30 minutes', now(), 600, now()-interval '5 seconds') <> 605 THEN RAISE EXCEPTION 'helper normal'; END IF;
  IF public.session_billable_seconds(now()-interval '30 minutes', now(), 0, now()) <> 1800 THEN RAISE EXCEPTION 'helper no counted'; END IF;
  IF public.session_billable_seconds(now()-interval '30 minutes', now(), 5000, now()) <> 1800 THEN RAISE EXCEPTION 'helper must not exceed wall-clock'; END IF;
  IF public.session_billable_seconds(now()-interval '30 minutes', now(), 600, NULL) <> 1800 THEN RAISE EXCEPTION 'helper no heartbeat'; END IF;
  IF public.session_billable_seconds(NULL, now(), 600, now()) <> 0 THEN RAISE EXCEPTION 'helper no start'; END IF;
END $$;

-- normal end through the RPC, as service role
SET LOCAL request.jwt.claim.role = 'service_role';
SELECT public.end_live_session(p_booking_id => '00000000-0000-0000-0000-000000000101');
SELECT public.end_live_session(p_booking_id => '00000000-0000-0000-0000-000000000102');
SELECT public.end_live_session(p_booking_id => '00000000-0000-0000-0000-000000000103');

-- fallback: participant writes ended_at directly; server decides duration with the same rule
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, UPDATE ON public.sessions, public.bookings TO authenticated;
GRANT SELECT ON public.user_roles TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated;
SET LOCAL request.jwt.claim.role = 'authenticated';
SET LOCAL request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a4';
SET LOCAL ROLE authenticated;
UPDATE public.sessions SET ended_at = now(), duration_seconds = 99999
WHERE booking_id = '00000000-0000-0000-0000-000000000104';
RESET ROLE;

DO $$
DECLARE r record; exp jsonb := '{"101":[605,11],"102":[1800,30],"103":[1560,26],"104":[305,6]}';
BEGIN
  FOR r IN SELECT right(booking_id::text, 3) k, duration_seconds, duration_minutes, deducted_minutes
           FROM public.sessions WHERE booking_id::text LIKE '00000000-0000-0000-0000-0000000001%' LOOP
    IF r.duration_seconds <> (exp->r.k->>0)::int OR r.duration_minutes <> (exp->r.k->>1)::int
       OR r.deducted_minutes <> (exp->r.k->>1)::int THEN
      RAISE EXCEPTION 'session %: got % s / % min / deducted %, expected %', r.k, r.duration_seconds, r.duration_minutes, r.deducted_minutes, exp->r.k;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.sessions WHERE booking_id::text LIKE '00000000-0000-0000-0000-0000000001%' AND ended_at IS NOT NULL) <> 4 THEN
    RAISE EXCEPTION 'not all sessions ended';
  END IF;
  -- package balances dropped by exactly the billed minutes
  IF (SELECT remaining_minutes FROM public.user_subscriptions WHERE user_id = '00000000-0000-0000-0000-0000000000a1') <> 489 THEN RAISE EXCEPTION 'balance 1'; END IF;
  IF (SELECT remaining_minutes FROM public.user_subscriptions WHERE user_id = '00000000-0000-0000-0000-0000000000a2') <> 470 THEN RAISE EXCEPTION 'balance 2'; END IF;
END $$;
SELECT 'session-billing-counted-time: OK' AS result;
ROLLBACK;
