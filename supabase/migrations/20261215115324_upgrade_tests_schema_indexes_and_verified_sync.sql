-- 1. Add Testbook-style metadata columns to tests
ALTER TABLE public.tests
  ADD COLUMN IF NOT EXISTS test_type text NOT NULL DEFAULT 'chapter_test',
  ADD COLUMN IF NOT EXISTS cutoff_marks numeric,
  ADD COLUMN IF NOT EXISTS pyq_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 2. Performance indexes for fast test history & question bank queries
CREATE INDEX IF NOT EXISTS idx_test_attempts_user_test_created
  ON public.test_attempts (user_id, test_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_questions_chapter_status
  ON public.questions (chapter_id, status);

-- 3. Backfill email_verified for already-confirmed OTP / OAuth users
UPDATE public.profiles p
SET email_verified = true,
    updated_at = now()
FROM auth.users u
WHERE p.id = u.id
  AND p.email_verified = false
  AND (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL);
