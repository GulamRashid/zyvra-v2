-- ============================================================================
-- Phase 1 - Batch 1B: Constraint Cleanup, RLS, & SECURITY DEFINER Hardening
-- ============================================================================

-- 1. Drop the 2 duplicate UNIQUE constraints
ALTER TABLE public.coin_wallets
  DROP CONSTRAINT IF EXISTS coin_wallets_user_id_key;

ALTER TABLE public.user_access
  DROP CONSTRAINT IF EXISTS user_access_user_item_unique;

-- 2. Add missing RLS policies for public.user_auth_devices
--    (Students can view/revoke their own active device sessions; service_role manages inserts/evictions)
DROP POLICY IF EXISTS "Users can view own device sessions" ON public.user_auth_devices;
CREATE POLICY "Users can view own device sessions"
  ON public.user_auth_devices
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can delete own device sessions" ON public.user_auth_devices;
CREATE POLICY "Users can delete own device sessions"
  ON public.user_auth_devices
  FOR DELETE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- 3. Harden SECURITY DEFINER functions with SET search_path = ''
--    All table/function references in these 7 functions were verified schema-qualified,
--    EXCEPT evict_oldest_device_session which uses crypt() -> updated to extensions.crypt().

ALTER FUNCTION public.check_user_access(uuid, text, text)
  SET search_path = '';

ALTER FUNCTION public.user_has_chapter_access(uuid, uuid)
  SET search_path = '';

ALTER FUNCTION public.user_has_folder_access(uuid, uuid)
  SET search_path = '';

ALTER FUNCTION public.is_admin_user()
  SET search_path = '';

ALTER FUNCTION public.get_live_test_questions(uuid, uuid)
  SET search_path = '';

ALTER FUNCTION public.get_practice_questions(uuid)
  SET search_path = '';

ALTER FUNCTION public.get_today_daily_challenge()
  SET search_path = '';

-- Recreate evict_oldest_device_session with schema-qualified extensions.crypt & pg_catalog.hashtextextended
CREATE OR REPLACE FUNCTION public.evict_oldest_device_session(p_email text, p_password text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid;
  v_oldest_session_id uuid;
  v_clean_email text := lower(pg_catalog.btrim(p_email));
BEGIN
  IF v_clean_email IS NULL OR v_clean_email = '' OR p_password IS NULL OR p_password = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Email and password are required.');
  END IF;

  -- Verify user identity strictly via pgcrypto
  SELECT id INTO v_user_id
  FROM auth.users
  WHERE lower(email) = v_clean_email
    AND encrypted_password = extensions.crypt(p_password, encrypted_password);

  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid email or password.');
  END IF;

  -- Advisory lock to prevent race conditions during session eviction
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text, 184736));

  -- Clean up any dead sessions first
  DELETE FROM public.user_auth_devices AS d
  WHERE d.user_id = v_user_id
    AND NOT EXISTS (
      SELECT 1 FROM auth.sessions AS s
      WHERE s.id = d.session_id AND s.user_id = d.user_id
    );

  -- Find the oldest active device session
  SELECT session_id INTO v_oldest_session_id
  FROM public.user_auth_devices
  WHERE user_id = v_user_id
  ORDER BY last_seen_at ASC, created_at ASC
  LIMIT 1;

  IF v_oldest_session_id IS NOT NULL THEN
    DELETE FROM auth.sessions WHERE id = v_oldest_session_id;
    DELETE FROM public.user_auth_devices WHERE session_id = v_oldest_session_id;
  ELSE
    DELETE FROM auth.sessions
    WHERE id = (
      SELECT id FROM auth.sessions
      WHERE user_id = v_user_id
      ORDER BY coalesce(refreshed_at, updated_at, created_at) ASC
      LIMIT 1
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'message', 'Oldest device session was successfully terminated.'
  );
END;
$function$;

-- 4. Revoke unauthenticated (PUBLIC / anon) EXECUTE on sensitive SECURITY DEFINER RPCs
--    (Keeping anon execute on evict_oldest_device_session, get_practice_questions, and get_today_daily_challenge)
REVOKE EXECUTE ON FUNCTION public.check_user_access(uuid, text, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.check_user_access(uuid, text, text) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.user_has_chapter_access(uuid, uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.user_has_chapter_access(uuid, uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.user_has_folder_access(uuid, uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.user_has_folder_access(uuid, uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.is_admin_user() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.is_admin_user() TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.get_live_test_questions(uuid, uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.get_live_test_questions(uuid, uuid) TO authenticated, service_role;
