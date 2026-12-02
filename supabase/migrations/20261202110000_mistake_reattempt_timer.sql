CREATE OR REPLACE FUNCTION public.configure_mistake_attempt_timer(
  p_attempt_id uuid,
  p_source_attempt_id uuid,
  p_question_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_attempt public.test_attempts%ROWTYPE;
  v_source_attempt public.test_attempts%ROWTYPE;
  v_question_ids uuid[];
  v_question_count integer;
  v_duration_seconds integer;
  v_remaining_seconds integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
  END IF;

  IF p_question_ids IS NULL
     OR cardinality(p_question_ids) = 0
     OR array_position(p_question_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'At least one valid missed question is required.' USING ERRCODE = '22023';
  END IF;

  IF cardinality(p_question_ids) <> (
    SELECT count(DISTINCT requested.question_id)
    FROM unnest(p_question_ids) AS requested(question_id)
  ) THEN
    RAISE EXCEPTION 'Duplicate missed questions are not allowed.' USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(requested.question_id ORDER BY requested.question_id)
  INTO v_question_ids
  FROM unnest(p_question_ids) AS requested(question_id);
  v_question_count := cardinality(v_question_ids);
  v_duration_seconds := v_question_count * 60;

  SELECT * INTO v_attempt
  FROM public.test_attempts
  WHERE id = p_attempt_id AND user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mistake reattempt not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_source_attempt
  FROM public.test_attempts
  WHERE id = p_source_attempt_id
    AND user_id = v_user_id
    AND test_id = v_attempt.test_id;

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
        ON test_question.test_id = v_attempt.test_id
       AND test_question.question_id = response.question_id
      WHERE response.attempt_id = v_source_attempt.id
        AND response.question_id = requested.question_id
        AND NOT coalesce(response.is_correct, false)
        AND nullif(btrim(response.selected_option), '') IS NOT NULL
    )
  ) THEN
    RAISE EXCEPTION 'A requested question was not answered incorrectly in the previous attempt.' USING ERRCODE = '22023';
  END IF;

  IF NOT (v_attempt.state_json ? 'mistake_timer_source_attempt_id')
     OR v_attempt.state_json->>'mistake_timer_source_attempt_id' <> p_source_attempt_id::text
     OR v_attempt.state_json->'mistake_timer_question_ids' <> to_jsonb(v_question_ids) THEN
    RAISE EXCEPTION 'This attempt was not started for these missed questions.' USING ERRCODE = '22023';
  END IF;

  IF coalesce((v_attempt.state_json->>'mistake_timer_configured')::boolean, false) THEN
    v_remaining_seconds := CASE
      WHEN lower(coalesce(v_attempt.status, '')) = 'paused'
        THEN greatest(coalesce(v_attempt.remaining_seconds, 0), 0)
      ELSE greatest(ceil(extract(epoch FROM (v_attempt.timer_deadline_at - now())))::integer, 0)
    END;
    RETURN jsonb_build_object(
      'attempt_id', v_attempt.id,
      'remaining_seconds', v_remaining_seconds,
      'question_count', v_question_count
    );
  END IF;

  IF lower(coalesce(v_attempt.status, '')) NOT IN ('in_progress', 'started', 'pending')
     OR coalesce(v_attempt.state_json->'answers', '{}'::jsonb) <> '{}'::jsonb
     OR EXISTS (
       SELECT 1 FROM public.test_responses WHERE attempt_id = v_attempt.id
     ) THEN
    RAISE EXCEPTION 'Only a new, unanswered attempt can receive a mistake timer.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.test_attempts
  SET remaining_seconds = v_duration_seconds,
      timer_deadline_at = now() + make_interval(secs => v_duration_seconds),
      state_json = coalesce(state_json, '{}'::jsonb) || jsonb_build_object(
        'mistake_timer_source_attempt_id', p_source_attempt_id,
        'mistake_timer_question_ids', to_jsonb(v_question_ids),
        'mistake_timer_configured', true
      ),
      updated_at = now()
  WHERE id = v_attempt.id;

  RETURN jsonb_build_object(
    'attempt_id', v_attempt.id,
    'remaining_seconds', v_duration_seconds,
    'question_count', v_question_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.configure_mistake_attempt_timer(uuid, uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.configure_mistake_attempt_timer(uuid, uuid, uuid[])
  TO authenticated, service_role;
