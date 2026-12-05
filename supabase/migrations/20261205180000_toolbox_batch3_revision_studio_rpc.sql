-- ============================================================================
-- Toolbox Upgrade - Batch 3: Normalized Active-Recall Revision Studio RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_revision_studio_items(p_limit int DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_limit int := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
  v_items jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  WITH active_exam_questions AS (
    -- Never expose answers/explanations for questions in an active in_progress or paused test
    SELECT DISTINCT tq.question_id
    FROM public.test_attempts ta
    JOIN public.test_questions tq ON tq.test_id = ta.test_id
    WHERE ta.user_id = v_user_id
      AND ta.status IN ('in_progress', 'paused')
  ),
  mistake_rows AS (
    SELECT DISTINCT ON (tr.question_id)
      tr.question_id,
      COALESCE(ta.submitted_at, ta.completed_at, tr.created_at) AS activity_at,
      tr.selected_option AS last_selected_option,
      tr.selected_option_ids AS last_selected_option_ids
    FROM public.test_responses tr
    JOIN public.test_attempts ta ON ta.id = tr.attempt_id
    WHERE ta.user_id = v_user_id
      AND ta.status IN ('completed', 'submitted')
      AND tr.is_correct = false
      AND tr.question_id NOT IN (SELECT question_id FROM active_exam_questions)
    ORDER BY tr.question_id, COALESCE(ta.submitted_at, ta.completed_at, tr.created_at) DESC
  ),
  bookmark_rows AS (
    SELECT DISTINCT ON (sb.item_id)
      sb.item_id AS question_id,
      COALESCE(sb.updated_at, sb.created_at) AS bookmarked_at
    FROM public.student_bookmarks sb
    WHERE sb.user_id = v_user_id
      AND sb.item_type = 'question'
      AND sb.item_id IS NOT NULL
      AND sb.item_id NOT IN (SELECT question_id FROM active_exam_questions)
    ORDER BY sb.item_id, COALESCE(sb.updated_at, sb.created_at) DESC
  ),
  combined AS (
    SELECT
      COALESCE(m.question_id, b.question_id) AS question_id,
      (m.question_id IS NOT NULL) AS is_mistake,
      (b.question_id IS NOT NULL) AS is_bookmark,
      GREATEST(
        COALESCE(m.activity_at, '-infinity'::timestamptz),
        COALESCE(b.bookmarked_at, '-infinity'::timestamptz)
      ) AS sort_at,
      m.last_selected_option,
      m.last_selected_option_ids
    FROM mistake_rows m
    FULL OUTER JOIN bookmark_rows b ON b.question_id = m.question_id
  ),
  limited AS (
    SELECT *
    FROM combined
    ORDER BY sort_at DESC
    LIMIT v_limit
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'question_id', q.id,
        'is_mistake', l.is_mistake,
        'is_bookmark', l.is_bookmark,
        'activity_at', l.sort_at,
        'last_selected_option', l.last_selected_option,
        'last_selected_option_ids', l.last_selected_option_ids,
        'question_text', q.question_text,
        'question_text_hi', q.question_text_hi,
        'explanation', q.explanation,
        'explanation_hi', q.explanation_hi,
        'distractor_notes', q.distractor_notes,
        'distractor_notes_hi', q.distractor_notes_hi,
        'subject', COALESCE(NULLIF(trim(q.subject), ''), NULLIF(trim(c.subject), ''), 'General'),
        'topic', q.topic,
        'chapter_id', q.chapter_id,
        'chapter_title', c.title,
        'difficulty', q.difficulty,
        'correct_answer', q.correct_answer,
        'options', COALESCE(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', qo.id,
                'option_key', qo.option_key,
                'en', qo.body_en,
                'hi', qo.body_hi,
                'is_correct', qo.is_correct,
                'distractor_note_en', qo.distractor_note_en,
                'distractor_note_hi', qo.distractor_note_hi
              )
              ORDER BY qo.display_order ASC
            )
            FROM public.question_options qo
            WHERE qo.question_id = q.id
          ),
          '[]'::jsonb
        )
      )
      ORDER BY l.sort_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM limited l
  JOIN public.questions q ON q.id = l.question_id
  LEFT JOIN public.chapters c ON c.id = q.chapter_id;

  RETURN jsonb_build_object('items', v_items);
END;
$$;

REVOKE ALL ON FUNCTION public.get_revision_studio_items(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_revision_studio_items(int) TO authenticated, service_role;
