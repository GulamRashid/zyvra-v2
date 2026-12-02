CREATE OR REPLACE FUNCTION public.start_mistake_test_attempt(
  p_test_id uuid,
  p_source_attempt_id uuid,
  p_question_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, extensions, public
AS $$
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
    coalesce(v_test.duration_minutes * 60, v_test.time_limit_minutes * 60, 0),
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
$$;

REVOKE ALL ON FUNCTION public.start_mistake_test_attempt(uuid, uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_mistake_test_attempt(uuid, uuid, uuid[])
  TO authenticated, service_role;

ALTER FUNCTION public.submit_test_attempt_scoring_base(uuid, jsonb)
  RENAME TO submit_test_attempt_scoring_base_full_test;

REVOKE ALL ON FUNCTION public.submit_test_attempt_scoring_base_full_test(uuid, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.submit_test_attempt_scoring_base(
  p_attempt_id uuid,
  p_responses jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, extensions, public
AS $$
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

  v_pattern := lower(coalesce(v_test.pattern, v_test.pattern_type, v_test.question_pattern, ''));
  v_blank_penalty := greatest(coalesce(
    v_test.mandatory_option_e_penalty,
    v_test.unattempted_e_penalty,
    v_test.blank_penalty,
    v_test.option_e_penalty,
    0
  ), 0);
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
$$;

REVOKE ALL ON FUNCTION public.submit_test_attempt_scoring_base(uuid, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public.get_test_attempt_result(uuid)
  RENAME TO get_test_attempt_result_all_test_questions;

REVOKE ALL ON FUNCTION public.get_test_attempt_result_all_test_questions(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_test_attempt_result(p_attempt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, extensions, public
AS $$
DECLARE
  v_result jsonb;
  v_state jsonb;
  v_question_ids jsonb;
  v_solutions jsonb;
  v_total_questions integer;
  v_attempted_count integer;
BEGIN
  v_result := public.get_test_attempt_result_all_test_questions(p_attempt_id);

  SELECT attempt.state_json
  INTO v_state
  FROM public.test_attempts AS attempt
  WHERE attempt.id = p_attempt_id;

  v_question_ids := v_state->'mistake_timer_question_ids';
  IF jsonb_typeof(v_question_ids) IS DISTINCT FROM 'array'
     OR coalesce((v_state->>'mistake_timer_configured')::boolean, false) IS NOT TRUE THEN
    RETURN v_result;
  END IF;

  SELECT coalesce(jsonb_agg(entry.solution ORDER BY entry.ordinality), '[]'::jsonb)
  INTO v_solutions
  FROM jsonb_array_elements(coalesce(v_result->'solutions', '[]'::jsonb))
    WITH ORDINALITY AS entry(solution, ordinality)
  WHERE v_question_ids ? (entry.solution->>'question_id');

  v_total_questions := jsonb_array_length(v_solutions);
  v_attempted_count := coalesce((v_result->>'attempted_count')::integer, 0);
  v_result := jsonb_set(v_result, '{solutions}', v_solutions, true);
  v_result := jsonb_set(v_result, '{total_questions}', to_jsonb(v_total_questions), true);
  v_result := jsonb_set(
    v_result,
    '{unattempted_count}',
    to_jsonb(greatest(v_total_questions - v_attempted_count, 0)),
    true
  );

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_test_attempt_result(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_test_attempt_result(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.submit_test_attempt(p_attempt_id uuid, p_responses jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, extensions, public
AS $$
DECLARE
  v_result jsonb;
  v_time_spent integer := 0;
  v_attempt public.test_attempts%ROWTYPE;
  v_test public.tests%ROWTYPE;
  v_coins_awarded integer := 0;
  v_new_balance numeric := 0;
  v_reward_desc text;
  v_setting_raw jsonb;
  v_global_test_coins_enabled boolean := false;
BEGIN
  v_result := public.submit_test_attempt_scoring_base(p_attempt_id, p_responses);

  UPDATE public.test_responses AS response
  SET time_spent_seconds = least(greatest(coalesce(submitted.time_spent_seconds, 0), 0), 3600)
  FROM jsonb_to_recordset(p_responses) AS submitted(question_id uuid, time_spent_seconds integer)
  JOIN public.test_questions AS test_question
    ON test_question.test_id = (
      SELECT attempt.test_id FROM public.test_attempts AS attempt WHERE attempt.id = p_attempt_id
    )
   AND (submitted.question_id = test_question.question_id OR submitted.question_id = test_question.id)
  WHERE response.attempt_id = p_attempt_id
    AND (
      response.question_id = test_question.question_id
      OR response.question_id = submitted.question_id
    );

  SELECT least(coalesce(sum(greatest(coalesce(time_spent_seconds, 0), 0)), 0), 86400)::integer
  INTO v_time_spent
  FROM public.test_responses
  WHERE attempt_id = p_attempt_id;

  UPDATE public.test_attempts
  SET time_spent_seconds = greatest(coalesce(time_spent_seconds, 0), v_time_spent),
      updated_at = now()
  WHERE id = p_attempt_id;

  SELECT * INTO v_attempt FROM public.test_attempts WHERE id = p_attempt_id;
  SELECT * INTO v_test FROM public.tests WHERE id = v_attempt.test_id;

  SELECT coalesce(setting_value, value)
  INTO v_setting_raw
  FROM public.platform_settings
  WHERE setting_key = 'test_completion_coins_enabled'
     OR key = 'test_completion_coins_enabled'
  LIMIT 1;

  IF jsonb_typeof(v_setting_raw) = 'boolean' THEN
    v_global_test_coins_enabled := (v_setting_raw)::boolean;
  ELSIF jsonb_typeof(v_setting_raw) = 'object' AND v_setting_raw ? 'enabled' THEN
    v_global_test_coins_enabled := coalesce((v_setting_raw->>'enabled')::boolean, false);
  ELSIF jsonb_typeof(v_setting_raw) = 'string' THEN
    v_global_test_coins_enabled := lower(trim(both '"' from v_setting_raw::text)) = 'true';
  ELSE
    v_global_test_coins_enabled := false;
  END IF;

  v_coins_awarded := coalesce(v_attempt.coins_awarded, 0);

  IF v_global_test_coins_enabled = true
     AND v_attempt.user_id IS NOT NULL
     AND coalesce(v_test.coin_reward_enabled, true) = true
     AND NOT (coalesce(v_attempt.state_json, '{}'::jsonb) ? 'mistake_timer_question_ids')
     AND v_coins_awarded = 0 THEN
    v_coins_awarded := CASE WHEN coalesce(v_attempt.percentage, 0) >= 70 THEN 15 ELSE 10 END;
    v_reward_desc := 'Test completion reward: ' || coalesce(v_test.title, 'Practice Test') || ' (' || round(coalesce(v_attempt.percentage, 0))::text || '%)';

    UPDATE public.test_attempts
    SET coins_awarded = v_coins_awarded,
        updated_at = now()
    WHERE id = p_attempt_id
      AND coalesce(coins_awarded, 0) = 0;

    IF FOUND THEN
      INSERT INTO public.coin_wallets (user_id, balance, total_earned, updated_at)
      VALUES (v_attempt.user_id, v_coins_awarded, v_coins_awarded, now())
      ON CONFLICT (user_id) DO UPDATE
      SET balance = public.coin_wallets.balance + v_coins_awarded,
          total_earned = coalesce(public.coin_wallets.total_earned, 0) + v_coins_awarded,
          updated_at = now()
      RETURNING balance INTO v_new_balance;

      INSERT INTO public.coin_ledger (
        user_id, amount, tx_type, source, reason, reference_id, balance_after, created_at
      )
      VALUES (
        v_attempt.user_id,
        v_coins_awarded,
        'credit',
        'test_completion',
        v_reward_desc,
        p_attempt_id::text,
        v_new_balance,
        now()
      );

      INSERT INTO public.coin_transactions (
        user_id, amount, transaction_type, description, created_at
      )
      VALUES (
        v_attempt.user_id,
        v_coins_awarded,
        'credit',
        v_reward_desc,
        now()
      );
    ELSE
      SELECT coalesce(coins_awarded, 0)
      INTO v_coins_awarded
      FROM public.test_attempts
      WHERE id = p_attempt_id;
    END IF;
  END IF;

  RETURN v_result || jsonb_build_object('coins_awarded', v_coins_awarded);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_test_attempt(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_test_attempt(uuid, jsonb)
  TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.save_test_attempt_progress(
  p_attempt_id uuid,
  p_status text,
  p_remaining_seconds integer,
  p_current_question_index integer,
  p_state_json jsonb,
  p_violation_count integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_attempt public.test_attempts%ROWTYPE;
  v_locked_answers jsonb;
  v_merged_answers jsonb;
  v_final_state jsonb;
  v_remaining integer;
  v_deadline timestamptz;
  v_status text := lower(coalesce(p_status, ''));
  v_attempt_status text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_attempt
  FROM public.test_attempts
  WHERE id = p_attempt_id AND user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test attempt not found.' USING ERRCODE = 'P0002';
  END IF;

  v_attempt_status := lower(coalesce(v_attempt.status, ''));
  IF v_attempt_status IN ('completed', 'submitted', 'graded', 'finished') THEN
    RETURN jsonb_build_object(
      'attempt_id', p_attempt_id,
      'status', v_attempt.status,
      'remaining_seconds', 0
    );
  END IF;

  IF v_status NOT IN ('in_progress', 'paused') THEN
    RAISE EXCEPTION 'Invalid attempt progress status.' USING ERRCODE = '22023';
  END IF;

  IF v_status = 'paused' THEN
    IF v_attempt_status = 'paused' THEN
      v_remaining := greatest(coalesce(v_attempt.remaining_seconds, 0), 0);
    ELSIF v_attempt.timer_deadline_at IS NOT NULL THEN
      v_remaining := greatest(ceil(extract(epoch FROM (v_attempt.timer_deadline_at - now())))::integer, 0);
    ELSE
      v_remaining := greatest(least(
        coalesce(p_remaining_seconds, v_attempt.remaining_seconds, 0),
        coalesce(v_attempt.remaining_seconds, p_remaining_seconds, 0)
      ), 0);
    END IF;
    v_deadline := NULL;
  ELSIF v_attempt_status = 'paused' OR v_attempt.timer_deadline_at IS NULL THEN
    v_remaining := greatest(coalesce(v_attempt.remaining_seconds, p_remaining_seconds, 0), 0);
    v_deadline := now() + make_interval(secs => v_remaining);
  ELSE
    v_deadline := v_attempt.timer_deadline_at;
    v_remaining := greatest(ceil(extract(epoch FROM (v_deadline - now())))::integer, 0);
  END IF;

  v_locked_answers := coalesce(v_attempt.state_json->'answers', '{}'::jsonb);
  v_merged_answers := coalesce(p_state_json->'answers', '{}'::jsonb) || v_locked_answers;
  v_final_state := coalesce(p_state_json, '{}'::jsonb);
  v_final_state := jsonb_set(v_final_state, '{answers}', v_merged_answers, true);
  v_final_state := v_final_state
    - 'mistake_timer_source_attempt_id'
    - 'mistake_timer_question_ids'
    - 'mistake_timer_configured';
  v_final_state := v_final_state || jsonb_build_object(
    'violationCount', greatest(coalesce(p_violation_count, 0), 0)
  );

  IF coalesce(v_attempt.state_json, '{}'::jsonb) ? 'mistake_timer_source_attempt_id' THEN
    v_final_state := v_final_state || jsonb_build_object(
      'mistake_timer_source_attempt_id', v_attempt.state_json->'mistake_timer_source_attempt_id',
      'mistake_timer_question_ids', v_attempt.state_json->'mistake_timer_question_ids',
      'mistake_timer_configured', v_attempt.state_json->'mistake_timer_configured'
    );
  END IF;

  UPDATE public.test_attempts
  SET status = v_status,
      remaining_seconds = v_remaining,
      timer_deadline_at = v_deadline,
      current_question_index = greatest(coalesce(p_current_question_index, 0), 0),
      state_json = v_final_state,
      paused_at = CASE WHEN v_status = 'paused' THEN now() ELSE paused_at END,
      updated_at = now()
  WHERE id = p_attempt_id;

  RETURN jsonb_build_object(
    'attempt_id', p_attempt_id,
    'status', v_status,
    'remaining_seconds', v_remaining
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_test_attempt_progress(uuid, text, integer, integer, jsonb, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_test_attempt_progress(uuid, text, integer, integer, jsonb, integer)
  TO authenticated, service_role;
