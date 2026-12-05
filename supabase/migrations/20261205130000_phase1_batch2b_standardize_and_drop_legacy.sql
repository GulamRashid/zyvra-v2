-- ============================================================================
-- Phase 1 - Batch 2B: Standardize RPCs, Backfill Canonical Columns, & Drop Dead/Legacy Columns
-- ============================================================================

-- Step 1: Backfill canonical columns from any legacy columns before dropping
UPDATE public.tests
SET
  duration_minutes = COALESCE(duration_minutes, duration_mins, duration, time_limit_minutes),
  pattern = COALESCE(pattern, pattern_type, question_pattern),
  mandatory_option_e_penalty = COALESCE(mandatory_option_e_penalty, unattempted_e_penalty, unattempted_penalty, blank_penalty, option_e_penalty)
WHERE duration_minutes IS NULL
   OR pattern IS NULL
   OR mandatory_option_e_penalty IS NULL;

UPDATE public.payment_orders
SET
  base_amount = COALESCE(base_amount, base_price, amount_before_discount),
  coins_redeemed = COALESCE(coins_redeemed, coins_used),
  item_title = COALESCE(item_title, item_name)
WHERE base_amount IS NULL
   OR coins_redeemed IS NULL
   OR item_title IS NULL;

-- Step 2: Update PL/pgSQL RPCs to remove legacy column references
-- === create_checkout_order ===
CREATE OR REPLACE FUNCTION public.create_checkout_order(p_item_type text, p_item_id text, p_coins_to_redeem integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'extensions', 'public'
AS $function$

DECLARE

  v_user_id UUID := auth.uid();

  v_clean_type TEXT := lower(btrim(p_item_type));

  v_base_price NUMERIC(10, 2) := 0;

  v_item_title TEXT := '';

  v_coins_per_rupee NUMERIC := 10;

  v_max_discount_pct NUMERIC := 20;

  v_wallet_balance INTEGER := 0;

  v_reserved_coins INTEGER := 0;

  v_max_coins INTEGER := 0;

  v_coins_used INTEGER := 0;

  v_discount NUMERIC(10, 2) := 0;

  v_payable NUMERIC(10, 2) := 0;

  v_amount_paise BIGINT := 0;

  v_order_id UUID;

  v_conf JSONB;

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



  -- SAFE EXPIRATION:

  -- Only expire truly abandoned unattempted orders older than 30 minutes that have NO gateway order ID.

  -- Orders with a gateway order ID or in 'pending' state must NEVER be blindly expired in PostgreSQL.

  UPDATE public.payment_orders

  SET status = 'expired',

      updated_at = pg_catalog.now()

  WHERE user_id = v_user_id

    AND status = 'created'

    AND razorpay_order_id IS NULL

    AND gateway_order_id IS NULL

    AND created_at < (pg_catalog.now() - INTERVAL '30 minutes');



  -- Sum reserved coins:

  -- Counts coins from unfulfilled orders within the active 30-minute window, OR any in-flight order

  -- that has a linked gateway order ID (regardless of age, until gateway confirms failure/cancellation).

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



  v_payable := greatest(0, v_base_price - v_discount);

  v_amount_paise := round(v_payable * 100)::BIGINT;



  INSERT INTO public.payment_orders (

    user_id, order_type, item_type, item_id, item_title, tier,

    base_amount, coins_redeemed,

    discount_amount, final_amount, amount, amount_paise, status, currency

  )

  VALUES (

    v_user_id, v_clean_type, v_clean_type, p_item_id, v_item_title, v_clean_type,

    v_base_price, v_coins_used,

    v_discount, v_payable, v_payable, v_amount_paise, 'created', 'INR'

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

      'base_price', v_base_price,

      'coins_used', v_coins_used,

      'discount', v_discount,

      'discount_amount', v_discount,

      'final_amount', v_payable,

      'amount', v_payable,

      'amount_paise', v_amount_paise,

      'currency', 'INR',

      'status', 'created'

    )

  );

END;

$function$
;

