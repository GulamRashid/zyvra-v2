import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleX,
  Clock3,
  Grid3X3,
  Info,
  ListChecks,
  LoaderCircle,
  Lock,
  LockKeyhole,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Target,
  Wifi,
  WifiOff,
  X
} from 'lucide-react';
import { getLocalizedText } from '../../lib/question-parser';
import ThemeToggle from '../../components/common/ThemeToggle';
import { useAuth } from '../../context/AuthContext';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import MathRenderer from '../../components/common/MathRenderer';
import QuestionFormatter from '../../components/common/QuestionFormatter';
import useSwipeGesture from '../../hooks/useSwipeGesture';
import {
  TEST_PATTERNS,
  applyQuizDocumentTheme,
  extractLocalizedDistractorNote,
  extractLocalizedExplanation,
  getDetailedPaletteCounts,
  getOptionEntries,
  getQuestionPaletteCounts,
  getQuestionText,
  hasDevanagari,
  hasLatin,
  isMiniTestConfig,
  isOptionUuid,
  normalizeCorrectAnswer,
  normalizeOptionKey,
  normalizeQuizTheme,
  normalizeRpcObject,
  sanitizeQuizExplanationForDisplay,
  sanitizeLiveQuestion,
  shuffleQuestionOptionsDeterministically,
  unwrapRpcPayload
} from '../../lib/tests';
import {
  clearPendingAnswers,
  createAttemptTabLease,
  enqueuePendingAnswer,
  flushPendingAnswers,
  mergePendingAnswersIntoResponses,
  readPendingAnswers
} from '../../lib/examResilience';
import { translateText } from '../../lib/translator';
import QuizHeader from '../../components/quiz/QuizHeader';
import QuestionPalette from '../../components/quiz/QuestionPalette';
import InstructionsScreen from '../../components/quiz/InstructionsScreen';
import QuestionPaperModal from '../../components/quiz/QuestionPaperModal';
import SubmitConfirmationModal from '../../components/quiz/SubmitConfirmationModal';
import CbtBottomBar from '../../components/quiz/CbtBottomBar';
import {
  buildVirtualChapterTest,
  normalizeVirtualQuestions,
  parseVirtualChapterTestId,
  saveVirtualAttempt
} from '../../lib/virtualMiniTest';
import { recordStudyActivity } from '../../lib/streak';
import {
  filterMistakeQuestions,
  getMistakeReattemptDurationSeconds,
  resolveConfiguredMistakeQuestionIds,
  resolveMistakeQuestionIds
} from '../../lib/mistakeReattempt';
import { installResumePromptBackHandler } from '../../lib/quizNavigation';
import {
  confirmsAttemptPaused,
  createMonotonicDeadline,
  formatRemainingTime,
  getMonotonicNow,
  getRemainingSeconds,
  normalizeRemainingSeconds,
  withTimeout
} from '../../lib/examAttempt';

const SYNC_BANNER_STRINGS = {
  en: {
    offlineBanner: 'Offline Mode: Your selections are saved locally on this device. Cloud sync will automatically resume when internet reconnects.',
    onlineToast: 'Back online! Your progress has been automatically synced to the cloud.'
  },
  hi: {
    offlineBanner: 'ऑफलाइन मोड: आपके उत्तर इस डिवाइस पर सुरक्षित हैं। इंटरनेट पुनः कनेक्ट होने पर यह अपने आप सिंक हो जाएंगे।',
    onlineToast: 'इंटरनेट पुनः कनेक्ट हुआ! आपकी प्रगति सर्वर पर सिंक हो गई है।'
  }
};

const pendingAttemptStarts = new Map();
const QUIZ_CACHE_VERSION = 1;
const QUIZ_REQUEST_TIMEOUT_MS = 12000;
const PROGRESS_REQUEST_TIMEOUT_MS = 10000;

function getQuizCacheKey(userId, testId) {
  return `zyvra-quiz-cache-${userId}-${testId}`;
}

function readQuizCache(userId, testId) {
  if (!userId || !testId) return null;
  const key = getQuizCacheKey(userId, testId);
  for (const storage of [sessionStorage, localStorage]) {
    try {
      const parsed = JSON.parse(storage.getItem(key) || 'null');
      if (parsed?.version === QUIZ_CACHE_VERSION && Array.isArray(parsed.questions)) return parsed;
    } catch {
      // Try the other storage area when one is unavailable or corrupt.
    }
  }
  return null;
}

function writeQuizCache(userId, testId, value) {
  if (!userId || !testId || !Array.isArray(value?.questions)) return;
  const payload = {
    version: QUIZ_CACHE_VERSION,
    test: value.test || null,
    attemptId: value.attemptId || null,
    questions: value.questions,
    cachedAt: new Date().toISOString()
  };
  const key = getQuizCacheKey(userId, testId);
  for (const storage of [sessionStorage, localStorage]) {
    try {
      storage.setItem(key, JSON.stringify(payload));
    } catch (storageError) {
      console.warn('Unable to cache quiz questions locally:', storageError);
    }
  }
}

function getAttemptId(data) {
  if (typeof data === 'string') return data;
  const result = normalizeRpcObject(data);
  return result.attempt_id || result.id || result.test_attempt_id || result.attempt?.attempt_id || result.attempt?.id || '';
}

function startAttemptOnce(supabase, testId, userId, mistakeAttempt = null) {
  const key = mistakeAttempt
    ? `${userId}:${testId}:mistakes:${mistakeAttempt.sourceAttemptId}:${[...mistakeAttempt.questionIds].sort((a, b) => String(a).localeCompare(String(b))).join(',')}`
    : `${userId}:${testId}`;
  if (pendingAttemptStarts.has(key)) return pendingAttemptStarts.get(key);
  const request = supabase.rpc(
    mistakeAttempt ? 'start_mistake_test_attempt' : 'start_test_attempt',
    mistakeAttempt
      ? {
          p_test_id: testId,
          p_source_attempt_id: mistakeAttempt.sourceAttemptId,
          p_question_ids: mistakeAttempt.questionIds
        }
      : { p_test_id: testId }
  ).then(({ data, error }) => {
    if (error) throw error;
    return data;
  });
  pendingAttemptStarts.set(key, request);
  request.then(() => pendingAttemptStarts.delete(key), () => pendingAttemptStarts.delete(key));
  return request;
}

function getStoredHindi(value) {
  return value && typeof value === 'object' ? value.hi || value.text_hi || '' : '';
}

function getPatternLabel(patternValue) {
  const found = TEST_PATTERNS.find((item) => item.value === patternValue);
  return found ? found.label : patternValue || 'Standard 4-Option';
}

function formatInline(str) {
  if (!str) return '';
  const parts = str.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

function FormattedInstructions({ text }) {
  const normalized = (text || '').trim();
  const isInternalPlaceholder =
    !normalized ||
    /automated\s+zero-error\s+test\s+set/i.test(normalized);

  if (isInternalPlaceholder) {
    return (
      <div className="instructions-default-body">
        <p className="text-sm text-slate-600 dark:text-slate-300 mb-3">
          Chapter-wise timed mock test based on official exam pattern and negative marking rules.
        </p>
        <h4 className="instructions-h4">General Instructions</h4>
        <ul className="instructions-list">
          <li>The countdown timer at the top indicates the remaining time available for completing the exam.</li>
          <li>The Question Palette displayed on the right shows the status of every question using distinct CBT colors.</li>
          <li>Click any question number in the palette to navigate to that question directly.</li>
          <li>Click an option to select your answer. In Test Mode, you can freely change your selection or click <strong>Clear Response</strong> anytime before submitting. In Practice Mode, your answer is verified immediately upon selection.</li>
          <li>Click <strong>Mark for review</strong> if you wish to flag a question and revisit it before final submission.</li>
          <li>You may pause your exam and resume later without losing your responses or remaining time.</li>
        </ul>
      </div>
    );
  }

  const lines = text.split('\n');
  const elements = [];
  let currentList = null;
  let listKey = 0;

  const flushList = () => {
    if (currentList) {
      if (currentList.type === 'ul') {
        elements.push(
          <ul key={`list-${listKey++}`} className="instructions-list">
            {currentList.items.map((item, idx) => (
              <li key={idx}>{formatInline(item)}</li>
            ))}
          </ul>
        );
      } else {
        elements.push(
          <ol key={`list-${listKey++}`} className="instructions-list ordered">
            {currentList.items.map((item, idx) => (
              <li key={idx}>{formatInline(item)}</li>
            ))}
          </ol>
        );
      }
      currentList = null;
    }
  };

  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      return;
    }

    if (line.startsWith('### ')) {
      flushList();
      elements.push(<h4 key={index} className="instructions-h4">{formatInline(line.slice(4))}</h4>);
    } else if (line.startsWith('## ')) {
      flushList();
      elements.push(<h3 key={index} className="instructions-h3">{formatInline(line.slice(3))}</h3>);
    } else if (line.startsWith('# ')) {
      flushList();
      elements.push(<h2 key={index} className="instructions-h2">{formatInline(line.slice(2))}</h2>);
    } else if (line.startsWith('- ') || line.startsWith('* ')) {
      if (!currentList || currentList.type !== 'ul') {
        flushList();
        currentList = { type: 'ul', items: [] };
      }
      currentList.items.push(line.slice(2));
    } else if (/^\d+\.\s*/.test(line)) {
      if (!currentList || currentList.type !== 'ol') {
        flushList();
        currentList = { type: 'ol', items: [] };
      }
      currentList.items.push(line.replace(/^\d+\.\s*/, ''));
    } else {
      flushList();
      elements.push(<p key={index} className="instructions-p">{formatInline(line)}</p>);
    }
  });

  flushList();

  return <div className="instructions-parsed-body">{elements}</div>;
}

function PaletteLegend({ compact = false, stats = null, language = 'en' }) {
  const isHi = language === 'hi';
  return (
    <div className={`cbt-palette-legend ${compact ? 'compact' : ''}`}>
      <div className="legend-item" title="Answered">
        <span className="legend-badge answered">
          {stats ? stats.answered : '1'}
        </span>
        <div className="legend-text">
          <strong>{isHi ? 'उत्तर दिया' : 'Answered'}</strong>
          {!compact && <span>{isHi ? 'आपने इस प्रश्न का उत्तर दिया है।' : 'You have answered the question.'}</span>}
        </div>
      </div>
      <div className="legend-item" title="Not Answered">
        <span className="legend-badge not-answered">
          {stats ? stats.notAnswered : '2'}
        </span>
        <div className="legend-text">
          <strong>{isHi ? 'उत्तर नहीं दिया' : 'Not Answered'}</strong>
          {!compact && <span>{isHi ? 'आपने इस प्रश्न का उत्तर नहीं दिया है।' : 'You have not answered the question.'}</span>}
        </div>
      </div>
      <div className="legend-item" title="Marked for Review">
        <span className="legend-badge marked">
          {stats ? stats.markedOnly : '3'}
        </span>
        <div className="legend-text">
          <strong>{isHi ? 'समीक्षा हेतु' : 'Marked for Review'}</strong>
          {!compact && <span>{isHi ? 'समीक्षा के लिए चिह्नित (बिना उत्तर)।' : 'Marked for review without an answer.'}</span>}
        </div>
      </div>
      <div className="legend-item" title="Answered & Marked for Review">
        <span className="legend-badge answered-marked">
          {stats ? stats.answeredAndMarked : '4'}
          <span className="eval-dot" />
        </span>
        <div className="legend-text">
          <strong>{isHi ? 'उत्तरित व चिह्नित' : 'Ans & Marked'}</strong>
          {!compact && <span>{isHi ? 'उत्तर दिया और समीक्षा के लिए चिह्नित (मूल्यांकन होगा)।' : 'Answered & marked (will be evaluated).'}</span>}
        </div>
      </div>
      <div className="legend-item" title="Not Visited">
        <span className="legend-badge not-visited">
          {stats ? stats.notVisited : '5'}
        </span>
        <div className="legend-text">
          <strong>{isHi ? 'नहीं देखा' : 'Not Visited'}</strong>
          {!compact && <span>{isHi ? 'आपने अभी तक यह प्रश्न नहीं देखा है।' : 'You have not visited the question yet.'}</span>}
        </div>
      </div>
    </div>
  );
}

function LiveQuizSyncBanners({ showOnlineToast, isOnline, progressSyncBanner, language }) {
  const strings = language === 'hi' ? SYNC_BANNER_STRINGS.hi : SYNC_BANNER_STRINGS.en;
  const isActuallyOffline = !isOnline && typeof navigator !== 'undefined' && navigator.onLine === false;
  return (
    <>
      {showOnlineToast && (
        <div className="bg-emerald-600 text-white px-4 py-2 text-xs font-bold text-center flex items-center justify-center gap-2 shadow-md transition-colors">
          <Wifi size={15} />
          <span>{strings.onlineToast}</span>
        </div>
      )}
      {isActuallyOffline && (
        <div className="bg-amber-500 text-black px-4 py-2 text-xs font-bold text-center flex items-center justify-center gap-2 shadow-sm">
          <WifiOff size={15} />
          <span>{strings.offlineBanner}</span>
        </div>
      )}
      {progressSyncBanner}
    </>
  );
}

