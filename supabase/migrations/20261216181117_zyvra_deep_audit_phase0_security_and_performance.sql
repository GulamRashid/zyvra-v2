-- Phase 0 Deep Audit Security, Anti-Cheat & Performance Hardening

-- 1. Revoke unsafe public/client RPC execution privileges
REVOKE ALL ON FUNCTION public.evict_oldest_device_session(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evict_oldest_device_session(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.get_practice_question_solution(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_practice_question_solution(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_single_question_feedback(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_single_question_feedback(uuid, uuid, text, uuid) TO service_role;

-- 2. Harden prevent_profile_privilege_escalation() trigger
CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_escalation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_is_privileged boolean := (
    current_user IN ('postgres', 'service_role')
    OR coalesce(public.is_admin_user(), false)
  );
  v_auth_confirmed boolean := false;
BEGIN
  IF NOT v_is_privileged THEN
    NEW.role := OLD.role;
    NEW.account_status := OLD.account_status;
    NEW.email := OLD.email;
    NEW.created_at := OLD.created_at;

    -- Referral code can only be initialized from NULL once (never reassigned or hijacked)
    IF OLD.referral_code IS NOT NULL AND pg_catalog.btrim(OLD.referral_code) <> '' THEN
      NEW.referral_code := OLD.referral_code;
    END IF;

    -- Protect email_verified: allow setting true ONLY if auth.users confirms email/phone
    IF NEW.email_verified IS DISTINCT FROM OLD.email_verified THEN
      IF NEW.email_verified IS TRUE THEN
        SELECT EXISTS (
          SELECT 1
          FROM auth.users u
          WHERE u.id = NEW.id
            AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL)
        ) INTO v_auth_confirmed;

        IF NOT v_auth_confirmed THEN
          NEW.email_verified := OLD.email_verified;
        END IF;
      ELSE
        NEW.email_verified := OLD.email_verified;
      END IF;
    END IF;

    -- Protect mobile_verified: students cannot self-verify mobile numbers; editing mobile resets verification
    IF NEW.mobile IS DISTINCT FROM OLD.mobile THEN
      NEW.mobile_verified := false;
    ELSIF NEW.mobile_verified IS DISTINCT FROM OLD.mobile_verified THEN
      NEW.mobile_verified := OLD.mobile_verified;
    END IF;
  END IF;

  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$function$;

-- 3. Tighten get_live_test_questions to reject draft/unpublished tests for non-admins
CREATE OR REPLACE FUNCTION public.get_live_test_questions(p_test_id uuid, p_attempt_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_attempt public.test_attempts%ROWTYPE;
  v_test public.tests%ROWTYPE;
  v_is_admin boolean := false;
  v_has_access boolean := false;
  v_questions jsonb;
  v_include_solutions boolean := false;
  v_should_shuffle boolean := false;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
  END IF;

  v_is_admin := public.is_admin_user();

  SELECT * INTO v_test FROM public.tests WHERE id = p_test_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test not found.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_is_admin
     AND lower(coalesce(v_test.status, '')) NOT IN ('published', 'live', 'available') THEN
    RAISE EXCEPTION 'Test is not currently available.' USING ERRCODE = 'P0001';
  END IF;

  IF v_is_admin THEN
    v_has_access := true;
    v_include_solutions := true;
  ELSIF coalesce(v_test.is_free, false) = true
     OR lower(coalesce(v_test.access_mode, 'free')) IN ('free', 'public') THEN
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
    RAISE EXCEPTION 'Access denied. Test is not accessible.' USING ERRCODE = '42501';
  END IF;

  IF NOT v_is_admin AND p_attempt_id IS NOT NULL THEN
    SELECT a.* INTO v_attempt
    FROM public.test_attempts AS a
    WHERE a.id = p_attempt_id
      AND a.test_id = p_test_id
      AND a.user_id = v_user_id
    FOR SHARE;

    IF FOUND AND lower(coalesce(v_attempt.status, '')) IN ('completed', 'submitted') THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.test_attempts AS active
        WHERE active.test_id = p_test_id
          AND active.user_id = v_user_id
          AND active.id <> p_attempt_id
          AND lower(coalesce(active.status, '')) IN ('in_progress', 'started', 'paused', 'pending')
      ) THEN
        v_include_solutions := true;
      END IF;
    END IF;
  END IF;

  v_should_shuffle := coalesce(v_test.shuffle_options, false)
    AND p_attempt_id IS NOT NULL
    AND NOT v_is_admin;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', q.id,
        'question_id', q.id,
        'test_question_id', tq.id,
        'display_order', tq.display_order,
        'marks', tq.marks,
        'question_text', q.question_text,
        'question_text_hi', q.question_text_hi,
        'options', coalesce(
          (
            SELECT jsonb_agg(
              CASE
                WHEN v_include_solutions THEN
                  jsonb_build_object(
                    'id', qo.id,
                    'option_key', qo.option_key,
                    'is_correct', qo.is_correct,
                    'en', qo.body_en,
                    'hi', qo.body_hi,
                    'distractor_note_en', qo.distractor_note_en,
                    'distractor_note_hi', qo.distractor_note_hi
                  )
                ELSE
                  jsonb_build_object(
                    'id', qo.id,
                    'en', qo.body_en,
                    'hi', qo.body_hi
                  )
              END
              ORDER BY
                CASE WHEN upper(pg_catalog.btrim(qo.option_key::text)) = 'E' THEN 1 ELSE 0 END,
                CASE
                  WHEN v_should_shuffle THEN pg_catalog.md5(p_attempt_id::text || ':' || q.id::text || ':' || qo.id::text)
                  ELSE pg_catalog.lpad(qo.display_order::text, 4, '0')
                END
            )
            FROM public.question_options AS qo
            WHERE qo.question_id = q.id
          ),
          q.options
        ),
        'options_hi', CASE WHEN v_include_solutions THEN q.options_hi ELSE NULL END,
        'subject', q.subject,
        'topic', q.topic,
        'tags', q.tags,
        'difficulty', q.difficulty,
        'question_type', q.question_type,
        'correct_answer', CASE WHEN v_include_solutions THEN q.correct_answer ELSE NULL END,
        'explanation', CASE WHEN v_include_solutions THEN q.explanation ELSE NULL END,
        'explanation_hi', CASE WHEN v_include_solutions THEN q.explanation_hi ELSE NULL END,
        'distractor_notes', CASE WHEN v_include_solutions THEN q.distractor_notes ELSE NULL END,
        'distractor_notes_hi', CASE WHEN v_include_solutions THEN q.distractor_notes_hi ELSE NULL END
      ) ORDER BY tq.display_order, tq.id
    ),
    '[]'::jsonb
  )
  INTO v_questions
  FROM public.test_questions AS tq
  JOIN public.questions AS q ON (q.id = tq.question_id OR q.id = tq.id)
  WHERE tq.test_id = p_test_id
    AND lower(coalesce(q.status, 'published')) = 'published';

  RETURN jsonb_build_object('questions', v_questions);
END;
$function$;

-- 4. Unify submit_question_answer to never leak answers live during an active attempt
CREATE OR REPLACE FUNCTION public.submit_question_answer(p_attempt_id uuid, p_question_id uuid, p_selected_option text DEFAULT NULL::text, p_selected_option_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_attempt public.test_attempts%ROWTYPE;
  v_existing_answers jsonb;
  v_existing_option text;
  v_clean_selected text;
  v_selected_opt_id uuid;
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

  v_existing_answers := coalesce(v_attempt.state_json->'answers', '{}'::jsonb);
  v_existing_option := upper(nullif(pg_catalog.btrim(v_existing_answers->>p_question_id::text), ''));

  IF coalesce(pg_catalog.cardinality(p_selected_option_ids), 0) > 0 THEN
    SELECT qo.id, qo.option_key
    INTO v_selected_opt_id, v_clean_selected
    FROM public.question_options AS qo
    WHERE qo.question_id = p_question_id
      AND qo.id = p_selected_option_ids[1]
    LIMIT 1;
  ELSE
    v_clean_selected := upper(nullif(pg_catalog.btrim(p_selected_option), ''));
    IF v_clean_selected IS NOT NULL THEN
      SELECT qo.id
      INTO v_selected_opt_id
      FROM public.question_options AS qo
      WHERE qo.question_id = p_question_id
        AND qo.option_key = v_clean_selected
      LIMIT 1;
    END IF;
  END IF;

  IF v_clean_selected IS NULL THEN
    v_existing_answers := v_existing_answers - p_question_id::text;
    UPDATE public.test_attempts
    SET state_json = jsonb_set(coalesce(state_json, '{}'::jsonb), '{answers}', v_existing_answers),
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_attempt_id;
    RETURN jsonb_build_object('allowed', true, 'cleared', true, 'question_id', p_question_id);
  END IF;

  IF v_existing_option IS NOT NULL AND v_existing_option = v_clean_selected THEN
    RETURN jsonb_build_object(
      'allowed', true, 'locked', false, 'idempotent', true,
      'question_id', p_question_id,
      'selected_option', v_clean_selected,
      'selected_option_id', v_selected_opt_id
    );
  END IF;

  v_existing_answers := jsonb_set(v_existing_answers, ARRAY[p_question_id::text], to_jsonb(v_clean_selected));
  UPDATE public.test_attempts
  SET state_json = jsonb_set(coalesce(state_json, '{}'::jsonb), '{answers}', v_existing_answers),
      updated_at = pg_catalog.clock_timestamp()
  WHERE id = p_attempt_id;

  RETURN jsonb_build_object(
    'allowed', true, 'locked', false, 'updated', (v_existing_option IS NOT NULL),
    'question_id', p_question_id,
    'selected_option', v_clean_selected,
    'selected_option_id', v_selected_opt_id
  );
END;
$function$;

-- 5. Normalize coupon expires_at check inside create_checkout_order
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
  v_coupon_exp_raw TEXT;
  v_coupon_exp TIMESTAMPTZ := NULL;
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
        v_coupon_exp_raw := nullif(pg_catalog.btrim(coalesce(v_coupon_elem->>'expires_at', '')), '');
        IF v_coupon_exp_raw IS NOT NULL THEN
          BEGIN
            IF v_coupon_exp_raw ~ '^\d{4}-\d{2}-\d{2}$' THEN
              v_coupon_exp := (v_coupon_exp_raw || ' 23:59:59+05:30')::timestamptz;
            ELSE
              v_coupon_exp := v_coupon_exp_raw::timestamptz;
            END IF;
          EXCEPTION WHEN OTHERS THEN
            v_coupon_exp := NULL;
          END;
          IF v_coupon_exp IS NOT NULL AND v_coupon_exp <= pg_catalog.now() THEN
            v_coupon_elem := NULL;
          END IF;
        END IF;
      END IF;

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

-- 6. Consolidate duplicate admin_grant_user_access overloads into one canonical signature
DROP FUNCTION IF EXISTS public.admin_grant_user_access(uuid, text, uuid, integer);
DROP FUNCTION IF EXISTS public.admin_grant_user_access(uuid, text, text, text);

CREATE OR REPLACE FUNCTION public.admin_grant_user_access(
  p_user_id uuid,
  p_item_type text,
  p_item_id text,
  p_reason text DEFAULT NULL::text,
  p_duration_days integer DEFAULT NULL::integer
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'extensions', 'public'
AS $function$
DECLARE
  v_expires_at TIMESTAMPTZ := NULL;
  v_clean_type TEXT := lower(pg_catalog.btrim(coalesce(p_item_type, '')));
  v_clean_reason TEXT := coalesce(nullif(pg_catalog.btrim(coalesce(p_reason, '')), ''), 'Manual admin grant');
BEGIN
  IF NOT coalesce(public.is_admin_user(), false) THEN
    RAISE EXCEPTION 'Only administrators can manually grant content access.' USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL OR nullif(pg_catalog.btrim(coalesce(p_item_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'User ID and item ID are required.' USING ERRCODE = '22023';
  END IF;

  IF v_clean_type = 'course' THEN
    v_clean_type := 'folder';
  END IF;

  IF p_duration_days IS NOT NULL AND p_duration_days > 0 THEN
    v_expires_at := pg_catalog.now() + make_interval(days => least(3650, p_duration_days));
  END IF;

  INSERT INTO public.user_access (
    user_id,
    item_type,
    item_id,
    status,
    is_active,
    grant_source,
    granted_by,
    reason,
    starts_at,
    expires_at,
    created_at,
    updated_at
  )
  VALUES (
    p_user_id,
    v_clean_type,
    pg_catalog.btrim(p_item_id),
    'active',
    true,
    'admin_override',
    auth.uid(),
    v_clean_reason,
    pg_catalog.now(),
    v_expires_at,
    pg_catalog.now(),
    pg_catalog.now()
  )
  ON CONFLICT (user_id, item_type, item_id)
  DO UPDATE SET
    status = 'active',
    is_active = true,
    grant_source = 'admin_override',
    granted_by = auth.uid(),
    reason = coalesce(nullif(pg_catalog.btrim(coalesce(p_reason, '')), ''), public.user_access.reason),
    expires_at = EXCLUDED.expires_at,
    updated_at = pg_catalog.now();

  RETURN jsonb_build_object('success', true, 'user_id', p_user_id, 'item_type', v_clean_type, 'item_id', pg_catalog.btrim(p_item_id));
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_grant_user_access(uuid, text, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_grant_user_access(uuid, text, text, text, integer) TO authenticated, service_role;

-- 7. Fix auth_rls_initplan performance warnings on ai_guru_daily_usage and chapter_resources
DROP POLICY IF EXISTS "Users can view own ai guru usage" ON public.ai_guru_daily_usage;
CREATE POLICY "Users can view own ai guru usage"
  ON public.ai_guru_daily_usage
  FOR SELECT
  TO authenticated
  USING (((SELECT auth.uid()) = user_id));

DROP POLICY IF EXISTS "Chapter resources select policy" ON public.chapter_resources;
CREATE POLICY "Chapter resources select policy"
  ON public.chapter_resources
  FOR SELECT
  TO public
  USING (
    (SELECT public.is_admin_user())
    OR (
      lower(coalesce(status, '')) = ANY (ARRAY['published', 'active', 'live', 'available'])
      AND EXISTS (
        SELECT 1
        FROM public.chapters c
        WHERE c.id = chapter_resources.chapter_id
          AND lower(coalesce(c.status, '')) = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
      )
      AND (
        coalesce(is_free_preview, false) = true
        OR (
          (SELECT auth.uid()) IS NOT NULL
          AND public.user_has_chapter_notes_access((SELECT auth.uid()), chapter_id)
        )
      )
    )
  );
