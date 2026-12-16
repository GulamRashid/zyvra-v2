-- P0 Fix 1: Add missing exam_id column on public.tests (referenced by check_user_access) and backfill
ALTER TABLE public.tests
  ADD COLUMN IF NOT EXISTS exam_id uuid REFERENCES public.exams(id) ON DELETE SET NULL;

UPDATE public.tests AS t
SET exam_id = COALESCE(
  (SELECT f.exam_id FROM public.chapters c JOIN public.folders f ON f.id = c.folder_id WHERE c.id = t.chapter_id),
  (SELECT f.exam_id FROM public.folders f WHERE f.id = t.folder_id)
)
WHERE t.exam_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_tests_exam_id ON public.tests(exam_id);

-- P0 Fix 2: Recreate get_live_test_questions preserving exact live contract, adding:
--   a) Active-attempt guard so passing a past completed attempt cannot leak solutions during an active re-attempt
--   b) Option E pinning when v_should_shuffle = true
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

REVOKE EXECUTE ON FUNCTION public.trg_sync_question_options() FROM PUBLIC, anon, authenticated;
