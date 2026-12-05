-- ============================================================================
-- Phase 2 - Batch 2C: Anti-Scraping Hardening on Practice Questions
-- ============================================================================

-- 1. Update get_practice_questions(uuid):
--    - Withholds correct_answer, explanation, explanation_hi, distractor_notes
--      for non-admin users (prevents single-request chapter scraping).
--    - Joins public.question_options for stable option UUIDs (without is_correct).
--    - Revokes anon execute so unauthenticated bots cannot call via PostgREST.
CREATE OR REPLACE FUNCTION public.get_practice_questions(p_chapter_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  WITH RECURSIVE folder_tree AS (
    SELECT f.id, f.parent_folder_id, f.price, f.exam_id
    FROM public.chapters c
    JOIN public.folders f ON f.id = c.folder_id
    WHERE c.id = p_chapter_id
    UNION ALL
    SELECT parent.id, parent.parent_folder_id, parent.price, parent.exam_id
    FROM public.folders parent
    JOIN folder_tree child ON child.parent_folder_id = parent.id
  ),
  access_context AS (
    SELECT
      EXISTS (
        SELECT 1
        FROM public.chapters c
        WHERE c.id = p_chapter_id
          AND lower(coalesce(c.access_mode, 'inherit')) IN ('paid-own', 'paid_own')
          AND coalesce(c.price, 0) > 0
      )
      OR EXISTS (
        SELECT 1
        FROM folder_tree
        WHERE coalesce(price, 0) > 0
      )
      OR EXISTS (
        SELECT 1
        FROM public.exams e
        JOIN folder_tree ft ON ft.exam_id = e.id
        WHERE coalesce(e.price, 0) > 0
           OR lower(coalesce(e.access_mode, '')) IN ('paid-own', 'paid_own')
      ) AS access_required
  )
  SELECT jsonb_build_object(
    'questions',
    coalesce(jsonb_agg(to_jsonb(question_rows) ORDER BY question_rows.display_order, question_rows.created_at, question_rows.id), '[]'::jsonb)
  )
  FROM (
    SELECT DISTINCT
      q.id,
      q.question_type,
      q.question_text,
      q.question_text_hi,
      coalesce(
        (
          SELECT jsonb_agg(
            CASE
              WHEN public.is_admin_user() THEN
                jsonb_build_object('id', qo.id, 'option_key', qo.option_key, 'is_correct', qo.is_correct, 'en', qo.body_en, 'hi', qo.body_hi)
              ELSE
                jsonb_build_object('id', qo.id, 'en', qo.body_en, 'hi', qo.body_hi)
            END
            ORDER BY qo.display_order
          )
          FROM public.question_options qo
          WHERE qo.question_id = q.id
        ),
        q.options
      ) AS options,
      CASE WHEN public.is_admin_user() THEN q.correct_answer ELSE NULL END AS correct_answer,
      CASE WHEN public.is_admin_user() THEN q.explanation ELSE NULL END AS explanation,
      CASE WHEN public.is_admin_user() THEN q.explanation_hi ELSE NULL END AS explanation_hi,
      CASE WHEN public.is_admin_user() THEN q.distractor_notes ELSE NULL END AS distractor_notes,
      q.ncert_ref,
      q.subject,
      q.topic,
      q.tags,
      q.difficulty,
      q.created_at,
      coalesce(tq.display_order, 0) AS display_order
    FROM public.questions q
    LEFT JOIN public.test_questions tq ON tq.question_id = q.id
    LEFT JOIN public.tests t ON t.id = tq.test_id
    WHERE q.status = 'published'
      AND coalesce(q.usage_scope, 'both') IN ('practice_only', 'both')
      AND (q.chapter_id = p_chapter_id OR (
        t.chapter_id = p_chapter_id
        AND t.status IN ('published', 'live', 'available')
      ))
      AND (
        public.is_admin_user()
        OR NOT (SELECT access_required FROM access_context)
        OR EXISTS (
          SELECT 1
          FROM public.user_access ua
          WHERE ua.user_id = auth.uid()
            AND coalesce(ua.is_active, false) = true
            AND lower(coalesce(ua.status, 'active')) IN ('active', 'granted', 'lifetime')
            AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
            AND (
              (ua.item_type = 'chapter' AND ua.item_id::text = p_chapter_id::text)
              OR (ua.item_type = 'folder' AND EXISTS (
                SELECT 1 FROM folder_tree ft WHERE ft.id::text = ua.item_id::text
              ))
              OR (ua.item_type = 'exam' AND EXISTS (
                SELECT 1 FROM folder_tree ft WHERE ft.exam_id::text = ua.item_id::text
              ))
            )
        )
      )
  ) AS question_rows;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_practice_questions(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.get_practice_questions(uuid) TO authenticated, service_role;

-- 2. Single-question solution RPC for Practice Mode (revealed only on answer/show-answer)
CREATE OR REPLACE FUNCTION public.get_practice_question_solution(p_question_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_question public.questions%ROWTYPE;
  v_correct_option_id uuid;
  v_has_access boolean := false;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_question
  FROM public.questions
  WHERE id = p_question_id
    AND status = 'published'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Question not found.');
  END IF;

  IF public.is_admin_user() THEN
    v_has_access := true;
  ELSIF v_question.chapter_id IS NOT NULL THEN
    v_has_access := public.user_has_chapter_access(v_user_id, v_question.chapter_id);
  ELSE
    v_has_access := true;
  END IF;

  IF NOT v_has_access THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Access denied for this chapter.');
  END IF;

  SELECT qo.id INTO v_correct_option_id
  FROM public.question_options AS qo
  WHERE qo.question_id = v_question.id AND qo.is_correct = true
  ORDER BY qo.display_order
  LIMIT 1;

  RETURN jsonb_build_object(
    'allowed', true,
    'question_id', v_question.id,
    'correct_answer', v_question.correct_answer,
    'correct_option_id', v_correct_option_id,
    'explanation', v_question.explanation,
    'explanation_hi', v_question.explanation_hi,
    'distractor_notes', v_question.distractor_notes,
    'distractor_notes_hi', v_question.distractor_notes_hi
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_practice_question_solution(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.get_practice_question_solution(uuid) TO authenticated, service_role;
