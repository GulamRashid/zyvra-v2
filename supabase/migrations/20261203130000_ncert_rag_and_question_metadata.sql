-- Migration: Clean legacy test/dummy content, enable pgvector + pg_trgm,
-- create ncert_chunks Hybrid RAG table + RRF search RPC, and add NCERT/verification
-- metadata columns + semantic deduplication RPC to public.questions.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 1. Clean wipe of legacy ungrounded questions, tests, QOTD, and test attempts
DO $$
BEGIN
  IF to_regclass('public.daily_challenge_attempts') IS NOT NULL THEN
    DELETE FROM public.daily_challenge_attempts;
  END IF;
  IF to_regclass('public.daily_challenges') IS NOT NULL THEN
    DELETE FROM public.daily_challenges;
  END IF;
  IF to_regclass('public.student_bookmarks') IS NOT NULL THEN
    DELETE FROM public.student_bookmarks;
  END IF;
  IF to_regclass('public.question_reports') IS NOT NULL THEN
    DELETE FROM public.question_reports;
  END IF;
  IF to_regclass('public.test_attempts') IS NOT NULL THEN
    DELETE FROM public.test_attempts;
  END IF;
  IF to_regclass('public.test_questions') IS NOT NULL THEN
    DELETE FROM public.test_questions;
  END IF;
  IF to_regclass('public.tests') IS NOT NULL THEN
    DELETE FROM public.tests;
  END IF;
  IF to_regclass('public.questions') IS NOT NULL THEN
    DELETE FROM public.questions;
  END IF;
  IF to_regclass('public.chapter_resources') IS NOT NULL THEN
    DELETE FROM public.chapter_resources;
  END IF;
  IF to_regclass('public.chapters') IS NOT NULL THEN
    DELETE FROM public.chapters;
  END IF;
  IF to_regclass('public.folders') IS NOT NULL THEN
    DELETE FROM public.folders;
  END IF;
  IF to_regclass('public.exams') IS NOT NULL THEN
    DELETE FROM public.exams;
  END IF;
END $$;

-- 2. NCERT Chunks table for Hybrid RAG
CREATE TABLE IF NOT EXISTS public.ncert_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chunk_id TEXT NOT NULL UNIQUE,
  class_num INTEGER NOT NULL,
  subject TEXT NOT NULL,
  book_title TEXT NOT NULL,
  book_code TEXT NOT NULL,
  chapter_no INTEGER NOT NULL,
  chapter_title TEXT NOT NULL DEFAULT '',
  is_legacy BOOLEAN NOT NULL DEFAULT FALSE,
  page_no INTEGER NOT NULL DEFAULT 1,
  chunk_index INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL,
  word_count INTEGER NOT NULL DEFAULT 0,
  fts TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(chapter_title, '') || ' ' || content)
  ) STORED,
  embedding halfvec(768),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ncert_chunks_book_chap
  ON public.ncert_chunks (book_code, chapter_no);

CREATE INDEX IF NOT EXISTS idx_ncert_chunks_class_subj
  ON public.ncert_chunks (class_num, subject);

CREATE INDEX IF NOT EXISTS idx_ncert_chunks_fts
  ON public.ncert_chunks USING GIN (fts);

CREATE INDEX IF NOT EXISTS idx_ncert_chunks_embedding_hnsw
  ON public.ncert_chunks USING hnsw (embedding halfvec_cosine_ops)
  WITH (m = 16, ef_construction = 64);

ALTER TABLE public.ncert_chunks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can manage ncert_chunks" ON public.ncert_chunks;
CREATE POLICY "Admins can manage ncert_chunks"
  ON public.ncert_chunks FOR ALL
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

