import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight, BookOpen, ChevronDown, GraduationCap, Layers, Play, Search,
  SlidersHorizontal, Target
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import { formatCount, formatMinutes, formatQuestions } from '../../lib/formatters';


import { useAuth } from '../../context/AuthContext';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import useContentCatalog from '../../hooks/useContentCatalog';
import { prefetchLiveQuiz } from '../../lib/prefetchLiveQuiz';
import useSmoothSwipe from '../../hooks/useSmoothSwipe';
import { getAnsweredQuestionCount } from '../../lib/tests';
import { getPracticeSetChunkCount, normalizeCurriculumTitle } from '../../lib/content';
import { isPyqFolderOrTitle } from '../../lib/syllabusProgress';
import { scoreSearchItem } from '../../lib/smartSearch';

function stripParentheticalSegments(input) {
  let result = '';
  let depth = 0;
  for (const ch of input) {
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')' && depth > 0) {
      depth -= 1;
      if (depth === 0) result += ' ';
    } else if (depth === 0) {
      result += ch;
    }
  }
  return result;
}

function normalizeSubjectFilterName(raw = '') {
  const withoutIndla = String(raw || '').replace(/\bIndla\b/gi, 'India');
  return stripParentheticalSegments(withoutIndla)
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}

function getSubjectIcon(title = '') {
  const t = String(title || '').toLowerCase();
  if (t.includes('history') || t.includes('past') || t.includes('themes')) return '🏛️';
  if (t.includes('geography') || t.includes('earth')) return '🌍';
  if (t.includes('polity') || t.includes('civics') || t.includes('political') || t.includes('constitution')) return '⚖️';
  if (t.includes('economics') || t.includes('economy')) return '📊';
  if (t.includes('sociology')) return '👥';
  if (t.includes('psychology')) return '🧠';
  if (t.includes('social')) return '🗺️';
  if (t.includes('physics')) return '⚛️';
  if (t.includes('chemistry')) return '🧪';
  if (t.includes('biology')) return '🧬';
  if (t.includes('science')) return '🔬';
  if (t.includes('math')) return '📐';
  if (t.includes('english') || t.includes('hindi')) return '📖';
  return '📚';
}

function isComplete(attempt) {
  const status = String(attempt?.status || '').toLowerCase();
  return ['completed', 'submitted', 'graded', 'finished'].includes(status)
    || Boolean(attempt?.completed_at || attempt?.submitted_at || attempt?.finished_at);
}

