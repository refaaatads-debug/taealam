-- public.countries is reference data that anon and authenticated only read.
-- Turn RLS on (Supabase Advisor: rls_disabled_in_public) and keep the same read access via a policy.
-- service_role and the table owner bypass RLS, so server code is unaffected.
BEGIN;
ALTER TABLE public.countries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can read countries" ON public.countries;
CREATE POLICY "Anyone can read countries" ON public.countries
  FOR SELECT TO anon, authenticated USING (true);
COMMIT;