export default function LiveQuiz() {
  const { testId } = useParams();
  const { user, supabase, refreshAccount } = useAuth();
  const { resolvedTheme } = useThemeLanguage();
  const navigate = useNavigate();
  const location = useLocation();

  const [test, setTest] = useState(null);
  const [totalQuestionCount, setTotalQuestionCount] = useState(0);
  const [attemptId, setAttemptId] = useState('');
  const [questions, setQuestions] = useState([]);
  const [responses, setResponses] = useState({});
  const lockedAnswersRef = useRef(new Map());
  const mistakeTimerMetadataRef = useRef(null);
  const virtualStartedAtRef = useRef(null);
  const [evaluatingQuestionIds, setEvaluatingQuestionIds] = useState(new Set());
  const [evaluationErrors, setEvaluationErrors] = useState({});
  const [visitedQuestions, setVisitedQuestions] = useState(new Set());
  const [currentIndex, setCurrentIndex] = useState(0);
  const [deadline, setDeadline] = useState(0);
  const deadlineRef = useRef(0);
  deadlineRef.current = deadline;
  const [remaining, setRemaining] = useState(0);
  const remainingRef = useRef(0);
  remainingRef.current = remaining;
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitFailed, setSubmitFailed] = useState(false);
  const [pausing, setPausing] = useState(false);
  const pausingRef = useRef(false);
  pausingRef.current = pausing;
  const [pauseError, setPauseError] = useState('');
  const [error, setError] = useState(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [showPauseModal, setShowPauseModal] = useState(false);
  const [showInstructionsModal, setShowInstructionsModal] = useState(false);
  const [showQuestionPaper, setShowQuestionPaper] = useState(false);
  const [activeQuestionSeconds, setActiveQuestionSeconds] = useState(0);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [declared, setDeclared] = useState(false);
  const [startingTest, setStartingTest] = useState(false);
  const [resumingAttempt, setResumingAttempt] = useState(false);
  const [testPhase, setTestPhase] = useState('loading'); // 'loading' | 'instructions' | 'resume_prompt' | 'active'

  const [toast, setToast] = useState('');
  const [violationCount, setViolationCount] = useState(0);
  const [antiCheatWarning, setAntiCheatWarning] = useState('');
  const [bookmarkSaving, setBookmarkSaving] = useState(false);
  const [fontSizeLevel, setFontSizeLevel] = useState('md'); // 'sm' | 'md' | 'lg'
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [paletteFilter, setPaletteFilter] = useState('all'); // 'all' | 'answered' | 'unanswered' | 'marked'
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [showOnlineToast, setShowOnlineToast] = useState(false);
  const [staleTabLocked, setStaleTabLocked] = useState(false);
  const staleTabLockedRef = useRef(false);
  const saveProgressSnapshotRef = useRef();
  const latestSnapshotRef = useRef(null);
  const submitRef = useRef();
  const retrySubmitOnReconnectRef = useRef(false);
  const cloudSyncChainRef = useRef(Promise.resolve());
  const cloudSyncRevisionRef = useRef(0);
  const [progressSyncState, setProgressSyncState] = useState('idle');
  const activeModalsRef = useRef({});
  const resumePromptSentinelRef = useRef(false);
  activeModalsRef.current = {
    paletteOpen,
    confirmSubmit,
    showPauseModal,
    showInstructionsModal,
    overflowOpen
  };
  const onlineToastTimerRef = useRef();

  // Challenger 1v1 Battle Info
  const challengerInfo = useMemo(() => {
    const params = new URLSearchParams(location.search);
    const cName = params.get('cName');
    const cScore = params.get('cScore');
    const cTotal = params.get('cTotal');
    const challengerId = params.get('challengerId');
    if (cName && (cScore !== null || challengerId)) {
      return {
        cName: decodeURIComponent(cName),
        cScore: cScore ? Number(cScore) : 0,
        cTotal: cTotal ? Number(cTotal) : 0,
        challengerId
      };
    }
    return location.state?.challenger || null;
  }, [location.search, location.state]);

  // Mistakes Only Mode
  const isMistakesMode = useMemo(() => {
    return new URLSearchParams(location.search).get('mode') === 'mistakes_only' || location.state?.mode === 'mistakes_only';
  }, [location.search, location.state]);
  const mistakeSourceAttemptId = useMemo(() => (
    new URLSearchParams(location.search).get('sourceAttempt') || location.state?.sourceAttemptId || ''
  ), [location.search, location.state?.sourceAttemptId]);
  const mistakeQuestionCount = useMemo(() => {
    if (!isMistakesMode) return 0;
    try {
      return resolveMistakeQuestionIds(
        location.state?.mistakeIds,
        sessionStorage.getItem('zyvra_mistake_quiz_ids')
      ).length;
    } catch {
      return 0;
    }
  }, [isMistakesMode, location.state?.mistakeIds]);

  // Guesswork Risk Analyzer State with Session Persistence
  const [guessedQuestions] = useState(() => {
    try {
      if (typeof window !== 'undefined' && testId) {
        const cached = sessionStorage.getItem(`zyvra_active_guesses_${testId}`);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed)) return new Set(parsed);
        }
      }
    } catch { /* ignore invalid session guesses */ }
    return new Set();
  });

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (staleTabLockedRef.current) return;
      const activeAttemptId = stateRef.current.attemptId;
      if (activeAttemptId && supabase) {
        void flushPendingAnswers({ attemptId: activeAttemptId, supabase });
      }
      if (typeof saveProgressSnapshotRef.current === 'function') {
        const syncStatus = stateRef.current.testPhase === 'active' ? 'in_progress' : 'paused';
        Promise.resolve(saveProgressSnapshotRef.current({ status: syncStatus }, 'immediate'))
          .then((result) => {
            if (result?.synced) {
              setShowOnlineToast(true);
              if (onlineToastTimerRef.current) clearTimeout(onlineToastTimerRef.current);
              onlineToastTimerRef.current = setTimeout(() => setShowOnlineToast(false), 4500);
            }
          })
          .catch(() => {});
      }
      if (retrySubmitOnReconnectRef.current) {
        window.setTimeout(() => submitRef.current?.(true), 0);
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
      setShowOnlineToast(false);
    };
    const handleFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement));

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('fullscreenchange', handleFullscreenChange);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      if (onlineToastTimerRef.current) clearTimeout(onlineToastTimerRef.current);
    };
  }, [supabase]);

  // Single-Tab Session Lease: lock stale duplicate tabs for the same attemptId
  useEffect(() => {
    if (!attemptId) return undefined;
    staleTabLockedRef.current = false;
    setStaleTabLocked(false);
    const releaseLease = createAttemptTabLease({
      attemptId,
      onLeaseLost: () => {
        staleTabLockedRef.current = true;
        setStaleTabLocked(true);
        if (cloudSyncTimeoutRef.current) {
          clearTimeout(cloudSyncTimeoutRef.current);
          cloudSyncTimeoutRef.current = null;
        }
      }
    });
    return () => {
      releaseLease();
    };
  }, [attemptId]);

  const handleSyncTimerDeadline = useCallback((adjustedSecs, nextDeadline) => {
    setRemaining(adjustedSecs);
    setDeadline(nextDeadline);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      Promise.resolve(document.documentElement.requestFullscreen?.()).catch(() => {});
    } else {
      Promise.resolve(document.exitFullscreen?.()).catch(() => {});
    }
  };

  const submitLock = useRef(false);
  const autoSubmitTriggeredRef = useRef(false);
  const slideStageRef = useRef(null);
  const questionStripRef = useRef(null);
  const activeSlideAnimRef = useRef(null);
  const slideSessionRef = useRef(0);
  const [expiredAttemptInfo, setExpiredAttemptInfo] = useState(null);
  const lastViolationAt = useRef(0);
  const violationCountRef = useRef(0);
  const hasWarned5MinRef = useRef(false);
  const hasWarned1MinRef = useRef(false);
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState('ALL');
  const [quizTheme, setQuizTheme] = useState(() => {
    try {
      const saved = localStorage.getItem('zyvra_quiz_theme');
      if (saved) return normalizeQuizTheme(saved);
    } catch { /* ignore */ }
    return typeof document !== 'undefined' && document.documentElement?.classList?.contains('dark')
      ? 'dark'
      : 'light';
  });
  const prevResolvedThemeRef = useRef(resolvedTheme);
  useEffect(() => {
    if (prevResolvedThemeRef.current !== resolvedTheme) {
      prevResolvedThemeRef.current = resolvedTheme;
      setQuizTheme(resolvedTheme === 'dark' ? 'dark' : 'light');
    }
  }, [resolvedTheme]);
  useLayoutEffect(() => applyQuizDocumentTheme(quizTheme, document), [quizTheme]);
  useEffect(() => () => {
    if (typeof window !== 'undefined' && typeof window.Event === 'function') {
      window.dispatchEvent(new window.Event('zyvra:sync-app-theme'));
    }
  }, []);
  const [focusWidth, setFocusWidth] = useState(false);
  const cycleQuizTheme = () => {
    setQuizTheme((prev) => (prev === 'light' ? 'sepia' : prev === 'sepia' ? 'dark' : 'light'));
  };
  useEffect(() => {
    try { localStorage.setItem('zyvra_quiz_theme', quizTheme); } catch { /* storage unavailable */ }
  }, [quizTheme]);
  const [timeExpired, setTimeExpired] = useState(false);
  const [language, setLanguage] = useState('en');
  const [translatedData, setTranslatedData] = useState({});
  const [translatingQuestionId, setTranslatingQuestionId] = useState('');
  const inFlightTranslations = useRef(new Map());
  const timeSpentRef = useRef({});
  const dropoffEventsRef = useRef([]);
  const overflowMenuRef = useRef(null);
  const overflowTriggerRef = useRef(null);
  const paletteTriggerRef = useRef(null);
  const paletteCloseRef = useRef(null);
  const paletteGridRef = useRef(null);
  const paletteOpenerRef = useRef(null);
  const paletteWasOpenRef = useRef(false);

  useEffect(() => {
    setPaletteFilter('all');
    setSelectedSubjectFilter('ALL');
    setPaletteOpen(false);
  }, [testId]);

  useEffect(() => {
    if (!overflowOpen) return undefined;

    const handleOverflowDismiss = (event) => {
      if (event.type === 'keydown' && event.key === 'Escape') {
        setOverflowOpen(false);
        return;
      }
      if (event.type === 'pointerdown' && !overflowMenuRef.current?.contains(event.target)) {
        setOverflowOpen(false);
      }
    };

    document.addEventListener('pointerdown', handleOverflowDismiss);
    document.addEventListener('keydown', handleOverflowDismiss);
    return () => {
      document.removeEventListener('pointerdown', handleOverflowDismiss);
      document.removeEventListener('keydown', handleOverflowDismiss);
    };
  }, [overflowOpen]);

  useEffect(() => {
    if (!paletteOpen) {
      if (paletteWasOpenRef.current) {
        paletteWasOpenRef.current = false;
        paletteOpenerRef.current?.focus();
      }
      return undefined;
    }

    paletteWasOpenRef.current = true;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusFrame = window.requestAnimationFrame(() => paletteCloseRef.current?.focus());
    const handlePaletteEsc = (event) => {
      if (event.key === 'Escape') setPaletteOpen(false);
    };
    document.addEventListener('keydown', handlePaletteEsc);

    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', handlePaletteEsc);
      document.body.style.overflow = previousOverflow;
    };
  }, [paletteOpen]);

  useEffect(() => {
    if (!paletteOpen) return;
    const currentButton = paletteGridRef.current?.querySelector(`[data-question-index="${currentIndex}"]`);
    currentButton?.scrollIntoView({ block: 'nearest' });
  }, [paletteOpen, currentIndex]);

  useEffect(() => {
    if (!toast) return undefined;
    const timeout = window.setTimeout(() => setToast(''), 2400);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  useEffect(() => {
    if (!antiCheatWarning) return undefined;
    const timeout = window.setTimeout(() => setAntiCheatWarning(''), 3800);
    return () => window.clearTimeout(timeout);
  }, [antiCheatWarning]);

  // Per-question time tracking timer
  useEffect(() => {
    const activeQId = questions?.[currentIndex]?.id;
    setActiveQuestionSeconds(activeQId ? (timeSpentRef.current[activeQId] || 0) : 0);
    if (testPhase !== 'active' || pausing || confirmSubmit || showPauseModal || showQuestionPaper || submitting) return;
    const interval = setInterval(() => {
      const qId = questions?.[currentIndex]?.id;
      if (qId) {
        const nextVal = (timeSpentRef.current[qId] || 0) + 1;
        timeSpentRef.current[qId] = nextVal;
        setActiveQuestionSeconds(nextVal);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [testPhase, pausing, confirmSubmit, showPauseModal, showQuestionPaper, submitting, currentIndex, questions]);

  const question = questions?.[currentIndex] || null;

  const availableSubjects = useMemo(() => {
    const set = new Set();
    (questions || []).forEach((q) => {
      const s = q.subject || q.section;
      if (typeof s === 'string' && s.trim()) set.add(s.trim());
    });
    return Array.from(set);
  }, [questions]);

  const returnTo = location.state?.returnTo
    || sessionStorage.getItem('last_quiz_return_url')
    || (test?.chapter_id ? `/chapter/${test.chapter_id}` : '/tests');

  useEffect(() => {
    if (location.state?.returnTo) {
      sessionStorage.setItem('last_quiz_return_url', location.state.returnTo);
    } else if (test?.chapter_id && !sessionStorage.getItem('last_quiz_return_url')) {
      sessionStorage.setItem('last_quiz_return_url', `/chapter/${test.chapter_id}`);
    }
  }, [location.state?.returnTo, test?.chapter_id]);

  useEffect(() => {
    if (testPhase !== 'resume_prompt') return undefined;

    const pushResumePromptSentinel = () => {
      const currentState = window.history.state || {};
      if (!currentState.zyvraQuizResumePrompt) {
        window.history.pushState(
          { ...currentState, zyvraQuizResumePrompt: true },
          '',
          window.location.href
        );
      }
      resumePromptSentinelRef.current = true;
    };

    pushResumePromptSentinel();

    return installResumePromptBackHandler(window, {
      getActiveModals: () => activeModalsRef.current,
      closeConfirmSubmit: () => setConfirmSubmit(false),
      closeInstructionsModal: () => setShowInstructionsModal(false),
      restoreResumePromptSentinel: pushResumePromptSentinel,
      navigateToReturn: () => {
        resumePromptSentinelRef.current = false;
        navigate(returnTo, { replace: true });
      },
    });
  }, [testPhase, navigate, returnTo]);

  // Synchronous state ref for guaranteed persistence across sudden lifecycle events (unload, hide)
  const stateRef = useRef({
    attemptId: null,
    testId,
    userId: user?.id,
    currentIndex: 0,
    responses: {},
    visitedQuestions: new Set(),
    remaining: 0,
    language: 'en',
    testPhase: 'loading',
    violationCount: 0,
    dropoffEvents: []
  });

  useEffect(() => {
    stateRef.current = {
      attemptId,
      testId,
      userId: user?.id,
      currentIndex,
      responses,
      visitedQuestions,
      remaining: remainingRef.current,
      language,
      testPhase,
      violationCount,
      dropoffEvents: dropoffEventsRef.current
    };
  }, [attemptId, testId, user?.id, currentIndex, responses, visitedQuestions, remaining, language, testPhase, violationCount]);

  // Ref for debouncing cloud sync to avoid network congestion during rapid option selections
  const cloudSyncTimeoutRef = useRef(null);

  // Dual Persistence: Instant LocalStorage Snapshot + Debounced Supabase Cloud Upsert
  const saveProgressSnapshot = useCallback((overrides = {}, syncCloud = true, syncOptions = {}) => {
    if (staleTabLockedRef.current) return { synced: false, staleTab: true };
    const cur = stateRef.current;
    const uid = cur.userId;
    const tId = cur.testId;
    const activeAttId = overrides.attemptId ?? cur.attemptId;
    if (!uid || !tId) return null;

    const resp = overrides.responses ?? cur.responses;
    const currIdx = overrides.currentIndex ?? cur.currentIndex;
    const liveRemaining = cur.testPhase === 'active' && deadlineRef.current
      ? getRemainingSeconds(deadlineRef.current)
      : cur.remaining;
    const remSecs = normalizeRemainingSeconds(overrides.remaining ?? liveRemaining);
    const status = overrides.status || (cur.testPhase === 'active' ? 'in_progress' : 'paused');
    const lang = overrides.language ?? cur.language;
    const dropoffEvents = overrides.dropoffEvents ?? cur.dropoffEvents ?? dropoffEventsRef.current;
    const visitedArr = overrides.visited
      ? Array.from(overrides.visited)
      : Array.from(cur.visitedQuestions);
    const markedArr = Object.keys(resp).filter((k) => Boolean(resp[k]?.marked_for_review));

    const answersMap = {};
    Object.entries(resp).forEach(([k, v]) => {
      if (v?.selected_option !== undefined && v?.selected_option !== null) {
        answersMap[k] = v.selected_option;
      }
    });
    lockedAnswersRef.current.forEach((val, k) => {
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        answersMap[k] = val;
      }
    });

    const snapshot = {
      attemptId: activeAttId,
      testId: tId,
      userId: uid,
      status,
      currentIndex: currIdx,
      answers: answersMap,
      responses: resp,
      markedForReview: markedArr,
      visited: visitedArr,
      violationCount: overrides.violationCount ?? cur.violationCount ?? 0,
      dropoffEvents,
      remainingSeconds: remSecs,
      timeSpent: overrides.timeSpent ?? timeSpentRef.current,
      language: lang,
      ...(mistakeTimerMetadataRef.current || {}),
      updatedAt: new Date().toISOString()
    };
    latestSnapshotRef.current = snapshot;

    // 1. Instant synchronous dual localStorage persistence (0ms overhead)
    try {
      localStorage.setItem(`zyvra_test_progress_${uid}_${tId}`, JSON.stringify(snapshot));
      localStorage.setItem(`zyvra-paused-attempt-${uid}-${tId}`, JSON.stringify(snapshot));
      if (activeAttId) {
        localStorage.setItem(`zyvra-active-state-${activeAttId}`, JSON.stringify(snapshot));
      }
    } catch (storageErr) {
      console.warn('LocalStorage save failed:', storageErr);
    }

    // 2. Supabase Cloud Sync (Immediate on pause/unload, debounced during rapid question selection)
    if (syncCloud && supabase && activeAttId) {
      const isImmediate = status === 'paused' || String(syncCloud) === 'immediate';
      const maxAttempts = Number(syncOptions?.maxAttempts) > 0 ? Number(syncOptions.maxAttempts) : 3;
      const timeoutMs = Number(syncOptions?.timeoutMs) > 0 ? Number(syncOptions.timeoutMs) : PROGRESS_REQUEST_TIMEOUT_MS;
      const bypassQueue = Boolean(syncOptions?.bypassQueue);
      const revision = ++cloudSyncRevisionRef.current;
      const performCloudSync = async () => {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setProgressSyncState('pending');
          return { synced: false, offline: true };
        }

        const cloudPayload = {
          status,
          remaining_seconds: remSecs,
          current_question_index: currIdx,
          state_json: snapshot,
          updated_at: new Date().toISOString()
        };
        if (String(activeAttId || '').startsWith('vatt-')) {
          setProgressSyncState('synced');
          return { synced: true, remainingSeconds: snapshot.remaining };
        }
        if (status === 'paused') {
          cloudPayload.paused_at = new Date().toISOString();
        }

        setProgressSyncState('syncing');
        let lastError = null;
        for (let retry = 0; retry < maxAttempts; retry += 1) {
          try {
            const requestStartedAt = getMonotonicNow();
            const requestController = new globalThis.AbortController();
            const { data, error: syncError } = await withTimeout(
              supabase.rpc('save_test_attempt_progress', {
                  p_attempt_id: activeAttId,
                  p_status: cloudPayload.status,
                  p_remaining_seconds: cloudPayload.remaining_seconds,
                  p_current_question_index: cloudPayload.current_question_index,
                  p_state_json: cloudPayload.state_json,
                  p_violation_count: snapshot.violationCount
                })
                .abortSignal(requestController.signal),
              timeoutMs,
              'Progress sync timed out. Your latest answers remain saved on this device.',
              () => requestController.abort()
            );
            if (syncError) throw syncError;

            const serverProgress = normalizeRpcObject(data);
            const serverRemaining = Number(serverProgress.remaining_seconds);
            if (!Number.isFinite(serverRemaining) || serverRemaining < 0) {
              throw new Error('The server did not return valid remaining time for this attempt.');
            }
            const adjustedRemaining = Math.max(0, serverRemaining - ((getMonotonicNow() - requestStartedAt) / 1000));
            stateRef.current.remaining = adjustedRemaining;
            setRemaining(Math.ceil(adjustedRemaining));
            if (cloudPayload.status === 'in_progress') {
              setDeadline(createMonotonicDeadline(adjustedRemaining));
            }

            if (revision === cloudSyncRevisionRef.current) {
              setProgressSyncState('synced');
            }
            return { synced: true, remainingSeconds: adjustedRemaining };
          } catch (syncError) {
            lastError = syncError;
            if (retry < maxAttempts - 1) {
              await new Promise((resolve) => setTimeout(resolve, 500 * (retry + 1)));
            }
          }
        }

        console.warn('Cloud progress sync failed:', lastError);
        if (revision === cloudSyncRevisionRef.current) {
          setProgressSyncState('error');
        }
        return { synced: false, error: lastError };
      };

      if (isImmediate) {
        if (cloudSyncTimeoutRef.current) clearTimeout(cloudSyncTimeoutRef.current);
        if (bypassQueue) {
          const directSync = performCloudSync();
          cloudSyncChainRef.current = directSync.catch(() => undefined);
          return directSync;
        }
        const queuedSync = cloudSyncChainRef.current
          .catch(() => undefined)
          .then(performCloudSync);
        cloudSyncChainRef.current = queuedSync;
        return queuedSync;
      } else {
        if (cloudSyncTimeoutRef.current) clearTimeout(cloudSyncTimeoutRef.current);
        setProgressSyncState('pending');
        cloudSyncTimeoutRef.current = setTimeout(() => {
          const queuedSync = cloudSyncChainRef.current
            .catch(() => undefined)
            .then(performCloudSync);
          cloudSyncChainRef.current = queuedSync;
        }, 1800);
      }
    }

    return snapshot;
  }, [supabase]);
  saveProgressSnapshotRef.current = saveProgressSnapshot;

  const retryProgressSync = useCallback(async () => {
    const status = stateRef.current.testPhase === 'active' ? 'in_progress' : 'paused';
    const result = await saveProgressSnapshot({ status }, 'immediate');
    if (result?.synced) {
      setProgressSyncState('synced');
    }
  }, [saveProgressSnapshot]);

  const progressSyncBanner = (
    <>
      {progressSyncState === 'error' && (
        <div className="px-4 py-2 text-xs font-semibold text-center bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-200 flex items-center justify-center gap-3">
          <span>{language === 'hi' ? 'उत्तर इस डिवाइस पर सुरक्षित हैं; क्लाउड सिंक विफल हुआ।' : 'Answers are saved on this device, but cloud sync failed.'}</span>
          <button type="button" className="underline min-h-[44px] px-2" onClick={retryProgressSync}>
            {language === 'hi' ? 'फिर प्रयास करें' : 'Retry sync'}
          </button>
        </div>
      )}
    </>
  );

  const recordDropoffEvent = useCallback((type, details = {}, syncCloud = true) => {
    const cur = stateRef.current;
    if (!cur.userId || !cur.testId || !cur.attemptId) return null;
    const currentQuestion = questions[cur.currentIndex];
    const event = {
      type,
      at: new Date().toISOString(),
      questionId: currentQuestion?.id || null,
      questionIndex: cur.currentIndex,
      section: currentQuestion?.section || currentQuestion?.topic || currentQuestion?.subject || null,
      remainingSeconds: cur.remaining,
      ...details
    };
    const nextEvents = [...dropoffEventsRef.current, event].slice(-50);
    dropoffEventsRef.current = nextEvents;
    stateRef.current.dropoffEvents = nextEvents;
    const latest = latestSnapshotRef.current;
    return saveProgressSnapshot({
      ...(latest ? {
        responses: latest.responses,
        currentIndex: latest.currentIndex,
        remaining: latest.remainingSeconds,
        language: latest.language,
        visited: latest.visited,
        violationCount: latest.violationCount,
        timeSpent: latest.timeSpent
      } : {}),
      status: type === 'pause' ? 'paused' : 'in_progress',
      dropoffEvents: nextEvents
    }, syncCloud ? 'immediate' : false);
  }, [questions, saveProgressSnapshot]);

  // Track visited questions automatically
  useEffect(() => {
    if (testPhase !== 'active' || !questions?.[currentIndex]?.id) return;
    const currentQId = questions[currentIndex].id;
    setVisitedQuestions((prev) => {
      if (prev.has(currentQId)) return prev;
      const next = new Set(prev);
      next.add(currentQId);
      return next;
    });
  }, [currentIndex, testPhase, questions]);

  // Initial load: test details, incomplete attempt probe
  useEffect(() => {
    let active = true;

    const initialize = async () => {
      mistakeTimerMetadataRef.current = null;
      if (active) {
        setLoading(true);
        setError(null);
        setTestPhase('loading');
        setTest(null);
        setQuestions([]);
        setResponses({});
        setAttemptId('');
        setCurrentIndex(0);
        setVisitedQuestions(new Set());
      }
      if (!user) {
        setError({
          message: 'User session not found. Please log in first.',
          technical: ''
        });
        setLoading(false);
        return;
      }
      if (!supabase) {
        setError({
          message: 'Authentication service is currently unavailable.',
          technical: ''
        });
        setLoading(false);
        return;
      }

      if (location.state?.virtualTest && Array.isArray(location.state?.virtualQuestions)) {
        const vTest = location.state.virtualTest;
        const vQuestions = location.state.virtualQuestions;
        setTest(vTest);
        setTotalQuestionCount(vQuestions.length);
        setQuestions(vQuestions);
        setRemaining((vTest.duration_minutes || 8) * 60);
        setTestPhase('instructions');
        setLoading(false);
        return;
      }

      const parsedVirtual = parseVirtualChapterTestId(testId);
      if (parsedVirtual) {
        const { chapterId: vChapterId, setIdx: vSetIdx } = parsedVirtual;
        const [chapterRes, practiceRes] = await withTimeout(
          Promise.all([
            supabase.from('chapters').select('id,title').eq('id', vChapterId).maybeSingle(),
            supabase.rpc('get_practice_questions', { p_chapter_id: vChapterId })
          ]),
          QUIZ_REQUEST_TIMEOUT_MS,
          'Loading mini-test questions timed out. Check your connection and retry.'
        );
        if (practiceRes.error) throw practiceRes.error;
        const rawList = Array.isArray(practiceRes.data?.questions)
          ? practiceRes.data.questions
          : Array.isArray(practiceRes.data)
            ? practiceRes.data
            : [];
        const seenQIds = new Set();
        const dedupedRaw = rawList.filter((item) => {
          const idKey = String(item?.id || '');
          if (!idKey || seenQIds.has(idKey)) return false;
          seenQIds.add(idKey);
          return true;
        });
        const allNormalized = normalizeVirtualQuestions(dedupedRaw, chapterRes.data?.title || '');
        const start = vSetIdx * 10;
        let sliceQuestions = allNormalized.slice(start, start + 10);

        if (isMistakesMode) {
          let mIds = Array.isArray(location.state?.mistakeIds) ? location.state.mistakeIds : [];
          if (!mIds.length) {
            try {
              const storedIds = JSON.parse(sessionStorage.getItem('zyvra_mistake_quiz_ids') || '[]');
              if (Array.isArray(storedIds)) mIds = storedIds;
            } catch { /* ignore */ }
          }
          if (mIds.length > 0) {
            const mSet = new Set(mIds.map(String));
            const filteredSlice = sliceQuestions.filter((q) => mSet.has(String(q.id || q.question_id)));
            if (filteredSlice.length > 0) sliceQuestions = filteredSlice;
          }
        }

        if (sliceQuestions.length === 0) {
          if (active) {
            setError({
              message: 'No questions found for this mini-test set.',
              technical: ''
            });
            setLoading(false);
          }
          return;
        }

        const vTest = buildVirtualChapterTest({
          chapter: chapterRes.data || { id: vChapterId, title: 'Chapter' },
          setIdx: vSetIdx,
          questions: sliceQuestions
        });
        if (active) {
          setTest(vTest);
          setTotalQuestionCount(sliceQuestions.length);
          setQuestions(sliceQuestions);
          setRemaining((vTest.duration_minutes || 8) * 60);
          setTestPhase('instructions');
          setLoading(false);
        }
        return;
      }

      const cachedQuiz = readQuizCache(user.id, testId);
      let testData = null;
      let totalCount = 0;
      let latestAttempt = null;

      // 1. Concurrently fetch test metadata, question count, and latest attempt in parallel
      try {
        const [testResult, countResult, attemptResult] = await withTimeout(
          Promise.all([
            supabase
              .from('tests')
              .select('id,title,chapter_id,folder_id,exam_id,test_type,shuffle_options,instructions,pattern,duration_minutes,attempt_limit,positive_marks,negative_marks,mandatory_option_e_penalty,coin_reward_enabled,solution_mode,status')
              .eq('id', testId)
              .maybeSingle(),
            supabase
              .rpc('get_published_test_question_counts', { p_test_ids: [testId] }),
            supabase
              .from('test_attempts')
              .select('id, test_id, user_id, status, started_at, completed_at, remaining_seconds, current_question_index, state_json, paused_at, created_at, updated_at')
              .eq('user_id', user.id)
              .eq('test_id', testId)
              .order('created_at', { ascending: false })
              .limit(1)
          ]),
          QUIZ_REQUEST_TIMEOUT_MS,
          'Loading the test timed out. Check your connection and retry.'
        );

        if (testResult.error && !cachedQuiz?.test) throw testResult.error;
        if (attemptResult.error && !cachedQuiz?.test) throw attemptResult.error;
        testData = testResult.data || cachedQuiz?.test;
        const rpcCountRow = Array.isArray(countResult?.data) ? countResult.data[0] : countResult?.data;
        totalCount = Number(rpcCountRow?.question_count ?? testData?.question_count ?? 0) || 0;
        if (attemptResult?.data?.length > 0) {
          latestAttempt = attemptResult.data[0];
        }
      } catch (loadError) {
        if (!cachedQuiz?.test) throw loadError;
        testData = cachedQuiz.test;
      }

      if (!testData || !['published', 'live', 'available'].includes(String(testData.status).toLowerCase())) {
        setError({
          message: 'This test is not currently available.',
          technical: ''
        });
        setLoading(false);
        return;
      }

      if (active) {
        setTest(testData);
        setTotalQuestionCount(totalCount);
      }

      // If the most recent attempt is already completed or submitted, redirect immediately to result
      const isAttemptCompleted = Boolean(
        latestAttempt && (
          latestAttempt.completed_at ||
          ['completed', 'submitted', 'graded', 'finished'].includes(String(latestAttempt.status || '').toLowerCase())
        )
      );
      const dbIncomplete = (latestAttempt && !isAttemptCompleted) ? latestAttempt : null;

      const isReattempt = Boolean(
        location.state?.reattempt
        || new URLSearchParams(location.search || '').get('reattempt') === '1'
      );
      const isConfiguredMistakeResume = Boolean(
        isMistakesMode
        && dbIncomplete?.state_json?.mistake_timer_source_attempt_id === mistakeSourceAttemptId
        && dbIncomplete?.state_json?.mistake_timer_configured === true
      );

      if (isAttemptCompleted && !isReattempt && !isMistakesMode) {
        if (active) {
          // If this quiz was recently submitted in this session (e.g. user pressed back on result),
          // navigate cleanly to returnTo instead of trapping the student in a result redirect loop!
          const justSubmitted = sessionStorage.getItem(`zyvra_last_submitted_quiz_${testId}`);
          if (justSubmitted && (Date.now() - Number(justSubmitted) < 1800000)) {
            navigate(returnTo, { replace: true });
            return;
          }
          navigate(`/quiz/result/${latestAttempt.id}`, { replace: true, state: { returnTo } });
          return;
        }
      }

      // Check localStorage snapshot (never reuse a completed attempt or stale reattempt cache)
      let localSnapshot = null;
      if (isReattempt) {
        try {
          localStorage.removeItem(`zyvra_test_progress_${user.id}_${testId}`);
          localStorage.removeItem(`zyvra-paused-attempt-${user.id}-${testId}`);
          sessionStorage.removeItem(`zyvra-active-attempt-${user.id}-${testId}`);
        } catch { /* ignore */ }
      } else {
        try {
          const rawLocal = localStorage.getItem(`zyvra_test_progress_${user.id}_${testId}`)
            || localStorage.getItem(`zyvra-paused-attempt-${user.id}-${testId}`);
          if (rawLocal) {
            const parsed = JSON.parse(rawLocal);
            if (isAttemptCompleted) {
              localStorage.removeItem(`zyvra_test_progress_${user.id}_${testId}`);
              localStorage.removeItem(`zyvra-paused-attempt-${user.id}-${testId}`);
            } else {
              localSnapshot = parsed;
            }
          }
        } catch { /* fullscreen ignore */ }
      }

      const validCachedAttemptId = (!isReattempt && !isAttemptCompleted)
        ? cachedQuiz?.attemptId
        : null;

      const hasResumeAttempt = (dbIncomplete && dbIncomplete.status !== 'completed' && dbIncomplete.status !== 'submitted')
        || localSnapshot
        || validCachedAttemptId;

      if (hasResumeAttempt && (!isMistakesMode || isConfiguredMistakeResume)) {
        // Paused or in-progress attempt found: pre-load questions and prompt resume
        const activeAttemptId = dbIncomplete?.id || localSnapshot?.attemptId || validCachedAttemptId;
        let safeQuestions = [];
        try {
          const { data: questionData, error: questionError } = await withTimeout(
            supabase.rpc('get_live_test_questions', {
              p_test_id: testId,
              p_attempt_id: activeAttemptId
            }),
            QUIZ_REQUEST_TIMEOUT_MS,
            'Loading questions timed out. Check your connection and retry.'
          );
          if (questionError) throw questionError;
          const payload = unwrapRpcPayload(questionData);
          const questionRows = Array.isArray(payload) ? payload : payload?.questions;
          const safeRows = Array.isArray(questionRows) ? questionRows : [];
          safeQuestions = safeRows.map(sanitizeLiveQuestion);
        } catch (questionError) {
          safeQuestions = cachedQuiz?.questions || [];
          if (!safeQuestions.length) throw questionError;
          console.warn('Using cached quiz questions while offline:', questionError);
        }

        if (active) {
          if (!activeAttemptId) {
            throw new Error('The saved attempt is missing its attempt ID and cannot be resumed safely.');
          }
          const progressRequestStartedAt = getMonotonicNow();
          const { data: progressData, error: progressError } = await withTimeout(
            supabase.rpc('get_test_attempt_progress', { p_attempt_id: activeAttemptId }),
            PROGRESS_REQUEST_TIMEOUT_MS,
            'Verifying the saved timer timed out. Check your connection before resuming.'
          );
          if (progressError) throw progressError;
          const serverProgress = normalizeRpcObject(progressData);
          const serverRemainingRaw = Number(serverProgress.remaining_seconds);
          if (!Number.isFinite(serverRemainingRaw) || serverRemainingRaw < 0) {
            throw new Error('The server did not return a valid remaining time for this attempt.');
          }
          const serverRemaining = Math.max(
            0,
            serverRemainingRaw - ((getMonotonicNow() - progressRequestStartedAt) / 1000)
          );

          const progressState = normalizeRpcObject(serverProgress.state_json);
          const dbState = dbIncomplete?.state_json || {};
          const persistedMistakeState = (
            progressState.mistake_timer_source_attempt_id === mistakeSourceAttemptId
            && progressState.mistake_timer_configured === true
          ) ? progressState : dbState;

          let finalQuestions = safeQuestions;
          if (isMistakesMode) {
            const mistakeIds = resolveConfiguredMistakeQuestionIds(
              persistedMistakeState,
              mistakeSourceAttemptId
            );
            finalQuestions = filterMistakeQuestions(safeQuestions, mistakeIds);
          }
          setAttemptId(activeAttemptId);
          setQuestions(finalQuestions);
          writeQuizCache(user.id, testId, { test: testData, attemptId: activeAttemptId, questions: finalQuestions });

          // Restore state cleanly from DB and LocalStorage
          const stateJson = Object.keys(progressState).length
            ? progressState
            : dbState;
          if (isMistakesMode) {
            mistakeTimerMetadataRef.current = {
              mistake_timer_source_attempt_id: persistedMistakeState.mistake_timer_source_attempt_id,
              mistake_timer_question_ids: persistedMistakeState.mistake_timer_question_ids,
              mistake_timer_configured: true
            };
          }
          const rawResponses = localSnapshot?.responses || stateJson.responses || {};
          const rawAnswers = localSnapshot?.answers || stateJson.answers || {};
          const rawMarked = localSnapshot?.markedForReview || stateJson.markedForReview || [];
          const markedSet = new Set(Array.isArray(rawMarked) ? rawMarked : Object.keys(rawMarked).filter((k) => rawMarked[k]));

          const restoredResponses = { ...rawResponses };
          lockedAnswersRef.current.clear();
          Object.entries(rawAnswers).forEach(([qId, opt]) => {
            const sel = typeof opt === 'object' ? opt?.selected_option : opt;
            const norm = normalizeOptionKey(sel);
            if (norm) lockedAnswersRef.current.set(qId, norm);
            restoredResponses[qId] = {
              ...(restoredResponses[qId] || {}),
              selected_option: norm || sel
            };
          });
          Object.entries(rawResponses).forEach(([qId, val]) => {
            const sel = val?.selected_option;
            const norm = normalizeOptionKey(sel);
            if (norm) lockedAnswersRef.current.set(qId, norm);
          });
          markedSet.forEach((qId) => {
            restoredResponses[qId] = {
              ...(restoredResponses[qId] || {}),
              marked_for_review: true
            };
          });

          const restoredIndex = localSnapshot?.currentIndex
            ?? dbIncomplete?.current_question_index
            ?? serverProgress.current_question_index
            ?? stateJson.currentIndex
            ?? 0;

          const restoredVisited = new Set(
            localSnapshot?.visited
            || localSnapshot?.visitedQuestions
            || stateJson.visited
            || stateJson.visitedQuestions
            || (finalQuestions[0]?.id ? [finalQuestions[0].id] : [])
          );

          const restoredRemaining = serverRemaining;
          timeSpentRef.current = localSnapshot?.timeSpent || stateJson.timeSpent || {};
          const restoredViolations = Number(localSnapshot?.violationCount ?? stateJson.violationCount ?? 0);
          violationCountRef.current = restoredViolations;
          setViolationCount(restoredViolations);
          dropoffEventsRef.current = Array.isArray(localSnapshot?.dropoffEvents)
            ? localSnapshot.dropoffEvents.slice(-50)
            : Array.isArray(stateJson.dropoffEvents) ? stateJson.dropoffEvents.slice(-50) : [];

          const restoredLang = localSnapshot?.language || stateJson.language;
          if (restoredLang) setLanguage(restoredLang);

          setResponses(restoredResponses);
          setCurrentIndex(Math.min(restoredIndex, Math.max(0, finalQuestions.length - 1)));
          setVisitedQuestions(restoredVisited);

          setExpiredAttemptInfo(null);
          setRemaining(restoredRemaining);

          // Expired attempts must submit automatically even after a refresh.
          const shouldStartImmediately = Boolean(location.state?.autoResume) || restoredRemaining <= 0;
          if (shouldStartImmediately) {
            if (String(serverProgress.status || '').toLowerCase() === 'paused' || restoredRemaining <= 0) {
              const resumeSync = await saveProgressSnapshot({
                attemptId: activeAttemptId,
                responses: restoredResponses,
                currentIndex: Math.min(restoredIndex, Math.max(0, finalQuestions.length - 1)),
                remaining: restoredRemaining,
                visited: restoredVisited,
                status: 'in_progress',
                violationCount: restoredViolations,
                dropoffEvents: dropoffEventsRef.current,
                language: restoredLang
              }, 'immediate');
              if (!resumeSync?.synced) {
                throw resumeSync?.error || new Error('The attempt could not be resumed on the server.');
              }
              const remainingNow = resumeSync.remainingSeconds ?? restoredRemaining;
              setRemaining(remainingNow);
              setDeadline(createMonotonicDeadline(remainingNow));
            } else {
              setDeadline(createMonotonicDeadline(restoredRemaining));
            }
            autoSubmitTriggeredRef.current = false;
            setTimeExpired(false);
            setTestPhase('active');
          } else {
            setTestPhase('resume_prompt');
          }
          setLoading(false);
        }
      } else {
        // Fresh test attempt: show pre-test instructions screen before timer starts
        if (active) {
          setTestPhase('instructions');
          setLoading(false);
        }
      }
    };

    initialize().catch((err) => {
      if (active) {
        console.error('Failed to load test:', err);
        const technical = err?.message || (typeof err === 'object' ? JSON.stringify(err) : String(err)) || 'Unknown error';
        setError({
          message: 'Something went wrong while loading the test. Please return to the test list and try again.',
          technical
        });
        setLoading(false);
      }
    });

    return () => {
      active = false;
    };
  }, [
    testId,
    user,
    supabase,
    location.state?.reattempt,
    location.state?.autoResume,
    location.state?.mistakeIds,
    location.search,
    mistakeSourceAttemptId,
    navigate,
    returnTo,
    isMistakesMode,
    saveProgressSnapshot
  ]);

  // Start fresh test attempt after declaration
  const handleStartTest = async () => {
    if (startingTest || !user || !supabase || !test) return;
    setStartingTest(true);
    setError(null);

    try {
      if (test?.is_virtual) {
        const vAttemptId = `vatt-${Date.now()}`;
        const totalSecs = Math.max(60, Math.round((test.duration_minutes || 8) * 60));
        virtualStartedAtRef.current = new Date().toISOString();
        setAttemptId(vAttemptId);
        setRemaining(totalSecs);
        setDeadline(createMonotonicDeadline(totalSecs));
        if (questions?.[0]?.id) {
          setVisitedQuestions(new Set([questions[0].id]));
        }
        setTestPhase('active');
        setStartingTest(false);
        return;
      }

      const mistakeIds = isMistakesMode
        ? resolveMistakeQuestionIds(
            location.state?.mistakeIds,
            sessionStorage.getItem('zyvra_mistake_quiz_ids')
          )
        : null;
      if (isMistakesMode && !mistakeSourceAttemptId) {
        throw new Error('The previous attempt could not be verified. Return to its result and try again.');
      }

      const attemptData = await withTimeout(
        startAttemptOnce(
          supabase,
          testId,
          user.id,
          isMistakesMode
            ? { sourceAttemptId: mistakeSourceAttemptId, questionIds: mistakeIds }
            : null
        ),
        QUIZ_REQUEST_TIMEOUT_MS,
        'Starting the test timed out. Check your connection before retrying.'
      );
      const activeAttemptId = getAttemptId(attemptData);
      const attemptResponse = normalizeRpcObject(attemptData);
      const attempt = attemptResponse.attempt || attemptResponse;

      if (!activeAttemptId) {
        throw new Error('The server did not return an attempt ID. No quiz was started.');
      }

      const { data: questionData, error: questionError } = await withTimeout(
        supabase.rpc('get_live_test_questions', {
          p_test_id: testId,
          p_attempt_id: activeAttemptId
        }),
        QUIZ_REQUEST_TIMEOUT_MS,
        'Loading questions timed out. Your attempt has been preserved; retry the page.'
      );

      if (questionError) throw questionError;

      const payload = unwrapRpcPayload(questionData);
      const questionRows = Array.isArray(payload) ? payload : payload?.questions;
      const safeRows = Array.isArray(questionRows) ? questionRows : [];
      const safeQuestions = safeRows.map(sanitizeLiveQuestion);
      if (safeQuestions.length === 0) {
        throw new Error('This test has no available questions, so the attempt cannot start.');
      }

      const progressRequestStartedAt = getMonotonicNow();
      const { data: progressData, error: progressError } = await withTimeout(
        supabase.rpc('get_test_attempt_progress', { p_attempt_id: activeAttemptId }),
        PROGRESS_REQUEST_TIMEOUT_MS,
        'Verifying the server timer timed out. Your attempt has been preserved; retry the page.'
      );
      if (progressError) throw progressError;
      const serverProgress = normalizeRpcObject(progressData);
      const serverRemaining = Number(serverProgress.remaining_seconds);
      if (!Number.isFinite(serverRemaining) || serverRemaining < 0) {
        throw new Error('The server did not return a valid timer for this attempt.');
      }
      let totalSecs = Math.max(
        0,
        serverRemaining - ((getMonotonicNow() - progressRequestStartedAt) / 1000)
      );

      let finalQuestions = safeQuestions;
      if (isMistakesMode) {
        finalQuestions = filterMistakeQuestions(safeQuestions, mistakeIds);

        const timerRequestStartedAt = getMonotonicNow();
        const { data: timerData, error: timerError } = await withTimeout(
          supabase.rpc('configure_mistake_attempt_timer', {
            p_attempt_id: activeAttemptId,
            p_source_attempt_id: mistakeSourceAttemptId,
            p_question_ids: finalQuestions.map((question) => String(question.id || question.question_id))
          }),
          PROGRESS_REQUEST_TIMEOUT_MS,
          'Setting the mistake reattempt timer timed out. Your attempt has not started.'
        );
        if (timerError) throw timerError;
        const timerProgress = normalizeRpcObject(timerData);
        const timerRemaining = Number(timerProgress.remaining_seconds);
        const requestedDuration = getMistakeReattemptDurationSeconds(finalQuestions.length);
        if (!Number.isFinite(timerRemaining) || timerRemaining < 0 || timerRemaining > requestedDuration) {
          throw new Error('The server did not return a valid mistake reattempt timer.');
        }
        mistakeTimerMetadataRef.current = {
          mistake_timer_source_attempt_id: mistakeSourceAttemptId,
          mistake_timer_question_ids: finalQuestions.map((question) => String(question.id || question.question_id)),
          mistake_timer_configured: true
        };
        totalSecs = Math.max(
          0,
          timerRemaining - ((getMonotonicNow() - timerRequestStartedAt) / 1000)
        );
      }

      setAttemptId(activeAttemptId);
      setQuestions(finalQuestions);
      writeQuizCache(user.id, testId, { test, attemptId: activeAttemptId, questions: finalQuestions });
      lockedAnswersRef.current.clear();
      autoSubmitTriggeredRef.current = false;
      retrySubmitOnReconnectRef.current = false;
      setTimeExpired(false);
      hasWarned5MinRef.current = false;
      hasWarned1MinRef.current = false;
      setResponses({});
      setCurrentIndex(0);
      if (finalQuestions.length > 0) {
        setVisitedQuestions(new Set([finalQuestions[0].id]));
      }

      setDeadline(createMonotonicDeadline(totalSecs));
      setRemaining(totalSecs);

      // Save session marker
      sessionStorage.setItem(
        `zyvra-active-attempt-${user.id}-${testId}`,
        JSON.stringify({ id: activeAttemptId, started_at: attempt.started_at || new Date().toISOString() })
      );
      saveProgressSnapshot({
        attemptId: activeAttemptId,
        responses: {},
        currentIndex: 0,
        remaining: totalSecs,
        visited: new Set(finalQuestions[0]?.id ? [finalQuestions[0].id] : []),
        status: 'in_progress'
      }, true);

      setTestPhase('active');
    } catch (startErr) {
      console.error('Failed to start test attempt:', startErr);
      setError({
        message: 'Could not start examination. ' + (startErr.message || 'Please try again.'),
        technical: startErr.message || String(startErr)
      });
    } finally {
      setStartingTest(false);
    }
  };

  // Resume paused test
  const handleResumeTest = async () => {
    if (!questions.length || resumingAttempt) return;
    setResumingAttempt(true);
    setError(null);
    autoSubmitTriggeredRef.current = false;
    hasWarned5MinRef.current = false;
    hasWarned1MinRef.current = false;
    try {
      const progressRequestStartedAt = getMonotonicNow();
      const { data, error: progressError } = await withTimeout(
        supabase.rpc('get_test_attempt_progress', { p_attempt_id: attemptId }),
        PROGRESS_REQUEST_TIMEOUT_MS,
        'Checking the server timer timed out. Connect to the internet to resume.'
      );
      if (progressError) throw progressError;
      const progress = normalizeRpcObject(data);
      const serverRemainingRaw = Number(progress.remaining_seconds);
      if (!Number.isFinite(serverRemainingRaw) || serverRemainingRaw < 0) {
        throw new Error('The server did not return valid remaining time for this attempt.');
      }
      const serverRemaining = Math.max(
        0,
        serverRemainingRaw - ((getMonotonicNow() - progressRequestStartedAt) / 1000)
      );
      if (serverRemaining <= 0) {
        const expireSync = await saveProgressSnapshot({
          status: 'in_progress',
          remaining: 0
        }, 'immediate');
        if (!expireSync?.synced) {
          throw expireSync?.error || new Error('The expired attempt could not be activated for automatic submission.');
        }
        setRemaining(expireSync.remainingSeconds ?? 0);
        setDeadline(createMonotonicDeadline(expireSync.remainingSeconds ?? 0));
        setTestPhase('active');
        setToast(language === 'hi' ? 'समय समाप्त — टेस्ट स्वतः सबमिट हो रहा है।' : 'Time is up — submitting your test automatically.');
        return;
      }
      const resumeResult = await saveProgressSnapshot({
        status: 'in_progress',
        remaining: serverRemaining
      }, 'immediate');
      if (!resumeResult?.synced) {
        throw resumeResult?.error || new Error('The attempt could not be resumed on the server.');
      }
      const remainingNow = resumeResult.remainingSeconds ?? serverRemaining;
      setRemaining(remainingNow);
      setDeadline(createMonotonicDeadline(remainingNow));
      setTestPhase('active');
    } catch (resumeError) {
      console.error('Unable to resume attempt:', resumeError);
      setError({
        message: 'Could not verify the saved timer. Connect to the internet and retry resume.',
        technical: resumeError?.message || String(resumeError)
      });
    } finally {
      setResumingAttempt(false);
    }
  };

  // Pause test & save state
  const pauseAndExit = async () => {
    if (pausingRef.current) return;
    pausingRef.current = true;
    setPausing(true);
    setPauseError('');

    let exitNotice = language === 'hi'
      ? 'टेस्ट रोक दिया गया है और आपके उत्तर इस डिवाइस पर सुरक्षित हैं।'
      : 'Test paused. Your responses are saved on this device.';

    try {
      recordDropoffEvent('pause', {}, false);
      if (cloudSyncTimeoutRef.current) {
        clearTimeout(cloudSyncTimeoutRef.current);
        cloudSyncTimeoutRef.current = null;
      }
      const remainingAtPause = getRemainingSeconds(deadline);
      setRemaining(remainingAtPause);

      let syncResult = null;
      if (attemptId && supabase) {
        syncResult = await saveProgressSnapshot(
          {
            status: 'paused',
            remaining: remainingAtPause,
            currentIndex
          },
          'immediate',
          { maxAttempts: 1, timeoutMs: 3500, bypassQueue: true }
        );

        if (!syncResult?.synced && !syncResult?.offline && (typeof navigator === 'undefined' || navigator.onLine)) {
          try {
            const { data: verificationData, error: verificationError } = await withTimeout(
              supabase.rpc('get_test_attempt_progress', { p_attempt_id: attemptId }),
              2500,
              'Could not verify whether the pause reached the server.'
            );
            if (!verificationError && confirmsAttemptPaused(verificationData, attemptId)) {
              syncResult = { synced: true };
            }
          } catch (verifyErr) {
            console.warn('Pause verification failed, proceeding with local save:', verifyErr);
          }
        }
      }

      if (syncResult?.synced) {
        exitNotice = language === 'hi'
          ? 'टेस्ट रोक दिया गया है। आपके उत्तर और शेष समय सुरक्षित कर लिए गए हैं।'
          : 'Test paused. Your responses and remaining time have been saved.';
      } else if (syncResult?.offline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        exitNotice = language === 'hi'
          ? 'टेस्ट रोक दिया गया है और आपके उत्तर इस डिवाइस पर सुरक्षित हैं। ऑनलाइन होने पर क्लाउड पर सिंक हो जाएगा।'
          : 'Test paused. Your responses are saved on this device and will sync when online.';
      }
    } catch (err) {
      console.error('Error pausing attempt:', err);
    } finally {
      try {
        sessionStorage.removeItem(`zyvra-active-attempt-${user?.id}-${testId}`);
      } catch { /* ignore storage cleanup error */ }
      resumePromptSentinelRef.current = false;
      pausingRef.current = false;
      setPausing(false);
      setShowPauseModal(false);
      navigate(returnTo, {
        replace: true,
        state: { notice: exitNotice }
      });
    }
  };

  // Periodic 10s background sync to Supabase
  useEffect(() => {
    if (!attemptId || !supabase || testPhase !== 'active' || submitting || pausing) return undefined;

    const interval = window.setInterval(() => {
      saveProgressSnapshot({ status: 'in_progress' }, true);
    }, 10000);

    return () => window.clearInterval(interval);
  }, [attemptId, supabase, testPhase, submitting, pausing, saveProgressSnapshot]);

  // Intercept browser back button, tab hide, and page unload
  useEffect(() => {
    if (testPhase !== 'active' || submitting || pausing) return undefined;

    const handleBeforeUnload = (event) => {
      recordDropoffEvent('abandon');
      event.preventDefault();
      event.returnValue = 'You have an active test. Your progress is saved, but are you sure you want to leave?';
      return event.returnValue;
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        recordDropoffEvent('tab_switch');
      }
    };

    const handlePageHide = () => {
      recordDropoffEvent('abandon');
    };

    const currentHistoryState = window.history.state || {};
    if (resumePromptSentinelRef.current || currentHistoryState.zyvraQuizResumePrompt) {
      const activeHistoryState = { ...currentHistoryState };
      delete activeHistoryState.zyvraQuizResumePrompt;
      activeHistoryState.zyvraQuizActiveSentinel = true;
      window.history.replaceState(activeHistoryState, '', window.location.href);
      resumePromptSentinelRef.current = false;
    } else if (!currentHistoryState.zyvraQuizActiveSentinel) {
      window.history.pushState(
        { ...currentHistoryState, zyvraQuizActiveSentinel: true },
        '',
        window.location.href
      );
    }

    const handlePopState = () => {
      if (pausingRef.current || submitting) return;
      window.history.pushState(
        { ...(window.history.state || {}), zyvraQuizActiveSentinel: true },
        '',
        window.location.href
      );
      const m = activeModalsRef.current;
      if (m.paletteOpen) {
        setPaletteOpen(false);
      } else if (m.overflowOpen) {
        setOverflowOpen(false);
      } else if (m.confirmSubmit) {
        setConfirmSubmit(false);
      } else if (m.showInstructionsModal) {
        setShowInstructionsModal(false);
      } else if (m.showPauseModal) {
        setShowPauseModal(false);
      } else {
        setShowPauseModal(true);
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('popstate', handlePopState);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('popstate', handlePopState);
    };
  }, [testPhase, submitting, pausing, recordDropoffEvent]);

  const recordViolation = useCallback(() => {
    if (testPhase !== 'active' || submitting || pausing) return;
    // Do not issue focus strikes in Practice mode
    if (test?.solution_mode === 'immediate') return;
    const now = Date.now();
    if (now - lastViolationAt.current < 1500) return;
    lastViolationAt.current = now;
    const nextCount = violationCountRef.current + 1;
    violationCountRef.current = nextCount;
    setViolationCount(nextCount);
    const strikeNum = Math.max(0, nextCount - 1);
    if (nextCount === 1) {
      setAntiCheatWarning(
        language === 'hi'
          ? '⚠️ फोकस सूचना: मॉक टेस्ट में विंडो बदलना मॉनिटर किया जाता है। पहली बार केवल चेतावनी है (0/3 स्ट्राइक)। 3 स्ट्राइक होने पर टेस्ट स्वतः सबमिट हो सकता है।'
          : '⚠️ Focus Notice: Switching away is monitored in Mock Tests. First switch is a warning only (0/3 strikes). Reaching 3 strikes may auto-submit your test.'
      );
    } else {
      setAntiCheatWarning(
        language === 'hi'
          ? `⚠️ फोकस चेतावनी (स्ट्राइक ${strikeNum}/3): टेस्ट स्क्रीन से बाहर जाना दर्ज हुआ। 3 स्ट्राइक पर टेस्ट स्वतः सबमिट हो सकता है।`
          : `⚠️ Focus Warning (Strike ${strikeNum}/3): Leaving the test window was detected. Reaching 3 strikes may auto-submit your test.`
      );
    }
    saveProgressSnapshot({ violationCount: nextCount }, true);
  }, [testPhase, submitting, pausing, test?.solution_mode, language, saveProgressSnapshot]);

  useEffect(() => {
    if (testPhase !== 'active' || confirmSubmit || showPauseModal || showInstructionsModal || submitting || test?.solution_mode === 'immediate') return undefined;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') recordViolation();
    };
    const handleWindowBlur = () => {
      if (!confirmSubmit && !showPauseModal && !showInstructionsModal && !submitting) {
        recordViolation();
      }
    };
    const preventClipboardShortcuts = (event) => {
      if ((event.ctrlKey || event.metaKey) && ['a', 'c', 'v', 'x'].includes(event.key.toLowerCase())) {
        event.preventDefault();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('keydown', preventClipboardShortcuts, true);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('keydown', preventClipboardShortcuts, true);
    };
  }, [testPhase, confirmSubmit, showPauseModal, showInstructionsModal, submitting, test?.solution_mode, recordViolation]);

  // Hindi translation on question change
  useEffect(() => {
    if (language !== 'hi' || !question) return undefined;

    const questionId = String(question.id || question.question_id || currentIndex);
    const entries = [];
    const questionEnglish = (question.question_en && (hasLatin(question.question_en) || !hasDevanagari(question.question_en)) ? question.question_en : '')
      || (question.question_text_en && (hasLatin(question.question_text_en) || !hasDevanagari(question.question_text_en)) ? question.question_text_en : '')
      || getQuestionText(question.question_text, 'en')
      || (typeof question.text === 'string' && !hasDevanagari(question.text) ? question.text : '')
      || '';
    const questionHindi = (typeof question.question_text_hi === 'string' && question.question_text_hi.trim() ? question.question_text_hi : '')
      || (typeof question.question_hi === 'string' && question.question_hi.trim() ? question.question_hi : '')
      || getStoredHindi(question.question_text)
      || (typeof question.text_hi === 'string' && question.text_hi.trim() ? question.text_hi : '')
      || (typeof question.question_text === 'string' && hasDevanagari(question.question_text) ? question.question_text : '')
      || '';

    if (!questionHindi && questionEnglish && !translatedData[questionId]?.question) {
      entries.push(['question', questionEnglish]);
    }

    for (const [key, option] of getOptionEntries(question.options)) {
      const optionEnglish = getQuestionText(option, 'en')
        || getQuestionText(option?.text, 'en')
        || (typeof option === 'string' ? option : '');
      const optionHindi = getStoredHindi(option);
      if (!optionHindi && optionEnglish && !translatedData[questionId]?.[`option:${key}`]) {
        entries.push([`option:${key}`, optionEnglish]);
      }
    }

    if (!entries.length) {
      setTranslatingQuestionId((current) => (current === questionId ? '' : current));
      return undefined;
    }

    setTranslatingQuestionId(questionId);
    const translations = entries.map(([field, text]) => {
      const cacheKey = `${questionId}:${field}`;
      let request = inFlightTranslations.current.get(cacheKey);
      if (!request) {
        request = translateText(text);
        inFlightTranslations.current.set(cacheKey, request);
        request.finally(() => inFlightTranslations.current.delete(cacheKey));
      }
      return request.then((value) => [field, value]);
    });

    Promise.all(translations)
      .then((values) => {
        setTranslatedData((current) => ({
          ...current,
          [questionId]: { ...current[questionId], ...Object.fromEntries(values) }
        }));
      })
      .catch(() => {})
      .finally(() => {
        setTranslatingQuestionId((current) => (current === questionId ? '' : current));
      });

    return undefined;
  }, [language, question, currentIndex, translatedData]);

  // Local storage auto-save on state change (throttled to user actions; NOT on 1s timer ticks)
  useEffect(() => {
    if (!attemptId) return;
    try {
      sessionStorage.setItem(`zyvra-responses-${attemptId}`, JSON.stringify(responses));
      localStorage.setItem(
        `zyvra-active-state-${attemptId}`,
        JSON.stringify({
          responses,
          visitedQuestions: Array.from(visitedQuestions),
          currentIndex,
          remaining: stateRef.current.remaining,
          updatedAt: Date.now()
        })
      );
    } catch (storageError) {
      console.error('Unable to save in-progress responses locally:', storageError);
    }
  }, [attemptId, responses, visitedQuestions, currentIndex]);

  // Submit test with multi-tier network resilience and retry
  const submit = useCallback(async (expired = false) => {
    if (submitLock.current || !attemptId || !supabase) return;
    submitLock.current = true;
    setSubmitting(true);
    setSubmitFailed(false);
    setError(null);
    setConfirmSubmit(false);
    setShowPauseModal(false);
    if (expired) setTimeExpired(true);

    if (cloudSyncTimeoutRef.current) {
      clearTimeout(cloudSyncTimeoutRef.current);
    }

    if (staleTabLockedRef.current) return;
    const curResponses = stateRef.current.responses || responses;

    if (test?.is_virtual) {
      try {
        let serverGrade = null;
        const questionIds = questions
          .map((q) => q?.id || q?.question_id)
          .filter((id) => isOptionUuid(id));
        const responsePayload = Object.entries(curResponses || {}).map(([qId, resp]) => ({
          question_id: qId,
          selected_option: resp?.selected_option || null,
          selected_option_id: resp?.selected_option_id || null,
          time_spent_seconds: Number(timeSpentRef.current?.[qId] ?? resp?.time_spent_seconds ?? 0)
        }));

        if (supabase && test?.chapter_id && questionIds.length > 0) {
          const { data: gradeData, error: gradeErr } = await withTimeout(
            supabase.rpc('grade_virtual_mini_test', {
              p_chapter_id: test.chapter_id,
              p_question_ids: questionIds,
              p_responses: responsePayload,
              p_positive_marks: Number(test.positive_marks || 1),
              p_negative_marks: Number(test.negative_marks ?? 0.25)
            }),
            QUIZ_REQUEST_TIMEOUT_MS,
            'Evaluating mini-test answers timed out. Please retry submit.'
          );
          if (gradeErr) throw gradeErr;
          serverGrade = normalizeRpcObject(gradeData) || gradeData;
        }

        const record = saveVirtualAttempt({
          userId: user?.id || 'guest',
          test,
          questions,
          responses: curResponses,
          timeSpentMap: timeSpentRef.current,
          startedAt: virtualStartedAtRef.current,
          serverGrade
        });
        if (user?.id) {
          recordStudyActivity(user.id, supabase, {
            questionsAttempted: Object.keys(curResponses || {}).length
          }).catch(() => {});
        }
        navigate(`/quiz/result/${record.id}`, {
          replace: true,
          state: { virtualAttempt: record, returnTo }
        });
      } catch (vErr) {
        console.error('Virtual submit error:', vErr);
        setError(vErr);
        setSubmitFailed(true);
      } finally {
        submitLock.current = false;
        setSubmitting(false);
      }
      return;
    }
    const allowedMistakeIds = Array.isArray(mistakeTimerMetadataRef.current?.mistake_timer_question_ids)
      && mistakeTimerMetadataRef.current.mistake_timer_question_ids.length > 0
      ? new Set(mistakeTimerMetadataRef.current.mistake_timer_question_ids.map((id) => String(id)))
      : null;
    const submittableQuestions = allowedMistakeIds
      ? questions.filter((q) => allowedMistakeIds.has(String(q.id || q.question_id)))
      : questions;
    if (attemptId && supabase && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      await flushPendingAnswers({ attemptId, supabase }).catch(() => {});
    }
    const baseResponses = submittableQuestions.map((q) => {
      const resp = curResponses[q.id];
      const optId = isOptionUuid(resp?.selected_option_id) ? resp.selected_option_id : null;
      return {
        question_id: q.id,
        selected_option: optId ? null : (lockedAnswersRef.current.get(q.id) || resp?.selected_option || null),
        selected_option_ids: optId ? [optId] : null,
        marked_for_review: Boolean(resp?.marked_for_review),
        time_spent_seconds: timeSpentRef.current[q.id] || 0
      };
    });
    const p_responses = mergePendingAnswersIntoResponses(baseResponses, readPendingAnswers(attemptId));

    // Synchronously back up submission payload in localStorage
    try {
      localStorage.setItem(`zyvra_attempt_timespent_${attemptId}`, JSON.stringify(timeSpentRef.current));
      localStorage.setItem(`zyvra_submitted_backup_${attemptId}`, JSON.stringify(p_responses));
    } catch { /* storage fallback */ }

    let submitSuccess = false;
    let lastError = null;

    // Retry loop: up to 2 attempts for transient connection drops
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const requestController = new globalThis.AbortController();
        const { error: submitError } = await withTimeout(
          supabase.rpc('submit_test_attempt', {
            p_attempt_id: attemptId,
            p_responses
          }).abortSignal(requestController.signal),
          PROGRESS_REQUEST_TIMEOUT_MS,
          'Submission timed out. Your answers are preserved; reconnect and retry.',
          () => requestController.abort()
        );

        if (!submitError) {
          submitSuccess = true;
          break;
        }

        // If RPC indicates attempt is already completed or primary key duplicate, treat as fulfilled
        const errMsg = String(submitError?.message || '').toLowerCase();
        if (errMsg.includes('completed') || errMsg.includes('already submitted') || submitError.code === '23505') {
          submitSuccess = true;
          break;
        }
        lastError = submitError;
      } catch (networkErr) {
        lastError = networkErr;
      }

      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }

    // Verify against server state if RPC reported an error
    if (!submitSuccess) {
      try {
        const { data: verified, error: verifyError } = await withTimeout(
          supabase
            .from('test_attempts')
            .select('id, status, completed_at')
            .eq('id', attemptId)
            .maybeSingle(),
          PROGRESS_REQUEST_TIMEOUT_MS,
          'Could not verify whether the timed-out submission completed.'
        );
        if (verifyError) throw verifyError;

        if (verified && (verified.completed_at || ['completed', 'submitted', 'graded', 'finished'].includes(String(verified.status).toLowerCase()))) {
          submitSuccess = true;
        }
      } catch (verifyError) {
        console.warn('Unable to verify submission status:', verifyError);
        lastError = lastError || verifyError;
      }
    }

    if (submitSuccess) {
      retrySubmitOnReconnectRef.current = false;
      if (user) {
        sessionStorage.removeItem(`zyvra-active-attempt-${user.id}-${testId}`);
        localStorage.removeItem(`zyvra-paused-attempt-${user.id}-${testId}`);
        localStorage.removeItem(`zyvra_test_progress_${user.id}_${testId}`);
      }
      sessionStorage.removeItem(`zyvra-responses-${attemptId}`);
      localStorage.removeItem(`zyvra-active-state-${attemptId}`);
      clearPendingAnswers(attemptId);

      if (refreshAccount) {
        void refreshAccount();
      }
      void recordStudyActivity(supabase, user?.id, 'test_completed');
      if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function') {
        window.dispatchEvent(new window.CustomEvent('zyvra:coins-updated'));
        window.dispatchEvent(new window.CustomEvent('zyvra:test-submitted'));
      }

      const guessArray = Array.from(guessedQuestions);
      if (attemptId) {
        try {
          localStorage.setItem(`zyvra_attempt_lang_${attemptId}`, language);
          sessionStorage.setItem(`zyvra_attempt_lang_${attemptId}`, language);
          if (challengerInfo) {
            sessionStorage.setItem(`zyvra_challenge_${attemptId}`, JSON.stringify(challengerInfo));
          }
          if (guessArray.length > 0) {
            sessionStorage.setItem(`zyvra_guesses_${attemptId}`, JSON.stringify(guessArray));
          }
          if (testId) {
            sessionStorage.removeItem(`zyvra_active_guesses_${testId}`);
            sessionStorage.setItem(`zyvra_last_submitted_quiz_${testId}`, String(Date.now()));
          }
        } catch { /* storage unavailable */ }
      }
      navigate(`/quiz/result/${attemptId}`, { replace: true, state: { returnTo, challenger: challengerInfo, guesses: guessArray, quizLanguage: language } });
    } else {
      submitLock.current = false;
      setSubmitting(false);
      setSubmitFailed(true);
      retrySubmitOnReconnectRef.current = Boolean(expired || timeExpired);
      setError({
        message: lastError?.message || 'Unable to submit your responses due to a network connection issue. Your answers are safely preserved on this device.',
        technical: lastError?.message || (typeof lastError === 'object' ? JSON.stringify(lastError) : String(lastError))
      });
    }
  }, [attemptId, supabase, questions, user, testId, navigate, returnTo, refreshAccount, language, timeExpired, challengerInfo, guessedQuestions, responses]);
  submitRef.current = submit;

  // Isolated timer callbacks so 1s ticks never re-render LiveQuiz
  const handleTickRemaining = useCallback((next) => {
    remainingRef.current = next;
    stateRef.current.remaining = next;
  }, []);

  const handleWarning5Min = useCallback(() => {
    if (!hasWarned5MinRef.current) {
      hasWarned5MinRef.current = true;
      setToast(language === 'hi' ? '⏳ 5 मिनट शेष हैं! कृपया अपने उत्तरों की समीक्षा करें।' : '⏳ 5 minutes remaining! Please review your answers.');
    }
  }, [language]);

  const handleWarning1Min = useCallback(() => {
    if (!hasWarned1MinRef.current) {
      hasWarned1MinRef.current = true;
      setToast(language === 'hi' ? '⚠️ अंतिम 1 मिनट शेष! टेस्ट जल्द ही स्वतः जमा हो जाएगा।' : '⚠️ Final 1 minute remaining! Test will be auto-submitted shortly.');
    }
  }, [language]);

  const handleTimeExpired = useCallback(() => {
    if (!autoSubmitTriggeredRef.current) {
      autoSubmitTriggeredRef.current = true;
      submitRef.current?.(true);
    }
  }, []);

  const questionId = String(question?.id || question?.question_id || currentIndex);
  const questionTranslations = translatedData[questionId] || {};

  // Strict English question resolution
  const qEnCandidate = getQuestionText(question?.question_text, 'en')
    || (question?.question_en && (hasLatin(question.question_en) || !hasDevanagari(question.question_en)) ? question.question_en : '')
    || (question?.question_text_en && (hasLatin(question.question_text_en) || !hasDevanagari(question.question_text_en)) ? question.question_text_en : '')
    || (typeof question?.text === 'string' && !hasDevanagari(question.text) ? question.text : '')
    || (typeof question?.question_text === 'string' && !hasDevanagari(question.question_text) ? question.question_text : '');

  const questionEnglish = qEnCandidate || (typeof question?.question_en === 'string' ? question.question_en : '') || question?.text || '';

  // Strict Hindi question resolution
  const qHiCandidate = (typeof question?.question_text_hi === 'string' && question.question_text_hi.trim() ? question.question_text_hi : '')
    || (typeof question?.question_hi === 'string' && question.question_hi.trim() ? question.question_hi : '')
    || getStoredHindi(question?.question_text)
    || (typeof question?.text_hi === 'string' && question.text_hi.trim() ? question.text_hi : '')
    || (typeof question?.question_text === 'string' && hasDevanagari(question.question_text) ? question.question_text : '')
    || questionTranslations.question
    || '';

  const questionHindi = qHiCandidate || '';

  // When language === 'en', strictly pick English text
  // When language === 'hi', pick Hindi (or translation or fallback to English)
  const displayedQuestionText = getLocalizedText(questionEnglish, questionHindi, language);

  const optionEntries = useMemo(() => {
    let raw = question?.options;
    if (typeof raw === 'string') {
      try {
        raw = JSON.parse(raw);
      } catch { /* fullscreen ignore */ }
    }
    if (raw != null) {
      const parsed = getOptionEntries(raw);
      if (parsed.length > 0) return parsed;
    }
    return ['A', 'B', 'C', 'D', 'E']
      .filter((k) => {
        const lower = k.toLowerCase();
        return (
          question?.[`option_${lower}`] !== undefined ||
          question?.[`option_${lower}_en`] !== undefined ||
          question?.[`option_${lower}_hi`] !== undefined
        );
      })
      .map((k) => {
        const lower = k.toLowerCase();
        return [
          k,
          {
            en: question?.[`option_${lower}_en`] || question?.[`option_${lower}`] || '',
            hi: question?.[`option_${lower}_hi`] || question?.[`option_${lower}`] || ''
          }
        ];
      });
  }, [question]);

  const stats = useMemo(() => {
    let answered = 0;
    let markedOnly = 0;
    let answeredAndMarked = 0;
    let notVisited = 0;
    let notAnswered = 0;

    (questions || []).forEach((q, idx) => {
      const qId = q.id;
      const resp = responses?.[qId];
      const hasAnswer = Boolean(resp?.selected_option);
      const isMarked = Boolean(resp?.marked_for_review);
      const isVisited = visitedQuestions.has(qId) || hasAnswer || isMarked || currentIndex === idx;

      if (hasAnswer && isMarked) {
        answeredAndMarked += 1;
      } else if (hasAnswer) {
        answered += 1;
      } else if (isMarked) {
        markedOnly += 1;
      } else if (!isVisited) {
        notVisited += 1;
      } else {
        notAnswered += 1;
      }
    });

    const totalAnswered = answered + answeredAndMarked;
    const totalUnanswered = notAnswered + notVisited + markedOnly;

    return {
      answered,
      markedOnly,
      answeredAndMarked,
      notVisited,
      notAnswered,
      totalAnswered,
      totalUnanswered,
      totalQuestions: questions?.length || 0
    };
  }, [questions, responses, visitedQuestions, currentIndex]);

  const attemptedCount = stats.totalAnswered;
  const markedCount = stats.markedOnly + stats.answeredAndMarked;
  const paletteCounts = useMemo(
    () => getQuestionPaletteCounts(questions, responses, selectedSubjectFilter),
    [questions, responses, selectedSubjectFilter]
  );

  const sectionSummaryRows = useMemo(() => {
    if (availableSubjects.length <= 1) return [];
    return availableSubjects.map((subj) => ({
      section: subj,
      ...getDetailedPaletteCounts(questions, responses, visitedQuestions, subj)
    }));
  }, [availableSubjects, questions, responses, visitedQuestions]);

  const answer = useCallback(async (option, optionUuid = null) => {
    if (!question?.id || submitting || pausing) return;
    const qId = question.id;
    const targetQId = question.question_id || question.id;
    const resolvedUuid = isOptionUuid(optionUuid) ? optionUuid : null;
    const normalizedOpt = normalizeOptionKey(option);
    if (!normalizedOpt && !resolvedUuid) return;

    const isImmediate = test?.solution_mode === 'immediate';

    // 1. PRACTICE MODE GUARD: Strict permanent lock on first selection
    if (isImmediate) {
      if (lockedAnswersRef.current.has(qId) || responses[qId]?.selected_option || responses[qId]?.selected_option_id) {
        return;
      }
      lockedAnswersRef.current.set(qId, normalizedOpt || resolvedUuid);
    } else {
      // 2. TEST / EXAM MODE: Update selection freely
      lockedAnswersRef.current.set(qId, normalizedOpt || resolvedUuid);
    }

    // 3. UPDATE RESPONSES & SNAPSHOT
    const nextResponses = {
      ...responses,
      [qId]: {
        ...responses[qId],
        selected_option: normalizedOpt,
        selected_option_id: resolvedUuid,
        locked_at: new Date().toISOString()
      }
    };
    stateRef.current.responses = nextResponses;
    setResponses(nextResponses);

    // Defer localStorage serialization & snapshot sync to microtask so UI updates at 0ms
    const isVirtualSession = Boolean(test?.is_virtual || String(attemptId).startsWith('vatt-'));
    const queueMicro = typeof queueMicrotask === 'function' ? queueMicrotask : (fn) => Promise.resolve().then(fn);
    queueMicro(() => {
      if (attemptId && !isVirtualSession) {
        enqueuePendingAnswer(attemptId, {
          question_id: question.id,
          target_question_id: question.question_id || question.id,
          selected_option: nextResponses[question.id]?.selected_option || null,
          selected_option_id: nextResponses[question.id]?.selected_option_id || null,
          marked_for_review: Boolean(nextResponses[question.id]?.marked_for_review)
        });
      }
      saveProgressSnapshot({ responses: nextResponses }, true);
    });

    // 4. PRACTICE MODE: Fetch Authoritative Evaluation Securely
    const hasAuthoritative = Boolean(normalizeCorrectAnswer(
      question?.correct_answer ?? question?.correct_option ?? question?.answer,
      question?.options
    ));

    if (isImmediate && !hasAuthoritative && supabase) {
      setEvaluatingQuestionIds((prev) => new Set(prev).add(qId));
      setEvaluationErrors((prev) => {
        const next = { ...prev };
        delete next[qId];
        return next;
      });

      // Run authoritative evaluation in background without blocking immediate UI state
      void (async () => {
        try {
          let res = null;
          if (attemptId) {
            const { data: rpcAnswerData, error: rpcAnswerErr } = await supabase.rpc('submit_question_answer', {
              p_attempt_id: attemptId,
              p_question_id: targetQId,
              p_selected_option: resolvedUuid ? null : normalizedOpt,
              p_selected_option_ids: resolvedUuid ? [resolvedUuid] : null
            });
            if (!rpcAnswerErr && rpcAnswerData?.allowed) {
              res = rpcAnswerData;
            }
          }

          if (!res) {
            const { data: rpcData, error: rpcError } = await supabase.rpc('get_single_question_feedback', {
              p_test_id: testId,
              p_question_id: targetQId,
              p_selected_option: resolvedUuid ? null : normalizedOpt,
              p_selected_option_id: resolvedUuid
            });
            if (!rpcError && rpcData?.allowed) {
              res = rpcData;
            } else if (rpcError) {
              throw rpcError;
            }
          }

          if (res?.allowed) {
            const ans = normalizeCorrectAnswer(res.correct_answer, question.options);
            if (res.correct_option_id) {
              question.correct_option_id = res.correct_option_id;
            }
            if (ans) {
              question.correct_answer = ans;
              question.correct_option = ans;
              question.answer = ans;
              if (res.explanation) question.explanation = res.explanation;
              if (res.explanation_hi) question.explanation_hi = res.explanation_hi;
              if (res.distractor_notes) question.distractor_notes = res.distractor_notes;
              setQuestions((prev) => [...prev]);
            }
          } else {
            console.warn('[LiveQuiz:answer] Feedback RPC did not return an allowed answer:', res);
          }
        } catch (err) {
          console.warn('[LiveQuiz:answer] Error evaluating answer:', err);
          setEvaluationErrors((prev) => ({
            ...prev,
            [qId]: 'Unable to fetch evaluation. Your answer is safely locked.'
          }));
        } finally {
          setEvaluatingQuestionIds((prev) => {
            const next = new Set(prev);
            next.delete(qId);
            return next;
          });
        }
      })();
    } else if (attemptId && supabase && !test?.is_virtual && !String(attemptId).startsWith('vatt-')) {
      // Test Mode (or immediate with known answer): record updated answer to backend or offline queue
      const pendingPayload = {
        question_id: qId,
        target_question_id: targetQId,
        selected_option: normalizedOpt,
        selected_option_id: resolvedUuid,
        marked_for_review: Boolean(nextResponses[qId]?.marked_for_review)
      };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        enqueuePendingAnswer(attemptId, pendingPayload);
      } else {
        supabase
          .rpc('submit_question_answer', {
            p_attempt_id: attemptId,
            p_question_id: targetQId,
            p_selected_option: resolvedUuid ? null : normalizedOpt,
            p_selected_option_ids: resolvedUuid ? [resolvedUuid] : null
          })
          .then(({ error: bgErr }) => {
            if (bgErr) enqueuePendingAnswer(attemptId, pendingPayload);
          })
          .catch(() => {
            enqueuePendingAnswer(attemptId, pendingPayload);
          });
      }
    }
  }, [question, submitting, pausing, test?.solution_mode, test?.is_virtual, responses, saveProgressSnapshot, supabase, attemptId, testId]);

  const clearResponse = useCallback(() => {
    if (!question?.id || submitting || pausing) return;
    const isImmediate = test?.solution_mode === 'immediate';
    if (isImmediate) return; // Cannot clear in immediate practice mode

    const qId = question.id;
    const targetQId = question.question_id || question.id;

    lockedAnswersRef.current.delete(qId);

    const nextResponses = {
      ...responses,
      [qId]: {
        ...responses[qId],
        selected_option: null,
        selected_option_id: null
      }
    };
    stateRef.current.responses = nextResponses;
    setResponses(nextResponses);

    // Defer localStorage serialization & snapshot sync to microtask so UI updates at 0ms
    const isVirtualSession = Boolean(test?.is_virtual || String(attemptId).startsWith('vatt-'));
    const queueMicro = typeof queueMicrotask === 'function' ? queueMicrotask : (fn) => Promise.resolve().then(fn);
    queueMicro(() => {
      if (attemptId && !isVirtualSession) {
        enqueuePendingAnswer(attemptId, {
          question_id: question.id,
          target_question_id: question.question_id || question.id,
          selected_option: nextResponses[question.id]?.selected_option || null,
          selected_option_id: nextResponses[question.id]?.selected_option_id || null,
          marked_for_review: Boolean(nextResponses[question.id]?.marked_for_review)
        });
      }
      saveProgressSnapshot({ responses: nextResponses }, true);
    });

    if (attemptId && supabase && !isVirtualSession) {
      const clearPayload = {
        question_id: qId,
        target_question_id: targetQId,
        selected_option: null,
        selected_option_id: null,
        marked_for_review: Boolean(nextResponses[qId]?.marked_for_review)
      };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        enqueuePendingAnswer(attemptId, clearPayload);
      } else {
        supabase
          .rpc('submit_question_answer', {
            p_attempt_id: attemptId,
            p_question_id: targetQId,
            p_selected_option: null,
            p_selected_option_ids: null
          })
          .then(({ error: clrErr }) => {
            if (clrErr) enqueuePendingAnswer(attemptId, clearPayload);
          })
          .catch(() => {
            enqueuePendingAnswer(attemptId, clearPayload);
          });
      }
    }
  }, [question, submitting, pausing, test?.solution_mode, test?.is_virtual, responses, saveProgressSnapshot, attemptId, supabase]);

  const retryEvaluation = async (qId) => {
    const targetQId = question.question_id || question.id;
    const selected = lockedAnswersRef.current.get(qId) || responses[qId]?.selected_option;
    const selectedUuid = isOptionUuid(responses[qId]?.selected_option_id) ? responses[qId].selected_option_id : null;
    if ((!selected && !selectedUuid) || !supabase) return;

    setEvaluatingQuestionIds((prev) => new Set(prev).add(qId));
    setEvaluationErrors((prev) => {
      const next = { ...prev };
      delete next[qId];
      return next;
    });

    try {
      let res = null;
      if (attemptId) {
        const { data: rpcAnswerData, error: rpcAnswerErr } = await supabase.rpc('submit_question_answer', {
          p_attempt_id: attemptId,
          p_question_id: targetQId,
          p_selected_option: selectedUuid ? null : selected,
          p_selected_option_ids: selectedUuid ? [selectedUuid] : null
        });
        if (!rpcAnswerErr && rpcAnswerData?.allowed) {
          res = rpcAnswerData;
        }
      }

      if (!res) {
        const { data: rpcData, error: rpcError } = await supabase.rpc('get_single_question_feedback', {
          p_test_id: testId,
          p_question_id: targetQId,
          p_selected_option: selectedUuid ? null : selected,
          p_selected_option_id: selectedUuid
        });
        if (!rpcError && rpcData?.allowed) {
          res = rpcData;
        } else if (rpcError) {
          throw rpcError;
        }
      }

      if (res?.allowed) {
        const ans = normalizeCorrectAnswer(res.correct_answer, question.options);
        if (ans) {
          question.correct_answer = ans;
          question.correct_option = ans;
          question.answer = ans;
          if (res.explanation) question.explanation = res.explanation;
          if (res.explanation_hi) question.explanation_hi = res.explanation_hi;
          if (res.distractor_notes) question.distractor_notes = res.distractor_notes;
          setQuestions((prev) => [...prev]);
        }
      } else {
        throw new Error(res?.error || 'Evaluation not allowed.');
      }
    } catch {
      setEvaluationErrors((prev) => ({
        ...prev,
        [qId]: 'Retry failed. Check your internet connection.'
      }));
    } finally {
      setEvaluatingQuestionIds((prev) => {
        const next = new Set(prev);
        next.delete(qId);
        return next;
      });
    }
  };

  const toggleReview = useCallback(() => {
    if (bookmarkSaving) return;
    const isSavingBookmark = !responses[question.id]?.marked_for_review;
    setBookmarkSaving(true);
    const nextResponses = {
      ...responses,
      [question.id]: {
        ...responses[question.id],
        marked_for_review: !responses[question.id]?.marked_for_review
      }
    };
    setResponses(nextResponses);
    if (attemptId) {
      enqueuePendingAnswer(attemptId, {
        question_id: question.id,
        target_question_id: question.question_id || question.id,
        selected_option: nextResponses[question.id]?.selected_option || null,
        selected_option_id: nextResponses[question.id]?.selected_option_id || null,
        marked_for_review: Boolean(nextResponses[question.id]?.marked_for_review)
      });
    }
    saveProgressSnapshot({ responses: nextResponses }, true);
    try {
      const stored = JSON.parse(localStorage.getItem('zyvra_saved_question_bookmarks') || '[]');
      const bookmarks = Array.isArray(stored) ? stored : [];
      const bookmarkId = `question:${testId}:${question.id}`;
      const nextBookmarks = isSavingBookmark
        ? [
            ...bookmarks.filter((item) => item.id !== bookmarkId),
            {
              id: bookmarkId,
              user_id: user?.id || null,
              type: 'question',
              test_id: testId,
              test_title: test?.title || 'Practice Test',
              question_text: language === 'hi' ? (questionHindi || questionEnglish) : (questionEnglish || questionHindi),
              options: optionEntries.map(([key, option]) => ({
                key,
                text: typeof option === 'string'
                  ? option
                  : (language === 'hi' ? (option?.hi || option?.en || '') : (option?.en || option?.hi || ''))
              })),
              savedAt: new Date().toISOString()
            }
          ]
        : bookmarks.filter((item) => item.id !== bookmarkId);
      localStorage.setItem('zyvra_saved_question_bookmarks', JSON.stringify(nextBookmarks));
    } catch (storageError) {
      console.warn('Unable to persist question bookmark:', storageError);
    }
    setToast(nextResponses[question.id].marked_for_review ? 'Question bookmarked for review.' : 'Bookmark removed.');
    window.setTimeout(() => setBookmarkSaving(false), 250);
  }, [bookmarkSaving, responses, question, saveProgressSnapshot, user?.id, testId, test?.title, language, questionHindi, questionEnglish, optionEntries, attemptId]);

  const goTo = useCallback((index) => {
    setCurrentIndex(index);
    setPaletteOpen(false);
    const visited = new Set(stateRef.current.visitedQuestions);
    const questionId = questions[index]?.id;
    if (questionId) visited.add(questionId);
    setVisitedQuestions(visited);
    saveProgressSnapshot({ currentIndex: index, visited }, true);
  }, [questions, saveProgressSnapshot]);

  const markForReviewAndNext = () => {
    if (!question || bookmarkSaving || submitting || pausing) return;
    if (!responses[question.id]?.marked_for_review) toggleReview();
    if (currentIndex < questions.length - 1) {
      animateToQuestion(currentIndex + 1, 'left');
    } else {
      confirm();
    }
  };

  const changeLanguage = (nextLanguage) => {
    setLanguage(nextLanguage);
    if (attemptId) saveProgressSnapshot({ language: nextLanguage }, true);
  };

  const animateToQuestion = useCallback((targetIndex, direction, dragOffset = null) => {
    const clamped = Math.max(0, Math.min((questions?.length || 1) - 1, targetIndex));
    const el = slideStageRef.current;
    const session = ++slideSessionRef.current;

    if (activeSlideAnimRef.current) {
      activeSlideAnimRef.current.cancel();
      activeSlideAnimRef.current = null;
    }

    if (clamped === currentIndex || !el) {
      if (el) {
        el.style.transition = '';
        el.style.transform = '';
        el.style.opacity = '';
      }
      if (clamped !== currentIndex) goTo(clamped);
      return;
    }

    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced || typeof el.animate !== 'function') {
      el.style.transition = '';
      el.style.transform = '';
      el.style.opacity = '';
      goTo(clamped);
      return;
    }

    const dir = direction || (clamped > currentIndex ? 'left' : 'right');
    const startX = typeof dragOffset === 'number' && Number.isFinite(dragOffset) ? dragOffset : 0;
    const startOpacity = startX === 0 ? 1 : Math.max(0.7, 1 - Math.abs(startX) / 420);
    const exitX = dir === 'left' ? -56 : 56;

    el.style.transition = 'none';
    el.style.transform = '';
    el.style.opacity = '';

    const exitAnim = el.animate(
      [
        { transform: `translate3d(${startX}px, 0, 0)`, opacity: startOpacity },
        { transform: `translate3d(${exitX}px, 0, 0)`, opacity: 0 }
      ],
      { duration: 95, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' }
    );
    activeSlideAnimRef.current = exitAnim;

    exitAnim.onfinish = () => {
      if (slideSessionRef.current !== session) return;
      exitAnim.cancel();
      goTo(clamped);
      requestAnimationFrame(() => {
        if (slideSessionRef.current !== session || !slideStageRef.current) return;
        const enterX = dir === 'left' ? 44 : -44;
        const enterAnim = slideStageRef.current.animate(
          [
            { transform: `translate3d(${enterX}px, 0, 0)`, opacity: 0 },
            { transform: 'translate3d(0, 0, 0)', opacity: 1 }
          ],
          { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
        );
        activeSlideAnimRef.current = enterAnim;
        enterAnim.onfinish = () => {
          if (activeSlideAnimRef.current === enterAnim) activeSlideAnimRef.current = null;
        };
      });
    };
  }, [currentIndex, questions?.length, goTo]);

  const { swipeHandlers: questionSwipeHandlers } = useSwipeGesture({
    targetRef: slideStageRef,
    enablePointer: false,
    autoAnimateOnSwipe: false,
    ignoreButtons: true,
    canSwipeLeft: currentIndex < (questions?.length || 1) - 1,
    canSwipeRight: currentIndex > 0,
    onSwipeLeft: (dx) => animateToQuestion(currentIndex + 1, 'left', dx),
    onSwipeRight: (dx) => animateToQuestion(currentIndex - 1, 'right', dx)
  });

  const { swipeHandlers: paletteSwipeHandlers } = useSwipeGesture({
    dragVisual: false,
    disabled: !paletteOpen,
    onSwipeRight: () => setPaletteOpen(false)
  });

  useEffect(() => () => {
    if (activeSlideAnimRef.current) {
      activeSlideAnimRef.current.cancel();
      activeSlideAnimRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (testPhase !== 'active') return;
    try {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
      const quizRoot = document.querySelector('.live-quiz');
      if (quizRoot) quizRoot.scrollTop = 0;
    } catch {
      window.scrollTo?.(0, 0);
    }
  }, [currentIndex, testPhase]);

  useEffect(() => {
    if (testPhase !== 'active') return;
    const strip = questionStripRef.current;
    if (!strip) return;
    const rafId = requestAnimationFrame(() => {
      const activeBtn = strip.querySelector(`[data-strip-index="${currentIndex}"]`);
      if (!activeBtn) return;
      const stripRect = strip.getBoundingClientRect();
      const btnRect = activeBtn.getBoundingClientRect();
      const delta = (btnRect.left + btnRect.width / 2) - (stripRect.left + stripRect.width / 2);
      if (Math.abs(delta) > 1) {
        strip.scrollTo({ left: Math.max(0, strip.scrollLeft + delta), behavior: 'smooth' });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [currentIndex, questions.length, testPhase]);

  const confirm = () => {
    const liveRemaining = testPhase === 'active' && deadline ? getRemainingSeconds(deadline) : remainingRef.current;
    if (liveRemaining === 0) submit(true);
    else {
      setRemaining(liveRemaining);
      setConfirmSubmit(true);
    }
  };

  // CBT Examination Keyboard Shortcuts (A-E, 1-5, Arrows, N/P, M, Enter)
  useEffect(() => {
    if (testPhase !== 'active' || confirmSubmit || showPauseModal || showInstructionsModal || showQuestionPaper || submitting || submitFailed || paletteOpen) {
      return undefined;
    }

    const handleKeyDown = (event) => {
      const targetTag = event.target?.tagName?.toUpperCase();
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(targetTag) || event.target?.isContentEditable) {
        return;
      }

      if (event.ctrlKey || event.altKey || event.metaKey) {
        return;
      }

      const key = event.key;

      if (key === 'Enter' && targetTag !== 'BUTTON') {
        event.preventDefault();
        if (currentIndex < (questions?.length || 0) - 1) {
          animateToQuestion(currentIndex + 1, 'left');
        }
      } else if (key === 'ArrowRight' || key === 'PageDown' || key === 'n' || key === 'N') {
        event.preventDefault();
        if (currentIndex < (questions?.length || 0) - 1) {
          animateToQuestion(currentIndex + 1, 'left');
        }
      } else if (key === 'ArrowLeft' || key === 'PageUp' || key === 'p' || key === 'P') {
        event.preventDefault();
        if (currentIndex > 0) {
          animateToQuestion(currentIndex - 1, 'right');
        }
      } else if (key === 'm' || key === 'M') {
        event.preventDefault();
        toggleReview();
      } else if (key === 'Backspace') {
        if (test?.solution_mode !== 'immediate') {
          event.preventDefault();
          clearResponse();
        }
      } else {
        const displaySlotIdx = {
          '1': 0, 'a': 0, 'A': 0,
          '2': 1, 'b': 1, 'B': 1,
          '3': 2, 'c': 2, 'C': 2,
          '4': 3, 'd': 3, 'D': 3,
          '5': 4, 'e': 4, 'E': 4
        }[key];
        if (displaySlotIdx !== undefined && question) {
          let rawEntries = question.options ? getOptionEntries(question.options) : [];
          if (!rawEntries || rawEntries.length === 0) {
            rawEntries = ['A', 'B', 'C', 'D', 'E']
              .filter((optKey) => {
                const k = optKey.toLowerCase();
                return question[`option_${k}`] !== undefined ||
                  question[`option_${k}_en`] !== undefined ||
                  question[`option_${k}_hi`] !== undefined;
              })
              .map((optKey) => {
                const k = optKey.toLowerCase();
                return [
                  optKey,
                  {
                    en: question[`option_${k}_en`] || question[`option_${k}`] || '',
                    hi: question[`option_${k}_hi`] || question[`option_${k}`] || ''
                  }
                ];
              });
          }
          const orderedEntries = test?.shuffle_options
            ? shuffleQuestionOptionsDeterministically(rawEntries, `${attemptId || 'preview'}:${question.id || currentIndex}`)
            : rawEntries;
          const targetEntry = orderedEntries[displaySlotIdx];
          if (targetEntry) {
            event.preventDefault();
            const [resolvedKey, resolvedOpt] = targetEntry;
            const resolvedUuid = isOptionUuid(resolvedOpt?.id) ? resolvedOpt.id : null;
            answer(resolvedKey, resolvedUuid);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [testPhase, confirmSubmit, showPauseModal, showInstructionsModal, showQuestionPaper, submitting, submitFailed, paletteOpen, currentIndex, questions, test?.solution_mode, test?.shuffle_options, attemptId, question, answer, clearResponse, toggleReview, goTo, animateToQuestion]);

  useEffect(() => {
    if (!confirmSubmit && !showPauseModal && !showInstructionsModal) return undefined;
    const handleModalEscape = (event) => {
      if (event.key !== 'Escape') return;
      if (showPauseModal && !pausing) setShowPauseModal(false);
      else if (confirmSubmit && !submitting) setConfirmSubmit(false);
      else if (showInstructionsModal) setShowInstructionsModal(false);
    };
    window.addEventListener('keydown', handleModalEscape);
    return () => window.removeEventListener('keydown', handleModalEscape);
  }, [confirmSubmit, showPauseModal, showInstructionsModal, pausing, submitting]);

  // Stale Duplicate Tab Guard
  if (staleTabLocked) {
    return (
      <main className="quiz-error-page" role="alertdialog" aria-modal="true" aria-labelledby="stale-tab-title">
        <div className="quiz-error-card">
          <div className="locked-icon"><LockKeyhole size={23} /></div>
          <h1 id="stale-tab-title">
            {language === 'hi' ? 'यह टेस्ट दूसरे टैब में सक्रिय है' : 'This test session is active in another tab'}
          </h1>
          <p>
            {language === 'hi'
              ? 'डेटा ओवरराइट से बचने के लिए इस पुराने टैब को रोक दिया गया है। कृपया नए टैब में परीक्षा जारी रखें।'
              : 'To prevent progress overwrites, syncing in this older tab has been paused. Continue your exam in the active tab.'}
          </p>
          <Link className="button button-outline min-h-[44px]" to={returnTo || '/tests'} replace>
            <ArrowLeft size={15} /> {language === 'hi' ? 'टेस्ट सूची पर जाएं' : 'Back to tests'}
          </Link>
        </div>
      </main>
    );
  }

  // Loading Screen
  if (loading) {
    return (
      <main className="quiz-loading">
        <LoadingSkeleton rows={5} />
      </main>
    );
  }

  // Error Screen
  if (error && (!test || testPhase === 'loading')) {
    const isObject = typeof error === 'object' && error !== null;
    const errorMessage = isObject ? error.message : error;
    const technicalError = isObject ? error.technical : '';

    return (
      <main className="quiz-error-page">
        <div className="quiz-error-card">
          <div className="locked-icon"><LockKeyhole size={23} /></div>
          <h1>{errorMessage === 'User session not found. Please log in first.' ? 'Authentication required' : 'We couldn’t open this test'}</h1>
          <p>{errorMessage}</p>
          {technicalError && (
            <p style={{ color: '#ef4444', fontSize: '13px', marginTop: '8px', wordBreak: 'break-word', fontFamily: 'monospace' }}>
              {technicalError}
            </p>
          )}
          <Link className="button button-outline" to={!user ? '/auth' : '/tests'}>
            <ArrowLeft size={15} /> {!user ? 'Log in' : 'Back to tests'}
          </Link>
          <button type="button" className="button button-outline" onClick={() => navigate(0)}>
            <RefreshCw size={15} /> Retry
          </button>
        </div>
      </main>
    );
  }

  // PHASE 1: PRE-TEST INSTRUCTIONS SCREEN (Before Timer Starts)
  if (testPhase === 'instructions') {
    const effectiveCount = isMistakesMode
      ? (mistakeQuestionCount || questions.length)
      : (totalQuestionCount || questions?.length || 0);

    return (
      <InstructionsScreen
        test={test}
        returnTo={returnTo}
        language={language}
        changeLanguage={changeLanguage}
        isMistakesMode={isMistakesMode}
        isMiniTest={isMiniTestConfig(test, effectiveCount)}
        effectiveCount={effectiveCount}
        getPatternLabel={getPatternLabel}
        FormattedInstructions={FormattedInstructions}
        PaletteLegend={PaletteLegend}
        declared={declared}
        setDeclared={setDeclared}
        startingTest={startingTest}
        onStartTest={handleStartTest}
        error={error}
        syncBannersNode={(
          <LiveQuizSyncBanners
            showOnlineToast={showOnlineToast}
            isOnline={isOnline}
            progressSyncBanner={progressSyncBanner}
            language={language}
          />
        )}
      />
    );
  }

  // PHASE 2: RESUME PROMPT SCREEN (Incomplete Attempt Detected)
  if (testPhase === 'resume_prompt') {
    return (
      <main className="quiz-instructions-screen resume-prompt-screen">
        <header className="instructions-header">
          <Link to={returnTo} replace className="quiz-brand">
            <img src="/logo-192.png" alt="Zyvra" className="w-8 h-8 rounded-xl object-contain shadow-sm" />
            <span>ZYVRA<span>RESUME TEST</span></span>
          </Link>
          <Link
            to={returnTo}
            replace
            className="button button-outline text-xs min-h-[44px] inline-flex items-center"
            onClick={(event) => {
              event.preventDefault();
              if (resumePromptSentinelRef.current || window.history.state?.zyvraQuizResumePrompt) {
                window.history.back();
              } else {
                navigate(returnTo, { replace: true });
              }
            }}
          >
            <ArrowLeft size={14} /> Exit to Tests
          </Link>
        </header>

      <LiveQuizSyncBanners
        showOnlineToast={showOnlineToast}
        isOnline={isOnline}
        progressSyncBanner={progressSyncBanner}
        language={language}
      />

        <div className="instructions-container resume-container">
          {error && (
            <div className="feedback error-feedback">
              {typeof error === 'object' ? error.message : error}
              {error?.technical && <span className="block text-xs mt-1">{error.technical}</span>}
            </div>
          )}
          <div className="resume-hero-card">
            <div className="resume-icon-badge">
              <Clock3 size={32} className="text-accent" />
            </div>
            <h2>{expiredAttemptInfo ? 'Previous Attempt Expired' : 'Incomplete Test Attempt Detected'}</h2>
            <p>
              {expiredAttemptInfo ? (
                <>
                  Your previous session for <strong>{test?.title}</strong> had no time remaining and was not auto-submitted. Start a fresh attempt with full time ({expiredAttemptInfo.durationMinutes} mins, {expiredAttemptInfo.questionCount} questions).
                </>
              ) : (
                <>
                  You have a previously paused attempt for <strong>{test?.title}</strong>. Your responses, question progress, and remaining time are preserved.
                </>
              )}
            </p>

            <div className="resume-stats-grid">
              <div className="resume-stat">
                <span className="stat-label">{expiredAttemptInfo ? 'Test Duration' : 'Time Remaining'}</span>
                <strong className="stat-value text-accent">{formatRemainingTime(remaining)}</strong>
              </div>
              <div className="resume-stat">
                <span className="stat-label">{expiredAttemptInfo ? 'Questions' : 'Answered'}</span>
                <strong className="stat-value text-green">
                  {expiredAttemptInfo ? `${questions.length} Questions` : `${attemptedCount} of ${questions.length}`}
                </strong>
              </div>
              <div className="resume-stat">
                <span className="stat-label">Marked for Review</span>
                <strong className="stat-value text-purple">{expiredAttemptInfo ? 0 : markedCount}</strong>
              </div>
              <div className="resume-stat">
                <span className="stat-label">{expiredAttemptInfo ? 'Mode' : 'Resume From'}</span>
                <strong className="stat-value">{expiredAttemptInfo ? 'Fresh Start' : `Question ${currentIndex + 1}`}</strong>
              </div>
            </div>

            <div className="resume-actions">
              <button
                type="button"
                className="button resume-btn-large bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black shadow-xs transition-colors"
                disabled={resumingAttempt}
                onClick={handleResumeTest}
              >
                {resumingAttempt ? <LoaderCircle size={18} className="animate-spin" /> : <Play size={18} />}
                {resumingAttempt ? 'Checking saved timer…' : (expiredAttemptInfo ? 'Restart Fresh' : 'Resume Test Now')}
              </button>

              <div className="resume-secondary-actions">
                <button
                  type="button"
                  className="button button-outline text-xs"
                  onClick={() => setShowInstructionsModal(true)}
                >
                  <Info size={14} /> View Instructions
                </button>
                <button
                  type="button"
                  className="button button-danger text-xs"
                  onClick={() => setConfirmSubmit(true)}
                >
                  Submit Current Attempt
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Modal: Instructions */}
        {showInstructionsModal && (
          <div
            className="modal-backdrop overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="instructions-modal-title"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setShowInstructionsModal(false);
            }}
          >
            <section className="instructions-modal overscroll-contain">
              <div className="instructions-modal-header">
                <div className="flex items-center gap-2">
                  <Info className="text-accent" size={20} />
                  <h2 id="instructions-modal-title" className="text-base font-bold">Exam Instructions</h2>
                </div>
                <button className="modal-close" onClick={() => setShowInstructionsModal(false)} aria-label="Close instructions">
                  <X size={18} />
                </button>
              </div>
              <div className="instructions-modal-body">
                <FormattedInstructions text={test?.instructions} />
                <h3 className="text-sm font-bold mt-4 mb-2 text-text">Question Palette Legend</h3>
                <PaletteLegend compact={false} stats={stats} language={language} />
              </div>
              <div className="instructions-modal-footer">
                <button type="button" className="button button-primary" onClick={() => setShowInstructionsModal(false)}>
                  Close
                </button>
              </div>
            </section>
          </div>
        )}

        {/* Modal: Confirm Submit */}
        <SubmitConfirmationModal
          open={confirmSubmit}
          titleId="submit-confirm-title-resume"
          submitting={submitting}
          onClose={() => setConfirmSubmit(false)}
          onConfirm={() => submit(false)}
          stats={stats}
          remaining={remaining}
          error={error}
          language={language}
        />
      </main>
    );
  }

  // Not ready fallback
  if (test && !questions?.length) {
    return (
      <main className="quiz-error-page">
        <div className="quiz-error-card">
          <div className="locked-icon"><ListChecks size={23} /></div>
          <h1>Test not ready</h1>
          <p>No questions available in this test yet.</p>
          <Link className="button button-outline" to={test.chapter_id ? `/chapter/${test.chapter_id}` : '/tests'} replace>
            <ArrowLeft size={15} /> Back to Chapter
          </Link>
        </div>
      </main>
    );
  }

  if (!test || !question) {
    return (
      <main className="quiz-error-page">
        <div className="quiz-error-card">
          <div className="locked-icon"><LockKeyhole size={23} /></div>
          <h1>Question unavailable</h1>
          <p>We could not load this question. Please return to the test list and try again.</p>
          <Link className="button button-outline" to="/tests" replace>
            <ArrowLeft size={15} /> Back to tests
          </Link>
        </div>
      </main>
    );
  }

  // PHASE 3: ACTIVE CBT RUNNER
  return (
    <main
      className={`live-quiz quiz-theme-${quizTheme} select-none ${
        quizTheme === 'dark' ? 'dark' : ''
      }`}
      onContextMenu={(event) => event.preventDefault()}
      onCopy={(event) => event.preventDefault()}
      onCut={(event) => event.preventDefault()}
      onPaste={(event) => event.preventDefault()}
    >
      {toast && (
        <div className="fixed left-1/2 -translate-x-1/2 top-16 z-[120] max-w-[90vw] rounded-xl border border-indigo-400/30 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 shadow-lg dark:bg-[#1E293B] dark:text-slate-100" role="status" aria-live="polite">
          {toast}
        </div>
      )}
      {antiCheatWarning && !paletteOpen && (
        <div
          className="fixed top-16 sm:top-20 inset-x-3 sm:inset-x-auto sm:right-4 sm:max-w-md z-30 pointer-events-auto rounded-2xl border border-amber-400/50 bg-amber-50/95 dark:bg-amber-950/95 backdrop-blur-md px-4 py-3 pr-12 text-xs sm:text-sm font-semibold text-amber-900 dark:text-amber-100 shadow-lg"
          role="alert"
        >
          <span className={language === 'hi' ? 'leading-[1.75] block' : 'leading-snug block'}>
            {antiCheatWarning}
          </span>
          <button
            type="button"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-lg hover:bg-amber-200/60 dark:hover:bg-amber-900/60 active:scale-[0.98] transition-all"
            onClick={() => setAntiCheatWarning('')}
            aria-label={language === 'hi' ? 'चेतावनी बंद करें' : 'Dismiss focus warning'}
          >
            ×
          </button>
        </div>
      )}
      {paletteOpen && (
        <button
          className="drawer-scrim quiz-scrim"
          aria-label="Close question palette"
          onClick={() => setPaletteOpen(false)}
        />
      )}

      <QuizHeader
        overflowMenuRef={overflowMenuRef}
        challengerInfo={challengerInfo}
        isMistakesMode={isMistakesMode}
        returnTo={returnTo}
        testTitle={test?.title}
        fontSizeLevel={fontSizeLevel}
        setFontSizeLevel={setFontSizeLevel}
        isFullscreen={isFullscreen}
        toggleFullscreen={toggleFullscreen}
        onOpenInstructions={() => setShowInstructionsModal(true)}
        onOpenPause={() => setShowPauseModal(true)}
        language={language}
        changeLanguage={changeLanguage}
        quizTheme={quizTheme}
        cycleQuizTheme={cycleQuizTheme}
        focusWidth={focusWidth}
        setFocusWidth={setFocusWidth}
        paletteTriggerRef={paletteTriggerRef}
        paletteOpenerRef={paletteOpenerRef}
        setPaletteOpen={setPaletteOpen}
        overflowTriggerRef={overflowTriggerRef}
        overflowOpen={overflowOpen}
        setOverflowOpen={setOverflowOpen}
        onConfirmSubmit={confirm}
        currentIndex={currentIndex}
        questionsCount={questions?.length || 0}
        attemptId={attemptId}
        supabase={supabase}
        deadline={deadline}
        remaining={remaining}
        testPhase={testPhase}
        submitting={submitting}
        pausing={pausing}
        timeExpired={timeExpired}
        staleTabLocked={staleTabLocked}
        onSyncDeadline={handleSyncTimerDeadline}
        onTickRemaining={handleTickRemaining}
        onWarning5Min={handleWarning5Min}
        onWarning1Min={handleWarning1Min}
        onTimeExpired={handleTimeExpired}
        questionStripNode={Array.isArray(questions) && questions.length > 0 ? (
          <div className="relative w-full px-2 py-0.5 border-t border-slate-200/70 dark:border-slate-800/80 select-none">
            <div
              ref={questionStripRef}
              className="flex items-center gap-0.5 overflow-x-auto py-0.5 pl-1 pr-7 snap-x snap-proximity no-scrollbar"
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none', scrollPaddingInline: '12px' }}
            >
              {questions.map((item, idx) => {
                const qId = item.id;
                const resp = responses[qId];
                const hasAnswer = Boolean(resp?.selected_option || resp?.selected_option_id);
                const isMarked = Boolean(resp?.marked_for_review);
                const isVisited = visitedQuestions.has(qId) || hasAnswer || isMarked || currentIndex === idx;
                const isCurrent = currentIndex === idx;

                const isImmediate = test?.solution_mode === 'immediate';
                const correctOpt = isImmediate
                  ? normalizeCorrectAnswer(item?.correct_answer ?? item?.correct_option ?? item?.answer, item?.options)
                  : '';
                const chosenOpt = normalizeOptionKey(lockedAnswersRef.current.get(qId) || resp?.selected_option);
                const isWrongImmediate = isImmediate && hasAnswer && Boolean(correctOpt) && Boolean(chosenOpt) && chosenOpt !== correctOpt;

                let stateKey = 'not-visited';
                if (hasAnswer && isMarked) stateKey = 'answered-marked';
                else if (isMarked) stateKey = 'marked';
                else if (isWrongImmediate) stateKey = 'wrong-immediate';
                else if (hasAnswer) stateKey = 'answered';
                else if (isVisited) stateKey = 'not-answered';

                return (
                  <button
                    key={qId || idx}
                    type="button"
                    data-strip-index={idx}
                    onClick={() => animateToQuestion(idx)}
                    className="w-11 h-11 min-w-[44px] min-h-[44px] snap-center flex items-center justify-center shrink-0 active:scale-95"
                    aria-label={`Question ${idx + 1}`}
                  >
                    <span className={`quiz-strip-circle w-8 h-8 rounded-full text-xs flex items-center justify-center relative transition-colors ${stateKey} ${isCurrent ? 'is-current' : ''}`}>
                      {idx + 1}
                      {hasAnswer && isMarked && (
                        <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border border-white" />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
            <div
              className="pointer-events-none absolute inset-y-0 right-0 w-8"
              style={{ background: 'linear-gradient(to left, var(--panel), transparent)' }}
              aria-hidden="true"
            />
          </div>
        ) : null}
      />

      <LiveQuizSyncBanners
        showOnlineToast={showOnlineToast}
        isOnline={isOnline}
        progressSyncBanner={progressSyncBanner}
        language={language}
      />

      {availableSubjects.length > 1 && (
        <div className="w-full border-b border-slate-200/80 dark:border-slate-800/80 bg-white/80 dark:bg-slate-900/70 backdrop-blur-sm px-3 sm:px-5 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mr-1 shrink-0">
            {language === 'hi' ? 'सेक्शन:' : 'Sections:'}
          </span>
          {availableSubjects.map((subj) => {
            const firstIdx = questions.findIndex((q) => String(q.subject || q.section || '').trim() === subj);
            const activeSubj = String(question?.subject || question?.section || '').trim() === subj;
            const secCounts = getQuestionPaletteCounts(questions, responses, subj);
            return (
              <button
                key={subj}
                type="button"
                onClick={() => {
                  if (firstIdx >= 0) animateToQuestion(firstIdx);
                }}
                className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-colors flex items-center gap-1.5 ${
                  activeSubj
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                <span>{subj}</span>
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${activeSubj ? 'bg-white/20 text-white' : 'bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300'}`}>
                  {secCounts.answered}/{secCounts.total}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Note: The inline raw markdown instructions block above Question 1 has been permanently removed */}

      {timeExpired && (
        <div className="feedback error-feedback quiz-feedback">Time is up. Your responses are being submitted.</div>
      )}
      {error && (
        <div className="feedback error-feedback quiz-feedback">
          {typeof error === 'object' ? error.message : error}
        </div>
      )}

      {/* CBT Body */}
      <div className={`quiz-body ${focusWidth ? 'quiz-focus-mode' : ''}`}>
        {/* Active Question Panel (zero-rerender touch swipe) */}
        <section
          className={`quiz-question-panel ${focusWidth ? 'max-w-3xl mx-auto w-full' : ''}`}
          {...questionSwipeHandlers}
        >
          <div
            ref={slideStageRef}
            className="quiz-question-slide-stage"
            style={{ willChange: 'transform, opacity' }}
          >
          <div className="quiz-question-meta flex items-center justify-between gap-2 min-w-0 flex-wrap text-xs font-semibold pb-2 mb-2 border-b border-slate-200/70 dark:border-slate-800/70">
            <div className="flex items-center gap-1.5 min-w-0 flex-nowrap overflow-hidden">
              <span className="quiz-q-number shrink-0 font-black">Q. {currentIndex + 1}</span>
              {question?.subject && (
                <span className="quiz-q-subject truncate">
                  · {question.subject}
                </span>
              )}
              {question?.topic && (
                <span className="quiz-q-topic hidden sm:inline truncate">
                  · {question.topic}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold text-[11px]">
                +{test?.positive_marks ?? 1}
              </span>
              {Number(test?.negative_marks || 0) > 0 && (
                <span className="px-2 py-0.5 rounded-lg bg-rose-500/15 text-rose-700 dark:text-rose-300 font-bold text-[11px]">
                  -{test.negative_marks}
                </span>
              )}
              <span
                className="quiz-q-timer inline-flex items-center gap-1 px-2 py-0.5 rounded-lg font-mono text-[11px] tabular-nums"
                title={language === 'hi' ? 'इस प्रश्न पर समय' : 'Time spent on this question'}
              >
                <Clock3 size={11} />
                {String(Math.floor(activeQuestionSeconds / 60)).padStart(2, '0')}:{String(activeQuestionSeconds % 60).padStart(2, '0')}
              </span>
              <button
                type="button"
                onClick={() => changeLanguage(language === 'hi' ? 'en' : 'hi')}
                className="quiz-q-lang-btn px-2.5 py-1 min-w-[44px] min-h-[38px] sm:min-h-[34px] rounded-xl border text-xs font-bold transition-colors"
                title={language === 'hi' ? 'भाषा बदलें' : 'Switch question language'}
              >
                {language === 'hi' ? 'EN' : 'हिं'}
              </button>
            </div>
          </div>

          <div
            className={`quiz-question-text ${fontSizeLevel === 'sm' ? 'text-base sm:text-lg' : fontSizeLevel === 'lg' ? 'text-xl sm:text-2xl' : 'text-lg sm:text-xl'} font-medium ${language === 'hi' ? 'leading-[1.75]' : 'leading-relaxed'} select-text`}
            lang={language}
            aria-busy={translatingQuestionId === questionId}
          >
            <QuestionFormatter text={displayedQuestionText} language={language} />
            {language === 'hi' && !questionHindi && translatingQuestionId === questionId && (
              <LoaderCircle className="translation-inline-spinner" size={14} aria-label="Translating" />
            )}
          </div>

          {/* Options */}
          <div className="quiz-options">
            {(() => {
              const currentQuestion = question;
              let entries = currentQuestion?.options ? getOptionEntries(currentQuestion.options) : [];

              // Keep old option_a / option_b only as a fallback if question.options is null / empty
              if (!entries || entries.length === 0) {
                entries = ['A', 'B', 'C', 'D', 'E']
                  .filter((key) => {
                    const k = key.toLowerCase();
                    return currentQuestion?.[`option_${k}`] !== undefined ||
                           currentQuestion?.[`option_${k}_en`] !== undefined ||
                           currentQuestion?.[`option_${k}_hi`] !== undefined;
                  })
                  .map((key) => {
                    const k = key.toLowerCase();
                    return [
                      key,
                      {
                        en: currentQuestion?.[`option_${k}_en`] || currentQuestion?.[`option_${k}`] || '',
                        hi: currentQuestion?.[`option_${k}_hi`] || currentQuestion?.[`option_${k}`] || ''
                      }
                    ];
                  });
              }

              const isEn = String(language).toUpperCase() === 'EN';
              const orderedEntries = test?.shuffle_options
                ? shuffleQuestionOptionsDeterministically(entries, `${attemptId || 'preview'}:${currentQuestion?.id || currentIndex}`)
                : entries;

              return orderedEntries.map(([key, opt], displayIdx) => {
                const displayLetter = String.fromCharCode(65 + displayIdx);
                let displayedOption = '';
                if (opt && typeof opt === 'object') {
                  const optEn = String(opt.en || opt.EN || opt.En || opt.text_en || opt.text || opt.label || opt.value || opt.code || opt.title || '').trim();
                  const optHi = String(opt.hi || opt.HI || opt.Hi || opt.text_hi || opt.text || opt.label || opt.value || opt.code || opt.title || '').trim();
                  displayedOption = isEn ? (optEn || optHi) : (optHi || optEn);

                  if (!displayedOption) {
                    const dict = Object.entries(opt).filter(([k]) => !['id', 'key', 'index'].includes(k.toLowerCase()));
                    if (dict.length > 0 && dict.every(([k, v]) => (typeof v === 'string' || typeof v === 'number') && k.length <= 4)) {
                      displayedOption = dict.map(([k, v]) => `${k.toUpperCase()}-${v}`).join(', ');
                    }
                  }
                } else if (typeof opt === 'string') {
                  displayedOption = opt;
                } else {
                  const k = key.toLowerCase();
                  const flatEn = String(currentQuestion?.[`option_${k}_en`] || currentQuestion?.[`option_${k}`] || '').trim();
                  const flatHi = String(currentQuestion?.[`option_${k}_hi`] || '').trim();
                  displayedOption = isEn ? (flatEn || flatHi) : (flatHi || flatEn);
                }

                if (!displayedOption && !isEn && questionTranslations[`option:${key}`]) {
                  displayedOption = questionTranslations[`option:${key}`];
                }

                const optionUuid = isOptionUuid(opt?.id) ? opt.id : null;
                const qCorrectAnswer = normalizeCorrectAnswer(
                  question?.correct_answer ?? question?.correct_option ?? question?.answer,
                  question?.options
                );
                const userSelectedOption = lockedAnswersRef.current.get(question?.id) || responses[question?.id]?.selected_option;
                const selectedOptionId = responses[question?.id]?.selected_option_id || null;
                const isImmediate = test?.solution_mode === 'immediate';
                const isLocked = isImmediate && Boolean(userSelectedOption || selectedOptionId);
                const isEvaluating = evaluatingQuestionIds.has(question?.id);
                const selected = optionUuid && selectedOptionId
                  ? selectedOptionId === optionUuid
                  : normalizeOptionKey(userSelectedOption) === key;
                const hasAuthoritativeKey = Boolean(qCorrectAnswer || question?.correct_option_id);
                const hasAnswered = Boolean(userSelectedOption || selectedOptionId);
                const isCorrectAnswer = isImmediate && hasAnswered && hasAuthoritativeKey && (
                  (optionUuid && question?.correct_option_id)
                    ? optionUuid === question.correct_option_id
                    : (qCorrectAnswer === key)
                );
                const isWrongSelected = isImmediate && hasAnswered && hasAuthoritativeKey && selected && !isCorrectAnswer;

                return (
                  <button
                    key={optionUuid || key}
                    type="button"
                    disabled={isLocked || isEvaluating}
                    className={`quiz-option py-3.5 px-4 min-h-[56px] transition-colors rounded-2xl touch-manipulation select-none ${
                      selected
                        ? 'selected border-2 border-indigo-500 shadow-md'
                        : 'border hover:border-indigo-500/40'
                    } ${key === 'E' ? 'option-e' : ''} ${isCorrectAnswer ? 'correct-answer' : ''} ${isWrongSelected ? 'wrong-answer' : ''} ${isLocked ? 'cursor-default' : ''}`}
                    onClick={() => !isLocked && !isEvaluating && answer(key, optionUuid)}
                    aria-pressed={selected}
                  >
                    <span className={`quiz-option-letter w-8 h-8 min-w-[2rem] text-sm font-black rounded-full flex items-center justify-center shrink-0 ${
                      selected ? 'shadow-sm' : 'border'
                    }`}>
                      {displayLetter}
                    </span>
                    <span className={`quiz-option-text ${fontSizeLevel === 'sm' ? 'text-sm sm:text-base' : fontSizeLevel === 'lg' ? 'text-lg sm:text-xl' : 'text-base sm:text-lg'} ${language === 'hi' ? 'leading-[1.75]' : 'leading-relaxed'} flex-1`}>
                      <span lang={language}>
                        <MathRenderer>{displayedOption}</MathRenderer>
                        {!isEn && !displayedOption && translatingQuestionId === questionId && (
                          <LoaderCircle className="translation-inline-spinner" size={12} aria-label="Translating" />
                        )}
                      </span>
                    </span>
                    <span className="quiz-option-check shrink-0">
                      {isEvaluating && selected ? (
                        <LoaderCircle size={18} className="animate-spin text-emerald-500" />
                      ) : isImmediate ? (
                        isCorrectAnswer ? (
                          <CheckCircle2 size={20} className="text-[#22c55e]" />
                        ) : isWrongSelected ? (
                          <CircleX size={20} className="text-rose-500" />
                        ) : null
                      ) : (
                        selected && <Check size={18} className="text-indigo-600 dark:text-indigo-400 font-bold" />
                      )}
                    </span>
                  </button>
                );
              });
            })()}
          </div>

          {/* Immediate Feedback Card in Practice Mode */}
          {test?.solution_mode === 'immediate' && (lockedAnswersRef.current.get(question.id) || responses[question.id]?.selected_option) && (() => {
            const selectedOpt = String(lockedAnswersRef.current.get(question.id) || responses[question.id]?.selected_option || '').trim().toUpperCase();
            const correctOpt = normalizeCorrectAnswer(
              question?.correct_answer ?? question?.correct_option ?? question?.answer,
              question?.options
            );
            const isEvaluating = evaluatingQuestionIds.has(question.id);
            const evalError = evaluationErrors[question.id];

            // If evaluating or awaiting authoritative answer key, display evaluating card - NEVER flash incorrect!
            if (isEvaluating || (!correctOpt && !evalError)) {
              return (
                <div className="immediate-feedback-card mt-4 p-4 rounded-xl border bg-slate-50/80 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2 font-bold text-sm sm:text-base text-slate-700 dark:text-slate-300">
                    <LoaderCircle size={18} className="animate-spin text-emerald-500" />
                    <span>{language === 'hi' ? 'उत्तर की जाँच हो रही है...' : 'Evaluating answer...'}</span>
                    <span className="ml-auto text-xs px-2 py-0.5 rounded-full bg-neutral-200/70 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                      {language === 'hi' ? 'अभ्यास मोड' : 'Practice Mode'}
                    </span>
                  </div>
                </div>
              );
            }

            if (evalError) {
              return (
                <div className="immediate-feedback-card mt-4 p-4 rounded-xl border bg-amber-50/80 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800">
                  <div className="flex items-center justify-between gap-2 text-sm text-amber-800 dark:text-amber-200">
                    <span className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle size={16} /> {evalError}
                    </span>
                    <button
                      type="button"
                      className="px-3.5 py-2 min-h-[44px] min-w-[44px] text-xs font-bold rounded-lg bg-amber-200 dark:bg-amber-800 text-amber-900 dark:text-white hover:opacity-90 active:scale-[0.98]"
                      onClick={() => retryEvaluation(question.id)}
                    >
                      {language === 'hi' ? 'पुनः प्रयास करें' : 'Retry'}
                    </button>
                  </div>
                </div>
              );
            }

            const isUserCorrect = Boolean(correctOpt && selectedOpt === correctOpt);

            return (
              <div className={`immediate-feedback-card mt-4 p-4 rounded-xl border ${
                isUserCorrect
                  ? 'bg-emerald-50/80 dark:bg-emerald-500/10 border-emerald-300 dark:border-emerald-500/30'
                  : 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800'
              }`}>
                <div className="flex items-center gap-2 mb-2 font-bold text-sm sm:text-base">
                  {isUserCorrect ? (
                    <span className="text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                      <CheckCircle2 size={18} /> {language === 'hi' ? 'सही उत्तर!' : 'Correct Answer!'}
                    </span>
                  ) : (
                    <span className="text-rose-700 dark:text-rose-400 flex items-center gap-1.5">
                      <CircleX size={18} /> {language === 'hi' ? `गलत उत्तर! सही उत्तर है: ${correctOpt || '—'}` : `Incorrect! Correct answer is: ${correctOpt || '—'}`}
                    </span>
                  )}
                  <span className="ml-auto text-xs px-2 py-0.5 rounded-full bg-neutral-200/70 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                    {language === 'hi' ? 'अभ्यास मोड' : 'Practice Mode'}
                  </span>
                </div>

                {/* Localized Explanation */}
                {(() => {
                  const expl = sanitizeQuizExplanationForDisplay(
                    extractLocalizedExplanation(question.explanation, language, question),
                    language
                  );
                  return (
                    <div className="immediate-explanation mt-3 pt-3 border-t border-neutral-200/60 dark:border-neutral-700/60 text-sm leading-relaxed">
                      <strong className="block text-xs font-bold uppercase tracking-wider text-neutral-600 dark:text-neutral-400 mb-1">
                        {language === 'hi' ? 'व्याख्या' : 'Explanation'}
                      </strong>
                      {expl ? (
                        <QuestionFormatter text={expl} language={language} />
                      ) : (
                        <p className="text-neutral-500 dark:text-neutral-400">
                          {language === 'hi' ? 'इस प्रश्न की व्याख्या हिंदी में उपलब्ध नहीं है।' : 'No explanation is available for this question yet.'}
                        </p>
                      )}
                    </div>
                  );
                })()}

                {/* Localized Distractor Notes / Additional Notes */}
                {(() => {
                  const currentQuestion = question;
                  let notes = currentQuestion?.distractor_notes;
                  if (typeof notes === 'string') {
                    try {
                      notes = JSON.parse(notes);
                    } catch {
                      notes = null;
                    }
                  }
                  const hasNotes =
                    notes &&
                    typeof notes === 'object' &&
                    !Array.isArray(notes) &&
                    Object.keys(notes).length > 0 &&
                    Object.values(notes).some((n) => {
                      if (!n) return false;
                      if (typeof n === 'string') return n.trim().length > 0;
                      if (typeof n === 'object') return Boolean(n.en?.trim() || n.hi?.trim() || n.text?.trim());
                      return true;
                    });

                  if (!hasNotes) return null;

                  const validEntries = Object.entries(notes)
                    .map(([optKey, note]) => [
                      optKey,
                      sanitizeQuizExplanationForDisplay(extractLocalizedDistractorNote(note, language), language)
                    ])
                    .filter(([, locNote]) => Boolean(locNote));

                  if (validEntries.length === 0) return null;

                  return (
                    <div className="immediate-distractor-notes mt-2.5 pt-2.5 border-t border-neutral-200/60 dark:border-neutral-700/60 text-xs text-neutral-700 dark:text-neutral-300">
                      <strong className="block font-semibold mb-1 text-neutral-800 dark:text-neutral-200">
                        {language === 'hi' ? 'अतिरिक्त नोट्स' : 'Additional Notes'}:
                      </strong>
                      <div className="space-y-1">
                        {validEntries.map(([optKey, locNote]) => (
                          <div key={optKey} className="flex items-start gap-1">
                            <span className="font-bold">Option {optKey}:</span>
                            <span>{locNote}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          })()}

          </div>

          <CbtBottomBar
            language={language}
            currentIndex={currentIndex}
            questionsCount={questions.length}
            isImmediate={test?.solution_mode === 'immediate'}
            hasAnswer={Boolean(lockedAnswersRef.current.get(question.id) || responses[question.id]?.selected_option)}
            isMarked={Boolean(responses[question.id]?.marked_for_review)}
            focusWidth={focusWidth}
            submitting={submitting}
            pausing={pausing}
            bookmarkSaving={bookmarkSaving}
            onPrev={() => animateToQuestion(Math.max(0, currentIndex - 1), 'right')}
            onNext={() => animateToQuestion(Math.min(questions.length - 1, currentIndex + 1), 'left')}
            onClearResponse={clearResponse}
            onConfirmSubmit={confirm}
            onOpenPalette={() => setPaletteOpen(true)}
            onMarkAndNext={markForReviewAndNext}
            onToggleReview={toggleReview}
          />
        </section>

        <QuestionPalette
          paletteOpen={paletteOpen}
          setPaletteOpen={setPaletteOpen}
          paletteSwipeHandlers={paletteSwipeHandlers}
          paletteCloseRef={paletteCloseRef}
          paletteGridRef={paletteGridRef}
          currentIndex={currentIndex}
          questions={questions}
          responses={responses}
          visitedQuestions={visitedQuestions}
          lockedAnswersMap={lockedAnswersRef.current}
          isImmediate={test?.solution_mode === 'immediate'}
          paletteFilter={paletteFilter}
          setPaletteFilter={setPaletteFilter}
          paletteCounts={paletteCounts}
          availableSubjects={availableSubjects}
          selectedSubjectFilter={selectedSubjectFilter}
          setSelectedSubjectFilter={setSelectedSubjectFilter}
          attemptedCount={attemptedCount}
          markedCount={markedCount}
          language={language}
          goTo={animateToQuestion}
          onConfirmSubmit={confirm}
          onOpenQuestionPaper={() => setShowQuestionPaper(true)}
          legendNode={<PaletteLegend compact={true} stats={stats} language={language} />}
        />
      </div>

      {/* Modal: Pause / Exit Modal */}
      {showPauseModal && (
        <div
          className="modal-backdrop overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pause-modal-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !pausing) setShowPauseModal(false);
          }}
        >
          <section className="pause-modal overscroll-contain">
            <button className="modal-close" onClick={() => setShowPauseModal(false)} aria-label={language === 'hi' ? 'बंद करें' : 'Close pause modal'}>
              <X size={18} />
            </button>
            <div className="pause-icon">
              <Pause size={24} />
            </div>
            <h2 id="pause-modal-title">{language === 'hi' ? 'टेस्ट रोकें या बाहर निकलें?' : 'Pause or Exit Test?'}</h2>
            <p>
              {language === 'hi'
                ? `आपके वर्तमान उत्तर, देखे गए प्रश्न और शेष समय (${formatRemainingTime(testPhase === 'active' && deadline ? getRemainingSeconds(deadline) : remaining)}) सहेजे जा सकते हैं ताकि आप बाद में फिर शुरू कर सकें।`
                : `Your current responses, visited questions, and remaining time (${formatRemainingTime(testPhase === 'active' && deadline ? getRemainingSeconds(deadline) : remaining)}) can be saved so you can resume later.`}
            </p>

            <div className="pause-summary-grid">
              <div className="stat-card">
                <span className="stat-value">{questions.length}</span>
                <span className="stat-label">{language === 'hi' ? 'कुल प्रश्न' : 'Total Questions'}</span>
              </div>
              <div className="stat-card">
                <span className="stat-value text-green">{attemptedCount}</span>
                <span className="stat-label">{language === 'hi' ? 'उत्तर दिए गए' : 'Answered'}</span>
              </div>
              <div className="stat-card">
                <span className="stat-value text-salmon">{questions.length - attemptedCount}</span>
                <span className="stat-label">{language === 'hi' ? 'बिना उत्तर' : 'Unanswered'}</span>
              </div>
              <div className="stat-card">
                <span className="stat-value text-purple">{markedCount}</span>
                <span className="stat-label">{language === 'hi' ? 'समीक्षा चिह्नित' : 'Marked for Review'}</span>
              </div>
            </div>

            {pauseError && <div className="feedback error-feedback">{pauseError}</div>}

            <div className="pause-modal-actions">
              <button
                type="button"
                className="button button-primary"
                disabled={pausing}
                onClick={pauseAndExit}
              >
                {pausing
                  ? (language === 'hi' ? 'प्रगति सहेजी जा रही है…' : 'Saving Progress…')
                  : (language === 'hi' ? 'रोकें और सहेजें (बाद में जारी रखें)' : 'Pause & Save (Resume Later)')}
              </button>
              <button
                type="button"
                className="button button-outline"
                disabled={pausing}
                onClick={() => setShowPauseModal(false)}
              >
                {language === 'hi' ? 'टेस्ट जारी रखें' : 'Continue Test'}
              </button>
              <div className="pause-modal-submit-zone">
                <button
                  type="button"
                  className="button button-danger-outline"
                  disabled={pausing || submitting}
                  onClick={() => {
                    setShowPauseModal(false);
                    setConfirmSubmit(true);
                  }}
                >
                  {language === 'hi' ? 'टेस्ट अभी समाप्त व सबमिट करें' : 'Submit Test Now'}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Modal: In-Test Instructions Modal */}
      {showInstructionsModal && (
        <div
          className="modal-backdrop overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-labelledby="in-test-instructions-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowInstructionsModal(false);
          }}
        >
          <section className="instructions-modal overscroll-contain">
            <div className="instructions-modal-header">
              <div className="flex items-center gap-2">
                <Info className="text-accent" size={20} />
                <h2 id="in-test-instructions-title" className="text-base font-bold">Exam Instructions</h2>
              </div>
              <button className="modal-close" onClick={() => setShowInstructionsModal(false)} aria-label="Close instructions">
                <X size={18} />
              </button>
            </div>
            <div className="instructions-modal-body">
              <FormattedInstructions text={test?.instructions} />
              <h3 className="text-sm font-bold mt-4 mb-2 text-text">Question Palette Legend</h3>
              <PaletteLegend compact={false} stats={stats} language={language} />
            </div>
            <div className="instructions-modal-footer">
              <button type="button" className="button button-primary" onClick={() => setShowInstructionsModal(false)}>
                Back to Test
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Modal: Question Paper View */}
      <QuestionPaperModal
        open={showQuestionPaper}
        onClose={() => setShowQuestionPaper(false)}
        questions={questions}
        responses={responses}
        language={language}
        onJumpToQuestion={(idx) => animateToQuestion(idx)}
      />

      {/* Modal: Final Submit Confirmation */}
      <SubmitConfirmationModal
        open={confirmSubmit}
        titleId="submit-confirm-title"
        submitting={submitting}
        onClose={() => setConfirmSubmit(false)}
        onConfirm={() => submit(false)}
        stats={stats}
        sectionRows={sectionSummaryRows}
        remaining={testPhase === 'active' && deadline ? getRemainingSeconds(deadline) : remaining}
        error={error}
        language={language}
        quizTheme={quizTheme}
      />

      {/* Fullscreen Submitting Overlay & Resilient Retry Modal */}
      {(submitting || submitFailed) && (
        <div className="fixed inset-0 z-[120] bg-slate-950/75 backdrop-blur-md flex flex-col items-center justify-center p-4 animate-in fade-in duration-200">
          {submitting ? (
            <div className={`flex flex-col items-center gap-3 p-6 rounded-3xl border shadow-2xl text-center max-w-xs ${
              quizTheme === 'dark'
                ? 'bg-slate-900 border-indigo-500/30 text-white'
                : quizTheme === 'sepia'
                  ? 'bg-[#FFF9EE] border-[#D2B88D] text-[#2C241B]'
                  : 'bg-white border-indigo-200 text-slate-900'
            }`}>
              <div className="w-12 h-12 rounded-full border-4 border-indigo-500 border-t-transparent animate-spin" />
              <strong className="text-base">{language === 'hi' ? 'उत्तर सबमिट हो रहे हैं…' : 'Submitting Responses…'}</strong>
              <span className="text-xs leading-relaxed opacity-75">
                {language === 'hi'
                  ? 'आपके उत्तर सर्वर पर सुरक्षित सबमिट किए जा रहे हैं...'
                  : 'Securing your answers and evaluating results...'}
              </span>
            </div>
          ) : (
            <div className={`max-w-md w-full rounded-3xl p-6 shadow-2xl text-center space-y-4 border animate-in zoom-in-95 ${
              quizTheme === 'dark'
                ? 'bg-slate-900 border-rose-500/40 text-slate-100'
                : quizTheme === 'sepia'
                  ? 'bg-[#FFF9EE] border-rose-400 text-[#2C241B]'
                  : 'bg-white border-rose-200 text-slate-900'
            }`}>
              <div className="w-12 h-12 rounded-2xl bg-rose-500/15 text-rose-500 flex items-center justify-center mx-auto text-2xl">
                ⚠️
              </div>
              <h3 className="font-bold text-base">
                {language === 'hi' ? 'सबमिशन में रुकावट आई' : 'Submission Interrupted'}
              </h3>
              <p className="text-xs leading-relaxed opacity-80">
                {error?.message || (language === 'hi'
                  ? 'नेटवर्क धीमा होने के कारण सबमिशन पूरा नहीं हो सका। चिंता न करें, आपके सभी उत्तर सुरक्षित हैं।'
                  : 'Network connection dropped while sending your answers. All your answers are safely preserved on this device.')}
              </p>
              <div className="flex flex-col gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => submit(false)}
                  className="w-full min-h-[44px] py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-lg active:scale-95 transition-colors flex items-center justify-center gap-2"
                >
                  <RefreshCw size={15} />
                  <span>{language === 'hi' ? 'पुनः प्रयास करें (Retry Submission)' : 'Retry Submission Now'}</span>
                </button>
                {!timeExpired && (
                  <button
                    type="button"
                    onClick={() => {
                      setSubmitFailed(false);
                      setError(null);
                    }}
                    className={`w-full min-h-[44px] py-2.5 rounded-xl text-xs font-semibold transition-colors ${
                      quizTheme === 'dark'
                        ? 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                    }`}
                  >
                    {language === 'hi' ? 'टेस्ट पर वापस जाएं' : 'Return to Test'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
