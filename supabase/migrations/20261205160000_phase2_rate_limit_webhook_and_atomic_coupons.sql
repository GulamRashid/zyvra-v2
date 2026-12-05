-- ============================================================================
-- Phase 2 - Batch 2A & 2B: Distributed Rate Limits, Webhook Replay Guard, & Atomic Coupons
-- ============================================================================

-- 1. Unlogged table & atomic RPC for distributed API rate limiting
CREATE UNLOGGED TABLE IF NOT EXISTS public.api_rate_limits (
  bucket text PRIMARY KEY,
  hit_count integer NOT NULL DEFAULT 1,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_rate_limits_expires_at
  ON public.api_rate_limits (expires_at);

ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.api_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.api_rate_limits TO service_role;

CREATE OR REPLACE FUNCTION public.check_api_rate_limit(
  p_bucket text,
  p_window_seconds integer,
  p_max_hits integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_now timestamptz := pg_catalog.now();
  v_window integer := greatest(coalesce(p_window_seconds, 60), 1);
  v_hits integer := 0;
BEGIN
  IF p_bucket IS NULL OR pg_catalog.btrim(p_bucket) = '' OR coalesce(p_max_hits, 0) <= 0 THEN
    RETURN false;
  END IF;

  INSERT INTO public.api_rate_limits (bucket, hit_count, expires_at)
  VALUES (
    p_bucket,
    1,
    v_now + pg_catalog.make_interval(secs => v_window)
  )
  ON CONFLICT (bucket) DO UPDATE
  SET
    hit_count = CASE
      WHEN public.api_rate_limits.expires_at <= v_now THEN 1
      ELSE public.api_rate_limits.hit_count + 1
    END,
    expires_at = CASE
      WHEN public.api_rate_limits.expires_at <= v_now THEN v_now + pg_catalog.make_interval(secs => v_window)
      ELSE public.api_rate_limits.expires_at
    END
  RETURNING hit_count INTO v_hits;

  -- Opportunistic lightweight cleanup (~2% of calls) to keep unlogged table compact
  IF pg_catalog.random() < 0.02 THEN
    DELETE FROM public.api_rate_limits
    WHERE expires_at < (v_now - INTERVAL '5 minutes');
  END IF;

  RETURN v_hits > p_max_hits;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.check_api_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.check_api_rate_limit(text, integer, integer) TO service_role;

-- 2. Razorpay webhook replay-protection table (service_role only)
CREATE TABLE IF NOT EXISTS public.webhook_events (
  event_id text PRIMARY KEY,
  event_type text,
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_webhook_events_received_at
  ON public.webhook_events (received_at DESC);

ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.webhook_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.webhook_events TO service_role;

-- 3. Atomic create_checkout_order with p_coupon_code support
DROP FUNCTION IF EXISTS public.create_checkout_order(text, text, integer);
CREATE OR REPLACE FUNCTION public.create_checkout_order(
  p_item_type text,
  p_item_id text,
  p_coins_to_redeem integer DEFAULT 0,
  p_coupon_code text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF v_clean_type NOT IN ('folder', 'chapter', 'exam', 'tool', 'toolbox_combo', 'full_pass') THEN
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
  ELSE
    SELECT coalesce(price, pass_price, 0), coalesce(title, '')
    INTO v_base_price, v_item_title
    FROM public.exams
    WHERE id = p_item_id::UUID;
  END IF;

  IF v_base_price <= 0 THEN
    RAISE EXCEPTION 'Item has no price or is free';
  END IF;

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

  -- Expire truly abandoned unattempted orders older than 30 minutes
  UPDATE public.payment_orders
  SET status = 'expired',
      updated_at = pg_catalog.now()
  WHERE user_id = v_user_id
    AND status = 'created'
    AND razorpay_order_id IS NULL
    AND gateway_order_id IS NULL
    AND created_at < (pg_catalog.now() - INTERVAL '30 minutes');

  -- Sum reserved coins from active unfulfilled orders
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
    floor(v_base_price * (v_max_discount_pct / 100.0) * v_coins_per_rupee)::INTEGER
  );

  IF p_coins_to_redeem > 0 AND v_max_coins > 0 THEN
    v_coins_used := least(p_coins_to_redeem, v_max_coins);
    v_discount := round((v_coins_used::NUMERIC / v_coins_per_rupee), 2);
    v_discount := least(v_base_price, v_discount);
  END IF;

  -- Atomic coupon validation & deduction inside the same transaction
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

  v_payable := greatest(0, v_base_price - v_discount - v_coupon_discount);
  IF v_applied_coupon IS NOT NULL AND v_payable < 1 THEN
    v_payable := 1.00;
  END IF;
  v_total_discount := greatest(0, v_base_price - v_payable);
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
      'order_type', v_clean_type,
      'item_type', v_clean_type,
      'item_id', p_item_id,
      'item_title', v_item_title,
      'base_amount', v_base_price,
      'coins_redeemed', v_coins_used,
      'coupon_code', v_applied_coupon,
      'coupon_discount', v_coupon_discount,
      'discount', v_total_discount,
      'discount_amount', v_total_discount,
      'final_amount', v_payable,
      'amount', v_payable,
      'amount_paise', v_amount_paise,
      'currency', 'INR',
      'status', 'created'
    )
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.create_checkout_order(text, text, integer, text) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.create_checkout_order(text, text, integer, text) TO authenticated, service_role;
