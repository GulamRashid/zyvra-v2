import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  FileText,
  Mic,
  MicOff,
  Search,
  Sparkles,
  Target,
  TrendingUp,
  Trophy,
  WalletCards,
  X,
  Zap
} from 'lucide-react';
import { Link } from 'react-router-dom';
import OnboardingModal from './OnboardingModal';
import HeroCarousel from '../../components/student/HeroCarousel';
import ShareAndEarnCard from '../../components/common/ShareAndEarnCard';
import AnimatedLucideIcon from '../../components/common/AnimatedLucideIcon';
import ContentIcon from '../../components/common/ContentIcon';
import useModalBack from '../../hooks/useModalBack';
import { useAuth } from '../../context/AuthContext';
import { useStudentStats } from '../../context/StudentStatsContext';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import useContentCatalog from '../../hooks/useContentCatalog';
import {
  clearRecentSearches,
  getHighlightSegments,
  getRecentSearches,
  saveRecentSearch,
  smartSearch
} from '../../lib/smartSearch';
import useSyllabusProgress from '../../hooks/useSyllabusProgress';
import { SYLLABUS_STATUS } from '../../lib/syllabusProgress';
import { resolveBoosterTrack } from '../../lib/boosterTrack';
import { getExamCategory, isPublished, sortContentItems } from '../../lib/content';
import { resolveEnrolledExams } from '../../lib/homeHubConfig';
import { getRecommendedPractice } from '../../lib/recommendations';

function getCleanTestTitle(rawTitle = '', chapterTitle = '') {
  const raw = String(rawTitle || '').trim();
  const chap = String(chapterTitle || '').trim();
  const setMatch = raw.match(/\b(Test\s*Set\s*\d+|Practice\s*Set\s*\d+|Mock\s*Test\s*\d+|Set\s*\d+)\b/i);
  if (chap && raw !== chap && (raw.toLowerCase().includes(chap.toLowerCase().slice(0, 12)) || setMatch)) {
    if (setMatch) return setMatch[1];
    return raw.replace(chap, '').replace(/^[\s:\-·]+|[\s:\-·]+$/g, '') || raw;
  }
  return raw;
}

const utilityTiles = [
  {
    id: 'bookmarks',
    titleEn: 'Bookmarks',
    titleHi: 'बुकमार्क्स',
    path: '/bookmarks',
    icon: Bookmark,
    color: 'text-indigo-600 dark:text-indigo-400'
  },
  {
    id: 'wallet',
    titleEn: 'Wallet',
    titleHi: 'वॉलेट',
    path: '/wallet',
    icon: WalletCards,
    color: 'text-emerald-600 dark:text-emerald-400'
  },
  {
    id: 'mistakes',
    titleEn: 'Mistakes',
    titleHi: 'गलतियाँ',
    path: '/toolbox?tab=mistakes',
    icon: Target,
    color: 'text-rose-600 dark:text-rose-400'
  },
  {
    id: 'analytics',
    titleEn: 'Analytics',
    titleHi: 'प्रदर्शन',
    path: '/analytics',
    icon: TrendingUp,
    color: 'text-amber-600 dark:text-amber-400'
  }
];

