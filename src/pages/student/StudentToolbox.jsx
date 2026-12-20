import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Binary, Bookmark, BookOpen, Brain, Calculator, Calendar, CalendarDays,
  Clock, Clock3, Compass, Dices, Heart, Landmark, Lightbulb, ListChecks, LockKeyhole, MapPin, Search,
  Scale, Send, Shapes, Sigma, Sparkles, StickyNote, Target, Zap
} from 'lucide-react';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import useModalBack from '../../hooks/useModalBack';
import { lazyWithRetry } from '../../lib/lazyWithRetry';
import { useAuth } from '../../context/AuthContext';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import { supabase } from '../../lib/supabase';
import { normalizeAccessResult } from '../../lib/commerce';
import {
  TOOL_COIN_MODES,
  fetchServerToolUnlocks,
  getActiveToolUnlock,
  normalizeToolCoinConfig,
  spendCoinsForTool
} from '../../lib/toolCoins';
import { getFriendlyErrorMessage } from '../../lib/errors';
import useStudentToolboxData from '../../hooks/useStudentToolboxData';
import { recordStudyActivity } from '../../lib/streak';
import { scoreSearchItem } from '../../lib/smartSearch';

const CheckoutModal = lazyWithRetry(() => import('../../components/common/CheckoutModal'));
const SmartCalculator = lazyWithRetry(() => import('../../components/toolbox/math/SmartCalculator'));
const FractionConverter = lazyWithRetry(() => import('../../components/toolbox/math/FractionConverter'));
const SquaresCubes = lazyWithRetry(() => import('../../components/toolbox/math/SquaresCubes'));
const MathFormulaHub = lazyWithRetry(() => import('../../components/toolbox/math/MathFormulaHub'));
const UnitConverter = lazyWithRetry(() => import('../../components/toolbox/math/UnitConverter'));
const ProfitLossCalculator = lazyWithRetry(() => import('../../components/toolbox/math/ProfitLossCalculator'));
const InterestCalculator = lazyWithRetry(() => import('../../components/toolbox/math/InterestCalculator'));
const SpeedMathTricks = lazyWithRetry(() => import('../../components/toolbox/math/SpeedMathTricks'));
const AlphabetPositions = lazyWithRetry(() => import('../../components/toolbox/reasoning/AlphabetPositions'));
const BloodRelations = lazyWithRetry(() => import('../../components/toolbox/reasoning/BloodRelations'));
const DirectionCompass = lazyWithRetry(() => import('../../components/toolbox/reasoning/DirectionCompass'));
const DiceRules = lazyWithRetry(() => import('../../components/toolbox/reasoning/DiceRules'));
const ClockMirrorTool = lazyWithRetry(() => import('../../components/toolbox/reasoning/ClockMirrorTool'));
const CalendarDayTool = lazyWithRetry(() => import('../../components/toolbox/reasoning/CalendarDayTool'));
const ConstitutionArticles = lazyWithRetry(() => import('../../components/toolbox/gs/ConstitutionArticles'));
const IndiaGeoMap = lazyWithRetry(() => import('../../components/toolbox/gs/IndiaGeoMap'));
const GeneralStudiesVault = lazyWithRetry(() => import('../../components/toolbox/gs/GeneralStudiesVault'));
const NegativeMarkingSimulator = lazyWithRetry(() => import('../../components/toolbox/productivity/NegativeMarkingSimulator'));
const StickyNotes = lazyWithRetry(() => import('../../components/toolbox/productivity/StickyNotes'));
const PomodoroTimer = lazyWithRetry(() => import('../../components/toolbox/productivity/PomodoroTimer'));
const DailyTargets = lazyWithRetry(() => import('../../components/toolbox/productivity/DailyTargets'));
const ExamCountdown = lazyWithRetry(() => import('../../components/toolbox/productivity/ExamCountdown'));
const Flashcards = lazyWithRetry(() => import('../../components/toolbox/productivity/Flashcards'));
const MistakeNotebook = lazyWithRetry(() => import('../../components/toolbox/productivity/MistakeNotebook'));
const RevisionStudio = lazyWithRetry(() => import('../../components/toolbox/productivity/RevisionStudio'));
const ToolUnlockModal = lazyWithRetry(() => import('../../components/toolbox/ToolUnlockModal'));
const ZyvraAiGuruModal = lazyWithRetry(() => import('../../components/toolbox/ai/ZyvraAiGuruModal'));

const CATEGORY_CONFIG = [
  { id: 'math', titleKey: 'tbCategoryMath', subtitleKey: 'tbCategoryMathDesc', Icon: Calculator, color: 'gold' },
  { id: 'reasoning', titleKey: 'tbCategoryReasoning', subtitleKey: 'tbCategoryReasoningDesc', Icon: Brain, color: 'violet' },
  { id: 'productivity', titleKey: 'tbCategoryProductivity', subtitleKey: 'tbCategoryProductivityDesc', Icon: Clock3, color: 'green' },
  { id: 'general-studies', titleKey: 'tbCategoryGs', subtitleKey: 'tbCategoryGsDesc', Icon: BookOpen, color: 'blue' },
  { id: 'revision', titleKey: 'tbRevision', subtitleKey: 'tbRevisionDesc', Icon: Brain, color: 'violet' }
];

