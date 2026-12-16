-- =========================================================================
-- 1. Server-side AI Guru Daily Quota & Atomic Coin Deduction
-- =========================================================================
CREATE TABLE IF NOT EXISTS public.ai_guru_daily_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  usage_date date NOT NULL,
  request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  PRIMARY KEY (user_id, usage_date)
);

ALTER TABLE public.ai_guru_daily_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own ai guru usage" ON public.ai_guru_daily_usage;
CREATE POLICY "Users can view own ai guru usage"
  ON public.ai_guru_daily_usage FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.get_ai_guru_quota(p_user_id uuid DEFAULT auth.uid())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_target_user uuid := COALESCE(p_user_id, v_caller);
  v_today date := (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_cfg jsonb;
  v_enabled boolean := true;
  v_free_per_day integer := 3;
  v_pass_limit integer := 50;
  v_coins_per_q integer := 2;
  v_has_full_pass boolean := false;
  v_free_limit integer := 3;
  v_used integer := 0;
  v_coin_balance integer := 0;
  v_free_left integer := 0;
BEGIN
  IF v_target_user IS NULL THEN
    RETURN jsonb_build_object(
      'enabled', true, 'used_today', 0, 'free_limit', 3, 'free_left', 3,
      'is_free', true, 'coins_needed', 0, 'coin_balance', 0, 'has_full_pass', false,
      'allowed', false, 'reason', 'auth_required'
    );
  END IF;

  IF v_caller IS NOT NULL AND v_caller <> v_target_user AND NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(setting_value, value) INTO v_cfg
  FROM public.platform_settings
  WHERE setting_key = 'ai_tutor_config' OR key = 'ai_tutor_config'
  LIMIT 1;

  IF v_cfg IS NOT NULL AND jsonb_typeof(v_cfg) = 'object' THEN
    v_enabled := coalesce((v_cfg->>'enabled')::boolean, true);
    v_free_per_day := greatest(coalesce((v_cfg->>'freeQuestionsPerDay')::integer, 3), 0);
    v_pass_limit := greatest(coalesce((v_cfg->>'passUserDailyLimit')::integer, 50), v_free_per_day);
    v_coins_per_q := greatest(coalesce((v_cfg->>'coinsPerQuestion')::integer, 2), 0);
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_access ua
    WHERE ua.user_id = v_target_user
      AND ua.item_type = 'full_pass'
      AND ua.item_id = 'global'
      AND (ua.is_active IS NULL OR ua.is_active = true)
      AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
      AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
  ) INTO v_has_full_pass;

  v_free_limit := CASE WHEN v_has_full_pass THEN v_pass_limit ELSE v_free_per_day END;

  SELECT coalesce(request_count, 0) INTO v_used
  FROM public.ai_guru_daily_usage
  WHERE user_id = v_target_user AND usage_date = v_today;

  v_used := coalesce(v_used, 0);

  SELECT coalesce(balance, 0)::integer INTO v_coin_balance
  FROM public.coin_wallets
  WHERE user_id = v_target_user;

  v_coin_balance := coalesce(v_coin_balance, 0);
  v_free_left := greatest(v_free_limit - v_used, 0);

  IF NOT v_enabled THEN
    RETURN jsonb_build_object(
      'enabled', false, 'used_today', v_used, 'free_limit', v_free_limit, 'free_left', v_free_left,
      'is_free', false, 'coins_needed', 0, 'coin_balance', v_coin_balance, 'has_full_pass', v_has_full_pass,
      'allowed', false, 'reason', 'ai_disabled'
    );
  END IF;

  IF v_free_left > 0 THEN
    RETURN jsonb_build_object(
      'enabled', true, 'used_today', v_used, 'free_limit', v_free_limit, 'free_left', v_free_left,
      'is_free', true, 'coins_needed', 0, 'coin_balance', v_coin_balance, 'has_full_pass', v_has_full_pass,
      'allowed', true, 'reason', 'free_quota'
    );
  END IF;

  IF v_coin_balance < v_coins_per_q THEN
    RETURN jsonb_build_object(
      'enabled', true, 'used_today', v_used, 'free_limit', v_free_limit, 'free_left', 0,
      'is_free', false, 'coins_needed', v_coins_per_q, 'coin_balance', v_coin_balance, 'has_full_pass', v_has_full_pass,
      'allowed', false, 'reason', 'insufficient_coins'
    );
  END IF;

  RETURN jsonb_build_object(
    'enabled', true, 'used_today', v_used, 'free_limit', v_free_limit, 'free_left', 0,
    'is_free', false, 'coins_needed', v_coins_per_q, 'coin_balance', v_coin_balance, 'has_full_pass', v_has_full_pass,
    'allowed', true, 'reason', 'paid_with_coins'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.consume_ai_guru_quota(p_user_id uuid, p_commit boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_today date := (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_cfg jsonb;
  v_enabled boolean := true;
  v_free_per_day integer := 3;
  v_pass_limit integer := 50;
  v_coins_per_q integer := 2;
  v_has_full_pass boolean := false;
  v_free_limit integer := 3;
  v_used integer := 0;
  v_coin_balance integer := 0;
  v_next_balance integer := 0;
  v_coins_deducted integer := 0;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'auth_required', 'error', 'Authentication required.');
  END IF;

  SELECT coalesce(setting_value, value) INTO v_cfg
  FROM public.platform_settings
  WHERE setting_key = 'ai_tutor_config' OR key = 'ai_tutor_config'
  LIMIT 1;

  IF v_cfg IS NOT NULL AND jsonb_typeof(v_cfg) = 'object' THEN
    v_enabled := coalesce((v_cfg->>'enabled')::boolean, true);
    v_free_per_day := greatest(coalesce((v_cfg->>'freeQuestionsPerDay')::integer, 3), 0);
    v_pass_limit := greatest(coalesce((v_cfg->>'passUserDailyLimit')::integer, 50), v_free_per_day);
    v_coins_per_q := greatest(coalesce((v_cfg->>'coinsPerQuestion')::integer, 2), 0);
  END IF;

  IF NOT v_enabled THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'ai_disabled', 'error', 'Zyvra AI Guru is temporarily undergoing maintenance.');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_access ua
    WHERE ua.user_id = p_user_id
      AND ua.item_type = 'full_pass'
      AND ua.item_id = 'global'
      AND (ua.is_active IS NULL OR ua.is_active = true)
      AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
      AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
  ) INTO v_has_full_pass;

  v_free_limit := CASE WHEN v_has_full_pass THEN v_pass_limit ELSE v_free_per_day END;

  INSERT INTO public.ai_guru_daily_usage (user_id, usage_date, request_count, updated_at)
  VALUES (p_user_id, v_today, 0, pg_catalog.now())
  ON CONFLICT (user_id, usage_date) DO NOTHING;

  SELECT request_count INTO v_used
  FROM public.ai_guru_daily_usage
  WHERE user_id = p_user_id AND usage_date = v_today
  FOR UPDATE;

  IF v_used < v_free_limit THEN
    IF p_commit THEN
      UPDATE public.ai_guru_daily_usage
      SET request_count = request_count + 1, updated_at = pg_catalog.now()
      WHERE user_id = p_user_id AND usage_date = v_today
      RETURNING request_count INTO v_used;
    END IF;

    SELECT coalesce(balance, 0)::integer INTO v_next_balance FROM public.coin_wallets WHERE user_id = p_user_id;
    RETURN jsonb_build_object(
      'allowed', true, 'is_free', true, 'coins_deducted', 0,
      'used_today', v_used, 'free_limit', v_free_limit, 'free_left', greatest(v_free_limit - v_used, 0),
      'next_balance', coalesce(v_next_balance, 0), 'has_full_pass', v_has_full_pass
    );
  END IF;

  INSERT INTO public.coin_wallets (user_id, balance, updated_at)
  VALUES (p_user_id, 0, pg_catalog.now())
  ON CONFLICT (user_id) DO NOTHING;

  SELECT coalesce(balance, 0)::integer INTO v_coin_balance
  FROM public.coin_wallets
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF v_coin_balance < v_coins_per_q THEN
    RETURN jsonb_build_object(
      'allowed', false, 'reason', 'insufficient_coins',
      'coins_needed', v_coins_per_q, 'coin_balance', v_coin_balance,
      'used_today', v_used, 'free_limit', v_free_limit, 'free_left', 0,
      'error', pg_catalog.format('Daily free AI limit (%s) reached. %s Zyvra Coins needed per extra query.', v_free_limit, v_coins_per_q)
    );
  END IF;

  IF p_commit THEN
    IF v_coins_per_q > 0 THEN
      UPDATE public.coin_wallets
      SET balance = balance - v_coins_per_q,
          total_spent = coalesce(total_spent, 0) + v_coins_per_q,
          updated_at = pg_catalog.now()
      WHERE user_id = p_user_id
      RETURNING balance INTO v_next_balance;

      v_coins_deducted := v_coins_per_q;

      INSERT INTO public.coin_ledger (user_id, amount, tx_type, source, reason, reference_id, balance_after, created_at)
      VALUES (p_user_id, v_coins_per_q, 'debit', 'coin_spend', 'Zyvra AI Guru doubt query', 'ai_guru:' || v_today::text, v_next_balance, pg_catalog.now());

      INSERT INTO public.coin_transactions (user_id, amount, transaction_type, description, reason, created_at)
      VALUES (p_user_id, -v_coins_per_q, 'debit', 'Zyvra AI Guru doubt query', 'Zyvra AI Guru doubt query', pg_catalog.now());
    ELSE
      v_next_balance := v_coin_balance;
    END IF;

    UPDATE public.ai_guru_daily_usage
    SET request_count = request_count + 1, updated_at = pg_catalog.now()
    WHERE user_id = p_user_id AND usage_date = v_today
    RETURNING request_count INTO v_used;
  ELSE
    v_next_balance := v_coin_balance;
  END IF;

  RETURN jsonb_build_object(
    'allowed', true, 'is_free', false, 'coins_deducted', v_coins_deducted,
    'used_today', v_used, 'free_limit', v_free_limit, 'free_left', 0,
    'next_balance', v_next_balance, 'has_full_pass', v_has_full_pass
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_ai_guru_quota(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_ai_guru_quota(uuid, boolean) TO service_role;

-- =========================================================================
-- 2. Chapter Resources RLS + Public Safe Metadata RPC + Published Check
-- =========================================================================
CREATE OR REPLACE FUNCTION public.get_published_chapter_resources(p_chapter_id uuid)
 RETURNS TABLE (
   id uuid,
   chapter_id uuid,
   title text,
   resource_type text,
   note_format text,
   storage_provider text,
   block_count integer,
   metadata jsonb,
   file_size text,
   page_count integer,
   is_downloadable boolean,
   is_free_preview boolean,
   status text,
   display_order integer
 )
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT
    r.id,
    r.chapter_id,
    r.title,
    r.resource_type,
    r.note_format,
    r.storage_provider,
    r.block_count,
    CASE
      WHEN r.metadata IS NULL THEN '{}'::jsonb
      ELSE r.metadata - 'github_path' - 'raw_url' - 'file_url'
    END AS metadata,
    r.file_size,
    r.page_count,
    coalesce(r.is_downloadable, false) AS is_downloadable,
    coalesce(r.is_free_preview, false) AS is_free_preview,
    r.status,
    r.display_order
  FROM public.chapter_resources r
  JOIN public.chapters c ON c.id = r.chapter_id
  WHERE r.chapter_id = p_chapter_id
    AND (
      public.is_admin_user()
      OR (
        lower(coalesce(r.status, '')) IN ('published', 'active', 'live', 'available')
        AND lower(coalesce(c.status, '')) IN ('published', 'active', 'live', 'available', 'coming-soon', 'coming_soon')
      )
    )
  ORDER BY coalesce(r.display_order, 0) ASC, r.created_at ASC;
$function$;

DROP POLICY IF EXISTS "Chapter resources select policy" ON public.chapter_resources;
CREATE POLICY "Chapter resources select policy"
  ON public.chapter_resources FOR SELECT TO public
  USING (
    (SELECT public.is_admin_user())
    OR (
      lower(coalesce(status, '')) IN ('published', 'active', 'live', 'available')
      AND EXISTS (
        SELECT 1 FROM public.chapters c
        WHERE c.id = chapter_resources.chapter_id
          AND lower(coalesce(c.status, '')) IN ('published', 'active', 'live', 'available', 'coming-soon', 'coming_soon')
      )
      AND (
        coalesce(is_free_preview, false) = true
        OR (
          auth.uid() IS NOT NULL
          AND public.user_has_chapter_notes_access(auth.uid(), chapter_resources.chapter_id)
        )
      )
    )
  );

CREATE OR REPLACE FUNCTION public.get_authorized_chapter_resource_url(p_resource_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id UUID := auth.uid();
  v_is_admin BOOLEAN := public.is_admin_user();
  v_res RECORD;
  v_allowed BOOLEAN := false;
BEGIN
  IF p_resource_id IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Resource ID is required.');
  END IF;

  SELECT
    r.id, r.chapter_id, r.title, r.resource_type, r.note_format, r.storage_provider,
    r.file_url, r.raw_url, r.github_path, r.metadata, r.is_free_preview, r.is_downloadable, r.status,
    c.status AS chapter_status
  INTO v_res
  FROM public.chapter_resources r
  JOIN public.chapters c ON c.id = r.chapter_id
  WHERE r.id = p_resource_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Resource not found.');
  END IF;

  IF NOT v_is_admin THEN
    IF lower(coalesce(v_res.status, '')) NOT IN ('published', 'active', 'live', 'available')
       OR lower(coalesce(v_res.chapter_status, '')) NOT IN ('published', 'active', 'live', 'available', 'coming-soon', 'coming_soon') THEN
      RETURN jsonb_build_object('allowed', false, 'error', 'This note is not published.');
    END IF;
  END IF;

  IF v_is_admin OR coalesce(v_res.is_free_preview, false) = true THEN
    v_allowed := true;
  ELSIF v_user_id IS NOT NULL THEN
    v_allowed := public.user_has_chapter_notes_access(v_user_id, v_res.chapter_id);
  END IF;

  IF NOT v_allowed THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Purchase Notes or an eligible pass to access this note.');
  END IF;

  RETURN jsonb_build_object(
    'allowed', true,
    'id', v_res.id,
    'chapter_id', v_res.chapter_id,
    'title', v_res.title,
    'resource_type', v_res.resource_type,
    'note_format', v_res.note_format,
    'storage_provider', v_res.storage_provider,
    'file_url', v_res.file_url,
    'raw_url', v_res.raw_url,
    'github_path', v_res.github_path,
    'metadata', coalesce(v_res.metadata, '{}'::jsonb),
    'is_free_preview', coalesce(v_res.is_free_preview, false),
    'is_downloadable', coalesce(v_res.is_downloadable, false)
  );
END;
$function$;

-- =========================================================================
-- 3. Checkout Parity: Apply Coupon First, Then Cap Coins Against afterCoupon
-- =========================================================================
CREATE OR REPLACE FUNCTION public.create_checkout_order(p_item_type text, p_item_id text, p_coins_to_redeem integer DEFAULT 0, p_coupon_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id UUID := auth.uid();
  v_clean_type TEXT := lower(pg_catalog.btrim(p_item_type));
  v_clean_coupon TEXT := upper(nullif(pg_catalog.btrim(p_coupon_code), ''));
  v_base_price NUMERIC(10, 2) := 0;
  v_item_title TEXT := '';
  v_coins_per_rupee NUMERIC := 10;
  v_max_discount_pct NUMERIC := 20;
  v_wallet_balance INTEGER := 0;
  v_reserved_coins INTEGER := 0;
  v_max_coins INTEGER := 0;
  v_coins_used INTEGER := 0;
  v_discount NUMERIC(10, 2) := 0;
  v_coupon_discount NUMERIC(10, 2) := 0;
  v_after_coupon NUMERIC(10, 2) := 0;
  v_applied_coupon TEXT := NULL;
  v_total_discount NUMERIC(10, 2) := 0;
  v_payable NUMERIC(10, 2) := 0;
  v_amount_paise BIGINT := 0;
  v_order_id UUID;
  v_conf JSONB;
  v_coupons_raw JSONB;
  v_coupon_elem JSONB;
  v_coupon_scope TEXT;
  v_coupon_type TEXT;
  v_coupon_val NUMERIC;
  v_ch RECORD;
  v_fol RECORD;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF v_clean_type NOT IN ('folder', 'chapter', 'exam', 'tool', 'toolbox_combo', 'full_pass', 'exam_notes', 'folder_notes', 'chapter_notes') THEN
    RAISE EXCEPTION 'Invalid item_type: %', p_item_type;
  END IF;
  IF coalesce(p_coins_to_redeem, 0) < 0 THEN
    RAISE EXCEPTION 'Coin redemption cannot be negative';
  END IF;

  IF v_clean_type IN ('full_pass', 'tool', 'toolbox_combo') THEN
    IF v_clean_type = 'full_pass' AND p_item_id <> 'global' THEN RAISE EXCEPTION 'Invalid Full Pass item'; END IF;
    IF v_clean_type = 'toolbox_combo' AND p_item_id <> 'all-tools' THEN RAISE EXCEPTION 'Invalid Toolbox bundle item'; END IF;
    IF v_clean_type = 'tool' AND p_item_id !~ '^[a-z0-9][a-z0-9-]{0,79}$' THEN RAISE EXCEPTION 'Invalid Toolbox item'; END IF;
    IF v_clean_type = 'full_pass' THEN
      SELECT coalesce(((coalesce(setting_value, value)->>'price')::numeric), 0), 'Zyvra Full Pass' INTO v_base_price, v_item_title
      FROM public.platform_settings WHERE setting_key = 'full_pass_config' OR key = 'full_pass_config' LIMIT 1;
    ELSIF v_clean_type = 'toolbox_combo' THEN
      SELECT coalesce(((coalesce(setting_value, value)->'combo'->>'price')::numeric), 0), 'Toolbox: All Tools' INTO v_base_price, v_item_title
      FROM public.platform_settings WHERE setting_key = 'toolbox_pricing' OR key = 'toolbox_pricing' LIMIT 1;
    ELSE
      SELECT coalesce(((coalesce(setting_value, value)->'tools'->p_item_id->>'price')::numeric), 0), 'Toolbox: ' || p_item_id INTO v_base_price, v_item_title
      FROM public.platform_settings WHERE setting_key = 'toolbox_pricing' OR key = 'toolbox_pricing' LIMIT 1;
    END IF;
    IF v_base_price <= 0 THEN RAISE EXCEPTION 'This item is not currently available for purchase'; END IF;
  ELSIF v_clean_type = 'folder' THEN
    SELECT coalesce(price, effective_price, base_price, 0), coalesce(title, '')
    INTO v_base_price, v_item_title
    FROM public.folders
    WHERE id = p_item_id::UUID;
  ELSIF v_clean_type = 'chapter' THEN
    SELECT coalesce(price, custom_price, 0), coalesce(title, '')
    INTO v_base_price, v_item_title
    FROM public.chapters
    WHERE id = p_item_id::UUID;
  ELSIF v_clean_type = 'exam' THEN
    SELECT coalesce(price, pass_price, 0), coalesce(title, '')
    INTO v_base_price, v_item_title
    FROM public.exams
    WHERE id = p_item_id::UUID;
  ELSIF v_clean_type = 'exam_notes' THEN
    SELECT coalesce(notes_price, 0), coalesce(title, '') || ' — Exam Notes'
    INTO v_base_price, v_item_title
    FROM public.exams
    WHERE id = p_item_id::UUID;
  ELSIF v_clean_type = 'folder_notes' THEN
    SELECT id, exam_id, title, coalesce(notes_price, 0) AS notes_price
    INTO v_fol
    FROM public.folders
    WHERE id = p_item_id::UUID;
    v_item_title := coalesce(v_fol.title, '') || ' — Folder Notes';
    v_base_price := coalesce(v_fol.notes_price, 0);
    IF v_base_price <= 0 AND v_fol.id IS NOT NULL THEN
      WITH RECURSIVE anc AS (
        SELECT id, COALESCE(parent_folder_id, parent_id) AS parent_folder_id, coalesce(notes_price, 0) AS np, 1 AS d
        FROM public.folders WHERE id = v_fol.id
        UNION ALL
        SELECT f.id, COALESCE(f.parent_folder_id, f.parent_id), coalesce(f.notes_price, 0), anc.d + 1
        FROM public.folders f JOIN anc ON f.id = anc.parent_folder_id
      )
      SELECT np INTO v_base_price FROM anc WHERE np > 0 ORDER BY d ASC LIMIT 1;
      IF coalesce(v_base_price, 0) <= 0 AND v_fol.exam_id IS NOT NULL THEN
        SELECT coalesce(notes_price, 0) INTO v_base_price FROM public.exams WHERE id = v_fol.exam_id;
      END IF;
    END IF;
  ELSIF v_clean_type = 'chapter_notes' THEN
    SELECT id, folder_id, title, coalesce(notes_price, 0) AS notes_price
    INTO v_ch
    FROM public.chapters
    WHERE id = p_item_id::UUID;
    v_item_title := coalesce(v_ch.title, '') || ' — Chapter Notes';
    v_base_price := coalesce(v_ch.notes_price, 0);
    IF v_base_price <= 0 AND v_ch.folder_id IS NOT NULL THEN
      WITH RECURSIVE anc AS (
        SELECT id, exam_id, COALESCE(parent_folder_id, parent_id) AS parent_folder_id, coalesce(notes_price, 0) AS np, 1 AS d
        FROM public.folders WHERE id = v_ch.folder_id
        UNION ALL
        SELECT f.id, f.exam_id, COALESCE(f.parent_folder_id, f.parent_id), coalesce(f.notes_price, 0), anc.d + 1
        FROM public.folders f JOIN anc ON f.id = anc.parent_folder_id
      )
      SELECT np INTO v_base_price FROM anc WHERE np > 0 ORDER BY d ASC LIMIT 1;
      IF coalesce(v_base_price, 0) <= 0 THEN
        SELECT coalesce(e.notes_price, 0) INTO v_base_price
        FROM public.folders f JOIN public.exams e ON e.id = f.exam_id
        WHERE f.id = v_ch.folder_id;
      END IF;
    END IF;
  END IF;

  IF coalesce(v_base_price, 0) <= 0 THEN
    RAISE EXCEPTION 'Item has no price or is free';
  END IF;

  IF v_clean_coupon IS NOT NULL THEN
    SELECT coalesce(setting_value, value)
    INTO v_coupons_raw
    FROM public.platform_settings
    WHERE setting_key = 'coupon_codes'
       OR key = 'coupon_codes'
    LIMIT 1;

    IF jsonb_typeof(v_coupons_raw) = 'string' THEN
      BEGIN
        v_coupons_raw := (v_coupons_raw #>> '{}')::jsonb;
      EXCEPTION WHEN OTHERS THEN
        v_coupons_raw := '[]'::jsonb;
      END;
    END IF;

    IF jsonb_typeof(v_coupons_raw) = 'array' THEN
      SELECT elem INTO v_coupon_elem
      FROM jsonb_array_elements(v_coupons_raw) AS elem
      WHERE upper(pg_catalog.btrim(coalesce(elem->>'code', ''))) = v_clean_coupon
        AND coalesce((elem->>'active')::boolean, true) = true
      LIMIT 1;

      IF v_coupon_elem IS NOT NULL THEN
        v_coupon_scope := lower(coalesce(v_coupon_elem->>'scope', 'global'));
        IF v_coupon_scope = 'global'
           OR (v_coupon_scope = 'folder' AND (nullif(v_coupon_elem->>'target_folder_id', '') IS NULL OR v_coupon_elem->>'target_folder_id' = p_item_id))
           OR (v_coupon_scope = 'exam' AND (nullif(v_coupon_elem->>'target_exam_id', '') IS NULL OR v_coupon_elem->>'target_exam_id' = p_item_id)) THEN
          v_coupon_type := lower(coalesce(v_coupon_elem->>'discount_type', 'fixed'));
          v_coupon_val := greatest(coalesce((v_coupon_elem->>'discount_value')::NUMERIC, 0), 0);
          IF v_coupon_type IN ('percent', 'percentage') THEN
            v_coupon_discount := round((v_base_price * least(100, v_coupon_val)) / 100.0, 2);
          ELSE
            v_coupon_discount := least(v_base_price, v_coupon_val);
          END IF;
          IF v_coupon_discount > 0 THEN
            v_applied_coupon := v_coupon_elem->>'code';
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  v_after_coupon := greatest(0, round(v_base_price - v_coupon_discount, 2));

  SELECT coalesce(setting_value, value)
  INTO v_conf
  FROM public.platform_settings
  WHERE setting_key = 'coin_redemption_config'
     OR key = 'coin_redemption_config'
  LIMIT 1;

  IF v_conf IS NOT NULL THEN
    v_coins_per_rupee := coalesce((v_conf->>'coins_per_rupee')::NUMERIC, 10);
    v_max_discount_pct := coalesce((v_conf->>'max_discount_percent')::NUMERIC, 20);
  END IF;

  INSERT INTO public.coin_wallets (user_id, balance, updated_at)
  VALUES (v_user_id, 0, pg_catalog.now())
  ON CONFLICT (user_id) DO NOTHING;

  SELECT coalesce(balance, 0)::INTEGER
  INTO v_wallet_balance
  FROM public.coin_wallets
  WHERE user_id = v_user_id
  FOR UPDATE;

  UPDATE public.payment_orders
  SET status = 'expired',
      updated_at = pg_catalog.now()
  WHERE user_id = v_user_id
    AND status = 'created'
    AND razorpay_order_id IS NULL
    AND gateway_order_id IS NULL
    AND created_at < (pg_catalog.now() - INTERVAL '30 minutes');

  SELECT coalesce(sum(greatest(coins_redeemed, 0)), 0)::INTEGER
  INTO v_reserved_coins
  FROM public.payment_orders
  WHERE user_id = v_user_id
    AND status IN ('created', 'pending')
    AND (
      created_at >= (pg_catalog.now() - INTERVAL '30 minutes')
      OR razorpay_order_id IS NOT NULL
      OR gateway_order_id IS NOT NULL
    )
    AND coins_redeemed > 0;

  v_wallet_balance := greatest(v_wallet_balance - v_reserved_coins, 0);
  v_max_coins := least(
    v_wallet_balance,
    floor(round(v_after_coupon * v_max_discount_pct, 2) / 100.0 * v_coins_per_rupee)::INTEGER
  );

  IF p_coins_to_redeem > 0 AND v_max_coins > 0 THEN
    v_coins_used := least(p_coins_to_redeem, v_max_coins);
    v_discount := least(v_after_coupon, round((v_coins_used::NUMERIC / v_coins_per_rupee), 2));
  END IF;

  v_payable := greatest(0, round(v_after_coupon - v_discount, 2));
  IF v_payable < 1 THEN
    v_payable := 1.00;
  END IF;
  v_total_discount := greatest(0, round(v_base_price - v_payable, 2));
  v_amount_paise := round(v_payable * 100)::BIGINT;

  INSERT INTO public.payment_orders (
    user_id, order_type, item_type, item_id, item_title, tier,
    base_amount, coins_redeemed,
    coupon_code, coupon_discount,
    discount_amount, final_amount, amount, amount_paise, status, currency
  )
  VALUES (
    v_user_id, v_clean_type, v_clean_type, p_item_id, v_item_title, v_clean_type,
    v_base_price, v_coins_used,
    v_applied_coupon, v_coupon_discount,
    v_total_discount, v_payable, v_payable, v_amount_paise, 'created', 'INR'
  )
  RETURNING id INTO v_order_id;

  RETURN jsonb_build_object(
    'order', jsonb_build_object(
      'id', v_order_id,
      'order_id', v_order_id,
      'item_type', v_clean_type,
      'item_id', p_item_id,
      'item_title', v_item_title,
      'base_amount', v_base_price,
      'coins_redeemed', v_coins_used,
      'coupon_code', v_applied_coupon,
      'coupon_discount', v_coupon_discount,
      'discount_amount', v_total_discount,
      'final_amount', v_payable,
      'amount', v_payable,
      'amount_paise', v_amount_paise,
      'currency', 'INR'
    )
  );
END;
$function$;

-- =========================================================================
-- 4. Admin Atomic Order Verification RPC
-- =========================================================================
CREATE OR REPLACE FUNCTION public.admin_verify_payment_order(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_order public.payment_orders%ROWTYPE;
  v_gw_order text;
  v_pay_id text;
  v_result jsonb;
BEGIN
  IF v_caller IS NULL OR NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Forbidden: Admin access required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_order FROM public.payment_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Payment order not found.');
  END IF;

  v_gw_order := coalesce(nullif(pg_catalog.btrim(coalesce(v_order.gateway_order_id, v_order.razorpay_order_id, '')), ''), 'admin_verify_' || p_order_id::text);
  v_pay_id := coalesce(nullif(pg_catalog.btrim(coalesce(v_order.gateway_payment_id, v_order.razorpay_payment_id, '')), ''), 'admin_pay_' || p_order_id::text);

  IF v_order.gateway_order_id IS NULL THEN
    UPDATE public.payment_orders
    SET gateway_order_id = v_gw_order,
        updated_at = pg_catalog.now()
    WHERE id = p_order_id;
  END IF;

  v_result := public.fulfill_checkout_order_atomic(
    p_order_id::text,
    v_gw_order,
    v_pay_id,
    v_order.amount_paise,
    coalesce(v_order.currency, 'INR')
  );

  IF coalesce((v_result->>'success')::boolean, false) THEN
    UPDATE public.user_access
    SET grant_source = CASE WHEN grant_source = 'purchase' THEN 'admin_verify' ELSE grant_source END,
        granted_by = COALESCE(granted_by, v_caller),
        reason = COALESCE(reason, 'Manually verified order ' || pg_catalog.left(p_order_id::text, 8)),
        updated_at = pg_catalog.now()
    WHERE order_id = p_order_id;
  END IF;

  RETURN v_result;
END;
$function$;

-- =========================================================================
-- 5. Exam Timer Server Deadline Enforcement
-- =========================================================================
CREATE OR REPLACE FUNCTION public.start_test_attempt(p_test_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'extensions', 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_test public.tests%ROWTYPE;
  v_attempt public.test_attempts%ROWTYPE;
  v_existing_attempts integer := 0;
  v_has_access boolean := false;
  v_active_attempt public.test_attempts%ROWTYPE;
  v_duration_secs integer := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_test FROM public.tests WHERE id = p_test_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test not found.' USING ERRCODE = 'P0002';
  END IF;

  IF lower(coalesce(v_test.status, '')) NOT IN ('published', 'live', 'available')
     AND NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Test is not currently available.' USING ERRCODE = 'P0001';
  END IF;

  IF public.is_admin_user() THEN
    v_has_access := true;
  ELSIF coalesce(v_test.is_free, false) = true OR lower(coalesce(v_test.access_mode, 'free')) IN ('free', 'public') THEN
    v_has_access := true;
  ELSE
    v_has_access := public.check_user_access(v_user_id, 'test', p_test_id::text);
    IF NOT v_has_access AND v_test.chapter_id IS NOT NULL THEN
      v_has_access := public.check_user_access(v_user_id, 'chapter', v_test.chapter_id::text);
    END IF;
    IF NOT v_has_access AND v_test.folder_id IS NOT NULL THEN
      v_has_access := public.check_user_access(v_user_id, 'folder', v_test.folder_id::text);
    END IF;
    IF NOT v_has_access AND v_test.exam_id IS NOT NULL THEN
      v_has_access := public.check_user_access(v_user_id, 'exam', v_test.exam_id::text);
    END IF;
  END IF;

  IF NOT v_has_access THEN
    RAISE EXCEPTION 'Access denied. You have not unlocked or purchased this test.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_active_attempt
  FROM public.test_attempts
  WHERE test_id = p_test_id
    AND user_id = v_user_id
    AND lower(coalesce(status, '')) IN ('in_progress', 'started', 'paused', 'pending')
  ORDER BY created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN to_jsonb(v_active_attempt);
  END IF;

  IF v_test.attempt_limit IS NOT NULL AND v_test.attempt_limit > 0 THEN
    SELECT count(*)::integer INTO v_existing_attempts
    FROM public.test_attempts
    WHERE test_id = p_test_id AND user_id = v_user_id;

    IF v_existing_attempts >= v_test.attempt_limit AND NOT public.is_admin_user() THEN
      RAISE EXCEPTION 'Maximum attempt limit of % reached for this test.', v_test.attempt_limit USING ERRCODE = 'P0001';
    END IF;
  END IF;

  v_duration_secs := greatest(coalesce(v_test.duration_minutes, 0) * 60, 0);

  INSERT INTO public.test_attempts (
    test_id, user_id, status, started_at, total_marks, max_score,
    remaining_seconds, timer_deadline_at, state_json, created_at, updated_at
  )
  VALUES (
    p_test_id,
    v_user_id,
    'in_progress',
    now(),
    coalesce(v_test.total_marks, 0),
    coalesce(v_test.total_marks, 0),
    v_duration_secs,
    CASE WHEN v_duration_secs > 0 THEN now() + make_interval(secs => v_duration_secs) ELSE NULL END,
    '{"answers":{}}'::jsonb,
    now(),
    now()
  )
  RETURNING * INTO v_attempt;

  RETURN to_jsonb(v_attempt);
END;
$function$;

CREATE OR REPLACE FUNCTION public.submit_question_answer(p_attempt_id uuid, p_question_id uuid, p_selected_option text DEFAULT NULL::text, p_selected_option_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_attempt public.test_attempts%ROWTYPE;
  v_test public.tests%ROWTYPE;
  v_question public.questions%ROWTYPE;
  v_existing_answers jsonb;
  v_existing_option text;
  v_clean_selected text;
  v_selected_opt_id uuid;
  v_solution_mode text;
  v_is_correct boolean := false;
  v_correct_answer text;
  v_correct_option_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_attempt
  FROM public.test_attempts
  WHERE id = p_attempt_id AND user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Test attempt not found.');
  END IF;

  IF lower(coalesce(v_attempt.status, '')) IN ('completed', 'submitted') THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Cannot submit answers to a completed test.');
  END IF;

  IF v_attempt.timer_deadline_at IS NOT NULL
     AND lower(coalesce(v_attempt.status, '')) <> 'paused'
     AND pg_catalog.now() > (v_attempt.timer_deadline_at + interval '60 seconds') THEN
    RETURN jsonb_build_object('allowed', false, 'expired', true, 'error', 'Test timer has expired. Please submit your attempt.');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.test_questions tq
    WHERE tq.test_id = v_attempt.test_id
      AND (tq.question_id = p_question_id OR tq.id = p_question_id)
  ) THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Question does not belong to this test.');
  END IF;

  SELECT * INTO v_test FROM public.tests WHERE id = v_attempt.test_id;
  v_solution_mode := lower(coalesce(v_test.solution_mode, ''));

  v_existing_answers := coalesce(v_attempt.state_json->'answers', '{}'::jsonb);
  v_existing_option := upper(nullif(pg_catalog.btrim(v_existing_answers->>p_question_id::text), ''));

  IF coalesce(pg_catalog.cardinality(p_selected_option_ids), 0) > 0 THEN
    SELECT qo.id, qo.option_key, qo.is_correct
    INTO v_selected_opt_id, v_clean_selected, v_is_correct
    FROM public.question_options AS qo
    WHERE qo.question_id = p_question_id
      AND qo.id = p_selected_option_ids[1]
    LIMIT 1;
  ELSE
    v_clean_selected := upper(nullif(pg_catalog.btrim(p_selected_option), ''));
    IF v_clean_selected IS NOT NULL THEN
      SELECT qo.id, qo.is_correct
      INTO v_selected_opt_id, v_is_correct
      FROM public.question_options AS qo
      WHERE qo.question_id = p_question_id
        AND qo.option_key = v_clean_selected
      LIMIT 1;
    END IF;
  END IF;

  IF v_clean_selected IS NULL THEN
    IF v_solution_mode = 'immediate' THEN
      RETURN jsonb_build_object('allowed', false, 'error', 'Cannot clear answers in Practice Mode.');
    ELSE
      v_existing_answers := v_existing_answers - p_question_id::text;
      UPDATE public.test_attempts
      SET state_json = jsonb_set(coalesce(state_json, '{}'::jsonb), '{answers}', v_existing_answers),
          updated_at = pg_catalog.clock_timestamp()
      WHERE id = p_attempt_id;
      RETURN jsonb_build_object('allowed', true, 'cleared', true, 'question_id', p_question_id);
    END IF;
  END IF;

  SELECT q.* INTO v_question FROM public.questions q WHERE q.id = p_question_id LIMIT 1;
  v_correct_answer := upper(nullif(pg_catalog.btrim(v_question.correct_answer), ''));
  SELECT qo.id INTO v_correct_option_id
  FROM public.question_options AS qo
  WHERE qo.question_id = p_question_id AND qo.is_correct = true
  ORDER BY qo.display_order
  LIMIT 1;

  IF v_selected_opt_id IS NULL THEN
    v_is_correct := (v_clean_selected = v_correct_answer);
  END IF;

  IF v_existing_option IS NOT NULL THEN
    IF v_existing_option = v_clean_selected THEN
      IF v_solution_mode = 'immediate' THEN
        RETURN jsonb_build_object(
          'allowed', true, 'locked', true, 'idempotent', true,
          'question_id', p_question_id,
          'selected_option', v_clean_selected,
          'selected_option_id', v_selected_opt_id,
          'correct_answer', v_question.correct_answer,
          'correct_option_id', v_correct_option_id,
          'explanation', v_question.explanation,
          'explanation_hi', v_question.explanation_hi,
          'distractor_notes', v_question.distractor_notes,
          'is_correct', v_is_correct
        );
      ELSE
        RETURN jsonb_build_object(
          'allowed', true, 'locked', false, 'idempotent', true,
          'question_id', p_question_id,
          'selected_option', v_clean_selected,
          'selected_option_id', v_selected_opt_id
        );
      END IF;
    ELSE
      IF v_solution_mode = 'immediate' THEN
        RETURN jsonb_build_object('allowed', false, 'locked', true, 'error', 'Answer is permanently locked and cannot be modified.', 'locked_option', v_existing_option);
      ELSE
        v_existing_answers := jsonb_set(v_existing_answers, ARRAY[p_question_id::text], to_jsonb(v_clean_selected));
        UPDATE public.test_attempts
        SET state_json = jsonb_set(coalesce(state_json, '{}'::jsonb), '{answers}', v_existing_answers),
            updated_at = pg_catalog.clock_timestamp()
        WHERE id = p_attempt_id;
        RETURN jsonb_build_object(
          'allowed', true, 'locked', false, 'updated', true,
          'question_id', p_question_id,
          'selected_option', v_clean_selected,
          'selected_option_id', v_selected_opt_id
        );
      END IF;
    END IF;
  END IF;

  v_existing_answers := jsonb_set(v_existing_answers, ARRAY[p_question_id::text], to_jsonb(v_clean_selected));
  UPDATE public.test_attempts
  SET state_json = jsonb_set(coalesce(state_json, '{}'::jsonb), '{answers}', v_existing_answers),
      updated_at = pg_catalog.clock_timestamp()
  WHERE id = p_attempt_id;

  IF v_solution_mode = 'immediate' THEN
    RETURN jsonb_build_object(
      'allowed', true, 'locked', true,
      'question_id', p_question_id,
      'selected_option', v_clean_selected,
      'selected_option_id', v_selected_opt_id,
      'correct_answer', v_question.correct_answer,
      'correct_option_id', v_correct_option_id,
      'explanation', v_question.explanation,
      'explanation_hi', v_question.explanation_hi,
      'distractor_notes', v_question.distractor_notes,
      'is_correct', v_is_correct
    );
  ELSE
    RETURN jsonb_build_object(
      'allowed', true, 'locked', false,
      'question_id', p_question_id,
      'selected_option', v_clean_selected,
      'selected_option_id', v_selected_opt_id
    );
  END IF;
END;
$function$;
