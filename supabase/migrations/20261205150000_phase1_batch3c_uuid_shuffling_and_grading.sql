-- ============================================================================
-- Phase 1 - Batch 3 (Step 3C): Deterministic UUID Option Shuffling & Grading
-- ============================================================================

-- 1. Add shuffle_options flag to public.tests (opt-in per test, default false)
ALTER TABLE public.tests
  ADD COLUMN IF NOT EXISTS shuffle_options boolean NOT NULL DEFAULT false;

-- 2. Update get_live_test_questions:
--    - Joins public.question_options for stable option UUIDs (id, en, hi)
--    - Deterministic per-attempt shuffle when v_test.shuffle_options = true
--    - Zero Answer Leakage: strictly strips is_correct, option_key, distractor_note_*
--      when v_include_solutions = false (active in_progress attempt)
CREATE OR REPLACE FUNCTION public.get_live_test_questions(
  p_test_id uuid,
  p_attempt_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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
      v_include_solutions := true;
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

REVOKE EXECUTE ON FUNCTION public.get_live_test_questions(uuid, uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.get_live_test_questions(uuid, uuid) TO authenticated, service_role;

-- 3. Update submit_question_answer to accept p_selected_option_ids uuid[] (with legacy p_selected_option fallback)
DROP FUNCTION IF EXISTS public.submit_question_answer(uuid, uuid, text);
CREATE OR REPLACE FUNCTION public.submit_question_answer(
  p_attempt_id uuid,
  p_question_id uuid,
  p_selected_option text DEFAULT NULL::text,
  p_selected_option_ids uuid[] DEFAULT NULL::uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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

  -- Resolve UUID first if provided, else fallback to legacy option key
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

REVOKE EXECUTE ON FUNCTION public.submit_question_answer(uuid, uuid, text, uuid[]) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.submit_question_answer(uuid, uuid, text, uuid[]) TO authenticated, service_role;

-- 4. Update get_single_question_feedback to accept p_selected_option_id uuid (with legacy fallback)
DROP FUNCTION IF EXISTS public.get_single_question_feedback(uuid, uuid, text);
CREATE OR REPLACE FUNCTION public.get_single_question_feedback(
  p_test_id uuid,
  p_question_id uuid,
  p_selected_option text DEFAULT NULL::text,
  p_selected_option_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_attempt public.test_attempts%ROWTYPE;
  v_solution_mode text;
  v_question public.questions%ROWTYPE;
  v_clean_selected text;
  v_locked_option text;
  v_correct_option_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
  END IF;

  IF p_selected_option_id IS NOT NULL THEN
    SELECT qo.option_key INTO v_clean_selected
    FROM public.question_options AS qo
    WHERE qo.question_id = p_question_id AND qo.id = p_selected_option_id
    LIMIT 1;
  ELSE
    v_clean_selected := upper(nullif(pg_catalog.btrim(p_selected_option), ''));
  END IF;

  IF v_clean_selected IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Must select an option before viewing feedback.');
  END IF;

  SELECT * INTO v_attempt
  FROM public.test_attempts
  WHERE test_id = p_test_id
    AND user_id = v_user_id
    AND lower(coalesce(status, '')) IN ('started', 'in_progress', 'in progress', 'pending')
    AND completed_at IS NULL
  ORDER BY created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'An active test attempt is required.');
  END IF;

  SELECT lower(coalesce(solution_mode, '')) INTO v_solution_mode
  FROM public.tests
  WHERE id = p_test_id;

  IF v_solution_mode <> 'immediate' THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'This test does not support immediate feedback.');
  END IF;

  v_locked_option := upper(nullif(pg_catalog.btrim(v_attempt.state_json->'answers'->>p_question_id::text), ''));
  IF v_locked_option IS NULL THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'error', 'Answer must be committed and locked via submit_question_answer before viewing feedback.'
    );
  END IF;

  IF v_locked_option <> v_clean_selected THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'error', 'Provided option does not match the permanently locked answer.'
    );
  END IF;

  SELECT q.* INTO v_question
  FROM public.questions q
  JOIN public.test_questions tq ON (tq.question_id = q.id OR tq.id = q.id)
  WHERE tq.test_id = p_test_id AND q.id = p_question_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Question not found in test.');
  END IF;

  SELECT qo.id INTO v_correct_option_id
  FROM public.question_options AS qo
  WHERE qo.question_id = p_question_id AND qo.is_correct = true
  ORDER BY qo.display_order
  LIMIT 1;

  RETURN jsonb_build_object(
    'allowed', true,
    'question_id', v_question.id,
    'correct_answer', v_question.correct_answer,
    'correct_option_id', v_correct_option_id,
    'explanation', v_question.explanation,
    'explanation_hi', v_question.explanation_hi,
    'distractor_notes', v_question.distractor_notes
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_single_question_feedback(uuid, uuid, text, uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.get_single_question_feedback(uuid, uuid, text, uuid) TO authenticated, service_role;

-- 5. Update submit_test_attempt_scoring_base (mistake reattempts) to grade selected_option_ids (uuid[])
--    against public.question_options.is_correct with backward-compatible selected_option fallback.
CREATE OR REPLACE FUNCTION public.submit_test_attempt_scoring_base(p_attempt_id uuid, p_responses jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_attempt public.test_attempts%ROWTYPE;
  v_test public.tests%ROWTYPE;
  v_question_ids uuid[];
  v_row record;
  v_pattern text;
  v_selected text;
  v_selected_ids uuid[];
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
    RETURN jsonb_build_object('attempt_id', v_attempt.id, 'status', v_attempt.status);
  END IF;

  IF lower(coalesce(v_attempt.status, '')) NOT IN ('started', 'in_progress', 'in progress', 'pending') THEN
    RAISE EXCEPTION 'This test attempt cannot be submitted.' USING ERRCODE = 'P0001';
  END IF;

  IF jsonb_typeof(v_attempt.state_json->'mistake_timer_question_ids') IS DISTINCT FROM 'array' THEN
    RETURN public.submit_test_attempt_scoring_base_full_test(p_attempt_id, p_responses);
  END IF;

  SELECT array_agg(value::uuid)
  INTO v_question_ids
  FROM jsonb_array_elements_text(v_attempt.state_json->'mistake_timer_question_ids') AS value;

  IF coalesce(pg_catalog.cardinality(v_question_ids), 0) = 0 THEN
    RAISE EXCEPTION 'Mistake reattempt has no scoped questions.' USING ERRCODE = 'P0001';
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
       OR NOT (submitted.question_id = ANY(v_question_ids))
       OR NOT EXISTS (
         SELECT 1
         FROM public.test_questions AS tq
         WHERE tq.test_id = v_attempt.test_id
           AND (tq.question_id = submitted.question_id OR tq.id = submitted.question_id)
       )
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
      resolved.resolved_key AS selected_option,
      resolved.resolved_ids AS selected_option_ids,
      resolved.resolved_is_correct AS uuid_is_correct,
      coalesce(submitted.marked_for_review, false) AS marked_for_review,
      greatest(
        (SELECT count(*)::integer FROM public.question_options qo_cnt WHERE qo_cnt.question_id = q.id),
        CASE
          WHEN jsonb_typeof(q.options) = 'array' THEN jsonb_array_length(q.options)
          ELSE coalesce(v_test.options_count, 0)
        END
      ) AS option_count
    FROM public.test_questions AS test_question
    JOIN public.questions AS q
      ON q.id = test_question.question_id OR q.id = test_question.id
    LEFT JOIN LATERAL (
      SELECT
        upper(nullif(pg_catalog.btrim(response.selected_option), '')) AS selected_option,
        response.selected_option_ids,
        response.marked_for_review
      FROM jsonb_to_recordset(p_responses) AS response(
        question_id uuid,
        selected_option text,
        selected_option_ids uuid[],
        marked_for_review boolean
      )
      WHERE response.question_id = q.id
      LIMIT 1
    ) AS submitted ON true
    LEFT JOIN LATERAL (
      SELECT
        (array_agg(qo.option_key ORDER BY qo.display_order))[1] AS resolved_key,
        array_agg(qo.id ORDER BY qo.display_order) AS resolved_ids,
        (
          bool_and(qo.is_correct)
          AND count(*) = (SELECT count(*) FROM public.question_options qo2 WHERE qo2.question_id = q.id AND qo2.is_correct = true)
        ) AS resolved_is_correct
      FROM public.question_options AS qo
      WHERE qo.question_id = q.id
        AND (
          (coalesce(pg_catalog.cardinality(submitted.selected_option_ids), 0) > 0 AND qo.id = ANY(submitted.selected_option_ids))
          OR (coalesce(pg_catalog.cardinality(submitted.selected_option_ids), 0) = 0 AND qo.option_key = submitted.selected_option)
        )
    ) AS resolved ON true
    WHERE test_question.test_id = v_attempt.test_id
      AND q.id = ANY(v_question_ids)
      AND lower(coalesce(q.status, 'published')) = 'published'
    ORDER BY test_question.display_order, test_question.id
  LOOP
    v_total_count := v_total_count + 1;
    v_max_score := v_max_score + v_row.question_marks;
    v_selected := v_row.selected_option;
    v_selected_ids := v_row.selected_option_ids;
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
        IF coalesce(
          v_row.uuid_is_correct,
          jsonb_path_exists(v_row.answer_keys, '$[*] ? (@ == $selected)', jsonb_build_object('selected', v_selected))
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
      selected_option_ids,
      marked_for_review,
      is_marked_for_review,
      is_correct,
      marks_obtained
    ) VALUES (
      p_attempt_id,
      v_row.question_id,
      v_selected,
      CASE WHEN v_selected IS NOT NULL THEN ARRAY[v_selected] ELSE ARRAY[]::text[] END,
      v_selected_ids,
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
    v_time_spent := greatest(floor(extract(epoch FROM (pg_catalog.now() - v_attempt.started_at)))::integer, 0);
  END IF;

  UPDATE public.test_attempts AS attempt
  SET status = 'completed',
      submitted_at = pg_catalog.now(),
      completed_at = pg_catalog.now(),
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
      updated_at = pg_catalog.now()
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
$function$;

-- 6. Update submit_test_attempt_scoring_base_full_test to grade selected_option_ids (uuid[])
--    against public.question_options.is_correct with backward-compatible selected_option fallback.
CREATE OR REPLACE FUNCTION public.submit_test_attempt_scoring_base_full_test(p_attempt_id uuid, p_responses jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_attempt public.test_attempts%ROWTYPE;
  v_test public.tests%ROWTYPE;
  v_row record;
  v_pattern text;
  v_selected text;
  v_selected_ids uuid[];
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
      q.id AS question_id,
      coalesce(tq.marks, v_test.positive_marks, 1)::numeric AS question_marks,
      CASE
        WHEN jsonb_typeof(to_jsonb(q)->'correct_answers') = 'array'
             AND jsonb_array_length(to_jsonb(q)->'correct_answers') > 0
          THEN to_jsonb(q)->'correct_answers'
        WHEN q.correct_answer IS NOT NULL
          THEN jsonb_build_array(q.correct_answer)
        ELSE '[]'::jsonb
      END AS answer_keys,
      resolved.resolved_key AS selected_option,
      resolved.resolved_ids AS selected_option_ids,
      resolved.resolved_is_correct AS uuid_is_correct,
      coalesce(submitted.marked_for_review, false) AS marked_for_review,
      greatest(
        (SELECT count(*)::integer FROM public.question_options qo_cnt WHERE qo_cnt.question_id = q.id),
        CASE
          WHEN jsonb_typeof(q.options) = 'array' THEN jsonb_array_length(q.options)
          ELSE coalesce(v_test.options_count, 0)
        END
      ) AS option_count
    FROM public.test_questions AS tq
    JOIN public.questions AS q ON (q.id = tq.question_id OR q.id = tq.id)
    LEFT JOIN LATERAL (
      SELECT
        upper(nullif(pg_catalog.btrim(response.selected_option), '')) AS selected_option,
        response.selected_option_ids,
        response.marked_for_review
      FROM jsonb_to_recordset(p_responses) AS response(
        question_id uuid,
        selected_option text,
        selected_option_ids uuid[],
        marked_for_review boolean
      )
      WHERE response.question_id = tq.question_id OR response.question_id = tq.id
      LIMIT 1
    ) AS submitted ON true
    LEFT JOIN LATERAL (
      SELECT
        (array_agg(qo.option_key ORDER BY qo.display_order))[1] AS resolved_key,
        array_agg(qo.id ORDER BY qo.display_order) AS resolved_ids,
        (
          bool_and(qo.is_correct)
          AND count(*) = (SELECT count(*) FROM public.question_options qo2 WHERE qo2.question_id = q.id AND qo2.is_correct = true)
        ) AS resolved_is_correct
      FROM public.question_options AS qo
      WHERE qo.question_id = q.id
        AND (
          (coalesce(pg_catalog.cardinality(submitted.selected_option_ids), 0) > 0 AND qo.id = ANY(submitted.selected_option_ids))
          OR (coalesce(pg_catalog.cardinality(submitted.selected_option_ids), 0) = 0 AND qo.option_key = submitted.selected_option)
        )
    ) AS resolved ON true
    WHERE tq.test_id = v_attempt.test_id
      AND lower(coalesce(q.status, 'published')) = 'published'
    ORDER BY tq.display_order, tq.id
  LOOP
    v_total_count := v_total_count + 1;
    v_max_score := v_max_score + v_row.question_marks;
    v_selected := v_row.selected_option;
    v_selected_ids := v_row.selected_option_ids;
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

        IF coalesce(
          v_row.uuid_is_correct,
          jsonb_path_exists(v_row.answer_keys, '$[*] ? (@ == $selected)', jsonb_build_object('selected', v_selected))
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
      selected_option_ids,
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
      v_selected_ids,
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
      floor(extract(epoch FROM (pg_catalog.now() - v_attempt.started_at)))::integer,
      0
    );
  END IF;

  UPDATE public.test_attempts AS a
  SET status = 'completed',
      submitted_at = pg_catalog.now(),
      completed_at = pg_catalog.now(),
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
      updated_at = pg_catalog.now()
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
$function$;