-- === fulfill_checkout_order_atomic ===
CREATE OR REPLACE FUNCTION public.fulfill_checkout_order_atomic(p_internal_order_id text, p_gateway_order_id text, p_payment_id text, p_amount_paise bigint DEFAULT NULL::bigint, p_currency text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_order public.payment_orders%ROWTYPE;
  v_item_type TEXT;
  v_stored_payment_id TEXT;
  v_was_cancelled_or_expired BOOLEAN := false;
  v_coins_to_deduct INTEGER := 0;
  v_current_balance INTEGER := 0;
  v_actual_deducted INTEGER := 0;
  v_shortfall INTEGER := 0;
  v_new_balance INTEGER := 0;
  v_referral RECORD;
  v_ref_bonus INTEGER := 50;
  v_referrer_balance INTEGER := 0;
BEGIN
  -- Strict validation of required payment identity arguments
  IF nullif(btrim(p_internal_order_id), '') IS NULL
     OR nullif(btrim(p_gateway_order_id), '') IS NULL
     OR nullif(btrim(p_payment_id), '') IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Order ID, gateway order ID, and payment ID are strictly required.');
  END IF;

  -- Acquire exclusive row lock on payment_order
  SELECT * INTO v_order
  FROM public.payment_orders
  WHERE id::TEXT = btrim(p_internal_order_id)
     OR gateway_order_id = btrim(p_gateway_order_id)
     OR razorpay_order_id = btrim(p_gateway_order_id)
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Payment order not found.');
  END IF;

  -- Normalize item type
  v_item_type := lower(btrim(coalesce(v_order.item_type, v_order.order_type, 'folder')));
  IF v_item_type = 'course' THEN
    v_item_type := 'folder';
  END IF;

  -- Check if already fulfilled
  IF lower(coalesce(v_order.status, '')) = 'paid' THEN
    v_stored_payment_id := nullif(btrim(coalesce(v_order.gateway_payment_id, v_order.razorpay_payment_id, '')), '');
    IF v_stored_payment_id IS NULL THEN
      UPDATE public.payment_orders
      SET gateway_payment_id = btrim(p_payment_id),
          razorpay_payment_id = btrim(p_payment_id),
          updated_at = now()
      WHERE id = v_order.id;
    END IF;

    INSERT INTO public.user_access (
      user_id, item_type, item_id, order_id, grant_source, status, is_active, starts_at, expires_at, created_at, updated_at
    )
    VALUES (
      v_order.user_id, v_item_type, v_order.item_id::TEXT, v_order.id, 'purchase', 'active', true,

    now(), CASE

      WHEN v_item_type = 'full_pass' THEN now() + make_interval(days => least(3650, greatest(1, coalesce((SELECT ((coalesce(setting_value, value)->>'validity_days')::integer) FROM public.platform_settings WHERE setting_key = 'full_pass_config' OR key = 'full_pass_config' LIMIT 1), 365))))

      WHEN v_item_type = 'tool' THEN now() + make_interval(days => least(3650, greatest(1, coalesce((SELECT ((coalesce(setting_value, value)->'tools'->v_order.item_id::text->>'validity_days')::integer) FROM public.platform_settings WHERE setting_key = 'toolbox_pricing' OR key = 'toolbox_pricing' LIMIT 1), 30))))

      WHEN v_item_type = 'toolbox_combo' THEN now() + make_interval(days => least(3650, greatest(1, coalesce((SELECT ((coalesce(setting_value, value)->'combo'->>'validity_days')::integer) FROM public.platform_settings WHERE setting_key = 'toolbox_pricing' OR key = 'toolbox_pricing' LIMIT 1), 30))))

      ELSE NULL END, now(), now()
    )
    ON CONFLICT (user_id, item_type, item_id)
    DO UPDATE SET status = 'active', is_active = true,

      expires_at = CASE WHEN v_item_type IN ('full_pass', 'tool', 'toolbox_combo') THEN EXCLUDED.expires_at ELSE public.user_access.expires_at END,

      updated_at = now();

    RETURN jsonb_build_object(
      'success', true,
      'already_fulfilled', true
    );
  END IF;

  -- Transition order to paid
  UPDATE public.payment_orders
  SET status = 'paid',
      gateway_payment_id = btrim(p_payment_id),
      razorpay_payment_id = btrim(p_payment_id),
      updated_at = now()
  WHERE id = v_order.id;

  -- Grant active access entitlement
  INSERT INTO public.user_access (
    user_id, item_type, item_id, order_id, grant_source, status, is_active, starts_at, expires_at, created_at, updated_at
  )
  VALUES (
    v_order.user_id, v_item_type, v_order.item_id::TEXT, v_order.id, 'purchase', 'active', true,

    now(), CASE

      WHEN v_item_type = 'full_pass' THEN now() + make_interval(days => least(3650, greatest(1, coalesce((SELECT ((coalesce(setting_value, value)->>'validity_days')::integer) FROM public.platform_settings WHERE setting_key = 'full_pass_config' OR key = 'full_pass_config' LIMIT 1), 365))))

      WHEN v_item_type = 'tool' THEN now() + make_interval(days => least(3650, greatest(1, coalesce((SELECT ((coalesce(setting_value, value)->'tools'->v_order.item_id::text->>'validity_days')::integer) FROM public.platform_settings WHERE setting_key = 'toolbox_pricing' OR key = 'toolbox_pricing' LIMIT 1), 30))))

      WHEN v_item_type = 'toolbox_combo' THEN now() + make_interval(days => least(3650, greatest(1, coalesce((SELECT ((coalesce(setting_value, value)->'combo'->>'validity_days')::integer) FROM public.platform_settings WHERE setting_key = 'toolbox_pricing' OR key = 'toolbox_pricing' LIMIT 1), 30))))

      ELSE NULL END, now(), now()
  )
  ON CONFLICT (user_id, item_type, item_id)
  DO UPDATE SET status = 'active', is_active = true,

      expires_at = CASE WHEN v_item_type IN ('full_pass', 'tool', 'toolbox_combo') THEN EXCLUDED.expires_at ELSE public.user_access.expires_at END,

      updated_at = now();

  -- Mathematical Coin Deduction for buyer (if coins were redeemed)
  v_coins_to_deduct := greatest(coalesce(v_order.coins_redeemed, 0), 0);
  IF v_coins_to_deduct > 0 THEN
    INSERT INTO public.coin_wallets (user_id, balance, updated_at)
    VALUES (v_order.user_id, 0, now())
    ON CONFLICT (user_id) DO NOTHING;

    SELECT coalesce(balance, 0)::INTEGER
    INTO v_current_balance
    FROM public.coin_wallets
    WHERE user_id = v_order.user_id
    FOR UPDATE;

    v_actual_deducted := least(v_current_balance, v_coins_to_deduct);
    v_shortfall := v_coins_to_deduct - v_actual_deducted;

    IF v_actual_deducted > 0 THEN
      UPDATE public.coin_wallets
      SET balance = balance - v_actual_deducted,
          total_redeemed = coalesce(total_redeemed, 0) + v_actual_deducted,
          total_spent = coalesce(total_spent, 0) + v_actual_deducted,
          updated_at = now()
      WHERE user_id = v_order.user_id
      RETURNING balance INTO v_new_balance;

      INSERT INTO public.coin_ledger (
        user_id, amount, tx_type, source, reason, reference_id, balance_after, created_at
      )
      VALUES (
        v_order.user_id, v_actual_deducted, 'debit', 'checkout_redemption',
        format('Redeemed %s coins for %s purchase', v_actual_deducted, v_item_type),
        v_order.id::TEXT,
        v_new_balance,
        now()
      );

      INSERT INTO public.coin_transactions (
        user_id, amount, transaction_type, description, created_at
      )
      VALUES (
        v_order.user_id, -v_actual_deducted, 'debit',
        format('Redeemed %s coins for %s purchase', v_actual_deducted, v_item_type),
        now()
      );
    END IF;
  END IF;

  -- REFERRAL REWARD CREDIT:
  -- If this is a paid purchase (amount > 0), check if the buyer was referred by someone.
  -- Atomically and idempotently credit 50 Zyvra Coins to the referrer's wallet.
  IF coalesce(v_order.amount, v_order.final_amount, 0) > 0 THEN
    SELECT * INTO v_referral
    FROM public.referrals
    WHERE referred_id = v_order.user_id
    LIMIT 1
    FOR UPDATE;

    IF FOUND AND v_referral.referrer_id IS NOT NULL THEN
      -- Idempotency Check: verify reward has not already been credited for this order
      IF NOT EXISTS (
        SELECT 1 FROM public.coin_transactions
        WHERE user_id = v_referral.referrer_id
          AND transaction_type = 'credit'
          AND description LIKE '%' || v_order.id::text || '%'
      ) AND NOT EXISTS (
        SELECT 1 FROM public.coin_ledger
        WHERE user_id = v_referral.referrer_id
          AND reference_id = v_order.id::text
          AND source = 'referral_purchase_reward'
      ) THEN
        -- Ensure referrer wallet exists
        INSERT INTO public.coin_wallets (user_id, balance, total_earned, updated_at)
        VALUES (v_referral.referrer_id, v_ref_bonus, v_ref_bonus, now())
        ON CONFLICT (user_id) DO UPDATE
        SET balance = coin_wallets.balance + v_ref_bonus,
            total_earned = coalesce(coin_wallets.total_earned, 0) + v_ref_bonus,
            updated_at = now()
        RETURNING balance INTO v_referrer_balance;

        -- Record ledger credit
        INSERT INTO public.coin_ledger (
          user_id, amount, tx_type, source, reason, reference_id, balance_after, created_at
        )
        VALUES (
          v_referral.referrer_id,
          v_ref_bonus,
          'credit',
          'referral_purchase_reward',
          format('Referral bonus: invited friend purchased course (Order: %s)', v_order.id::text),
          v_order.id::text,
          v_referrer_balance,
          now()
        );

        -- Record coin transaction
        INSERT INTO public.coin_transactions (
          user_id, amount, transaction_type, description, created_at
        )
        VALUES (
          v_referral.referrer_id,
          v_ref_bonus,
          'credit',
          format('Referral bonus: invited friend purchased course (Order: %s)', v_order.id::text),
          now()
        );
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'fulfilled', true,
    'order_id', v_order.id,
    'coins_deducted', v_actual_deducted,
    'coins_shortfall', v_shortfall
  );
