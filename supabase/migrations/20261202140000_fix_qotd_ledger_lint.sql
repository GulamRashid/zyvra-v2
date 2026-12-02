CREATE OR REPLACE FUNCTION public.submit_daily_challenge(
  p_challenge_id uuid,
  p_selected_option text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth, public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_challenge record;
  v_question record;
  v_existing_attempt record;
  v_clean_selected text;
  v_clean_correct text;
  v_is_correct boolean;
  v_coins_to_award integer := 0;
  v_balance_after integer;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  IF p_challenge_id IS NULL OR p_selected_option IS NULL OR trim(p_selected_option) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid challenge ID or selected option.');
  END IF;

  SELECT id, target_date, question_id, reward_coins
  INTO v_challenge
  FROM public.daily_challenges
  WHERE id = p_challenge_id;

  IF v_challenge.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Daily challenge not found.');
  END IF;

  IF v_challenge.target_date > CURRENT_DATE THEN
    RETURN jsonb_build_object('success', false, 'error', 'This challenge is not active yet.');
  END IF;

  SELECT id, selected_option, is_correct, coins_awarded
  INTO v_existing_attempt
  FROM public.daily_challenge_attempts
  WHERE challenge_id = p_challenge_id
    AND user_id = v_user_id;

  IF v_existing_attempt.id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'already_attempted', true,
      'is_correct', v_existing_attempt.is_correct,
      'coins_awarded', v_existing_attempt.coins_awarded,
      'error', 'You have already attempted this challenge.'
    );
  END IF;

  SELECT id, correct_answer, explanation, distractor_notes
  INTO v_question
  FROM public.questions
  WHERE id = v_challenge.question_id;

  IF v_question.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Challenge question not found in database.');
  END IF;

  v_clean_selected := upper(trim(p_selected_option));
  v_clean_correct := upper(trim(coalesce(v_question.correct_answer, 'A')));
  v_is_correct := (v_clean_selected = v_clean_correct);

  IF v_is_correct THEN
    v_coins_to_award := coalesce(v_challenge.reward_coins, 10);
  END IF;

  INSERT INTO public.daily_challenge_attempts (
    challenge_id,
    user_id,
    selected_option,
    is_correct,
    coins_awarded,
    created_at
  )
  VALUES (
    p_challenge_id,
    v_user_id,
    p_selected_option,
    v_is_correct,
    v_coins_to_award,
    now()
  );

  IF v_is_correct AND v_coins_to_award > 0 THEN
    INSERT INTO public.coin_wallets (user_id, balance, total_earned, updated_at)
    VALUES (v_user_id, v_coins_to_award, v_coins_to_award, now())
    ON CONFLICT (user_id) DO UPDATE
    SET balance = public.coin_wallets.balance + v_coins_to_award,
        total_earned = coalesce(public.coin_wallets.total_earned, 0) + v_coins_to_award,
        updated_at = now()
    RETURNING balance INTO v_balance_after;

    INSERT INTO public.coin_ledger (
      user_id, amount, tx_type, source, reason, balance_after, created_at
    )
    VALUES (
      v_user_id,
      v_coins_to_award,
      'credit',
      'qotd',
      'Daily challenge reward',
      v_balance_after,
      now()
    );

    INSERT INTO public.coin_transactions (
      user_id, amount, transaction_type, reason, description, created_at
    )
    VALUES (
      v_user_id,
      v_coins_to_award,
      'credit',
      'Daily challenge reward',
      'Reward for Question of the Day (' || v_challenge.target_date || ')',
      now()
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'is_correct', v_is_correct,
    'correct_option', v_question.correct_answer,
    'explanation', v_question.explanation,
    'distractor_notes', v_question.distractor_notes,
    'coins_awarded', v_coins_to_award
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_daily_challenge(uuid, text) FROM public;
GRANT EXECUTE ON FUNCTION public.submit_daily_challenge(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
