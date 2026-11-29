-- Scratch test for migration 20261129140000. Run on a SCRATCH database only. Rolls back.
BEGIN;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users(id) VALUES
 ('00000000-0000-0000-0000-0000000000a1'),('00000000-0000-0000-0000-0000000000a2'),
 ('00000000-0000-0000-0000-0000000000a3'),('00000000-0000-0000-0000-0000000000a4');
INSERT INTO public.profiles(user_id, full_name) VALUES
 ('00000000-0000-0000-0000-0000000000a1','approved teacher'),
 ('00000000-0000-0000-0000-0000000000a2','unapproved teacher'),
 ('00000000-0000-0000-0000-0000000000a3','student'),
 ('00000000-0000-0000-0000-0000000000a4','admin');
INSERT INTO public.teacher_profiles(user_id, hourly_rate, is_approved) VALUES
 ('00000000-0000-0000-0000-0000000000a1', 40, true),
 ('00000000-0000-0000-0000-0000000000a2', 40, false);
INSERT INTO public.user_roles(user_id, role) VALUES
 ('00000000-0000-0000-0000-0000000000a1','teacher'),('00000000-0000-0000-0000-0000000000a2','teacher'),
 ('00000000-0000-0000-0000-0000000000a3','student'),('00000000-0000-0000-0000-0000000000a4','admin');
SET LOCAL session_replication_role = origin;
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.public_profiles, public.public_teacher_profiles TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO anon, authenticated;

CREATE TEMP TABLE r(who text, pp int, ptp int, ptp_unapproved int);
GRANT ALL ON r TO anon, authenticated;

-- anon
SET LOCAL ROLE anon; SET LOCAL request.jwt.claim.sub = ''; 
INSERT INTO r SELECT 'anon', (SELECT count(*) FROM public.public_profiles), (SELECT count(*) FROM public.public_teacher_profiles), (SELECT count(*) FROM public.public_teacher_profiles WHERE NOT is_approved);
RESET ROLE;
-- signed-in student
SET LOCAL request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3'; SET LOCAL ROLE authenticated;
INSERT INTO r SELECT 'student', (SELECT count(*) FROM public.public_profiles), (SELECT count(*) FROM public.public_teacher_profiles), (SELECT count(*) FROM public.public_teacher_profiles WHERE NOT is_approved);
RESET ROLE;
-- unapproved teacher (own row stays visible)
SET LOCAL request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2'; SET LOCAL ROLE authenticated;
INSERT INTO r SELECT 'unapproved_teacher', (SELECT count(*) FROM public.public_profiles), (SELECT count(*) FROM public.public_teacher_profiles), (SELECT count(*) FROM public.public_teacher_profiles WHERE NOT is_approved);
RESET ROLE;
-- admin
SET LOCAL request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a4'; SET LOCAL ROLE authenticated;
INSERT INTO r SELECT 'admin', (SELECT count(*) FROM public.public_profiles), (SELECT count(*) FROM public.public_teacher_profiles), (SELECT count(*) FROM public.public_teacher_profiles WHERE NOT is_approved);
RESET ROLE;

DO $$ DECLARE x record; BEGIN
  FOR x IN SELECT * FROM r LOOP RAISE NOTICE '% pp=% ptp=% ptp_unapproved=%', x.who, x.pp, x.ptp, x.ptp_unapproved; END LOOP;
  IF (SELECT pp FROM r WHERE who='anon') <> 1 THEN RAISE EXCEPTION 'anon must see only the approved teacher in public_profiles'; END IF;
  IF (SELECT ptp FROM r WHERE who='anon') <> 1 OR (SELECT ptp_unapproved FROM r WHERE who='anon') <> 0 THEN RAISE EXCEPTION 'anon must see only approved teachers'; END IF;
  IF (SELECT pp FROM r WHERE who='student') <> 4 THEN RAISE EXCEPTION 'signed-in users must still see all names'; END IF;
  IF (SELECT ptp FROM r WHERE who='student') <> 1 OR (SELECT ptp_unapproved FROM r WHERE who='student') <> 0 THEN RAISE EXCEPTION 'student must not see unapproved teachers'; END IF;
  IF (SELECT ptp FROM r WHERE who='unapproved_teacher') <> 2 OR (SELECT ptp_unapproved FROM r WHERE who='unapproved_teacher') <> 1 THEN RAISE EXCEPTION 'unapproved teacher must see own row + approved'; END IF;
  IF (SELECT ptp FROM r WHERE who='admin') <> 2 THEN RAISE EXCEPTION 'admin must see all teachers'; END IF;
END $$;
SELECT 'public-views-anon-and-approved: OK' AS result;
ROLLBACK;
