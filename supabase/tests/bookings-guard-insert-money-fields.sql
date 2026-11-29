-- Scratch test for migration 20261129150000. Run on a SCRATCH database only. Rolls back.
BEGIN;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users(id) VALUES ('00000000-0000-0000-0000-0000000000a3'),('00000000-0000-0000-0000-0000000000a1');
INSERT INTO public.profiles(user_id, full_name) SELECT id,'x' FROM auth.users;
INSERT INTO public.teacher_profiles(user_id, hourly_rate, is_approved) VALUES ('00000000-0000-0000-0000-0000000000a1', 40, true);
INSERT INTO public.user_roles(user_id, role) VALUES ('00000000-0000-0000-0000-0000000000a3','student'),('00000000-0000-0000-0000-0000000000a1','teacher');
INSERT INTO public.user_subscriptions(user_id, ends_at, remaining_minutes, is_active) VALUES ('00000000-0000-0000-0000-0000000000a3', now()+interval '30 days', 100, true);
SET LOCAL session_replication_role = origin;
GRANT USAGE ON SCHEMA public TO authenticated; GRANT SELECT, INSERT, UPDATE ON public.bookings TO authenticated;
GRANT SELECT ON public.user_roles, public.teacher_profiles, public.user_subscriptions, public.financial_settings, public.in_person_credit_reservations, public.in_person_request_groups, public.in_person_request_recipients, public.profiles TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated;
SET LOCAL request.jwt.claim.role='authenticated';

-- student inserts with forged money fields and a forged final status
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-0000000000a3';
SET LOCAL ROLE authenticated;
INSERT INTO public.bookings(id, student_id, teacher_id, scheduled_at, duration_minutes, status, price, teacher_hourly_rate_snapshot, balance_cost_minutes)
VALUES ('00000000-0000-0000-0000-000000000a01','00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000000a1', now()+interval '1 day', 60, 'completed', 99999, 999, 5);
-- normal instant-session insert (as the apps do it) must still work and stay confirmed
INSERT INTO public.bookings(id, student_id, teacher_id, scheduled_at, duration_minutes, status, session_status)
VALUES ('00000000-0000-0000-0000-000000000a02','00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000000a1', now(), 45, 'confirmed', 'waiting_acceptance');
RESET ROLE;

-- teacher inserts a confirmed booking with subscription bookkeeping (BookingRequests flow) and forged price/in_person fields
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-0000000000a1';
SET LOCAL ROLE authenticated;
INSERT INTO public.bookings(id, student_id, teacher_id, scheduled_at, duration_minutes, status, used_subscription, price, in_person_teacher_rate_sar)
VALUES ('00000000-0000-0000-0000-000000000a03','00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000000a1', now()+interval '3 days', 45, 'confirmed', true, 5000, 7777);
RESET ROLE;

DO $$ DECLARE b record; BEGIN
  SELECT * INTO b FROM public.bookings WHERE id='00000000-0000-0000-0000-000000000a01';
  IF b.status::text <> 'pending' THEN RAISE EXCEPTION 'forged status kept: %', b.status; END IF;
  IF b.price IS NOT NULL THEN RAISE EXCEPTION 'forged price kept: %', b.price; END IF;
  IF b.balance_cost_minutes IS NOT NULL THEN RAISE EXCEPTION 'forged balance_cost kept'; END IF;
  IF b.teacher_hourly_rate_snapshot <> 40 THEN RAISE EXCEPTION 'rate snapshot not server value: %', b.teacher_hourly_rate_snapshot; END IF;
  SELECT * INTO b FROM public.bookings WHERE id='00000000-0000-0000-0000-000000000a02';
  IF b.status::text <> 'confirmed' OR b.session_status <> 'waiting_acceptance' THEN RAISE EXCEPTION 'normal instant booking changed: % %', b.status, b.session_status; END IF;
  SELECT * INTO b FROM public.bookings WHERE id='00000000-0000-0000-0000-000000000a03';
  IF b.status::text <> 'confirmed' OR b.used_subscription IS NOT TRUE THEN RAISE EXCEPTION 'teacher booking changed: % %', b.status, b.used_subscription; END IF;
  IF b.price IS NOT NULL OR b.in_person_teacher_rate_sar IS NOT NULL THEN RAISE EXCEPTION 'forged price/in_person rate kept on online booking'; END IF;
END $$;
SELECT 'bookings-guard-insert-money-fields: OK' AS result;
ROLLBACK;