-- 3. Hybrid RAG Search RPC (Vector + FTS with Reciprocal Rank Fusion, k=60)
CREATE OR REPLACE FUNCTION public.search_ncert_chunks(
  query_text TEXT,
  query_embedding halfvec(768),
  filter_class INTEGER DEFAULT NULL,
  filter_subject TEXT DEFAULT NULL,
  exclude_book_code TEXT DEFAULT NULL,
  match_count INTEGER DEFAULT 12
)
RETURNS TABLE (
  chunk_id TEXT,
  class_num INTEGER,
  subject TEXT,
  book_title TEXT,
  book_code TEXT,
  chapter_no INTEGER,
  chapter_title TEXT,
  is_legacy BOOLEAN,
  page_no INTEGER,
  content TEXT,
  rrf_score DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH vector_matches AS (
    SELECT
      c.chunk_id,
      ROW_NUMBER() OVER (ORDER BY c.embedding <=> query_embedding) AS rank_ix
    FROM public.ncert_chunks c
    WHERE c.embedding IS NOT NULL
      AND (filter_class IS NULL OR c.class_num = filter_class)
      AND (filter_subject IS NULL OR c.subject ILIKE '%' || filter_subject || '%')
      AND (exclude_book_code IS NULL OR c.book_code <> exclude_book_code)
    ORDER BY c.embedding <=> query_embedding
    LIMIT 40
  ),
  fts_matches AS (
    SELECT
      c.chunk_id,
      ROW_NUMBER() OVER (ORDER BY ts_rank_cd(c.fts, websearch_to_tsquery('english', query_text)) DESC) AS rank_ix
    FROM public.ncert_chunks c
    WHERE c.fts @@ websearch_to_tsquery('english', query_text)
      AND (filter_class IS NULL OR c.class_num = filter_class)
      AND (filter_subject IS NULL OR c.subject ILIKE '%' || filter_subject || '%')
      AND (exclude_book_code IS NULL OR c.book_code <> exclude_book_code)
    ORDER BY ts_rank_cd(c.fts, websearch_to_tsquery('english', query_text)) DESC
    LIMIT 40
  ),
  fused AS (
    SELECT
      COALESCE(v.chunk_id, f.chunk_id) AS chunk_id,
      COALESCE(1.0 / (60 + v.rank_ix), 0.0) + COALESCE(1.0 / (60 + f.rank_ix), 0.0) AS score
    FROM vector_matches v
    FULL OUTER JOIN fts_matches f ON v.chunk_id = f.chunk_id
  )
  SELECT
    c.chunk_id,
    c.class_num,
    c.subject,
    c.book_title,
    c.book_code,
    c.chapter_no,
    c.chapter_title,
    c.is_legacy,
    c.page_no,
    c.content,
    fused.score AS rrf_score
  FROM fused
  JOIN public.ncert_chunks c ON c.chunk_id = fused.chunk_id
  ORDER BY fused.score DESC
  LIMIT match_count;
$$;

-- 4. Extend public.questions with NCERT grounding, verification metadata, and embedding
ALTER TABLE public.questions
  ADD COLUMN IF NOT EXISTS ncert_ref TEXT,
  ADD COLUMN IF NOT EXISTS cited_chunk_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS bloom_level TEXT,
  ADD COLUMN IF NOT EXISTS diagram JSONB,
  ADD COLUMN IF NOT EXISTS verification_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS embedding halfvec(768);

CREATE INDEX IF NOT EXISTS idx_questions_embedding_hnsw
  ON public.questions USING hnsw (embedding halfvec_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- 5. Semantic Deduplication RPC for Gate 5
CREATE OR REPLACE FUNCTION public.match_similar_questions(
  query_embedding halfvec(768),
  similarity_threshold DOUBLE PRECISION DEFAULT 0.92,
  match_count INTEGER DEFAULT 5
)
RETURNS TABLE (
  id UUID,
  question_text TEXT,
  similarity DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    q.id,
    q.question_text,
    1.0 - (q.embedding <=> query_embedding) AS similarity
  FROM public.questions q
  WHERE q.embedding IS NOT NULL
    AND 1.0 - (q.embedding <=> query_embedding) >= similarity_threshold
  ORDER BY q.embedding <=> query_embedding
  LIMIT match_count;
$$;
