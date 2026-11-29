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
FROM public.teacher_profiles;

CREATE OR REPLACE VIEW public.public_profiles
WITH (security_barrier = true) AS
SELECT profiles.id,
       profiles.user_id,
       profiles.full_name,
       profiles.avatar_url,
       profiles.level,
       profiles.created_at,
       profiles.updated_at
FROM public.profiles;

COMMIT;