export default function TestHub() {
  const { user, supabase } = useAuth();
  const { language } = useThemeLanguage();
  const { chapters, folders, exams, loading: catalogLoading } = useContentCatalog();
  const location = useLocation();
  const navigate = useNavigate();

  // Tab State: 'tests' (default unified Test Series) | 'chapters' | 'subjects' | 'custom'
  const [activeTab, setActiveTab] = useState(() => {
    const params = new URLSearchParams(location.search);
    const requested = params.get('tab');
    if (requested === 'mock' || requested === 'tests') return 'tests';
    if (['subjects', 'chapters', 'custom'].includes(requested)) return requested;
    return 'tests';
  });

  useEffect(() => {
    const requestedTab = new URLSearchParams(location.search).get('tab');
    const nextTab = requestedTab === 'mock' ? 'tests' : requestedTab;
    setActiveTab(['subjects', 'chapters', 'tests', 'custom'].includes(nextTab) ? nextTab : 'tests');
  }, [location.search]);

  const [tests, setTests] = useState([]);
  const [questionCounts, setQuestionCounts] = useState({});
  const [chapterPracticeCounts, setChapterPracticeCounts] = useState({});
  const [userAttempts, setUserAttempts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [chapterSearchQuery, setChapterSearchQuery] = useState('');
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState('all');
  const [chapterPage, setChapterPage] = useState(1);
  const [testFilter, setTestFilter] = useState('mocks'); // 'mocks' | 'chapter' | 'all' | 'free' ...
  const [selectedExamId, setSelectedExamId] = useState('all');
  const [selectedClassId, setSelectedClassId] = useState('all');

  const warmQuiz = useCallback(() => {
    prefetchLiveQuiz().catch((error) => console.warn('Unable to prefetch quiz:', error));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const prefetch = () => {
      if (!cancelled) warmQuiz();
    };
    const idleId = typeof window.requestIdleCallback === 'function'
      ? window.requestIdleCallback(prefetch, { timeout: 1500 })
      : window.setTimeout(prefetch, 800);
    return () => {
      cancelled = true;
      if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleId);
      else window.clearTimeout(idleId);
    };
  }, [warmQuiz]);

  // Chapter, Folder & Exam lookup maps
  const examById = useMemo(() => new Map(exams.map((e) => [e.id, e])), [exams]);
  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  const chapterById = useMemo(() => new Map(chapters.map((c) => [c.id, c])), [chapters]);

  // Top-level folders (classes) for selected exam
  const availableClassesForExam = useMemo(() => {
    if (selectedExamId === 'all') return [];
    return folders.filter((f) => f.exam_id === selectedExamId && !(f.parent_folder_id || f.parent_id));
  }, [folders, selectedExamId]);

  // Hierarchy Resolver for Chapter
  const getFolderChain = useCallback((startFolderId) => {
    const chain = [];
    const seen = new Set();
    let curr = startFolderId ? folderById.get(startFolderId) : null;
    while (curr && !seen.has(curr.id)) {
      seen.add(curr.id);
      chain.unshift(curr);
      const parentId = curr.parent_folder_id || curr.parent_id;
      curr = parentId ? folderById.get(parentId) : null;
    }
    return chain;
  }, [folderById]);

  const getChapterHierarchy = useCallback((chapter) => {
    if (!chapter) return { examId: null, classFolderId: null, examTitle: '', classTitle: '', subjectTitle: '', chapterTitle: '', folderPath: '', badge: '' };
    const chain = getFolderChain(chapter.folder_id);
    if (chain.length === 0) return { examId: null, classFolderId: null, examTitle: '', classTitle: '', subjectTitle: chapter.subject || '', chapterTitle: chapter.title || '', folderPath: '', badge: '' };

    const leafFolder = chain[chain.length - 1];
    const rootFolder = chain[0];
    const examId = [...chain].reverse().find((f) => f.exam_id)?.exam_id || null;
    const exam = examId ? examById.get(examId) : null;
    const examName = exam?.title || '';
    const className = rootFolder.title || '';
    const folderPath = chain.map((f) => f.title).filter(Boolean).join(' / ');

    return {
      examId,
      classFolderId: rootFolder.id,
      examTitle: examName,
      classTitle: className,
      subjectTitle: chain.length > 1 ? leafFolder.title : (chapter.subject || ''),
      chapterTitle: chapter.title || '',
      folderPath,
      badge: examName && className ? `${examName} • ${className}` : (examName || className)
    };
  }, [getFolderChain, examById]);

  // Hierarchy Resolver for Test
  const getTestHierarchy = useCallback((test) => {
    if (!test) return { badge: '', examId: null, classFolderId: null, subjectTitle: '', classTitle: '', chapterTitle: '', folderPath: '' };
    if (test.chapter_id) {
      const ch = chapterById.get(test.chapter_id);
      if (ch) return getChapterHierarchy(ch);
    }
    if (test.folder_id) {
      const chain = getFolderChain(test.folder_id);
      if (chain.length > 0) {
        const leafFolder = chain[chain.length - 1];
        const rootFolder = chain[0];
        const examId = [...chain].reverse().find((f) => f.exam_id)?.exam_id || test.exam_id || null;
        const exam = examId ? examById.get(examId) : null;
        const examName = exam?.title || '';
        const className = rootFolder.title || '';
        const folderPath = chain.map((f) => f.title).filter(Boolean).join(' / ');
        return {
          examId,
          classFolderId: rootFolder.id,
          classTitle: className,
          subjectTitle: chain.length > 1 ? leafFolder.title : '',
          chapterTitle: '',
          folderPath,
          badge: examName && className ? `${examName} • ${className}` : (examName || className)
        };
      }
    }
    if (test.exam_id) {
      const exam = examById.get(test.exam_id);
      return {
        examId: test.exam_id,
        classFolderId: null,
        classTitle: '',
        subjectTitle: '',
        chapterTitle: '',
        folderPath: '',
        badge: exam?.title || ''
      };
    }
    return { badge: '', examId: null, classFolderId: null, subjectTitle: '', classTitle: '', chapterTitle: '', folderPath: '' };
  }, [chapterById, getFolderChain, examById, getChapterHierarchy]);


  // Fetch tests and user attempts strictly from Supabase
  const loadTestData = useCallback(async () => {
    if (!supabase) {
      setLoadError('Test services are currently unavailable.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError('');
    try {
      const { data: testRows, error: testError } = await supabase
        .from('tests')
        .select('*')
        .in('status', ['published', 'live', 'available'])
        .order('created_at', { ascending: false });
      if (testError) throw testError;

      setTests(
        (testRows || []).map((t) => ({
          ...t,
          title: normalizeCurriculumTitle(t.title, t)
        }))
      );

      // Students cannot read test_questions directly (it contains protected
      // question links). Ask the count-only RPC instead so a permission error
      // cannot take down the entire Test Hub.
      if (testRows?.length) {
        const { data: countRows, error: countError } = await supabase.rpc('get_published_test_question_counts', {
          p_test_ids: testRows.map((test) => test.id)
        });
        const counts = {};
        if (countError) console.warn('Test question counts are unavailable:', countError.message);
        else (countRows || []).forEach((row) => {
          counts[row.test_id] = Number(row.question_count) || 0;
        });
        setQuestionCounts(counts);
      } else {
        setQuestionCounts({});
      }

      // Fetch published practice question counts per chapter so Practice Sets & Chapter totals stay accurate
      const { data: practiceRows, error: practiceError } = await supabase
        .from('questions')
        .select('chapter_id')
        .eq('status', 'published')
        .in('usage_scope', ['practice_only', 'both']);
      if (!practiceError && Array.isArray(practiceRows)) {
        const pCounts = {};
        practiceRows.forEach((row) => {
          if (row.chapter_id) {
            pCounts[row.chapter_id] = (pCounts[row.chapter_id] || 0) + 1;
          }
        });
        setChapterPracticeCounts(pCounts);
      }

      if (user) {
        const { data: attemptRows, error: attemptError } = await supabase
          .from('test_attempts')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false });
        if (attemptError) throw attemptError;

        if (attemptRows) {
          setUserAttempts(attemptRows);
        }
      }
    } catch (err) {
      if (!user) {
        setLoadError('');
      } else {
        console.error('Failed to load test hub:', err);
        setLoadError('Could not load tests. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  }, [supabase, user]);

  useEffect(() => {
    loadTestData();
  }, [loadTestData]);

  // Map attempts by testId
  const attemptsByTestId = useMemo(() => {
    const map = new Map();
    for (const attempt of userAttempts) {
      if (!map.has(attempt.test_id)) {
        map.set(attempt.test_id, []);
      }
      map.get(attempt.test_id).push(attempt);
    }
    return map;
  }, [userAttempts]);

  // Unique max answered questions per completed test (prevents reattempts/drafts from over-counting progress)
  const maxAnsweredByTestId = useMemo(() => {
    const map = new Map();
    for (const attempt of userAttempts) {
      if (!isComplete(attempt)) continue;
      const answered = getAnsweredQuestionCount(attempt);
      const prev = map.get(attempt.test_id) || 0;
      if (answered > prev) map.set(attempt.test_id, answered);
    }
    return map;
  }, [userAttempts]);

  // Real Subjects mapped from actual database folders (filtered by exam & class if selected)
  const displaySubjects = useMemo(() => {
    if (folders.length === 0) return [];

    const getDescendantIds = (rootId) => {
      const ids = new Set([rootId]);
      let added = true;
      while (added) {
        added = false;
        folders.forEach((f) => {
          const pId = f.parent_folder_id || f.parent_id;
          if (pId && ids.has(pId) && !ids.has(f.id)) {
            ids.add(f.id);
            added = true;
          }
        });
      }
      return ids;
    };

    const relevantFolders = folders.filter((sf) => {
      // Exclude container folders (Classes / parent groupings) that only hold child folders and no direct chapters/tests
      const hasChildren = folders.some((child) => (child.parent_folder_id || child.parent_id) === sf.id);
      const hasDirectContent = chapters.some((c) => c.folder_id === sf.id) || tests.some((t) => t.folder_id === sf.id);
      if (hasChildren && !hasDirectContent) return false;

      const parent = (sf.parent_folder_id || sf.parent_id) ? folderById.get(sf.parent_folder_id || sf.parent_id) : null;
      const rootParent = parent && (parent.parent_folder_id || parent.parent_id)
        ? folderById.get(parent.parent_folder_id || parent.parent_id)
        : null;

      if (selectedExamId !== 'all') {
        const examId = sf.exam_id || parent?.exam_id || rootParent?.exam_id;
        if (examId !== selectedExamId) return false;
      }
      if (selectedClassId !== 'all') {
        const classFolder = rootParent || parent;
        if (sf.id !== selectedClassId && classFolder?.id !== selectedClassId) return false;
      }
      return true;
    });

    return relevantFolders.map((sf) => {
      const parent = (sf.parent_folder_id || sf.parent_id) ? folderById.get(sf.parent_folder_id || sf.parent_id) : null;
      const rootParent = parent && (parent.parent_folder_id || parent.parent_id)
        ? folderById.get(parent.parent_folder_id || parent.parent_id)
        : null;
      const classFolder = rootParent || parent;
      const exam = sf.exam_id
        ? examById.get(sf.exam_id)
        : classFolder?.exam_id
          ? examById.get(classFolder.exam_id)
          : null;
      const badge = classFolder
        ? `${exam?.title ? `${exam.title} • ` : ''}${classFolder.title}`
        : (exam?.title || '');

      const descendantIds = getDescendantIds(sf.id);
      const subjectChapters = chapters
        .filter((c) => descendantIds.has(c.folder_id))
        .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
      const subjectTests = tests.filter((t) => subjectChapters.some((ch) => ch.id === t.chapter_id) || descendantIds.has(t.folder_id));

      // Total questions in this subject folder (timed tests + practice questions)
      const testQCount = subjectTests.reduce((sum, t) => sum + (questionCounts[t.id] ?? (Number(t.question_count) || 0)), 0);
      const practiceQCount = subjectChapters.reduce((sum, c) => sum + (chapterPracticeCounts[c.id] || 0), 0);
      const qCount = (testQCount + practiceQCount)
        || subjectChapters.reduce((sum, c) => sum + (Number(c.question_count) || 0), 0);

      // Solved questions by user in this subject (unique best completed attempt per test, capped by qCount)
      const solvedInSubject = subjectTests.reduce((sum, t) => sum + (maxAnsweredByTestId.get(t.id) || 0), 0);

      const rawProgress = qCount > 0 ? Math.min(100, (solvedInSubject / qCount) * 100) : 0;
      const progress = rawProgress > 0 && rawProgress < 1 ? 1 : Math.round(rawProgress);

      const cleanTitle = String(sf.title || '').replace(/\bIndla\b/g, 'India');
      const uniqueTitle = classFolder && !cleanTitle.toLowerCase().includes(String(classFolder.title || '').toLowerCase())
        ? `${cleanTitle} — ${classFolder.title}`
        : cleanTitle;

      return {
        id: sf.id,
        title: uniqueTitle,
        badge,
        icon: getSubjectIcon(cleanTitle),
        chaptersCount: subjectChapters.length,
        testsCount: subjectTests.length,
        questionsCount: qCount,
        progress,
        folderId: sf.id,
        firstTestId: subjectTests[0]?.id || null,
        firstChapterId: subjectChapters[0]?.id || null
      };
    });
  }, [folders, chapters, tests, questionCounts, chapterPracticeCounts, maxAnsweredByTestId, selectedExamId, selectedClassId, folderById, examById]);

  // Total Solved vs Total Questions Real Ratio
  const totalQuestionsSum = useMemo(() => {
    const testSum = tests.reduce((sum, t) => sum + (questionCounts[t.id] ?? (Number(t.question_count) || 0)), 0);
    const practiceSum = Object.values(chapterPracticeCounts).reduce((sum, cnt) => sum + cnt, 0);
    return (testSum + practiceSum) || chapters.reduce((sum, c) => sum + (Number(c.question_count) || 0), 0);
  }, [tests, questionCounts, chapterPracticeCounts, chapters]);

  const totalQuestionsSolved = useMemo(() => {
    let sum = 0;
    for (const count of maxAnsweredByTestId.values()) sum += count;
    return sum;
  }, [maxAnsweredByTestId]);

  const rawAggregatePct = totalQuestionsSum > 0
    ? Math.min(100, (totalQuestionsSolved / totalQuestionsSum) * 100)
    : 0;
  const aggregateProgressPct = rawAggregatePct > 0 && rawAggregatePct < 1 ? 1 : Math.round(rawAggregatePct);
  const aggregateProgressLabel = rawAggregatePct > 0 && rawAggregatePct < 1
    ? `${rawAggregatePct.toFixed(1)}%`
    : `${Math.round(rawAggregatePct)}%`;

  // Unique canonical subjects for Chapter Practice filter
  const availableSubjects = useMemo(() => {
    const set = new Set();
    chapters.forEach((c) => {
      const h = getChapterHierarchy(c);
      if (selectedExamId !== 'all' && h.examId && h.examId !== selectedExamId) return;
      if (selectedClassId !== 'all' && h.classFolderId && h.classFolderId !== selectedClassId) return;
      const normalized = normalizeSubjectFilterName(h.subjectTitle);
      if (normalized) set.add(normalized);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [chapters, getChapterHierarchy, selectedExamId, selectedClassId]);

  useEffect(() => {
    setChapterPage(1);
  }, [selectedExamId, selectedClassId, selectedSubjectFilter, chapterSearchQuery]);

  // Filtered Chapters strictly from DB (with Exam, Class, Subject, and Search filters)
  const filteredChapters = useMemo(() => {
    return chapters.filter((chapter) => {
      const h = getChapterHierarchy(chapter);
      if (selectedExamId !== 'all' && h.examId && h.examId !== selectedExamId) {
        return false;
      }
      if (selectedClassId !== 'all' && h.classFolderId && h.classFolderId !== selectedClassId) {
        return false;
      }
      if (selectedSubjectFilter !== 'all' && normalizeSubjectFilterName(h.subjectTitle) !== selectedSubjectFilter) {
        return false;
      }
      if (chapterSearchQuery.trim()) {
        const res = scoreSearchItem(chapterSearchQuery, {
          title: chapter.title || '',
          subtitle: [h.examTitle, h.classTitle, h.subjectTitle].filter(Boolean).join(' '),
          keywords: `${chapter.subject || ''} ${h.folderPath || ''}`,
          description: chapter.description || ''
        });
        if (!res.matched) return false;
      }
      return true;
    });
  }, [chapters, getChapterHierarchy, selectedExamId, selectedClassId, selectedSubjectFilter, chapterSearchQuery]);

  const CHAPTERS_PER_PAGE = 15;
  const totalChapterPages = Math.max(1, Math.ceil(filteredChapters.length / CHAPTERS_PER_PAGE));
  const paginatedChapters = useMemo(() => {
    const start = (chapterPage - 1) * CHAPTERS_PER_PAGE;
    return filteredChapters.slice(start, start + CHAPTERS_PER_PAGE);
  }, [filteredChapters, chapterPage]);

  // Base Tests filtered by Exam, Class, and Search (used to compute live category counts)
  const baseFilteredTests = useMemo(() => {
    return tests.filter((test) => {
      const h = getTestHierarchy(test);
      if (selectedExamId !== 'all' && h.examId && h.examId !== selectedExamId) {
        return false;
      }
      if (selectedClassId !== 'all' && h.classFolderId && h.classFolderId !== selectedClassId) {
        return false;
      }
      if (searchQuery.trim()) {
        const res = scoreSearchItem(searchQuery, {
          title: test.title || '',
          subtitle: [h.badge, h.subjectTitle, h.classTitle].filter(Boolean).join(' '),
          keywords: `${test.test_type || ''} ${h.folderPath || ''}`,
          description: test.description || ''
        });
        if (!res.matched) return false;
      }
      return true;
    });
  }, [tests, getTestHierarchy, selectedExamId, selectedClassId, searchQuery]);

  const matchesTestCategory = useCallback((test, categoryKey) => {
    const attempts = attemptsByTestId.get(test.id) || [];
    const hasCompleted = attempts.some(isComplete);
    const hasResumable = attempts.some((a) => !isComplete(a) && (a.state_json || a.answers || a.responses));

    if (categoryKey === 'unattempted') return !hasCompleted && !hasResumable;
    if (categoryKey === 'resume') return hasResumable;
    if (categoryKey === 'completed') return hasCompleted;

    const h = getTestHierarchy(test);
    if (categoryKey === 'mocks') {
      return test.test_type === 'full_mock' || test.test_type === 'sectional_test' || (!test.chapter_id && test.test_type !== 'chapter_test');
    }
    if (categoryKey === 'full_mock') {
      const qCnt = questionCounts[test.id] ?? (Number(test.question_count) || 0);
      return test.test_type === 'full_mock' || (!test.test_type && qCnt >= 50);
    }
    if (categoryKey === 'sectional') return test.test_type === 'sectional_test';
    if (categoryKey === 'free') return Boolean(test.is_free);
    if (categoryKey === 'chapter') return test.test_type === 'chapter_test' || Boolean(test.chapter_id);
    if (categoryKey === 'pyq') {
      return test.test_type === 'pyq' || isPyqFolderOrTitle(test.title) || isPyqFolderOrTitle(h.badge) || isPyqFolderOrTitle(h.folderPath);
    }
    return true;
  }, [attemptsByTestId, getTestHierarchy, questionCounts]);

  const availableTestFilters = useMemo(() => {
    const allCount = baseFilteredTests.length;
    const paidCount = baseFilteredTests.filter((t) => !t.is_free).length;
    const mocksCount = baseFilteredTests.filter((t) => matchesTestCategory(t, 'mocks')).length;
    const defs = [
      { key: 'mocks', en: 'Full & Book Mocks', hi: 'फुल और बुक मॉक', count: mocksCount, alwaysShow: true },
      { key: 'chapter', en: 'Chapter Mini-Tests', hi: 'अध्याय मिनी-टेस्ट', count: baseFilteredTests.filter((t) => matchesTestCategory(t, 'chapter')).length, requireSubset: true },
      { key: 'unattempted', en: 'Pending', hi: 'नए टेस्ट', count: baseFilteredTests.filter((t) => matchesTestCategory(t, 'unattempted')).length, requireSubset: true },
      { key: 'resume', en: 'Resume', hi: 'अधूरे', count: baseFilteredTests.filter((t) => matchesTestCategory(t, 'resume')).length },
      { key: 'completed', en: 'Completed', hi: 'पूर्ण', count: baseFilteredTests.filter((t) => matchesTestCategory(t, 'completed')).length, requireSubset: true },
      { key: 'sectional', en: 'Sectional', hi: 'सेक्शनल', count: baseFilteredTests.filter((t) => matchesTestCategory(t, 'sectional')).length, requireSubset: true },
      { key: 'pyq', en: 'PYQs', hi: 'PYQ', count: baseFilteredTests.filter((t) => matchesTestCategory(t, 'pyq')).length, requireSubset: true },
      { key: 'free', en: 'Free', hi: 'मुफ़्त', count: baseFilteredTests.filter((t) => matchesTestCategory(t, 'free')).length, requireMixedPrice: true },
      { key: 'all', en: 'All', hi: 'सभी', count: allCount, alwaysShow: true }
    ];
    return defs.filter((d) => {
      if (d.alwaysShow) return true;
      if (d.requireMixedPrice && paidCount === 0) return false;
      if (d.requireSubset && d.count >= allCount) return false;
      return d.count > 0;
    });
  }, [baseFilteredTests, matchesTestCategory]);

  // Reset to 'mocks' if active filter becomes empty for current exam/class selection
  useEffect(() => {
    if (testFilter !== 'mocks' && testFilter !== 'all' && !availableTestFilters.some((f) => f.key === testFilter)) {
      setTestFilter('mocks');
    }
  }, [testFilter, availableTestFilters]);

  // Filtered Tests strictly from DB — Full/Book Mocks prioritized above Chapter Mini-Tests
  const filteredTests = useMemo(() => {
    const list = testFilter === 'all'
      ? [...baseFilteredTests]
      : baseFilteredTests.filter((test) => matchesTestCategory(test, testFilter));
    return list.sort((a, b) => {
      const aIsMock = a.test_type === 'full_mock' || (!a.chapter_id && a.test_type !== 'chapter_test') ? 0 : 1;
      const bIsMock = b.test_type === 'full_mock' || (!b.chapter_id && b.test_type !== 'chapter_test') ? 0 : 1;
      return aIsMock - bIsMock;
    });
  }, [baseFilteredTests, matchesTestCategory, testFilter]);

  const testHubTabs = ['tests', 'chapters', 'subjects'];
  const { containerRef: testHubSwipeRef, swipeHandlers: testHubSwipeHandlers } = useSmoothSwipe({
    tabs: testHubTabs,
    activeTab,
    onTabChange: (tab) => navigate(`/tests?tab=${tab}`, { replace: true }),
    ignoreButtons: false,
    maxDrag: 84,
    minDistance: 40,
  });

  const completedTestsCount = useMemo(
    () => tests.filter((t) => (attemptsByTestId.get(t.id) || []).some(isComplete)).length,
    [tests, attemptsByTestId]
  );
  const completionPct = tests.length > 0 ? Math.round((completedTestsCount / tests.length) * 100) : 0;

  return (
    <div className="w-full max-w-4xl min-w-0 mx-auto space-y-3 sm:space-y-4 pb-6 text-slate-800 dark:text-slate-100 relative overflow-x-hidden">
      {/* Compact 1-Row Practice Hub Header with Inline Progress Pill */}
      <div className="pt-1 relative z-10 flex items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <h1 className="text-[20px] sm:text-2xl font-black tracking-tight dark:text-white text-slate-900 leading-tight">
            {language === 'hi' ? 'टेस्ट हब' : 'Practice Hub'}
          </h1>
          <p className="dark:text-slate-400 text-slate-600 text-[12px] sm:text-sm font-medium truncate">
            {language === 'hi'
              ? 'मॉक, मिनी-टेस्ट और अध्याय अभ्यास'
              : 'Mocks, 10-Q mini-tests & chapters'}
          </p>
        </div>

        {!loading && tests.length > 0 && (
          <div className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl dark:bg-slate-900/90 bg-white border dark:border-slate-800 border-slate-200 shadow-2xs shrink-0 mt-0.5">
            <div className="w-12 sm:w-16 h-2 rounded-full bg-slate-300/80 dark:bg-slate-700/80 overflow-hidden">
              <div
                className="h-full rounded-full bg-indigo-600 dark:bg-indigo-400 transition-all duration-300"
                style={{ width: `${completedTestsCount > 0 ? Math.max(8, completionPct) : 0}%` }}
              />
            </div>
            <span className="text-[11px] sm:text-[11.5px] font-extrabold dark:text-slate-200 text-slate-700 tabular-nums whitespace-nowrap">
              {completedTestsCount}/{tests.length} {language === 'hi' ? 'पूर्ण' : 'done'}
            </span>
          </div>
        )}
      </div>

      <div className="space-y-3 sm:space-y-4 relative z-10">
        {!user && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/80 dark:bg-indigo-950/30 px-4 py-3.5 text-sm text-indigo-950 dark:text-indigo-100">
            <div className="space-y-0.5">
              <strong className="block text-sm font-black">
                {language === 'hi' ? 'टेस्ट सीरीज और प्रगति देखने के लिए साइन इन करें' : 'Sign in to access your Test Series & Progress'}
              </strong>
              <span className="text-xs text-indigo-700 dark:text-indigo-300">
                {language === 'hi'
                  ? 'गेस्ट मोड में लाइव टेस्ट और पिछले प्रयास लॉक रहते हैं।'
                  : 'Full mocks, chapter mini-tests, and attempt history require a free Zyvra account.'}
              </span>
            </div>
            <Link
              to="/auth"
              className="shrink-0 min-h-[44px] px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black inline-flex items-center justify-center shadow-xs transition-colors"
            >
              {language === 'hi' ? 'साइन इन करें →' : 'Sign In →'}
            </Link>
          </div>
        )}
        {loadError && user && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-200" role="alert">
            <span>{loadError}</span>
            <button
              type="button"
              className="shrink-0 min-h-[44px] rounded-xl border border-rose-300 px-3 py-1.5 text-xs font-bold hover:bg-rose-100 dark:border-rose-400/40 dark:hover:bg-rose-950/50"
              onClick={loadTestData}
              disabled={loading}
            >
              {loading ? 'Loading…' : 'Try again'}
            </button>
          </div>
        )}
        {/* Compact Exam Selection Strip (Class/Level moved inline beside search to preserve above-the-fold cards) */}
        {exams.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            <button
              type="button"
              onClick={() => { setSelectedExamId('all'); setSelectedClassId('all'); }}
              className={`px-3.5 py-2 rounded-xl text-[12.5px] font-extrabold shrink-0 transition-all active:scale-[0.98] min-h-[44px] ${
                selectedExamId === 'all'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'dark:bg-[#1E293B] bg-white border dark:border-slate-700/60 border-slate-200 dark:text-slate-300 text-slate-700 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {language === 'hi' ? '⭐ सभी परीक्षाएं' : '⭐ All Exams'}
            </button>

            {exams.map((exam) => (
              <button
                key={exam.id}
                type="button"
                onClick={() => { setSelectedExamId(exam.id); setSelectedClassId('all'); }}
                className={`px-3.5 py-2 rounded-xl text-[12.5px] font-extrabold shrink-0 transition-all active:scale-[0.98] min-h-[44px] flex items-center gap-1.5 ${
                  selectedExamId === exam.id
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'dark:bg-[#1E293B] bg-white border dark:border-slate-700/60 border-slate-200 dark:text-slate-300 text-slate-700 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span>{exam.title}</span>
              </button>
            ))}
          </div>
        )}

        {/* Navigation Tabs: Single-Line Clean Tabs */}
        <div role="tablist" aria-label={language === 'hi' ? 'टेस्ट अनुभाग' : 'Test sections'} className="grid grid-cols-3 gap-1 p-1 rounded-2xl dark:bg-[#1E293B]/90 bg-white border dark:border-slate-700/60 border-slate-200 backdrop-blur-md shadow-xs">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'tests'}
            onClick={() => navigate('/tests?tab=tests', { replace: true })}
            className={`py-2 px-1.5 sm:px-3 rounded-xl text-[11.5px] sm:text-sm font-extrabold transition-colors flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] whitespace-nowrap min-w-0 ${
              activeTab === 'tests'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/80'
            }`}
          >
            <Target size={14} className="shrink-0" />
            <span>{language === 'hi' ? 'टेस्ट सीरीज' : 'Test Series'}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'chapters'}
            onClick={() => navigate('/tests?tab=chapters', { replace: true })}
            className={`py-2 px-1.5 sm:px-3 rounded-xl text-[11.5px] sm:text-sm font-extrabold transition-colors flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] whitespace-nowrap min-w-0 ${
              activeTab === 'chapters'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/80'
            }`}
          >
            <BookOpen size={14} className="shrink-0" />
            <span>{language === 'hi' ? 'अध्याय' : 'Chapters'}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'subjects'}
            onClick={() => navigate('/tests?tab=subjects', { replace: true })}
            className={`py-2 px-1.5 sm:px-3 rounded-xl text-[11.5px] sm:text-sm font-extrabold transition-colors flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] whitespace-nowrap min-w-0 ${
              activeTab === 'subjects'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/80'
            }`}
          >
            <Layers size={14} className="shrink-0" />
            <span>{language === 'hi' ? 'विषय' : 'Subjects'}</span>
          </button>
        </div>

        {/* Swipeable Tab Content Pane (Header, Exam Strip & Tab Bar stay stationary) */}
        <div
          ref={testHubSwipeRef}
          className="space-y-3 sm:space-y-4 will-change-transform"
          {...testHubSwipeHandlers}
        >
        {/* ======================================================== */}
        {/* TAB 1: SUBJECTS */}
        {/* ======================================================== */}
        {activeTab === 'subjects' && (
          <div className="space-y-4">
            {/* Overview Hero Card */}
            {exams.length > 0 && (
              <div className="dark:bg-[#1E293B] bg-white border dark:border-slate-700/60 border-slate-200 rounded-2xl p-3.5 sm:p-5 transition-colors">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 sm:gap-3.5">
                    <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                      <GraduationCap size={20} />
                    </div>
                    <div>
                      <h3 className="text-xs sm:text-base font-black dark:text-white text-slate-900 tracking-tight flex items-center gap-1.5 sm:gap-2">
                        <span>{exams[0]?.title} {language === 'hi' ? 'सिलेबस ट्रैक' : 'Syllabus Track'}</span>
                        <span className="text-[11px] uppercase font-bold px-1.5 sm:px-2 py-0.5 rounded-full dark:bg-indigo-500/20 bg-indigo-100 dark:text-indigo-300 text-indigo-800 border dark:border-indigo-400/30 border-indigo-200">
                          {language === 'hi' ? 'सक्रिय' : 'Active'}
                        </span>
                      </h3>
                      <p className="text-[11px] sm:text-xs dark:text-slate-400 text-slate-600 font-medium mt-0.5">
                        {loading || catalogLoading
                          ? (language === 'hi' ? 'लोड हो रहा है...' : 'Loading track details...')
                          : `${displaySubjects.length} ${language === 'hi' ? 'विषय' : 'Subjects'} · ${chapters.length} ${language === 'hi' ? 'अध्याय' : 'Chapters'} · ${tests.length} ${language === 'hi' ? 'टेस्ट' : 'Tests'}`}
                      </p>
                    </div>
                  </div>

                  <Link
                    to={`/explore/${exams[0]?.slug || exams[0]?.id}`}
                    className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 border border-indigo-400/30 text-white font-bold text-xs transition-colors shadow-sm"
                  >
                    <span>{language === 'hi' ? 'सिलेबस देखें' : 'View Syllabus'}</span>
                    <ArrowRight size={13} />
                  </Link>
                </div>

                {/* Progress bar */}
                <div className="mt-3 pt-2.5 border-t dark:border-slate-700/60 border-slate-200">
                  <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold mb-1">
                    <span className="dark:text-slate-300 text-slate-700">{language === 'hi' ? 'सिलेबस प्रगति' : 'Track Completion'}</span>
                    <span className="text-amber-700 dark:text-amber-400 font-bold">
                      {loading || catalogLoading
                        ? '—'
                        : totalQuestionsSum > 0
                          ? (language === 'hi'
                            ? `${totalQuestionsSolved} / ${totalQuestionsSum} हल (${aggregateProgressLabel})`
                            : `${totalQuestionsSolved} / ${totalQuestionsSum} Solved (${aggregateProgressLabel})`)
                          : (language === 'hi' ? `${totalQuestionsSolved} हल` : `${totalQuestionsSolved} Solved`)}
                    </span>
                  </div>
                  <div className="w-full h-1.5 dark:bg-slate-700/60 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 rounded-full transition-colors duration-700"
                      style={{ width: `${aggregateProgressPct}%` }}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Subject Cards Grid (Strictly from Real DB Folders) */}
            {(catalogLoading || loading) ? (
              <LoadingSkeleton variant="cards" count={4} />
            ) : displaySubjects.length === 0 ? (
              <div className="p-8 text-center text-sm dark:text-slate-400 text-slate-500 dark:bg-[#1E293B] bg-white rounded-3xl border dark:border-slate-700/60 border-slate-200">
                <p>No subjects are available yet. Check back soon to start practicing.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {displaySubjects.map((subject) => {
                  const titleLower = String(subject.title || '').toLowerCase();
                  const accentBorder = titleLower.includes('science') && !titleLower.includes('social')
                    ? 'border-l-4 border-l-emerald-500'
                    : titleLower.includes('social') || titleLower.includes('history')
                      ? 'border-l-4 border-l-amber-500'
                      : titleLower.includes('math')
                        ? 'border-l-4 border-l-indigo-500'
                        : titleLower.includes('geo')
                          ? 'border-l-4 border-l-cyan-500'
                          : 'border-l-4 border-l-purple-500';
                  return (
                  <div
                    key={subject.id}
                    className={`p-3.5 sm:p-4.5 rounded-2xl dark:bg-[#1E293B] bg-white border dark:border-slate-700/60 border-slate-200 ${accentBorder} flex flex-col justify-between space-y-2.5 transition-colors hover:border-indigo-500 shadow-sm`}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                          <span className="text-lg sm:text-xl leading-none shrink-0">{subject.icon}</span>
                          {subject.badge && (
                            <span className="inline-block px-2 py-0.5 rounded text-[11px] font-black uppercase tracking-wider bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30">
                              {subject.badge}
                            </span>
                          )}
                        </div>
                        <h4 className="text-xs sm:text-sm font-black dark:text-white text-slate-900 leading-snug line-clamp-2">{String(subject.title || '').replace(/\bIndla\b/g, 'India')}</h4>
                        <span className="text-xs dark:text-slate-400 text-slate-600 block mt-0.5">
                          {subject.questionsCount === 0
                            ? (subject.chaptersCount > 0
                              ? `${subject.chaptersCount} ${language === 'hi' ? 'अध्याय · जल्द उपलब्ध' : 'Chapters · Coming Soon'}`
                              : (language === 'hi' ? 'जल्द उपलब्ध' : 'Coming Soon'))
                            : `${subject.chaptersCount} ${language === 'hi' ? 'अध्याय' : 'Chapters'} · ${formatQuestions(subject.questionsCount, language)}`}
                        </span>
                      </div>

                      {/* Open Subject Chapters Action only when real questions exist */}
                      {subject.questionsCount > 0 && (subject.folderId || subject.firstChapterId) ? (
                        <Link
                          to={subject.folderId ? `/folder/${subject.folderId}` : `/chapter/${subject.firstChapterId}`}
                          className="min-w-[44px] min-h-[44px] w-[44px] h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 border border-indigo-400/30 text-white flex items-center justify-center transition-colors shrink-0 shadow-xs"
                          title={language === 'hi' ? 'अध्याय सूची खोलें' : 'Browse Chapters'}
                          aria-label={language === 'hi' ? `${subject.title} अध्याय खोलें` : `Browse ${subject.title} chapters`}
                        >
                          <Play size={15} fill="currentColor" className="ml-0.5 text-white" />
                        </Link>
                      ) : (
                        <span className="px-2.5 py-1 rounded-full text-[11px] font-black uppercase tracking-wider border border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400 shrink-0">
                          {language === 'hi' ? 'जल्द उपलब्ध' : 'Coming Soon'}
                        </span>
                      )}
                    </div>

                    {/* Progress Bar only for active subjects */}
                    {subject.questionsCount > 0 ? (
                      <div>
                        <div className="flex items-center justify-between text-[11px] sm:text-xs font-bold dark:text-slate-300 text-slate-700 mb-1">
                          <span>{language === 'hi' ? 'हल किए गए' : 'Solved'}</span>
                          <span className="text-amber-700 dark:text-amber-400">{subject.progress}%</span>
                        </div>
                        <div className="w-full h-1.5 dark:bg-slate-700/60 bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-emerald-500 rounded-full transition-colors duration-500"
                            style={{ width: `${subject.progress}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                        {language === 'hi' ? 'टेस्ट और प्रश्न जल्द जोड़े जाएंगे।' : 'Tests and questions are being added.'}
                      </p>
                    )}
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 2: CHAPTERS (Strictly from Real DB Chapters) */}
        {/* ======================================================== */}
        {activeTab === 'chapters' && (
          <div className="space-y-3">
            {/* Search & Subject Filter for Chapters */}
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-3 dark:text-slate-400 text-slate-400" />
                    <input
                      id="testhub-chapter-search"
                      name="chapterSearch"
                      type="text"
                      aria-label="Search chapters"
                  placeholder={language === 'hi' ? 'अध्याय, विषय या कक्षा खोजें (उदा. Science, Class 6)...' : 'Search chapters, subjects or classes...'}
                  value={chapterSearchQuery}
                  onChange={(e) => setChapterSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 rounded-xl dark:bg-slate-900 bg-white border dark:border-slate-700/60 border-slate-300 dark:text-white text-slate-900 text-xs placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 min-h-[44px]"
                />
              </div>
              {availableSubjects.length > 0 && (
                <div className="relative">
                  <select
                    id="testhub-subject-filter"
                    name="subjectFilter"
                    aria-label="Filter chapters by subject"
                    value={selectedSubjectFilter}
                    onChange={(e) => setSelectedSubjectFilter(e.target.value)}
                    className="w-full appearance-none pl-3.5 pr-9 py-2 rounded-xl dark:bg-slate-900 bg-white border dark:border-slate-700/60 border-slate-300 dark:text-white text-slate-900 text-xs font-bold min-h-[44px] focus:outline-none focus:border-indigo-500"
                  >
                    <option value="all">{language === 'hi' ? 'सभी विषय' : 'All Subjects'}</option>
                    {availableSubjects.map((subj) => (
                      <option key={subj} value={subj}>{subj}</option>
                    ))}
                  </select>
                  <ChevronDown size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                </div>
              )}
            </div>

            {(catalogLoading || loading) ? (
              <LoadingSkeleton variant="cards" count={4} />
            ) : filteredChapters.length === 0 ? (
              <div className="p-8 text-center text-sm dark:text-slate-400 text-slate-500 dark:bg-[#1E293B] bg-white rounded-3xl border dark:border-slate-700/60 border-slate-200">
                <p>{language === 'hi' ? 'कोई अध्याय नहीं मिला। कृपया फ़िल्टर बदलें।' : 'No chapters match your selection. Try clearing filters.'}</p>
              </div>
            ) : (
              <>
                {paginatedChapters.map((chapter) => {
                  const hInfo = getChapterHierarchy(chapter);
                  const chTests = tests.filter((t) => t.chapter_id === chapter.id);
                  const chTestQCount = chTests.reduce((sum, t) => sum + (questionCounts[t.id] ?? (Number(t.question_count) || 0)), 0);
                  const chPracticeQCount = chapterPracticeCounts[chapter.id] || 0;
                  const chPracticeSets = getPracticeSetChunkCount(chPracticeQCount, 10);
                  const chQCount = (chTestQCount + chPracticeQCount) || (Number(chapter.question_count) || 0);
                  const chDuration = chTests[0]?.duration_minutes || chapter.estimated_study_time_minutes || 30;
                  const chSolved = chTests.reduce((sum, t) => sum + (maxAnsweredByTestId.get(t.id) || 0), 0);
                  const chPct = chQCount > 0 ? Math.min(100, Math.round((chSolved / chQCount) * 100)) : 0;

                  return (
                    <div
                      key={chapter.id}
                      className="p-3.5 rounded-2xl dark:bg-[#1E293B]/80 bg-white border dark:border-slate-700/60 border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 hover:border-indigo-500 transition-colors shadow-sm"
                    >
                      <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                        <div className="w-10 h-10 rounded-xl dark:bg-indigo-500/10 bg-indigo-50 border dark:border-indigo-500/20 border-indigo-200 flex items-center justify-center text-indigo-500 dark:text-indigo-400 shrink-0 mt-0.5 sm:mt-0">
                          <BookOpen size={18} />
                        </div>
                        <div className="min-w-0 flex-1">
                          {/* Clear Hierarchy Badge (Exam • Class) */}
                          <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                            {hInfo.badge && (
                              <span className="px-2 py-0.5 rounded text-[11px] font-black uppercase tracking-wider bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 max-w-full break-words leading-tight">
                                {hInfo.badge}
                              </span>
                            )}
                            {hInfo.subjectTitle && (
                              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate">
                                {String(hInfo.subjectTitle).replace(/\bIndla\b/g, 'India')}
                              </span>
                            )}
                          </div>
                          <h4 className="text-[13.5px] sm:text-sm font-bold dark:text-white text-slate-900 line-clamp-2 leading-snug">
                            {String(chapter.title || '').replace(/\bIndla\b/g, 'India')}
                          </h4>
                          <div className="text-[11px] dark:text-slate-400 text-slate-500 mt-0.5 flex items-center gap-2 flex-wrap">
                            {chQCount > 0 || chTests.length > 0 ? (
                              <>
                                <span>⏱️ {formatMinutes(chDuration, language)}</span>
                                <span>• {formatQuestions(chQCount, language)}</span>
                                {chTests.length > 0 && (
                                  <span>• {chTests.length} {language === 'hi' ? 'टेस्ट' : (chTests.length === 1 ? 'Test' : 'Tests')}</span>
                                )}
                                {chPracticeSets > 0 && (
                                  <span>• {chPracticeSets} {language === 'hi' ? 'अभ्यास सेट' : (chPracticeSets === 1 ? 'Practice Set' : 'Practice Sets')}</span>
                                )}
                              </>
                            ) : (
                              <span>{language === 'hi' ? 'सामग्री जल्द उपलब्ध होगी' : 'Content coming soon'}</span>
                            )}
                          </div>
                          {(chQCount > 0 || chTests.length > 0) && (
                            <div className="mt-1.5 flex items-center gap-2">
                              <div className="w-full max-w-[180px] h-1.5 dark:bg-slate-700/60 bg-slate-200 rounded-full overflow-hidden">
                                <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${chPct}%` }} />
                              </div>
                              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">{chPct}%</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {chQCount > 0 || chTests.length > 0 ? (
                        <Link
                          to={`/chapter/${chapter.id}`}
                          className="px-3.5 py-1.5 rounded-xl dark:bg-indigo-500/20 bg-indigo-100 hover:bg-indigo-200 dark:hover:bg-indigo-500/30 border dark:border-indigo-400/40 border-indigo-300 dark:text-indigo-300 text-indigo-800 font-bold text-xs shrink-0 transition-colors min-h-[44px] flex items-center justify-center text-center"
                        >
                          {language === 'hi' ? 'अध्याय खोलें' : 'Open Chapter'}
                        </Link>
                      ) : (
                        <span className="px-3 py-1.5 rounded-full border border-slate-300 dark:border-slate-700 text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 shrink-0">
                          {language === 'hi' ? 'जल्द उपलब्ध' : 'Coming Soon'}
                        </span>
                      )}
                    </div>
                  );
                })}

                {totalChapterPages > 1 && (
                  <div className="flex items-center justify-between pt-2 text-xs font-bold">
                    <button
                      type="button"
                      disabled={chapterPage <= 1}
                      onClick={() => setChapterPage((p) => Math.max(1, p - 1))}
                      className="px-3.5 py-2 rounded-xl border dark:border-slate-700 border-slate-300 disabled:opacity-40 min-h-[44px]"
                    >
                      Previous
                    </button>
                    <span className="text-slate-500 dark:text-slate-400">
                      Page {chapterPage} of {totalChapterPages} ({formatCount(filteredChapters.length, 'chapter')})
                    </span>
                    <button
                      type="button"
                      disabled={chapterPage >= totalChapterPages}
                      onClick={() => setChapterPage((p) => Math.min(totalChapterPages, p + 1))}
                      className="px-3.5 py-2 rounded-xl border dark:border-slate-700 border-slate-300 disabled:opacity-40 min-h-[44px]"
                    >
                      Next
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 3: TESTS (Strictly from Real DB Tests) */}
        {/* ======================================================== */}
        {activeTab === 'tests' && (
          <div className="space-y-3">
            {/* Compact Search + Optional Class/Level Dropdown */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="relative flex-1">
                <Search size={15} className="absolute left-3.5 top-3.5 text-slate-400" />
                    <input
                      id="testhub-test-search"
                      name="testSearch"
                      type="text"
                      aria-label={language === 'hi' ? 'टेस्ट या अध्याय खोजें' : 'Search tests or chapters'}
                  placeholder={language === 'hi' ? 'टेस्ट, विषय या अध्याय खोजें...' : 'Search tests, subjects or chapters...'}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-10 pr-3 py-2 rounded-xl dark:bg-slate-900 bg-white border dark:border-slate-700/60 border-slate-300 dark:text-white text-slate-900 text-[13px] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 min-h-[44px]"
                />
              </div>

              {availableClassesForExam.length > 0 && (
                <div className="relative sm:w-48">
                  <select
                    id="testhub-class-filter"
                    name="classFilter"
                    aria-label={language === 'hi' ? 'कक्षा या स्तर चुनें' : 'Filter by class or level'}
                    value={selectedClassId}
                    onChange={(e) => setSelectedClassId(e.target.value)}
                    className="w-full appearance-none pl-3.5 pr-9 py-2 rounded-xl dark:bg-slate-900 bg-white border dark:border-slate-700/60 border-slate-300 dark:text-white text-slate-900 text-[13px] font-bold min-h-[44px] focus:outline-none focus:border-indigo-500"
                  >
                    <option value="all">{language === 'hi' ? 'सभी कक्षा / स्तर' : 'All Classes / Levels'}</option>
                    {availableClassesForExam.map((cls) => (
                      <option key={cls.id} value={cls.id}>{cls.title}</option>
                    ))}
                  </select>
                  <ChevronDown size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                </div>
              )}
            </div>

            {/* Smart Dynamic Filter Chips (only non-empty categories shown) */}
            {availableTestFilters.length > 1 && (
              <div className="relative">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 pr-8 no-scrollbar scroll-smooth">
                  {availableTestFilters.map(({ key, en, hi, count }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTestFilter(key)}
                      className={`shrink-0 min-w-[48px] px-3.5 py-1.5 rounded-xl text-[12px] font-bold whitespace-nowrap transition-colors min-h-[44px] inline-flex items-center gap-1.5 ${
                        testFilter === key
                          ? 'bg-indigo-600 hover:bg-indigo-500 border border-indigo-400/30 text-white shadow-xs'
                          : 'dark:bg-slate-800 bg-white border dark:border-slate-700/60 border-slate-300 dark:text-slate-300 text-slate-700 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <span>{language === 'hi' ? hi : en}</span>
                      <span className={`text-[11px] font-extrabold tabular-nums ${testFilter === key ? 'text-indigo-100' : 'text-slate-600 dark:text-slate-300'}`}>
                        {count}
                      </span>
                    </button>
                  ))}
                </div>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-[#F8FAFC] dark:from-[#0B1120] to-transparent"
                />
              </div>
            )}

            {loading ? (
              <LoadingSkeleton variant="cards" count={3} />
            ) : filteredTests.length === 0 ? (
              <div className="p-6 sm:p-8 text-center space-y-3 dark:bg-[#1E293B]/60 bg-white rounded-2xl border dark:border-slate-700/60 border-slate-200">
                <p className="text-sm font-bold dark:text-slate-200 text-slate-800">
                  {testFilter === 'mocks'
                    ? (language === 'hi' ? 'फुल बुक और क्लास मॉक टेस्ट जल्द आ रहे हैं!' : 'Full Book & Class Mock Tests are coming soon!')
                    : (language === 'hi' ? 'इस फ़िल्टर के लिए कोई टेस्ट नहीं मिला।' : 'No tests match these filters.')}
                </p>
                <p className="text-xs dark:text-slate-400 text-slate-500 max-w-md mx-auto">
                  {testFilter === 'mocks'
                    ? (language === 'hi'
                        ? 'तब तक आप Chapters टैब में 10-10 प्रश्नों के टेस्टबुक-स्टाइल Chapter Mini-Tests का अभ्यास कर सकते हैं।'
                        : 'Meanwhile, practice 10-question Testbook-style Chapter Mini-Tests inside the Chapters tab.')
                    : (language === 'hi' ? 'फ़िल्टर बदलें या बाद में देखें।' : 'Try clearing a filter or check back later.')}
                </p>
                {testFilter === 'mocks' && (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => navigate('/tests?tab=chapters', { replace: true })}
                      className="px-4 py-2 min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors"
                    >
                      {language === 'hi' ? 'Chapters खोलें' : 'Open Chapters'}
                    </button>
                    {baseFilteredTests.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setTestFilter('chapter')}
                        className="px-4 py-2 min-h-[44px] rounded-xl border dark:border-slate-600 border-slate-300 dark:text-slate-200 text-slate-700 text-xs font-bold hover:border-indigo-500 transition-colors"
                      >
                        {language === 'hi' ? `Chapter Mini-Tests देखें (${baseFilteredTests.length})` : `View Mini-Tests (${baseFilteredTests.length})`}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredTests.map((test) => {
                  const attempts = attemptsByTestId.get(test.id) || [];
                  const resumableAttempt = attempts.find((attempt) => (
                    !isComplete(attempt)
                    && (attempt.state_json || attempt.answers || attempt.responses)
                  ));
                  const completedAttemptsList = attempts.filter(isComplete);
                  const completedAttempt = completedAttemptsList[0];
                  const qCount = questionCounts[test.id] ?? (Number(test.question_count) || 0);
                  const hInfo = getTestHierarchy(test);
                  const maxMarks = (qCount > 0 ? qCount : (Number(completedAttempt?.total_questions) || 10)) * (Number(test.positive_marks) || 1);
                  const cutoffMarks = Number(test.cutoff_marks) > 0 ? Number(test.cutoff_marks) : Math.round(maxMarks * 0.6 * 100) / 100;
                  const scoreNum = completedAttempt ? Number(completedAttempt.score ?? 0) : 0;
                  const aboveCutoff = completedAttempt ? scoreNum >= cutoffMarks : false;
                  const scoreFillPct = completedAttempt && maxMarks > 0
                    ? Math.max(4, Math.min(100, Math.round((scoreNum / maxMarks) * 100)))
                    : 0;
                  const typeLabel = test.test_type === 'full_mock'
                    ? (language === 'hi' ? 'फुल मॉक' : 'Full Mock')
                    : test.test_type === 'pyq'
                    ? 'PYQ'
                    : test.test_type === 'sectional_test'
                    ? (language === 'hi' ? 'सेक्शनल' : 'Sectional')
                    : (test.chapter_id || test.test_type === 'chapter_test')
                    ? (language === 'hi' ? 'मिनी-टेस्ट' : 'Mini-Test')
                    : (language === 'hi' ? 'मॉक टेस्ट' : 'Mock Test');
                  const cleanSubject = String(hInfo.subjectTitle || '').replace(/\bIndla\b/g, 'India');
                  const cleanTitle = String(test.title || hInfo.chapterTitle || 'Test').replace(/\bIndla\b/g, 'India');
                  const contextMeta = [hInfo.classTitle, cleanSubject].filter(Boolean).join(' • ');

                  return (
                    <div
                      key={test.id}
                      className={`relative overflow-hidden p-3.5 sm:p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 transition-colors shadow-sm ${
                        completedAttempt
                          ? aboveCutoff
                            ? 'dark:bg-emerald-950/20 bg-emerald-50/40 dark:border-emerald-500/30 border-emerald-200 hover:border-emerald-500/50'
                            : 'dark:bg-rose-950/15 bg-rose-50/35 dark:border-rose-500/25 border-rose-200 hover:border-rose-500/45'
                          : 'dark:bg-[#1E293B] bg-white dark:border-slate-700/60 border-slate-200 hover:border-indigo-500'
                      }`}
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(contextMeta || hInfo.badge) && (
                            <span className="inline-block px-2 py-0.5 rounded text-[11px] font-black uppercase tracking-wider bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 max-w-full truncate">
                              {contextMeta || hInfo.badge}
                            </span>
                          )}
                          <span className="inline-block px-2 py-0.5 rounded text-[11px] font-black uppercase tracking-wider border bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30">
                            {typeLabel}
                          </span>
                          {test.is_free ? (
                            <span className="px-2 py-0.5 rounded text-[11px] font-black dark:bg-emerald-500/20 bg-emerald-100 dark:text-emerald-300 text-emerald-700 border dark:border-emerald-500/30 border-emerald-300">
                              {language === 'hi' ? 'मुफ़्त' : 'FREE'}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-[11px] font-black bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                              {(() => {
                                const chPrice = test.chapter_id ? Number(chapterById.get(test.chapter_id)?.price) : 0;
                                const folderPrice = test.folder_id ? Number(folderById.get(test.folder_id)?.price) : 0;
                                const examPrice = hInfo.examId ? Number(examById.get(hInfo.examId)?.price) : 0;
                                const resolvedPrice = chPrice > 0 ? chPrice : folderPrice > 0 ? folderPrice : examPrice > 0 ? examPrice : 0;
                                return resolvedPrice > 0 ? `₹${resolvedPrice}` : (language === 'hi' ? 'प्रीमियम' : 'PRO');
                              })()}
                            </span>
                          )}
                          {completedAttemptsList.length > 1 && (
                            <span className="inline-block px-2 py-0.5 rounded text-[11px] font-bold bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                              {completedAttemptsList.length} {language === 'hi' ? 'प्रयास' : 'Attempts'}
                            </span>
                          )}
                        </div>
                        <h4 className="text-[14px] sm:text-[15px] font-extrabold dark:text-white text-slate-900 leading-snug line-clamp-2">
                          {cleanTitle}
                        </h4>
                        <div className="flex items-center gap-2 text-xs dark:text-slate-400 text-slate-600 flex-wrap">
                          <span>⏱️ {formatMinutes(test.duration_minutes || 60, language)}</span>
                          <span>•</span>
                          <span>❓ {qCount > 0 ? formatQuestions(qCount, language) : (language === 'hi' ? 'प्रश्न संख्या उपलब्ध नहीं' : 'Question count unavailable')}</span>
                          {completedAttempt && (
                            <>
                              <span>•</span>
                              <span className={`font-bold ${aboveCutoff ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                {language === 'hi' ? 'स्कोर' : 'Score'}: {completedAttempt.score}/{maxMarks}
                              </span>
                              <span className="text-[11px] text-slate-400">
                                ({language === 'hi' ? 'कटऑफ' : 'Cutoff'}: {cutoffMarks})
                              </span>
                            </>
                          )}
                        </div>
                        {test.coin_reward_enabled && (
                          <p className="text-xs text-amber-700 dark:text-amber-300">
                            {language === 'hi' ? '🪙 टेस्ट पूरा करने पर कॉइन रिवार्ड्स उपलब्ध हैं' : '🪙 Rewards enabled for qualifying attempts.'}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 flex-wrap shrink-0">
                        {completedAttempt && !resumableAttempt ? (
                          <>
                            <Link
                              to={`/quiz/result/${completedAttempt.id}?tab=solutions`}
                              className="px-3 py-2 rounded-xl dark:bg-slate-800 bg-white border dark:border-slate-700 border-slate-300 dark:text-slate-200 text-slate-700 text-xs font-bold hover:border-indigo-500 transition-colors min-h-[44px] inline-flex items-center"
                            >
                              {language === 'hi' ? 'समाधान' : 'Solution'}
                            </Link>
                            <Link
                              to={`/quiz/result/${completedAttempt.id}`}
                              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors min-h-[44px] inline-flex items-center shadow-xs"
                            >
                              {language === 'hi' ? 'विश्लेषण' : 'Analysis'}
                            </Link>
                            <Link
                              to={`/quiz/${test.id}?reattempt=1`}
                              onMouseEnter={warmQuiz}
                              onTouchStart={warmQuiz}
                              className="px-3.5 py-2 rounded-xl text-xs font-bold border border-indigo-500/35 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 transition-colors min-h-[44px] inline-flex items-center"
                            >
                              {language === 'hi' ? 'पुनः दें →' : 'Reattempt →'}
                            </Link>
                          </>
                        ) : (
                          <Link
                            to={`/quiz/${test.id}`}
                            className={`px-4 py-2 rounded-xl text-sm font-black transition-colors flex items-center gap-1.5 min-h-[44px] ${
                              resumableAttempt
                                ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-xs'
                                : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-xs'
                            }`}
                            onMouseEnter={warmQuiz}
                            onTouchStart={warmQuiz}
                          >
                            <Play size={13} fill="currentColor" />
                            <span>
                              {resumableAttempt
                                ? (language === 'hi' ? 'जारी रखें' : 'Resume Test')
                                : (language === 'hi' ? 'टेस्ट शुरू करें' : 'Start Now')}
                            </span>
                          </Link>
                        )}
                      </div>

                      {completedAttempt && (
                        <div className="absolute bottom-0 left-4 right-4 h-1 rounded-t-full bg-slate-200/80 dark:bg-slate-800/80 overflow-hidden">
                          <div
                            className={`h-full rounded-t-full transition-all duration-300 ${aboveCutoff ? 'bg-emerald-500' : 'bg-rose-500'}`}
                            style={{ width: `${scoreFillPct}%` }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 4: CUSTOM PRACTICE GENERATOR */}
        {/* ======================================================== */}
        {activeTab === 'custom' && (
          <div className="p-6 sm:p-8 rounded-3xl dark:bg-[#1E293B] bg-white border dark:border-slate-700/60 border-slate-200 max-w-xl mx-auto text-center space-y-4">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-500/15 border border-indigo-500/25 flex items-center justify-center text-indigo-500 dark:text-indigo-400">
              <SlidersHorizontal size={23} />
            </div>
            <div className="space-y-1">
              <h3 className="text-base sm:text-lg font-black dark:text-white text-slate-900">
                {language === 'hi' ? 'कस्टम अभ्यास जल्द उपलब्ध होगा' : 'Custom Practice is coming soon'}
              </h3>
              <p className="text-sm dark:text-slate-400 text-slate-600">
                {language === 'hi'
                  ? 'हम फ़ोल्डर, कठिनाई स्तर और प्रश्न संख्या के अनुसार भरोसेमंद प्रश्न जनरेटर तैयार कर रहे हैं।'
                  : 'We are building a reliable question generator for folder, difficulty, and question-count controls. Your selections will be available here once the session can honour them end to end.'}
              </p>
            </div>
            <Link
              to="/tests?tab=tests"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 border border-indigo-400/30 text-white font-black text-sm min-h-[44px] shadow-xs"
            >
              <Play size={15} fill="currentColor" />
              <span>{language === 'hi' ? 'उपलब्ध टेस्ट चुनें' : 'Choose an available test'}</span>
            </Link>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