export default function StudentHome() {
  const { profile, guest, user, supabase, refreshAccount } = useAuth();
  const {
    allAttempts,
    completedAttempts: attempts,
    todayQuestionsSolved,
    loading: statsLoading,
    refreshStats
  } = useStudentStats();
  const { language } = useThemeLanguage();
  const { exams, folders, chapters } = useContentCatalog();
  const { exams: syllabusExams, nextBestChapter: rawNextChapter, loading: syllabusLoading } = useSyllabusProgress();

  const [availableTests, setAvailableTests] = useState(() => {
    try {
      const raw = localStorage.getItem('zyvra_cached_home_tests_v1');
      const parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed?.items) ? parsed.items : [];
    } catch {
      return [];
    }
  });
  const [testsLoading, setTestsLoading] = useState(() => {
    if (!supabase) return false;
    try {
      const raw = localStorage.getItem('zyvra_cached_home_tests_v1');
      const parsed = raw ? JSON.parse(raw) : null;
      return !(Array.isArray(parsed?.items) && parsed.items.length > 0);
    } catch {
      return true;
    }
  });
  const [dashboardError, setDashboardError] = useState('');
  const [overviewRetry, setOverviewRetry] = useState(0);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchCategory, setSearchCategory] = useState('all');
  const [recentSearches, setRecentSearches] = useState(() => getRecentSearches(user?.id));
  const [voiceListening, setVoiceListening] = useState(false);
  const recognitionRef = useRef(null);
  const speechSupported = typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  const [examPickerOpen, setExamPickerOpen] = useState(false);
  const [selectedExamId, setSelectedExamId] = useState(() => {
    try {
      return localStorage.getItem(`zyvra_target_exam_${user?.id || 'guest'}`) || '';
    } catch {
      return '';
    }
  });
  const [userGrants, setUserGrants] = useState(() => {
    if (!user?.id) return [];
    try {
      const raw = sessionStorage.getItem(`zyvra_cached_grants_${user.id}`);
      const parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed?.grants) ? parsed.grants : [];
    } catch {
      return [];
    }
  });
  const [activeIconId, setActiveIconId] = useState(null);
  const searchBoxRef = useRef(null);
  const examPickerRef = useRef(null);

  useModalBack(inviteModalOpen, () => setInviteModalOpen(false), 'referral-invite');

  // AuthContext & StudentStatsContext already hydrate on session init.
  // Avoid redundant double-fetching on StudentHome mount to cut load latency.

  // Load available tests from Supabase (stale-while-revalidate)
  useEffect(() => {
    let active = true;
    const loadTests = async () => {
      if (!supabase) {
        setTestsLoading(false);
        return;
      }
      setDashboardError('');

      try {
        const testsRes = await supabase
          .from('tests')
          .select('id, title, exam_id, folder_id, chapter_id, status, duration_minutes, total_marks, is_free, coin_reward_enabled, created_at')
          .in('status', ['published', 'live', 'available']);

        if (!active) return;
        if (testsRes.error) {
          console.warn('Dashboard tests query error:', testsRes.error);
        } else {
          const freshTests = testsRes.data || [];
          setAvailableTests(freshTests);
          try {
            localStorage.setItem('zyvra_cached_home_tests_v1', JSON.stringify({ items: freshTests, ts: Date.now() }));
          } catch { /* ignore storage quota */ }
        }
      } catch (err) {
        console.error('Overview loading failed:', err);
        if (active) {
          setDashboardError('Could not load dashboard data.');
        }
      } finally {
        if (active) setTestsLoading(false);
      }
    };

    void loadTests();
    return () => {
      active = false;
    };
  }, [supabase, overviewRetry]);

  // Load user_access grants
  useEffect(() => {
    if (!supabase || !user?.id) return undefined;
    let active = true;

    const loadGrants = async () => {
      try {
        const grantsRes = await supabase
          .from('user_access')
          .select('item_type, item_id, is_active, status, expires_at')
          .eq('user_id', user.id);

        if (!active) return;
        if (!grantsRes.error && Array.isArray(grantsRes.data)) {
          setUserGrants(grantsRes.data);
          try {
            sessionStorage.setItem(
              `zyvra_cached_grants_${user.id}`,
              JSON.stringify({ grants: grantsRes.data, ts: Date.now() })
            );
          } catch { /* ignore quota */ }
        }
      } catch {
        // fallback to cached grants
      }
    };

    void loadGrants();
    return () => {
      active = false;
    };
  }, [supabase, user?.id]);

  // Dismiss search dropdown & exam picker on outside click or Escape
  useEffect(() => {
    if (!searchFocused && !examPickerOpen) return undefined;
    const handleOutside = (event) => {
      if (event.type === 'keydown' && event.key === 'Escape') {
        setSearchFocused(false);
        setExamPickerOpen(false);
        return;
      }
      if (event.type === 'pointerdown') {
        if (searchFocused && !searchBoxRef.current?.contains(event.target)) {
          setSearchFocused(false);
        }
        if (examPickerOpen && !examPickerRef.current?.contains(event.target)) {
          setExamPickerOpen(false);
        }
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('keydown', handleOutside);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('keydown', handleOutside);
    };
  }, [searchFocused, examPickerOpen]);

  useEffect(() => {
    if (!inviteModalOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setInviteModalOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [inviteModalOpen]);

  const publishedExams = useMemo(
    () => sortContentItems(exams.filter(isPublished)),
    [exams]
  );

  const chapterExamMap = useMemo(() => {
    const folderExam = new Map((folders || []).map((f) => [f.id, f.exam_id]));
    const map = new Map();
    (chapters || []).forEach((ch) => {
      const exId = folderExam.get(ch.folder_id);
      if (exId) map.set(ch.id, exId);
    });
    return map;
  }, [folders, chapters]);

  // Resolve active target exam (explicit user pick -> profile preference -> first published exam -> ALL)
  const activeTargetExam = useMemo(() => {
    if (selectedExamId === 'ALL') return null;
    if (selectedExamId) {
      const matched = publishedExams.find((e) => e.id === selectedExamId);
      if (matched) return matched;
    }
    const profileGoal = Array.isArray(profile?.target_exams) ? profile.target_exams[0] : '';
    if (profileGoal) {
      const goalLower = String(profileGoal).toLowerCase();
      const matched = publishedExams.find((e) => String(e.title || '').toLowerCase().includes(goalLower));
      if (matched) return matched;
    }
    return publishedExams[0] || null;
  }, [selectedExamId, publishedExams, profile?.target_exams]);

  const handleSelectExam = (examId) => {
    setSelectedExamId(examId);
    setExamPickerOpen(false);
    try {
      localStorage.setItem(`zyvra_target_exam_${user?.id || 'guest'}`, examId);
    } catch { /* ignore quota */ }
  };

  const primarySyllabusExam = useMemo(() => {
    if (!syllabusExams?.length) return null;
    if (activeTargetExam) {
      const match = syllabusExams.find((e) => e.examId === activeTargetExam.id);
      if (match) return match;
    }
    return syllabusExams.find((e) => String(e.title || '').toLowerCase().includes('ncert')) || syllabusExams[0];
  }, [syllabusExams, activeTargetExam]);

  const dashboardLoading = statsLoading || testsLoading;

  const scopedTests = useMemo(() => {
    if (!activeTargetExam) return availableTests;
    const filtered = availableTests.filter((t) => {
      const resolvedExamId = t.exam_id || chapterExamMap.get(t.chapter_id);
      return !resolvedExamId || resolvedExamId === activeTargetExam.id;
    });
    return filtered.length > 0 ? filtered : availableTests;
  }, [availableTests, activeTargetExam, chapterExamMap]);

  const resumeAttempt = useMemo(() => {
    const inProgress = (allAttempts || []).find((a) => {
      const status = String(a.status || '').toLowerCase();
      return status === 'in_progress' || status === 'paused' || status === 'active';
    });
    if (!inProgress) return null;
    const matchedTest = availableTests.find((t) => t.id === inProgress.test_id);
    return matchedTest ? { ...inProgress, testTitle: matchedTest.title } : null;
  }, [allAttempts, availableTests]);

  const dailyTarget = Number(profile?.daily_goal_target || 20);
  const goalPercent = Math.min(100, Math.round((todayQuestionsSolved / Math.max(1, dailyTarget)) * 100));

  const recommendation = useMemo(() => getRecommendedPractice({
    attempts: allAttempts,
    tests: scopedTests,
    chapters
  }), [allAttempts, scopedTests, chapters]);

  const hasPriorOrActiveTest = Boolean(resumeAttempt) || attempts.length > 0;
  const showContinueSection = Boolean(resumeAttempt || (attempts.length > 0 && recommendation));

  // First-Time Starter Target (used when student has 0 attempts)
  const starterTarget = useMemo(() => {
    const freeTest = scopedTests.find((t) => t.is_free) || scopedTests[0];
    if (freeTest) {
      const chap = chapters.find((c) => c.id === freeTest.chapter_id);
      return {
        path: `/quiz/${freeTest.id}`,
        title: chap?.title || getCleanTestTitle(freeTest.title, ''),
        subtitle: `${getCleanTestTitle(freeTest.title, chap?.title || '')} · ${Number(freeTest.duration_minutes) || 10} min`,
        durationMinutes: Number(freeTest.duration_minutes) || 10
      };
    }
    const freeChapter = chapters.find((c) => isPublished(c) && c.access_mode === 'free') || chapters.find(isPublished);
    if (freeChapter) {
      return {
        path: `/chapter/${freeChapter.id}`,
        title: freeChapter.title,
        subtitle: language === 'hi' ? '10 प्रश्नों का अध्याय मिनी-टेस्ट' : '10-Question Chapter Mini-Test',
        durationMinutes: 8
      };
    }
    return {
      path: '/tests',
      title: activeTargetExam?.title || (language === 'hi' ? 'फ्री अभ्यास टेस्ट' : 'Free Starter Practice'),
      subtitle: language === 'hi' ? 'तुरंत टेस्ट और समाधान देखें' : 'Instant mini-tests & detailed solutions',
      durationMinutes: 10
    };
  }, [scopedTests, chapters, activeTargetExam, language]);

  // Enrolled Exams
  const enrolledExams = useMemo(
    () => resolveEnrolledExams({ exams, folders, grants: userGrants }),
    [exams, folders, userGrants]
  );

  // Distinct Daily Quick Sprint (strictly excludes Continue / Starter test IDs so never duplicate!)
  const dynamicExams = useMemo(() => {
    const totalFreeCount = chapters.filter((c) => c.access_mode === 'free' && isPublished(c)).length;
    return publishedExams.map((exam) => ({
      id: exam.id,
      title: exam.title,
      category: getExamCategory(exam),
      freeCount: totalFreeCount,
      subtitle: exam.description || 'Chapter tests & practice questions',
      icon: exam.icon_url || exam.icon || 'GraduationCap',
      path: `/explore/${exam.slug || exam.id}`
    }));
  }, [publishedExams, chapters]);

  const boosterTarget = useMemo(() => {
    const excludedId = showContinueSection ? recommendation?.test?.id : null;
    const attemptedSet = new Set((allAttempts || []).map((a) => a.test_id).filter(Boolean));
    const candidates = scopedTests.filter((t) => t.id && t.id !== excludedId);
    const unattemptedFree = candidates.find((t) => !attemptedSet.has(t.id) && t.is_free);
    const unattemptedAny = candidates.find((t) => !attemptedSet.has(t.id));
    const fallbackDifferent = candidates.find((t) => t.is_free) || candidates[0];
    const picked = unattemptedFree || unattemptedAny || fallbackDifferent || null;

    if (picked) {
      const chap = chapters.find((c) => c.id === picked.chapter_id);
      return {
        path: `/quiz/${picked.id}`,
        title: chap?.title || getCleanTestTitle(picked.title, ''),
        meta: `${Number(picked.duration_minutes) || 10} min`
      };
    }
    return {
      path: '/tests?tab=tests',
      title: null,
      meta: null
    };
  }, [scopedTests, showContinueSection, recommendation?.test?.id, allAttempts, chapters]);

  // Unified Smart Search Index (Exams + Folders + Chapters + Tests + Study Tools)
  const searchIndex = useMemo(() => {
    const folderMap = new Map((folders || []).map((f) => [f.id, f]));
    const examMap = new Map((publishedExams || []).map((e) => [e.id, e]));
    const getFolderPath = (folderId) => {
      const chain = [];
      const seen = new Set();
      let curr = folderId ? folderMap.get(folderId) : null;
      while (curr && !seen.has(curr.id)) {
        seen.add(curr.id);
        chain.unshift(curr);
        const parentId = curr.parent_folder_id || curr.parent_id;
        curr = parentId ? folderMap.get(parentId) : null;
      }
      return chain;
    };

    const items = [];
    publishedExams.forEach((ex) => {
      items.push({
        id: `ex-${ex.id}`,
        category: 'exam',
        type: language === 'hi' ? 'परीक्षा' : 'Exam',
        title: ex.title,
        subtitle: language === 'hi' ? 'पूरा पाठ्यक्रम व टेस्ट सीरीज' : 'Complete syllabus & test series',
        keywords: `${ex.slug || ''} ${ex.description || ''} exam pariksha`,
        path: `/explore/${ex.slug || ex.id}`
      });
    });

    (folders || []).forEach((f) => {
      if (!isPublished(f)) return;
      const chain = getFolderPath(f.id);
      const examTitle = chain.find((c) => c.exam_id)?.exam_id ? examMap.get(chain.find((c) => c.exam_id).exam_id)?.title : '';
      const parentTitle = chain.length > 1 ? chain[chain.length - 2]?.title : '';
      items.push({
        id: `fl-${f.id}`,
        category: 'chapter',
        type: language === 'hi' ? 'विषय / कक्षा' : 'Subject',
        title: f.title,
        subtitle: [examTitle, parentTitle].filter(Boolean).join(' • ') || (language === 'hi' ? 'फ़ोल्डर खोलें' : 'Browse folder'),
        keywords: `${f.slug || ''} ${f.description || ''} ${chain.map((c) => c.title).join(' ')}`,
        path: `/folder/${f.id}`
      });
    });

    (chapters || []).forEach((ch) => {
      if (!isPublished(ch)) return;
      const chain = getFolderPath(ch.folder_id);
      const context = chain.map((c) => c.title).filter(Boolean).join(' • ');
      items.push({
        id: `ch-${ch.id}`,
        category: 'chapter',
        type: language === 'hi' ? 'अध्याय' : 'Chapter',
        title: ch.title,
        subtitle: context || ch.subject || '',
        keywords: `${ch.subject || ''} ${ch.description || ''} ${context} chapter adhyay notes`,
        path: `/chapter/${ch.id}`
      });
    });

    scopedTests.forEach((t) => {
      const ch = t.chapter_id ? (chapters || []).find((c) => c.id === t.chapter_id) : null;
      const chain = getFolderPath(ch?.folder_id || t.folder_id);
      const context = chain.map((c) => c.title).filter(Boolean).join(' • ');
      items.push({
        id: `t-${t.id}`,
        category: 'test',
        type: t.test_type === 'full_mock' ? (language === 'hi' ? 'फुल मॉक' : 'Full Mock') : (language === 'hi' ? 'टेस्ट' : 'Test'),
        title: t.title,
        subtitle: [context, t.duration_minutes ? `${t.duration_minutes} min` : ''].filter(Boolean).join(' • '),
        keywords: `${t.description || ''} ${t.test_type || ''} ${context} quiz mock test`,
        path: `/quiz/${t.id}`
      });
    });

    const quickTools = [
      { id: 'notes-hub', title: language === 'hi' ? 'नोट्स और PDF हब' : 'Notes & PDFs Hub', subtitle: language === 'hi' ? 'अध्यायवार अध्ययन नोट्स' : 'Chapter-wise study notes', keywords: 'notes pdf summary revision', path: '/notes' },
      { id: 'syllabus-tracker', title: language === 'hi' ? 'सिलेबस ट्रैकर' : 'Syllabus Tracker', subtitle: language === 'hi' ? 'अपनी प्रगति देखें' : 'Track chapter mastery', keywords: 'syllabus tracker progress weak topics', path: '/syllabus' },
      { id: 'study-toolbox', title: language === 'hi' ? 'AI गुरु और स्टडी टूल्स' : 'AI Guru & Study Tools', subtitle: language === 'hi' ? 'कैलकुलेटर, पोमोडोरो, फ़्लैशकार्ड्स, मैप' : 'Calculator, Pomodoro, Flashcards, Map', keywords: 'ai guru calculator pomodoro flashcards mistake notebook constitution articles india map formula', path: '/toolbox' },
      { id: 'bookmarks', title: language === 'hi' ? 'सेव किए गए प्रश्न' : 'Saved Bookmarks', subtitle: language === 'hi' ? 'रिवीजन बुकमार्क' : 'Quick revision list', keywords: 'bookmark saved revision', path: '/bookmarks' },
      { id: 'analytics', title: language === 'hi' ? 'परफॉर्मेंस एनालिटिक्स' : 'Performance & Analytics', subtitle: language === 'hi' ? 'सटीकता और रैंक' : 'Accuracy & test history', keywords: 'analytics history score rank report', path: '/analytics' },
      { id: 'wallet', title: language === 'hi' ? 'रिवॉर्ड वॉलेट (कॉइन्स)' : 'Rewards Wallet (Coins)', subtitle: language === 'hi' ? 'कॉइन बैलेंस और रेफरल' : 'Coin balance & referrals', keywords: 'wallet coins rewards referral earn', path: '/wallet' }
    ];
    quickTools.forEach((tool) => {
      items.push({
        id: `tool-${tool.id}`,
        category: 'tool',
        type: language === 'hi' ? 'टूल' : 'Tool',
        title: tool.title,
        subtitle: tool.subtitle,
        keywords: tool.keywords,
        path: tool.path
      });
    });

    return items;
  }, [publishedExams, folders, chapters, scopedTests, language]);

  const { results: searchResults, suggestion: searchSuggestion } = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return { results: [], suggestion: null };
    const filteredPool = searchCategory === 'all'
      ? searchIndex
      : searchIndex.filter((item) => item.category === searchCategory);
    return smartSearch(filteredPool, q, { limit: 8 });
  }, [searchIndex, searchQuery, searchCategory]);

  const handleSelectSearchQuery = (nextQuery) => {
    setSearchQuery(nextQuery);
    setSearchFocused(true);
    setRecentSearches(saveRecentSearch(user?.id, nextQuery));
  };

  const handleToggleVoiceSearch = () => {
    if (!speechSupported) return;
    if (voiceListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setVoiceListening(false);
      return;
    }
    try {
      const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      const rec = new Recognition();
      rec.lang = language === 'hi' ? 'hi-IN' : 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onstart = () => setVoiceListening(true);
      rec.onend = () => setVoiceListening(false);
      rec.onerror = () => setVoiceListening(false);
      rec.onresult = (event) => {
        const transcript = event?.results?.[0]?.[0]?.transcript || '';
        if (transcript.trim()) {
          handleSelectSearchQuery(transcript.trim());
        }
      };
      recognitionRef.current = rec;
      rec.start();
    } catch {
      setVoiceListening(false);
    }
  };

  const renderHighlightedText = (text) => {
    const segs = getHighlightSegments(text, searchQuery);
    return segs.map((seg, idx) => (
      seg.match
        ? <mark key={idx} className="bg-amber-200/70 dark:bg-amber-400/25 text-inherit rounded px-0.5 font-extrabold">{seg.text}</mark>
        : <span key={idx}>{seg.text}</span>
    ));
  };

  // Core 2x2 Balanced Study Hub Cards
  const coreStudyHub = useMemo(() => {
    const examPath = activeTargetExam ? `/explore/${activeTargetExam.slug || activeTargetExam.id}` : '/explore';
    const examTitle = activeTargetExam?.title || '';
    const shortExam = examTitle.split('(')[0].trim();
    return [
      {
        id: 'mock_tests',
        titleEn: 'Mock Tests',
        titleHi: 'मॉक टेस्ट',
        subtitleEn: scopedTests.length > 0 ? `${scopedTests.length} live & chapter sets` : 'Full mocks & PYQs',
        subtitleHi: scopedTests.length > 0 ? `${scopedTests.length} लाइव व प्रैक्टिस सेट` : 'फुल मॉक्स व PYQs',
        path: '/tests',
        icon: Trophy,
        accent: 'bg-amber-500/12 border-amber-500/25 text-amber-600 dark:text-amber-400'
      },
      {
        id: 'chapter_tests',
        titleEn: 'Chapter Tests',
        titleHi: 'अध्याय टेस्ट',
        subtitleEn: shortExam ? `${shortExam} syllabus` : '10-Q chapter mini-tests',
        subtitleHi: shortExam ? `${shortExam} सिलेबस` : '10-सवालों के मिनी-टेस्ट',
        path: examPath,
        icon: Compass,
        accent: 'bg-indigo-500/12 border-indigo-500/25 text-indigo-600 dark:text-indigo-400'
      },
      {
        id: 'notes',
        titleEn: 'Notes & PDFs',
        titleHi: 'नोट्स एवं PDF',
        subtitleEn: 'Chapter study PDFs',
        subtitleHi: 'अध्याय-वार नोट्स एवं PDF',
        path: '/notes',
        icon: FileText,
        accent: 'bg-emerald-500/12 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
      },
      {
        id: 'ai_guru',
        titleEn: 'AI Guru & Tools',
        titleHi: 'AI गुरु व टूल्स',
        subtitleEn: 'Instant doubts & revision',
        subtitleHi: 'तुरंत डाउट व रिवीजन टूल्स',
        path: '/toolbox',
        icon: Sparkles,
        accent: 'bg-purple-500/12 border-purple-500/25 text-purple-600 dark:text-purple-400'
      }
    ];
  }, [activeTargetExam, scopedTests.length]);

  const shouldShowOnboarding = Boolean(
    user && !guest && profile &&
    (profile.onboarding_completed === false || profile.onboarding_completed === null)
  );

  const activeExamBadgeLabel = activeTargetExam
    ? activeTargetExam.title.split('(')[0].trim()
    : (language === 'hi' ? 'सभी परीक्षाएं' : 'All Exams');
  const activeExamShortLabel = activeTargetExam
    ? activeExamBadgeLabel.split(/\s+/)[0]
    : activeExamBadgeLabel;

  return (
    <div className="w-full max-w-4xl min-w-0 mx-auto space-y-3.5 sm:space-y-5 pb-6 text-slate-800 dark:text-slate-100">
      {shouldShowOnboarding && <OnboardingModal />}

      {/* ======================================================== */}
      {/* 1. SEARCH BAR + TARGET EXAM SWITCHER (JAKOB'S LAW)       */}
      {/* ======================================================== */}
      <section className="flex items-center gap-2 pt-0.5 relative z-20" aria-label={language === 'hi' ? 'खोज और परीक्षा चुनें' : 'Search and Target Exam'}>
        <div ref={searchBoxRef} className="relative flex-1 min-w-0">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input
            id="home-global-search"
            name="homeSearch"
            type="text"
            role="searchbox"
            inputMode="search"
            value={searchQuery}
            onFocus={() => setSearchFocused(true)}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchFocused(true);
            }}
            placeholder={language === 'hi' ? 'टेस्ट, अध्याय खोजें…' : 'Search tests, chapters…'}
            className={`w-full h-11 min-h-[44px] pl-10 ${searchQuery && speechSupported ? 'pr-20' : 'pr-11'} rounded-2xl dark:bg-[#1E293B] bg-white border dark:border-slate-700/80 border-slate-200 text-xs sm:text-sm font-medium text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 shadow-xs`}
            aria-label={language === 'hi' ? 'टेस्ट या अध्याय खोजें' : 'Search tests or chapters'}
          />
          <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label={language === 'hi' ? 'खोज साफ़ करें' : 'Clear search'}
                className="w-9 h-9 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
              >
                <X size={15} />
              </button>
            )}
            {speechSupported && (
              <button
                type="button"
                onClick={handleToggleVoiceSearch}
                aria-label={language === 'hi' ? 'बोलकर खोजें' : 'Voice search'}
                title={language === 'hi' ? 'बोलकर खोजें' : 'Voice search'}
                className={`w-9 h-9 flex items-center justify-center rounded-xl transition-colors ${
                  voiceListening
                    ? 'bg-rose-500 text-white animate-pulse'
                    : 'text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-300'
                }`}
              >
                {voiceListening ? <MicOff size={15} /> : <Mic size={15} />}
              </button>
            )}
          </div>

          {searchFocused && (
            <div className="absolute left-0 right-0 top-[calc(100%+6px)] rounded-2xl dark:bg-[#0F172A] bg-white border dark:border-slate-700 border-slate-200 shadow-2xl overflow-hidden z-30">
              {searchQuery.trim().length === 0 ? (
                <div className="p-3 space-y-3">
                  {recentSearches.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between px-0.5">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {language === 'hi' ? 'हाल की खोज' : 'Recent Searches'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            clearRecentSearches(user?.id);
                            setRecentSearches([]);
                          }}
                          className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                        >
                          {language === 'hi' ? 'साफ़ करें' : 'Clear'}
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {recentSearches.map((term) => (
                          <button
                            key={term}
                            type="button"
                            onClick={() => handleSelectSearchQuery(term)}
                            className="px-2.5 py-1 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-indigo-50 hover:text-indigo-700 dark:hover:bg-indigo-500/20 dark:hover:text-indigo-300 transition-colors"
                          >
                            {term}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-0.5 block">
                      {language === 'hi' ? 'लोकप्रिय खोज' : 'Quick Topics'}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {(language === 'hi'
                        ? ['विज्ञान', 'इतिहास', 'भूगोल', 'संविधान', 'फुल मॉक', 'PYQ']
                        : ['Science', 'History', 'Geography', 'Polity', 'Full Mock', 'PYQ']
                      ).map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => handleSelectSearchQuery(chip)}
                          className="px-2.5 py-1 rounded-xl text-xs font-bold border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/70 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:border-indigo-400 transition-colors"
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {/* Category tabs inside dropdown */}
                  <div className="flex items-center gap-1 px-2.5 py-2 border-b dark:border-slate-800 border-slate-100 overflow-x-auto no-scrollbar">
                    {[
                      { id: 'all', en: 'All', hi: 'सभी' },
                      { id: 'chapter', en: 'Chapters', hi: 'अध्याय' },
                      { id: 'test', en: 'Tests', hi: 'टेस्ट' },
                      { id: 'exam', en: 'Exams', hi: 'परीक्षा' },
                      { id: 'tool', en: 'Tools', hi: 'टूल्स' }
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSearchCategory(tab.id)}
                        className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                          searchCategory === tab.id
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {language === 'hi' ? tab.hi : tab.en}
                      </button>
                    ))}
                  </div>

                  {searchSuggestion && (
                    <div className="px-3.5 py-2 text-[11px] bg-amber-50/80 dark:bg-amber-950/30 border-b dark:border-amber-500/20 border-amber-200 text-amber-800 dark:text-amber-200 flex items-center gap-1">
                      <span>{language === 'hi' ? 'क्या आपका मतलब था:' : 'Showing results for:'}</span>
                      <button
                        type="button"
                        onClick={() => handleSelectSearchQuery(searchSuggestion)}
                        className="font-extrabold underline"
                      >
                        {searchSuggestion}
                      </button>
                    </div>
                  )}

                  {searchResults.length > 0 ? (
                    <div className="divide-y dark:divide-slate-800 divide-slate-100 max-h-[340px] overflow-y-auto">
                      {searchResults.map((hit) => (
                        <Link
                          key={hit.id}
                          to={hit.path}
                          onClick={() => {
                            setRecentSearches(saveRecentSearch(user?.id, searchQuery));
                            setSearchFocused(false);
                          }}
                          className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 min-h-[50px] hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white block truncate">
                              {renderHighlightedText(hit.title)}
                            </span>
                            {hit.subtitle && (
                              <span className="text-[11px] text-slate-600 dark:text-slate-400 block truncate mt-0.5">
                                {hit.subtitle}
                              </span>
                            )}
                          </div>
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 shrink-0">
                            {hit.type}
                          </span>
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <div className="p-4 text-center space-y-2.5">
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        {language === 'hi' ? 'कोई मिलता-जुलता परिणाम नहीं मिला।' : 'No matching exams, chapters, or tests found.'}
                      </p>
                      <Link
                        to="/toolbox"
                        onClick={() => setSearchFocused(false)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-colors"
                      >
                        <Sparkles size={13} />
                        <span>{language === 'hi' ? 'Zyvra AI गुरु से पूछें' : 'Ask Zyvra AI Guru'}</span>
                      </Link>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <div ref={examPickerRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setExamPickerOpen((prev) => !prev)}
            aria-expanded={examPickerOpen}
            aria-haspopup="listbox"
            className="h-11 min-h-[44px] px-3 sm:px-3.5 rounded-2xl dark:bg-[#1E293B] bg-white border dark:border-indigo-500/35 border-indigo-200 text-xs font-extrabold text-indigo-600 dark:text-indigo-300 flex items-center gap-1.5 shadow-xs hover:border-indigo-500 transition-colors max-w-[120px] sm:max-w-[240px]"
            title={language === 'hi' ? 'लक्ष्य परीक्षा चुनें' : 'Select Target Exam'}
          >
            <span className="truncate sm:hidden">{activeExamShortLabel}</span>
            <span className="truncate hidden sm:inline">{activeExamBadgeLabel}</span>
            <ChevronDown size={14} className={`shrink-0 transition-transform ${examPickerOpen ? 'rotate-180' : ''}`} />
          </button>

          {examPickerOpen && (
            <div
              role="listbox"
              aria-label={language === 'hi' ? 'परीक्षा चुनें' : 'Choose Target Exam'}
              className="absolute right-0 top-[calc(100%+6px)] w-64 rounded-2xl dark:bg-[#0F172A] bg-white border dark:border-slate-700 border-slate-200 shadow-2xl p-1.5 z-30 space-y-0.5"
            >
              <button
                type="button"
                role="option"
                aria-selected={!activeTargetExam}
                onClick={() => handleSelectExam('ALL')}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 min-h-[44px] rounded-xl text-left text-xs font-bold transition-colors ${
                  !activeTargetExam
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span>{language === 'hi' ? 'सभी परीक्षाएं (All)' : 'All Exams'}</span>
                {!activeTargetExam && <Check size={14} />}
              </button>
              {publishedExams.map((exam) => {
                const isSelected = activeTargetExam?.id === exam.id;
                return (
                  <button
                    key={exam.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelectExam(exam.id)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 min-h-[44px] rounded-xl text-left text-xs font-bold transition-colors ${
                      isSelected
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="truncate">{exam.title}</span>
                    {isSelected && <Check size={14} className="shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* ======================================================== */}
      {/* 2. HERO PRIMARY ACTION: CONTINUE OR 1ST FREE STARTER      */}
      {/* ======================================================== */}
      <section aria-label={language === 'hi' ? 'मुख्य अध्ययन कार्य' : 'Primary Study Action'}>
        {(dashboardLoading && !recommendation) ? (
          <div className="dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200 rounded-3xl p-4 sm:p-5 min-h-[116px] flex items-center justify-between gap-3 animate-pulse">
            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="h-3 w-32 rounded bg-indigo-500/20" />
              <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-slate-700/60" />
              <div className="h-3 w-1/2 rounded bg-slate-200/80 dark:bg-slate-700/40" />
              <div className="h-1.5 w-full max-w-xs rounded-full bg-slate-200 dark:bg-slate-800" />
            </div>
            <div className="h-11 w-24 rounded-2xl bg-indigo-500/25 shrink-0" />
          </div>
        ) : (showContinueSection || (dashboardLoading && hasPriorOrActiveTest)) && recommendation ? (
          <div className="dark:bg-[#1E293B] bg-white border dark:border-indigo-500/35 border-indigo-200 rounded-3xl p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-black uppercase tracking-wider bg-indigo-500/12 text-indigo-600 dark:text-indigo-300 border border-indigo-500/25">
                {recommendation.kind === 'resume'
                  ? (language === 'hi' ? 'अधूरा टेस्ट जारी रखें' : 'Continue Test')
                  : (language === 'hi' ? 'आज का लक्ष्य' : "Today's Target")}
              </span>
              <span className="text-[11px] font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {language === 'hi'
                  ? `आज: ${todayQuestionsSolved}/${dailyTarget} प्रश्न`
                  : `Today: ${todayQuestionsSolved}/${dailyTarget} Questions`}
              </span>
            </div>

            {(() => {
              const cleanTitle = getCleanTestTitle(recommendation.title, recommendation.chapterTitle);
              const chapTitle = String(recommendation.chapterTitle || '').trim();
              const primaryLabel = chapTitle && chapTitle !== 'Practice' ? chapTitle : cleanTitle;
              const hasSecondaryTitle = Boolean(chapTitle && chapTitle !== cleanTitle);

              return (
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-sm sm:text-base font-black dark:text-white text-slate-900 truncate">
                      {primaryLabel}
                    </h2>
                    <p className="text-xs dark:text-slate-400 text-slate-600 font-medium mt-0.5 flex items-center gap-1 min-w-0">
                      {hasSecondaryTitle && (
                        <>
                          <span className="truncate min-w-0">{cleanTitle}</span>
                          <span className="shrink-0" aria-hidden="true">·</span>
                        </>
                      )}
                      <span className="shrink-0 whitespace-nowrap tabular-nums">
                        {recommendation.durationMinutes} min
                      </span>
                    </p>
                    <div className="w-full h-1.5 dark:bg-slate-800 bg-slate-200 rounded-full overflow-hidden mt-2" aria-label="Daily goal progress">
                      <div
                        className="h-full bg-indigo-500 rounded-full transition-all duration-500"
                        style={{ width: `${Math.max(8, Math.min(100, goalPercent || 0))}%` }}
                      />
                    </div>
                  </div>
                  <Link
                    to={recommendation.path}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-2xl px-4 py-2.5 min-h-[44px] text-xs sm:text-sm font-black bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm active:scale-[0.98] transition-all"
                  >
                    <span>
                      {recommendation.kind === 'resume'
                        ? (language === 'hi' ? 'जारी रखें' : 'Resume')
                        : recommendation.kind === 'weak_topic'
                          ? (language === 'hi' ? 'सुधारें' : 'Retake')
                          : (language === 'hi' ? 'शुरू करें' : 'Start')}
                    </span>
                    <ArrowRight size={14} />
                  </Link>
                </div>
              );
            })()}
          </div>
        ) : (
          /* First-Time Student Card: Immediate Free Action (First Win Trigger) */
          <div className="dark:bg-gradient-to-br dark:from-[#1E293B] dark:to-[#0F172A] bg-gradient-to-br from-indigo-50 to-white border dark:border-indigo-500/35 border-indigo-200 rounded-3xl p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                <Sparkles size={11} />
                {language === 'hi' ? 'मुफ़्त शुरुआत • 10 प्रश्न' : `Free Starter • ${starterTarget.durationMinutes} min`}
              </span>
              {activeTargetExam?.title && (
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  {activeTargetExam.title.split('(')[0].trim()}
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-base sm:text-lg font-black dark:text-white text-slate-900 leading-snug">
                  {language === 'hi' ? 'अपना पहला Free Mini-Test दें' : 'Start Your First Free Mini-Test'}
                </h2>
                <p className="text-xs dark:text-slate-300 text-slate-600 font-medium truncate mt-0.5">
                  {starterTarget.title} · {starterTarget.subtitle}
                </p>
              </div>
              <Link
                to={starterTarget.path}
                className="w-full sm:w-auto inline-flex shrink-0 items-center justify-center gap-1.5 rounded-2xl px-5 py-2.5 min-h-[46px] text-xs sm:text-sm font-black bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm active:scale-[0.98] transition-all"
              >
                <span>{language === 'hi' ? 'फ़्री टेस्ट शुरू करें' : 'Start Free Test'}</span>
                <ArrowRight size={15} />
              </Link>
            </div>
          </div>
        )}
      </section>

      {dashboardError && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-200" role="alert">
          <span>{dashboardError}</span>
          <button
            type="button"
            className="shrink-0 min-h-[44px] min-w-[44px] rounded-xl border border-rose-300 px-3.5 py-2 text-xs font-bold hover:bg-rose-100 dark:border-rose-400/40 dark:hover:bg-rose-950/50"
            onClick={() => setOverviewRetry((count) => count + 1)}
          >
            Try again
          </button>
        </div>
      )}

      {/* ======================================================== */}
      {/* 3. CORE 2x2 STUDY HUB (ABOVE THE FOLD — HICK'S LAW)      */}
      {/* ======================================================== */}
      <section className="space-y-2.5" aria-label={language === 'hi' ? 'मुख्य अध्ययन केंद्र' : 'Core Study Hub'}>
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          {coreStudyHub.map((item) => {
            const Icon = item.icon;
            const title = language === 'hi' ? item.titleHi : item.titleEn;
            const subtitle = language === 'hi' ? item.subtitleHi : item.subtitleEn;
            const isRowActive = activeIconId === `hub:${item.id}`;

            return (
              <Link
                key={item.id}
                to={item.path}
                onMouseEnter={() => setActiveIconId(`hub:${item.id}`)}
                onMouseLeave={() => setActiveIconId(null)}
                onPointerDown={() => setActiveIconId(`hub:${item.id}`)}
                className="rounded-2xl sm:rounded-3xl dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200/90 hover:border-indigo-500/50 p-3.5 sm:p-4 flex flex-col justify-between gap-2 min-w-0 min-h-[104px] shadow-xs transition-all active:scale-[0.98] group"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className={`w-10 h-10 rounded-2xl border flex items-center justify-center shrink-0 ${item.accent}`}>
                    <AnimatedLucideIcon
                      icon={Icon}
                      size={19}
                      color="currentColor"
                      active={isRowActive}
                    />
                  </div>
                  <ChevronRight
                    size={16}
                    className="text-slate-400 group-hover:text-indigo-500 group-hover:translate-x-0.5 transition-all"
                  />
                </div>

                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold dark:text-white text-slate-900 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors leading-snug truncate">
                    {title}
                  </h3>
                  <p className="text-[11px] sm:text-xs dark:text-slate-400 text-slate-500 font-medium line-clamp-1 leading-snug mt-0.5">
                    {subtitle}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>

        {/* Direct quick-access chips when student has >= 1 unlocked exam */}
        {enrolledExams.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 px-0.5">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 shrink-0">
              {language === 'hi' ? 'अनलॉक:' : 'Unlocked:'}
            </span>
            {enrolledExams.map((exam) => (
              <Link
                key={exam.id}
                to={`/explore/${exam.slug || exam.id}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-full dark:bg-[#1E293B] bg-white border dark:border-indigo-500/30 border-indigo-200 hover:border-indigo-500 text-xs font-bold dark:text-indigo-300 text-indigo-700 shrink-0 transition-colors"
              >
                <BookOpen size={13} className="shrink-0" />
                <span className="whitespace-nowrap">{exam.title}</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* ======================================================== */}
      {/* 4. QUICK SPRINT STRIP (DISTINCT TEST — NEVER DUPLICATE)  */}
      {/* ======================================================== */}
      <section aria-label={language === 'hi' ? 'त्वरित अभ्यास स्प्रिंट' : 'Quick Revision Sprint'}>
        <div className="p-3 sm:p-3.5 rounded-2xl sm:rounded-3xl bg-amber-50/80 dark:bg-amber-950/20 border border-amber-200/90 dark:border-amber-500/30 shadow-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Zap size={18} className="fill-amber-500 text-amber-500" />
            </div>
            <div className="min-w-0">
              <span className="text-[11px] font-extrabold text-amber-700 dark:text-amber-300 uppercase tracking-wider block">
                {language === 'hi' ? 'दैनिक त्वरित अभ्यास' : 'Daily Quick Sprint'}
              </span>
              <h3 className="text-xs sm:text-sm font-extrabold dark:text-white text-slate-900 truncate">
                {testsLoading && !boosterTarget.title
                  ? (language === 'hi' ? 'अभ्यास सेट लोड हो रहा है…' : 'Loading practice set…')
                  : (boosterTarget.title || (() => {
                      const activeTrack = resolveBoosterTrack({ profile, dynamicExams, userId: user?.id });
                      if (!activeTrack) return language === 'hi' ? 'नया अभ्यास सेट हल करें' : 'Fresh Practice Set';
                      return language === 'hi' ? `${activeTrack} त्वरित अभ्यास` : `Quick ${activeTrack} Practice`;
                    })())}
              </h3>
              <p className="text-[11px] dark:text-slate-300 text-slate-600 font-medium truncate">
                {boosterTarget.meta
                  ? `${boosterTarget.meta} · ${language === 'hi' ? 'स्ट्रीक सुरक्षित करें' : 'Keep streak alive'}`
                  : (language === 'hi' ? 'कम समय में तेज़ रिवीज़न' : 'Quick revision session')}
              </p>
            </div>
          </div>

          <Link
            to={boosterTarget.path}
            state={{ returnTo: '/', isBooster: true }}
            className="px-3.5 py-2.5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shrink-0 shadow-xs transition-colors active:scale-95 flex items-center justify-center gap-1 min-h-[44px]"
          >
            <span>{language === 'hi' ? 'शुरू करें' : 'Practice'}</span>
            <ArrowRight size={13} strokeWidth={2.5} />
          </Link>
        </div>
      </section>

      {/* ======================================================== */}
      {/* 5. SLIM PROMO CAROUSEL (BELOW CORE STUDY ACTIONS)        */}
      {/* ======================================================== */}
      <section aria-label="Featured Announcements">
        <HeroCarousel />
      </section>

      {/* ======================================================== */}
      {/* 6. UP NEXT · SYLLABUS PROGRESS (NO FALSE WEAK AT 0%)     */}
      {/* ======================================================== */}
      {!syllabusLoading && primarySyllabusExam && rawNextChapter && (
        <section className="space-y-2" aria-label={language === 'hi' ? 'अगला श्रेष्ठ अध्याय' : 'Up Next Chapter'}>
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {language === 'hi' ? 'सिलेबस · अगला अध्याय' : 'Up Next · Quick Revision'}
            </h3>
            <Link
              to={`/syllabus/${encodeURIComponent(primarySyllabusExam.slug || primarySyllabusExam.examId)}`}
              className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-0.5 min-h-[44px] px-1"
            >
              <span>{language === 'hi' ? 'सिलेबस ट्रैकर' : 'Syllabus Tracker'}</span>
              <ChevronRight size={13} />
            </Link>
          </div>

          <div className="p-3.5 sm:p-4 rounded-3xl dark:bg-[#1E293B]/80 bg-white border border-slate-200/90 dark:border-slate-800 space-y-3 shadow-xs">
            <div className="flex items-center gap-2.5">
              <span className="text-[11px] text-slate-600 dark:text-slate-300 font-semibold shrink-0">
                {language === 'hi'
                  ? `${primarySyllabusExam.totalChapters} में से ${primarySyllabusExam.doneCount} अध्याय पूर्ण`
                  : `${primarySyllabusExam.doneCount} of ${primarySyllabusExam.totalChapters} Active Chapters done`}
              </span>
              <div className="flex-1 h-1.5 rounded-full dark:bg-slate-800 bg-slate-200 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-colors duration-500"
                  style={{ width: `${primarySyllabusExam.progressPercent || 0}%` }}
                />
              </div>
              <span className="text-xs font-extrabold dark:text-white text-slate-900 tabular-nums shrink-0">
                {primarySyllabusExam.progressPercent ?? 0}%
              </span>
            </div>

            {(() => {
              const showWeakBadge =
                rawNextChapter.chapter.status === SYLLABUS_STATUS.WEAK &&
                primarySyllabusExam.doneCount > 0;
              const isInProgress = rawNextChapter.chapter.status === SYLLABUS_STATUS.IN_PROGRESS;

              return (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 truncate">
                        {primarySyllabusExam.title}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold border shrink-0 ${
                          showWeakBadge
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                            : isInProgress
                              ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30'
                              : 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/25'
                        }`}
                      >
                        {showWeakBadge
                          ? (language === 'hi' ? 'कमज़ोर विषय' : 'Needs Review')
                          : isInProgress
                            ? (language === 'hi' ? 'जारी' : 'In Progress')
                            : (language === 'hi' ? 'सुझावित शुरुआत' : 'Recommended')}
                      </span>
                    </div>
                    <h4 className="text-sm font-bold dark:text-white text-slate-900 leading-snug">
                      {rawNextChapter.chapter.title}
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-medium leading-snug">
                      {rawNextChapter.subjectTitle}
                    </p>
                  </div>

                  <Link
                    to={rawNextChapter.targetPath}
                    state={{ returnTo: '/', reattempt: (rawNextChapter.chapter.completedCount || 0) > 0 }}
                    className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl border border-indigo-300 dark:border-indigo-500/40 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 text-xs font-extrabold flex items-center justify-center gap-1.5 shrink-0 active:scale-[0.98] transition-all"
                  >
                    <span>
                      {showWeakBadge
                        ? (language === 'hi' ? 'दोहराएँ' : 'Revise Chapter')
                        : (language === 'hi' ? 'अध्याय खोलें' : 'Open Chapter')}
                    </span>
                    <ArrowRight size={13} />
                  </Link>
                </div>
              );
            })()}
          </div>
        </section>
      )}

      {/* ======================================================== */}
      {/* 7. SECONDARY UTILITIES (BOOKMARKS, WALLET, MISTAKES...)   */}
      {/* ======================================================== */}
      <section className="grid grid-cols-4 gap-2 sm:gap-3" aria-label={language === 'hi' ? 'अन्य उपयोगी टूल्स' : 'Quick Utilities'}>
        {utilityTiles.map((tile) => {
          const Icon = tile.icon;
          const isTileActive = activeIconId === `tile:${tile.id}`;
          return (
            <Link
              key={tile.id}
              to={tile.path}
              onMouseEnter={() => setActiveIconId(`tile:${tile.id}`)}
              onMouseLeave={() => setActiveIconId(null)}
              onPointerDown={() => setActiveIconId(`tile:${tile.id}`)}
              className="flex flex-col items-center justify-center gap-1.5 px-2 py-3 min-h-[70px] rounded-2xl dark:bg-[#1E293B]/90 bg-white border dark:border-slate-800 border-slate-200/90 hover:border-indigo-500/40 text-center transition-colors active:scale-95 group shadow-xs"
            >
              <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 dark:bg-slate-800 bg-slate-100/90 ${tile.color}`}>
                <AnimatedLucideIcon
                  icon={Icon}
                  size={17}
                  color="currentColor"
                  active={isTileActive}
                />
              </div>
              <span className="text-[11px] sm:text-xs font-bold dark:text-slate-100 text-slate-800 tracking-tight leading-snug truncate max-w-full">
                {language === 'hi' ? tile.titleHi : tile.titleEn}
              </span>
            </Link>
          );
        })}
      </section>

      {/* ======================================================== */}
      {/* 8. OTHER AVAILABLE EXAMS (WHEN MULTIPLE EXAMS EXIST)      */}
      {/* ======================================================== */}
      {(() => {
        const remainingExams = dynamicExams.filter(
          (exam) => !primarySyllabusExam || exam.id !== primarySyllabusExam.examId
        );
        if (!remainingExams.length) return null;

        return (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {language === 'hi' ? 'अन्य उपलब्ध परीक्षाएं' : 'More Exams'}
              </h3>
              <Link
                to="/explore"
                className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-0.5 min-h-[44px] px-1"
              >
                <span>{language === 'hi' ? 'सभी देखें' : 'View All'}</span>
                <ChevronRight size={13} />
              </Link>
            </div>

            <div className="rounded-3xl dark:bg-[#1E293B]/80 bg-white border dark:border-slate-800 border-slate-200/90 divide-y dark:divide-slate-800 divide-slate-200/80 overflow-hidden shadow-xs">
              {remainingExams.map((exam) => (
                <Link
                  key={exam.id}
                  to={exam.path}
                  className="flex items-center justify-between gap-3 px-4 py-3 min-h-[56px] hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors group"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center border bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 border-indigo-500/20 shrink-0">
                      <ContentIcon icon={exam.icon} className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h4 className="text-xs sm:text-sm font-bold dark:text-white text-slate-900 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors truncate">
                          {exam.title}
                        </h4>
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 shrink-0">
                          {exam.category}
                        </span>
                      </div>
                      <p className="text-[11px] font-medium dark:text-slate-400 text-slate-500 truncate mt-0.5">
                        {exam.subtitle}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {exam.freeCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-bold text-[11px] border border-emerald-500/25">
                        {exam.freeCount} Free
                      </span>
                    )}
                    <ChevronRight size={16} className="text-slate-400 group-hover:text-indigo-500 transition-colors" />
                  </div>
                </Link>
              ))}
            </div>
          </section>
        );
      })()}

      {/* Referral Share Modal */}
      {inviteModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm overscroll-contain flex items-center justify-center p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setInviteModalOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Share and earn referral coins"
            className="w-full max-w-md p-6 rounded-3xl dark:bg-[#0B1120] bg-white border dark:border-slate-700/60 border-slate-300 relative shadow-2xl overscroll-contain"
          >
            <button
              type="button"
              onClick={() => setInviteModalOpen(false)}
              aria-label="Close invite modal"
              className="absolute top-3 right-3 w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white dark:hover:bg-slate-800 hover:bg-slate-100 transition-colors z-10"
            >
              <X size={18} />
            </button>
            <ShareAndEarnCard />
          </div>
        </div>
      )}
    </div>
  );
}
