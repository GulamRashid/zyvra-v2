-- ==============================================================================
-- Zyvra Phase 4 Migration: Atomic Coin Spend & SECURITY DEFINER RPC Hardening
-- Timestamp: 20261204200000
-- ==============================================================================

-- 1. Ensure 'tool_unlock' and 'coin_spend' are permitted in coin_ledger_source_check
DO $$
DECLARE
  v_allowed text[];
BEGIN
  IF to_regclass('public.coin_ledger') IS NULL THEN
    RETURN;
  END IF;

  SELECT array_agg(DISTINCT src)
  INTO v_allowed
  FROM (
    SELECT source AS src FROM public.coin_ledger WHERE source IS NOT NULL
    UNION
    SELECT unnest(ARRAY[
      'checkout_redemption',
      'reconciliation_shortfall',
      'referral',
      'referral_purchase_reward',
      'referral_bonus',
      'admin_adjustment',
      'admin_grant',
      'test_completion',
      'test_reward',
      'qotd',
      'streak',
      'manual',
      'refund',
      'tool_unlock',
      'coin_spend'
    ]) AS src
  ) s;

  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.coin_ledger'::regclass
      AND conname = 'coin_ledger_source_check'
  ) THEN
    ALTER TABLE public.coin_ledger DROP CONSTRAINT coin_ledger_source_check;
  END IF;

  EXECUTE format(
    'ALTER TABLE public.coin_ledger ADD CONSTRAINT coin_ledger_source_check CHECK (source IS NULL OR source = ANY (%L::text[]))',
    v_allowed
  );
END $$;

-- 2. Atomic coin deduction RPC (prevents concurrent double-spend race conditions)
CREATE OR REPLACE FUNCTION public.spend_coins_atomic(
  p_user_id uuid,
  p_cost integer,
  p_reason text DEFAULT 'Tool unlock',
  p_reference_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, extensions, public
AS $$
DECLARE
  v_next_balance numeric;
  v_clean_reason text;
  v_clean_ref text;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'User ID is required.');
  END IF;

  IF p_cost IS NULL OR p_cost <= 0 OR p_cost > 10000 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid coin amount.');
  END IF;

  v_clean_reason := coalesce(nullif(trim(p_reason), ''), 'Tool unlock');
  v_clean_ref := nullif(trim(coalesce(p_reference_id, '')), '');

  -- Single-statement atomic debit with row-level lock and balance guard
  UPDATE public.coin_wallets
  SET balance = balance - p_cost,
      total_spent = coalesce(total_spent, 0) + p_cost,
      updated_at = now()
  WHERE user_id = p_user_id
    AND balance >= p_cost
  RETURNING balance INTO v_next_balance;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Insufficient coins.');
  END IF;

  BEGIN
    INSERT INTO public.coin_ledger (
      user_id, amount, tx_type, source, reason, reference_id, balance_after, created_at
    )
    VALUES (
      p_user_id,
      p_cost,
      'debit',
      'tool_unlock',
      v_clean_reason,
      v_clean_ref,
      v_next_balance,
      now()
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'coin_ledger insert skipped in spend_coins_atomic: %', SQLERRM;
  END;

  BEGIN
    INSERT INTO public.coin_transactions (
      user_id, amount, transaction_type, description, created_at
    )
    VALUES (
      p_user_id,
      -p_cost,
      'debit',
      v_clean_reason,
      now()
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'coin_transactions insert skipped in spend_coins_atomic: %', SQLERRM;
  END;

  RETURN jsonb_build_object(
    'success', true,
    'next_balance', v_next_balance
  );
END;
$$;

REVOKE ALL ON FUNCTION public.spend_coins_atomic(uuid, integer, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.spend_coins_atomic(uuid, integer, text, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.spend_coins_atomic(uuid, integer, text, text) TO service_role;

-- 3. Lock down SECURITY DEFINER RPCs
-- 3a. search_ncert_chunks: server/service_role only
DO $$
BEGIN
  IF to_regprocedure('public.search_ncert_chunks(text, halfvec, integer, text, text, integer)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.search_ncert_chunks(text, halfvec, integer, text, text, integer) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.search_ncert_chunks(text, halfvec, integer, text, text, integer) FROM anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.search_ncert_chunks(text, halfvec, integer, text, text, integer) TO service_role;
  END IF;
END $$;

-- 3b. match_similar_questions: enforce published status + restrict to service_role
DO $$
BEGIN
  IF to_regclass('public.questions') IS NOT NULL AND to_regtype('halfvec') IS NOT NULL THEN
    CREATE OR REPLACE FUNCTION public.match_similar_questions(
      query_embedding halfvec(768),
      similarity_threshold DOUBLE PRECISION DEFAULT 0.92,
      match_count INTEGER DEFAULT 5
    )
    RETURNS TABLE (
      id UUID,
      question_text TEXT,
      similarity DOUBLE PRECISION
    )
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = public
    AS $fn$
      SELECT
        q.id,
        q.question_text,
        1.0 - (q.embedding <=> query_embedding) AS similarity
      FROM public.questions q
      WHERE q.embedding IS NOT NULL
        AND q.status = 'published'
        AND 1.0 - (q.embedding <=> query_embedding) >= similarity_threshold
      ORDER BY q.embedding <=> query_embedding
      LIMIT match_count;
    $fn$;

    REVOKE ALL ON FUNCTION public.match_similar_questions(halfvec, double precision, integer) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.match_similar_questions(halfvec, double precision, integer) FROM anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.match_similar_questions(halfvec, double precision, integer) TO service_role;
  END IF;
END $$;

-- 3c. get_practice_questions(uuid): explicit grants matching app usage
DO $$
BEGIN
  IF to_regprocedure('public.get_practice_questions(uuid)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.get_practice_questions(uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.get_practice_questions(uuid) TO authenticated, anon, service_role;
  END IF;
END $$;
