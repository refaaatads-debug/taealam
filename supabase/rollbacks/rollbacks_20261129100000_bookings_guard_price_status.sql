-- Rollback for 20261129100000_bookings_guard_price_status.sql: restores the production definition as of 2026-11-29 (before the change).
CREATE OR REPLACE FUNCTION public.guard_bookings_client_writes()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF current_user NOT IN ('authenticated','anon') THEN RETURN NEW; END IF;
  IF auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin'::public.app_role) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.delivery_mode IS DISTINCT FROM 'in_person' THEN
      NEW.teacher_hourly_rate_snapshot := NULL;  -- snapshot trigger fills it from the teacher profile
    END IF;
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
  RETURN NEW;
END;
$function$
;
