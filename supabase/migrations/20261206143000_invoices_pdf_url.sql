-- Invoice PDF documents: a pdf_url on invoices plus a public storage bucket
-- that only the service role (edge functions) writes to.
-- The bucket is public-read: anyone with the exact link can open the PDF
-- (same model as the avatars bucket). Object names are invoice UUIDs, so
-- links are not guessable and there is no listing.
-- Rollback (run in this order):
--   ALTER TABLE public.invoices DROP COLUMN IF EXISTS pdf_url;
--   DROP POLICY IF EXISTS "Invoice PDFs are readable" ON storage.objects;
--   DELETE FROM storage.objects WHERE bucket_id = 'invoices';  -- only if PDFs exist
--   DELETE FROM storage.buckets WHERE id = 'invoices';

ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS pdf_url text;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('invoices', 'invoices', true, 5242880, ARRAY['application/pdf'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Invoice PDFs are readable"
ON storage.objects FOR SELECT
USING (bucket_id = 'invoices');

-- No client write policies on purpose: PDFs are uploaded by the
-- stripe-webhook edge function with the service role, which bypasses RLS.
