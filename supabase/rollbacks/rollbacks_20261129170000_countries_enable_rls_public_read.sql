BEGIN;
DROP POLICY IF EXISTS "Anyone can read countries" ON public.countries;
ALTER TABLE public.countries DISABLE ROW LEVEL SECURITY;
COMMIT;
