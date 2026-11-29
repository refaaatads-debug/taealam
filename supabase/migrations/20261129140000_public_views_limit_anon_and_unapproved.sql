-- 1) public_teacher_profiles: only approved teachers are listed. A teacher still sees their own
--    row and an admin sees all rows, so own-profile screens and admin tools keep working.
-- 2) public_profiles: signed-out visitors (anon key only) see only approved teachers. Signed-in
--    users keep the same rows as before, so no in-app screen loses a name.
-- Column lists, view options (security_barrier) and grants are unchanged.
BEGIN;

CREATE OR REPLACE VIEW public.public_teacher_profiles
WITH (security_barrier = true) AS
SELECT teacher_profiles.id,
       teacher_profiles.user_id,
       teacher_profiles.bio,
       teacher_profiles.hourly_rate,
       teacher_profiles.avg_rating,
       teacher_profiles.total_reviews,
       teacher_profiles.total_sessions,
       teacher_profiles.is_approved,
       teacher_profiles.is_verified,
       teacher_profiles.nationality,
       teacher_profiles.years_experience,
       teacher_profiles.teaching_stages,
       teacher_profiles.available_days,
       teacher_profiles.available_from,
       teacher_profiles.available_to,
       teacher_profiles.created_at,
       teacher_profiles.updated_at
FROM public.teacher_profiles
WHERE teacher_profiles.is_approved = true
   OR teacher_profiles.user_id = (SELECT auth.uid())
   OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role);

CREATE OR REPLACE VIEW public.public_profiles
WITH (security_barrier = true) AS
SELECT profiles.id,
       profiles.user_id,
       profiles.full_name,
       profiles.avatar_url,
       profiles.level,
       profiles.created_at,
       profiles.updated_at
FROM public.profiles
WHERE (SELECT auth.uid()) IS NOT NULL
   OR EXISTS (
     SELECT 1 FROM public.teacher_profiles tp
     WHERE tp.user_id = profiles.user_id AND tp.is_approved = true
   );

COMMIT;
