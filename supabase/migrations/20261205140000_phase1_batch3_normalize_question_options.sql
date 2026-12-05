-- ============================================================================
-- Phase 1 - Batch 3 (Step 3A + 3B): Normalize question_options & test_responses
-- ============================================================================

-- 1. Create normalized public.question_options table with stable UUIDs
CREATE TABLE IF NOT EXISTS public.question_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  option_key char(1) NOT NULL CHECK (option_key IN ('A', 'B', 'C', 'D', 'E')),
  display_order smallint NOT NULL CHECK (display_order BETWEEN 1 AND 5),
  body_en text NOT NULL DEFAULT '',
  body_hi text,
  distractor_note_en text,
  distractor_note_hi text,
  is_correct boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (question_id, option_key),
  UNIQUE (question_id, display_order)
);

CREATE INDEX IF NOT EXISTS idx_question_options_question_order
  ON public.question_options (question_id, display_order)
  INCLUDE (option_key, is_correct);

-- 2. Strict RLS Hardening on public.question_options
--    Students (anon & non-admin authenticated) CANNOT query question_options directly
--    via PostgREST, protecting is_correct during live exams.
ALTER TABLE public.question_options ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.question_options FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.question_options TO authenticated, service_role;

DROP POLICY IF EXISTS "Admins can manage question_options" ON public.question_options;
CREATE POLICY "Admins can manage question_options"
  ON public.question_options
  FOR ALL
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

-- 3. Add selected_option_ids uuid[] to public.test_responses (additive, nullable)
ALTER TABLE public.test_responses
  ADD COLUMN IF NOT EXISTS selected_option_ids uuid[];

-- 4. Backfill all existing questions -> public.question_options
INSERT INTO public.question_options (
  question_id,
  option_key,
  display_order,
  body_en,
  body_hi,
  distractor_note_en,
  is_correct
)
SELECT
  q.id AS question_id,
  chr(64 + elem.ord::int)::char(1) AS option_key,
  elem.ord::smallint AS display_order,
  CASE
    WHEN jsonb_typeof(elem.val) = 'object' THEN coalesce(elem.val->>'en', elem.val->>'text', '')
    ELSE trim(both '"' from elem.val::text)
  END AS body_en,
  CASE
    WHEN jsonb_typeof(elem.val) = 'object' THEN coalesce(
      nullif(elem.val->>'hi', ''),
      CASE
        WHEN jsonb_typeof(q.options_hi) = 'array' THEN nullif(
          CASE
            WHEN jsonb_typeof(q.options_hi->(elem.ord::int - 1)) = 'object' THEN q.options_hi->(elem.ord::int - 1)->>'hi'
            ELSE trim(both '"' from (q.options_hi->(elem.ord::int - 1))::text)
          END,
          ''
        )
        ELSE NULL
      END
    )
    ELSE NULL
  END AS body_hi,
  CASE
    WHEN jsonb_typeof(q.option_explanations) = 'object' THEN nullif(q.option_explanations->>chr(64 + elem.ord::int), '')
    ELSE NULL
  END AS distractor_note_en,
  (
    chr(64 + elem.ord::int) = upper(btrim(coalesce(q.correct_answer, '')))
    OR chr(64 + elem.ord::int) = ANY(
      ARRAY(SELECT upper(btrim(x)) FROM unnest(coalesce(q.correct_answers, ARRAY[]::text[])) AS x)
    )
  ) AS is_correct
FROM public.questions AS q
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(q.options) = 'array' THEN q.options ELSE '[]'::jsonb END
) WITH ORDINALITY AS elem(val, ord)
WHERE elem.ord <= 5
ON CONFLICT (question_id, option_key) DO UPDATE
SET
  display_order = EXCLUDED.display_order,
  body_en = EXCLUDED.body_en,
  body_hi = EXCLUDED.body_hi,
  distractor_note_en = EXCLUDED.distractor_note_en,
  is_correct = EXCLUDED.is_correct,
  updated_at = now();

