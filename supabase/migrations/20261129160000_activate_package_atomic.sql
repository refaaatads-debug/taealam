-- Gateway-agnostic, atomic, idempotent package activation.
-- Any payment gateway (Stripe today, another one later) calls activate_package() after it has
-- verified the payment. In ONE transaction it: records the payment reference (so a retry never
-- grants twice), moves the minutes still left on the student's active packages onto the new
-- package (no expiry: ends_at is legacy and ignored), and deactivates the old packages by id.
-- The balance is counted in MINUTES: plan minutes = sessions_count x session_duration_minutes.
BEGIN;

CREATE TABLE IF NOT EXISTS public.package_activations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  external_ref text NOT NULL,
  user_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  subscription_id uuid,
  plan_minutes integer NOT NULL,
  carried_minutes integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, external_ref)
);
ALTER TABLE public.package_activations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.package_activations FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.package_activations TO service_role;

CREATE OR REPLACE FUNCTION public.activate_package(
  p_user_id uuid, p_plan_id uuid, p_provider text, p_external_ref text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $fn$
DECLARE
  v_plan record;
  v_existing record;
  v_plan_minutes integer;
  v_carry_minutes integer := 0;
  v_carry_sessions integer := 0;
  v_old_ids uuid[];
  v_new_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_plan_id IS NULL OR COALESCE(p_provider, '') = '' OR COALESCE(p_external_ref, '') = '' THEN
    RAISE EXCEPTION 'activate_package: user, plan, provider and external reference are required' USING ERRCODE = '22023';
  END IF;

  SELECT sp.sessions_count, COALESCE(sp.session_duration_minutes, 45) AS duration
    INTO v_plan FROM public.subscription_plans sp WHERE sp.id = p_plan_id;
  IF NOT FOUND OR v_plan.sessions_count IS NULL OR v_plan.sessions_count <= 0 OR v_plan.duration <= 0 THEN
    RAISE EXCEPTION 'activate_package: plan is missing or invalid' USING ERRCODE = '22023';
  END IF;
  v_plan_minutes := v_plan.sessions_count * v_plan.duration;

  -- Serialize per student so two payments cannot read the same balance.
  PERFORM pg_advisory_xact_lock(hashtextextended('activate_package:' || p_user_id::text, 0));

  -- Idempotency: a retried payment event returns the earlier result and grants nothing.
  INSERT INTO public.package_activations(provider, external_ref, user_id, plan_id, plan_minutes)
  VALUES (p_provider, p_external_ref, p_user_id, p_plan_id, v_plan_minutes)
  ON CONFLICT (provider, external_ref) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO v_existing FROM public.package_activations
     WHERE provider = p_provider AND external_ref = p_external_ref;
    RETURN jsonb_build_object('already_activated', true, 'subscription_id', v_existing.subscription_id,
                              'plan_minutes', v_existing.plan_minutes, 'carried_minutes', v_existing.carried_minutes);
  END IF;

  SELECT COALESCE(SUM(s.remaining_minutes), 0)::integer, COALESCE(SUM(s.sessions_remaining), 0)::integer,
         COALESCE(array_agg(s.id), ARRAY[]::uuid[])
    INTO v_carry_minutes, v_carry_sessions, v_old_ids
  FROM (
    SELECT id, remaining_minutes, sessions_remaining FROM public.user_subscriptions
     WHERE user_id = p_user_id AND is_active AND remaining_minutes > 0
     FOR UPDATE
  ) s;

  INSERT INTO public.user_subscriptions(
    user_id, plan_id, sessions_remaining, total_hours, remaining_minutes,
    session_duration_minutes, ends_at, is_active
  ) VALUES (
    p_user_id, p_plan_id, v_plan.sessions_count + v_carry_sessions,
    (v_plan_minutes + v_carry_minutes) / 60.0, v_plan_minutes + v_carry_minutes,
    v_plan.duration, now() + interval '30 days', true
  ) RETURNING id INTO v_new_id;

  IF array_length(v_old_ids, 1) > 0 THEN
    UPDATE public.user_subscriptions SET is_active = false
     WHERE user_id = p_user_id AND id = ANY(v_old_ids) AND id <> v_new_id;
  END IF;

  UPDATE public.package_activations
     SET subscription_id = v_new_id, carried_minutes = v_carry_minutes
   WHERE provider = p_provider AND external_ref = p_external_ref;

  RETURN jsonb_build_object('already_activated', false, 'subscription_id', v_new_id,
                            'plan_minutes', v_plan_minutes, 'carried_minutes', v_carry_minutes);
END;
$fn$;

REVOKE ALL ON FUNCTION public.activate_package(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_package(uuid, uuid, text, text) TO service_role;

COMMIT;
