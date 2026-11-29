BEGIN;

CREATE OR REPLACE FUNCTION public.guard_bookings_client_writes()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_rate numeric;
  v_cap numeric;
BEGIN
  IF current_user NOT IN ('authenticated','anon') THEN RETURN NEW; END IF;
  IF auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::public.app_role) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.delivery_mode IS DISTINCT FROM 'in_person' THEN
      NEW.teacher_hourly_rate_snapshot := NULL;  -- snapshot trigger fills it from the teacher profile
    END IF;
    -- A client may only create a pending or confirmed booking.
    IF NEW.status IS NULL OR NEW.status NOT IN ('pending', 'confirmed') THEN
      NEW.status := 'pending';
    END IF;
    -- Money fields are set by the server only. The price is written later by the teacher
    -- (once, capped by the teacher's rate, see below); in-person pricing is filled by the
    -- snapshot triggers; balance_cost_minutes is set by server functions.
    NEW.price := NULL;
    NEW.balance_cost_minutes := NULL;
    NEW.in_person_policy_version := NULL;
    NEW.in_person_student_value_sar := NULL;
    NEW.in_person_teacher_rate_sar := NULL;
    NEW.in_person_platform_share_sar := NULL;
    NEW.in_person_teaching_minutes := NULL;
    NEW.in_person_package_minutes := NULL;
    NEW.in_person_pricing_source := NULL;
    RETURN NEW;
  END IF;
  NEW.student_id := OLD.student_id;
  NEW.teacher_id := OLD.teacher_id;
  NEW.subscription_id := OLD.subscription_id;
  NEW.used_subscription := OLD.used_subscription;
  NEW.balance_cost_minutes := OLD.balance_cost_minutes;
  NEW.teacher_hourly_rate_snapshot := OLD.teacher_hourly_rate_snapshot;
  NEW.instruction_duration_minutes := OLD.instruction_duration_minutes;
  NEW.delivery_mode := OLD.delivery_mode;
  NEW.in_person_policy_version := OLD.in_person_policy_version;
  NEW.in_person_student_value_sar := OLD.in_person_student_value_sar;
  NEW.in_person_teacher_rate_sar := OLD.in_person_teacher_rate_sar;
  NEW.in_person_platform_share_sar := OLD.in_person_platform_share_sar;
  NEW.in_person_teaching_minutes := OLD.in_person_teaching_minutes;
  NEW.in_person_package_minutes := OLD.in_person_package_minutes;
  NEW.in_person_pricing_source := OLD.in_person_pricing_source;

  -- status: clients may only cancel a pending/confirmed booking
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (NEW.status = 'cancelled' AND OLD.status IN ('pending','confirmed')) THEN
    NEW.status := OLD.status;
  END IF;

  -- price: write-once, bounded by the teacher's rate
  IF NEW.price IS DISTINCT FROM OLD.price THEN
    SELECT tp.hourly_rate INTO v_rate FROM public.teacher_profiles tp WHERE tp.user_id = OLD.teacher_id;
    v_cap := COALESCE(v_rate, 0) * GREATEST(COALESCE(OLD.duration_minutes, 60), 60) / 60.0 * 2;
    IF NOT (COALESCE(OLD.price, 0) = 0
            AND NEW.price IS NOT NULL
            AND NEW.price >= 0
            AND NEW.price <= v_cap) THEN
      NEW.price := OLD.price;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

COMMIT;
