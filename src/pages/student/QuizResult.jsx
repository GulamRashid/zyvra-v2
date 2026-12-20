import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, ArrowLeft, ArrowRight, BarChart3, Bookmark, BookOpen,
  Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp,
  CircleX, Clock3, Coins, Filter, Flame, Headphones, Lightbulb, MinusCircle, Pause, Play, Plus, Printer, RefreshCw, RotateCcw, Share2, Sparkles, Swords, Target, Trophy, X, Zap
} from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import QuestionFormatter, { formatQuestionPreview, getLocalizedText } from '../../components/common/QuestionFormatter';
import ThemeToggle from '../../components/common/ThemeToggle';
import useSwipeGesture from '../../hooks/useSwipeGesture';
import useSmoothSwipe from '../../hooks/useSmoothSwipe';
import ZyvraAiGuruModal from '../../components/toolbox/ai/ZyvraAiGuruModal';
import { lazyWithRetry } from '../../lib/lazyWithRetry';
import { celebrationAnimationData } from '../../assets/animations/celebrationData';

const LottiePlayer = lazyWithRetry(() => import('../../components/common/LottiePlayer'));
import { useAuth } from '../../context/AuthContext';
import { useStudentStats } from '../../context/StudentStatsContext';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import { getFriendlyErrorMessage } from '../../lib/errors';
import { formatCount } from '../../lib/formatters';
import { readMistakesLocal, saveMistakeToNotebook } from '../../lib/studentToolbox';
import {
  formatScore,
  getOptionEntries,
  isOptionUuid,
  normalizeCorrectAnswer,
  normalizeRpcObject,
  parseStructuredExplanation,
  resolveSolutionStatus,
  unwrapRpcPayload
} from '../../lib/tests';
import { playRealisticSpeech, preloadAudio, stopSpeech } from '../../lib/hybridVoicePlayer';
import { withTimeout } from '../../lib/examAttempt';
import { getVirtualAttemptById, listVirtualAttemptsForTest, updateVirtualAttempt } from '../../lib/virtualMiniTest';

const RESULT_REQUEST_TIMEOUT_MS = 12000;

const TOPIC_LABEL_MAP = {
  statement: 'Statement-Based Analysis',
  match: 'Match the Following',
  assertion_reason: 'Assertion & Reasoning',
  science: 'Science',
  social_science: 'Social Science',
  polity: 'Indian Polity',
  history: 'History',
  geography: 'Geography',
  economics: 'Economics',
  economy: 'Economy',
  biology: 'Biology',
  physics: 'Physics',
  chemistry: 'Chemistry',
  math: 'Mathematics',
  mathematics: 'Mathematics',
  reasoning: 'Reasoning',
  current_affairs: 'Current Affairs',
  bihar_special: 'Bihar Special',
  general_studies: 'General Studies',
  general_concepts: 'General Concepts'
};

