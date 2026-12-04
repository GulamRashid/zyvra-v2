import { useCallback, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import useContentCatalog from './useContentCatalog';
import useStudentToolboxData from './useStudentToolboxData';
import { useStudentStats } from '../context/StudentStatsContext';
import { supabase } from '../lib/supabase';
import { computeSyllabusProgress } from '../lib/syllabusProgress';

const SYLLABUS_TESTS_QUERY_KEY = ['syllabus-tests-counts'];

async function fetchSyllabusTestsAndCounts() {
  if (!supabase) {
    return { tests: [], questionCounts: {} };
  }
  const { data: testRows, error: testErr } = await supabase
    .from('tests')
    .select('id, chapter_id, title, slug, pattern, duration_minutes, status, is_free, created_at, updated_at')
    .in('status', ['published', 'live', 'available']);
  if (testErr) throw testErr;

  const safeTests = testRows || [];
  const questionCounts = {};
  if (safeTests.length > 0) {
    const { data: countRows, error: countErr } = await supabase.rpc('get_published_test_question_counts', {
      p_test_ids: safeTests.map((t) => t.id)
    });
    if (countErr) throw countErr;
    if (Array.isArray(countRows)) {
      countRows.forEach((row) => {
        questionCounts[row.test_id] = Number(row.question_count) || 0;
      });
    }
  }
  return { tests: safeTests, questionCounts };
}

export default function useSyllabusProgress() {
  const queryClient = useQueryClient();
  const { exams, folders, chapters, loading: catalogLoading, error: catalogError } = useContentCatalog();
  const { allAttempts, loading: statsLoading } = useStudentStats();
  const [mistakes] = useStudentToolboxData('mistakes', []);

  const {
    data = { tests: [], questionCounts: {} },
    isLoading: testsLoading,
    error: testsQueryError,
    refetch
  } = useQuery({
    queryKey: SYLLABUS_TESTS_QUERY_KEY,
    queryFn: fetchSyllabusTestsAndCounts,
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 30
  });

  useEffect(() => {
    const handleTestSubmitted = () => {
      queryClient.invalidateQueries({ queryKey: SYLLABUS_TESTS_QUERY_KEY });
    };
    window.addEventListener('zyvra:test-submitted', handleTestSubmitted);
    return () => window.removeEventListener('zyvra:test-submitted', handleTestSubmitted);
  }, [queryClient]);

  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);

  const progress = useMemo(() => {
    return computeSyllabusProgress({
      exams,
      folders,
      chapters,
      tests: data.tests,
      questionCounts: data.questionCounts,
      allAttempts,
      mistakes
    });
  }, [exams, folders, chapters, data.tests, data.questionCounts, allAttempts, mistakes]);

  const testsError = testsQueryError ? (testsQueryError.message || 'Unable to load syllabus progress.') : '';

  return {
    ...progress,
    loading: Boolean(catalogLoading || statsLoading || testsLoading),
    error: catalogError || testsError,
    refresh
  };
}
