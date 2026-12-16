-- 1) Server-side authoritative grading for Virtual Mini-Tests (Chapter 10-Q sets)
CREATE OR REPLACE FUNCTION public.grade_virtual_mini_test(
  p_chapter_id uuid,
  p_question_ids uuid[],
  p_responses jsonb DEFAULT '[]'::jsonb,
  p_positive_marks numeric DEFAULT 1,
  p_negative_marks numeric DEFAULT 0.25
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'extensions', 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_admin boolean := false;
  v_has_access boolean := false;
  v_pos numeric := coalesce(p_positive_marks, 1);
  v_neg numeric := abs(coalesce(p_negative_marks, 0.25));
  v_solutions jsonb := '[]'::jsonb;
  v_total_questions integer := 0;
  v_attempted_count integer := 0;
  v_correct_count integer := 0;
  v_incorrect_count integer := 0;
  v_score numeric := 0;
  v_max_score numeric := 0;
  v_percentage numeric := 0;
  v_accuracy numeric := 0;
  v_rec record;
  v_selected_opt text;
  v_selected_opt_id uuid;
  v_has_attempt boolean;
  v_is_correct boolean;
  v_marks numeric;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
  END IF;

  IF p_chapter_id IS NULL OR p_question_ids IS NULL OR coalesce(array_length(p_question_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object(
      'score', 0,
      'max_score', 0,
      'total_marks', 0,
      'percentage', 0,
      'accuracy_percentage', 0,
      'total_questions', 0,
      'attempted_count', 0,
      'correct_count', 0,
      'incorrect_count', 0,
      'unattempted_count', 0,
      'solutions', '[]'::jsonb
    );
  END IF;

  v_is_admin := coalesce(public.is_admin_user(), false);
  v_has_access := v_is_admin OR coalesce(public.check_user_access(v_user_id, 'chapter', p_chapter_id::text), false);

  IF NOT v_has_access THEN
    RAISE EXCEPTION 'Access denied for this chapter.' USING ERRCODE = '42501';
  END IF;

  FOR v_rec IN
    WITH req_ids AS (
      SELECT qid, min(ord) AS ord
      FROM unnest(p_question_ids) WITH ORDINALITY AS u(qid, ord)
      GROUP BY qid
    ),
    resp_rows AS (
      SELECT
        (elem->>'question_id')::uuid AS question_id,
        nullif(upper(pg_catalog.btrim(coalesce(elem->>'selected_option', ''))), '') AS selected_option,
        CASE
          WHEN coalesce(elem->>'selected_option_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN (elem->>'selected_option_id')::uuid
          ELSE NULL
        END AS selected_option_id,
        greatest(coalesce((elem->>'time_spent_seconds')::integer, 0), 0) AS time_spent_seconds
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(p_responses) = 'array' THEN p_responses ELSE '[]'::jsonb END
      ) AS elem
      WHERE coalesce(elem->>'question_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    )
    SELECT
      r.ord,
      q.id AS question_id,
      q.question_text,
      q.question_text_hi,
      q.question_type,
      q.subject,
      q.topic,
      q.tags,
      q.ncert_ref,
      q.explanation,
      q.explanation_hi,
      q.distractor_notes,
      q.distractor_notes_hi,
      q.diagram,
      coalesce(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', qo_sub.id,
              'option_key', qo_sub.derived_key,
              'is_correct', qo_sub.derived_correct,
              'en', qo_sub.body_en,
              'hi', qo_sub.body_hi
            ) ORDER BY qo_sub.display_order, qo_sub.id
          )
          FROM (
            SELECT
              qo.id,
              qo.display_order,
              qo.body_en,
              qo.body_hi,
              coalesce(nullif(upper(pg_catalog.btrim(qo.option_key)), ''), chr(64 + (row_number() OVER (ORDER BY qo.display_order, qo.id))::integer)) AS derived_key,
              (
                qo.is_correct IS TRUE
                OR (
                  coalesce(nullif(upper(pg_catalog.btrim(to_jsonb(q)->'correct_answers'->>0)), ''), nullif(upper(pg_catalog.btrim(q.correct_answer)), '')) IS NOT NULL
                  AND coalesce(nullif(upper(pg_catalog.btrim(qo.option_key)), ''), chr(64 + (row_number() OVER (ORDER BY qo.display_order, qo.id))::integer)) =
                      coalesce(nullif(upper(pg_catalog.btrim(to_jsonb(q)->'correct_answers'->>0)), ''), nullif(upper(pg_catalog.btrim(q.correct_answer)), ''))
                )
              ) AS derived_correct
            FROM public.question_options qo
            WHERE qo.question_id = q.id
          ) qo_sub
        ),
        q.options
      ) AS built_options,
      coalesce(
        nullif(upper(pg_catalog.btrim(to_jsonb(q)->'correct_answers'->>0)), ''),
        nullif(upper(pg_catalog.btrim(q.correct_answer)), ''),
        (
          SELECT coalesce(nullif(upper(pg_catalog.btrim(qo2.option_key)), ''), chr(64 + qo2_rn.rn::integer))
          FROM (
            SELECT id, row_number() OVER (ORDER BY display_order, id) AS rn
            FROM public.question_options
            WHERE question_id = q.id
          ) qo2_rn
          JOIN public.question_options qo2 ON qo2.id = qo2_rn.id
          WHERE qo2.is_correct IS TRUE
          ORDER BY qo2_rn.rn
          LIMIT 1
        )
      ) AS resolved_correct_key,
      coalesce(
        (
          SELECT array_agg(qo3.id ORDER BY qo3.display_order, qo3.id)
          FROM (
            SELECT
              qo.id,
              qo.display_order,
              qo.is_correct,
              coalesce(nullif(upper(pg_catalog.btrim(qo.option_key)), ''), chr(64 + (row_number() OVER (ORDER BY qo.display_order, qo.id))::integer)) AS derived_key
            FROM public.question_options qo
            WHERE qo.question_id = q.id
          ) qo3
          WHERE qo3.is_correct IS TRUE
             OR (
               coalesce(nullif(upper(pg_catalog.btrim(to_jsonb(q)->'correct_answers'->>0)), ''), nullif(upper(pg_catalog.btrim(q.correct_answer)), '')) IS NOT NULL
               AND qo3.derived_key = coalesce(nullif(upper(pg_catalog.btrim(to_jsonb(q)->'correct_answers'->>0)), ''), nullif(upper(pg_catalog.btrim(q.correct_answer)), ''))
             )
        ),
        ARRAY[]::uuid[]
      ) AS correct_option_ids,
      rr.selected_option,
      rr.selected_option_id,
      coalesce(rr.time_spent_seconds, 0) AS time_spent_seconds
    FROM req_ids r
    JOIN public.questions q ON q.id = r.qid
    LEFT JOIN resp_rows rr ON rr.question_id = q.id
    WHERE lower(coalesce(q.status, 'published')) = 'published'
      AND (
        q.chapter_id = p_chapter_id
        OR EXISTS (
          SELECT 1
          FROM public.test_questions tq
          JOIN public.tests t ON t.id = tq.test_id
          WHERE tq.question_id = q.id
            AND t.chapter_id = p_chapter_id
            AND lower(coalesce(t.status, '')) IN ('published', 'live', 'available')
        )
      )
    ORDER BY r.ord
  LOOP
    v_total_questions := v_total_questions + 1;
    v_selected_opt := v_rec.selected_option;
    v_selected_opt_id := v_rec.selected_option_id;
    v_has_attempt := (v_selected_opt IS NOT NULL) OR (v_selected_opt_id IS NOT NULL);
    v_is_correct := false;
    v_marks := 0;

    IF v_has_attempt THEN
      v_attempted_count := v_attempted_count + 1;
      IF v_selected_opt_id IS NOT NULL AND coalesce(array_length(v_rec.correct_option_ids, 1), 0) > 0 THEN
        v_is_correct := v_selected_opt_id = ANY(v_rec.correct_option_ids);
      ELSIF v_selected_opt IS NOT NULL AND v_rec.resolved_correct_key IS NOT NULL THEN
        v_is_correct := v_selected_opt = v_rec.resolved_correct_key;
      END IF;

      IF v_is_correct THEN
        v_correct_count := v_correct_count + 1;
        v_marks := v_pos;
      ELSE
        v_incorrect_count := v_incorrect_count + 1;
        v_marks := -v_neg;
      END IF;
      v_score := v_score + v_marks;
    END IF;

    v_solutions := v_solutions || jsonb_build_array(
      jsonb_build_object(
        'question_id', v_rec.question_id,
        'question', jsonb_build_object(
          'id', v_rec.question_id,
          'question_type', v_rec.question_type,
          'question_text', v_rec.question_text,
          'question_text_hi', v_rec.question_text_hi,
          'options', v_rec.built_options,
          'correct_answer', v_rec.resolved_correct_key,
          'subject', v_rec.subject,
          'topic', v_rec.topic,
          'tags', v_rec.tags,
          'ncert_ref', v_rec.ncert_ref,
          'explanation', v_rec.explanation,
          'explanation_hi', v_rec.explanation_hi,
          'distractor_notes', v_rec.distractor_notes,
          'distractor_notes_hi', v_rec.distractor_notes_hi,
          'diagram', v_rec.diagram
        ),
        'student_selected', CASE WHEN v_selected_opt IS NOT NULL THEN jsonb_build_array(v_selected_opt) ELSE '[]'::jsonb END,
        'student_selected_ids', CASE WHEN v_selected_opt_id IS NOT NULL THEN jsonb_build_array(v_selected_opt_id) ELSE '[]'::jsonb END,
        'correct_answer', v_rec.resolved_correct_key,
        'correct_option_ids', to_jsonb(coalesce(v_rec.correct_option_ids, ARRAY[]::uuid[])),
        'is_correct', v_is_correct,
        'marks_obtained', round(v_marks, 2),
        'time_spent_seconds', v_rec.time_spent_seconds
      )
    );
  END LOOP;

  v_max_score := v_total_questions * v_pos;
  v_score := round(v_score, 2);
  IF v_max_score > 0 THEN
    v_percentage := round((v_score / v_max_score) * 100.0, 2);
  END IF;
  IF v_attempted_count > 0 THEN
    v_accuracy := round((v_correct_count * 100.0) / v_attempted_count, 2);
  END IF;

  RETURN jsonb_build_object(
    'score', v_score,
    'max_score', v_max_score,
    'total_marks', v_max_score,
    'percentage', v_percentage,
    'accuracy_percentage', v_accuracy,
    'total_questions', v_total_questions,
    'attempted_count', v_attempted_count,
    'correct_count', v_correct_count,
    'incorrect_count', v_incorrect_count,
    'unattempted_count', greatest(v_total_questions - v_attempted_count, 0),
    'solutions', v_solutions
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.grade_virtual_mini_test(uuid, uuid[], jsonb, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grade_virtual_mini_test(uuid, uuid[], jsonb, numeric, numeric) TO authenticated, service_role;

-- 2) Upgrade get_test_attempt_result_all_test_questions with full option metadata + question_options fallback
CREATE OR REPLACE FUNCTION public.get_test_attempt_result_all_test_questions(p_attempt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'extensions', 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_attempt public.test_attempts%ROWTYPE;
  v_test public.tests%ROWTYPE;
  v_solutions jsonb := '[]'::jsonb;
  v_total_questions integer := 0;
  v_accuracy numeric := 0;
  v_total_attempts integer := 1;
  v_avg_peer_score numeric := 0;
  v_percentile numeric := 100;
  v_score_diff numeric := 0;
  v_is_admin boolean := false;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
  END IF;

  SELECT coalesce(lower(trim(role)) IN ('admin', 'super_admin'), false)
  INTO v_is_admin
  FROM public.profiles
  WHERE id = v_user_id;
  v_is_admin := coalesce(v_is_admin, false);

  SELECT a.* INTO v_attempt
  FROM public.test_attempts AS a
  WHERE a.id = p_attempt_id AND (a.user_id = v_user_id OR v_is_admin);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test attempt not found.' USING ERRCODE = 'P0002';
  END IF;

  IF lower(coalesce(v_attempt.status, '')) NOT IN ('submitted', 'completed', 'graded', 'finished')
     AND NOT v_is_admin THEN
    RAISE EXCEPTION 'Results are available only after the attempt is submitted.' USING ERRCODE = 'P0001';
  END IF;

  SELECT t.* INTO v_test FROM public.tests AS t WHERE t.id = v_attempt.test_id;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'question_id', q.id,
      'question', jsonb_build_object(
        'id', q.id,
        'question_type', q.question_type,
        'question_text', q.question_text,
        'question_text_hi', q.question_text_hi,
        'options', coalesce(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', qo_sub.id,
                'option_key', qo_sub.derived_key,
                'is_correct', qo_sub.derived_correct,
                'en', qo_sub.body_en,
                'hi', qo_sub.body_hi
              ) ORDER BY qo_sub.display_order, qo_sub.id
            )
            FROM (
              SELECT
                qo.id,
                qo.display_order,
                qo.body_en,
                qo.body_hi,
                coalesce(nullif(upper(pg_catalog.btrim(qo.option_key)), ''), chr(64 + (row_number() OVER (ORDER BY qo.display_order, qo.id))::integer)) AS derived_key,
                (
                  qo.is_correct IS TRUE
                  OR (
                    coalesce(nullif(upper(pg_catalog.btrim(to_jsonb(q)->'correct_answers'->>0)), ''), nullif(upper(pg_catalog.btrim(q.correct_answer)), '')) IS NOT NULL
                    AND coalesce(nullif(upper(pg_catalog.btrim(qo.option_key)), ''), chr(64 + (row_number() OVER (ORDER BY qo.display_order, qo.id))::integer)) =
                        coalesce(nullif(upper(pg_catalog.btrim(to_jsonb(q)->'correct_answers'->>0)), ''), nullif(upper(pg_catalog.btrim(q.correct_answer)), ''))
                  )
                ) AS derived_correct
              FROM public.question_options qo
              WHERE qo.question_id = q.id
            ) qo_sub
          ),
          q.options
        ),
        'subject', q.subject,
        'topic', q.topic,
        'tags', q.tags,
        'ncert_ref', q.ncert_ref,
        'explanation', q.explanation,
        'explanation_hi', q.explanation_hi,
        'distractor_notes', q.distractor_notes,
        'distractor_notes_hi', q.distractor_notes_hi,
        'diagram', q.diagram
      ),
      'student_selected', CASE
        WHEN coalesce(cardinality(r.selected_answers), 0) > 0 THEN to_jsonb(r.selected_answers)
        WHEN nullif(r.selected_option, '') IS NOT NULL THEN jsonb_build_array(r.selected_option)
        ELSE '[]'::jsonb
      END,
      'student_selected_ids', CASE
        WHEN coalesce(cardinality(r.selected_option_ids), 0) > 0 THEN to_jsonb(r.selected_option_ids)
        ELSE '[]'::jsonb
      END,
      'correct_answer', coalesce(
        nullif(upper(pg_catalog.btrim(to_jsonb(q)->'correct_answers'->>0)), ''),
        nullif(upper(pg_catalog.btrim(q.correct_answer)), ''),
        (
          SELECT coalesce(nullif(upper(pg_catalog.btrim(qo2.option_key)), ''), chr(64 + qo2_rn.rn::integer))
          FROM (
            SELECT id, row_number() OVER (ORDER BY display_order, id) AS rn
            FROM public.question_options
            WHERE question_id = q.id
          ) qo2_rn
          JOIN public.question_options qo2 ON qo2.id = qo2_rn.id
          WHERE qo2.is_correct IS TRUE
          ORDER BY qo2_rn.rn
          LIMIT 1
        )
      ),
      'correct_option_ids', coalesce(
        (
          SELECT to_jsonb(array_agg(qo3.id ORDER BY qo3.display_order, qo3.id))
          FROM (
            SELECT
              qo.id,
              qo.display_order,
              qo.is_correct,
              coalesce(nullif(upper(pg_catalog.btrim(qo.option_key)), ''), chr(64 + (row_number() OVER (ORDER BY qo.display_order, qo.id))::integer)) AS derived_key
            FROM public.question_options qo
            WHERE qo.question_id = q.id
          ) qo3
          WHERE qo3.is_correct IS TRUE
             OR (
               coalesce(nullif(upper(pg_catalog.btrim(to_jsonb(q)->'correct_answers'->>0)), ''), nullif(upper(pg_catalog.btrim(q.correct_answer)), '')) IS NOT NULL
               AND qo3.derived_key = coalesce(nullif(upper(pg_catalog.btrim(to_jsonb(q)->'correct_answers'->>0)), ''), nullif(upper(pg_catalog.btrim(q.correct_answer)), ''))
             )
        ),
        '[]'::jsonb
      ),
      'is_correct', coalesce(r.is_correct, false),
      'marks_obtained', coalesce(r.marks_obtained, 0),
      'time_spent_seconds', coalesce(r.time_spent_seconds, 0)
    ) ORDER BY tq.display_order, tq.id
  ), '[]'::jsonb)
  INTO v_solutions
  FROM public.test_questions AS tq
  JOIN LATERAL (
    SELECT question.*
    FROM public.questions AS question
    WHERE question.id = tq.question_id OR question.id = tq.id
    ORDER BY CASE WHEN question.id = tq.question_id THEN 0 ELSE 1 END
    LIMIT 1
  ) AS q ON true
  LEFT JOIN LATERAL (
    SELECT response.*
    FROM public.test_responses AS response
    WHERE response.attempt_id = p_attempt_id
      AND (response.question_id = tq.question_id OR response.question_id = tq.id OR response.question_id = q.id)
    LIMIT 1
  ) AS r ON true
  WHERE tq.test_id = v_attempt.test_id
    AND lower(coalesce(q.status, 'published')) = 'published';

  v_total_questions := greatest(
    coalesce(nullif(v_attempt.total_questions, 0), jsonb_array_length(v_solutions)),
    jsonb_array_length(v_solutions)
  );

  IF coalesce(v_attempt.attempted_count, 0) > 0 THEN
    v_accuracy := round(coalesce(v_attempt.correct_count, 0) * 100.0 / v_attempt.attempted_count, 2);
  END IF;

  WITH latest_attempt_per_student AS (
    SELECT DISTINCT ON (a.user_id) a.user_id, coalesce(a.score, 0) AS score
    FROM public.test_attempts AS a
    WHERE a.test_id = v_attempt.test_id
      AND lower(coalesce(a.status, '')) IN ('submitted', 'completed', 'graded', 'finished')
    ORDER BY a.user_id, coalesce(a.submitted_at, a.completed_at, a.created_at) DESC, a.created_at DESC
  ), peers AS (
    SELECT score FROM latest_attempt_per_student WHERE user_id <> v_attempt.user_id
  )
  SELECT count(*)::integer,
         coalesce(round(avg(score)::numeric, 1), coalesce(v_attempt.score, 0)),
         CASE WHEN count(*) > 0
           THEN round((count(*) FILTER (WHERE score <= coalesce(v_attempt.score, 0))::numeric / count(*)::numeric) * 100.0, 1)
           ELSE 100
         END
  INTO v_total_attempts, v_avg_peer_score, v_percentile
  FROM peers;

  v_total_attempts := coalesce(v_total_attempts, 0) + 1;
  v_score_diff := round((coalesce(v_attempt.score, 0) - coalesce(v_avg_peer_score, v_attempt.score))::numeric, 1);

  RETURN jsonb_build_object(
    'attempt_id', v_attempt.id,
    'test_id', v_attempt.test_id,
    'test_title', coalesce(v_test.title, 'Test Result'),
    'score', coalesce(v_attempt.score, 0),
    'total_marks', coalesce(nullif(v_attempt.max_score, 0), v_attempt.total_marks, 0),
    'percentage', coalesce(v_attempt.percentage, 0),
    'accuracy_percentage', v_accuracy,
    'total_questions', v_total_questions,
    'attempted_count', coalesce(v_attempt.attempted_count, 0),
    'correct_count', coalesce(v_attempt.correct_count, 0),
    'incorrect_count', coalesce(v_attempt.incorrect_count, 0),
    'unattempted_count', greatest(v_total_questions - coalesce(v_attempt.attempted_count, 0), 0),
    'skipped_with_e_count', coalesce(v_attempt.skipped_with_e_count, 0),
    'blank_penalty_count', coalesce(v_attempt.blank_penalty_count, 0),
    'time_spent_seconds', coalesce(v_attempt.time_spent_seconds, 0),
    'coins_awarded', coalesce(v_attempt.coins_awarded, 0),
    'peer_stats', jsonb_build_object(
      'total_attempts', v_total_attempts,
      'average_score', v_avg_peer_score,
      'percentile', v_percentile,
      'score_diff', v_score_diff
    ),
    'solutions', v_solutions
  );
END;
$function$;

-- 3) Ensure get_practice_questions supports Full Pass via check_user_access and avoids duplicates across tests
CREATE OR REPLACE FUNCTION public.get_practice_questions(p_chapter_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  WITH base_questions AS (
    SELECT DISTINCT ON (q.id)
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
            ORDER BY qo.display_order, qo.id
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
      AND (
        q.chapter_id = p_chapter_id
        OR (
          t.chapter_id = p_chapter_id
          AND lower(coalesce(t.status, '')) IN ('published', 'live', 'available')
        )
      )
      AND (
        public.is_admin_user()
        OR public.check_user_access(auth.uid(), 'chapter', p_chapter_id::text)
      )
    ORDER BY q.id, coalesce(tq.display_order, 2147483647), q.created_at
  )
  SELECT jsonb_build_object(
    'questions',
    coalesce(jsonb_agg(to_jsonb(bq) ORDER BY bq.display_order, bq.created_at, bq.id), '[]'::jsonb)
  )
  FROM base_questions bq;
$function$;