const CATEGORY_TOOLS = {
  math: [
    { id: 'calculator', titleKey: 'tbCalculator', subtitleKey: 'tbCalculatorDesc', Icon: Calculator, accessKey: null, isFree: true },
    { id: 'speed-math-tricks', titleKey: 'tbSpeedMath', subtitleKey: 'tbSpeedMathDesc', Icon: Zap, accessKey: 'math-shortcuts' },
    { id: 'geometry-formulas', titleKey: 'tbMathFormulas', subtitleKey: 'tbMathFormulasDesc', Icon: Shapes, accessKey: 'math-shortcuts' },
    { id: 'unit-converter', titleKey: 'tbUnitConverter', subtitleKey: 'tbUnitConverterDesc', Icon: Scale, accessKey: null, isFree: true }
  ],
  reasoning: [
    { id: 'clock-mirror', titleKey: 'tbClockMirror', subtitleKey: 'tbClockMirrorDesc', Icon: Clock, accessKey: 'formula-sheet' },
    { id: 'calendar-day', titleKey: 'tbCalendarDay', subtitleKey: 'tbCalendarDayDesc', Icon: Calendar, accessKey: 'formula-sheet' },
    { id: 'alphabet-positions', titleKey: 'tbAlphabet', subtitleKey: 'tbAlphabetDesc', Icon: Binary, accessKey: null, isFree: true },
    { id: 'blood-relations', titleKey: 'tbBlood', subtitleKey: 'tbBloodDesc', Icon: Brain, accessKey: 'formula-sheet' },
    { id: 'direction-compass', titleKey: 'tbDirectionTool', subtitleKey: 'tbDirectionDesc', Icon: Compass, accessKey: null, isFree: true },
    { id: 'dice-rules', titleKey: 'tbDice', subtitleKey: 'tbDiceDesc', Icon: Dices, accessKey: null, isFree: true },
    { id: 'reasoning-formulas', titleKey: 'tbReasoningFormulas', subtitleKey: 'tbReasoningFormulasDesc', Icon: Sigma, accessKey: 'formula-sheet' }
  ],
  productivity: [
    { id: 'risk-simulator', titleKey: 'tbRiskSimulator', subtitleKey: 'tbRiskSimulatorDesc', Icon: Target, accessKey: null, isFree: true },
    { id: 'pomodoro', titleKey: 'tbPomodoro', subtitleKey: 'tbPomodoroDesc', Icon: Clock3, accessKey: null, isFree: true },
    { id: 'sticky-notes', titleKey: 'tbStickyNotes', subtitleKey: 'tbStickyNotesDesc', Icon: StickyNote, accessKey: null, isFree: true },
    { id: 'daily-targets', titleKey: 'tbDailyTargets', subtitleKey: 'tbDailyTargetsDesc', Icon: ListChecks, accessKey: null, isFree: true },
    { id: 'exam-countdown', titleKey: 'tbExamCountdown', subtitleKey: 'tbExamCountdownDesc', Icon: CalendarDays, accessKey: null, isFree: true }
  ],
  'general-studies': [
    { id: 'gs-vault', titleKey: 'tbGsVault', subtitleKey: 'tbGsVaultDesc', Icon: BookOpen, accessKey: null, isFree: true },
    { id: 'geo-map-explorer', titleKey: 'tbGeoMap', subtitleKey: 'tbGeoMapDesc', Icon: MapPin, accessKey: 'polity-articles' },
    { id: 'constitution-articles', titleKey: 'tbConstitution', subtitleKey: 'tbConstitutionDesc', Icon: Landmark, accessKey: 'polity-articles' }
  ],
  revision: [
    { id: 'revision-studio', titleKey: 'tbRevisionStudio', subtitleKey: 'tbRevisionStudioDesc', Icon: Brain, accessKey: null, isFree: true },
    { id: 'flashcards', titleKey: 'tbFlashcards', subtitleKey: 'tbFlashcardsDesc', Icon: BookOpen, accessKey: 'flashcards', isFreemium: true },
    { id: 'mistake-notebook', titleKey: 'tbMistakeNotebook', subtitleKey: 'tbMistakeNotebookDesc', Icon: ListChecks, accessKey: 'mistake-notebook', isFreemium: true }
  ]
};

const getToolIconTint = (categoryId) => {
  switch (categoryId) {
    case 'math':
      return 'dark:bg-amber-500/15 bg-amber-50 text-amber-600 dark:text-amber-400 border border-amber-500/20';
    case 'reasoning':
      return 'dark:bg-purple-500/15 bg-purple-50 text-purple-600 dark:text-purple-400 border border-purple-500/20';
    case 'productivity':
      return 'dark:bg-sky-500/15 bg-sky-50 text-sky-600 dark:text-sky-400 border border-sky-500/20';
    case 'general-studies':
      return 'dark:bg-emerald-500/15 bg-emerald-50 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20';
    case 'revision':
      return 'dark:bg-rose-500/15 bg-rose-50 text-rose-600 dark:text-rose-400 border border-rose-500/20';
    default:
      return 'dark:bg-indigo-500/15 bg-indigo-50 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20';
  }
};

const POMODORO_DEFAULT = { mode: 'focus', remaining: 25 * 60, running: false, completed: 0, focusMinutes: 25, breakMinutes: 5 };
const readToolList = (key, userId) => {
  try {
    const value = JSON.parse(window.localStorage.getItem(`${key}:${userId || 'guest'}`) || '[]');
    return Array.isArray(value) ? value.filter((id) => typeof id === 'string') : [];
  } catch { return []; }
};

const AI_GURU_TOOL = { id: 'zyvra-ai-guru', titleKey: 'tbAiGuru', accessKey: null, isFree: true };

