GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role;

ALTER EXTENSION vector SET SCHEMA extensions;
ALTER EXTENSION pg_trgm SET SCHEMA extensions;

ALTER FUNCTION public.search_ncert_chunks(text, extensions.halfvec, integer, text, text, integer)
  SET search_path TO 'public', 'extensions';

ALTER FUNCTION public.match_similar_questions(extensions.halfvec, double precision, integer)
  SET search_path TO 'public', 'extensions';