function humanizeTopicName(raw) {
  const str = String(raw || '').trim();
  if (!str) return 'General Concepts';
  const key = str.toLowerCase().replace(/[\s-]+/g, '_');
  if (TOPIC_LABEL_MAP[key]) return TOPIC_LABEL_MAP[key];
  if (str.includes('_') || str.includes('-') || str === str.toLowerCase()) {
    return str
      .replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return str;
}

const valueOf = (result, ...keys) => {
  for (const key of keys) {
    if (result && result[key] !== undefined && result[key] !== null) return result[key];
  }
  return 0;
};

function getStoredHindi(value) {
  return value && typeof value === 'object' ? value.hi || value.text_hi || '' : '';
}

function getLocalizedEnglish(value) {
  if (typeof value === 'string') return value;
  return value?.en || value?.text || '';
}

export default function QuizResult() {
  const { attemptId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, supabase, refreshAccount } = useAuth();
  const { currentStreak } = useStudentStats();
  const { language: appLanguage } = useThemeLanguage();
  const [language, setLanguage] = useState(() => {
    const fromState = location.state?.quizLanguage;
    if (fromState === 'en' || fromState === 'hi') return fromState;
    try {
      const stored = localStorage.getItem(`zyvra_attempt_lang_${attemptId}`) || sessionStorage.getItem(`zyvra_attempt_lang_${attemptId}`);
      if (stored === 'en' || stored === 'hi') return stored;
    } catch { /* storage unavailable */ }
    return appLanguage || 'en';
  });

  const rawReturn = location.state?.returnTo || sessionStorage.getItem('last_quiz_return_url');
  const returnTo = (rawReturn && !rawReturn.startsWith('/quiz/')) ? rawReturn : '/tests';

  const [result, setResult] = useState(null);
  const [solutions, setSolutions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Active Tab: 'review' (Question Review) | 'solutions' (Detailed Solutions) | 'analysis' (Topic Analysis) | 'compare' (Compare)
  const [activeTab, setActiveTab] = useState(() => {
    const requestedTab = new URLSearchParams(location.search).get('tab');
    return ['review', 'solutions', 'analysis', 'compare'].includes(requestedTab) ? requestedTab : 'review';
  });
  const [siblingAttempts, setSiblingAttempts] = useState([]);
  const [reattemptMode, setReattemptMode] = useState(true);
  const [revealedSolutions, setRevealedSolutions] = useState(() => new Set());
  const [reattemptSelections, setReattemptSelections] = useState({});
  const [currentSolutionIndex, setCurrentSolutionIndex] = useState(0);
  const solutionCardRef = useRef(null);
  const { swipeHandlers: solutionSwipeHandlers } = useSwipeGesture({
    targetRef: solutionCardRef,
    enablePointer: false,
    ignoreButtons: true,
    canSwipeLeft: currentSolutionIndex < solutions.length - 1,
    canSwipeRight: currentSolutionIndex > 0,
    onSwipeLeft: () => setCurrentSolutionIndex((prev) => Math.min(solutions.length - 1, prev + 1)),
    onSwipeRight: () => setCurrentSolutionIndex((prev) => Math.max(0, prev - 1))
  });
  const resultTabs = ['review', 'solutions', 'analysis'];
  const { containerRef: resultTabSwipeRef, swipeHandlers: resultTabSwipeHandlers } = useSmoothSwipe({
    tabs: resultTabs,
    activeTab,
    onTabChange: setActiveTab,
    disabled: activeTab === 'solutions',
  });

  // Review List Filter: 'all' | 'correct' | 'incorrect' | 'unattempted'
  const [reviewFilter, setReviewFilter] = useState('all');

  // Solution Explanation Collapsible
  const [explanationExpanded, setExplanationExpanded] = useState(true);
  const [linkCopied, setLinkCopied] = useState(false);

  // Zyvra AI Guru Modal State
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiContext, setAiContext] = useState('');
  const [aiRequestKey, setAiRequestKey] = useState('');
  const [aiQuestionPreview, setAiQuestionPreview] = useState('');
  const aiModalOpenRef = useRef(false);
  aiModalOpenRef.current = aiModalOpen;

  // Intercept Browser & Hardware Back button on Quiz Result page
  useEffect(() => {
    // Push sentinel state so hardware back triggers popstate instead of popping into the completed quiz route
    window.history.pushState({ zyvraPage: 'quiz_result' }, '', window.location.href);

    const handlePopState = () => {
      if (window.__zyvra_suppress_modal_pop) {
        window.__zyvra_suppress_modal_pop = false;
        return;
      }
      // 1. If AI Guru modal is open, dismiss it first without leaving the result page
      if (aiModalOpenRef.current) {
        setAiModalOpen(false);
        window.history.pushState({ zyvraPage: 'quiz_result' }, '', window.location.href);
        return;
      }

      // 2. Otherwise, navigate cleanly to returnTo with replace: true
      // This guarantees the student never sees the quiz submit page again
      navigate(returnTo, { replace: true });
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [navigate, returnTo]);

  // Challenger 1v1 Match State
  const challenger = useMemo(() => {
    if (location.state?.challenger) return location.state.challenger;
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
    try {
      const stored = sessionStorage.getItem(`zyvra_challenge_${attemptId}`);
      if (stored) return JSON.parse(stored);
    } catch { /* ignore invalid challenge cache */ }
    return null;
  }, [location.state, location.search, attemptId]);

  const handleReattemptMistakes = () => {
    const mistakeQuestionIds = solutions
      .filter((item) => resolveSolutionStatus(item).isIncorrect)
      .map((item) => String(item.question?.id || item.id || item.question_id))
      .filter(Boolean);

    if (mistakeQuestionIds.length === 0) return;

    try {
      sessionStorage.setItem('zyvra_mistake_quiz_ids', JSON.stringify(mistakeQuestionIds));
    } catch (e) {
      console.warn('Unable to store mistake question ids:', e);
    }

    navigate(`/quiz/${result?.test_id || ''}?mode=mistakes_only&sourceAttempt=${attemptId}`, {
      state: { reattempt: true, returnTo, mode: 'mistakes_only', mistakeIds: mistakeQuestionIds }
    });
  };

  // Guesswork Risk Analyzer (Tukke ka Sach)
  const guesses = useMemo(() => {
    if (Array.isArray(location.state?.guesses)) return new Set(location.state.guesses.map(String));
    try {
      const stored = sessionStorage.getItem(`zyvra_guesses_${attemptId}`);
      if (stored) return new Set(JSON.parse(stored).map(String));
    } catch { /* ignore invalid guesses cache */ }
    return new Set();
  }, [location.state, attemptId]);

  // Silly Mistake Tags: Map of origIndex -> 'concept' | 'not_missed' | 'hurry'
  const [mistakeTags, setMistakeTags] = useState(() => {
    try {
      const stored = localStorage.getItem(`zyvra_mistake_tags_${attemptId}`);
      return stored ? JSON.parse(stored) : {};
    } catch {
      return {};
    }
  });

  const setQuestionMistakeTag = (idx, tag) => {
    setMistakeTags((prev) => {
      const next = { ...prev, [idx]: prev[idx] === tag ? null : tag };
      try {
        localStorage.setItem(`zyvra_mistake_tags_${attemptId}`, JSON.stringify(next));
      } catch { /* storage quota unavailable */ }
      return next;
    });
  };

  const sillyMistakeSummary = useMemo(() => {
    const entries = Object.entries(mistakeTags).filter(([, v]) => Boolean(v));
    if (!entries.length) return null;
    const totalTagged = entries.length;
    let notMissed = 0;
    let hurry = 0;
    entries.forEach(([, tag]) => {
      if (tag === 'not_missed') notMissed += 1;
      if (tag === 'hurry') hurry += 1;
    });
    const sillyCount = notMissed + hurry;
    const sillyPercent = Math.round((sillyCount / totalTagged) * 100);
    return { totalTagged, sillyCount, sillyPercent };
  }, [mistakeTags]);

  // Audio Walkman State & Speech Synthesis
  const [walkmanOpen, setWalkmanOpen] = useState(false);
  const [walkmanPlaying, setWalkmanPlaying] = useState(false);
  const [walkmanIndex, setWalkmanIndex] = useState(0);

  const mistakeSolutions = useMemo(() => {
    return solutions.filter((item) => !resolveSolutionStatus(item).isCorrect);
  }, [solutions]);

  const speakCurrentMistake = useCallback((idx) => {
    stopSpeech();

    const item = mistakeSolutions[idx];
    if (!item) {
      setWalkmanPlaying(false);
      return;
    }

    const question = item.question || item;
    const qText = language === 'hi'
      ? (question.question_text_hi || getStoredHindi(question.question_text) || question.question_text_en || '')
      : (question.question_text_en || getLocalizedEnglish(question.question_text) || '');
    const correctKey = normalizeCorrectAnswer(item.correct_answer || question.correct_answer, question.options);
    const selected = item.student_selected ?? item.selected_option ?? null;
    const chosenKey = Array.isArray(selected) ? selected[0] : selected;
    const rawExplanation = item.explanation || question.explanation || '';
    const cleanExpl = String(rawExplanation).replace(/[*#_`]/g, '').slice(0, 250);

    const textToSpeak = language === 'hi'
      ? `सवाल नंबर ${idx + 1}. ${qText}. आपका उत्तर था ${chosenKey ? `विकल्प ${chosenKey}` : 'छोड़ा गया'}. सही उत्तर है विकल्प ${correctKey}. मुख्य बिंदु: ${cleanExpl}`
      : `Question ${idx + 1}. ${qText}. Your selection was ${chosenKey ? `Option ${chosenKey}` : 'Skipped'}. The correct answer is Option ${correctKey}. Explanation: ${cleanExpl}`;

    // Background pre-fetch next question's audio so playback transitions with 0ms delay!
    if (idx + 1 < mistakeSolutions.length) {
      const nextItem = mistakeSolutions[idx + 1];
      const nextQ = nextItem.question || nextItem;
      const nextQText = language === 'hi'
        ? (nextQ.question_text_hi || getStoredHindi(nextQ.question_text) || nextQ.question_text_en || '')
        : (nextQ.question_text_en || getLocalizedEnglish(nextQ.question_text) || '');
      const nextCorrectKey = normalizeCorrectAnswer(nextItem.correct_answer || nextQ.correct_answer, nextQ.options);
      const nextSelected = nextItem.student_selected ?? nextItem.selected_option ?? null;
      const nextChosenKey = Array.isArray(nextSelected) ? nextSelected[0] : nextSelected;
      const nextExpl = String(nextItem.explanation || nextQ.explanation || '').replace(/[*#_`]/g, '').slice(0, 250);
      const nextText = language === 'hi'
        ? `सवाल नंबर ${idx + 2}. ${nextQText}. आपका उत्तर था ${nextChosenKey ? `विकल्प ${nextChosenKey}` : 'छोड़ा गया'}. सही उत्तर है विकल्प ${nextCorrectKey}. मुख्य बिंदु: ${nextExpl}`
        : `Question ${idx + 2}. ${nextQText}. Your selection was ${nextChosenKey ? `Option ${nextChosenKey}` : 'Skipped'}. The correct answer is Option ${nextCorrectKey}. Explanation: ${nextExpl}`;
      void preloadAudio(nextText, language === 'hi' ? 'hi' : 'en');
    }

    void playRealisticSpeech(textToSpeak, {
      lang: language === 'hi' ? 'hi' : 'en',
      onStart: () => setWalkmanPlaying(true),
      onEnd: () => {
        if (idx + 1 < mistakeSolutions.length) {
          setWalkmanIndex(idx + 1);
          speakCurrentMistake(idx + 1);
        } else {
          setWalkmanPlaying(false);
        }
      },
      onError: () => setWalkmanPlaying(false)
    });
  }, [mistakeSolutions, language]);

  const toggleWalkmanPlay = () => {
    if (walkmanPlaying) {
      stopSpeech();
      setWalkmanPlaying(false);
    } else {
      speakCurrentMistake(walkmanIndex);
    }
  };

  const closeWalkman = () => {
    stopSpeech();
    setWalkmanPlaying(false);
    setWalkmanOpen(false);
  };

  // Clean up any ongoing speech on component unmount
  useEffect(() => {
    return () => {
      stopSpeech();
    };
  }, []);

  const openAiForQuestion = (solItem) => {
    if (!solItem) return;
    const q = solItem.question || solItem;
    const qText = language === 'hi' ? (q.question_text_hi || q.question_text) : (q.question_text || q.question_text_hi);
    const optionsList = getOptionEntries(q.options || solItem.options);
    const optionsStr = optionsList.map(([k, v]) => {
      const val = typeof v === 'object' ? (language === 'hi' ? v.hi || v.text_hi || v.en || v.text : v.en || v.text) : v;
      return `${k}. ${val}`;
    }).join('\n');
    const solStatus = resolveSolutionStatus(solItem);
    const correctKey = solStatus.correctKey || normalizeCorrectAnswer(solItem.correct_answer || q.correct_answer, q.options || solItem.options);
    const studentSel = solStatus.chosenKey || null;
    const hasSelection = solStatus.hasSelection;
    const isRightAnswer = Boolean(solStatus.isCorrect || (hasSelection && correctKey && studentSel === correctKey));
    const qId = q.id || solItem.question_id || solItem.id || (qText || '').slice(0, 48);

    const contextStr = `Exam: ${result?.test_title || 'Mock Test'}\nQuestion:\n${qText}\n\nOptions:\n${optionsStr}\n\nCorrect Answer: Option ${correctKey}\nStudent Answer: ${hasSelection ? `Option ${studentSel}` : 'Skipped / Unanswered'}`;

    const promptStr = isRightAnswer
      ? (language === 'hi'
          ? `मैंने इस प्रश्न का सही उत्तर (विकल्प ${correctKey}) चुना था। कृपया इसके पीछे का मूल कॉन्सेप्ट, 10-सेकंड की परीक्षा ट्रिक और इससे जुड़े संभावित नए प्रश्न संक्षेप में समझाएं।`
          : `I answered this correctly (Option ${correctKey}). Please explain the core concept concisely, a fast exam trick, and any related exam trap to watch out for.`)
      : !hasSelection
        ? (language === 'hi'
            ? `मैंने यह प्रश्न छोड़ दिया था क्योंकि मुझे इसमें संदेह था। कृपया इसका मूल कॉन्सेप्ट, सही उत्तर (विकल्प ${correctKey}) और इसे परीक्षा में तुरंत हल करने का आसान तरीका समझाएं।`
            : `I skipped this question due to doubt. Please explain the core concept, why Option ${correctKey} is correct, and an easy method to solve it.`)
        : (language === 'hi'
            ? `मैंने इस प्रश्न में विकल्प ${studentSel} चुना जो गलत था, जबकि सही उत्तर विकल्प ${correctKey} है। कृपया मुझे बताएं कि मेरी सोच में क्या चूक हुई, सही उत्तर के पीछे का कॉन्सेप्ट क्या है, और इसे याद रखने की ट्रिक क्या है।`
            : `I selected Option ${studentSel} which was incorrect; the correct answer is Option ${correctKey}. Please explain where my reasoning went wrong, the core concept, and a memory tip to never miss this.`);

    setAiContext(contextStr);
    setAiPrompt(promptStr);
    setAiQuestionPreview(qText || '');
    setAiRequestKey(`${attemptId || 'result'}:${qId}`);
    setAiModalOpen(true);
  };

  // Bookmark state
  const [bookmarked, setBookmarked] = useState(() => {
    try {
      const bm = JSON.parse(localStorage.getItem('zyvra_bookmarks') || '[]');
      return Array.isArray(bm) && bm.some((b) => b.attemptId === attemptId || b.id === attemptId);
    } catch {
      return false;
    }
  });

  const toggleBookmark = () => {
    try {
      const bm = JSON.parse(localStorage.getItem('zyvra_bookmarks') || '[]');
      const list = Array.isArray(bm) ? bm : [];
      let next;
      if (bookmarked) {
        next = list.filter((b) => b.attemptId !== attemptId && b.id !== attemptId);
        setBookmarked(false);
      } else {
        next = [...list, { id: attemptId, attemptId, user_id: user?.id || null, title: result?.title || result?.test_title || 'Quiz Result', type: 'test_result', savedAt: new Date().toISOString() }];
        setBookmarked(true);
      }
      localStorage.setItem('zyvra_bookmarks', JSON.stringify(next));
    } catch (e) {
      console.warn('Unable to toggle bookmark:', e);
    }
  };

  // Peer Benchmarking Stats
  const [peerStats, setPeerStats] = useState(null);
  const [loadingPeerStats, setLoadingPeerStats] = useState(false);

  // Mistake Notebook Sync State
  const [mistakeSavedIds, setMistakeSavedIds] = useState(() => {
    try {
      const list = readMistakesLocal(user?.id);
      return new Set(list.map((item) => String(item.questionId || item.id)));
    } catch {
      return new Set();
    }
  });
  const [toastMessage, setToastMessage] = useState(null);

  useEffect(() => {
    if (!toastMessage) return undefined;
    const timer = setTimeout(() => setToastMessage(null), 3500);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const handleSaveToMistakeNotebook = async (question, currentParsed, chosenKey, correctKey, isCorrect) => {
    const qId = String(question.id || currentSolution?.question_id || `q-${currentSolutionIndex}`);
    const options = getOptionEntries(question.options);
    const correctOptObj = options.find(([k]) => k === correctKey);
    const chosenOptObj = options.find(([k]) => k === chosenKey);
    const correctText = correctOptObj
      ? (language === 'hi' ? getStoredHindi(correctOptObj[1]) || getLocalizedEnglish(correctOptObj[1]) : getLocalizedEnglish(correctOptObj[1]))
      : '';
    const chosenText = chosenOptObj
      ? (language === 'hi' ? getStoredHindi(chosenOptObj[1]) || getLocalizedEnglish(chosenOptObj[1]) : getLocalizedEnglish(chosenOptObj[1]))
      : '';

    const qText = language === 'hi'
      ? (question.question_text_hi || getStoredHindi(question.question_text) || question.text_hi || question.text || '')
      : (question.question_text_en || getLocalizedEnglish(question.question_text) || question.text || '');

    const mistakeDesc = isCorrect
      ? `Q: ${String(qText).slice(0, 220)}`
      : chosenKey
      ? `Selected: Option ${chosenKey} ("${String(chosenText).slice(0, 80)}")\nQ: ${String(qText).slice(0, 200)}`
      : `Question Skipped / Not Attempted\nQ: ${String(qText).slice(0, 200)}`;

    const correctDesc = `Correct: Option ${correctKey} ("${String(correctText).slice(0, 80)}")\n${(currentParsed?.mainExplanation || '').slice(0, 250)}`;

    const res = await saveMistakeToNotebook({
      userId: user?.id,
      topic: question.subject || result?.title || 'Exam Revision',
      mistake: mistakeDesc,
      correctAnswer: correctDesc,
      questionId: qId,
      testTitle: result?.title || result?.test_title || 'Mock Test',
      entryType: isCorrect ? 'review' : 'mistake',
      isCorrect: Boolean(isCorrect)
    });

    if (res.limitReached) {
      setToastMessage({
        type: 'warning',
        text: language === 'hi'
          ? 'मुफ्त सीमा समाप्त (5/5)। असीमित टेस्ट गलतियां सहेजने के लिए Toolbox में Pro अनलॉक करें!'
          : 'Free Limit Reached (5/5). Unlock Pro in Toolbox for unlimited mistake saves!'
      });
    } else if (!res.success) {
      setToastMessage({
        type: 'warning',
        text: language === 'hi'
          ? 'नोटबुक में सेव नहीं हो सका। कृपया फिर प्रयास करें।'
          : 'Could not save this item to the notebook. Please retry.'
      });
    } else {
      setMistakeSavedIds((prev) => new Set([...prev, qId]));
      setToastMessage({
        type: res.cloudSynced ? 'success' : 'warning',
        text: res.cloudSynced
          ? (language === 'hi'
              ? '✓ गलती नोटबुक में जोड़ा गया! अंतराल पर दोहराने के लिए तैयार।'
              : '✓ Saved to Mistake Notebook for Spaced Repetition!')
          : (language === 'hi'
              ? 'डिवाइस पर सेव हुआ; क्लाउड सिंक लंबित है।'
              : 'Saved on this device; cloud sync is pending.')
      });
    }
  };

  // Load Attempt Result from Supabase RPC or Virtual Mini-Test
  useEffect(() => {
    let active = true;
    const loadResult = async () => {
      setRevealedSolutions(new Set());
      setReattemptSelections({});

      if (String(attemptId || '').startsWith('virtual-') || location.state?.virtualAttempt) {
        let vAttempt = location.state?.virtualAttempt || getVirtualAttemptById(user?.id || 'guest', attemptId);
        if (!vAttempt) {
          throw new Error('This mini-test result could not be found on this device.');
        }
        let vTest = vAttempt.test || {};
        let vQuestions = Array.isArray(vAttempt.questions) ? vAttempt.questions : [];
        let builtSolutions = Array.isArray(vAttempt.solutions) && vAttempt.solutions.length > 0
          ? vAttempt.solutions
          : [];

        const hasAuthoritativeKeys = builtSolutions.length > 0 && builtSolutions.some((sol) =>
          Boolean(sol?.correct_answer) || (Array.isArray(sol?.correct_option_ids) && sol.correct_option_ids.length > 0)
        );

        // Hydrate older or offline-saved virtual attempts from authoritative server RPC
        if (!hasAuthoritativeKeys && supabase && vTest?.chapter_id && vQuestions.length > 0) {
          const validIds = vQuestions.map((q) => q?.id || q?.question_id).filter((id) => isOptionUuid(id));
          if (validIds.length > 0) {
            try {
              const { data: gradeData, error: gradeErr } = await withTimeout(
                supabase.rpc('grade_virtual_mini_test', {
                  p_chapter_id: vTest.chapter_id,
                  p_question_ids: validIds,
                  p_responses: vAttempt.responses || [],
                  p_positive_marks: Number(vTest.positive_marks || 1),
                  p_negative_marks: Number(vTest.negative_marks ?? 0.25)
                }),
                RESULT_REQUEST_TIMEOUT_MS,
                'Fetching mini-test solutions timed out.'
              );
              const normalizedGrade = normalizeRpcObject(gradeData) || gradeData;
              if (!gradeErr && normalizedGrade && Array.isArray(normalizedGrade.solutions) && normalizedGrade.solutions.length > 0) {
                builtSolutions = normalizedGrade.solutions;
                const patched = updateVirtualAttempt(user?.id || 'guest', vAttempt.id, {
                  score: Number(normalizedGrade.score ?? vAttempt.score ?? 0),
                  max_score: Number(normalizedGrade.max_score ?? normalizedGrade.total_marks ?? vAttempt.max_score ?? 0),
                  correct_count: Number(normalizedGrade.correct_count ?? vAttempt.correct_count ?? 0),
                  incorrect_count: Number(normalizedGrade.incorrect_count ?? vAttempt.incorrect_count ?? 0),
                  unanswered_count: Number(normalizedGrade.unattempted_count ?? vAttempt.unanswered_count ?? 0),
                  solutions: normalizedGrade.solutions
                });
                if (patched) vAttempt = patched;
              }
            } catch (hydrateErr) {
              console.warn('Unable to hydrate virtual mini-test solutions:', hydrateErr);
            }
          }
        }

        if (builtSolutions.length === 0) {
          const vRespMap = new Map((vAttempt.responses || []).map((r) => [String(r.question_id), r]));
          builtSolutions = vQuestions.map((q) => {
            const resp = vRespMap.get(String(q.id));
            return {
              question_id: q.id,
              question: q,
              selected_option: resp?.selected_option || null,
              student_selected_ids: resp?.selected_option_id ? [resp.selected_option_id] : [],
              correct_answer: q.correct_answer ?? q.correct_option ?? q.answer ?? null,
              time_spent_seconds: resp?.time_spent_seconds || 0
            };
          });
        }

        const totalQ = Math.max(vQuestions.length, builtSolutions.length);
        const maxM = Number(vAttempt.max_score || totalQ * Number(vTest.positive_marks || 1));
        const pct = maxM > 0 ? Math.round((Number(vAttempt.score || 0) / maxM) * 100) : 0;
        if (active) {
          setResult({
            attempt_id: vAttempt.id,
            test_id: vAttempt.test_id,
            test_title: vTest.title || 'Chapter Mini-Test',
            chapter_id: vTest.chapter_id,
            cutoff_marks: vTest.cutoff_marks,
            score: vAttempt.score || 0,
            total_marks: maxM,
            percentage: pct,
            total_questions: totalQ,
            attempted_count: (vAttempt.correct_count || 0) + (vAttempt.incorrect_count || 0),
            correct_count: vAttempt.correct_count || 0,
            incorrect_count: vAttempt.incorrect_count || 0,
            time_spent_seconds: vAttempt.time_taken_seconds || 0,
            submitted_at: vAttempt.submitted_at,
            solutions: builtSolutions
          });
          setSolutions(builtSolutions);
          setSiblingAttempts(listVirtualAttemptsForTest(user?.id || 'guest', vAttempt.test_id));
          setLoading(false);
        }
        return;
      }

      if (!supabase) throw new Error('Supabase is not configured.');
      let resultData = null;
      let answerRows = [];

      try {
        const { data, error: rpcError } = await withTimeout(
          supabase.rpc('get_test_attempt_result', {
            p_attempt_id: attemptId
          }),
          RESULT_REQUEST_TIMEOUT_MS,
          'Loading the test result timed out. Check your connection and retry.'
        );
        if (rpcError) throw rpcError;

        const payload = unwrapRpcPayload(data);
        const root = normalizeRpcObject(data);
        resultData = Array.isArray(payload) ? root : { ...root, ...payload };
      } catch (rpcErr) {
        console.warn('get_test_attempt_result RPC error, attempting direct attempt fallback:', rpcErr);
        // Direct attempt query fallback for student accounts
        const { data: directAttempt, error: attemptErr } = await withTimeout(
          supabase
            .from('test_attempts')
            .select('*, tests(*)')
            .eq('id', attemptId)
            .maybeSingle(),
          RESULT_REQUEST_TIMEOUT_MS,
          'Loading the saved attempt timed out. Check your connection and retry.'
        );

        if (attemptErr || !directAttempt) {
          throw rpcErr || attemptErr || new Error('No result returned for this test attempt.');
        }

        resultData = {
          attempt_id: directAttempt.id,
          test_id: directAttempt.test_id,
          test_title: directAttempt.tests?.title || 'Test Result',
          score: directAttempt.score || 0,
          total_marks: directAttempt.max_score || directAttempt.total_marks || 0,
          percentage: directAttempt.percentage || 0,
          total_questions: directAttempt.total_questions || 0,
          attempted_count: directAttempt.attempted_count || 0,
          correct_count: directAttempt.correct_count || 0,
          incorrect_count: directAttempt.incorrect_count || 0,
          skipped_with_e_count: directAttempt.skipped_with_e_count || 0,
          time_spent_seconds: directAttempt.time_spent_seconds || 0,
          solutions: [],
          details_unavailable: true
        };
      }

      if (!resultData || !Object.keys(resultData).length) {
        throw new Error('No result returned for this test attempt.');
      }

      if (resultData.test_id && !resultData.chapter_id) {
        try {
          const { data: testMeta, error: testMetaError } = await withTimeout(
            supabase.from('tests').select('chapter_id').eq('id', resultData.test_id).maybeSingle(),
            RESULT_REQUEST_TIMEOUT_MS,
            'Loading chapter details timed out.'
          );
          if (testMetaError) throw testMetaError;
          resultData.chapter_id = testMeta?.chapter_id || null;
        } catch (testMetaError) {
          console.warn('Unable to load result chapter details:', testMetaError);
        }
      }

      answerRows =
        resultData.solutions ||
        resultData.questions ||
        resultData.answers ||
        [];

      if (!active) return;
      setResult(resultData);
      if (resultData.peer_stats) {
        setPeerStats(resultData.peer_stats);
      }
      setSolutions(Array.isArray(answerRows) ? answerRows : []);
      if (user?.id && resultData?.test_id) {
        supabase
          .from('test_attempts')
          .select('id, score, max_score, submitted_at, completed_at, created_at, status')
          .eq('user_id', user.id)
          .eq('test_id', resultData.test_id)
          .in('status', ['completed', 'submitted', 'graded', 'finished'])
          .order('created_at', { ascending: true })
          .then(({ data: attRows }) => {
            if (active && Array.isArray(attRows) && attRows.length > 0) {
              setSiblingAttempts(attRows);
            }
          })
          .catch(() => {});
      }
      refreshAccount().catch((err) => console.error('Account refresh error:', err));
      setLoading(false);
    };

    loadResult().catch((err) => {
      if (active) {
        setError(getFriendlyErrorMessage(err, 'Unable to load test result.'));
        setLoading(false);
      }
    });

    return () => { active = false; };
  }, [supabase, attemptId, refreshAccount, user?.id, location.state?.virtualAttempt]);

  // Processed scorecard numbers
  const scorecard = useMemo(() => {
    return result ? (result.scorecard || result.summary || result) : {};
  }, [result]);
  const score = Number(valueOf(scorecard, 'score', 'total_score', 'final_score')) || 0;
  const totalMarks = Number(valueOf(scorecard, 'total_marks', 'max_score', 'max_marks')) || 0;
  const rawPercentage = Number(valueOf(scorecard, 'percentage', 'score_percentage'));
  const percentage = rawPercentage > 0 && rawPercentage <= 1
    ? Math.round(rawPercentage * 100)
    : (rawPercentage || (totalMarks > 0 ? Math.round((score / totalMarks) * 100) : 0));

  // Load Peer Benchmark Data if not provided by result
  useEffect(() => {
    let active = true;
    if (result?.peer_stats) {
      setPeerStats(result.peer_stats);
      return;
    }

    const testId = result?.test_id;
    if (!testId || !supabase) return;
    if (String(attemptId || '').startsWith('virtual-') || !isOptionUuid(attemptId) || !isOptionUuid(testId)) {
      return;
    }

    setLoadingPeerStats(true);
    const fetchPeerStats = async () => {
      try {
        const { data: rpcStats, error: rpcErr } = await withTimeout(
          supabase.rpc('get_test_peer_benchmarks', {
            p_attempt_id: attemptId
          }),
          RESULT_REQUEST_TIMEOUT_MS,
          'Loading comparison data timed out.'
        );
        if (!rpcErr && rpcStats) {
          if (active) setPeerStats(rpcStats);
          return;
        }

        // Direct table query fallback
        const { data: attempts, error: fetchErr } = await withTimeout(
          supabase
            .from('test_attempts')
            .select('id, user_id, score, status, submitted_at, completed_at, created_at')
            .eq('test_id', testId)
            .in('status', ['submitted', 'completed', 'graded', 'finished']),
          RESULT_REQUEST_TIMEOUT_MS,
          'Loading comparison data timed out.'
        );
        if (fetchErr) throw fetchErr;

        if (!fetchErr && Array.isArray(attempts) && attempts.length > 0) {
          const userScore = Number(valueOf(scorecard, 'score', 'total_score', 'final_score')) || 0;
          const latestByStudent = new Map();
          attempts.forEach((attempt) => {
            if (!attempt.user_id || attempt.user_id === user?.id) return;
            const timestamp = Date.parse(attempt.submitted_at || attempt.completed_at || attempt.created_at || '') || 0;
            const previous = latestByStudent.get(attempt.user_id);
            if (!previous || timestamp > previous.timestamp) {
              latestByStudent.set(attempt.user_id, { score: Number(attempt.score) || 0, timestamp });
            }
          });
          const peers = Array.from(latestByStudent.values());
          const peerCount = peers.length;
          const avgScore = peerCount
            ? Math.round((peers.reduce((sum, peer) => sum + peer.score, 0) / peerCount) * 10) / 10
            : userScore;
          const percentile = peerCount
            ? Math.round((peers.filter((peer) => peer.score <= userScore).length / peerCount) * 100)
            : 100;

          if (active) {
            setPeerStats({
              total_attempts: peerCount + 1,
              average_score: avgScore,
              percentile,
              score_diff: Math.round((userScore - avgScore) * 10) / 10
            });
          }
        }
      } catch (e) {
        console.warn('Unable to load peer stats:', e);
      } finally {
        if (active) setLoadingPeerStats(false);
      }
    };

    void fetchPeerStats();
    return () => { active = false; };
  }, [result?.peer_stats, result?.test_id, attemptId, supabase, scorecard, user?.id]);

  const currentSolution = solutions[currentSolutionIndex] || null;
  const totalQuestions = Number(valueOf(scorecard, 'total_questions', 'question_count')) || solutions.length;

  // Calculated stats across questions
  const stats = useMemo(() => {
    let correctCount = 0;
    let incorrectCount = 0;
    let unattemptedCount = 0;

    solutions.forEach((item) => {
      const status = resolveSolutionStatus(item);
      if (status.isCorrect) correctCount += 1;
      else if (status.isIncorrect) incorrectCount += 1;
      else unattemptedCount += 1;
    });

    if (solutions.length === 0) {
      const cCount = Number(valueOf(scorecard, 'correct_count', 'correct')) || 0;
      const iCount = Number(valueOf(scorecard, 'incorrect_count', 'incorrect')) || 0;
      const uCount = Number(valueOf(scorecard, 'unattempted_count', 'skipped_with_e_count', 'skipped_count', 'unanswered_count')) || Math.max(0, totalQuestions - (Number(valueOf(scorecard, 'attempted_count')) || 0));
      return {
        correctCount: cCount,
        incorrectCount: iCount,
        unattemptedCount: uCount,
        attemptedCount: cCount + iCount
      };
    }

    return {
      correctCount,
      incorrectCount,
      unattemptedCount,
      attemptedCount: correctCount + incorrectCount
    };
  }, [solutions, scorecard, totalQuestions]);
  const attemptedCount = stats.correctCount + stats.incorrectCount;
  const accuracyPercentage = attemptedCount > 0
    ? Math.round((stats.correctCount / attemptedCount) * 100)
    : 0;
  const negativeMarksDeducted = useMemo(() => {
    if (Number.isFinite(Number(scorecard?.negative_marks_deducted))) {
      return Number(scorecard.negative_marks_deducted);
    }
    if (!solutions.length || !solutions.some((item) => item?.marks_obtained !== null && item?.marks_obtained !== undefined)) {
      return null;
    }
    return solutions.reduce((total, item) => {
      const marks = Number(item?.marks_obtained);
      return Number.isFinite(marks) && marks < 0 ? total + Math.abs(marks) : total;
    }, 0);
  }, [scorecard, solutions]);

  // Guesswork Risk Analyzer Report
  const guessworkReport = useMemo(() => {
    if (!guesses.size || !solutions.length) return null;
    let guessedCorrect = 0;
    let guessedIncorrect = 0;
    let exactGainedMarks = 0;
    let exactLostMarks = 0;
    let hasExactMarkDetails = true;

    solutions.forEach((item, idx) => {
      const qId = String(item.question?.id || item.id || item.question_id || `q-${idx}`);
      if (!guesses.has(qId)) return;

      const status = resolveSolutionStatus(item);
      const marks = Number(item.marks_obtained);
      if (item.marks_obtained === null || item.marks_obtained === undefined || !Number.isFinite(marks)) {
        hasExactMarkDetails = false;
      }
      if (status.isCorrect) {
        guessedCorrect += 1;
        if (Number.isFinite(marks) && marks > 0) exactGainedMarks += marks;
      } else if (status.isIncorrect) {
        guessedIncorrect += 1;
        if (Number.isFinite(marks) && marks < 0) exactLostMarks += Math.abs(marks);
      }
    });

    const totalGuessed = guessedCorrect + guessedIncorrect;
    if (totalGuessed === 0) return null;

    const marksPerQuestion = totalMarks > 0 && totalQuestions > 0 ? totalMarks / totalQuestions : 1;
    const penaltyPerQuestion = marksPerQuestion / 3;
    const gainedMarks = Math.round(((hasExactMarkDetails ? exactGainedMarks : guessedCorrect * marksPerQuestion) + Number.EPSILON) * 10) / 10;
    const lostMarks = Math.round(((hasExactMarkDetails ? exactLostMarks : guessedIncorrect * penaltyPerQuestion) + Number.EPSILON) * 10) / 10;
    const netMarks = Math.round((gainedMarks - lostMarks + Number.EPSILON) * 10) / 10;
    const accuracy = Math.round((guessedCorrect / totalGuessed) * 100);

    return { totalGuessed, guessedCorrect, guessedIncorrect, gainedMarks, lostMarks, netMarks, accuracy };
  }, [guesses, solutions, totalMarks, totalQuestions]);

  // Auto-save Mistakes to Notebook (Auto Mistake Bank)
  const autoSavedRef = useRef(false);
  useEffect(() => {
    if (!solutions.length || autoSavedRef.current || !user?.id) return;
    autoSavedRef.current = true;

    const wrongList = solutions.filter((item) => resolveSolutionStatus(item).isIncorrect);

    if (wrongList.length > 0) {
      const toSave = wrongList.slice(0, 10);
      Promise.all(toSave.map(async (item, idx) => {
        const question = item.question || item;
        const qId = String(question.id || item.question_id || `q-${idx}`);
        const status = resolveSolutionStatus(item);

        const saveResult = await saveMistakeToNotebook({
          userId: user.id,
          topic: question.subject || result?.title || 'Exam Revision',
          mistake: `Selected: Option ${status.chosenKey || 'None'}\nQ: ${(question.question_text || question.text || '').slice(0, 150)}`,
          correctAnswer: `Correct: Option ${status.correctKey || 'N/A'}\n${(item.explanation || '').slice(0, 150)}`,
          questionId: qId,
          testTitle: result?.test_title || 'Mock Test'
        });

        return { qId, saveResult };
      })).then((savedIds) => {
        const saved = savedIds.filter(({ saveResult }) => saveResult.success);
        const failed = savedIds.filter(({ saveResult }) => !saveResult.success);
        const cloudPending = saved.filter(({ saveResult }) => !saveResult.cloudSynced && !saveResult.alreadySaved).length;
        setMistakeSavedIds((prev) => new Set([...prev, ...saved.map(({ qId }) => qId)]));
        if (failed.some(({ saveResult }) => saveResult.limitReached)) {
          setToastMessage({
            type: 'warning',
            text: 'Some mistakes could not be added because the free notebook limit has been reached.'
          });
        } else if (failed.length > 0) {
          setToastMessage({
            type: 'warning',
            text: 'Some mistakes could not be saved. Review them below and retry from the Mistake Notebook action.'
          });
        } else if (cloudPending > 0) {
          setToastMessage({
            type: 'warning',
            text: `${saved.length} mistake${saved.length === 1 ? '' : 's'} saved on this device; cloud sync is pending.`
          });
        }
      }).catch((saveError) => {
        console.error('Automatic Mistake Notebook save failed:', saveError);
        setToastMessage({
          type: 'warning',
          text: 'Mistake Notebook could not save your answers automatically. Retry from the review actions.'
        });
      });
    }
  }, [solutions, user?.id, result]);

  // Stored per-question time fallback from LiveQuiz localStorage
  const storedTimeMap = useMemo(() => {
    try {
      const raw = localStorage.getItem(`zyvra_attempt_timespent_${attemptId}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }, [attemptId]);

  // Helper to resolve per-question time_spent_seconds
  const getQuestionTimeSpent = useCallback((item) => {
    const qId = item?.question_id || item?.question?.id || item?.id;
    const dbTime = Number(item?.time_spent_seconds || 0);
    if (dbTime > 0) return dbTime;
    const localTime = qId ? Number(storedTimeMap?.[qId] || 0) : 0;
    return localTime > 0 ? localTime : 0;
  }, [storedTimeMap]);

  // Topic Analysis Aggregate: Real Question Grouping by Tags/Subject/Topic + Time
  const topicAnalysis = useMemo(() => {
    const map = new Map();
    solutions.forEach((item) => {
      const question = item.question || item;
      let topic = null;
      const rawTags = question.tags;
      let tagsList = [];
      if (Array.isArray(rawTags)) {
        tagsList = rawTags;
      } else if (typeof rawTags === 'string') {
        try {
          const parsed = JSON.parse(rawTags);
          if (Array.isArray(parsed)) tagsList = parsed;
          else tagsList = rawTags.split(',').map((s) => s.trim());
        } catch {
          tagsList = rawTags.split(',').map((s) => s.trim());
        }
      }

      const genericTagSet = new Set(['both', 'practice_only', 'test_only', 'mcq', 'statement', 'match', 'assertion_reason', 'bpsc', 'upsc', 'ncert', 'a', 'b', 'c', 'd', 'e']);
      const validTags = tagsList
        .map((t) => String(t || '').trim())
        .filter((t) => t.length > 1 && !genericTagSet.has(t.toLowerCase()) && !/^class[\s_-]*\d+$/i.test(t));

      if (validTags.length > 0) {
        topic = humanizeTopicName(validTags[0]);
      } else {
        topic = humanizeTopicName(question.topic || question.subject || result?.chapter_title || result?.test_title || 'General Concepts');
      }

      if (!map.has(topic)) {
        map.set(topic, { total: 0, correct: 0, incorrect: 0, unattempted: 0, timeSpent: 0 });
      }
      const entry = map.get(topic);
      entry.total += 1;
      entry.timeSpent += getQuestionTimeSpent(item);

      const status = resolveSolutionStatus(item);

      if (status.isCorrect) entry.correct += 1;
      else if (status.isIncorrect) entry.incorrect += 1;
      else entry.unattempted += 1;
    });

    if (map.size === 0) {
      return [];
    }

    return Array.from(map.entries()).map(([topic, data]) => {
      const attempted = data.correct + data.incorrect;
      return {
        topic,
        ...data,
        attempted,
        avgTime: data.total > 0 ? Math.round(data.timeSpent / data.total) : 0,
        accuracy: attempted > 0 ? Math.round((data.correct / attempted) * 100) : 0
      };
    }).sort((a, b) => b.total - a.total);
  }, [solutions, result, getQuestionTimeSpent]);

  // Difficulty Breakdown: Easy / Medium / Hard / Standard
  const difficultyAnalysis = useMemo(() => {
    const map = new Map();
    solutions.forEach((item) => {
      const question = item.question || item;
      const rawDiff = String(question.difficulty || question.difficulty_level || item.difficulty || '').trim().toLowerCase();
      let label = 'Standard';
      if (['easy', 'basic', 'beginner', 'simple'].includes(rawDiff)) label = 'Easy';
      else if (['medium', 'moderate', 'intermediate'].includes(rawDiff)) label = 'Medium';
      else if (['hard', 'difficult', 'tough', 'advanced'].includes(rawDiff)) label = 'Hard';

      if (!map.has(label)) {
        map.set(label, { difficulty: label, total: 0, correct: 0, incorrect: 0, unattempted: 0, timeSpent: 0 });
      }
      const entry = map.get(label);
      entry.total += 1;
      entry.timeSpent += getQuestionTimeSpent(item);

      const status = resolveSolutionStatus(item);
      if (status.isCorrect) entry.correct += 1;
      else if (status.isIncorrect) entry.incorrect += 1;
      else entry.unattempted += 1;
    });

    const order = { Easy: 1, Medium: 2, Hard: 3, Standard: 4 };
    return Array.from(map.values())
      .map((d) => {
        const attempted = d.correct + d.incorrect;
        return {
          ...d,
          attempted,
          avgTime: d.total > 0 ? Math.round(d.timeSpent / d.total) : 0,
          accuracy: attempted > 0 ? Math.round((d.correct / attempted) * 100) : 0
        };
      })
      .sort((a, b) => (order[a.difficulty] || 9) - (order[b.difficulty] || 9));
  }, [solutions, getQuestionTimeSpent]);

  // Per-question time breakdown
  const questionTimingRows = useMemo(() => {
    return solutions.map((item, idx) => {
      const question = item.question || item;
      const status = resolveSolutionStatus(item);
      const timeSpent = getQuestionTimeSpent(item);
      const rawDiff = String(question.difficulty || question.difficulty_level || item.difficulty || '').trim();
      const topic = humanizeTopicName(question.topic || question.subject || 'General');
      return {
        index: idx,
        timeSpent,
        topic,
        difficulty: rawDiff ? rawDiff.charAt(0).toUpperCase() + rawDiff.slice(1).toLowerCase() : 'Standard',
        status
      };
    });
  }, [solutions, getQuestionTimeSpent]);

  // Filtered Questions for Review List
  const filteredSolutions = useMemo(() => {
    return solutions.filter((item) => {
      const status = resolveSolutionStatus(item);
      if (reviewFilter === 'correct') return status.isCorrect;
      if (reviewFilter === 'incorrect') return status.isIncorrect;
      if (reviewFilter === 'unattempted') return status.isUnattempted;
      return true;
    });
  }, [solutions, reviewFilter]);

  // Current Solution Parsing
  const currentParsed = useMemo(() => {
    if (!currentSolution) return null;
    const question = currentSolution.question || currentSolution;
    const rawExplanation = currentSolution.explanation || question.explanation || '';
    const distractorNotes = question.distractor_notes;
    const reference = question.reference || question.source;

    return parseStructuredExplanation(rawExplanation, distractorNotes, reference, language, question);
  }, [currentSolution, language]);

  const testTitle = result?.test_title || result?.title || 'Human Physiology • Chapter Test';

  const handleWhatsAppChallenge = () => {
    const studentName = user?.user_metadata?.full_name || user?.user_metadata?.name || (appLanguage === 'hi' ? 'आपके साथी छात्र' : 'Your study partner');
    const challengeUrl = `${window.location.origin}/quiz/${result?.test_id || ''}?challengerId=${attemptId}&cName=${encodeURIComponent(studentName)}&cScore=${formatScore(score)}&cTotal=${totalMarks || totalQuestions}`;
    
    const msg = appLanguage === 'hi'
      ? `🔥 मैंने Zyvra पर '${testTitle}' में ${formatScore(score)}/${totalMarks || totalQuestions} (${percentage}%) अंक प्राप्त किए!\n\nक्या तुम मुझे 1v1 मुकाबले में हरा सकते हो? यहाँ क्लिक करके ठीक यही टेस्ट दो और अपने स्कोर की तुलना करो:\n${challengeUrl}`
      : `🔥 I scored ${formatScore(score)}/${totalMarks || totalQuestions} (${percentage}%) in '${testTitle}' on Zyvra!\n\nCan you beat my score? Click the link to take the exact same test in a 1v1 challenge:\n${challengeUrl}`;

    const whatsappUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
    window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
  };

  if (loading) {
    return (
      <main className="min-h-screen dark:bg-[#0B1120] bg-slate-50 flex items-center justify-center p-6 dark:text-white text-slate-800">
        <LoadingSkeleton rows={6} />
      </main>
    );
  }

  if (error && !result) {
    return (
      <main className="min-h-screen dark:bg-[#0B1120] bg-slate-50 flex items-center justify-center p-6 dark:text-white text-slate-800">
        <div className="dark:bg-[#1E293B] bg-white border dark:border-red-500/30 border-red-300 rounded-3xl p-6 max-w-md text-center shadow-sm">
          <AlertCircle size={28} className="mx-auto text-red-500 mb-2" />
          <h2 className="text-lg font-bold">Result Unavailable</h2>
          <p className="text-xs dark:text-slate-400 text-slate-600 mt-1 mb-4">{error}</p>
          <div className="flex items-center justify-center gap-2">
          <button type="button" onClick={() => navigate(0)} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs inline-flex items-center gap-1.5 min-h-[44px]">
            <RefreshCw size={14} /> Retry
          </button>
          <Link to="/tests" replace className="px-4 py-2 rounded-xl dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 dark:text-slate-200 text-slate-800 font-bold text-xs inline-flex items-center gap-1.5 min-h-[44px]">
            <ArrowLeft size={14} /> Back to Tests
          </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen dark:bg-[#0B1120] bg-[#F8FAFC] dark:text-slate-100 text-slate-900 transition-colors duration-200 overflow-x-hidden">
      {/* Top Header Bar */}
      <header className="sticky top-0 z-30 dark:bg-[#0B1120]/95 bg-white/95 backdrop-blur-md border-b dark:border-slate-800 border-slate-200 px-3 sm:px-6 pt-[max(0.625rem,env(safe-area-inset-top,0px))] pb-2.5 sm:py-3 shadow-xs">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => navigate(result?.chapter_id ? `/chapter/${result.chapter_id}` : returnTo, { replace: true })}
              className="w-10 h-10 sm:w-11 sm:h-11 min-w-[40px] min-h-[40px] rounded-full dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 flex items-center justify-center dark:text-white text-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0"
              aria-label="Back"
            >
              <ArrowLeft size={17} />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <Zap size={17} className="text-amber-500 dark:text-amber-400 shrink-0 hidden xs:block" />
              <div className="min-w-0">
                <span className="dark:text-white text-slate-900 font-black tracking-wider text-xs sm:text-sm block">Zyvra</span>
                <span className="dark:text-slate-400 text-slate-600 text-[11px] font-bold block truncate max-w-[125px] sm:max-w-xs">
                  {testTitle}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            {linkCopied && (
              <span
                role="status"
                aria-live="polite"
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-xs font-bold"
              >
                <Check size={12} /> Link copied
              </span>
            )}
            <ThemeToggle />
            <button
              type="button"
              onClick={() => window.print()}
              className="hidden sm:flex w-10 h-10 sm:w-11 sm:h-11 rounded-full dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 items-center justify-center dark:text-slate-300 text-slate-700 hover:text-slate-900 dark:hover:text-white transition-colors"
              title={appLanguage === 'hi' ? 'प्रिंट या PDF सेव करें' : 'Print / Save PDF Cheat Sheet'}
              aria-label="Print sheet"
            >
              <Printer size={15} />
            </button>
            <button
              type="button"
              onClick={toggleBookmark}
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-full dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 flex items-center justify-center dark:text-slate-300 text-slate-700 hover:text-slate-900 dark:hover:text-white transition-colors"
              aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark result'}
            >
              <Bookmark size={15} className={bookmarked ? 'fill-amber-400 text-amber-500' : ''} />
            </button>
            <button
              type="button"
              onClick={() => {
                if (navigator.share) {
                  navigator.share({ title: testTitle, url: window.location.href }).catch(() => {});
                } else {
                  navigator.clipboard?.writeText(window.location.href).catch(() => {});
                  setLinkCopied(true);
                  setTimeout(() => setLinkCopied(false), 2500);
                }
              }}
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-full dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 flex items-center justify-center dark:text-slate-300 text-slate-700 hover:text-slate-900 dark:hover:text-white transition-colors"
              aria-label={linkCopied ? 'Link copied' : 'Share'}
              title={linkCopied ? 'Link copied' : 'Share'}
            >
              {linkCopied ? <Check size={15} className="text-emerald-600 dark:text-emerald-400" /> : <Share2 size={15} />}
            </button>
          </div>
        </div>
      </header>

      <div
        ref={resultTabSwipeRef}
        className="w-full max-w-4xl min-w-0 mx-auto px-3 sm:px-6 pt-3 sm:pt-4 space-y-4 sm:space-y-6 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] overflow-x-hidden"
        {...resultTabSwipeHandlers}
      >
        {/* Multi-Attempt Switcher (Attempt 1 | Attempt 2 | ...) */}
        {siblingAttempts.length > 1 && (
          <div className="flex items-center justify-between gap-2 flex-wrap px-3 py-2 rounded-2xl dark:bg-[#1E293B]/80 bg-white border dark:border-slate-700/60 border-slate-200 shadow-xs">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mr-1 shrink-0">
                {appLanguage === 'hi' ? 'प्रयास:' : 'Attempts:'}
              </span>
              {siblingAttempts.map((att, idx) => {
                const isCurrentAtt = String(att.id) === String(attemptId);
                return (
                  <button
                    key={att.id}
                    type="button"
                    onClick={() => {
                      if (!isCurrentAtt) {
                        navigate(`/quiz/result/${att.id}${activeTab === 'solutions' ? '?tab=solutions' : ''}`, {
                          replace: true,
                          state: att.is_virtual ? { virtualAttempt: att, returnTo } : { returnTo }
                        });
                      }
                    }}
                    className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-bold shrink-0 transition-colors ${
                      isCurrentAtt
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {appLanguage === 'hi' ? `प्रयास ${idx + 1}` : `Attempt ${idx + 1}`}
                    {att.score !== undefined && att.score !== null ? ` (${formatScore(att.score)})` : ''}
                  </button>
                );
              })}
            </div>
            {result?.submitted_at && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {new Date(result.submitted_at).toLocaleDateString()}
              </span>
            )}
          </div>
        )}

        {/* Navigation Tabs (Review Questions | Solutions | Topic Analysis | Compare) */}
        <div className="flex items-center gap-1 sm:gap-1.5 p-1 rounded-2xl dark:bg-[#1E293B]/90 bg-white border dark:border-slate-700/60 border-slate-200 backdrop-blur-md overflow-x-auto no-scrollbar select-none shadow-sm">
          <button
            type="button"
            onClick={() => setActiveTab('review')}
            className={`shrink-0 sm:flex-1 min-w-[75px] sm:min-w-[110px] py-2 px-2.5 sm:px-3 rounded-xl text-xs sm:text-sm font-extrabold whitespace-nowrap transition-colors flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] ${
              activeTab === 'review'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
            }`}
          >
            <CheckCircle2 size={14} className="shrink-0" />
            <span>{appLanguage === 'hi' ? 'समीक्षा' : 'Review'}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('solutions')}
            className={`shrink-0 sm:flex-1 min-w-[75px] sm:min-w-[110px] py-2 px-2.5 sm:px-3 rounded-xl text-xs sm:text-sm font-extrabold whitespace-nowrap transition-colors flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] ${
              activeTab === 'solutions'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
            }`}
          >
            <Lightbulb size={14} className="shrink-0" />
            <span>{appLanguage === 'hi' ? 'समाधान' : 'Solutions'}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('analysis')}
            className={`shrink-0 sm:flex-1 min-w-[85px] sm:min-w-[120px] py-2 px-2.5 sm:px-3 rounded-xl text-xs sm:text-sm font-extrabold whitespace-nowrap transition-colors flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] ${
              activeTab === 'analysis'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
            }`}
          >
            <BarChart3 size={14} className="shrink-0" />
            <span>{appLanguage === 'hi' ? 'विश्लेषण' : 'Analysis'}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('compare')}
            className={`shrink-0 sm:flex-1 min-w-[75px] sm:min-w-[100px] py-2 px-2.5 sm:px-3 rounded-xl text-xs sm:text-sm font-extrabold whitespace-nowrap transition-colors flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] ${
              activeTab === 'compare'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
            }`}
          >
            <Trophy size={14} className="shrink-0" />
            <span>{appLanguage === 'hi' ? 'तुलना' : 'Compare'}</span>
          </button>
        </div>

        {/* ======================================================== */}
        {/* TAB 1: QUESTION REVIEW */}
        {/* ======================================================== */}
        {activeTab === 'review' && (
          <div className="space-y-4">
            {/* Time-Sink Alert (Top 3 time-consuming questions >= 30s) */}
            {(() => {
              const timeSinks = solutions
                .map((item, idx) => ({ item, idx, secs: Number(item?.time_spent_seconds || 0) }))
                .filter((x) => x.secs >= 30)
                .sort((a, b) => b.secs - a.secs)
                .slice(0, 3);
              if (timeSinks.length === 0) return null;
              const totalSinkSecs = timeSinks.reduce((s, x) => s + x.secs, 0);
              return (
                <div className="p-3 sm:p-3.5 rounded-2xl dark:bg-amber-950/30 bg-amber-50/80 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-amber-800 dark:text-amber-200 font-semibold">
                    <Clock3 size={15} className="text-amber-500 shrink-0" />
                    <span>
                      {appLanguage === 'hi'
                        ? `समय चेतावनी: इन ${timeSinks.length} सवालों में ${Math.round(totalSinkSecs / 60) || 1}+ मिनट लगे—परीक्षा में इन्हें पहले स्किप करना सीखें।`
                        : `Time-Sink Alert: You spent ${totalSinkSecs}s across ${timeSinks.length} question(s)—practice skipping these first.`}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {timeSinks.map((x) => (
                      <button
                        key={x.idx}
                        type="button"
                        onClick={() => {
                          setCurrentSolutionIndex(x.idx);
                          setActiveTab('solutions');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 font-bold text-[11px] transition-colors"
                      >
                        Q{x.idx + 1} ({x.secs}s)
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}
            {/* 1v1 Challenger Battle Result Card (When in a 1v1 Match) */}
            {challenger && (
              <div className="p-4 sm:p-5 rounded-3xl bg-amber-500/10 border border-amber-500/30 shadow-xs space-y-3">
                <div className="flex items-center justify-between">
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-amber-500 text-slate-950 uppercase tracking-wider flex items-center gap-1">
                    <Swords size={13} />
                    <span>1v1 मुकाबला परिणाम</span>
                  </span>
                  <span className="text-xs font-bold text-amber-600 dark:text-amber-400">
                    {score > challenger.cScore ? 'आप जीत गए!' : score === challenger.cScore ? 'मुकाबला टाई रहा!' : 'चैलेंजर आगे रहा'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <div className="p-3 rounded-2xl dark:bg-slate-900/80 bg-white/90 border dark:border-slate-800 border-slate-200 text-center">
                    <span className="text-[11px] font-bold text-slate-500 uppercase block truncate">चैलेंजर ({challenger.cName})</span>
                    <span className="text-xl sm:text-2xl font-black dark:text-white text-slate-900">{formatScore(challenger.cScore)}</span>
                    <span className="text-[11px] text-slate-400 block font-semibold">/ {challenger.cTotal || totalMarks || totalQuestions}</span>
                  </div>

                  <div className={`p-3 rounded-2xl border text-center ${score >= challenger.cScore ? 'dark:bg-emerald-950/40 bg-emerald-50/80 border-emerald-500/40' : 'dark:bg-slate-900/80 bg-white/90 dark:border-slate-800 border-slate-200'}`}>
                    <span className="text-[11px] font-bold text-slate-500 uppercase block">आप (You)</span>
                    <span className="text-xl sm:text-2xl font-black text-emerald-500 dark:text-emerald-400">{formatScore(score)}</span>
                    <span className="text-[11px] text-slate-400 block font-semibold">/ {totalMarks || totalQuestions}</span>
                  </div>
                </div>

                <p className="text-xs font-bold text-center dark:text-amber-300 text-amber-800">
                  {score > challenger.cScore
                    ? `अद्भुत प्रदर्शन! आपने ${challenger.cName} को ${formatScore(Math.abs(score - challenger.cScore))} अंकों से पछाड़ दिया!`
                    : score === challenger.cScore
                    ? `दोनों के बीच बराबरी की टक्कर! दोनों ने ${formatScore(score)} अंक प्राप्त किए।`
                    : `कड़ा मुकाबला! ${challenger.cName} आपसे ${formatScore(Math.abs(challenger.cScore - score))} अंक आगे रहे। दोबारा प्रयास करके स्कोर बीट करें!`}
                </p>
              </div>
            )}

            {/* Score Ring Gauge + Honest Result Summary */}
            <div className="relative overflow-hidden dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200 rounded-3xl p-4 sm:p-6 shadow-sm transition-colors">
              {/* Lottie Confetti Burst for Good Scores Only */}
              {percentage >= 60 && (
                <div className="absolute -top-4 -right-4 sm:right-10 pointer-events-none z-0 opacity-80">
                  <Suspense fallback={null}>
                    <LottiePlayer
                      animationData={celebrationAnimationData}
                      className="w-36 h-36 sm:w-44 sm:h-44"
                      loop={false}
                    />
                  </Suspense>
                </div>
              )}

              {(() => {
                const clampedPct = Math.max(0, Math.min(100, Number(percentage) || 0));
                const radius = 32;
                const circumference = 2 * Math.PI * radius;
                const strokeDashoffset = circumference - (clampedPct / 100) * circumference;
                const ringColor = clampedPct >= 75 ? '#10b981' : clampedPct >= 45 ? '#f59e0b' : '#f43f5e';
                const attemptedCountLocal = stats.correctCount + stats.incorrectCount;
                const weakestCount = topicAnalysis.filter((t) => ((t.correct || 0) + (t.incorrect || 0) > 0) && t.accuracy < 60).length;
                const rawSeconds = Number(result?.time_spent_seconds || 0) || solutions.reduce((sum, s) => sum + getQuestionTimeSpent(s), 0);
                const maxTestSeconds = Math.max(0, Number(result?.duration_minutes || result?.test?.duration_minutes || 0) * 60);
                const totalSeconds = maxTestSeconds > 0 ? Math.min(rawSeconds, maxTestSeconds) : rawSeconds;
                const timeLabel = totalSeconds >= 3600
                  ? `${Math.floor(totalSeconds / 3600)}h ${Math.floor((totalSeconds % 3600) / 60)}m`
                  : totalSeconds >= 60
                  ? `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`
                  : totalSeconds > 0 ? `${totalSeconds}s` : null;

                const headline = attemptedCountLocal === 0
                  ? (appLanguage === 'hi'
                      ? `${totalQuestions || solutions.length} में से 0 प्रयास`
                      : `0 of ${totalQuestions || solutions.length} Attempted`)
                  : percentage >= 80
                  ? (appLanguage === 'hi' ? 'शानदार प्रदर्शन!' : 'Excellent Mastery!')
                  : percentage >= 50
                  ? (appLanguage === 'hi' ? 'अच्छा प्रयास — अब 80%+ का लक्ष्य' : 'Solid Effort — Let’s Push Past 80%')
                  : (appLanguage === 'hi'
                      ? `${percentage}% — आइए कमज़ोर टॉपिक्स सुधारें`
                      : `${percentage}% — Let’s Fix ${weakestCount > 0 ? `Your ${weakestCount} Weakest Topic${weakestCount > 1 ? 's' : ''}` : 'Your Mistakes'}`);

                return (
                  <>
                    <div className="relative z-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                      <div className="flex items-center gap-3.5 sm:gap-4">
                        {/* SVG Score Ring Gauge */}
                        <div className="relative w-20 h-20 shrink-0 flex items-center justify-center">
                          <svg className="w-20 h-20 -rotate-90" viewBox="0 0 80 80" aria-hidden="true">
                            <circle cx="40" cy="40" r={radius} fill="none" stroke="currentColor" strokeWidth="7" className="text-slate-200 dark:text-slate-700/90" />
                            <circle
                              cx="40"
                              cy="40"
                              r={radius}
                              fill="none"
                              stroke={ringColor}
                              strokeWidth="7"
                              strokeLinecap="round"
                              strokeDasharray={circumference}
                              strokeDashoffset={strokeDashoffset}
                            />
                          </svg>
                          <span className="absolute text-sm font-black dark:text-white text-slate-900 tabular-nums">
                            {percentage}%
                          </span>
                        </div>

                        <div className="space-y-1">
                          <h2 className="text-base sm:text-xl font-black dark:text-white text-slate-900 tracking-tight">
                            {headline}
                          </h2>
                          <p className="text-xs sm:text-sm font-semibold dark:text-slate-300 text-slate-700">
                            {attemptedCountLocal === 0
                              ? (appLanguage === 'hi' ? 'सभी प्रश्न छोड़ दिए गए। तैयार होने पर दोबारा प्रयास करें।' : 'All questions were skipped. Review solutions or start a fresh attempt.')
                              : percentage >= 80
                              ? (appLanguage === 'hi' ? 'आपकी तैयारी बहुत मजबूत है। अगली श्रेणी की ओर बढ़ें।' : 'Strong accuracy across sections. Keep the momentum going.')
                              : percentage >= 50
                              ? (appLanguage === 'hi' ? 'गलत प्रश्नों को दोहराकर स्कोर 80%+ तक ले जाएं।' : 'Review your incorrect answers below to lock in these concepts.')
                              : (appLanguage === 'hi' ? 'अभी हार न मानें — गलत सवालों का दोबारा अभ्यास और समाधान देखें।' : 'Focus on reviewing solutions and retrying the questions you missed.')}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] font-bold">
                            {timeLabel && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                                <Clock3 size={12} /> {timeLabel}
                              </span>
                            )}
                            {currentStreak > 0 && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-orange-500/15 text-orange-600 dark:text-orange-400">
                                <Flame size={12} /> {currentStreak}d {appLanguage === 'hi' ? 'स्ट्रीक' : 'Streak'}
                              </span>
                            )}
                            {peerStats?.percentile !== undefined && peerStats.total_attempts > 1 && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                                <Target size={12} /> {peerStats.percentile}% {appLanguage === 'hi' ? 'परसेंटाइल' : 'Percentile'}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Coins Earned Badge (only when actually credited) */}
                      {Number(result?.coins_awarded || 0) > 0 && (
                        <div className="w-full sm:w-auto flex items-center sm:flex-col items-end justify-between sm:justify-center p-2.5 sm:px-4 sm:py-2 rounded-2xl bg-amber-500/10 border border-amber-400/30 shadow-xs shrink-0">
                          <div className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-black text-xs sm:text-sm">
                            <Coins size={16} className="text-amber-500" />
                            <span>+{Number(result.coins_awarded)} ZYVRA {appLanguage === 'hi' ? 'कॉइन्स' : 'Coins'}</span>
                          </div>
                          <span className="text-[11px] font-bold text-amber-700/80 dark:text-amber-300/80">
                            {appLanguage === 'hi' ? 'वॉलेट में जोड़े गए' : 'Added to Wallet'}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Primary Recovery CTAs Above the Fold */}
                    <div className="relative z-10 mt-4 pt-3.5 border-t dark:border-slate-800 border-slate-200/80 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      {stats.incorrectCount > 0 ? (
                        <button
                          type="button"
                          onClick={handleReattemptMistakes}
                          className="flex-1 py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 min-h-[44px] shadow-md shadow-indigo-500/20 transition-all active:scale-[0.98] cursor-pointer"
                        >
                          <RotateCcw size={15} />
                          <span>
                            {appLanguage === 'hi'
                              ? `कमज़ोर सवाल सुधारें (${stats.incorrectCount} गलत)`
                              : `Retry Weakest Topics (${stats.incorrectCount} ${stats.incorrectCount === 1 ? 'Mistake' : 'Mistakes'})`}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => { setCurrentSolutionIndex(0); setActiveTab('solutions'); }}
                          className="flex-1 py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 min-h-[44px] shadow-md shadow-indigo-500/20 transition-all active:scale-[0.98] cursor-pointer"
                        >
                          <BookOpen size={15} />
                          <span>{appLanguage === 'hi' ? 'विस्तृत समाधान देखें' : 'View Detailed Solutions'}</span>
                        </button>
                      )}

                      {stats.incorrectCount > 0 && (
                        <button
                          type="button"
                          onClick={() => { setCurrentSolutionIndex(0); setActiveTab('solutions'); }}
                          className="py-2.5 px-4 rounded-xl dark:bg-slate-800 bg-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 dark:text-slate-200 text-slate-800 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 min-h-[44px] transition-all active:scale-[0.98] cursor-pointer"
                        >
                          <BookOpen size={15} />
                          <span>{appLanguage === 'hi' ? 'समाधान' : 'Solutions'}</span>
                        </button>
                      )}

                      <Link
                        to={`/quiz/${result?.test_id || ''}`}
                        state={{ reattempt: true, returnTo }}
                        className="py-2.5 px-4 rounded-xl dark:bg-slate-800 bg-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 dark:text-slate-200 text-slate-800 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 min-h-[44px] transition-all active:scale-[0.98]"
                      >
                        <RotateCcw size={15} />
                        <span>{appLanguage === 'hi' ? 'पूरा टेस्ट दोबारा दें' : 'Full Re-attempt'}</span>
                      </Link>
                    </div>
                  </>
                );
              })()}
            </div>

            {/* Scorecard Grid (Prioritized ABOVE 1v1 Challenge so students see score first) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 dark:bg-[#1E293B]/85 bg-white backdrop-blur-md border dark:border-slate-700/60 border-slate-200 rounded-2xl p-3 sm:p-4 shadow-sm">
              <div className="text-center min-w-0">
                <div className="text-[11px] font-bold dark:text-slate-400 text-slate-500 uppercase">{appLanguage === 'hi' ? 'आपका स्कोर' : 'Your Score'}</div>
                <div className="text-lg sm:text-2xl font-black dark:text-white text-slate-900 mt-0.5 tabular-nums">
                  {formatScore(score)} <span className="text-xs font-semibold dark:text-slate-400 text-slate-500">/ {totalMarks || totalQuestions}</span>
                </div>
                <span className="inline-block mt-1 px-1.5 sm:px-2 py-0.5 rounded-full text-[11px] font-black bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                  {percentage}%
                </span>
              </div>

              <div className="text-center min-w-0 border-l dark:border-slate-700/60 border-slate-200">
                <div className="w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto mb-1">
                  <CheckCircle2 size={13} />
                </div>
                <div className="text-lg sm:text-xl font-black dark:text-white text-slate-900 tabular-nums">{stats.correctCount}</div>
                <div className="text-[11px] font-semibold dark:text-slate-400 text-slate-500">{appLanguage === 'hi' ? 'सही' : 'Correct'}</div>
              </div>

              <div className="text-center min-w-0 pt-2.5 border-t sm:pt-0 sm:border-t-0 sm:border-l dark:border-slate-700/60 border-slate-200">
                <div className="w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-red-500/20 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto mb-1">
                  <CircleX size={13} />
                </div>
                <div className="text-lg sm:text-xl font-black dark:text-white text-slate-900 tabular-nums">{stats.incorrectCount}</div>
                <div className="text-[11px] font-semibold dark:text-slate-400 text-slate-500">{appLanguage === 'hi' ? 'गलत' : 'Incorrect'}</div>
              </div>

              <div className="text-center min-w-0 pt-2.5 border-t border-l sm:pt-0 sm:border-t-0 dark:border-slate-700/60 border-slate-200">
                <div className="w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-neutral-500/20 text-neutral-600 dark:text-neutral-400 flex items-center justify-center mx-auto mb-1">
                  <MinusCircle size={13} />
                </div>
                <div className="text-lg sm:text-xl font-black dark:text-white text-slate-900 tabular-nums">{stats.unattemptedCount}</div>
                <div className="text-[11px] font-semibold dark:text-slate-400 text-slate-500">{appLanguage === 'hi' ? 'छोड़े गए' : 'Skipped'}</div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="p-3 rounded-2xl dark:bg-[#1E293B]/85 bg-white border dark:border-slate-700/60 border-slate-200 text-center">
                <div className="text-[11px] font-bold dark:text-slate-400 text-slate-500 uppercase">
                  {appLanguage === 'hi' ? 'प्रयास की सटीकता' : 'Attempt Accuracy'}
                </div>
                <div className="mt-1 text-lg font-black dark:text-white text-slate-900">{accuracyPercentage}%</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {stats.correctCount} / {attemptedCount} {appLanguage === 'hi' ? 'प्रयास सही' : 'attempts correct'}
                </div>
              </div>
              <div className="p-3 rounded-2xl dark:bg-[#1E293B]/85 bg-white border dark:border-slate-700/60 border-slate-200 text-center">
                <div className="text-[11px] font-bold dark:text-slate-400 text-slate-500 uppercase">
                  {appLanguage === 'hi' ? 'नेगेटिव अंक कटे' : 'Negative Marks Deducted'}
                </div>
                <div className="mt-1 text-lg font-black text-rose-600 dark:text-rose-400">
                  {negativeMarksDeducted === null ? '—' : negativeMarksDeducted > 0 ? `-${formatScore(negativeMarksDeducted)}` : '0'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {negativeMarksDeducted === null
                    ? (appLanguage === 'hi' ? 'विवरण उपलब्ध नहीं' : 'Details unavailable')
                    : (appLanguage === 'hi' ? 'गलत उत्तर व खाली दंड' : 'Wrong answers and blank penalties')}
                </div>
              </div>
            </div>

            {/* WhatsApp 1v1 Challenge Action Card */}
            <div className="p-3.5 sm:p-4 rounded-3xl dark:bg-emerald-950/20 bg-emerald-50/60 border border-emerald-500/25 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 transition-colors hover:border-emerald-500/40">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 shadow-inner">
                  <Swords size={20} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-black bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 uppercase tracking-wider border border-emerald-500/30">
                      {appLanguage === 'hi' ? '1v1 मुकाबला' : '1v1 Challenge'}
                    </span>
                  </div>
                  <h4 className="text-xs sm:text-sm font-black dark:text-white text-slate-900 mt-0.5">
                    {appLanguage === 'hi' ? 'किसी दोस्त को WhatsApp पर चुनौती दें' : 'Challenge a Study Partner on WhatsApp'}
                  </h4>
                  <p className="text-[11px] dark:text-slate-400 text-slate-600 font-medium leading-snug">
                    {appLanguage === 'hi' ? 'दोस्त ठीक यही टेस्ट देगा और दोनों का स्कोर सीधे आमने-सामने तुलना होगा।' : 'Your friend solves the exact same test to compare scores head-to-head.'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleWhatsAppChallenge}
                className="w-full sm:w-auto px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs sm:text-sm shrink-0 shadow-sm transition-colors active:scale-95 flex items-center justify-center gap-2 min-h-[44px] cursor-pointer"
              >
                <Share2 size={15} />
                <span>{appLanguage === 'hi' ? 'चुनौती भेजें' : 'Send Challenge'}</span>
              </button>
            </div>

            {/* Guesswork Risk Analyzer Card (Tukke ka Sach) */}
            {guessworkReport && (
              <div className="p-4 rounded-3xl dark:bg-amber-950/20 bg-amber-50/60 border border-amber-500/25 shadow-xs space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Target size={18} className="text-amber-500" />
                    <h4 className="text-xs sm:text-sm font-black dark:text-amber-300 text-amber-800 uppercase tracking-wide">
                      {appLanguage === 'hi' ? 'तुक्के का सच (Guesswork Risk Analyzer)' : 'Guesswork Risk Analyzer'}
                    </h4>
                  </div>
                  <span className={`text-xs font-black px-2.5 py-0.5 rounded-full ${guessworkReport.netMarks >= 0 ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30' : 'bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30'}`}>
                    {guessworkReport.netMarks >= 0 ? `+${guessworkReport.netMarks} Net Gain` : `${guessworkReport.netMarks} Net Loss`}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center pt-1">
                  <div className="p-2 rounded-xl dark:bg-slate-900/60 bg-white/80 border dark:border-slate-800 border-slate-200">
                    <span className="text-[11px] font-bold text-slate-500 block">{appLanguage === 'hi' ? 'कुल तुक्के' : 'Guessed'}</span>
                    <span className="text-base sm:text-lg font-black dark:text-white text-slate-900">{guessworkReport.totalGuessed}</span>
                  </div>
                  <div className="p-2 rounded-xl dark:bg-emerald-950/30 bg-emerald-50/80 border dark:border-emerald-800/40 border-emerald-200 text-emerald-700 dark:text-emerald-300">
                    <span className="text-[11px] font-bold block">{appLanguage === 'hi' ? 'सही (+अंक)' : 'Correct (+)'}</span>
                    <span className="text-base sm:text-lg font-black">+{guessworkReport.gainedMarks}</span>
                  </div>
                  <div className="p-2 rounded-xl dark:bg-rose-950/30 bg-rose-50/80 border dark:border-rose-800/40 border-rose-200 text-rose-700 dark:text-rose-300">
                    <span className="text-[11px] font-bold block">{appLanguage === 'hi' ? 'गलत (-पेनल्टी)' : 'Wrong (-)'}</span>
                    <span className="text-base sm:text-lg font-black">-{guessworkReport.lostMarks}</span>
                  </div>
                </div>

                <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 pt-0.5">
                  {guessworkReport.netMarks >= 0
                    ? (appLanguage === 'hi' ? '✓ तुक्के से आपको शुद्ध लाभ हुआ, लेकिन वास्तविक परीक्षा में नेगेटिव मार्किंग से सावधान रहें।' : '✓ Guesses gave a positive return, but stay cautious of negative marking.')
                    : (appLanguage === 'hi' ? '⚠️ तुक्कों की वजह से आपके अंक कट गए! परीक्षा में अनिश्चित सवालों को छोड़ने का अभ्यास करें।' : '⚠️ Negative marking reduced your total score! Practice leaving doubtful questions.')}
                </p>
              </div>
            )}

            {/* Silly Mistake X-Ray Diagnostic Card */}
            {sillyMistakeSummary && sillyMistakeSummary.sillyCount > 0 && (
              <div className="p-3.5 sm:p-4 rounded-3xl dark:bg-indigo-950/20 bg-indigo-50/60 border border-indigo-500/25 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
                <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                  <Lightbulb size={20} className="text-indigo-500 shrink-0 mt-0.5 sm:mt-0" />
                  <div className="min-w-0">
                    <strong className="block text-xs sm:text-sm font-black dark:text-indigo-300 text-indigo-950">
                      {appLanguage === 'hi' ? 'सिल्ली मिस्टेक डायग्नोस्टिक (X-Ray)' : 'Silly Mistake Diagnostic'}
                    </strong>
                    <span className="text-[11px] dark:text-slate-300 text-slate-600 block">
                      {appLanguage === 'hi'
                        ? `आपकी ${sillyMistakeSummary.sillyPercent}% गलतियां केवल जल्दबाजी या 'नहीं' न पढ़ने की वजह से हुईं!`
                        : `${sillyMistakeSummary.sillyPercent}% of your mistakes were purely due to rush or missing 'NOT' in questions!`}
                    </span>
                  </div>
                </div>
                <span className="self-start sm:self-center px-2.5 py-1 rounded-full text-xs font-black bg-indigo-600 text-white shrink-0 shadow-xs">
                  +{sillyMistakeSummary.sillyCount * 2} {appLanguage === 'hi' ? 'अंक बच सकते हैं' : 'Marks Saveable'}
                </span>
              </div>
            )}

            {/* Question Review Section Header with Filter, Language Toggle & Walkman */}
            <div className="flex items-center justify-between pt-1 gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base font-extrabold dark:text-white text-slate-900">{language === 'hi' ? 'प्रश्नों की समीक्षा' : 'Question Review'}</h3>

              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                {/* Shared EN / HI Language Toggle */}
                <div className="flex items-center gap-1 p-1 rounded-full dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 text-xs font-extrabold">
                  <button
                    type="button"
                    onClick={() => setLanguage('en')}
                    className={`px-3 py-2 min-h-[44px] min-w-[44px] rounded-full transition-all active:scale-[0.98] ${
                      language === 'en' ? 'bg-indigo-600 text-white' : 'dark:text-slate-400 text-slate-600'
                    }`}
                  >
                    EN
                  </button>
                  <button
                    type="button"
                    onClick={() => setLanguage('hi')}
                    className={`px-3 py-2 min-h-[44px] min-w-[44px] rounded-full transition-all active:scale-[0.98] ${
                      language === 'hi' ? 'bg-indigo-600 text-white' : 'dark:text-slate-400 text-slate-600'
                    }`}
                  >
                    हिंदी
                  </button>
                </div>

                {/* Audio Walkman Toggle Button (only when student actually got questions wrong) */}
                {stats.incorrectCount > 0 && mistakeSolutions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setWalkmanOpen(true);
                      speakCurrentMistake(0);
                    }}
                    className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-indigo-600/15 hover:bg-indigo-600/25 border border-indigo-500/30 text-indigo-700 dark:text-indigo-300 font-bold text-xs flex items-center gap-1.5 transition-colors min-h-[44px] cursor-pointer"
                    title="Listen to mistakes in audio format"
                  >
                    <Headphones size={14} className="text-indigo-500" />
                    <span>{language === 'hi' ? 'गलतियां सुनें' : 'Audio Walkman'}</span>
                  </button>
                )}

                <Filter size={13} className="dark:text-slate-400 text-slate-500 shrink-0" />
                <select
                  value={reviewFilter}
                  onChange={(e) => setReviewFilter(e.target.value)}
                  className="flex-1 sm:flex-initial px-3 h-[44px] py-0 leading-[42px] rounded-xl dark:bg-slate-800 bg-white border dark:border-slate-700 border-slate-300 dark:text-slate-200 text-slate-800 text-xs font-bold focus:outline-none min-h-[44px]"
                >
                  <option value="all">{language === 'hi' ? 'सभी' : 'All'} ({solutions.length})</option>
                  <option value="correct">{language === 'hi' ? 'सही' : 'Correct'} ({stats.correctCount})</option>
                  <option value="incorrect">{language === 'hi' ? 'गलत' : 'Incorrect'} ({stats.incorrectCount})</option>
                  <option value="unattempted">{language === 'hi' ? 'छोड़े गए' : 'Skipped'} ({stats.unattemptedCount})</option>
                </select>
              </div>
            </div>

            {/* Question Review List */}
            <div className="space-y-2.5">
              {solutions.length === 0 && (
                <div className="p-5 text-center text-xs dark:text-slate-300 text-slate-600 rounded-2xl dark:bg-[#1E293B]/85 bg-white border dark:border-amber-500/30 border-amber-200">
                  Your score is saved, but question-by-question review could not be loaded. Please reopen this result in a moment.
                </div>
              )}
              {filteredSolutions.map((item, idx) => {
                const question = item.question || item;
                const origIndex = solutions.indexOf(item);
                const qEn = question.question_text_en || getLocalizedEnglish(question.question_text) || question.text || '';
                const qHi = question.question_text_hi || getStoredHindi(question.question_text) || '';
                const qText = formatQuestionPreview((language === 'hi' ? (qHi || qEn) : (qEn || qHi)) || 'Question text');

                const status = resolveSolutionStatus(item);
                const chosenKey = status.chosenKey;
                const correctKey = status.correctKey;
                const hasSelection = status.hasSelection;
                const isCorrect = status.isCorrect;

                return (
                  <div
                    key={item.id || idx}
                    className="p-3 sm:p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white border dark:border-slate-700/60 border-slate-200 hover:border-indigo-500/40 transition-colors flex flex-col gap-2.5 group shadow-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentSolutionIndex(origIndex);
                        setActiveTab('solutions');
                      }}
                      className="flex items-center justify-between gap-2.5 sm:gap-3 w-full text-left cursor-pointer"
                    >
                      <span className="flex items-start gap-2.5 sm:gap-3 flex-1 min-w-0">
                        <span className={`w-8 h-8 rounded-xl flex items-center justify-center font-bold text-xs tabular-nums shrink-0 ${
                          isCorrect
                            ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30'
                            : hasSelection
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border border-rose-500/30'
                            : 'dark:bg-slate-800 bg-slate-100 text-slate-600 dark:text-slate-400 border dark:border-slate-700 border-slate-300'
                        }`}>
                          Q{origIndex + 1}
                        </span>

                        <span className="space-y-1.5 flex-1 min-w-0 block">
                          <span className="text-xs sm:text-sm font-semibold dark:text-white text-slate-900 line-clamp-2 overflow-hidden leading-relaxed block">
                            {qText}
                          </span>
                          <span className="flex items-center gap-1.5 sm:gap-2 flex-wrap text-[11px] font-bold">
                            {hasSelection && (
                              <span className="px-2 py-0.5 rounded-md dark:bg-slate-900 bg-slate-100 border dark:border-slate-700 border-slate-200 dark:text-slate-300 text-slate-700">
                                {language === 'hi' ? 'आपका' : 'Your'}: {chosenKey}
                              </span>
                            )}
                            {correctKey && (
                              <span className="px-2 py-0.5 rounded-md dark:bg-emerald-500/15 bg-emerald-50 border dark:border-emerald-500/30 border-emerald-200 text-emerald-700 dark:text-emerald-400">
                                {language === 'hi' ? 'उत्तर' : 'Ans'}: {correctKey} ✓
                              </span>
                            )}
                          </span>
                        </span>
                      </span>

                      <span className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                        {isCorrect ? (
                          <span className="px-2 sm:px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                            <Check size={12} strokeWidth={3} /> {language === 'hi' ? 'सही' : 'Correct'}
                          </span>
                        ) : hasSelection ? (
                          <span className="px-2 sm:px-2.5 py-1 rounded-full text-xs font-bold bg-rose-500/15 text-rose-700 dark:text-rose-400 border border-rose-500/30 flex items-center gap-1">
                            <CircleX size={12} /> {language === 'hi' ? 'गलत' : 'Incorrect'}
                          </span>
                        ) : (
                          <span className="px-2 sm:px-2.5 py-1 rounded-full text-xs font-bold dark:bg-slate-800 bg-slate-100 text-slate-600 dark:text-slate-400 border dark:border-slate-700 border-slate-200">
                            {language === 'hi' ? 'छोड़ा' : 'Skipped'}
                          </span>
                        )}
                        <ChevronRight size={16} className="text-slate-400 dark:text-slate-500 group-hover:text-slate-800 dark:group-hover:text-white group-hover:translate-x-0.5 transition-colors" />
                      </span>
                    </button>

                    {/* Compact inline AI Guru action + Reason tags for Incorrect & Skipped questions */}
                    {!isCorrect && (
                      <div className="pt-1.5 border-t dark:border-slate-800/70 border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                        {hasSelection ? (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                              {language === 'hi' ? 'कारण:' : 'Reason:'}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setQuestionMistakeTag(origIndex, 'concept');
                              }}
                              className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                                mistakeTags[origIndex] === 'concept'
                                  ? 'bg-indigo-600 text-white border-indigo-500 shadow-2xs'
                                  : 'dark:bg-slate-800 bg-slate-100 dark:text-slate-400 text-slate-600 border-slate-300 dark:border-slate-700 hover:border-indigo-500/40'
                              }`}
                            >
                              {appLanguage === 'hi' ? 'कॉन्सेप्ट' : 'Concept'}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setQuestionMistakeTag(origIndex, 'not_missed');
                              }}
                              className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                                mistakeTags[origIndex] === 'not_missed'
                                  ? 'bg-amber-600 text-white border-amber-500 shadow-2xs'
                                  : 'dark:bg-slate-800 bg-slate-100 dark:text-slate-400 text-slate-600 border-slate-300 dark:border-slate-700 hover:border-amber-500/40'
                              }`}
                            >
                              {appLanguage === 'hi' ? "'नहीं' छूटा" : "Missed 'NOT'"}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setQuestionMistakeTag(origIndex, 'hurry');
                              }}
                              className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                                mistakeTags[origIndex] === 'hurry'
                                  ? 'bg-rose-600 text-white border-rose-500 shadow-2xs'
                                  : 'dark:bg-slate-800 bg-slate-100 dark:text-slate-400 text-slate-600 border-slate-300 dark:border-slate-700 hover:border-rose-500/40'
                              }`}
                            >
                              {appLanguage === 'hi' ? 'जल्दबाजी' : 'Rushed'}
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            {language === 'hi' ? 'समाधान देखने के लिए टैप करें' : 'Tap card for solution'}
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openAiForQuestion(item);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[36px] rounded-xl text-[11px] font-bold bg-amber-500/12 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/30 transition-colors active:scale-[0.98] shrink-0 cursor-pointer ml-auto"
                        >
                          <Sparkles size={12} className="text-amber-500 shrink-0" />
                          <span>{language === 'hi' ? 'AI से पूछें' : 'Ask AI'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Bottom Sticky Action Buttons */}
            <div className="pt-2 flex flex-col sm:flex-row items-center gap-2 sm:gap-3">
              {stats.incorrectCount > 0 && (
                <button
                  type="button"
                  onClick={handleReattemptMistakes}
                  className="w-full sm:flex-1 py-3 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors active:scale-95 min-h-[44px] shadow-sm cursor-pointer"
                >
                  <RotateCcw size={15} />
                  <span>
                    {appLanguage === 'hi'
                      ? `सिर्फ ${stats.incorrectCount} गलत सवाल दोबारा हल करें`
                      : `Re-attempt ${stats.incorrectCount} ${stats.incorrectCount === 1 ? 'Mistake' : 'Mistakes'} Only`}
                  </span>
                </button>
              )}

              <Link
                to={`/quiz/${result?.test_id || ''}`}
                state={{ reattempt: true, returnTo }}
                className="w-full sm:flex-1 py-3 rounded-full dark:bg-slate-800 bg-white border dark:border-slate-700 border-slate-300 dark:text-slate-200 text-slate-800 hover:text-black dark:hover:text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors min-h-[44px] shadow-sm"
              >
                <RotateCcw size={15} />
                <span>{appLanguage === 'hi' ? 'पूरा टेस्ट दोबारा दें' : 'Full Re-attempt'}</span>
              </Link>

              <button
                type="button"
                onClick={() => {
                  setCurrentSolutionIndex(0);
                  setActiveTab('solutions');
                }}
                className="w-full sm:flex-1 py-3 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs sm:text-sm shadow-xs transition-colors flex items-center justify-center gap-2 min-h-[44px]"
              >
                <span>{appLanguage === 'hi' ? 'विस्तृत समाधान देखें' : 'View Detailed Solutions'}</span>
                <ArrowRight size={16} />
              </button>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 2: DETAILED SOLUTIONS (Matching Mockup 1794580723887.png) */}
        {/* ======================================================== */}
        {activeTab === 'solutions' && currentSolution && (
          <div className="space-y-4">
            {/* Top Question Palette with Arrows & Language Switcher */}
            <div className="p-2.5 dark:bg-[#1E293B]/90 bg-white shadow-sm backdrop-blur-md rounded-2xl border dark:border-slate-700/60 border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-1 min-w-0">
                <button
                  type="button"
                  onClick={() => setCurrentSolutionIndex((prev) => Math.max(0, prev - 1))}
                  disabled={currentSolutionIndex === 0}
                  aria-label="Previous question"
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 flex items-center justify-center dark:text-slate-300 text-slate-700 disabled:opacity-30 disabled:pointer-events-none hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0"
                >
                  <ChevronLeft size={16} />
                </button>

                <div className="flex items-center gap-1.5 overflow-x-auto py-1 px-2 scroll-px-4 flex-1 no-scrollbar">
                  {solutions.map((item, idx) => {
                    const status = resolveSolutionStatus(item);
                    const hasSelection = status.hasSelection;
                    const isCorrect = status.isCorrect;
                    const isCurrent = currentSolutionIndex === idx;

                    let badgeClasses = 'dark:bg-slate-800 bg-slate-200 dark:text-slate-400 text-slate-600 dark:border-slate-700 border-slate-300';
                    if (isCurrent) {
                      badgeClasses = 'border-2 border-indigo-500 bg-indigo-500/25 text-indigo-400 ring-2 ring-indigo-400/40 font-black scale-105';
                    } else if (isCorrect) {
                      badgeClasses = 'bg-emerald-500 text-slate-950 font-black';
                    } else if (hasSelection) {
                      badgeClasses = 'bg-red-500/80 text-white font-bold';
                    }

                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setCurrentSolutionIndex(idx)}
                        className={`w-10 h-10 min-w-[44px] min-h-[44px] rounded-full text-xs tabular-nums flex items-center justify-center shrink-0 transition-colors ${badgeClasses}`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => setCurrentSolutionIndex((prev) => Math.min(solutions.length - 1, prev + 1))}
                  disabled={currentSolutionIndex === solutions.length - 1}
                  aria-label="Next question"
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 flex items-center justify-center dark:text-slate-300 text-slate-700 disabled:opacity-30 disabled:pointer-events-none hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0"
                >
                  <ChevronRight size={16} />
                </button>
              </div>

              {/* Language Switcher (Desktop inline; on mobile shown cleanly in Re-attempt bar below) */}
              <div className="hidden sm:flex items-center gap-1 p-0.5 rounded-lg dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 shrink-0">
                <button
                  type="button"
                  onClick={() => setLanguage('en')}
                  className={`min-w-[44px] min-h-[44px] px-2.5 py-1 rounded text-[11px] font-bold flex items-center justify-center transition-colors ${
                    language === 'en'
                      ? '!bg-indigo-600 !text-white'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/70'
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  onClick={() => setLanguage('hi')}
                  className={`min-w-[44px] min-h-[44px] px-2.5 py-1 rounded text-[11px] font-bold flex items-center justify-center transition-colors ${
                    language === 'hi'
                      ? '!bg-indigo-600 !text-white'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/70'
                  }`}
                >
                  HI
                </button>
              </div>
            </div>

            {/* Re-attempt Mode (Hide / Show Answer) Toggle Bar */}
            <div className="p-2.5 sm:px-4 rounded-2xl dark:bg-[#1E293B]/90 bg-white border dark:border-slate-700/60 border-slate-200 flex items-center justify-between gap-3 flex-wrap shadow-xs">
              <div className="flex items-center gap-2 text-xs">
                <span className={`px-2.5 py-1 rounded-full font-black text-[11px] uppercase tracking-wider whitespace-nowrap shrink-0 ${
                  reattemptMode
                    ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border border-indigo-500/30'
                    : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                }`}>
                  {reattemptMode
                    ? (appLanguage === 'hi' ? 'री-अटेम्प्ट मोड: ON' : 'Re-attempt Mode: ON')
                    : (appLanguage === 'hi' ? 'री-अटेम्प्ट मोड: OFF' : 'Re-attempt Mode: OFF')}
                </span>
                <span className="text-slate-600 dark:text-slate-300 font-medium">
                  {reattemptMode
                    ? (appLanguage === 'hi' ? 'उत्तर छिपे हैं — किसी विकल्प पर क्लिक करके जांचें' : 'Answers hidden — click an option to test yourself')
                    : (appLanguage === 'hi' ? 'सभी उत्तर और व्याख्या दिख रहे हैं' : 'All answers & explanations visible')}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="flex sm:hidden items-center gap-0.5 p-0.5 rounded-xl dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300">
                  <button
                    type="button"
                    onClick={() => setLanguage('en')}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                      language === 'en' ? '!bg-indigo-600 !text-white' : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    EN
                  </button>
                  <button
                    type="button"
                    onClick={() => setLanguage('hi')}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                      language === 'hi' ? '!bg-indigo-600 !text-white' : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    HI
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setReattemptMode((prev) => !prev)}
                  className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-bold border transition-colors ${
                    reattemptMode
                      ? 'bg-indigo-600 text-white border-indigo-500'
                      : 'dark:bg-slate-800 bg-slate-100 dark:text-slate-200 text-slate-700 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  {reattemptMode
                    ? (appLanguage === 'hi' ? 'सभी उत्तर दिखाएं' : 'Show All Answers')
                    : (appLanguage === 'hi' ? 'उत्तर छिपाएं' : 'Hide Answers')}
                </button>
              </div>
            </div>

            {/* Question & Options Card */}
            {(() => {
              const question = currentSolution.question || currentSolution;
              const options = getOptionEntries(question.options);
              const status = resolveSolutionStatus(currentSolution);
              const chosenKey = status.chosenKey;
              const correctKey = status.correctKey || '';
              const hasSelection = status.hasSelection;
              const isCorrect = status.isCorrect;
              const qId = String(question.id || currentSolution?.question_id || `q-${currentSolutionIndex}`);
              const isSavedInMistakes = mistakeSavedIds.has(qId);
              const isRevealed = !reattemptMode || revealedSolutions.has(currentSolutionIndex);
              const reattemptPick = reattemptSelections[currentSolutionIndex] || null;
              const correctIds = Array.isArray(currentSolution.correct_option_ids) ? currentSolution.correct_option_ids : [];
              const reattemptOption = reattemptPick ? options.find(([k]) => k === reattemptPick)?.[1] : null;
              const reattemptOptId = isOptionUuid(reattemptOption?.id) ? reattemptOption.id : null;
              const hasAnyUuidCorrectMeta = correctIds.length > 0 || options.some(([, o]) => o?.is_correct === true);
              const reattemptCorrect = reattemptPick
                ? Boolean(
                    reattemptOption?.is_correct === true
                    || (reattemptOptId && correctIds.includes(reattemptOptId))
                    || (!hasAnyUuidCorrectMeta && correctKey && reattemptPick === correctKey)
                  )
                : false;

              const qEn = question.question_text_en || getLocalizedEnglish(question.question_text) || question.text || '';
              const qHi = question.question_text_hi || getStoredHindi(question.question_text) || question.text_hi || '';
              const displayedQuestionText = getLocalizedText(qEn, qHi, language);

              return (
                <div
                  ref={solutionCardRef}
                  data-no-tab-swipe="true"
                  className="space-y-3.5"
                  {...solutionSwipeHandlers}
                >
                  <div className="dark:bg-[#1E293B]/85 bg-white shadow-sm backdrop-blur-md border dark:border-slate-700/60 border-slate-200 rounded-3xl p-4 sm:p-6 space-y-4">
                    {/* Meta tag */}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-black dark:bg-indigo-500/20 bg-indigo-100 dark:text-indigo-300 text-indigo-800 border dark:border-indigo-500/30 border-indigo-300">
                          Q{currentSolutionIndex + 1}
                        </span>
                        <span className="text-xs font-bold dark:text-slate-400 text-slate-600 flex items-center gap-1">
                          <BookOpen size={13} />
                          <span>{question.subject || 'General'}</span>
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {Number(currentSolution?.time_spent_seconds || 0) > 0 && (
                          <span className="text-[11px] font-mono px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            ⏱ {currentSolution.time_spent_seconds}s
                          </span>
                        )}
                        {reattemptMode && !isRevealed && (
                          <button
                            type="button"
                            onClick={() => setRevealedSolutions((prev) => new Set([...prev, currentSolutionIndex]))}
                            className="px-3.5 py-2 min-h-[40px] sm:min-h-[36px] rounded-xl text-xs font-bold bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/30 transition-colors whitespace-nowrap shrink-0"
                          >
                            {appLanguage === 'hi' ? 'समाधान देखें' : 'View Solution'}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Localized Question Text */}
                    <div className="space-y-1.5">
                      <h3 className={`text-base sm:text-lg font-bold dark:text-white text-slate-900 ${language === 'hi' ? 'leading-[1.75]' : 'leading-relaxed'}`} lang={language}>
                        <QuestionFormatter text={displayedQuestionText} language={language} />
                      </h3>
                    </div>

                    {reattemptPick && isRevealed && (
                      <div className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-2 ${
                        reattemptCorrect
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                          : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                      }`}>
                        {reattemptCorrect ? <CheckCircle2 size={15} /> : <CircleX size={15} />}
                        <span>
                          {reattemptCorrect
                            ? (appLanguage === 'hi' ? 'शाबाश! बिल्कुल सही उत्तर।' : 'You got it right!')
                            : (appLanguage === 'hi' ? `गलत चुना (${reattemptPick}) — सही उत्तर ${correctKey} है।` : `Not quite (${reattemptPick}) — Correct answer is ${correctKey}.`)}
                        </span>
                      </div>
                    )}

                    {/* Options list with Hide/Show Answer & High-Fidelity Status Highlights */}
                    <div className="space-y-2 pt-1">
                      {options.map(([key, opt]) => {
                        const optEn = getLocalizedEnglish(opt);
                        const optHi = getStoredHindi(opt);
                        const displayedOpt = getLocalizedText(optEn, optHi, language);
                        const optId = isOptionUuid(opt?.id) ? opt.id : null;
                        const selectedIds = Array.isArray(currentSolution.student_selected_ids) ? currentSolution.student_selected_ids : [];
                        const hasExplicitCorrectFlag = Boolean(opt?.is_correct === true || (optId && correctIds.includes(optId)));
                        const isThisCorrect = isRevealed && (hasExplicitCorrectFlag || (!hasAnyUuidCorrectMeta && Boolean(correctKey) && key === correctKey));
                        const isOriginalSelected = (optId && selectedIds.length > 0 && selectedIds.includes(optId)) || (!selectedIds.length && chosenKey === key);
                        const isThisWrongReattempt = isRevealed && reattemptPick === key && !isThisCorrect;
                        const isThisWrongOriginal = isRevealed && !reattemptPick && isOriginalSelected && !isThisCorrect;

                        let optionClasses = 'border dark:border-slate-700/60 border-slate-200 dark:bg-slate-900/60 bg-slate-50 dark:text-slate-200 text-slate-800';
                        let badgeClasses = 'dark:bg-slate-800 bg-slate-200 border dark:border-slate-700 border-slate-300 dark:text-slate-300 text-slate-700';

                        if (!isRevealed) {
                          optionClasses += ' hover:border-indigo-500 hover:bg-indigo-500/5 cursor-pointer';
                        } else if (isThisCorrect) {
                          optionClasses = 'border-2 border-emerald-500 dark:bg-emerald-500/10 bg-emerald-50/90 dark:text-white text-slate-900 shadow-xs';
                          badgeClasses = 'bg-emerald-500 text-slate-950 font-black border-emerald-500';
                        } else if (isThisWrongReattempt || isThisWrongOriginal) {
                          optionClasses = 'border-2 border-red-500/80 dark:bg-red-950/40 bg-red-50 dark:text-red-100 text-red-900';
                          badgeClasses = 'bg-red-500 text-white font-black border-red-500';
                        }

                        const OptionTag = !isRevealed ? 'button' : 'div';

                        return (
                          <OptionTag
                            key={optId || key}
                            type={!isRevealed ? 'button' : undefined}
                            onClick={!isRevealed ? () => {
                              setReattemptSelections((prev) => ({ ...prev, [currentSolutionIndex]: key }));
                              setRevealedSolutions((prev) => new Set([...prev, currentSolutionIndex]));
                            } : undefined}
                            className={`w-full text-left p-3 sm:p-3.5 rounded-2xl flex items-start sm:items-center justify-between gap-2.5 sm:gap-3 transition-colors min-h-[52px] ${optionClasses}`}
                          >
                            <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
                              <span className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${badgeClasses}`}>
                                {key}
                              </span>
                              <div className="flex-1 min-w-0 space-y-1">
                                <div className={`text-xs sm:text-sm font-semibold ${language === 'hi' ? 'leading-[1.75]' : 'leading-relaxed'} break-words`} lang={language}>
                                  <QuestionFormatter text={displayedOpt} language={language} />
                                </div>
                                {isRevealed && isOriginalSelected && (
                                  <span className="inline-flex sm:hidden px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                                    {appLanguage === 'hi' ? 'आपका प्रयास' : 'Your Attempt'}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0 pt-1 sm:pt-0">
                              {isRevealed && isOriginalSelected && (
                                <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                                  {appLanguage === 'hi' ? 'आपका प्रयास' : 'Your Attempt'}
                                </span>
                              )}
                              {isThisCorrect && (
                                <CheckCircle2 size={20} className="text-emerald-400 shrink-0" />
                              )}
                              {(isThisWrongReattempt || isThisWrongOriginal) && (
                                <CircleX size={20} className="text-red-500 shrink-0" />
                              )}
                            </div>
                          </OptionTag>
                        );
                      })}
                    </div>
                  </div>

                  {isRevealed && (
                    <>
                  {/* Correct Answer Confirmation Bar */}
                  <div className="p-3.5 rounded-2xl dark:bg-[#1E293B]/90 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2">
                    <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-emerald-400">
                      <CheckCircle2 size={18} />
                      <span>
                        {language === 'hi' ? `सही उत्तर: ${correctKey}` : `Correct Answer: Option ${correctKey}`}
                      </span>
                    </div>

                    <div className="text-xs font-semibold dark:text-slate-300 text-slate-700">
                      {hasSelection ? (
                        <span>
                          {language === 'hi' ? 'आपका उत्तर: ' : 'Your answer: '}
                          <strong>{chosenKey}</strong> ({language === 'hi' ? (isCorrect ? '✓ सही' : '✗ गलत') : (isCorrect ? '✓ Correct' : '✗ Incorrect')})
                        </span>
                      ) : (
                        <span className="text-slate-400">Not Attempted</span>
                      )}
                    </div>
                  </div>

                  {/* 1-Click Mistake Notebook Action Bar (Mobile First) */}
                  <div className="p-3 sm:p-3.5 rounded-2xl dark:bg-indigo-950/40 bg-indigo-50/80 border dark:border-indigo-500/30 border-indigo-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <BookOpen size={18} className="text-indigo-500 shrink-0" />
                      <div className="min-w-0">
                        <strong className="block text-xs sm:text-sm font-bold dark:text-indigo-200 text-indigo-950">
                          {language === 'hi' ? 'गलती नोटबुक (Mistake Vault)' : 'Mistake Notebook Revision'}
                        </strong>
                        <span className="text-[11px] dark:text-slate-400 text-slate-600 block sm:truncate">
                          {language === 'hi'
                            ? 'इस सवाल को अंतराल पर दोहराने (Spaced Repetition) के लिए सहेजें'
                            : 'Save this question to revise at smart intervals'}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSaveToMistakeNotebook(question, currentParsed, chosenKey, correctKey, isCorrect)}
                      disabled={isSavedInMistakes}
                      className={`w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-black transition-colors flex items-center justify-center gap-1.5 shrink-0 min-h-[44px] ${
                        isSavedInMistakes
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 cursor-default'
                          : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-xs active:scale-95'
                      }`}
                    >
                      {isSavedInMistakes ? (
                        <>
                          <Check size={14} strokeWidth={3} />
                          <span>{language === 'hi' ? 'सहेजा गया' : 'Saved'}</span>
                        </>
                      ) : (
                        <>
                          <Plus size={14} strokeWidth={3} />
                          <span>{language === 'hi' ? 'नोटबुक में जोड़ें' : 'Save to Mistakes'}</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Structured Explanation Box (Matching Mockup 1794580723887.png) */}
                  <div className="dark:bg-[#1E293B]/85 bg-white shadow-sm backdrop-blur-md border dark:border-slate-700/60 border-slate-200 rounded-3xl p-4 sm:p-5 space-y-4">
                    {/* Header */}
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setExplanationExpanded(!explanationExpanded)}
                        aria-expanded={explanationExpanded}
                        className="flex items-center gap-2 text-sm sm:text-base font-black dark:text-amber-300 text-amber-700 cursor-pointer text-left flex-1"
                      >
                        <Lightbulb size={18} className="text-amber-500" />
                        <span>{language === 'hi' ? 'व्याख्या (Explanation)' : 'Detailed Explanation'}</span>
                      </button>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openAiForQuestion(currentSolution)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-xl text-xs font-bold text-amber-700 dark:text-amber-400 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 transition-all active:scale-[0.98] cursor-pointer shadow-xs"
                          title="Ask Zyvra AI Guru for deep explanation or shortcut"
                        >
                          <Sparkles size={12} className="text-amber-500" />
                          <span>{language === 'hi' ? 'AI से समझें' : 'Explain with AI'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setExplanationExpanded(!explanationExpanded)}
                          aria-label={explanationExpanded ? 'Collapse explanation' : 'Expand explanation'}
                          aria-expanded={explanationExpanded}
                          className="p-1.5 rounded-lg dark:text-slate-400 text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {explanationExpanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                        </button>
                      </div>
                    </div>

                    {explanationExpanded && currentParsed && (
                      <div className="space-y-4 pt-1 text-xs sm:text-sm leading-relaxed dark:text-slate-300 text-slate-700 font-medium">
                        {question?.ncert_ref && (
                          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                            <span>{language === 'hi' ? 'स्रोत:' : 'Source:'} {question.ncert_ref}</span>
                          </div>
                        )}
                        {/* Main explanation body */}
                        <div className="p-3.5 dark:bg-slate-900/60 bg-slate-50 rounded-2xl border dark:border-slate-700/50 border-slate-200">
                          <QuestionFormatter text={currentParsed.mainExplanation || 'Explanation details for this question.'} language={language} variant="explanation" />
                        </div>

                        {/* Why other options are wrong section (Matching Mockup 1794580723887.png) */}
                        {Object.keys(currentParsed.distractorNotes).length > 0 && (
                          <div className="p-4 rounded-2xl dark:bg-slate-900/80 bg-amber-50/60 border dark:border-slate-700/60 border-amber-200 space-y-2.5">
                            <h4 className="text-xs font-black dark:text-amber-400 text-amber-800 flex items-center gap-1.5 uppercase tracking-wide">
                              <Target size={14} />
                              <span>{language === 'hi' ? 'अन्य विकल्प क्यों गलत हैं?' : 'Why other options are wrong'}</span>
                            </h4>
                            <div className="space-y-2">
                              {Object.entries(currentParsed.distractorNotes).map(([optKey, reason]) => (
                                <div key={optKey} className="flex items-start gap-2 text-xs">
                                  <span className="w-4 h-4 rounded-full bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/30 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">
                                    {optKey}
                                  </span>
                                  <span className="dark:text-slate-300 text-slate-700 font-medium">
                                    <strong className="dark:text-white text-slate-900">Option {optKey}:</strong> <QuestionFormatter text={reason} language={language} className="inline" />
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Reference / Source Box (Matching Mockup 1794580723887.png) */}
                        {currentParsed.reference && (
                          <div className="p-3 rounded-2xl dark:bg-slate-900/60 bg-indigo-50/50 border dark:border-slate-700/60 border-indigo-100 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5">
                              <BookOpen size={16} className="text-amber-500 shrink-0" />
                              <div>
                                <span className="text-[11px] font-bold dark:text-amber-400 text-amber-700 uppercase tracking-wider block">
                                  {language === 'hi' ? 'स्रोत (Reference)' : 'Reference'}
                                </span>
                                <span className="text-xs dark:text-white text-slate-900 font-medium">
                                  {currentParsed.reference}
                                </span>
                              </div>
                            </div>
                            <ChevronRight size={16} className="dark:text-slate-500 text-slate-400 shrink-0" />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                    </>
                  )}

                  {/* Navigation Controls */}
                  <div className="p-2.5 rounded-2xl dark:bg-[#1E293B]/90 bg-white border dark:border-slate-700/60 border-slate-200 shadow-sm grid grid-cols-[auto_1fr_auto] items-center gap-1.5 sm:gap-2">
                    <button
                      type="button"
                      onClick={() => setCurrentSolutionIndex((prev) => Math.max(0, prev - 1))}
                      disabled={currentSolutionIndex === 0}
                      className="px-2.5 sm:px-4 py-2 rounded-xl dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 dark:text-slate-200 text-slate-700 hover:text-black dark:hover:text-white font-bold text-xs disabled:opacity-30 disabled:pointer-events-none flex items-center gap-1 min-h-[44px] whitespace-nowrap"
                    >
                      <ChevronLeft size={16} /> <span>{appLanguage === 'hi' ? 'पिछला' : 'Prev'}</span>
                    </button>

                    <Link
                      to="/tests"
                      className="justify-self-center px-2.5 sm:px-4 py-2 rounded-xl dark:bg-slate-800/70 bg-slate-100 border dark:border-slate-700 border-slate-300 dark:text-slate-300 text-slate-700 hover:text-black dark:hover:text-white font-bold text-xs flex items-center gap-1.5 min-h-[44px] whitespace-nowrap"
                    >
                      <Target size={14} /> <span>{appLanguage === 'hi' ? 'टेस्ट हब' : 'Tests'}</span>
                    </Link>

                    <button
                      type="button"
                      onClick={() => setCurrentSolutionIndex((prev) => Math.min(solutions.length - 1, prev + 1))}
                      disabled={currentSolutionIndex === solutions.length - 1}
                      className="px-3 sm:px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold text-xs shadow-xs transition-colors flex items-center gap-1 min-h-[44px] whitespace-nowrap"
                    >
                      <span>{appLanguage === 'hi' ? 'अगला' : 'Next'}</span> <ChevronRight size={16} />
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        )}
        {activeTab === 'solutions' && !currentSolution && (
          <div className="p-6 text-center text-sm dark:text-slate-300 text-slate-600 rounded-2xl dark:bg-[#1E293B]/85 bg-white border dark:border-slate-700/60 border-slate-200">
            Detailed solutions are unavailable for this result. Your submitted score is saved; reopen the result to try again.
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 3: TOPIC, DIFFICULTY & TIME ANALYSIS */}
        {/* ======================================================== */}
        {activeTab === 'analysis' && (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 backdrop-blur-md">
              <h3 className="text-base font-extrabold dark:text-white text-slate-900 flex items-center gap-2">
                <BarChart3 size={18} className="text-indigo-400" />
                <span>{language === 'hi' ? 'विषय, कठिनाई और समय विश्लेषण' : 'Topic, Difficulty & Time Breakdown'}</span>
              </h3>
              <p className="text-xs dark:text-slate-400 text-slate-600 mt-1">
                {language === 'hi'
                  ? 'प्रत्येक विषय, कठिनाई स्तर और प्रश्न पर बिताए गए समय का विवरण देखें।'
                  : 'Pinpoint strengths, difficulty accuracy, and per-question time from this test attempt.'}
              </p>
            </div>

            {/* 1. Topic Breakdown */}
            <div className="space-y-2.5">
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                {language === 'hi' ? 'विषयवार प्रदर्शन' : 'Topic Breakdown'}
              </h4>
              {topicAnalysis.map((item, idx) => (
                <div
                  key={idx}
                  className="p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h4 className="text-sm font-bold dark:text-white text-slate-900 tracking-tight">{item.topic}</h4>
                    <div className="flex items-center gap-2">
                      {item.timeSpent > 0 && (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full dark:bg-slate-800 bg-slate-100 text-slate-600 dark:text-slate-300 border dark:border-slate-700 border-slate-200">
                          {item.avgTime}s / Q
                        </span>
                      )}
                      {item.accuracy < 50 && (
                        <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30">
                          {language === 'hi' ? 'कमज़ोर क्षेत्र' : 'Needs Revision'}
                        </span>
                      )}
                      <span className={`text-xs font-black ${item.accuracy >= 70 ? 'text-emerald-400' : item.accuracy >= 50 ? 'text-amber-500 dark:text-amber-400' : 'text-red-500'}`}>
                        {item.accuracy}% Accuracy
                      </span>
                    </div>
                  </div>

                  {/* Progress bar */}
                  <div className="w-full h-2 dark:bg-slate-900 bg-slate-200 rounded-full overflow-hidden border dark:border-slate-700 border-slate-300">
                    <div
                      className={`h-full rounded-full transition-colors duration-700 ${
                        item.accuracy >= 70
                          ? 'bg-gradient-to-r from-emerald-500 to-emerald-400'
                          : item.accuracy >= 50
                          ? 'bg-gradient-to-r from-amber-400 to-yellow-500'
                          : 'bg-gradient-to-r from-red-500 to-rose-400'
                      }`}
                      style={{ width: `${item.accuracy}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between flex-wrap gap-x-3 gap-y-1 text-[11px] dark:text-slate-400 text-slate-600 font-medium">
                    <span>{item.correct} of {item.total} Solved Correctly</span>
                    <span>{item.incorrect} Incorrect • {item.unattempted} Skipped</span>
                  </div>
                  {item.accuracy < 60 && result?.chapter_id && (
                    <Link
                      to={`/syllabus?chapterId=${encodeURIComponent(result.chapter_id)}`}
                      className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl text-xs font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-500/25 hover:bg-indigo-100 dark:hover:bg-indigo-950/60 transition-colors"
                    >
                      <BookOpen size={14} />
                      {language === 'hi' ? 'सिलेबस ट्रैकर में रिवीजन खोलें' : 'Open chapter revision in Syllabus Tracker'}
                    </Link>
                  )}
                </div>
              ))}
              {topicAnalysis.length === 0 && (
                <div className="p-6 text-center text-xs dark:text-slate-400 text-slate-500 rounded-2xl dark:bg-[#1E293B]/85 bg-white border dark:border-slate-700/60 border-slate-200">
                  {solutions.length === 0 ? 'Topic analysis could not be loaded for this result.' : 'No topic tags are available for this attempt.'}
                </div>
              )}
            </div>

            {/* 2. Difficulty Breakdown */}
            {difficultyAnalysis.length > 0 && (
              <div className="space-y-2.5">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                  {language === 'hi' ? 'कठिनाई स्तर विश्लेषण' : 'Difficulty Breakdown'}
                </h4>
                <div className={`grid gap-2.5 ${difficultyAnalysis.length === 1 ? 'grid-cols-1' : difficultyAnalysis.length === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-3'}`}>
                  {difficultyAnalysis.map((diff) => (
                    <div
                      key={diff.difficulty}
                      className="p-3.5 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black dark:text-white text-slate-900">{diff.difficulty}</span>
                        <span className={`text-xs font-black ${diff.accuracy >= 70 ? 'text-emerald-500' : diff.accuracy >= 50 ? 'text-amber-500' : 'text-rose-500'}`}>
                          {diff.accuracy}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 dark:bg-slate-900 bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${diff.accuracy >= 70 ? 'bg-emerald-500' : diff.accuracy >= 50 ? 'bg-amber-500' : 'bg-rose-500'}`}
                          style={{ width: `${diff.accuracy}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between flex-wrap gap-x-2 gap-y-0.5 text-[11px] dark:text-slate-400 text-slate-600 font-medium">
                        <span>{diff.correct}/{diff.total} Correct</span>
                        <span>{diff.timeSpent > 0 ? `${diff.avgTime}s avg` : `${diff.incorrect} Wrong`}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 3. Per-Question Time Breakdown */}
            {questionTimingRows.length > 0 && (
              <div className="space-y-2.5">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                  {language === 'hi' ? 'प्रति प्रश्न समय विवरण' : 'Per-Question Time Breakdown'}
                </h4>
                <div className="rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 divide-y dark:divide-slate-800 divide-slate-100 overflow-hidden">
                  {questionTimingRows.map((row) => {
                    const maxTime = Math.max(1, ...questionTimingRows.map((r) => r.timeSpent));
                    const barWidth = row.timeSpent > 0 ? Math.max(6, Math.round((row.timeSpent / maxTime) * 100)) : 0;
                    return (
                      <button
                        key={row.index}
                        type="button"
                        onClick={() => {
                          setCurrentSolutionIndex(row.index);
                          setActiveTab('solutions');
                        }}
                        className="w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <span className={`w-7 h-7 rounded-lg flex items-center justify-center text-[11px] font-black shrink-0 ${
                            row.status.isCorrect
                              ? 'bg-emerald-500/20 text-emerald-500 border border-emerald-500/30'
                              : row.status.isIncorrect
                              ? 'bg-rose-500/20 text-rose-500 border border-rose-500/30'
                              : 'dark:bg-slate-800 bg-slate-100 text-slate-400 border dark:border-slate-700 border-slate-200'
                          }`}>
                            Q{row.index + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-xs font-bold dark:text-slate-200 text-slate-800 truncate">
                              <span className="truncate">{row.topic}</span>
                              <span className="text-[11px] font-semibold px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0">
                                {row.difficulty}
                              </span>
                            </div>
                            {row.timeSpent > 0 && (
                              <div className="mt-1 w-full max-w-[180px] h-1.5 rounded-full dark:bg-slate-800 bg-slate-200 overflow-hidden">
                                <div className="h-full rounded-full bg-indigo-500" style={{ width: `${barWidth}%` }} />
                              </div>
                            )}
                          </div>
                        </div>
                        <span className="text-xs font-black tabular-nums dark:text-slate-300 text-slate-700 shrink-0">
                          {row.timeSpent > 0 ? (row.timeSpent >= 60 ? `${Math.floor(row.timeSpent / 60)}m ${row.timeSpent % 60}s` : `${row.timeSpent}s`) : '—'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 4: COMPARE BENCHMARKS */}
        {/* ======================================================== */}
        {activeTab === 'compare' && (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 backdrop-blur-md">
              <h3 className="text-base font-extrabold dark:text-white text-slate-900 flex items-center gap-2">
                <Trophy size={18} className="text-amber-500" />
                <span>Peer Benchmarking & Rank Analysis</span>
              </h3>
              <p className="text-xs dark:text-slate-400 text-slate-600 mt-1">
                See how your speed, accuracy, and score compare with other aspirants.
              </p>
            </div>

            {loadingPeerStats ? (
              <div className="p-8 text-center">
                <LoadingSkeleton rows={3} />
              </div>
            ) : (() => {
              const totalAttempts = Number(peerStats?.total_attempts ?? 1);
              const hasEnoughPeers = totalAttempts >= 10;
              const sumSolutionTime = questionTimingRows.reduce((sum, r) => sum + r.timeSpent, 0);
              const timeSpent = Math.max(
                Number(result?.time_spent_seconds || 0),
                Number(scorecard?.time_spent_seconds || 0),
                sumSolutionTime
              );
              const divisor = totalQuestions > 0 ? totalQuestions : Math.max(1, solutions.length);
              const avgTimePerQuestion = timeSpent > 0 && divisor > 0 ? Math.round(timeSpent / divisor) : null;
              const userScore = score;
              const maxScoreVal = totalMarks || divisor;
              const targetCutoff = Number(result?.cutoff_marks) > 0
                ? Number(result.cutoff_marks)
                : Math.round(maxScoreVal * 0.6 * 100) / 100;
              const cutoffDiff = Math.round((userScore - targetCutoff) * 100) / 100;
              const avgScore = peerStats?.average_score;
              const scoreDiff = peerStats?.score_diff ?? 0;
              const percentile = peerStats?.percentile;
              const highestScore = peerStats?.highest_score;
              const accuracyPct = stats.attemptedCount > 0 ? Math.round((stats.correctCount / stats.attemptedCount) * 100) : 0;

              return (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                  {/* Card 1: Percentile OR Target Cutoff */}
                  <div className="p-3 sm:p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 text-center flex flex-col justify-between min-h-[110px]">
                    <div className="text-[11px] sm:text-xs uppercase font-bold dark:text-slate-400 text-slate-500">
                      {hasEnoughPeers ? 'Your Percentile' : 'Target Cutoff'}
                    </div>
                    <div className="text-lg sm:text-xl font-black dark:text-amber-400 text-amber-600 my-1">
                      {hasEnoughPeers && percentile !== undefined && percentile !== null
                        ? `${percentile}%`
                        : `${formatScore(targetCutoff)} / ${formatScore(maxScoreVal)}`}
                    </div>
                    <span className={`text-[11px] font-semibold ${hasEnoughPeers ? 'dark:text-indigo-400 text-indigo-600' : cutoffDiff >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                      {hasEnoughPeers
                        ? `Top ${Math.max(1, Math.round(100 - Number(percentile || 0)))}% (${formatCount(totalAttempts, 'attempt')})`
                        : cutoffDiff >= 0
                        ? `+${formatScore(cutoffDiff)} above cutoff`
                        : `${formatScore(Math.abs(cutoffDiff))} below cutoff`}
                    </span>
                  </div>

                  {/* Card 2: Average Score OR Accuracy Verdict */}
                  <div className="p-3 sm:p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 text-center flex flex-col justify-between min-h-[110px]">
                    <div className="text-[11px] sm:text-xs uppercase font-bold dark:text-slate-400 text-slate-500">
                      {hasEnoughPeers ? 'Average Score' : 'Accuracy'}
                    </div>
                    <div className="text-lg sm:text-xl font-black dark:text-white text-slate-900 my-1">
                      {hasEnoughPeers && avgScore !== undefined && avgScore !== null ? avgScore : `${accuracyPct}%`}
                    </div>
                    <span className={`text-[11px] font-semibold ${
                      hasEnoughPeers
                        ? (scoreDiff >= 0 ? 'text-emerald-500' : 'text-rose-500')
                        : (accuracyPct >= 75 ? 'text-emerald-500' : accuracyPct >= 50 ? 'text-amber-500' : 'text-rose-500')
                    }`}>
                      {hasEnoughPeers
                        ? `${scoreDiff >= 0 ? `+${scoreDiff}` : scoreDiff} vs Avg`
                        : (accuracyPct >= 75 ? 'High Precision' : accuracyPct >= 50 ? 'Good, keep improving' : 'Review Mistakes')}
                    </span>
                  </div>

                  {/* Card 3: Topper vs You OR Your Best */}
                  <div className="p-3 sm:p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 text-center flex flex-col justify-between min-h-[110px]">
                    <div className="text-[11px] sm:text-xs uppercase font-bold dark:text-slate-400 text-slate-500">
                      {hasEnoughPeers ? 'Topper vs You' : 'Your Score'}
                    </div>
                    <div className="text-lg sm:text-xl font-black text-amber-500 dark:text-amber-400 my-1">
                      {hasEnoughPeers && highestScore !== undefined && highestScore !== null ? (
                        <>{score} <span className="text-xs font-semibold text-slate-400">vs {highestScore}</span></>
                      ) : (
                        `${formatScore(userScore)} / ${formatScore(maxScoreVal)}`
                      )}
                    </div>
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                      {hasEnoughPeers && highestScore !== undefined && highestScore !== null
                        ? (score >= highestScore ? 'You are the Topper!' : `Diff: -${Math.max(0, highestScore - score)} marks`)
                        : `${siblingAttempts.length || 1} attempt(s) saved`}
                    </span>
                  </div>

                  {/* Card 4: Avg Time / Question */}
                  <div className="p-3 sm:p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 text-center flex flex-col justify-between min-h-[110px]">
                    <div className="text-[11px] sm:text-xs uppercase font-bold dark:text-slate-400 text-slate-500">Avg Time / Q</div>
                    <div className="text-xl sm:text-2xl font-black dark:text-white text-slate-900 my-1">
                      {avgTimePerQuestion !== null ? `${avgTimePerQuestion}s` : '—'}
                    </div>
                    <span className="text-[11px] font-semibold dark:text-slate-400 text-slate-500">
                      {avgTimePerQuestion === null
                        ? 'Timing unavailable'
                        : avgTimePerQuestion <= 35
                        ? 'Fast & Steady'
                        : avgTimePerQuestion <= 70
                        ? 'Optimal Pace'
                        : 'Moderate Pace'}
                    </span>
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </div>

      {/* Floating Action Toast Notification */}
      {toastMessage && (
        <aside
          aria-live="polite"
          className={`fixed bottom-20 sm:bottom-6 left-4 right-4 sm:left-auto sm:right-6 max-w-sm mx-auto sm:mx-0 z-50 px-4 py-3 rounded-2xl shadow-lg flex items-center gap-2.5 text-xs sm:text-sm font-bold border transition-colors ${
            toastMessage.type === 'warning'
              ? 'bg-amber-500 text-slate-950 border-amber-400'
              : 'bg-emerald-600 text-white border-emerald-400'
          }`}
        >
          {toastMessage.type === 'warning' ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}
          <span>{toastMessage.text}</span>
        </aside>
      )}

      {/* Floating Audio Walkman Controller */}
      {walkmanOpen && mistakeSolutions.length > 0 && (
        <aside
          aria-label="Audio Walkman"
          className="fixed bottom-4 left-3 right-3 sm:left-4 sm:right-4 max-w-md mx-auto z-50 p-3 sm:p-4 rounded-3xl dark:bg-slate-900/95 bg-white/95 backdrop-blur-md border dark:border-indigo-500/40 border-indigo-200 shadow-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 animate-in slide-in-from-bottom duration-300"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-500 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Headphones size={20} className={walkmanPlaying ? 'text-indigo-400' : ''} />
            </div>
            <div className="min-w-0">
              <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 block">
                {appLanguage === 'hi' ? 'ऑडियो वॉकमेन' : 'Mistakes Walkman'} ({walkmanIndex + 1}/{mistakeSolutions.length})
              </span>
              <strong className="text-xs sm:text-sm font-bold dark:text-white text-slate-900 truncate block">
                {walkmanPlaying ? (appLanguage === 'hi' ? 'गलतियां सुनाई जा रही हैं...' : 'Speaking mistake details...') : (appLanguage === 'hi' ? 'प्ले दबाएं' : 'Paused')}
              </strong>
            </div>
          </div>

          <div className="flex items-center justify-center sm:justify-end gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                const prev = Math.max(0, walkmanIndex - 1);
                setWalkmanIndex(prev);
                speakCurrentMistake(prev);
              }}
              disabled={walkmanIndex === 0}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full dark:bg-slate-800 bg-slate-100 flex items-center justify-center text-slate-600 dark:text-slate-300 disabled:opacity-30 cursor-pointer"
              aria-label="Previous mistake"
            >
              <ChevronLeft size={16} />
            </button>

            <button
              type="button"
              onClick={toggleWalkmanPlay}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-indigo-600 hover:bg-indigo-500 text-white flex items-center justify-center shadow-md cursor-pointer transition-transform active:scale-95"
              aria-label={walkmanPlaying ? 'Pause' : 'Play'}
            >
              {walkmanPlaying ? <Pause size={18} /> : <Play size={18} fill="currentColor" className="ml-0.5" />}
            </button>

            <button
              type="button"
              onClick={() => {
                const next = Math.min(mistakeSolutions.length - 1, walkmanIndex + 1);
                setWalkmanIndex(next);
                speakCurrentMistake(next);
              }}
              disabled={walkmanIndex >= mistakeSolutions.length - 1}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full dark:bg-slate-800 bg-slate-100 flex items-center justify-center text-slate-600 dark:text-slate-300 disabled:opacity-30 cursor-pointer"
              aria-label="Next mistake"
            >
              <ChevronRight size={16} />
            </button>

            <button
              type="button"
              onClick={closeWalkman}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full dark:bg-slate-800 bg-slate-100 flex items-center justify-center text-slate-500 dark:text-slate-300 hover:text-slate-800 dark:hover:text-white cursor-pointer ml-1"
              aria-label="Close Walkman"
            >
              <X size={15} />
            </button>
          </div>
        </aside>
      )}

      {/* Zyvra AI Guru Doubt Modal */}
      <ZyvraAiGuruModal
        isOpen={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        initialPrompt={aiPrompt}
        initialContext={aiContext}
        examTitle={result?.test_title}
        autoSend={Boolean(aiPrompt)}
        requestKey={aiRequestKey}
        questionPreview={aiQuestionPreview}
      />
    </div>
  );
}