-- 5. Backfill existing public.test_responses.selected_option_ids
UPDATE public.test_responses AS tr
SET selected_option_ids = sub.opt_ids
FROM (
  SELECT
    r.id AS response_id,
    array_agg(qo.id ORDER BY qo.display_order) AS opt_ids
  FROM public.test_responses AS r
  JOIN public.question_options AS qo
    ON qo.question_id = r.question_id
   AND (
     qo.option_key = upper(btrim(coalesce(r.selected_option, '')))
     OR qo.option_key = ANY(
       ARRAY(SELECT upper(btrim(x)) FROM unnest(coalesce(r.selected_answers, ARRAY[]::text[])) AS x)
     )
   )
  GROUP BY r.id
) AS sub
WHERE tr.id = sub.response_id
  AND tr.selected_option_ids IS NULL;

-- 6. Dual-write sync trigger: keep question_options in sync when questions.options changes
--    Uses ON CONFLICT DO UPDATE to preserve existing option UUIDs.
CREATE OR REPLACE FUNCTION public.trg_sync_question_options()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_max_ord smallint := 0;
BEGIN
  IF jsonb_typeof(NEW.options) = 'array' THEN
    INSERT INTO public.question_options (
      question_id,
      option_key,
      display_order,
      body_en,
      body_hi,
      distractor_note_en,
      is_correct
    )
    SELECT
      NEW.id,
      pg_catalog.chr(64 + elem.ord::int)::char(1),
      elem.ord::smallint,
      CASE
        WHEN jsonb_typeof(elem.val) = 'object' THEN coalesce(elem.val->>'en', elem.val->>'text', '')
        ELSE pg_catalog.btrim(elem.val::text, '"')
      END,
      CASE
        WHEN jsonb_typeof(elem.val) = 'object' THEN coalesce(
          nullif(elem.val->>'hi', ''),
          CASE
            WHEN jsonb_typeof(NEW.options_hi) = 'array' THEN nullif(
              CASE
                WHEN jsonb_typeof(NEW.options_hi->(elem.ord::int - 1)) = 'object' THEN NEW.options_hi->(elem.ord::int - 1)->>'hi'
                ELSE pg_catalog.btrim((NEW.options_hi->(elem.ord::int - 1))::text, '"')
              END,
              ''
            )
            ELSE NULL
          END
        )
        ELSE NULL
      END,
      CASE
        WHEN jsonb_typeof(NEW.option_explanations) = 'object' THEN nullif(NEW.option_explanations->>pg_catalog.chr(64 + elem.ord::int), '')
        ELSE NULL
      END,
      (
        pg_catalog.chr(64 + elem.ord::int) = upper(pg_catalog.btrim(coalesce(NEW.correct_answer, '')))
        OR pg_catalog.chr(64 + elem.ord::int) = ANY(
          ARRAY(SELECT upper(pg_catalog.btrim(x)) FROM unnest(coalesce(NEW.correct_answers, ARRAY[]::text[])) AS x)
        )
      )
    FROM jsonb_array_elements(NEW.options) WITH ORDINALITY AS elem(val, ord)
    WHERE elem.ord <= 5
    ON CONFLICT (question_id, option_key) DO UPDATE
    SET
      display_order = EXCLUDED.display_order,
      body_en = EXCLUDED.body_en,
      body_hi = EXCLUDED.body_hi,
      distractor_note_en = EXCLUDED.distractor_note_en,
      is_correct = EXCLUDED.is_correct,
      updated_at = now();

    SELECT least(jsonb_array_length(NEW.options), 5)::smallint INTO v_max_ord;
  END IF;

  DELETE FROM public.question_options
  WHERE question_id = NEW.id
    AND display_order > v_max_ord;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_questions_sync_options ON public.questions;
CREATE TRIGGER trg_questions_sync_options
  AFTER INSERT OR UPDATE OF options, options_hi, correct_answer, correct_answers, option_explanations
  ON public.questions
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_sync_question_options();
