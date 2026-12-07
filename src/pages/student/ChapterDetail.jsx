import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, ArrowRight, Bookmark, BookmarkCheck, BookOpen, CheckCircle2,
  ChevronRight, Clock3, FileText, LoaderCircle, LockKeyhole, Play, Sparkles, Target
} from 'lucide-react';
import { Link, useLocation, useParams } from 'react-router-dom';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import PdfReaderModal from '../../components/common/PdfReaderModal';
import CheckoutModal from '../../components/common/CheckoutModal';
import QuestionPracticeModal from '../../components/common/QuestionPracticeModal';
import useContentCatalog from '../../hooks/useContentCatalog';
import {
  chunkPracticeQuestions,
  getChapterAccess,
  getChapterVisiblePracticeSets,
  getFolderPath,
  getFolderPricing,
  getPracticeSetChunkCount,
  isFolderUnlocked,
  isPublished
} from '../../lib/content';
import useContentAccess from '../../hooks/useContentAccess';
import { useAuth } from '../../context/AuthContext';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import { supabase } from '../../lib/supabase';
import { sanitizeLiveQuestion } from '../../lib/tests';
import { prefetchLiveQuiz } from '../../lib/prefetchLiveQuiz';
import useSmoothSwipe from '../../hooks/useSmoothSwipe';
import { getFriendlyErrorMessage } from '../../lib/errors';
import { formatMinutes, formatQuestions } from '../../lib/formatters';
import { recordStudyActivity } from '../../lib/streak';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { getChapterNotesPricing } from '../../lib/notesAccess';
import { isStructuredNoteResource } from '../../lib/noteSchema';

// In-memory cache for instant repeat visits to ChapterDetail with background refresh
const chapterDetailCache = new Map();

