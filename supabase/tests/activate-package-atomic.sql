-- Scratch test for migration 20261129160000. Run on a SCRATCH database only. Rolls back.
BEGIN;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users(id) VALUES ('00000000-0000-0000-0000-0000000000a3');
INSERT INTO public.profiles(user_id, full_name) VALUES ('00000000-0000-0000-0000-0000000000a3','x');
INSERT INTO public.subscription_plans(id, name_ar, tier, price, sessions_count, session_duration_minutes)
VALUES ('00000000-0000-0000-0000-0000000000c1','x','basic',280,4,60);
INSERT INTO public.user_subscriptions(id, user_id, ends_at, remaining_minutes, sessions_remaining, is_active) VALUES
 ('00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000a3', now()-interval '5 days', 100, 2, true),  -- expired by date, still has minutes
 ('00000000-0000-0000-0000-0000000000d2','00000000-0000-0000-0000-0000000000a3', now()+interval '9 days', 30, 1, true),
 ('00000000-0000-0000-0000-0000000000d3','00000000-0000-0000-0000-0000000000a3', now()+interval '9 days', 0, 0, true);    -- empty, must not be carried
SET LOCAL session_replication_role = origin;

DO $$
DECLARE r jsonb; r2 jsonb; n int;
BEGIN
  r := public.activate_package('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000000c1','stripe','cs_test_1');
  IF (r->>'already_activated')::boolean THEN RAISE EXCEPTION 'first call must grant'; END IF;
  IF (r->>'plan_minutes')::int <> 240 OR (r->>'carried_minutes')::int <> 130 THEN RAISE EXCEPTION 'minutes wrong: %', r; END IF;
  IF (SELECT remaining_minutes FROM public.user_subscriptions WHERE id = (r->>'subscription_id')::uuid) <> 370 THEN RAISE EXCEPTION 'new package must hold 240+130'; END IF;
  IF (SELECT sum(remaining_minutes) FROM public.user_subscriptions WHERE user_id='00000000-0000-0000-0000-0000000000a3' AND is_active) <> 370 THEN RAISE EXCEPTION 'balance must be 370 total'; END IF;
  SELECT count(*) INTO n FROM public.user_subscriptions WHERE user_id='00000000-0000-0000-0000-0000000000a3' AND is_active AND id IN ('00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000d2');
  IF n <> 0 THEN RAISE EXCEPTION 'old packages with minutes must be deactivated'; END IF;
  -- retry of the same payment: nothing granted twice
  r2 := public.activate_package('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000000c1','stripe','cs_test_1');
  IF NOT (r2->>'already_activated')::boolean OR r2->>'subscription_id' <> r->>'subscription_id' THEN RAISE EXCEPTION 'retry must be idempotent: %', r2; END IF;
  IF (SELECT sum(remaining_minutes) FROM public.user_subscriptions WHERE user_id='00000000-0000-0000-0000-0000000000a3' AND is_active) <> 370 THEN RAISE EXCEPTION 'retry changed balance'; END IF;
  -- a different gateway with the same reference string is a different payment
  r2 := public.activate_package('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000000c1','other-gateway','cs_test_1');
  IF (r2->>'already_activated')::boolean OR (r2->>'carried_minutes')::int <> 370 THEN RAISE EXCEPTION 'second gateway grant wrong: %', r2; END IF;
  -- invalid plan: error, and no ledger row is left behind
  BEGIN
    PERFORM public.activate_package('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000000ee','stripe','cs_test_bad');
    RAISE EXCEPTION 'invalid plan must fail';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.package_activations WHERE external_ref='cs_test_bad') THEN RAISE EXCEPTION 'failed activation left a ledger row'; END IF;
END $$;

-- only the service role may call it
GRANT USAGE ON SCHEMA public TO authenticated, anon;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.activate_package('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000000c1','stripe','cs_attack');
    RAISE EXCEPTION 'authenticated must not execute activate_package';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
SELECT 'activate-package-atomic: OK' AS result;
ROLLBACK;
