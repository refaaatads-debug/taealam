BEGIN;

CREATE OR REPLACE FUNCTION public.end_live_session(p_booking_id uuid DEFAULT NULL::uuid, booking_id uuid DEFAULT NULL::uuid, session_id uuid DEFAULT NULL::uuid, p_session_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_target_id uuid := COALESCE(p_booking_id, booking_id, session_id, p_session_id);
  v_actual_booking_id uuid;
  v_now timestamptz := now();
  v_duration integer := 0;
BEGIN
  IF v_target_id IS NULL THEN
    RETURN jsonb_build_object('success', true, 'ended_at', v_now, 'duration_seconds', 0);
  END IF;

  SELECT b.id INTO v_actual_booking_id
  FROM public.bookings b
  WHERE b.id = v_target_id
  LIMIT 1;

  IF v_actual_booking_id IS NULL THEN
    SELECT s.booking_id INTO v_actual_booking_id
    FROM public.sessions s
    WHERE s.id = v_target_id OR s.booking_id = v_target_id
    LIMIT 1;
  END IF;

  -- AUDIT FIX: only a participant of this booking (or an admin / service role) may end it.
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
    END IF;
    IF NOT public.has_role(auth.uid(), 'admin'::public.app_role)
       AND NOT EXISTS (
         SELECT 1 FROM public.bookings bk
         WHERE bk.id = COALESCE(v_actual_booking_id, v_target_id)
           AND (bk.student_id = auth.uid() OR bk.teacher_id = auth.uid())
       ) THEN
      RAISE EXCEPTION 'Not allowed to end this session' USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE public.sessions s
  SET
    ended_at = COALESCE(s.ended_at, v_now),
    duration_seconds = COALESCE(
      s.duration_seconds,
      GREATEST(0, EXTRACT(EPOCH FROM (v_now - COALESCE(s.started_at, v_now)))::integer)
    )
  WHERE s.booking_id = COALESCE(v_actual_booking_id, v_target_id)
     OR s.id = v_target_id
  RETURNING s.duration_seconds INTO v_duration;

  IF v_actual_booking_id IS NOT NULL THEN
    UPDATE public.bookings b
    SET
      session_status = 'ended',
      status = CASE WHEN b.status IN ('confirmed', 'pending') THEN 'completed' ELSE b.status END,
      updated_at = v_now
    WHERE b.id = v_actual_booking_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'booking_id', COALESCE(v_actual_booking_id, v_target_id),
    'ended_at', v_now,
    'duration_seconds', COALESCE(v_duration, 0)
  );
END;
$function$;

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
      NEW.duration_seconds := GREATEST(0, floor(extract(epoch FROM (now() - COALESCE(NEW.started_at, now()))))::integer);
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
  RETURN NEW;
END;
$function$;

DROP FUNCTION IF EXISTS public.session_billable_seconds(timestamptz, timestamptz, integer, timestamptz);

COMMIT;
