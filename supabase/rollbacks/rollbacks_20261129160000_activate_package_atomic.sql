-- Safe once the edge function no longer calls activate_package (redeploy the previous
-- stripe-webhook first). The ledger table is dropped too; packages already granted are untouched.
BEGIN;
DROP FUNCTION IF EXISTS public.activate_package(uuid, uuid, text, text);
DROP TABLE IF EXISTS public.package_activations;
COMMIT;