export default function StudentToolbox() {
  const { user, coinBalance, refreshAccount } = useAuth();
  const [perUseUnlockedIds, setPerUseUnlockedIds] = useState([]);
  const [coinUnlockBusy, setCoinUnlockBusy] = useState(false);
  const [coinUnlockError, setCoinUnlockError] = useState('');
  const { t, language } = useThemeLanguage();
  const tRef = useRef(t);
  tRef.current = t;
  const navigate = useNavigate();
  const [bookmarks, setBookmarks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [visibleTools, setVisibleTools] = useState({
    pomodoro: true,
    'math-shortcuts': true,
    'polity-articles': true,
    'formula-sheet': true,
    'clock-mirror': true,
    'calendar-day': true,
    'geo-map-explorer': true
  });
  const [toolPricing, setToolPricing] = useState({});
  const [comboPricing, setComboPricing] = useState({ price: 0, validity_days: 30 });
  const [fullPassPricing, setFullPassPricing] = useState({ price: 0, validity_days: 365, included_exam_ids: [], included_tool_ids: [], included_exam_titles: [] });
  const [toolAccess, setToolAccess] = useState({});
  const [serverToolUnlocks, setServerToolUnlocks] = useState(null);
  const [toolboxLoaded, setToolboxLoaded] = useState(false);
  const [accessError, setAccessError] = useState('');
  const [settingsUnavailable, setSettingsUnavailable] = useState(false);
  const [checkout, setCheckout] = useState(null);
  const [currentView, setCurrentView] = useState('main-menu');
  const [activeCategory, setActiveCategory] = useState(null);
  const [activeTool, setActiveTool] = useState(null);
  const [aiGuruOpen, setAiGuruOpen] = useState(false);
  const [aiGuruPrompt, setAiGuruPrompt] = useState('');
  const [aiGuruAutoSend, setAiGuruAutoSend] = useState(false);
  const [unlockTool, setUnlockTool] = useState(null);
  const [pomodoro, setPomodoro, pomodoroSyncState] = useStudentToolboxData('pomodoro', POMODORO_DEFAULT);
  const [userMistakes] = useStudentToolboxData('mistakes', []);
  const [calcTab, setCalcTab] = useState('scientific');
  const [toolSearch, setToolSearch] = useState('');
  const [favorites, setFavorites] = useState(() => readToolList('zyvra-toolbox-favorites', user?.id));
  const [recentTools, setRecentTools] = useState(() => readToolList('zyvra-toolbox-recents', user?.id));
  const [preferenceOwner, setPreferenceOwner] = useState(user?.id || 'guest');
  const searchText = toolSearch.trim().toLocaleLowerCase(language === 'hi' ? 'hi-IN' : 'en-IN');
  const allTools = Object.values(CATEGORY_TOOLS).flat();
  const matchesToolSearch = useCallback(
    (tool) => !searchText || scoreSearchItem(toolSearch, {
      title: t(tool.titleKey),
      subtitle: t(tool.subtitleKey),
      keywords: tool.id
    }).matched,
    [searchText, toolSearch, t]
  );
  const toggleFavorite = (id) => setFavorites((current) => current.includes(id) ? current.filter((item) => item !== id) : [id, ...current]);
  const categoryForTool = (toolId) => Object.entries(CATEGORY_TOOLS).find(([, items]) => items.some((item) => item.id === toolId))?.[0] || null;
  useEffect(() => {
    setFavorites(readToolList('zyvra-toolbox-favorites', user?.id));
    setRecentTools(readToolList('zyvra-toolbox-recents', user?.id));
    setPreferenceOwner(user?.id || 'guest');
  }, [user?.id]);
  useEffect(() => {
    if (preferenceOwner !== (user?.id || 'guest')) return;
    try {
      window.localStorage.setItem(`zyvra-toolbox-favorites:${user?.id || 'guest'}`, JSON.stringify(favorites));
      window.localStorage.setItem(`zyvra-toolbox-recents:${user?.id || 'guest'}`, JSON.stringify(recentTools));
    } catch { /* Keep the current session usable when storage is unavailable. */ }
  }, [favorites, recentTools, user?.id, preferenceOwner]);
  const todayDateStr = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const dueMistakesCount = userMistakes.filter((m) => !m.nextReview || m.nextReview <= todayDateStr).length;

  useEffect(() => {
    if (!pomodoro.running) return undefined;
    const timer = window.setInterval(() => setPomodoro((current) => {
      if (current.remaining > 1) return { ...current, remaining: current.remaining - 1 };
      const nextMode = current.mode === 'focus' ? 'break' : 'focus';
      return {
        ...current,
        mode: nextMode,
        remaining: (nextMode === 'focus' ? current.focusMinutes : current.breakMinutes) * 60,
        completed: current.completed + (current.mode === 'focus' ? 1 : 0)
      };
    }), 1000);
    return () => window.clearInterval(timer);
  }, [pomodoro.running, setPomodoro]);
  const refreshToolAccess = useCallback(async (pricing, comboEnabled) => {
    setAccessError('');
    if (!user?.id || !supabase) {
      setToolAccess({});
      setToolboxLoaded(true);
      return;
    }
    const premiumToolIds = Object.entries(pricing)
      .filter(([, value]) => value?.access_type === 'premium')
      .map(([id]) => id);
    const requests = [
      ['__full_pass', supabase.rpc('check_user_access', {
        p_user_id: user.id,
        p_item_type: 'full_pass',
        p_item_id: 'global'
      })],
      ...premiumToolIds.map((id) => [id, supabase.rpc('check_user_access', {
          p_user_id: user.id,
          p_item_type: 'tool',
          p_item_id: id
        })]),
      ...(comboEnabled ? [['__combo', supabase.rpc('check_user_access', {
        p_user_id: user.id,
        p_item_type: 'toolbox_combo',
        p_item_id: 'all-tools'
      })]] : [])
    ];
    const [results, unlocksMap] = await Promise.all([
      Promise.all(requests.map(async ([id, request]) => {
        try {
          const { data, error: accessError } = await request;
          if (accessError) throw accessError;
          return { id, allowed: normalizeAccessResult(data) };
        } catch (accessError) {
          return { id, allowed: false, error: accessError };
        }
      })),
      fetchServerToolUnlocks(supabase, user.id)
    ]);
    setToolAccess(Object.fromEntries(results.map(({ id, allowed }) => [id, allowed])));
    if (unlocksMap !== null) {
      setServerToolUnlocks(unlocksMap);
    }
    setToolboxLoaded(true);
    const failed = results.find((result) => result.error);
    if (failed) setAccessError(getFriendlyErrorMessage(failed.error, tRef.current('tbAccessError')));
  }, [user?.id]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError('');
      setToolboxLoaded(false);
      setToolAccess({});
      setAccessError('');
      setSettingsUnavailable(false);
      if (!supabase) {
          setError(tRef.current('tbNoSupabase'));
          setAccessError(tRef.current('tbPricingUnavailable'));
          setSettingsUnavailable(true);
          setToolboxLoaded(true);
          setLoading(false);
          return;
      }
      const userId = user?.id;
      const [bookmarkResult, settingsResult, examsResult] = await Promise.all([
          userId ? supabase.from('student_bookmarks').select('*').eq('user_id', userId) : Promise.resolve({ data: [], error: null }),
          supabase.from('platform_settings').select('*'),
          supabase.from('exams').select('id,title')
      ]);
      if (settingsResult.error) throw settingsResult.error;
      if (!active) return;
      if (bookmarkResult.error) {
          setError(getFriendlyErrorMessage(bookmarkResult.error, tRef.current('tbBookmarksLoadError')));
      } else {
          setBookmarks(bookmarkResult.data || []);
      }
      const sortedSettings = [...(settingsResult.data || [])].sort((a, b) => {
        const ta = a?.updated_at ? Date.parse(a.updated_at) : 0;
        const tb = b?.updated_at ? Date.parse(b.updated_at) : 0;
        return tb - ta;
      });
      const toolboxSetting = sortedSettings.find((item) => item?.setting_key === 'study_toolbox_config' || item?.key === 'study_toolbox_config');
      const rawTools = toolboxSetting?.setting_value ?? toolboxSetting?.value;
      const configuredTools = typeof rawTools === 'string' ? JSON.parse(rawTools) : rawTools;
      if (Array.isArray(configuredTools)) {
        setVisibleTools((current) => configuredTools.reduce((visibility, tool) => {
          if (tool?.id && Object.prototype.hasOwnProperty.call(visibility, tool.id)) {
            visibility[tool.id] = tool.enabled !== false;
          }
          return visibility;
        }, { ...current }));
      }
      const pricingSetting = sortedSettings.find((item) => item?.setting_key === 'toolbox_pricing' || item?.key === 'toolbox_pricing');
      const rawPricing = pricingSetting?.setting_value ?? pricingSetting?.value;
      const parsedPricing = typeof rawPricing === 'string' ? JSON.parse(rawPricing) : rawPricing;
      const savedToolPricing = parsedPricing?.tools && typeof parsedPricing.tools === 'object' ? parsedPricing.tools : {};
      const legacyToolPricing = Array.isArray(configuredTools)
        ? Object.fromEntries(configuredTools.filter((tool) => tool?.id).map((tool) => [tool.id, tool]))
        : {};
      const pricingTools = { ...legacyToolPricing, ...savedToolPricing };
      const safePricing = Object.fromEntries(Object.entries(pricingTools).map(([id, value]) => [id, {
        // AdminTools stores access as "paid" while the student checkout uses
        // "premium". Normalize both forms so admin pricing actually locks
        // and unlocks the matching student tools.
        access_type: ['premium', 'paid'].includes(String(value?.access_type || value?.accessType || '').toLowerCase()) ? 'premium' : 'free',
        price: Math.max(0, Number(value?.price) || 0),
        validity_days: Math.max(1, Number(value?.validity_days) || 30),
        coinUnlock: normalizeToolCoinConfig(value?.coinUnlock)
      }]));
      const safeCombo = {
        price: Math.max(0, Number(parsedPricing?.combo?.price) || 0),
        validity_days: Math.max(1, Number(parsedPricing?.combo?.validity_days) || 30)
      };
      const passSetting = (settingsResult.data || []).find((item) => item?.setting_key === 'full_pass_config' || item?.key === 'full_pass_config');
      const rawPass = passSetting?.setting_value ?? passSetting?.value;
      const parsedPass = typeof rawPass === 'string' ? JSON.parse(rawPass) : rawPass;
      const safePass = {
        price: Math.max(0, Number(parsedPass?.price) || 0),
        validity_days: Math.min(3650, Math.max(1, Number(parsedPass?.validity_days) || 365)),
        included_exam_ids: Array.isArray(parsedPass?.included_exam_ids) ? parsedPass.included_exam_ids : [],
        included_tool_ids: Array.isArray(parsedPass?.included_tool_ids) ? parsedPass.included_tool_ids : [],
        included_exam_titles: (examsResult.data || []).filter((exam) => (parsedPass?.included_exam_ids || []).includes(exam.id)).map((exam) => exam.title),
        included_tool_titles: (configuredTools || []).filter((tool) => (parsedPass?.included_tool_ids || []).includes(tool.id)).map((tool) => tool.name || tool.title).filter(Boolean)
      };
      setToolPricing(safePricing);
      setComboPricing(safeCombo);
      setFullPassPricing(safePass);
      setSettingsUnavailable(false);
      await refreshToolAccess(safePricing, safeCombo.price > 0);
      setLoading(false);
    };
    load().catch((loadError) => {
      if (active) {
        setError(getFriendlyErrorMessage(loadError, tRef.current('tbLoadError')));
        setAccessError(getFriendlyErrorMessage(loadError, tRef.current('tbPricingUnavailable')));
        setSettingsUnavailable(true);
        setToolboxLoaded(true);
        setLoading(false);
      }
    });
    return () => { active = false; };
  }, [user?.id, refreshToolAccess]);

  useEffect(() => {
    const hasPremiumTools = Object.values(toolPricing).some((config) => config?.access_type === 'premium');
    if (!user?.id || !toolboxLoaded || !hasPremiumTools) return undefined;
    const interval = window.setInterval(() => {
      refreshToolAccess(toolPricing, comboPricing.price > 0).catch((accessLoadError) => {
        setAccessError(getFriendlyErrorMessage(accessLoadError, t('tbAccessError')));
      });
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [user?.id, toolboxLoaded, toolPricing, comboPricing.price, t, refreshToolAccess]);

  const savedBookmarks = bookmarks;

  const getToolConfig = (tool) => toolPricing[tool.id] || (tool.accessKey ? toolPricing[tool.accessKey] : null) || {};
  const isToolLocked = (tool) => {
    if (tool.isFree || !tool.accessKey) return false;
    if (settingsUnavailable) return true;
    if (!toolboxLoaded) return false;
    const specificConfig = toolPricing[tool.id];
    const accessKey = specificConfig ? tool.id : tool.accessKey;
    const isPaid = getToolConfig(tool).access_type === 'premium';
    const hasAccess = Boolean(toolAccess[accessKey] || toolAccess[tool.id] || toolAccess[tool.accessKey] || toolAccess.__combo || toolAccess.__full_pass);
    const serverExpiry = serverToolUnlocks ? Number(serverToolUnlocks[tool.id] || 0) : 0;
    const hasCoin24hUnlock = serverToolUnlocks !== null
      ? serverExpiry > Date.now()
      : Boolean(getActiveToolUnlock(user?.id, tool.id));
    const hasPerUseUnlock = perUseUnlockedIds.includes(tool.id);
    return isPaid && !hasAccess && !hasCoin24hUnlock && !hasPerUseUnlock;
  };
  const isToolVisible = (tool) => !tool.accessKey || visibleTools[tool.accessKey] !== false;
  const openTool = (tool) => {
    void recordStudyActivity(supabase, user?.id, 'toolbox_practice');
    const categoryId = categoryForTool(tool.id);
    if (categoryId) setActiveCategory(categoryId);
    setRecentTools((current) => [tool.id, ...current.filter((id) => id !== tool.id)].slice(0, 6));
    if (!toolboxLoaded && tool.accessKey) {
      setActiveTool(tool.id);
      setCurrentView('active-tool');
      return;
    }
    // Freemium tools (Mistake Notebook, Flashcards) are openable by all students (up to free limits)
    if (tool.isFreemium) {
      setActiveTool(tool.id);
      setCurrentView('active-tool');
      return;
    }
    if (isToolLocked(tool)) {
      setUnlockTool(tool);
      return;
    }
    setActiveTool(tool.id);
    setCurrentView('active-tool');
  };
  const openAiGuru = (prompt = '', autoSend = Boolean(prompt)) => {
    void recordStudyActivity(supabase, user?.id, 'toolbox_practice');
    setAiGuruPrompt(prompt);
    setAiGuruAutoSend(autoSend);
    setAiGuruOpen(true);
  };
  const goBack = () => {
    setActiveTool(null);
    setCurrentView('main-menu');
  };
  useModalBack(Boolean(activeTool), goBack, 'toolbox-tool');
  const handleUnlockTool = (toolId, price) => {
    const tool = Object.values(CATEGORY_TOOLS).flat().find((item) => item.id === toolId);
    if (!tool) {
      setError(t('tbLoadError'));
      return;
    }
    const specificConfig = toolPricing[tool.id];
    const itemId = specificConfig ? tool.id : tool.accessKey;
    const config = toolPricing[itemId];
    if (config?.price > 0 && Number(config.price) === Number(price)) {
      setCheckout({
        itemType: 'tool',
        itemId,
        itemTitle: `${t('toolboxTitle')}: ${t(tool.titleKey)}`,
        tier: `${config.validity_days} ${t('tbDays')}`,
        basePrice: config.price
      });
    } else {
      setError(t('tbPriceChanged'));
    }
  };
  const openComboCheckout = () => {
    if (comboPricing.price > 0) {
      setCheckout({
        itemType: 'toolbox_combo',
        itemId: 'all-tools',
        itemTitle: `${t('toolboxTitle')}: ${t('tbUnlockAllTools')}`,
        tier: `${comboPricing.validity_days} ${t('tbDays')}`,
        basePrice: comboPricing.price
      });
    }
  };

  const currentCategory = CATEGORY_CONFIG.find((category) => category.id === activeCategory);
  const currentTool = allTools.find((tool) => tool.id === activeTool)
    || (CATEGORY_TOOLS[activeCategory] || []).find((tool) => tool.id === activeTool)
    || (activeTool === AI_GURU_TOOL.id ? AI_GURU_TOOL : null);
  const currentCategoryTitle = currentCategory ? t(currentCategory.titleKey) : '';
  const currentToolTitle = currentTool ? t(currentTool.titleKey) : '';
  const visibleCategories = useMemo(
    () => CATEGORY_CONFIG.filter((category) => (CATEGORY_TOOLS[category.id] || []).some((tool) => !tool.accessKey || visibleTools[tool.accessKey] !== false)),
    [visibleTools]
  );
  const filteredTools = useMemo(() => {
    const pool = searchText
      ? allTools
      : (activeCategory ? (CATEGORY_TOOLS[activeCategory] || []) : allTools);
    return pool.filter((tool) => (!tool.accessKey || visibleTools[tool.accessKey] !== false) && matchesToolSearch(tool));
  }, [searchText, allTools, activeCategory, visibleTools, matchesToolSearch]);
  const searchResultCount = filteredTools.length;

  const renderReasoningHub = () => (
    <section className="space-y-4">
      <div>
        <div className="text-[11px] uppercase font-bold text-indigo-500 dark:text-indigo-400 tracking-wider">{t('tbReasoningEyebrow')}</div>
        <h2 className="text-base font-black dark:text-white text-slate-900">{t('tbReasoningTitle')}</h2>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <article className="p-4 rounded-2xl dark:bg-slate-800 bg-slate-50 border dark:border-slate-700/60 border-slate-200 space-y-1 text-sm">
          <strong className="block text-amber-500 font-extrabold">{t('tbSyllogism')}</strong>
          <span className="block dark:text-slate-300 text-slate-700">{t('tbSyllogism1')}</span>
          <span className="block dark:text-slate-300 text-slate-700">{t('tbSyllogism2')}</span>
          <span className="block dark:text-slate-300 text-slate-700">{t('tbSyllogism3')}</span>
          <span className="block dark:text-slate-300 text-slate-700">{t('tbSyllogism4')}</span>
        </article>
        <article className="p-4 rounded-2xl dark:bg-slate-800 bg-slate-50 border dark:border-slate-700/60 border-slate-200 space-y-1 text-sm">
          <strong className="block text-amber-500 font-extrabold">{t('tbClock')}</strong>
          <span className="block dark:text-slate-300 text-slate-700">{t('tbClockFormula')}</span>
        </article>
        <article className="p-4 rounded-2xl dark:bg-slate-800 bg-slate-50 border dark:border-slate-700/60 border-slate-200 space-y-1 text-sm sm:col-span-2">
          <strong className="block text-amber-500 font-extrabold">{t('tbCalendar')}</strong>
          <span className="block dark:text-slate-300 text-slate-700">{t('tbOddDays')}</span>
          <span className="block dark:text-slate-300 text-slate-700">{t('tbLeapYear')}</span>
          <span className="block dark:text-slate-300 text-slate-700">{t('tbCalendarCentury')}</span>
        </article>
      </div>
    </section>
  );

  const renderBookmarks = () => (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-[11px] uppercase font-bold text-amber-500 tracking-wider">
            {t('savedForLater').toLocaleUpperCase(language === 'hi' ? 'hi-IN' : 'en-US')}
          </div>
          <h2 className="text-base font-black dark:text-white text-slate-900">{t('savedBookmarks')}</h2>
        </div>
        <span className="px-2.5 py-1 rounded-full text-xs font-black dark:bg-indigo-500/20 bg-indigo-100 dark:text-indigo-300 text-indigo-800">
          {bookmarks.length} {t('saved')}
        </span>
      </div>

      {loading ? (
        <p className="text-xs dark:text-slate-400 text-slate-600 font-medium">{t('loadingBookmarks')}</p>
      ) : !savedBookmarks.length ? (
        <div className="p-6 rounded-2xl dark:bg-slate-800 bg-slate-50 border dark:border-slate-700/60 border-slate-200 text-center space-y-2">
          <Bookmark size={24} className="mx-auto text-amber-500 opacity-60" />
          <strong className="block text-sm dark:text-white text-slate-900">{t('tbBookmarksEmptyTitle')}</strong>
          <span className="text-xs dark:text-slate-400 text-slate-600 block">{t('bookmarkHint')}</span>
        </div>
      ) : (
        <div className="divide-y dark:divide-slate-700/40 divide-slate-200 rounded-2xl dark:bg-slate-800 bg-white border dark:border-slate-700/60 border-slate-200 overflow-hidden">
          {savedBookmarks.map((bookmark) => {
            const title = bookmark.title || (bookmark.question_id ? t('question') : bookmark.chapter_id ? t('chapter') : t('saved'));
            const destination = bookmark.chapter_id ? `/chapter/${bookmark.chapter_id}` : '/tests';
            return (
              <button
                type="button"
                className="w-full p-3.5 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700/40 transition-colors text-left min-h-[48px]"
                key={bookmark.id || `${bookmark.user_id}-${bookmark.item_id || bookmark.resource_id || bookmark.chapter_id || bookmark.question_id}`}
                onClick={() => navigate(destination)}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Bookmark size={16} className="text-amber-500 shrink-0" />
                  <div className="min-w-0">
                    <strong className="block text-xs sm:text-sm font-bold dark:text-white text-slate-900 truncate">{title}</strong>
                    <small className="text-[11px] dark:text-emerald-300/70 text-slate-500">
                      {bookmark.question_id ? t('question') : bookmark.resource_id ? t('studyResource') : t('chapter')}
                    </small>
                  </div>
                </div>
                <BookOpen size={16} className="text-slate-400 dark:text-emerald-400/60 shrink-0" />
              </button>
            );
          })}
        </div>
      )}
    </section>
  );

  const renderActiveTool = () => {
    if (activeTool === 'speed-math-tricks') return <SpeedMathTricks />;
    if (activeTool === 'calculator') {
      const calcTabs = [
        { id: 'scientific', label: language === 'hi' ? 'कैलकुलेटर' : 'Calculator' },
        { id: 'fraction', label: language === 'hi' ? 'भिन्न और %' : 'Fraction & %' },
        { id: 'squares', label: language === 'hi' ? 'वर्ग / घन' : 'Squares & Cubes' },
        { id: 'profit-loss', label: language === 'hi' ? 'लाभ और हानि' : 'Profit & Loss' },
        { id: 'interest', label: language === 'hi' ? 'ब्याज (SI / CI)' : 'SI / CI Interest' }
      ];
      return (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5 p-1.5 rounded-2xl dark:bg-slate-900 bg-slate-100 border dark:border-slate-800 border-slate-200" role="tablist">
            {calcTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={calcTab === tab.id}
                onClick={() => setCalcTab(tab.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors min-h-[44px] ${
                  calcTab === tab.id
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {calcTab === 'scientific' && <SmartCalculator />}
          {calcTab === 'fraction' && <FractionConverter />}
          {calcTab === 'squares' && <SquaresCubes />}
          {calcTab === 'profit-loss' && <ProfitLossCalculator />}
          {calcTab === 'interest' && <InterestCalculator />}
        </div>
      );
    }
    if (activeTool === 'fraction-converter') return <FractionConverter />;
    if (activeTool === 'powers-roots') return <SquaresCubes />;
    if (activeTool === 'geometry-formulas') return <MathFormulaHub />;
    if (activeTool === 'unit-converter') return <UnitConverter />;
    if (activeTool === 'profit-loss') return <ProfitLossCalculator />;
    if (activeTool === 'interest-calculator') return <InterestCalculator />;
    if (activeTool === 'clock-mirror') return <ClockMirrorTool />;
    if (activeTool === 'calendar-day') return <CalendarDayTool />;
    if (activeTool === 'alphabet-positions') return <AlphabetPositions />;
    if (activeTool === 'blood-relations') return <BloodRelations />;
    if (activeTool === 'direction-compass') return <DirectionCompass />;
    if (activeTool === 'dice-rules') return <DiceRules />;
    if (activeTool === 'risk-simulator') return <NegativeMarkingSimulator />;
    if (activeTool === 'gs-vault') return <GeneralStudiesVault />;
    if (activeTool === 'geo-map-explorer') return <IndiaGeoMap />;
    if (activeTool === 'constitution-articles') return <ConstitutionArticles />;
    if (activeTool === 'unit-converter') return <UnitConverter />;
    if (activeTool === 'sticky-notes') return <StickyNotes />;
    if (activeTool === 'daily-targets') return <DailyTargets />;
    if (activeTool === 'exam-countdown') return <ExamCountdown />;
    if (activeTool === 'revision-studio') return <RevisionStudio />;
    if (activeTool === 'flashcards') return <Flashcards isPremium={!isToolLocked(currentTool)} onUnlock={() => setUnlockTool(currentTool)} />;
    if (activeTool === 'mistake-notebook') return <MistakeNotebook isPremium={!isToolLocked(currentTool)} onUnlock={() => setUnlockTool(currentTool)} />;
    if (activeTool === 'reasoning-formulas') return renderReasoningHub();
    if (activeTool === 'saved-bookmarks') return renderBookmarks();
    if (activeTool === 'pomodoro') return <PomodoroTimer
      mode={pomodoro.mode}
      remaining={pomodoro.remaining}
      running={pomodoro.running}
      completed={pomodoro.completed}
      focusMinutes={pomodoro.focusMinutes}
      breakMinutes={pomodoro.breakMinutes}
      syncState={pomodoroSyncState}
      onToggle={() => setPomodoro((current) => ({ ...current, running: !current.running }))}
      onReset={() => setPomodoro((current) => ({ ...current, running: false, remaining: (current.mode === 'focus' ? current.focusMinutes : current.breakMinutes) * 60 }))}
      onSelectMode={(mode) => setPomodoro((current) => ({ ...current, mode, running: false, remaining: (mode === 'focus' ? current.focusMinutes : current.breakMinutes) * 60 }))}
      onApplyTimes={(focusMinutes, breakMinutes) => setPomodoro((current) => ({
        ...current,
        focusMinutes,
        breakMinutes,
        remaining: (current.mode === 'focus' ? focusMinutes : breakMinutes) * 60
      }))}
    />;
    return null;
  };

  return (
    <div className="w-full max-w-4xl min-w-0 mx-auto space-y-4 sm:space-y-6 pb-12 text-slate-900 dark:text-slate-100">
      {/* Top Header / Breadcrumb */}
      {currentView === 'active-tool' ? (
        <div className="flex items-center justify-between gap-2.5 p-3 rounded-2xl dark:bg-slate-900 bg-white shadow-xs border dark:border-slate-800 border-slate-200 min-w-0">
          <button
            type="button"
            onClick={goBack}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl dark:bg-slate-800 bg-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 dark:text-slate-200 text-slate-800 text-xs font-bold transition-colors min-h-[44px] shrink-0"
          >
            <ArrowLeft size={16} />
            <span>{language === 'hi' ? 'टूलबॉक्स पर वापस' : 'Back to Tools'}</span>
          </button>
          <div className="text-xs sm:text-sm font-bold dark:text-white text-slate-900 truncate text-right min-w-0 flex-1">
            {currentToolTitle || currentCategoryTitle}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* 2. Search Bar */}
          <div className="relative">
            <label className="flex min-h-[44px] sm:min-h-[46px] items-center gap-2.5 rounded-2xl border dark:border-slate-800 border-slate-200 dark:bg-slate-900 bg-white px-3.5 sm:px-4 shadow-xs transition-colors focus-within:border-indigo-500">
              <Search size={17} className="shrink-0 text-slate-400 dark:text-slate-500" />
              <input
                id="toolbox-search"
                name="toolSearch"
                type="search"
                value={toolSearch}
                onChange={(event) => setToolSearch(event.target.value)}
                placeholder={language === 'hi' ? 'टूल्स खोजें...' : 'Search tools...'}
                aria-label={t('tbSearchTools')}
                className="min-w-0 flex-1 min-h-[44px] bg-transparent py-2.5 text-xs sm:text-sm font-medium outline-none placeholder:text-slate-400 dark:placeholder:text-slate-500 dark:text-white text-slate-900"
              />
              {toolSearch && (
                <button
                  type="button"
                  onClick={() => setToolSearch('')}
                  className="text-xs font-bold text-indigo-600 dark:text-indigo-400 min-h-[44px] min-w-[44px] px-2 inline-flex items-center justify-center hover:underline"
                >
                  {language === 'hi' ? 'हटाएं' : 'Clear'}
                </button>
              )}
            </label>
          </div>

          {/* 3. Category Chips Row with Right-Edge Scroll Fade */}
          <div className="relative -mx-1 px-1">
            <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar py-0.5 pb-1 pr-12 scroll-smooth">
              <button
                type="button"
                onClick={() => setActiveCategory(null)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-colors flex items-center gap-1.5 min-h-[44px] ${
                  activeCategory === null
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'dark:bg-slate-900 bg-white border dark:border-slate-800 border-slate-200 dark:text-slate-300 text-slate-700 hover:border-indigo-400'
                }`}
              >
                <span>{language === 'hi' ? 'सभी टूल्स' : 'All Tools'} · {allTools.filter(isToolVisible).length}</span>
              </button>
              {visibleCategories.map(({ id, titleKey, Icon }) => {
                const isSelected = activeCategory === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveCategory(isSelected ? null : id)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-colors flex items-center gap-1.5 min-h-[44px] ${
                      isSelected
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'dark:bg-slate-900 bg-white border dark:border-slate-800 border-slate-200 dark:text-slate-300 text-slate-700 hover:border-indigo-400'
                    }`}
                  >
                    <Icon size={13} className={isSelected ? 'text-white' : 'text-slate-400 dark:text-slate-400'} />
                    <span>{t(titleKey)}</span>
                  </button>
                );
              })}
            </div>
            <div className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-slate-50 dark:from-[#0B1120] to-transparent" aria-hidden="true" />
          </div>

          {/* 4. Featured Card — Zyvra AI Guru (Minimalist Light/Dark) */}
          {!searchText && (
            <div className="relative overflow-hidden rounded-2xl bg-white dark:bg-[#0F172A] p-4 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-xs ring-1 ring-indigo-500/10 dark:ring-indigo-400/15 space-y-3.5">
              {/* Header: Icon + Title + Free Pill */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200/80 dark:border-indigo-500/25 flex items-center justify-center shrink-0">
                    <Sparkles size={18} className="text-indigo-600 dark:text-indigo-400" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base font-black tracking-tight text-slate-900 dark:text-white leading-tight">
                      Zyvra AI Guru
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-medium truncate mt-0.5">
                      {language === 'hi' ? 'तुरंत स्टेप-बाय-स्टेप समाधान' : 'Instant step-by-step doubt solver'}
                    </p>
                  </div>
                </div>
                <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-500/10 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 shrink-0">
                  {language === 'hi' ? 'मुफ़्त' : 'Free'}
                </span>
              </div>

              {/* Input-like action bar */}
              <button
                type="button"
                onClick={() => openAiGuru('')}
                className="w-full min-h-[46px] flex items-center justify-between px-3.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100/80 dark:bg-slate-900/90 dark:hover:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 text-left transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Search size={15} className="text-slate-400 dark:text-slate-500 shrink-0" />
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-medium truncate">
                    {language === 'hi' ? 'कोई सवाल पूछें...' : 'Ask a question...'}
                  </span>
                </div>
                <span className="w-8 h-8 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white flex items-center justify-center shrink-0 shadow-xs transition-colors">
                  <Send size={13} className="translate-x-[0.5px]" />
                </span>
              </button>

              {/* Quick suggestion chips */}
              <div className="flex items-center gap-2 flex-wrap">
                {(() => {
                  const p1 = language === 'hi' ? 'प्रकाश संश्लेषण क्या है?' : 'Explain Photosynthesis';
                  const p2 = language === 'hi' ? '×11 की शॉर्टकट ट्रिक' : '×11 multiplication trick';
                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => openAiGuru(p1)}
                        className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl bg-slate-50 hover:bg-indigo-50/70 dark:bg-slate-800/60 dark:hover:bg-slate-800 border border-slate-200/90 dark:border-slate-700/70 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
                      >
                        <Lightbulb size={14} className="text-amber-500 dark:text-amber-400 shrink-0" />
                        <span>{p1}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openAiGuru(p2)}
                        className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl bg-slate-50 hover:bg-indigo-50/70 dark:bg-slate-800/60 dark:hover:bg-slate-800 border border-slate-200/90 dark:border-slate-700/70 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
                      >
                        <Zap size={14} className="text-indigo-500 dark:text-indigo-400 shrink-0" />
                        <span>{p2}</span>
                      </button>
                    </>
                  );
                })()}
              </div>
            </div>
          )}

          {/* Feedback / Alerts */}
          {accessError && (
            <div className="p-3 rounded-2xl dark:bg-rose-950/40 bg-rose-50 border dark:border-rose-500/30 border-rose-200 text-rose-600 dark:text-rose-300 text-xs font-bold flex items-center gap-2">
              <LockKeyhole size={15} className="shrink-0" />
              <span>{accessError}</span>
            </div>
          )}
          {error && (
            <div className="p-3 rounded-2xl dark:bg-rose-950/40 bg-rose-50 border dark:border-rose-500/30 border-rose-200 text-rose-600 dark:text-rose-300 text-xs font-bold">
              {error}
            </div>
          )}

          {/* 5. Section Header */}
          <div className="flex items-center justify-between pt-1">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              {searchText
                ? (language === 'hi' ? 'खोज परिणाम' : 'Search Results')
                : (activeCategory ? currentCategoryTitle : (language === 'hi' ? 'सभी टूल्स' : 'All Tools'))}
            </h2>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {searchResultCount} {language === 'hi' ? 'टूल्स' : 'tools'}
            </span>
          </div>

          {/* 6. Grid — 2 columns on mobile (no cramped mid-word clipping), 3 columns on sm+ */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3.5">
            {filteredTools.map((tool, index) => {
                const locked = isToolLocked(tool);
                const Icon = tool.Icon;
                const isFav = favorites.includes(tool.id);
                const categoryId = categoryForTool(tool.id);
                const isMobileOrphan = filteredTools.length % 2 === 1 && index === filteredTools.length - 1;

                return (
                  <div
                    key={tool.id}
                    data-tool-id={tool.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => openTool(tool)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openTool(tool);
                      }
                    }}
                    className={`toolbox-tool-card group relative flex flex-col justify-between rounded-2xl border dark:border-slate-800 border-slate-200/90 dark:bg-slate-900 bg-white p-3 sm:p-3.5 hover:border-indigo-500/50 hover:shadow-md transition-colors cursor-pointer active:scale-[0.98] select-none min-h-[116px] sm:min-h-[126px] ${
                      isMobileOrphan ? 'col-span-2 sm:col-span-1' : ''
                    }`}
                  >
                    <div>
                      {/* Soft tinted icon tile (~36px) */}
                      <div className="relative inline-block">
                        <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${getToolIconTint(categoryId)}`}>
                          <Icon size={18} />
                        </div>
                        {tool.id === 'mistake-notebook' && dueMistakesCount > 0 && (
                          <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-white dark:ring-slate-900" />
                        )}
                      </div>

                      {/* Title (bold, max 2 lines) */}
                      <h3 className="mt-2.5 text-xs sm:text-sm font-bold dark:text-white text-slate-900 line-clamp-2 leading-snug">
                        {t(tool.titleKey)}
                      </h3>
                    </div>

                    {/* Bottom row: Crisp single-line status/price badge + 44x44 Heart */}
                    <div className="flex items-center justify-between gap-2 mt-auto pt-2.5">
                      {(!toolboxLoaded && !tool.isFree && tool.accessKey) ? (
                        <span className="inline-block h-5 w-12 rounded-md bg-slate-200 dark:bg-slate-800 animate-pulse" aria-hidden="true" />
                      ) : locked ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/12 dark:bg-amber-500/20 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-[11px] font-bold tabular-nums whitespace-nowrap shrink-0">
                          <LockKeyhole size={10} className="shrink-0" />
                          <span>₹{getToolConfig(tool).price ?? 49}</span>
                        </span>
                      ) : (fullPassPricing?.included_tool_ids?.includes(tool.accessKey || tool.id) || getToolConfig(tool)?.access_type === 'premium') ? (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/12 dark:bg-amber-500/20 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-[11px] font-bold whitespace-nowrap shrink-0">
                          Pro
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/12 dark:bg-emerald-500/20 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold whitespace-nowrap shrink-0">
                          {language === 'hi' ? 'मुफ़्त' : 'Free'}
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavorite(tool.id);
                        }}
                        onKeyDown={(e) => e.stopPropagation()}
                        aria-label={isFav ? t('tbRemoveFavorite') : t('tbAddFavorite')}
                        className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center -mr-2 -my-2 rounded-full text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 dark:text-slate-400 dark:hover:text-rose-400 transition-all active:scale-[0.98] shrink-0"
                      >
                        <Heart
                          size={16}
                          className={isFav ? 'fill-rose-500 text-rose-500' : ''}
                        />
                      </button>
                    </div>
                  </div>
                );
              })}

            {filteredTools.length === 0 && (
              <div className="col-span-full rounded-2xl border border-dashed dark:border-slate-800 border-slate-300 p-8 text-center text-sm text-slate-500">
                {t('tbNoSearchResults')}
              </div>
            )}
          </div>
        </div>
      )}

        {/* ======================================================== */}
        {/* VIEW 3: ACTIVE TOOL (Full Interactive Screen) */}
        {/* ======================================================== */}
        {currentView === 'active-tool' && currentTool && (
          <div className="space-y-4">
            {!toolboxLoaded ? (
              <div className="p-8 text-center text-xs dark:text-slate-400 text-slate-600 font-bold">
                Checking tool permissions...
              </div>
            ) : isToolLocked(currentTool) ? (
              <Suspense fallback={<LoadingSkeleton variant="card" />}>
                <ToolUnlockModal
                  title={currentToolTitle}
                  price={getToolConfig(currentTool).price}
                  validityDays={getToolConfig(currentTool).validity_days}
                  comboPrice={comboPricing.price}
                  comboValidityDays={comboPricing.validity_days}
                  coinConfig={normalizeToolCoinConfig(getToolConfig(currentTool).coinUnlock)}
                  coinBalance={coinBalance}
                  coinBusy={coinUnlockBusy}
                  coinError={coinUnlockError}
                  onUnlockWithCoins={async (mode, cost) => {
                    setCoinUnlockError('');
                    setCoinUnlockBusy(true);
                    const res = await spendCoinsForTool({
                      supabase,
                      userId: user?.id,
                      currentBalance: coinBalance,
                      toolId: currentTool.id,
                      toolName: currentToolTitle,
                      cost,
                      mode
                    });
                    setCoinUnlockBusy(false);
                    if (!res.success) {
                      setCoinUnlockError(res.error || 'Could not unlock with coins.');
                      return;
                    }
                    if (mode === TOOL_COIN_MODES.PER_USE) {
                      setPerUseUnlockedIds((prev) => [...new Set([...prev, currentTool.id])]);
                    } else if (res.expiresAt) {
                      setServerToolUnlocks((prev) => (prev ? { ...prev, [currentTool.id]: res.expiresAt } : { [currentTool.id]: res.expiresAt }));
                    }
                    if (refreshAccount) void refreshAccount();
                  }}
                  onBuy={() => handleUnlockTool(currentTool.id, getToolConfig(currentTool).price)}
                  onBuyCombo={openComboCheckout}
                  onClose={goBack}
                />
              </Suspense>
            ) : (
              <div className="rounded-3xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 p-3.5 sm:p-5 min-w-0 overflow-hidden">
                <Suspense fallback={<LoadingSkeleton variant="card" />}>
                  {renderActiveTool()}
                </Suspense>
              </div>
            )}
          </div>
        )}

        {/* Zyvra AI Guru Overlay Modal */}
        {aiGuruOpen && (
          <Suspense fallback={null}>
            <ZyvraAiGuruModal
              isOpen={aiGuruOpen}
              onClose={() => {
                setAiGuruOpen(false);
                setAiGuruPrompt('');
                setAiGuruAutoSend(false);
              }}
              initialPrompt={aiGuruPrompt}
              autoSend={aiGuruAutoSend}
              requestKey={aiGuruPrompt ? `toolbox:${aiGuruPrompt}` : ''}
            />
          </Suspense>
        )}

        {/* Unlock Modal & Checkout Modal */}
        {checkout && (
          <Suspense fallback={null}>
            <CheckoutModal
              {...checkout}
              onClose={() => setCheckout(null)}
              onCompleted={() => refreshToolAccess(toolPricing, comboPricing.price > 0).catch((accessError) => setError(accessError.message || t('tbPurchaseVerifyError')))}
            />
          </Suspense>
        )}

        {unlockTool && (
          <Suspense fallback={null}>
            <ToolUnlockModal
              title={t(unlockTool.titleKey)}
              price={getToolConfig(unlockTool).price}
              validityDays={getToolConfig(unlockTool).validity_days}
              comboPrice={comboPricing.price}
              comboValidityDays={comboPricing.validity_days}
              coinConfig={normalizeToolCoinConfig(getToolConfig(unlockTool).coinUnlock)}
              coinBalance={coinBalance}
              coinBusy={coinUnlockBusy}
              coinError={coinUnlockError}
              onUnlockWithCoins={async (mode, cost) => {
                setCoinUnlockError('');
                setCoinUnlockBusy(true);
                const res = await spendCoinsForTool({
                  supabase,
                  userId: user?.id,
                  currentBalance: coinBalance,
                  toolId: unlockTool.id,
                  toolName: t(unlockTool.titleKey),
                  cost,
                  mode
                });
                setCoinUnlockBusy(false);
                if (!res.success) {
                  setCoinUnlockError(res.error || 'Could not unlock with coins.');
                  return;
                }
                if (mode === TOOL_COIN_MODES.PER_USE) {
                  setPerUseUnlockedIds((prev) => [...new Set([...prev, unlockTool.id])]);
                } else if (res.expiresAt) {
                  setServerToolUnlocks((prev) => (prev ? { ...prev, [unlockTool.id]: res.expiresAt } : { [unlockTool.id]: res.expiresAt }));
                }
                if (refreshAccount) void refreshAccount();
                const unlocked = unlockTool;
                setUnlockTool(null);
                setActiveTool(unlocked.id);
              }}
              onBuy={() => {
                const selectedTool = unlockTool;
                setUnlockTool(null);
                handleUnlockTool(selectedTool.id, getToolConfig(selectedTool).price);
              }}
              onBuyCombo={() => {
                setUnlockTool(null);
                openComboCheckout();
              }}
              onClose={() => { setCoinUnlockError(''); setUnlockTool(null); }}
            />
          </Suspense>
        )}
      </div>
  );
}
