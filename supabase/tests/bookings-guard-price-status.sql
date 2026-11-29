-- Run inside a scratch DB or a rolled-back transaction, never to commit.
-- Expects the migration to be applied. Raises on failure.
BEGIN;
SELECT set_config('request.jwt.claim.role','service_role',true);
INSERT INTO auth.users(id,aud,role,email,created_at,updated_at)
SELECT ('bb290000-0000-4000-8000-00000000000'||n)::uuid,'authenticated','authenticated',
  'bookings-guard-'||n||'@example.invalid',now(),now() FROM generate_series(1,2) n;
INSERT INTO public.user_roles(user_id,role) VALUES ('bb290000-0000-4000-8000-000000000002','teacher') ON CONFLICT DO NOTHING;
INSERT INTO public.teacher_profiles(user_id,hourly_rate,is_approved)
VALUES ('bb290000-0000-4000-8000-000000000002',30,true)
ON CONFLICT(user_id) DO UPDATE SET hourly_rate=30,is_approved=true;
INSERT INTO public.bookings(id,student_id,teacher_id,scheduled_at,status,duration_minutes,price)
VALUES ('bb290000-0000-4000-8000-0000000000a1','bb290000-0000-4000-8000-000000000001','bb290000-0000-4000-8000-000000000002',now()+interval '1 day','confirmed',60,0),
       ('bb290000-0000-4000-8000-0000000000a2','bb290000-0000-4000-8000-000000000001','bb290000-0000-4000-8000-000000000002',now()+interval '3 day','confirmed',60,0);
GRANT USAGE ON SCHEMA public,auth TO authenticated;
GRANT SELECT,UPDATE ON public.bookings TO authenticated;
GRANT SELECT ON public.teacher_profiles,public.user_roles TO authenticated;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bb290000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"bb290000-0000-4000-8000-000000000001","role":"authenticated"}',true);
-- student: cannot complete, cannot set absurd price
UPDATE public.bookings SET status='completed', price=99999 WHERE id='bb290000-0000-4000-8000-0000000000a1';
DO $$ DECLARE r record; BEGIN
  SELECT status::text s, price p INTO r FROM public.bookings WHERE id='bb290000-0000-4000-8000-0000000000a1';
  IF r.s <> 'confirmed' THEN RAISE EXCEPTION 'FAIL: student completed booking (%)', r.s; END IF;
  IF r.p <> 0 THEN RAISE EXCEPTION 'FAIL: student set price (%)', r.p; END IF;
END $$;
-- student: legit earning write once (30/h, 60 min -> 30), then cannot change it
UPDATE public.bookings SET price=30 WHERE id='bb290000-0000-4000-8000-0000000000a1';
UPDATE public.bookings SET price=60 WHERE id='bb290000-0000-4000-8000-0000000000a1';
DO $$ DECLARE p numeric; BEGIN
  SELECT price INTO p FROM public.bookings WHERE id='bb290000-0000-4000-8000-0000000000a1';
  IF p <> 30 THEN RAISE EXCEPTION 'FAIL: write-once price broken (%)', p; END IF;
END $$;
-- cancelling still works, and cancelled cannot be reopened
UPDATE public.bookings SET status='cancelled', session_status='cancelled' WHERE id='bb290000-0000-4000-8000-0000000000a2';
UPDATE public.bookings SET status='confirmed' WHERE id='bb290000-0000-4000-8000-0000000000a2';
DO $$ DECLARE s text; BEGIN
  SELECT status::text INTO s FROM public.bookings WHERE id='bb290000-0000-4000-8000-0000000000a2';
  IF s <> 'cancelled' THEN RAISE EXCEPTION 'FAIL: cancel/reopen (%)', s; END IF;
END $$;
-- server-side (non client role) can still complete
RESET ROLE;
UPDATE public.bookings SET status='completed' WHERE id='bb290000-0000-4000-8000-0000000000a1';
DO $$ DECLARE s text; BEGIN
  SELECT status::text INTO s FROM public.bookings WHERE id='bb290000-0000-4000-8000-0000000000a1';
  IF s <> 'completed' THEN RAISE EXCEPTION 'FAIL: server completion blocked (%)', s; END IF;
END $$;
SELECT 'bookings guard OK' AS result;
ROLLBACK;
