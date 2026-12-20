-- Phase 4 Security Hardening:
-- 1. Remove 'coupon_codes' from public platform_settings SELECT policies and 'payment_config' from anon.
-- 2. Add validate_coupon_code(p_code, p_item_id) SECURITY DEFINER RPC (authenticated only).
-- 3. Add server-authoritative public.tool_unlocks table for 24h coin-gated tool passes.

-- 1. Tighten platform_settings SELECT policies
DROP POLICY IF EXISTS "Platform settings anon select policy" ON public.platform_settings;
CREATE POLICY "Platform settings anon select policy"
  ON public.platform_settings
  FOR SELECT
  TO anon
  USING (
    COALESCE(key, setting_key) = ANY (ARRAY[
      'guest_demo_enabled', 'general', 'coins_config',
      'coin_redemption_config', 'global_pricing_enabled', 'toolbox_pricing',
      'referral_program_config', 'referral_enabled',
      'referrer_reward_coins', 'referred_reward_coins', 'test_coin_reward_slabs',
      'full_pass_config', 'study_toolbox_config', 'ai_tutor_config'
    ])
  );

DROP POLICY IF EXISTS "Platform settings authenticated select policy" ON public.platform_settings;
CREATE POLICY "Platform settings authenticated select policy"
  ON public.platform_settings
  FOR SELECT
  TO authenticated
  USING (
    COALESCE(key, setting_key) = ANY (ARRAY[
      'guest_demo_enabled', 'general', 'coins_config', 'payment_config',
      'coin_redemption_config', 'global_pricing_enabled', 'toolbox_pricing',
      'referral_program_config', 'referral_enabled',
      'referrer_reward_coins', 'referred_reward_coins', 'test_coin_reward_slabs',
      'full_pass_config', 'study_toolbox_config', 'ai_tutor_config'
    ])
    OR (
      (SELECT auth.uid()) IS NOT NULL
      AND (
        COALESCE(key, setting_key) = ('support_chat:' || ((SELECT auth.uid()))::text)
        OR (SELECT public.is_admin_user())
      )
    )
  );

-- 2. Server-side single-coupon validator RPC (never exposes the full coupon list)
CREATE OR REPLACE FUNCTION public.validate_coupon_code(
  p_code TEXT,
  p_item_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id UUID := auth.uid();
  v_clean_code TEXT := upper(nullif(pg_catalog.btrim(p_code), ''));
  v_coupons_raw JSONB;
  v_elem JSONB;
  v_exp_raw TEXT;
  v_exp TIMESTAMPTZ := NULL;
  v_scope TEXT;
  v_type TEXT;
  v_val NUMERIC;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('valid', false, 'error', 'Authentication required.');
  END IF;

  IF v_clean_code IS NULL OR length(v_clean_code) > 40 THEN
    RETURN jsonb_build_object('valid', false, 'error', 'Invalid or expired coupon code.');
  END IF;

  SELECT coalesce(setting_value, value)
  INTO v_coupons_raw
  FROM public.platform_settings
  WHERE setting_key = 'coupon_codes' OR key = 'coupon_codes'
  LIMIT 1;

  IF v_coupons_raw IS NULL OR jsonb_typeof(v_coupons_raw) <> 'array' THEN
    RETURN jsonb_build_object('valid', false, 'error', 'Invalid or expired coupon code.');
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(v_coupons_raw)
  LOOP
    IF upper(pg_catalog.btrim(coalesce(v_elem->>'code', ''))) = v_clean_code
       AND coalesce((v_elem->>'active')::BOOLEAN, true) = true THEN

      v_exp_raw := nullif(pg_catalog.btrim(coalesce(v_elem->>'expires_at', '')), '');
      IF v_exp_raw IS NOT NULL THEN
        BEGIN
          IF v_exp_raw ~ '^\d{4}-\d{2}-\d{2}$' THEN
            v_exp := (v_exp_raw || 'T23:59:59+05:30')::TIMESTAMPTZ;
          ELSE
            v_exp := v_exp_raw::TIMESTAMPTZ;
          END IF;
        EXCEPTION WHEN OTHERS THEN
          v_exp := NULL;
        END;

        IF v_exp IS NOT NULL AND v_exp <= pg_catalog.now() THEN
          CONTINUE;
        END IF;
      END IF;

      v_scope := lower(coalesce(nullif(pg_catalog.btrim(v_elem->>'scope'), ''), 'global'));
      IF v_scope = 'folder' AND nullif(v_elem->>'target_folder_id', '') IS NOT NULL
         AND (p_item_id IS NULL OR v_elem->>'target_folder_id' <> p_item_id) THEN
        RETURN jsonb_build_object('valid', false, 'error', 'This coupon is not valid for this item.');
      END IF;
      IF v_scope = 'exam' AND nullif(v_elem->>'target_exam_id', '') IS NOT NULL
         AND (p_item_id IS NULL OR v_elem->>'target_exam_id' <> p_item_id) THEN
        RETURN jsonb_build_object('valid', false, 'error', 'This coupon is not valid for this item.');
      END IF;

      v_type := lower(coalesce(v_elem->>'discount_type', 'fixed'));
      v_val := greatest(coalesce((v_elem->>'discount_value')::NUMERIC, 0), 0);

      RETURN jsonb_build_object(
        'valid', true,
        'code', v_elem->>'code',
        'discount_type', CASE WHEN v_type IN ('percent', 'percentage') THEN 'percent' ELSE 'fixed' END,
        'discount_value', v_val,
        'scope', v_scope
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object('valid', false, 'error', 'Invalid or expired coupon code.');
END;
$function$;

REVOKE ALL ON FUNCTION public.validate_coupon_code(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_coupon_code(TEXT, TEXT) TO authenticated, service_role;

-- 3. Authoritative server-side table for 24-hour coin-gated tool unlocks
CREATE TABLE IF NOT EXISTS public.tool_unlocks (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tool_id TEXT NOT NULL CHECK (char_length(tool_id) BETWEEN 1 AND 80),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  PRIMARY KEY (user_id, tool_id)
);

CREATE INDEX IF NOT EXISTS idx_tool_unlocks_user_expires
  ON public.tool_unlocks (user_id, expires_at DESC);

ALTER TABLE public.tool_unlocks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own tool unlocks" ON public.tool_unlocks;
CREATE POLICY "Users read own tool unlocks"
  ON public.tool_unlocks
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- No client INSERT/UPDATE/DELETE policies: writes are strictly performed by service_role via /api/spend-coins.
REVOKE INSERT, UPDATE, DELETE ON public.tool_unlocks FROM anon, authenticated;
GRANT SELECT ON public.tool_unlocks TO authenticated;
GRANT ALL ON public.tool_unlocks TO service_role;
