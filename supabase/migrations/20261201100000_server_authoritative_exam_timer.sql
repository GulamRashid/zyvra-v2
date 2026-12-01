ALTER TABLE public.test_attempts
  ADD COLUMN IF NOT EXISTS timer_deadline_at TIMESTAMPTZ;

UPDATE public.test_attempts
SET timer_deadline_at = now() + make_interval(secs => greatest(remaining_seconds, 0))
WHERE lower(coalesce(status, '')) IN ('in_progress', 'started', 'pending')
  AND timer_deadline_at IS NULL
  AND remaining_seconds IS NOT NULL;

CREATE OR REPLACE FUNCTION public.initialize_test_attempt_timer_deadline()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF lower(coalesce(NEW.status, '')) IN ('in_progress', 'started', 'pending')
     AND NEW.timer_deadline_at IS NULL
     AND NEW.remaining_seconds IS NOT NULL THEN
    NEW.timer_deadline_at := now() + make_interval(secs => greatest(NEW.remaining_seconds, 0));
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS initialize_test_attempt_timer_deadline ON public.test_attempts;
CREATE TRIGGER initialize_test_attempt_timer_deadline
BEFORE INSERT ON public.test_attempts
FOR EACH ROW
EXECUTE FUNCTION public.initialize_test_attempt_timer_deadline();

CREATE OR REPLACE FUNCTION public.get_test_attempt_progress(p_attempt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_attempt public.test_attempts%ROWTYPE;
  v_status text;
  v_remaining integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_attempt
  FROM public.test_attempts
  WHERE id = p_attempt_id AND user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test attempt not found.' USING ERRCODE = 'P0002';
  END IF;

  v_status := lower(coalesce(v_attempt.status, ''));
  IF v_status IN ('completed', 'submitted', 'graded', 'finished') THEN
    v_remaining := 0;
  ELSIF v_status = 'paused' OR v_attempt.timer_deadline_at IS NULL THEN
    v_remaining := greatest(coalesce(v_attempt.remaining_seconds, 0), 0);
  ELSE
    v_remaining := greatest(ceil(extract(epoch FROM (v_attempt.timer_deadline_at - now())))::integer, 0);
  END IF;

  RETURN jsonb_build_object(
    'attempt_id', v_attempt.id,
    'status', v_attempt.status,
    'remaining_seconds', v_remaining,
    'current_question_index', greatest(coalesce(v_attempt.current_question_index, 0), 0),
    'state_json', coalesce(v_attempt.state_json, '{}'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_test_attempt_progress(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_test_attempt_progress(uuid) TO authenticated, service_role;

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
  v_final_state := v_final_state || jsonb_build_object(
    'violationCount', greatest(coalesce(p_violation_count, 0), 0)
  );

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

REVOKE ALL ON FUNCTION public.save_test_attempt_progress(uuid, text, integer, integer, jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_test_attempt_progress(uuid, text, integer, integer, jsonb, integer)
  TO authenticated, service_role;