END;
$function$
;

-- === start_mistake_test_attempt ===
CREATE OR REPLACE FUNCTION public.start_mistake_test_attempt(p_test_id uuid, p_source_attempt_id uuid, p_question_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'extensions', 'public'
AS $function$

DECLARE

  v_user_id uuid := auth.uid();

  v_test public.tests%ROWTYPE;

  v_source_attempt public.test_attempts%ROWTYPE;

  v_attempt public.test_attempts%ROWTYPE;

  v_question_ids uuid[];

BEGIN

  IF v_user_id IS NULL THEN

    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';

  END IF;



  IF p_question_ids IS NULL

     OR cardinality(p_question_ids) = 0

     OR array_position(p_question_ids, NULL) IS NOT NULL

     OR cardinality(p_question_ids) <> (

       SELECT count(DISTINCT requested.question_id)

       FROM unnest(p_question_ids) AS requested(question_id)

     ) THEN

    RAISE EXCEPTION 'A unique list of missed questions is required.' USING ERRCODE = '22023';

  END IF;



  SELECT array_agg(requested.question_id ORDER BY requested.question_id)

  INTO v_question_ids

  FROM unnest(p_question_ids) AS requested(question_id);



  PERFORM pg_catalog.pg_advisory_xact_lock(

    pg_catalog.hashtext(v_user_id::text),

    pg_catalog.hashtext(p_test_id::text)

  );



  SELECT * INTO v_test

  FROM public.tests

  WHERE id = p_test_id;



  IF NOT FOUND THEN

    RAISE EXCEPTION 'Test not found.' USING ERRCODE = 'P0002';

  END IF;



  IF lower(coalesce(v_test.status, '')) NOT IN ('published', 'live', 'available')

     AND NOT public.is_admin_user() THEN

    RAISE EXCEPTION 'Test is not currently available.' USING ERRCODE = 'P0001';

  END IF;



  IF NOT public.is_admin_user()

     AND coalesce(v_test.is_free, false) IS NOT TRUE

     AND lower(coalesce(v_test.access_mode, 'free')) NOT IN ('free', 'public')

     AND NOT coalesce(

       public.check_user_access(v_user_id, 'test', p_test_id::text)

       OR (

         v_test.chapter_id IS NOT NULL

         AND public.check_user_access(v_user_id, 'chapter', v_test.chapter_id::text)

       ),

       false

     ) THEN

    RAISE EXCEPTION 'Access denied. You have not unlocked or purchased this test.' USING ERRCODE = '42501';

  END IF;



  SELECT * INTO v_source_attempt

  FROM public.test_attempts

  WHERE id = p_source_attempt_id

    AND test_id = p_test_id

    AND user_id = v_user_id;



  IF NOT FOUND OR lower(coalesce(v_source_attempt.status, '')) NOT IN ('completed', 'submitted', 'graded', 'finished') THEN

    RAISE EXCEPTION 'The previous completed attempt could not be verified.' USING ERRCODE = '22023';

  END IF;



  IF EXISTS (

    SELECT 1

    FROM unnest(v_question_ids) AS requested(question_id)

    WHERE NOT EXISTS (

      SELECT 1

      FROM public.test_responses AS response

      JOIN public.test_questions AS test_question

        ON test_question.test_id = p_test_id

       AND test_question.question_id = response.question_id

      WHERE response.attempt_id = v_source_attempt.id

        AND response.question_id = requested.question_id

        AND NOT coalesce(response.is_correct, false)

        AND nullif(btrim(response.selected_option), '') IS NOT NULL

    )

  ) THEN

    RAISE EXCEPTION 'A requested question was not answered incorrectly in the previous attempt.' USING ERRCODE = '22023';

  END IF;



  SELECT * INTO v_attempt

  FROM public.test_attempts

  WHERE test_id = p_test_id

    AND user_id = v_user_id

    AND lower(coalesce(status, '')) IN ('in_progress', 'started', 'paused', 'pending')

  ORDER BY created_at DESC

  LIMIT 1

  FOR UPDATE;



  IF FOUND THEN

    IF v_attempt.state_json->>'mistake_timer_source_attempt_id' = p_source_attempt_id::text

       AND v_attempt.state_json->'mistake_timer_question_ids' = to_jsonb(v_question_ids) THEN

      RETURN to_jsonb(v_attempt);

    END IF;

    RAISE EXCEPTION 'Finish or exit your current test attempt before starting a mistake reattempt.' USING ERRCODE = 'P0001';

  END IF;



  INSERT INTO public.test_attempts (

    test_id,

    user_id,

    status,

    started_at,

    total_marks,

    max_score,

    remaining_seconds,

    state_json,

    created_at,

    updated_at

  )

  VALUES (

    p_test_id,

    v_user_id,

    'in_progress',

    now(),

    coalesce(v_test.total_marks, 0),

    coalesce(v_test.total_marks, 0),

    coalesce(v_test.duration_minutes * 60, 0),

    jsonb_build_object(

      'answers', '{}'::jsonb,

      'mistake_timer_source_attempt_id', p_source_attempt_id,

      'mistake_timer_question_ids', to_jsonb(v_question_ids),

      'mistake_timer_configured', false

    ),

    now(),

    now()

  )

  RETURNING * INTO v_attempt;



  RETURN to_jsonb(v_attempt);

END;

$function$
;

-- === start_test_attempt ===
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
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
  END IF;

  -- Verify test exists
  SELECT * INTO v_test
  FROM public.tests
  WHERE id = p_test_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Verify test is published or caller is admin
  IF lower(coalesce(v_test.status, '')) NOT IN ('published', 'live', 'available')
     AND NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Test is not currently available.' USING ERRCODE = 'P0001';
  END IF;

  -- Verify user access
  IF public.is_admin_user() THEN
    v_has_access := true;
  ELSIF coalesce(v_test.is_free, false) = true OR lower(coalesce(v_test.access_mode, 'free')) IN ('free', 'public') THEN
    v_has_access := true;
  ELSE
    -- Check direct and hierarchical access
    v_has_access := public.check_user_access(v_user_id, 'test', p_test_id::text);
    IF NOT v_has_access AND v_test.chapter_id IS NOT NULL THEN
      v_has_access := public.check_user_access(v_user_id, 'chapter', v_test.chapter_id::text);
    END IF;
  END IF;

  IF NOT v_has_access THEN
    RAISE EXCEPTION 'Access denied. You have not unlocked or purchased this test.' USING ERRCODE = '42501';
  END IF;

  -- Resume existing in-progress / paused attempt if available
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

  -- Enforce attempt limit
  IF v_test.attempt_limit IS NOT NULL AND v_test.attempt_limit > 0 THEN
    SELECT count(*)::integer INTO v_existing_attempts
    FROM public.test_attempts
    WHERE test_id = p_test_id AND user_id = v_user_id;

    IF v_existing_attempts >= v_test.attempt_limit AND NOT public.is_admin_user() THEN
      RAISE EXCEPTION 'Maximum attempt limit of % reached for this test.', v_test.attempt_limit USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Create new attempt with initialized answer store
  INSERT INTO public.test_attempts (
    test_id,
    user_id,
    status,
    started_at,
    total_marks,
    max_score,
    remaining_seconds,
    state_json,
    created_at,
    updated_at
  )
  VALUES (
    p_test_id,
    v_user_id,
    'in_progress',
    now(),
    coalesce(v_test.total_marks, 0),
    coalesce(v_test.total_marks, 0),
    coalesce(v_test.duration_minutes * 60, 0),
    '{"answers":{}}'::jsonb,
    now(),
    now()
  )
  RETURNING * INTO v_attempt;

  RETURN to_jsonb(v_attempt);
END;
$function$
;

-- === submit_test_attempt_scoring_base ===
CREATE OR REPLACE FUNCTION public.submit_test_attempt_scoring_base(p_attempt_id uuid, p_responses jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'extensions', 'public'
AS $function$

DECLARE

  v_user_id uuid := auth.uid();

  v_attempt public.test_attempts%ROWTYPE;

  v_test public.tests%ROWTYPE;

  v_question_ids uuid[];

  v_row record;

  v_pattern text;

  v_selected text;

  v_is_correct boolean;

  v_question_marks numeric;

  v_negative_marks numeric;

  v_blank_penalty numeric;

  v_marks_obtained numeric;

  v_score numeric := 0;

  v_max_score numeric := 0;

  v_positive_score numeric := 0;

  v_negative_deductions numeric := 0;

  v_blank_deductions numeric := 0;

  v_total_count integer := 0;

  v_attempted_count integer := 0;

  v_correct_count integer := 0;

  v_incorrect_count integer := 0;

  v_blank_count integer := 0;

  v_blank_penalty_count integer := 0;

  v_time_spent integer := 0;

  v_percentage numeric := 0;

BEGIN

  IF v_user_id IS NULL THEN

    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';

  END IF;



  SELECT a.* INTO v_attempt

  FROM public.test_attempts AS a

  WHERE a.id = p_attempt_id

    AND (a.user_id = v_user_id OR public.is_admin_user())

  FOR UPDATE;



  IF NOT FOUND THEN

    RAISE EXCEPTION 'Test attempt not found.' USING ERRCODE = 'P0002';

  END IF;



  IF NOT (coalesce(v_attempt.state_json, '{}'::jsonb) ? 'mistake_timer_question_ids') THEN

    RETURN public.submit_test_attempt_scoring_base_full_test(p_attempt_id, p_responses);

  END IF;



  IF coalesce((v_attempt.state_json->>'mistake_timer_configured')::boolean, false) IS NOT TRUE THEN

    RAISE EXCEPTION 'The mistake reattempt timer has not been configured.' USING ERRCODE = '22023';

  END IF;



  IF jsonb_typeof(p_responses) IS DISTINCT FROM 'array' THEN

    RAISE EXCEPTION 'Responses must be a JSON array.' USING ERRCODE = '22023';

  END IF;



  IF lower(coalesce(v_attempt.status, '')) = 'completed' THEN

    RETURN jsonb_build_object('attempt_id', v_attempt.id, 'status', v_attempt.status);

  END IF;



  IF lower(coalesce(v_attempt.status, '')) NOT IN ('started', 'in_progress', 'in progress', 'pending') THEN

    RAISE EXCEPTION 'This test attempt cannot be submitted.' USING ERRCODE = 'P0001';

  END IF;



  SELECT array_agg(item.question_id::uuid ORDER BY item.ordinality)

  INTO v_question_ids

  FROM jsonb_array_elements_text(v_attempt.state_json->'mistake_timer_question_ids')

    WITH ORDINALITY AS item(question_id, ordinality);



  IF coalesce(cardinality(v_question_ids), 0) = 0 THEN

    RAISE EXCEPTION 'This mistake reattempt has no valid questions.' USING ERRCODE = '22023';

  END IF;



  SELECT t.* INTO v_test

  FROM public.tests AS t

  WHERE t.id = v_attempt.test_id;



  IF NOT FOUND THEN

    RAISE EXCEPTION 'Test configuration not found.' USING ERRCODE = 'P0002';

  END IF;



  IF EXISTS (

    SELECT 1

    FROM jsonb_to_recordset(p_responses) AS submitted(question_id uuid)

    WHERE submitted.question_id IS NULL

       OR NOT submitted.question_id = ANY(v_question_ids)

  ) THEN

    RAISE EXCEPTION 'A response references a question outside this mistake reattempt.' USING ERRCODE = '22023';

  END IF;



  IF EXISTS (

    SELECT submitted.question_id

    FROM jsonb_to_recordset(p_responses) AS submitted(question_id uuid)

    GROUP BY submitted.question_id

    HAVING count(*) > 1

  ) THEN

    RAISE EXCEPTION 'Duplicate question responses are not allowed.' USING ERRCODE = '22023';

  END IF;



  v_pattern := lower(coalesce(v_test.pattern, ''));

  v_blank_penalty := greatest(coalesce(v_test.mandatory_option_e_penalty, 0), 0);

  v_negative_marks := greatest(coalesce(v_test.negative_marks, 0), 0);



  DELETE FROM public.test_responses AS response

  WHERE response.attempt_id = p_attempt_id;



  FOR v_row IN

    SELECT

      q.id AS question_id,

      coalesce(test_question.marks, v_test.positive_marks, 1)::numeric AS question_marks,

      CASE

        WHEN jsonb_typeof(to_jsonb(q)->'correct_answers') = 'array'

             AND jsonb_array_length(to_jsonb(q)->'correct_answers') > 0

          THEN to_jsonb(q)->'correct_answers'

        WHEN q.correct_answer IS NOT NULL

          THEN jsonb_build_array(q.correct_answer)

        ELSE '[]'::jsonb

      END AS answer_keys,

      submitted.selected_option,

      coalesce(submitted.marked_for_review, false) AS marked_for_review,

      CASE

        WHEN jsonb_typeof(q.options) = 'array' THEN jsonb_array_length(q.options)

        WHEN jsonb_typeof(q.options) = 'object' THEN (

          SELECT count(*)::integer

          FROM jsonb_object_keys(q.options) AS option_key(key)

          WHERE upper(option_key.key) IN ('A', 'B', 'C', 'D', 'E')

        )

        ELSE coalesce(v_test.options_count, 0)

      END AS option_count

    FROM public.test_questions AS test_question

    JOIN public.questions AS q

      ON q.id = test_question.question_id OR q.id = test_question.id

    LEFT JOIN LATERAL (

      SELECT

        upper(nullif(btrim(response.selected_option), '')) AS selected_option,

        response.marked_for_review

      FROM jsonb_to_recordset(p_responses) AS response(

        question_id uuid,

        selected_option text,

        marked_for_review boolean

      )

      WHERE response.question_id = q.id

      LIMIT 1

    ) AS submitted ON true

    WHERE test_question.test_id = v_attempt.test_id

      AND q.id = ANY(v_question_ids)

      AND lower(coalesce(q.status, 'published')) = 'published'

    ORDER BY test_question.display_order, test_question.id

  LOOP

    v_total_count := v_total_count + 1;

    v_max_score := v_max_score + v_row.question_marks;

    v_selected := v_row.selected_option;

    v_question_marks := v_row.question_marks;



    IF v_selected IS NOT NULL THEN

      IF (

        v_pattern IN ('five_options_mandatory_e', 'five_options', '5_options', 'mandatory_e')

        OR v_row.option_count = 5

      ) AND v_selected = 'E' THEN

        v_blank_count := v_blank_count + 1;

        v_marks_obtained := 0;

        v_is_correct := false;

      ELSE

        v_attempted_count := v_attempted_count + 1;

        IF jsonb_path_exists(v_row.answer_keys, '$[*] ? (@ == $selected)', jsonb_build_object('selected', v_selected)) THEN

          v_correct_count := v_correct_count + 1;

          v_is_correct := true;

          v_marks_obtained := v_question_marks;

          v_positive_score := v_positive_score + v_question_marks;

          v_score := v_score + v_question_marks;

        ELSE

          v_incorrect_count := v_incorrect_count + 1;

          v_is_correct := false;

          v_marks_obtained := -v_negative_marks;

          v_negative_deductions := v_negative_deductions + v_negative_marks;

          v_score := v_score - v_negative_marks;

        END IF;

      END IF;

    ELSE

      IF (

        v_pattern IN ('five_options_mandatory_e', 'five_options', '5_options', 'mandatory_e')

        OR v_row.option_count = 5

      ) AND v_blank_penalty > 0 THEN

        v_blank_penalty_count := v_blank_penalty_count + 1;

        v_marks_obtained := -v_blank_penalty;

        v_blank_deductions := v_blank_deductions + v_blank_penalty;

        v_score := v_score - v_blank_penalty;

      ELSE

        v_marks_obtained := 0;

      END IF;



      v_blank_count := v_blank_count + 1;

      v_is_correct := false;

    END IF;



    INSERT INTO public.test_responses (

      attempt_id,

      question_id,

      selected_option,

      selected_answers,

      marked_for_review,

      is_marked_for_review,

      is_correct,

      marks_obtained

    ) VALUES (

      p_attempt_id,

      v_row.question_id,

      v_selected,

      CASE WHEN v_selected IS NOT NULL THEN ARRAY[v_selected] ELSE ARRAY[]::text[] END,

      v_row.marked_for_review,

      v_row.marked_for_review,

      v_is_correct,

      v_marks_obtained

    );

  END LOOP;



  IF v_total_count = 0 THEN

    RAISE EXCEPTION 'This mistake reattempt has no published questions to submit.' USING ERRCODE = 'P0001';

  END IF;



  IF v_max_score > 0 THEN

    v_percentage := round(v_score * 100 / v_max_score, 2);

  END IF;



  IF v_attempt.started_at IS NOT NULL THEN

    v_time_spent := greatest(floor(extract(epoch FROM (now() - v_attempt.started_at)))::integer, 0);

  END IF;



  UPDATE public.test_attempts AS attempt

  SET status = 'completed',

      submitted_at = now(),

      completed_at = now(),

      time_spent_seconds = v_time_spent,

      total_questions = v_total_count,

      attempted_count = v_attempted_count,

      correct_count = v_correct_count,

      incorrect_count = v_incorrect_count,

      skipped_with_e_count = v_blank_count,

      blank_penalty_count = v_blank_penalty_count,

      score = v_score,

      max_score = v_max_score,

      total_score = v_score,

      total_marks = v_max_score,

      percentage = v_percentage,

      coins_awarded = coalesce(attempt.coins_awarded, 0),

      updated_at = now()

  WHERE attempt.id = p_attempt_id;



  RETURN jsonb_build_object(

    'attempt_id', p_attempt_id,

    'status', 'completed',

    'score', v_score,

    'max_score', v_max_score,

    'total_score', v_score,

    'total_marks', v_max_score,

    'percentage', v_percentage,

    'positive_score', v_positive_score,

    'negative_deductions', v_negative_deductions,

    'blank_penalty_deductions', v_blank_deductions,

    'coins_awarded', coalesce(v_attempt.coins_awarded, 0)

  );

END;

$function$
;

-- === submit_test_attempt_scoring_base_full_test ===
CREATE OR REPLACE FUNCTION public.submit_test_attempt_scoring_base_full_test(p_attempt_id uuid, p_responses jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'extensions', 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_attempt public.test_attempts%ROWTYPE;
  v_test public.tests%ROWTYPE;
  v_row record;
  v_pattern text;
  v_selected text;
  v_is_correct boolean;
  v_question_marks numeric;
  v_negative_marks numeric;
  v_blank_penalty numeric;
  v_marks_obtained numeric;
  v_score numeric := 0;
  v_max_score numeric := 0;
  v_positive_score numeric := 0;
  v_negative_deductions numeric := 0;
  v_blank_deductions numeric := 0;
  v_total_count integer := 0;
  v_attempted_count integer := 0;
  v_correct_count integer := 0;
  v_incorrect_count integer := 0;
  v_blank_count integer := 0;
  v_blank_penalty_count integer := 0;
  v_time_spent integer := 0;
  v_percentage numeric := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
  END IF;

  IF jsonb_typeof(p_responses) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Responses must be a JSON array.' USING ERRCODE = '22023';
  END IF;

  SELECT a.* INTO v_attempt
  FROM public.test_attempts AS a
  WHERE a.id = p_attempt_id AND a.user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test attempt not found.' USING ERRCODE = 'P0002';
  END IF;

  IF lower(coalesce(v_attempt.status, '')) = 'completed' THEN
    RETURN jsonb_build_object(
      'attempt_id', v_attempt.id,
      'status', v_attempt.status
    );
  END IF;

  IF lower(coalesce(v_attempt.status, '')) NOT IN
     ('started', 'in_progress', 'in progress', 'pending') THEN
    RAISE EXCEPTION 'This test attempt cannot be submitted.' USING ERRCODE = 'P0001';
  END IF;

  SELECT t.* INTO v_test
  FROM public.tests AS t
  WHERE t.id = v_attempt.test_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test configuration not found.' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_responses) AS submitted(question_id uuid)
    WHERE submitted.question_id IS NULL
       OR NOT EXISTS (
         SELECT 1
         FROM public.test_questions AS tq
         WHERE tq.test_id = v_attempt.test_id
           AND (tq.question_id = submitted.question_id OR tq.id = submitted.question_id)
       )
  ) THEN
    RAISE EXCEPTION 'A response references a question outside this test.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT submitted.question_id
    FROM jsonb_to_recordset(p_responses) AS submitted(question_id uuid)
    GROUP BY submitted.question_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate question responses are not allowed.' USING ERRCODE = '22023';
  END IF;

  v_pattern := lower(coalesce(v_test.pattern, ''));
  v_blank_penalty := greatest(coalesce(v_test.mandatory_option_e_penalty, 0), 0);
  v_negative_marks := greatest(coalesce(v_test.negative_marks, 0), 0);

  DELETE FROM public.test_responses AS r
  WHERE r.attempt_id = p_attempt_id;

  FOR v_row IN
    SELECT
      tq.question_id,
      coalesce(tq.marks, v_test.positive_marks, 1)::numeric AS question_marks,
      CASE
        WHEN jsonb_typeof(to_jsonb(q)->'correct_answers') = 'array'
             AND jsonb_array_length(to_jsonb(q)->'correct_answers') > 0
          THEN to_jsonb(q)->'correct_answers'
        WHEN q.correct_answer IS NOT NULL
          THEN jsonb_build_array(q.correct_answer)
        ELSE '[]'::jsonb
      END AS answer_keys,
      submitted.selected_option,
      coalesce(submitted.marked_for_review, false) AS marked_for_review,
      CASE
        WHEN jsonb_typeof(q.options) = 'array'
          THEN jsonb_array_length(q.options)
        WHEN jsonb_typeof(q.options) = 'object'
          THEN (
            SELECT count(*)::integer
            FROM jsonb_object_keys(q.options) AS option_key(key)
            WHERE upper(option_key.key) IN ('A', 'B', 'C', 'D', 'E')
          )
        ELSE coalesce(v_test.options_count, 0)
      END AS option_count
    FROM public.test_questions AS tq
    JOIN public.questions AS q ON (q.id = tq.question_id OR q.id = tq.id)
    LEFT JOIN LATERAL (
      SELECT
        upper(nullif(btrim(response.selected_option), '')) AS selected_option,
        response.marked_for_review
      FROM jsonb_to_recordset(p_responses) AS response(
        question_id uuid,
        selected_option text,
        marked_for_review boolean
      )
      WHERE response.question_id = tq.question_id OR response.question_id = tq.id
      LIMIT 1
    ) AS submitted ON true
    WHERE tq.test_id = v_attempt.test_id
      AND lower(coalesce(q.status, 'published')) = 'published'
    ORDER BY tq.display_order, tq.id
  LOOP
    v_total_count := v_total_count + 1;
    v_max_score := v_max_score + v_row.question_marks;
    v_selected := v_row.selected_option;
    v_question_marks := v_row.question_marks;

    IF v_selected IS NOT NULL THEN
      IF (
        v_pattern IN ('five_options_mandatory_e', 'five_options', '5_options', 'mandatory_e')
        OR v_row.option_count = 5
      ) AND v_selected = 'E' THEN
        v_blank_count := v_blank_count + 1;
        v_marks_obtained := 0;
        v_is_correct := false;
      ELSE
        v_attempted_count := v_attempted_count + 1;

        IF jsonb_path_exists(
          v_row.answer_keys,
          '$[*] ? (@ == $selected)',
          jsonb_build_object('selected', v_selected)
        ) THEN
          v_correct_count := v_correct_count + 1;
          v_is_correct := true;
          v_marks_obtained := v_question_marks;
          v_positive_score := v_positive_score + v_question_marks;
          v_score := v_score + v_question_marks;
        ELSE
          v_incorrect_count := v_incorrect_count + 1;
          v_is_correct := false;
          v_marks_obtained := -v_negative_marks;
          v_negative_deductions := v_negative_deductions + v_negative_marks;
          v_score := v_score - v_negative_marks;
        END IF;
      END IF;
    ELSE
      IF (
        v_pattern IN ('five_options_mandatory_e', 'five_options', '5_options', 'mandatory_e')
        OR v_row.option_count = 5
      ) AND v_blank_penalty > 0 THEN
        v_blank_penalty_count := v_blank_penalty_count + 1;
        v_marks_obtained := -v_blank_penalty;
        v_blank_deductions := v_blank_deductions + v_blank_penalty;
        v_score := v_score - v_blank_penalty;
      ELSE
        v_marks_obtained := 0;
      END IF;

      v_blank_count := v_blank_count + 1;
      v_is_correct := false;
    END IF;

    INSERT INTO public.test_responses (
      attempt_id,
      question_id,
      selected_option,
      selected_answers,
      marked_for_review,
      is_marked_for_review,
      is_correct,
      marks_obtained
    ) VALUES (
      p_attempt_id,
      v_row.question_id,
      v_selected,
      CASE
        WHEN v_selected IS NOT NULL THEN ARRAY[v_selected]
        ELSE ARRAY[]::text[]
      END,
      v_row.marked_for_review,
      v_row.marked_for_review,
      v_is_correct,
      v_marks_obtained
    );
  END LOOP;

  IF v_total_count = 0 THEN
    RAISE EXCEPTION 'This test has no published questions to submit.' USING ERRCODE = 'P0001';
  END IF;

  IF v_max_score > 0 THEN
    v_percentage := round(v_score * 100 / v_max_score, 2);
  END IF;

  IF v_attempt.started_at IS NOT NULL THEN
    v_time_spent := greatest(
      floor(extract(epoch FROM (now() - v_attempt.started_at)))::integer,
      0
    );
  END IF;

  UPDATE public.test_attempts AS a
  SET status = 'completed',
      submitted_at = now(),
      completed_at = now(),
      time_spent_seconds = v_time_spent,
      total_questions = v_total_count,
      attempted_count = v_attempted_count,
      correct_count = v_correct_count,
      incorrect_count = v_incorrect_count,
      skipped_with_e_count = v_blank_count,
      blank_penalty_count = v_blank_penalty_count,
      score = v_score,
      max_score = v_max_score,
      total_score = v_score,
      total_marks = v_max_score,
      percentage = v_percentage,
      coins_awarded = coalesce(a.coins_awarded, 0),
      updated_at = now()
  WHERE a.id = p_attempt_id;

  RETURN jsonb_build_object(
    'attempt_id', p_attempt_id,
    'status', 'completed',
    'score', v_score,
    'max_score', v_max_score,
    'total_score', v_score,
    'total_marks', v_max_score,
    'percentage', v_percentage,
    'positive_score', v_positive_score,
    'negative_deductions', v_negative_deductions,
    'blank_penalty_deductions', v_blank_deductions,
    'coins_awarded', coalesce(v_attempt.coins_awarded, 0)
  );
END;
$function$
;


-- Step 3: Drop verified dead & newly decoupled legacy columns
ALTER TABLE public.tests
  DROP COLUMN IF EXISTS duration_mins,
  DROP COLUMN IF EXISTS duration,
  DROP COLUMN IF EXISTS time_limit_minutes,
  DROP COLUMN IF EXISTS unattempted_e_penalty,
  DROP COLUMN IF EXISTS unattempted_penalty,
  DROP COLUMN IF EXISTS blank_penalty,
  DROP COLUMN IF EXISTS option_e_penalty,
  DROP COLUMN IF EXISTS pattern_type,
  DROP COLUMN IF EXISTS question_pattern;

ALTER TABLE public.payment_orders
  DROP COLUMN IF EXISTS base_price,
  DROP COLUMN IF EXISTS amount_before_discount,
  DROP COLUMN IF EXISTS coin_discount,
  DROP COLUMN IF EXISTS coin_discount_amount,
  DROP COLUMN IF EXISTS coins_used,
  DROP COLUMN IF EXISTS amount_paid,
  DROP COLUMN IF EXISTS payment_signature,
  DROP COLUMN IF EXISTS item_name;

ALTER TABLE public.folders
  DROP COLUMN IF EXISTS icon_name;
