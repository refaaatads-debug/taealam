-- PREVIEW, NOT APPLIED. Apple App Review Guideline 1.2 (report/block) and the
-- audit table used by the delete-account edge function draft.
-- Owner decisions applied (2026-11-28): financial records are kept 5 years,
-- anonymized; a blocked user cannot message the blocker server-side.
-- Rollback: see supabase/rollbacks/rollbacks_20261128210000_user_blocks_chat_reports.sql

-- 1. User blocks (from docs/ios-compliance-server-spec.md, mobile repo PR #62).
CREATE TABLE public.user_blocks (
  blocker_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own blocks select" ON public.user_blocks FOR SELECT USING (blocker_id = auth.uid());
CREATE POLICY "own blocks insert" ON public.user_blocks FOR INSERT WITH CHECK (blocker_id = auth.uid());
CREATE POLICY "own blocks delete" ON public.user_blocks FOR DELETE USING (blocker_id = auth.uid());
CREATE INDEX idx_user_blocks_blocked_id ON public.user_blocks (blocked_id);

-- 2. Chat reports (from the same spec). Users can only file reports; reading and
-- handling them happens in the admin dashboard (service role / admin policy).
CREATE TABLE public.chat_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reported_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  message_id uuid REFERENCES public.chat_messages(id) ON DELETE SET NULL,
  booking_id uuid REFERENCES public.bookings(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (reason IN ('abuse', 'spam', 'inappropriate', 'other')),
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.chat_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY "insert own reports" ON public.chat_reports FOR INSERT WITH CHECK (reporter_id = auth.uid());
CREATE POLICY "Admins manage chat reports" ON public.chat_reports FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));
CREATE INDEX idx_chat_reports_status ON public.chat_reports (status, created_at);

-- 3. Server-side rule: no chat message in either direction once a block exists
-- between the booking's two participants. RLS on user_blocks only lets a blocker
-- see their own rows, so this trigger runs as definer.
CREATE OR REPLACE FUNCTION public.enforce_chat_block()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _student_id uuid;
  _teacher_id uuid;
BEGIN
  SELECT student_id, teacher_id INTO _student_id, _teacher_id
  FROM public.bookings
  WHERE id = NEW.booking_id;

  IF _student_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_blocks b
    WHERE (b.blocker_id = _student_id AND b.blocked_id = _teacher_id)
       OR (b.blocker_id = _teacher_id AND b.blocked_id = _student_id)
  ) THEN
    RAISE EXCEPTION 'Messaging is blocked between these users' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER enforce_chat_block_before_insert
  BEFORE INSERT ON public.chat_messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_chat_block();

-- 4. Audit trail for self-service account deletion. No personal data: only a
-- SHA-256 hash of the user id. Written by the delete-account edge function with
-- the service role; no insert policy for authenticated users on purpose.
CREATE TABLE public.account_deletion_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id_hash text NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.account_deletion_audit ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read deletion audit" ON public.account_deletion_audit FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role));

-- Retention note (owner decision 2026-11-28): rows in wallet_transactions,
-- withdrawal_requests, teacher_payments and teacher_earnings are kept for 5 years
-- after an account deletion, anonymized (they reference only the user id). Purging
-- rows older than 5 years is a separate follow-up job and is NOT in this migration.
