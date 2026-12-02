-- Teacher gender filter: store the student's requested teacher gender on
-- booking requests and expose profiles.gender through the public view so the
-- search form can filter available teachers by معلم/معلمة.

-- 1) Student's requested teacher gender on quick booking requests.
--    NULL means "no preference" (older requests and الكل choice).
ALTER TABLE public.booking_requests
  ADD COLUMN IF NOT EXISTS requested_gender text;

-- 2) Expose gender via the public profiles view (same definition + gender appended).
CREATE OR REPLACE VIEW public.public_profiles AS
  SELECT
    profiles.id,
    profiles.user_id,
    profiles.full_name,
    profiles.avatar_url,
    profiles.level,
    profiles.created_at,
    profiles.updated_at,
    profiles.gender
  FROM profiles
  WHERE (
    (SELECT auth.uid()) IS NOT NULL
    OR EXISTS (
      SELECT 1 FROM teacher_profiles tp
      WHERE tp.user_id = profiles.user_id AND tp.is_approved = true
    )
  );

ALTER VIEW public.public_profiles SET (security_barrier = true);
