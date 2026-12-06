-- Atomic booking acceptance: claim the request(s) AND create the booking(s) in
-- ONE transaction. On any failure (booking conflict trigger, missing subject,
-- constraint violation, ...) everything rolls back, the request stays open,
-- and the teacher can retry. No accepted-without-booking half state.
BEGIN;

CREATE OR REPLACE FUNCTION public.accept_booking_request_atomic(
  _request_id uuid,
  _teacher_id uuid,
  _subscription_id uuid
)
RETURNS SETOF public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  WITH claimed AS (
    UPDATE public.booking_requests
       SET status = 'accepted',
           accepted_by = _teacher_id,
           accepted_at = now(),
           updated_at = now()
     WHERE id = _request_id
       AND status = 'open'
     RETURNING *
  )
  INSERT INTO public.bookings (student_id, teacher_id, subject_id, scheduled_at, duration_minutes, status, used_subscription, subscription_id)
  SELECT c.student_id,
         _teacher_id,
         c.subject_id,
         c.scheduled_at,
         c.duration_minutes,
         'confirmed',
         (_subscription_id IS NOT NULL),
         _subscription_id
    FROM claimed c
  RETURNING *;
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_booking_group_atomic(
  _group_id uuid,
  _teacher_id uuid,
  _subscription_id uuid
)
RETURNS SETOF public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  WITH claimed AS (
    UPDATE public.booking_requests
       SET status = 'accepted',
           accepted_by = _teacher_id,
           accepted_at = now(),
           updated_at = now()
     WHERE group_id = _group_id
       AND status = 'open'
     RETURNING *
  )
  INSERT INTO public.bookings (student_id, teacher_id, subject_id, scheduled_at, duration_minutes, status, used_subscription, subscription_id)
  SELECT c.student_id,
         _teacher_id,
         c.subject_id,
         c.scheduled_at,
         c.duration_minutes,
         'confirmed',
         (_subscription_id IS NOT NULL),
         _subscription_id
    FROM claimed c
  RETURNING *;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.accept_booking_request_atomic(uuid, uuid, uuid) FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.accept_booking_group_atomic(uuid, uuid, uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.accept_booking_request_atomic(uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_booking_group_atomic(uuid, uuid, uuid) TO authenticated;

COMMIT;
