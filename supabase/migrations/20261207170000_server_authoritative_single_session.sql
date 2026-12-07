-- Server-authoritative single-session: one web device + one app device per user.
-- Freshness is computed with the database clock, never client clocks.
ALTER TABLE public.user_active_session
  ADD COLUMN IF NOT EXISTS client_type text NOT NULL DEFAULT 'web',
  ADD COLUMN IF NOT EXISTS taken_over_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_active_session'::regclass
      AND conname = 'user_active_session_client_type_check'
  ) THEN
    ALTER TABLE public.user_active_session
      ADD CONSTRAINT user_active_session_client_type_check CHECK (client_type IN ('web','app'));
  END IF;
END $$;

ALTER TABLE public.user_active_session DROP CONSTRAINT IF EXISTS user_active_session_pkey;
ALTER TABLE public.user_active_session ADD PRIMARY KEY (user_id, client_type);

-- Writes go through the RPCs only (old cached clients can no longer steal the row).
DROP POLICY IF EXISTS "Users can insert their own active session" ON public.user_active_session;
DROP POLICY IF EXISTS "Users can update their own active session" ON public.user_active_session;

-- Claim the session for this device.
-- Returns 'ok' or 'conflict' (another device holds a fresh session and p_force is false).
CREATE OR REPLACE FUNCTION public.claim_active_session(
  p_token text,
  p_device text DEFAULT NULL,
  p_type text DEFAULT 'web',
  p_force boolean DEFAULT false
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.user_active_session%ROWTYPE;
  v_stale constant interval := interval '120 seconds';
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF p_type NOT IN ('web','app') THEN RAISE EXCEPTION 'invalid client type'; END IF;
  IF p_token IS NULL OR length(p_token) < 8 THEN RAISE EXCEPTION 'invalid token'; END IF;

  -- Serialize concurrent claims for the same user/type.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || p_type, 0));

  SELECT * INTO v_row FROM public.user_active_session
   WHERE user_id = v_uid AND client_type = p_type;

  IF NOT FOUND THEN
    INSERT INTO public.user_active_session (user_id, client_type, session_token, device_info, last_seen)
    VALUES (v_uid, p_type, p_token, left(p_device, 200), now());
    RETURN 'ok';
  END IF;

  IF v_row.session_token = p_token THEN
    UPDATE public.user_active_session
       SET last_seen = now(), device_info = COALESCE(left(p_device, 200), device_info)
     WHERE user_id = v_uid AND client_type = p_type;
    RETURN 'ok';
  END IF;

  IF p_force OR v_row.last_seen < now() - v_stale THEN
    UPDATE public.user_active_session
       SET session_token = p_token,
           device_info = left(p_device, 200),
           last_seen = now(),
           taken_over_at = CASE WHEN p_force THEN now() ELSE taken_over_at END
     WHERE user_id = v_uid AND client_type = p_type;
    RETURN 'ok';
  END IF;

  RETURN 'conflict';
END;
$$;

-- Heartbeat: refreshes last_seen only if this device still owns the session.
-- Never takes the row. Returns 'ok', 'displaced' (another device owns it) or 'none' (no row).
CREATE OR REPLACE FUNCTION public.heartbeat_active_session(
  p_token text,
  p_type text DEFAULT 'web'
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tok text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  SELECT session_token INTO v_tok FROM public.user_active_session
   WHERE user_id = v_uid AND client_type = p_type;
  IF NOT FOUND THEN RETURN 'none'; END IF;
  IF v_tok <> p_token THEN RETURN 'displaced'; END IF;
  UPDATE public.user_active_session SET last_seen = now()
   WHERE user_id = v_uid AND client_type = p_type;
  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.claim_active_session(text, text, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.heartbeat_active_session(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_active_session(text, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.heartbeat_active_session(text, text) TO authenticated;