export default function ChapterDetail() {
  const { chapterId } = useParams();
  const location = useLocation();
  const { exams, folders, chapters, loading, error } = useContentCatalog();
  const { user, isAdmin } = useAuth();
  const { t, language } = useThemeLanguage();
  const [activeTab, setActiveTab] = useState('practice');
  const [notice, setNotice] = useState('');
  const [chapterTests, setChapterTests] = useState([]);
  const [testAttempts, setTestAttempts] = useState({});
  const [resumeAttempts, setResumeAttempts] = useState({});
  const [completedAttempts, setCompletedAttempts] = useState({});
  const [testsLoading, setTestsLoading] = useState(true);
  const [testsError, setTestsError] = useState('');
  const [practiceQuestions, setPracticeQuestions] = useState([]);
  const [practiceQuestionsCount, setPracticeQuestionsCount] = useState(0);
  const [activePracticeSetQuestions, setActivePracticeSetQuestions] = useState(null);
  const [activePracticeSetTitle, setActivePracticeSetTitle] = useState('');
  const [practiceLoading, setPracticeLoading] = useState(false);
  const [practiceActive, setPracticeActive] = useState(false);
  const [resources, setResources] = useState([]);
  const [resourcesLoading, setResourcesLoading] = useState(true);
  const [resourcesError, setResourcesError] = useState('');
  const [bookmarks, setBookmarks] = useState([]);
  const [bookmarkBusy, setBookmarkBusy] = useState('');
  const [reader, setReader] = useState(null);
  const [readerLoading, setReaderLoading] = useState('');

  const practiceSets = useMemo(() => {
    return chapterTests.filter((t) => t.solution_mode === 'immediate');
  }, [chapterTests]);

  const mockTests = useMemo(() => {
    return chapterTests.filter((t) => t.solution_mode !== 'immediate');
  }, [chapterTests]);

  const [checkoutItem, setCheckoutItem] = useState(null);
  const [accessRefreshKey, setAccessRefreshKey] = useState(0);
  const warmQuiz = useCallback(() => {
    prefetchLiveQuiz().catch((error) => console.warn('Unable to prefetch quiz:', error));
  }, []);
  const chapter = chapters.find((item) => item.id === chapterId && isPublished(item));
  const folder = folders.find((item) => item.id === chapter?.folder_id && isPublished(item));
  const exam = exams.find((item) => item.id === folder?.exam_id && isPublished(item));
  const folderPath = useMemo(() => (folder ? getFolderPath(folder, folders) : []), [folder, folders]);
  const hierarchyPublished = folderPath.every(isPublished);
  const access = getChapterAccess(chapter, folder, folders);
  const notesPricing = useMemo(
    () => getChapterNotesPricing(chapter, folder, folders, exam),
    [chapter, folder, folders, exam]
  );
  const examPrice = Number(exam?.price || 0);
  const examIsPaid = examPrice > 0 || exam?.access_mode === 'paid-own' || exam?.access_mode === 'paid_own' || exam?.pricing_mode === 'paid-own' || exam?.pricing_mode === 'paid_own';

  const accessItems = useMemo(() => [
    ...(exam && examIsPaid ? [{ type: 'exam', id: exam.id, paid: true }] : []),
    ...folderPath.filter((p) => getFolderPricing(p, folders).amount > 0).map((p) => ({ type: 'folder', id: p.id, paid: true })),
    ...(access.amount > 0 && chapter ? [{ type: 'chapter', id: chapter.id, paid: true }] : []),
    ...(chapter && !notesPricing.isFree ? [{ type: 'chapter_notes', id: chapter.id, paid: true }] : [])
  ], [exam, examIsPaid, folderPath, access.amount, chapter, folders, notesPricing.isFree]);

  const { accessByKey, loading: accessLoading, error: accessError } = useContentAccess(accessItems, user, supabase, accessRefreshKey);

  const purchasedFolderIds = useMemo(() => {
    return Object.entries(accessByKey)
      .filter(([key, granted]) => granted === true && key.startsWith('folder:'))
      .map(([key]) => key.replace('folder:', ''));
  }, [accessByKey]);

  const hasPurchasedExam = examIsPaid && accessByKey[`exam:${exam?.id}`] === true;
  const hasParentFolderAccess = hasPurchasedExam || (folder ? isFolderUnlocked(folder.id, folders, purchasedFolderIds) : false);
  // Strict isolation: only Exam/Folder/Chapter/FullPass test grants unlock Practice & Mock Tests (Notes purchases never unlock tests)
  const isUnlocked = Boolean(isAdmin || hasParentFolderAccess || access.amount <= 0 || accessByKey[`chapter:${chapter?.id}`] === true);
  const isLocked = !isUnlocked;
  // Strict isolation: Exam buyers do NOT auto-get paid Notes unless separately purchased, explicitly included, free, or Full Pass with Notes enabled
  const isNotesUnlocked = Boolean(
    isAdmin ||
    notesPricing.isFree ||
    accessByKey[`chapter_notes:${chapter?.id}`] === true ||
    (notesPricing.includedWithExam && isUnlocked)
  );
  const visiblePracticeSets = useMemo(
    () => getChapterVisiblePracticeSets(practiceSets, isLocked),
    [practiceSets, isLocked]
  );
  const isComingSoon = access.label === 'Coming Soon';
  const hasTests = folder?.allow_tests !== false;
  const hasPractice = folder?.allow_practice !== false;
  const hasNotes = folder?.allow_notes !== false;

  const practiceChunks = useMemo(
    () => chunkPracticeQuestions(practiceQuestions, 10),
    [practiceQuestions]
  );

  // Smart dynamic tabs: Only display tabs that actually have content or are explicitly enabled
  const tabsList = useMemo(() => {
    const list = [];
    const practiceCount =
      practiceSets.length ||
      practiceChunks.length ||
      getPracticeSetChunkCount(practiceQuestionsCount, 10);

    // 1. Practice Sets: Only if enabled and has content
    if (hasPractice && practiceCount > 0) {
      list.push({
        id: 'practice',
        label: language === 'hi' ? 'अभ्यास सेट्स' : 'Practice Sets',
        count: practiceCount,
        icon: Sparkles
      });
    }

    // 2. Mock Tests: Only if enabled and has at least 1 mock test (eliminates empty "मॉक टेस्ट 0")
    if (hasTests && mockTests.length > 0) {
      list.push({
        id: 'tests',
        label: language === 'hi' ? 'मॉक टेस्ट' : 'Mock Tests',
        count: mockTests.length,
        icon: Clock3
      });
    }

    // 3. Notes & PDFs: Only if enabled and has resources
    if (hasNotes && resources.length > 0) {
      list.push({
        id: 'notes',
        label: language === 'hi' ? 'नोट्स एवं PDF' : 'Notes & PDFs',
        count: resources.length,
        icon: FileText
      });
    }

    // Fallback: If chapter currently has 0 items across all enabled categories,
    // display only the enabled categories with 0 so student sees clean "Coming soon" state without fake tabs
    if (list.length === 0) {
      if (hasPractice) {
        list.push({
          id: 'practice',
          label: language === 'hi' ? 'अभ्यास सेट्स' : 'Practice Sets',
          count: 0,
          icon: Sparkles
        });
      }
      if (hasTests) {
        list.push({
          id: 'tests',
          label: language === 'hi' ? 'मॉक टेस्ट' : 'Mock Tests',
          count: 0,
          icon: Clock3
        });
      }
      if (hasNotes) {
        list.push({
          id: 'notes',
          label: language === 'hi' ? 'नोट्स एवं PDF' : 'Notes & PDFs',
          count: 0,
          icon: FileText
        });
      }
    }

    return list;
  }, [hasPractice, hasTests, hasNotes, practiceSets.length, practiceChunks.length, practiceQuestionsCount, mockTests.length, resources.length, language]);

  // Synchronize activeTab if current tab is not available in filtered tabsList
  useEffect(() => {
    if (tabsList.length > 0 && !tabsList.some((t) => t.id === activeTab)) {
      setActiveTab(tabsList[0].id);
    }
  }, [tabsList, activeTab]);

  const chapterTabIds = useMemo(() => tabsList.map((t) => t.id), [tabsList]);
  const { containerRef: chapterTabSwipeRef, swipeHandlers: chapterTabSwipeHandlers } = useSmoothSwipe({
    tabs: chapterTabIds,
    activeTab,
    onTabChange: setActiveTab,
    disabled: tabsList.length <= 1 || practiceActive,
  });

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

  useEffect(() => {
    if (!chapter?.id) return;
    try {
      localStorage.setItem(`zyvra-last-chapter-${user?.id || 'guest'}`, JSON.stringify({
        id: chapter.id,
        title: chapter.title,
        folderTitle: folder?.title || '',
        examTitle: exam?.title || '',
        visitedAt: new Date().toISOString()
      }));
      void recordStudyActivity(supabase, user?.id, 'chapter_study');
    } catch (storageError) {
      console.error('Unable to save the last visited chapter:', storageError);
    }
  }, [chapter?.id, chapter?.title, folder?.title, exam?.title, user?.id]);

  const fetchChapterPracticeQuestions = useCallback(async () => {
    if (!supabase || !chapter?.id) return [];

    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData?.session?.access_token;
    if (!accessToken) {
      return [];
    }

    try {
      const resp = await fetch('/api/practice-questions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({ action: 'list', chapterId: chapter.id })
      });
      if (resp.ok) {
        const payload = await resp.json();
        const rows = Array.isArray(payload) ? payload : payload?.questions;
        return (Array.isArray(rows) ? rows : []).map(sanitizeLiveQuestion);
      }
      if (resp.status !== 404) {
        console.warn('Unable to load rate-limited practice questions:', resp.status);
        return [];
      }
    } catch {
      // Fall back to authenticated RPC in local dev environments without /api/
    }

    const { data, error } = await supabase.rpc('get_practice_questions', {
      p_chapter_id: chapter.id
    });
    if (error) {
      console.warn('Unable to load secure practice questions:', error);
      return [];
    }
    const rows = Array.isArray(data) ? data : data?.questions;
    return (Array.isArray(rows) ? rows : []).map(sanitizeLiveQuestion);
  }, [chapter?.id]);

  // Consolidated parallel fetch (resources, bookmarks, tests, attempts, practice summary) + in-memory cache
  useEffect(() => {
    let active = true;
    if (!chapter?.id) {
      setResources([]);
      setBookmarks([]);
      setChapterTests([]);
      setTestAttempts({});
      setResumeAttempts({});
      setCompletedAttempts({});
      setResourcesLoading(false);
      setTestsLoading(false);
      return () => { active = false; };
    }

    const cacheKey = `${chapter.id}:${user?.id || 'anon'}`;
    const cached = chapterDetailCache.get(cacheKey);
    if (cached) {
      setResources(cached.resources || []);
      setBookmarks(cached.bookmarks || []);
      setChapterTests(cached.chapterTests || []);
      setTestAttempts(cached.testAttempts || {});
      setResumeAttempts(cached.resumeAttempts || {});
      setCompletedAttempts(cached.completedAttempts || {});
      setPracticeQuestions(cached.practiceQuestions || []);
      setPracticeQuestionsCount(cached.practiceQuestionsCount || 0);
      setResourcesLoading(false);
      setTestsLoading(false);
    } else {
      setResourcesLoading(Boolean(hasNotes && !isComingSoon));
      setTestsLoading(Boolean(hasTests));
    }
    setResourcesError('');
    setTestsError('');

    if (!supabase) {
      if (hasNotes && !isComingSoon) setResourcesError('Connect to Zyvra to load chapter resources.');
      if (hasTests) setTestsError('Connect to Zyvra to load chapter tests.');
      setResourcesLoading(false);
      setTestsLoading(false);
      return () => { active = false; };
    }

    const loadAllChapterData = async () => {
      const [resourceResult, bookmarkResult, testsResult, attemptsResult] = await Promise.all([
        hasNotes && !isComingSoon
          ? supabase
              .from('chapter_resources')
              .select('id,chapter_id,title,resource_type,note_format,storage_provider,block_count,metadata,file_size,page_count,is_downloadable,is_free_preview,status,display_order')
              .eq('chapter_id', chapter.id)
          : Promise.resolve({ data: [], error: null }),
        user?.id && hasNotes && !isComingSoon
          ? supabase.from('student_bookmarks').select('id,chapter_id,resource_id,user_id').eq('user_id', user.id).eq('chapter_id', chapter.id)
          : Promise.resolve({ data: [], error: null }),
        hasTests
          ? supabase
              .from('tests')
              .select('id,title,instructions,pattern,duration_minutes,attempt_limit,coin_reward_enabled,status,solution_mode,is_free')
              .eq('chapter_id', chapter.id)
              .in('status', ['published', 'live', 'available'])
              .order('created_at', { ascending: true })
          : Promise.resolve({ data: [], error: null }),
        user?.id && hasTests
          ? supabase
              .from('test_attempts')
              .select('id,test_id,status,completed_at,remaining_seconds,current_question_index,state_json,updated_at,created_at')
              .eq('user_id', user.id)
              .order('created_at', { ascending: false })
              .limit(100)
          : Promise.resolve({ data: [], error: null })
      ]);

      if (!active) return;

      if (resourceResult.error) {
        setResourcesError(getFriendlyErrorMessage(resourceResult.error, 'Unable to load chapter resources.'));
      }
      if (bookmarkResult.error) {
        console.warn('Unable to load bookmarks:', bookmarkResult.error.message);
      }
      if (testsResult.error) {
        setTestsError(getFriendlyErrorMessage(testsResult.error, 'Unable to load tests for this chapter.'));
      }

      const nextResources = (resourceResult.data || [])
        .filter((resource) => !['archived', 'draft', 'unpublished'].includes(String(resource.status || '').toLowerCase()))
        .sort((left, right) => Number(left.display_order || 0) - Number(right.display_order || 0));
      const nextBookmarks = bookmarkResult.data || [];
      const availableTests = Array.isArray(testsResult.data) ? testsResult.data : [];

      const countMap = {};
      const completedMap = {};
      const resumeMap = {};
      const testIdSet = new Set(availableTests.map((t) => t.id));
      availableTests.forEach((t) => { countMap[t.id] = 0; });

      const userAttempts = (attemptsResult.data || []).filter((row) => testIdSet.has(row.test_id));
      userAttempts.forEach((row) => {
        countMap[row.test_id] = (countMap[row.test_id] || 0) + 1;
        const isDone = Boolean(
          row.completed_at || ['completed', 'submitted', 'graded', 'finished'].includes(String(row.status || '').toLowerCase())
        );
        if (isDone && !completedMap[row.test_id]) {
          completedMap[row.test_id] = row;
        }
      });

      if (user?.id && availableTests.length > 0) {
        const pausedRows = userAttempts
          .filter((a) => !a.completed_at && ['paused', 'in_progress'].includes(String(a.status || '').toLowerCase()))
          .sort((a, b) => new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime());

        availableTests.forEach((test) => {
          const dbAttempt = pausedRows.find((a) => a.test_id === test.id);
          let localSnapshot = null;
          try {
            const raw = localStorage.getItem(`zyvra_test_progress_${user.id}_${test.id}`)
              || localStorage.getItem(`zyvra-paused-attempt-${user.id}-${test.id}`);
            if (raw) localSnapshot = JSON.parse(raw);
          } catch { /* ignore invalid local snapshot */ }

          if (dbAttempt || localSnapshot) {
            const remSecs = localSnapshot?.remainingSeconds ?? dbAttempt?.remaining_seconds ?? (Number(test.duration_minutes || 60) * 60);
            const rawAns = localSnapshot?.answers || localSnapshot?.responses || dbAttempt?.state_json?.responses || dbAttempt?.state_json?.answers || {};
            const answeredCount = Object.values(rawAns).filter((a) => (typeof a === 'object' ? a?.selected_option : a)).length;
            resumeMap[test.id] = {
              attemptId: dbAttempt?.id || localSnapshot?.attemptId,
              remainingSeconds: remSecs,
              answeredCount,
              currentIndex: localSnapshot?.currentIndex ?? dbAttempt?.current_question_index ?? 0
            };
          }
        });
      }

      const hasPracticeTests = availableTests.some((t) => t.solution_mode === 'immediate');

      setResources(nextResources);
      setBookmarks(nextBookmarks);
      setChapterTests(availableTests);
      setTestAttempts(countMap);
      setCompletedAttempts(completedMap);
      setResumeAttempts(resumeMap);
      setResourcesLoading(false);
      setTestsLoading(false);

      let nextPractice = cached?.practiceQuestions || [];
      let nextPracticeCount = Number(cached?.practiceQuestionsCount || nextPractice.length || 0);

      // Only load chapter-level practice questions fallback when no immediate Practice Set tests exist
      if (hasPractice && !isComingSoon && !hasPracticeTests) {
        try {
          const loadedPractice = await fetchChapterPracticeQuestions();
          if (!active) return;
          if (Array.isArray(loadedPractice)) {
            nextPractice = loadedPractice;
            nextPracticeCount = loadedPractice.length;
            setPracticeQuestions(nextPractice);
            setPracticeQuestionsCount(nextPracticeCount);
          }
        } catch (e) {
          console.warn('Practice questions fallback note:', e);
        }
      }

      chapterDetailCache.set(cacheKey, {
        resources: nextResources,
        bookmarks: nextBookmarks,
        chapterTests: availableTests,
        testAttempts: countMap,
        completedAttempts: completedMap,
        resumeAttempts: resumeMap,
        practiceQuestions: nextPractice,
        practiceQuestionsCount: nextPracticeCount,
        ts: Date.now()
      });
    };

    loadAllChapterData().catch((err) => {
      if (!active) return;
      console.warn('ChapterDetail load error:', err);
      setResourcesLoading(false);
      setTestsLoading(false);
    });

    return () => { active = false; };
  }, [chapter?.id, hasNotes, hasTests, hasPractice, isComingSoon, user?.id, fetchChapterPracticeQuestions]);

  const handleStartPractice = async (subsetQuestions = null, subsetTitle = '', chunkIndex = null) => {
    if (isLocked) {
      setNotice(language === 'hi' ? 'अभ्यास अनलॉक करने के लिए कृपया अध्याय खरीदें।' : 'Please unlock this chapter to start question practice.');
      return;
    }
    if (Array.isArray(subsetQuestions) && subsetQuestions.length > 0) {
      setActivePracticeSetQuestions(subsetQuestions);
      setActivePracticeSetTitle(subsetTitle);
      setPracticeActive(true);
      return;
    }
    setPracticeLoading(true);
    setNotice('');
    try {
      let qs = practiceQuestions;
      if (!qs || qs.length === 0) {
        qs = await fetchChapterPracticeQuestions();
        setPracticeQuestions(qs);
        setPracticeQuestionsCount(qs.length);
      }
      if (!qs || qs.length === 0) {
        setNotice(t('chapterPracticePending'));
        return;
      }
      const chunks = chunkPracticeQuestions(qs, 10);
      const selectedChunk = Number.isInteger(chunkIndex) && chunks[chunkIndex]
        ? chunks[chunkIndex]
        : chunks[0];
      setActivePracticeSetQuestions(selectedChunk ? selectedChunk.questions : qs.slice(0, 10));
      setActivePracticeSetTitle(subsetTitle || `${chapter.title} — Set ${(chunkIndex ?? 0) + 1}`);
      setPracticeActive(true);
    } catch (err) {
      console.error('Error starting practice:', err);
      setNotice('Unable to load practice questions at this moment.');
    } finally {
      setPracticeLoading(false);
    }
  };

  const toggleBookmark = async (resource = null) => {
    if (!user || !supabase) {
      setNotice(t('signInToBookmark'));
      return;
    }
    const busyKey = resource?.id || 'chapter';
    setBookmarkBusy(busyKey);
    setNotice('');
    try {
      const existing = bookmarks.find((bookmark) => resource
        ? bookmark.resource_id === resource.id
        : !bookmark.resource_id && bookmark.chapter_id === chapter.id);
      if (existing) {
        const { error: deleteError } = await supabase.from('student_bookmarks').delete().eq('id', existing.id).eq('user_id', user.id);
        if (deleteError) throw deleteError;
        setBookmarks((current) => current.filter((bookmark) => bookmark.id !== existing.id));
        setNotice(resource ? '' : t('chapterRemoved'));
      } else {
        const { data, error: insertError } = await supabase.from('student_bookmarks')
          .insert({ user_id: user.id, chapter_id: chapter.id, resource_id: resource?.id || null })
          .select('*').single();
        if (insertError) throw insertError;
        setBookmarks((current) => [...current, data]);
        setNotice(resource ? '' : t('chapterSaved'));
      }
    } catch (bookmarkError) {
      setNotice(getFriendlyErrorMessage(bookmarkError, 'Unable to update your bookmark.'));
    } finally {
      setBookmarkBusy('');
    }
  };

  const openResource = async (resource) => {
    const canRead = Boolean(resource?.is_free_preview || isNotesUnlocked);
    if (!canRead) {
      if (notesPricing.checkoutTarget) {
        setCheckoutItem(notesPricing.checkoutTarget);
      } else {
        setNotice(
          language === 'hi'
            ? 'ये नोट्स अलग से अनलॉक करने होंगे — परीक्षा टेस्ट पास में पेड नोट्स शामिल नहीं हैं।'
            : 'Chapter Notes are licensed separately from Exam tests. Unlock Notes or upgrade to a Full Pass with Notes enabled.'
        );
      }
      return;
    }

    setReaderLoading(resource.id);
    setNotice('');
    try {
      let authPayload = null;
      const { data: rpcData, error: rpcErr } = await supabase.rpc('get_authorized_chapter_resource_url', {
        p_resource_id: resource.id
      });
      if (!rpcErr && rpcData) {
        if (rpcData.allowed === false) {
          throw new Error(rpcData.error || 'Notes access is locked for this resource.');
        }
        authPayload = rpcData;
      } else {
        const { data: file, error: fileError } = await supabase
          .from('chapter_resources')
          .select('file_url, raw_url, github_path, storage_provider, note_format, metadata')
          .eq('id', resource.id)
          .single();
        if (fileError) throw fileError;
        authPayload = file;
      }

      const mergedResource = { ...resource, ...authPayload };
      const fileUrl = authPayload?.raw_url || authPayload?.file_url || '';
      if (!fileUrl && !authPayload?.github_path) {
        throw new Error('This resource does not have a document URL yet.');
      }
      let url = fileUrl;
      if (url && !/^https?:\/\//i.test(url)) {
        const { data, error: urlError } = await supabase.storage
          .from('chapter-resources')
          .createSignedUrl(url, 300);
        if (urlError) throw urlError;
        url = data.signedUrl;
      }
      setReader({ resource: mergedResource, url });
    } catch (openError) {
      setNotice(getFriendlyErrorMessage(openError, 'Unable to open this document.'));
    } finally {
      setReaderLoading('');
    }
  };

  return (
    <div
      ref={chapterTabSwipeRef}
      className="w-full max-w-4xl min-w-0 mx-auto space-y-4 sm:space-y-6 pb-6 text-slate-900 dark:text-slate-100 overflow-x-hidden"
      {...chapterTabSwipeHandlers}
    >
      {/* Breadcrumb Navigation */}
        <nav className="flex items-center gap-1.5 text-xs font-bold text-slate-500 dark:text-indigo-400/80 overflow-x-auto no-scrollbar py-1">
          <Link
            to={folder ? `/folder/${folder.id}` : '/explore'}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 flex items-center justify-center text-slate-700 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-white shrink-0 mr-1 transition-colors"
            aria-label="Back to folder"
          >
            <ArrowLeft size={14} />
          </Link>
          <Link to="/explore" className="hover:text-indigo-600 dark:hover:text-white whitespace-nowrap">
            {t('exploreExams')}
          </Link>
          <ChevronRight size={13} className="shrink-0 text-slate-400" />
          {exam && (
            <>
              <Link to={`/explore/${encodeURIComponent(exam.slug)}`} className="hover:text-indigo-600 dark:hover:text-white whitespace-nowrap">
                {exam.title}
              </Link>
              <ChevronRight size={13} className="shrink-0 text-slate-400" />
            </>
          )}
          {folderPath.map((item) => (
            <span className="flex items-center gap-1.5 whitespace-nowrap" key={item.id}>
              <Link to={`/folder/${item.id}`} className="hover:text-indigo-600 dark:hover:text-white">
                {item.title}
              </Link>
              <ChevronRight size={13} className="shrink-0 text-slate-400" />
            </span>
          ))}
          <span className="dark:text-white text-slate-900 font-extrabold truncate">
            {chapter?.title || t('chapter')}
          </span>
        </nav>

        {error && (
          <div className="p-3 rounded-2xl dark:bg-rose-950/40 bg-rose-50 border dark:border-rose-500/30 border-rose-200 text-rose-600 dark:text-rose-300 text-xs font-bold">
            {error}
          </div>
        )}

        {loading && <LoadingSkeleton rows={4} />}

        {!loading && !error && (!chapter || !folder || !exam || !hierarchyPublished) && (
          <div className="p-8 rounded-3xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 text-center space-y-3">
            <BookOpen size={30} className="mx-auto text-indigo-500 opacity-60" />
            <strong className="text-base font-black dark:text-white text-slate-900 block">
              This chapter isn’t available.
            </strong>
            <span className="text-xs text-slate-500 dark:text-slate-400 block">
              It may be unpublished or its folder has changed.
            </span>
            <Link
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 border border-indigo-400/30 text-white text-sm font-black"
              to="/explore"
            >
              <ArrowLeft size={15} /> <span>Explore exams</span>
            </Link>
          </div>
        )}

        {!loading && !error && chapter && folder && exam && hierarchyPublished && (
          <>
            {/* Chapter Hero Section with Focus Tech Theme */}
            <section className="relative overflow-hidden rounded-3xl dark:bg-gradient-to-br dark:from-[#1E293B] dark:to-[#0B1120] bg-gradient-to-br from-indigo-50/90 via-slate-50 to-white border dark:border-indigo-500/25 border-slate-200 p-4 sm:p-6 shadow-sm space-y-3">
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="w-9 h-9 rounded-xl dark:bg-indigo-950/80 bg-white border dark:border-indigo-500/30 border-indigo-200 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shadow-xs shrink-0">
                    <BookOpen size={18} />
                  </div>
                  <span className="text-xs font-bold dark:text-indigo-300 text-indigo-800 truncate">
                    {exam.title} · {folder.title}
                  </span>
                </div>

                {accessLoading ? (
                  <span className="inline-block h-6 w-24 rounded-full bg-slate-200 dark:bg-slate-800 opacity-60 shrink-0" aria-hidden="true" />
                ) : (
                  <span
                    className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider shrink-0 whitespace-nowrap ${
                      isLocked
                        ? 'bg-amber-400/20 text-amber-800 dark:text-amber-300 border border-amber-500/40'
                        : 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
                    }`}
                  >
                    {isLocked ? t('paidAccess') : t('freeToExplore')}
                  </span>
                )}
              </div>

              <div>
                <h1 className="text-lg sm:text-2xl font-black dark:text-white text-slate-900 tracking-tight">
                  {chapter.title}
                </h1>
                <p className="text-sm dark:text-slate-300 text-slate-600 font-medium mt-1 leading-relaxed">
                  {chapter.description ||
                    (language === 'hi'
                      ? 'केंद्रित अध्ययन, अभ्यास और दोहराव से विषय को स्पष्ट रूप से समझें।'
                      : 'Build a clear understanding with focused learning, practice and review.')}
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap pt-1 text-sm">
                <span className="px-2.5 py-0.5 rounded-full dark:bg-indigo-500/10 bg-indigo-50 text-indigo-700 dark:text-indigo-300 font-bold border dark:border-indigo-500/20 border-indigo-200">
                  {chapter.subject || (language === 'hi' ? 'सामान्य' : 'General')}
                </span>
                {chapter.estimated_study_time_minutes ? (
                  <span className="flex items-center gap-1 dark:text-slate-400 text-slate-500 font-semibold">
                    <Clock3 size={13} />
                    <span>
                      {formatMinutes(chapter.estimated_study_time_minutes, language)}{' '}
                      {language === 'hi' ? 'अध्ययन समय' : t('studyTime')}
                    </span>
                  </span>
                ) : null}
                <span className="text-amber-600 dark:text-amber-400 font-bold">
                  {access.label === 'Coming Soon' ? t('chapterComingSoon') : access.label}
                </span>
              </div>
            </section>

            {/* Tab Bar: Gate behind loading skeletons so 0/0/0 never flashes before tests & notes arrive */}
            {testsLoading || resourcesLoading || accessLoading ? (
              <div className="flex items-center gap-2 p-1.5 rounded-2xl dark:bg-[#1E293B]/70 bg-white border dark:border-slate-800 border-slate-200/80">
                <span className="flex-1 h-10 rounded-xl bg-slate-200 dark:bg-slate-800 opacity-60" />
                <span className="flex-1 h-10 rounded-xl bg-slate-200 dark:bg-slate-800 opacity-60" />
              </div>
            ) : tabsList.length > 1 && (
              <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                <TabsList
                  className="w-full flex items-center gap-1.5 p-1 rounded-2xl dark:bg-[#1E293B]/70 bg-white border dark:border-slate-800 border-slate-200/80 shadow-xs h-auto"
                  aria-label={t('chapterContent')}
                >
                  {tabsList.map(({ id, label, count, icon: Icon }) => (
                    <TabsTrigger
                      key={id}
                      value={id}
                      className="flex-1 py-2 sm:py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors min-h-[44px] data-[state=active]:bg-indigo-600 data-[state=active]:text-white dark:data-[state=active]:bg-indigo-500/20 dark:data-[state=active]:text-indigo-300 dark:data-[state=active]:border-indigo-500/40 border border-transparent shadow-xs"
                    >
                      <Icon size={14} />
                      <span>{label}</span>
                      {typeof count === 'number' && (
                        <span className="text-[10px] px-1.5 py-0.2 rounded-full font-bold dark:bg-slate-800/80 bg-slate-200/80 dark:text-slate-300 text-slate-600">
                          {count}
                        </span>
                      )}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            )}

            {/* Clear Mode Explainer Banner */}
            <div className="p-3 rounded-2xl border dark:border-slate-800 border-slate-200 dark:bg-slate-900/60 bg-slate-50 text-xs flex items-center gap-2.5 text-slate-700 dark:text-slate-300">
              <div className="shrink-0 flex items-center justify-center w-7 h-7 rounded-lg bg-indigo-500/10 text-indigo-500 dark:text-indigo-400">
                {activeTab === 'practice' ? <Target size={16} /> : activeTab === 'tests' ? <Clock3 size={16} /> : <FileText size={16} />}
              </div>
              <div className="min-w-0">
                <span className="font-bold block uppercase tracking-wider text-[10px] text-slate-900 dark:text-slate-100">
                  {activeTab === 'practice'
                    ? (language === 'hi' ? 'सेल्फ-पेस्ड प्रैक्टिस मोड (Practice Mode)' : 'Self-Paced Practice Mode')
                    : activeTab === 'tests'
                    ? (language === 'hi' ? 'टाइम-बाउंड मॉक टेस्ट मोड (Real Exam Mode)' : 'Timed Exam Simulation Mode')
                    : (language === 'hi' ? 'रिवीजन नोट्स एवं PDF मोड (Study Handouts)' : 'Revision Notes & Handouts')}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                  {activeTab === 'practice'
                    ? (language === 'hi' ? 'हर सवाल का तुरंत समाधान देखें। कोई टाइमर का दबाव नहीं, गहरी समझ बनाएं।' : 'Instant solutions after every question. No timer stress — learn with deep concept clarity.')
                    : activeTab === 'tests'
                    ? (language === 'hi' ? 'परीक्षा हॉल जैसे टाइमर और नेगेटिव मार्किंग के साथ टेस्ट दें और अपनी रैंक देखें।' : 'Timed countdown, negative marking, and detailed rank analytics after submission.')
                    : (language === 'hi' ? 'परीक्षा से पहले त्वरित रिवीजन के लिए महत्वपूर्ण सूत्र, तथ्य और PDF नोट्स पढ़ें।' : 'Key formulas, facts and PDF notes for rapid revision before the exam.')}
                </span>
              </div>
            </div>

            {notice && (
              <div className="p-3 rounded-2xl dark:bg-indigo-950/40 bg-indigo-50 border border-indigo-500/30 text-indigo-800 dark:text-indigo-300 text-xs font-bold">
                {notice}
              </div>
            )}
            {accessError && (
              <div className="p-3 rounded-2xl dark:bg-rose-950/40 bg-rose-50 border dark:border-rose-500/30 border-rose-200 text-rose-600 dark:text-rose-300 text-xs font-bold">
                {accessError}
              </div>
            )}

            {/* Paywall Banner if Locked */}
            {activeTab !== 'notes' && isLocked && !accessLoading && !accessError && (
              <section className="p-4 sm:p-5 rounded-2xl dark:bg-gradient-to-r dark:from-amber-950/40 dark:to-slate-800/60 bg-amber-50/90 border dark:border-amber-500/30 border-amber-300/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-400/20 border border-amber-400/40 flex items-center justify-center text-amber-500 shrink-0">
                    <LockKeyhole size={18} />
                  </div>
                  <div>
                    <strong className="text-sm font-black dark:text-white text-slate-900 block">
                      {t('fullAccess')} {`₹${access.amount.toLocaleString('en-IN')}`}
                    </strong>
                    <span className="text-xs text-amber-900/80 dark:text-amber-200/80 font-medium">
                      {t('unlockChapterCopy')}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
                  <button
                    className="w-full sm:w-auto px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black shadow-xs flex items-center justify-center gap-1.5 min-h-[44px] transition-colors"
                    disabled={!user || accessLoading}
                    onClick={() =>
                      setCheckoutItem({
                        itemType: 'chapter',
                        itemId: chapter.id,
                        itemTitle: chapter.title,
                        tier: 'Chapter',
                        basePrice: access.amount
                      })
                    }
                  >
                    <span>{accessLoading ? t('checkingAccess') : `Buy Chapter · ₹${access.amount}`}</span>
                    <ArrowRight size={14} />
                  </button>
                </div>
              </section>
            )}

            {/* Tab 1: Practice Sets */}
            {activeTab === 'practice' && (
              <section className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <div>
                    <div className="text-[10px] uppercase font-bold text-emerald-500 tracking-wider">
                      {language === 'hi' ? 'अपनी गति से सीखें और अभ्यास करें' : 'Learn & Practice at your own pace'}
                    </div>
                    <h2 className="text-base font-black dark:text-white text-slate-900">
                      {language === 'hi' ? 'अध्याय अभ्यास सेट्स' : 'Chapter Practice Sets'}
                    </h2>
                  </div>
                  <span className="text-xs font-bold dark:text-slate-300 text-slate-700">
                    {(practiceSets.length || practiceChunks.length) > 0
                      ? `${practiceSets.length || practiceChunks.length} ${language === 'hi' ? 'सेट्स उपलब्ध' : 'Sets Available'}`
                      : ''}
                  </span>
                </div>

                {!hasPractice ? (
                  <div className="p-8 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 text-center space-y-2">
                    <Sparkles size={24} className="mx-auto text-emerald-500 opacity-60" />
                    <strong className="block text-sm dark:text-white text-slate-900">{t('practiceUnavailable')}</strong>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{t('chooseAnotherTab')}</span>
                  </div>
                ) : accessLoading ? (
                  <LoadingSkeleton rows={2} />
                ) : testsLoading && visiblePracticeSets.length === 0 ? (
                  <p className="text-xs dark:text-slate-300 text-slate-600 font-medium">{language === 'hi' ? 'अभ्यास सेट्स लोड हो रहे हैं...' : 'Loading practice sets...'}</p>
                ) : isLocked && visiblePracticeSets.length === 0 ? (
                  <div className="p-8 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 text-center space-y-2">
                    <LockKeyhole size={24} className="mx-auto text-amber-500 opacity-60" />
                    <strong className="block text-sm dark:text-white text-slate-900">{language === 'hi' ? 'अभ्यास अनलॉक करें' : 'Unlock Practice'}</strong>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{t('freePreviewsNotes')}</span>
                  </div>
                ) : visiblePracticeSets.length > 0 ? (
                  visiblePracticeSets.map((test) => {
                    const pausedInfo = resumeAttempts[test.id];
                    const hasIncomplete = Boolean(pausedInfo);
                    const completedAttempt = completedAttempts[test.id];
                    const isRetake = !hasIncomplete && Boolean(completedAttempt);
                    const targetUrl = !user
                      ? '#'
                      : isRetake
                        ? `/quiz/${test.id}?reattempt=1`
                        : `/quiz/${test.id}`;

                    return (
                      <div
                        key={test.id}
                        className="p-3.5 sm:p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-emerald-500/20 border-emerald-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 hover:border-emerald-500/40 transition-colors"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-xl dark:bg-emerald-500/10 bg-emerald-50 border dark:border-emerald-500/30 border-emerald-200 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                            <Sparkles size={20} />
                          </div>
                          <div>
                            <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                              <strong className="text-xs sm:text-sm font-bold dark:text-white text-slate-900 block">
                                {test.title}
                              </strong>
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/40">
                                {language === 'hi' ? '⚡ तुरंत समाधान' : '⚡ Instant Solution'}
                              </span>
                              {!isLocked && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30">
                                  {completedAttempt
                                    ? (language === 'hi' ? '✓ पूर्ण' : '✓ Completed')
                                    : hasIncomplete
                                      ? (language === 'hi' ? 'जारी' : 'In Progress')
                                      : (language === 'hi' ? 'अनलॉक' : 'Unlocked')}
                                </span>
                              )}
                            </div>
                            <span className="text-xs dark:text-slate-400 text-slate-500">
                              {formatQuestions(20, language)} • {language === 'hi' ? 'असीमित अभ्यास • नो टाइमर' : 'Untimed Practice'}
                            </span>
                          </div>
                        </div>

                        <div className="w-full sm:w-auto flex items-center gap-2">
                          {isRetake && completedAttempt?.id && (
                            <Link
                              to={`/quiz/result/${completedAttempt.id}`}
                              state={{ returnTo: location.pathname }}
                              className="px-3.5 py-2.5 rounded-xl text-xs font-bold border dark:border-slate-700 border-slate-300 dark:text-slate-200 text-slate-700 hover:border-indigo-500/50 min-h-[44px] inline-flex items-center justify-center shrink-0"
                            >
                              {language === 'hi' ? 'परिणाम' : 'Result'}
                            </Link>
                          )}
                          <Link
                            className={`flex-1 sm:flex-initial px-5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 min-h-[44px] transition-all active:scale-[0.98] shadow-sm ${
                              hasIncomplete
                                ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 font-black'
                                : 'bg-indigo-600 hover:bg-indigo-500 text-white font-bold border border-indigo-400/20'
                            }`}
                            onClick={(event) => {
                              if (!user) {
                                event.preventDefault();
                                setNotice(t('signInToStartTest'));
                                return;
                              }
                              sessionStorage.setItem('last_quiz_return_url', location.pathname);
                            }}
                            onMouseEnter={warmQuiz}
                            onTouchStart={warmQuiz}
                            to={targetUrl}
                            state={{ returnTo: location.pathname, autoResume: hasIncomplete, reattempt: isRetake }}
                          >
                            <span>
                              {hasIncomplete
                                ? (language === 'hi' ? 'अभ्यास जारी रखें' : 'Resume Practice')
                                : isRetake
                                  ? (language === 'hi' ? 'पुनः अभ्यास' : 'Retake Practice')
                                  : (language === 'hi' ? 'अभ्यास शुरू करें' : 'Start Practice')}
                            </span>
                            <Play size={13} />
                          </Link>
                        </div>
                      </div>
                    );
                  })
                ) : (practiceChunks.length > 0 || getPracticeSetChunkCount(practiceQuestionsCount, 10) > 0) ? (
                  <div className="space-y-3">
                    {Array.from({ length: practiceChunks.length || getPracticeSetChunkCount(practiceQuestionsCount, 10) }).map((_, setIdx) => {
                      const chunk = practiceChunks[setIdx];
                      const start = chunk ? chunk.start : setIdx * 10;
                      const end = chunk ? chunk.end : Math.min(practiceQuestionsCount, (setIdx + 1) * 10);
                      const setQs = chunk ? chunk.questions : null;
                      const setLabel = language === 'hi'
                        ? `अभ्यास सेट ${setIdx + 1} (प्रश्न ${start + 1}–${end})`
                        : `Practice Set ${setIdx + 1} (Q ${start + 1}–${end})`;
                      return (
                        <div key={setIdx} className="p-4 sm:p-5 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-500 dark:text-indigo-400 text-sm font-black shrink-0">
                              {setIdx + 1}
                            </div>
                            <div className="min-w-0">
                              <h3 className="text-sm sm:text-base font-black dark:text-white text-slate-900 truncate">
                                {setLabel}
                              </h3>
                              <div className="flex items-center gap-3 text-xs dark:text-slate-400 text-slate-600 mt-0.5 flex-wrap">
                                <span className="flex items-center gap-1">
                                  <CheckCircle2 size={12} className="text-emerald-500" />
                                  <span>{end - start} {t('topicQuestions')}</span>
                                </span>
                                <span className="flex items-center gap-1">
                                  <BookOpen size={12} className="text-emerald-500" />
                                  <span>{t('reviewExplanations')}</span>
                                </span>
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] transition-all text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 min-h-[44px] shadow-sm border border-indigo-400/20 shrink-0"
                            disabled={practiceLoading}
                            onClick={() => handleStartPractice(setQs, `${chapter.title} · Set ${setIdx + 1}`, setIdx)}
                          >
                            {practiceLoading ? <LoaderCircle className="spin" size={15} /> : <Play size={15} />}
                            <span>{t('startPractice')}</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-8 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 text-center space-y-2">
                    <Sparkles size={24} className="mx-auto text-emerald-500 opacity-60" />
                    <strong className="block text-sm dark:text-white text-slate-900">
                      {language === 'hi' ? 'जल्द आ रहा है: अभ्यास सेट्स' : 'Coming Soon: Practice Sets'}
                    </strong>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {language === 'hi' ? 'इस अध्याय के अभ्यास प्रश्न जल्द ही जोड़े जाएँगे।' : 'Practice questions for this chapter will be added soon.'}
                    </span>
                  </div>
                )}
              </section>
            )}

            {/* Tab 2: Mock Tests */}
            {activeTab === 'tests' && (
              <section className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <div>
                    <div className="text-[10px] uppercase font-bold text-indigo-500 tracking-wider">
                      {language === 'hi' ? 'परीक्षा हॉल जैसा अनुभव' : 'Timed Exam Simulation'}
                    </div>
                    <h2 className="text-base font-black dark:text-white text-slate-900">
                      {language === 'hi' ? 'अध्याय मॉक टेस्ट' : 'Chapter Mock Tests'}
                    </h2>
                  </div>
                  <span className="text-xs font-bold dark:text-slate-300 text-slate-700">
                    {mockTests.length} {language === 'hi' ? 'टेस्ट उपलब्ध' : 'Tests Available'}
                  </span>
                </div>

                {!hasTests ? (
                  <div className="p-8 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 text-center space-y-2">
                    <Clock3 size={24} className="mx-auto text-indigo-400 opacity-60" />
                    <strong className="block text-sm dark:text-white text-slate-900">{t('testsUnavailable')}</strong>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{t('chooseAnotherTab')}</span>
                  </div>
                ) : accessLoading ? (
                  <LoadingSkeleton rows={2} />
                ) : accessError ? (
                  <div className="p-3 rounded-2xl dark:bg-rose-950/40 bg-rose-50 border border-rose-300 text-rose-700 text-xs font-bold">{accessError}</div>
                ) : testsLoading && mockTests.length === 0 ? (
                  <p className="text-xs dark:text-slate-300 text-slate-600 font-medium">{t('loadingTests')}</p>
                ) : isLocked ? (
                  <div className="p-8 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 text-center space-y-2">
                    <LockKeyhole size={24} className="mx-auto text-amber-500 opacity-60" />
                    <strong className="block text-sm dark:text-white text-slate-900">{t('unlockLiveTests')}</strong>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{t('freePreviewsNotes')}</span>
                  </div>
                ) : testsError ? (
                  <div className="p-3 rounded-2xl dark:bg-rose-950/40 bg-rose-50 border border-rose-300 text-rose-700 text-xs font-bold">
                    {testsError}
                  </div>
                ) : !mockTests.length ? (
                  <div className="p-8 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 text-center space-y-2">
                    <Clock3 size={24} className="mx-auto text-indigo-400 opacity-60" />
                    <strong className="block text-sm dark:text-white text-slate-900">
                      {language === 'hi' ? 'अभी कोई टाइम्ड मॉक टेस्ट निर्धारित नहीं है' : 'No timed mock tests scheduled yet'}
                    </strong>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {language === 'hi' ? 'प्रश्नों को तुरंत हल करने के लिए "अभ्यास सेट्स" टैब देखें।' : 'Check the "Practice Sets" tab to practice with instant solutions.'}
                    </span>
                  </div>
                ) : (
                  mockTests.map((test) => {
                    const attempts = testAttempts[test.id] || 0;
                    const limit = Number(test.attempt_limit || 1);
                    const pausedInfo = resumeAttempts[test.id];
                    const hasIncomplete = Boolean(pausedInfo);
                    const completedAttempt = completedAttempts[test.id];
                    const exhausted = user && !hasIncomplete && attempts >= limit;
                    const isRetake = !hasIncomplete && !exhausted && Boolean(completedAttempt);
                    const targetUrl = (exhausted || !user)
                      ? '#'
                      : isRetake
                        ? `/quiz/${test.id}?reattempt=1`
                        : `/quiz/${test.id}`;

                    return (
                      <div
                        key={test.id}
                        className="p-3.5 sm:p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-xl dark:bg-indigo-500/10 bg-indigo-50 border dark:border-indigo-500/20 border-indigo-200 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                            <Clock3 size={20} />
                          </div>
                          <div>
                            <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                              <strong className="text-xs sm:text-sm font-bold dark:text-white text-slate-900 block">
                                {test.title}
                              </strong>
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/40">
                                {language === 'hi' ? 'टाइम्ड टेस्ट' : 'Timed Mock'}
                              </span>
                            </div>
                            <span className="text-xs dark:text-slate-400 text-slate-500">
                              {test.duration_minutes} {language === 'hi' ? 'मिनट' : 'min'} • {attempts}/{limit}{' '}
                              {t('attemptsUsed')}
                            </span>
                          </div>
                        </div>

                        <div className="w-full sm:w-auto flex items-center gap-2">
                          {completedAttempt?.id && !hasIncomplete && (
                            <Link
                              to={`/quiz/result/${completedAttempt.id}`}
                              state={{ returnTo: location.pathname }}
                              className="px-3.5 py-2 rounded-xl text-xs font-bold border dark:border-slate-700 border-slate-300 dark:text-slate-200 text-slate-700 hover:border-indigo-500/50 min-h-[44px] inline-flex items-center justify-center shrink-0"
                            >
                              {language === 'hi' ? 'परिणाम' : 'Result'}
                            </Link>
                          )}
                          <Link
                            className={`flex-1 sm:flex-initial px-4 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 min-h-[44px] transition-colors active:scale-98 shadow-sm ${
                              exhausted
                                ? 'dark:bg-slate-800 bg-slate-100 text-slate-400 border border-slate-300 pointer-events-none'
                                : hasIncomplete
                                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 font-black'
                                  : 'bg-indigo-600 hover:bg-indigo-500 text-white font-bold border border-indigo-400/20'
                            }`}
                            onClick={(event) => {
                              if (exhausted || !user) {
                                event.preventDefault();
                                setNotice(exhausted ? t('limitReached') : t('signInToStartTest'));
                                return;
                              }
                              sessionStorage.setItem('last_quiz_return_url', location.pathname);
                            }}
                            onMouseEnter={warmQuiz}
                            onTouchStart={warmQuiz}
                            to={targetUrl}
                            state={{ returnTo: location.pathname, autoResume: hasIncomplete, reattempt: isRetake }}
                          >
                            <span>
                              {hasIncomplete
                                ? (language === 'hi' ? 'टेस्ट जारी रखें' : 'Resume Test')
                                : exhausted
                                  ? t('limitReached')
                                  : isRetake
                                    ? (language === 'hi' ? 'पुनः प्रयास' : 'Retake Test')
                                    : t('startTest')}
                            </span>
                            <Play size={13} />
                          </Link>
                        </div>
                      </div>
                    );
                  })
                )}
              </section>
            )}

            {/* Tab 3: Notes & PDFs */}
            {activeTab === 'notes' && (
              <section className="space-y-3">
                {!isNotesUnlocked && !accessLoading && !accessError && (
                  <div className="p-4 sm:p-5 rounded-2xl dark:bg-gradient-to-r dark:from-indigo-950/50 dark:to-slate-800/70 bg-indigo-50/90 border dark:border-indigo-500/30 border-indigo-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-500 dark:text-indigo-300 shrink-0">
                        <LockKeyhole size={18} />
                      </div>
                      <div>
                        <strong className="text-sm font-black dark:text-white text-slate-900 block">
                          {notesPricing.checkoutTarget
                            ? (language === 'hi' ? `नोट्स अनलॉक · ₹${notesPricing.checkoutTarget.basePrice.toLocaleString('en-IN')}` : `Unlock Notes · ₹${notesPricing.checkoutTarget.basePrice.toLocaleString('en-IN')}`)
                            : (language === 'hi' ? 'प्रीमियम अध्याय नोट्स' : 'Premium Chapter Notes')}
                        </strong>
                        <span className="text-xs text-slate-600 dark:text-slate-300 font-medium block">
                          {language === 'hi'
                            ? 'नोट्स एक्सेस परीक्षा टेस्ट से अलग है — केवल नोट्स पढ़ने और PDF प्रिंट करने के लिए अनलॉक करें।'
                            : 'Notes access is separate from Exam tests — unlocks structured book reader & branded PDF print.'}
                        </span>
                      </div>
                    </div>

                    {notesPricing.checkoutTarget && (
                      <button
                        type="button"
                        className="w-full sm:w-auto px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black shadow-xs flex items-center justify-center gap-1.5 min-h-[44px] transition-colors shrink-0"
                        disabled={!user || accessLoading}
                        onClick={() => setCheckoutItem(notesPricing.checkoutTarget)}
                      >
                        <span>
                          {language === 'hi'
                            ? `नोट्स खरीदें · ₹${notesPricing.checkoutTarget.basePrice}`
                            : `Buy Notes · ₹${notesPricing.checkoutTarget.basePrice}`}
                        </span>
                        <ArrowRight size={14} />
                      </button>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between px-1">
                  <div>
                    <div className="text-[10px] uppercase font-bold text-amber-500 tracking-wider">
                      {t('readReviseRemember').toLocaleUpperCase(language === 'hi' ? 'hi-IN' : 'en-US')}
                    </div>
                    <h2 className="text-base font-black dark:text-white text-slate-900">{t('notesPdfs')}</h2>
                  </div>
                  <span className="text-xs font-bold dark:text-slate-300 text-slate-700">
                    {resources.length} {t('resources')}
                  </span>
                </div>

                {resourcesLoading ? (
                  <p className="text-xs dark:text-slate-400 text-slate-600 font-medium">{t('loadingResources')}</p>
                ) : resourcesError ? (
                  <p className="text-xs text-rose-500 font-medium">{resourcesError}</p>
                ) : !resources.length ? (
                  <div className="p-8 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 text-center space-y-2">
                    <FileText size={24} className="mx-auto text-indigo-400 opacity-60" />
                    <strong className="block text-sm dark:text-white text-slate-900">{t('noPublishedNotes')}</strong>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{t('resourceCheckBack')}</span>
                  </div>
                ) : (
                  resources.map((resource) => {
                    const bookmarked = bookmarks.some((bookmark) => bookmark.resource_id === resource.id);
                    const isPreview = Boolean(resource.is_free_preview);
                    const isBookNote = isStructuredNoteResource(resource);
                    const canRead = Boolean(isPreview || isNotesUnlocked);

                    return (
                      <article
                        key={resource.id}
                        className="p-3.5 sm:p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl dark:bg-indigo-500/10 bg-indigo-50 border dark:border-indigo-500/20 border-indigo-200 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                            {isBookNote ? <BookOpen size={18} /> : <FileText size={18} />}
                          </div>
                          <div className="min-w-0">
                            <strong className="text-xs sm:text-sm font-bold dark:text-white text-slate-900 block truncate">
                              {resource.title}
                            </strong>
                            <div className="text-xs sm:text-sm dark:text-slate-400 text-slate-500 flex items-center gap-2 flex-wrap">
                              {isBookNote && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/12 text-indigo-600 dark:text-indigo-300 border border-indigo-500/25">
                                  {language === 'hi' ? 'बुक नोट्स' : 'Interactive Note'}
                                </span>
                              )}
                              {resource.block_count > 0 && <span>{resource.block_count} blocks</span>}
                              {resource.file_size && <span>{resource.file_size}</span>}
                              {resource.page_count && <span>{resource.page_count} {t('pages')}</span>}
                              <span className={canRead ? 'text-emerald-500 dark:text-emerald-400 font-bold' : 'text-amber-500 font-bold'}>
                                {isPreview ? t('freePreview') : canRead ? (language === 'hi' ? 'अनलॉक' : 'Unlocked') : t('locked')}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl dark:bg-slate-800 bg-slate-100 flex items-center justify-center text-slate-500 hover:text-amber-500 transition-colors"
                            disabled={bookmarkBusy === resource.id}
                            onClick={() => toggleBookmark(resource)}
                            aria-label={bookmarked ? `Remove bookmark for ${resource.title}` : `Bookmark ${resource.title}`}
                          >
                            {bookmarked ? <BookmarkCheck size={16} className="text-amber-500" /> : <Bookmark size={16} />}
                          </button>

                          <button
                            type="button"
                            className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1 min-h-[44px] ${
                              canRead
                                ? 'bg-indigo-600 hover:bg-indigo-500 border border-indigo-400/30 text-white shadow-xs'
                                : notesPricing.checkoutTarget
                                  ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                                  : 'dark:bg-slate-800 bg-slate-100 text-slate-400 border border-slate-300'
                            }`}
                            disabled={readerLoading === resource.id || (!canRead && !notesPricing.checkoutTarget)}
                            onClick={() => openResource(resource)}
                          >
                            {!canRead ? <LockKeyhole size={13} /> : <BookOpen size={13} />}
                            <span>
                              {readerLoading === resource.id
                                ? t('opening')
                                : canRead
                                  ? t('readDocument')
                                  : notesPricing.checkoutTarget
                                    ? (language === 'hi' ? `₹${notesPricing.checkoutTarget.basePrice} अनलॉक` : `Unlock ₹${notesPricing.checkoutTarget.basePrice}`)
                                    : t('locked')}
                            </span>
                          </button>
                        </div>
                      </article>
                    );
                  })
                )}
              </section>
            )}

            {/* Back link */}
            <div className="pt-2">
              <Link
                to={`/folder/${folder.id}`}
                className="inline-flex items-center gap-1.5 text-xs font-bold dark:text-indigo-400 text-indigo-600 hover:underline min-h-[44px]"
              >
                <ArrowLeft size={14} /> <span>Back to {folder.title}</span>
              </Link>
            </div>
          </>
        )}

        {reader && <PdfReaderModal resource={reader.resource} url={reader.url} onClose={() => setReader(null)} />}
        {checkoutItem && (
          <CheckoutModal
            {...checkoutItem}
            onClose={() => setCheckoutItem(null)}
            onCompleted={() => setAccessRefreshKey((value) => value + 1)}
          />
        )}
        {practiceActive && (activePracticeSetQuestions?.length > 0 || practiceQuestions.length > 0) && (
          <QuestionPracticeModal
            questions={activePracticeSetQuestions || practiceQuestions}
            chapterTitle={activePracticeSetTitle || chapter.title}
            subject={chapter.subject}
            onClose={() => {
              setPracticeActive(false);
              setActivePracticeSetQuestions(null);
            }}
          />
        )}
      </div>
  );
}
