import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Binary, Bookmark, BookOpen, Brain, Calculator, Calendar, CalendarDays, ChevronRight,
  Clock, Clock3, Compass, Dices, Heart, Landmark, ListChecks, LockKeyhole, MapPin, Search,
  Scale, Shapes, Sigma, Sparkles, StickyNote, Target, Wrench, Zap
} from 'lucide-react';
import CheckoutModal from '../../components/common/CheckoutModal';
import useModalBack from '../../hooks/useModalBack';
import SmartCalculator from '../../components/toolbox/math/SmartCalculator';
import FractionConverter from '../../components/toolbox/math/FractionConverter';
import SquaresCubes from '../../components/toolbox/math/SquaresCubes';
import MathFormulaHub from '../../components/toolbox/math/MathFormulaHub';
import UnitConverter from '../../components/toolbox/math/UnitConverter';
import ProfitLossCalculator from '../../components/toolbox/math/ProfitLossCalculator';
import InterestCalculator from '../../components/toolbox/math/InterestCalculator';
import SpeedMathTricks from '../../components/toolbox/math/SpeedMathTricks';
import AlphabetPositions from '../../components/toolbox/reasoning/AlphabetPositions';
import BloodRelations from '../../components/toolbox/reasoning/BloodRelations';
import DirectionCompass from '../../components/toolbox/reasoning/DirectionCompass';
import DiceRules from '../../components/toolbox/reasoning/DiceRules';
import ClockMirrorTool from '../../components/toolbox/reasoning/ClockMirrorTool';
import CalendarDayTool from '../../components/toolbox/reasoning/CalendarDayTool';
import ConstitutionArticles from '../../components/toolbox/gs/ConstitutionArticles';
import IndiaGeoMap from '../../components/toolbox/gs/IndiaGeoMap';
import NegativeMarkingSimulator from '../../components/toolbox/productivity/NegativeMarkingSimulator';
import StickyNotes from '../../components/toolbox/productivity/StickyNotes';
import PomodoroTimer from '../../components/toolbox/productivity/PomodoroTimer';
import DailyTargets from '../../components/toolbox/productivity/DailyTargets';
import ExamCountdown from '../../components/toolbox/productivity/ExamCountdown';
import Flashcards from '../../components/toolbox/productivity/Flashcards';
import MistakeNotebook from '../../components/toolbox/productivity/MistakeNotebook';
import ToolUnlockModal from '../../components/toolbox/ToolUnlockModal';
import ZyvraAiGuruModal from '../../components/toolbox/ai/ZyvraAiGuruModal';
import { useAuth } from '../../context/AuthContext';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import { supabase } from '../../lib/supabase';
import { normalizeAccessResult } from '../../lib/commerce';
import { getFriendlyErrorMessage } from '../../lib/errors';
import useStudentToolboxData from '../../hooks/useStudentToolboxData';
import { recordStudyActivity } from '../../lib/streak';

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
    { id: 'geo-map-explorer', titleKey: 'tbGeoMap', subtitleKey: 'tbGeoMapDesc', Icon: MapPin, accessKey: 'polity-articles' },
    { id: 'constitution-articles', titleKey: 'tbConstitution', subtitleKey: 'tbConstitutionDesc', Icon: Landmark, accessKey: 'polity-articles' }
  ],
  revision: [
    { id: 'flashcards', titleKey: 'tbFlashcards', subtitleKey: 'tbFlashcardsDesc', Icon: BookOpen, accessKey: 'flashcards', isFreemium: true },
    { id: 'mistake-notebook', titleKey: 'tbMistakeNotebook', subtitleKey: 'tbMistakeNotebookDesc', Icon: ListChecks, accessKey: 'mistake-notebook', isFreemium: true }
  ]
};

const POMODORO_DEFAULT = { mode: 'focus', remaining: 25 * 60, running: false, completed: 0, focusMinutes: 25, breakMinutes: 5 };
const readToolList = (key, userId) => {
  try {
    const value = JSON.parse(window.localStorage.getItem(`${key}:${userId || 'guest'}`) || '[]');
    return Array.isArray(value) ? value.filter((id) => typeof id === 'string') : [];
  } catch { return []; }
};

export default function StudentToolbox() {
  const { user } = useAuth();
  const { t, language } = useThemeLanguage();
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
  const [toolboxLoaded, setToolboxLoaded] = useState(false);
  const [accessError, setAccessError] = useState('');
  const [settingsUnavailable, setSettingsUnavailable] = useState(false);
  const [checkout, setCheckout] = useState(null);
  const [currentView, setCurrentView] = useState('main-menu');
  const [activeCategory, setActiveCategory] = useState(null);
  const [activeTool, setActiveTool] = useState(null);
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
  const matchesToolSearch = (tool) => !searchText || `${t(tool.titleKey)} ${t(tool.subtitleKey)} ${tool.id}`.toLocaleLowerCase(language === 'hi' ? 'hi-IN' : 'en-IN').includes(searchText);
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
    const results = await Promise.all(requests.map(async ([id, request]) => {
      try {
        const { data, error: accessError } = await request;
        if (accessError) throw accessError;
        return { id, allowed: normalizeAccessResult(data) };
      } catch (accessError) {
        return { id, allowed: false, error: accessError };
      }
    }));
    setToolAccess(Object.fromEntries(results.map(({ id, allowed }) => [id, allowed])));
    setToolboxLoaded(true);
    const failed = results.find((result) => result.error);
    if (failed) setAccessError(getFriendlyErrorMessage(failed.error, t('tbAccessError')));
  }, [user?.id, t]);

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
          setError(t('tbNoSupabase'));
          setAccessError(t('tbPricingUnavailable'));
          setSettingsUnavailable(true);
          setToolboxLoaded(true);
          setLoading(false);
          return;
      }
      const [bookmarkResult, settingsResult, examsResult] = await Promise.all([
          user ? supabase.from('student_bookmarks').select('*').eq('user_id', user.id) : Promise.resolve({ data: [], error: null }),
          supabase.from('platform_settings').select('*'),
          supabase.from('exams').select('id,title')
      ]);
      if (settingsResult.error) throw settingsResult.error;
      if (!active) return;
      if (bookmarkResult.error) {
          setError(getFriendlyErrorMessage(bookmarkResult.error, t('tbBookmarksLoadError')));
      } else {
          setBookmarks(bookmarkResult.data || []);
      }
      const toolboxSetting = (settingsResult.data || []).find((item) => item?.setting_key === 'study_toolbox_config' || item?.key === 'study_toolbox_config');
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
      const pricingSetting = (settingsResult.data || []).find((item) => item?.setting_key === 'toolbox_pricing' || item?.key === 'toolbox_pricing');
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
        validity_days: Math.max(1, Number(value?.validity_days) || 30)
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
        setError(getFriendlyErrorMessage(loadError, t('tbLoadError')));
        setAccessError(getFriendlyErrorMessage(loadError, t('tbPricingUnavailable')));
        setSettingsUnavailable(true);
        setToolboxLoaded(true);
        setLoading(false);
      }
    });
    return () => { active = false; };
  }, [user, t, refreshToolAccess]);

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
    return isPaid && !hasAccess;
  };
  const isToolVisible = (tool) => !tool.accessKey || visibleTools[tool.accessKey] !== false;
  const openCategory = (categoryId) => {
    setActiveCategory(categoryId);
  };
  const openTool = (tool) => {
    recordStudyActivity(supabase, user?.id, 'toolbox_practice');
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
  const openFullPassCheckout = () => {
    const hasIncludedItems = fullPassPricing.included_exam_ids.length + fullPassPricing.included_tool_ids.length > 0;
    if (fullPassPricing.price > 0 && hasIncludedItems && !toolAccess.__full_pass) {
      setCheckout({
        itemType: 'full_pass',
        itemId: 'global',
        itemTitle: 'Zyvra Full Pass',
        tier: `${fullPassPricing.validity_days} ${t('tbDays')}`,
        basePrice: fullPassPricing.price
      });
    }
  };

  const AI_GURU_TOOL = { id: 'zyvra-ai-guru', titleKey: 'tbAiGuru', accessKey: null, isFree: true };
  const currentCategory = CATEGORY_CONFIG.find((category) => category.id === activeCategory);
  const currentTool = allTools.find((tool) => tool.id === activeTool)
    || (CATEGORY_TOOLS[activeCategory] || []).find((tool) => tool.id === activeTool)
    || (activeTool === AI_GURU_TOOL.id ? AI_GURU_TOOL : null);
  const currentCategoryTitle = currentCategory ? t(currentCategory.titleKey) : '';
  const currentToolTitle = currentTool ? t(currentTool.titleKey) : '';
  const visibleCategories = CATEGORY_CONFIG.filter((category) => (CATEGORY_TOOLS[category.id] || []).some(isToolVisible));
  const activeToolPool = searchText
    ? allTools
    : (activeCategory ? (CATEGORY_TOOLS[activeCategory] || []) : allTools);
  const searchResultCount = activeToolPool
    .filter((tool) => isToolVisible(tool) && matchesToolSearch(tool))
    .length;

  const renderReasoningHub = () => (
    <section className="space-y-4">
      <div>
        <div className="text-[10px] uppercase font-bold text-indigo-500 dark:text-indigo-400 tracking-wider">{t('tbReasoningEyebrow')}</div>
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
          <div className="text-[10px] uppercase font-bold text-amber-500 tracking-wider">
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
                    <small className="text-[10px] dark:text-emerald-300/70 text-slate-500">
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
                className={`px-3 py-2 rounded-xl text-xs font-bold transition-colors min-h-[40px] ${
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
    if (activeTool === 'zyvra-ai-guru') return <ZyvraAiGuruModal isOpen={true} onClose={goBack} />;
    if (activeTool === 'risk-simulator') return <NegativeMarkingSimulator />;
    if (activeTool === 'geo-map-explorer') return <IndiaGeoMap />;
    if (activeTool === 'constitution-articles') return <ConstitutionArticles />;
    if (activeTool === 'unit-converter') return <UnitConverter />;
    if (activeTool === 'sticky-notes') return <StickyNotes />;
    if (activeTool === 'daily-targets') return <DailyTargets />;
    if (activeTool === 'exam-countdown') return <ExamCountdown />;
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
    <div className="w-full max-w-4xl min-w-0 mx-auto space-y-4 sm:space-y-6 pb-6 text-slate-900 dark:text-slate-100">
      {/* Top Header / Breadcrumb */}
        {currentView === 'active-tool' ? (
          <div className="flex items-center justify-between gap-2.5 p-3 rounded-2xl dark:bg-slate-900 bg-white shadow-xs border dark:border-slate-800 border-slate-200 min-w-0">
            <button
              type="button"
              onClick={goBack}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl dark:bg-slate-800 bg-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 dark:text-slate-200 text-slate-800 text-xs font-bold transition-colors min-h-[40px] shrink-0"
            >
              <ArrowLeft size={16} />
              <span>{language === 'hi' ? 'टूलबॉक्स पर वापस' : 'Back to Tools'}</span>
            </button>
            <div className="text-xs sm:text-sm font-bold dark:text-white text-slate-900 truncate text-right min-w-0 flex-1">
              {currentToolTitle || currentCategoryTitle}
            </div>
          </div>
        ) : (
          /* Main Hero Banner */
          <div className="rounded-3xl dark:bg-slate-900/90 bg-white border dark:border-slate-800 border-slate-200/80 p-4 sm:p-5 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-500">
                    <Wrench size={14} className="text-indigo-600 dark:text-indigo-400" />
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                    {language === 'hi' ? 'ज़ीव्रा स्टडी सूट' : 'Zyvra Study Suite'}
                  </span>
                </div>
                <h1 className="text-xl sm:text-2xl font-bold dark:text-white text-slate-900 tracking-tight">
                  {language === 'hi' ? 'अध्ययन टूलबॉक्स' : 'Study Toolbox'}
                </h1>
                <p className="text-xs dark:text-slate-400 text-slate-600 font-medium">
                  {language === 'hi'
                    ? 'परीक्षा में सफलता हेतु स्मार्ट टूल्स, कैलकुलेटर, संविधान वॉल्ट और रिवीजन टूल्स'
                    : 'Smart utilities, calculators & quick reference tools for exam success'}
                </p>
              </div>

              <div className="flex flex-row flex-wrap sm:flex-col sm:items-end gap-1.5">
                {fullPassPricing.price > 0 && fullPassPricing.included_exam_ids.length + fullPassPricing.included_tool_ids.length > 0 && !toolAccess.__full_pass && (
                  <div className="flex flex-col items-start sm:items-end gap-1">
                    <button
                      type="button"
                      onClick={openFullPassCheckout}
                      className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs shadow-xs transition-transform active:scale-95 inline-flex items-center gap-1.5"
                    >
                      <Sparkles size={13} className="text-slate-950 shrink-0" />
                      <span>{language === 'hi' ? 'फुल पास' : 'Full Pass'} · ₹{fullPassPricing.price}</span>
                    </button>
                    <span className="text-[10px] font-medium dark:text-slate-400 text-slate-500">
                      {language === 'hi' ? 'शामिल:' : 'Includes'} {fullPassPricing.included_exam_titles.slice(0, 3).join(', ') || (language === 'hi' ? 'कोई परीक्षा नहीं' : 'no exams')}{fullPassPricing.included_exam_titles.length > 3 ? ` +${fullPassPricing.included_exam_titles.length - 3}` : ''}{fullPassPricing.included_tool_titles.length ? ` · ${fullPassPricing.included_tool_titles.slice(0, 2).join(', ')}${fullPassPricing.included_tool_titles.length > 2 ? ` +${fullPassPricing.included_tool_titles.length - 2}` : ''}` : ''}
                    </span>
                  </div>
                )}
                {toolAccess.__full_pass && (
                  <span className="px-3 py-1.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 text-[10px] font-bold">
                    {language === 'hi' ? 'फुल पास सक्रिय' : 'Full Pass active'}
                  </span>
                )}
                {comboPricing.price > 0 && !toolAccess.__combo && !toolAccess.__full_pass && (
                  <button
                    type="button"
                    onClick={openComboCheckout}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs border dark:border-slate-700 border-slate-200 transition-transform active:scale-95 inline-flex items-center gap-1.5"
                  >
                    <Zap size={13} className="text-amber-500 shrink-0" />
                    <span>{language === 'hi' ? 'केवल टूलबॉक्स' : 'Toolbox only'} · ₹{comboPricing.price}</span>
                  </button>
                )}
              </div>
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

        {/* ======================================================== */}
        {/* VIEW: MAIN DASHBOARD (Unified Segmented Modern Layout) */}
        {/* ======================================================== */}
        {currentView !== 'active-tool' && (
          <div className="space-y-4">
            {/* Zyvra AI Guru Spotlight Banner */}
            <div className="rounded-2xl p-4 bg-gradient-to-r from-indigo-500/10 via-purple-500/10 to-amber-500/10 border border-indigo-500/20 dark:border-indigo-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white flex items-center justify-center text-lg shrink-0 shadow-sm">
                  ✨
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                      {language === 'hi' ? 'स्मार्ट एआई मेंटर' : 'Smart AI Mentor'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-400/20 text-amber-700 dark:text-amber-300 border border-amber-400/30">
                      Instant Help
                    </span>
                  </div>
                  <strong className="block text-sm font-bold dark:text-white text-slate-900 truncate">
                    Zyvra AI Guru
                  </strong>
                  <p className="text-xs dark:text-slate-400 text-slate-600 truncate">
                    {language === 'hi'
                      ? 'डाउट समाधान, गणित ट्रिक्स व सूत्र स्पष्टीकरण'
                      : 'Instant exam doubt solving, formulas & conceptual clarity'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openTool({ id: 'zyvra-ai-guru', titleKey: 'tbAiGuru', accessKey: null, isFree: true })}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs transition-colors shrink-0 flex items-center justify-center gap-1.5 min-h-[44px] shadow-xs"
              >
                <Sparkles size={14} />
                <span>{language === 'hi' ? 'सवाल पूछें' : 'Ask AI Guru'}</span>
              </button>
            </div>

            {/* Today's Revision Workout Bar (Spaced Repetition due count) */}
            {dueMistakesCount > 0 && !searchText && (
              <div className="rounded-2xl p-3.5 bg-rose-500/10 border border-rose-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-rose-500 text-white flex items-center justify-center text-base shrink-0">
                    ⚡
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                      {language === 'hi' ? 'आज का दोहराव सत्र' : "Today's Revision"}
                    </span>
                    <strong className="block text-xs sm:text-sm font-bold dark:text-white text-slate-900 truncate">
                      {language === 'hi'
                        ? `आज दोहराने के लिए ${dueMistakesCount} गलतियां पेंडिंग हैं`
                        : `${dueMistakesCount} ${dueMistakesCount === 1 ? 'error needs' : 'errors need'} spaced review today`}
                    </strong>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const tool = allTools.find((t) => t.id === 'mistake-notebook');
                    if (tool) openTool(tool);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs shrink-0 transition-colors flex items-center justify-center gap-1.5"
                >
                  <span>⚡ {language === 'hi' ? 'दोहराव शुरू करें' : 'Start Recap'}</span>
                </button>
              </div>
            )}

            {/* Minimalist Search Bar */}
            <div className="relative">
              <label className="flex min-h-11 items-center gap-2 rounded-2xl border dark:border-slate-800 border-slate-200 dark:bg-slate-900 bg-white px-3.5 shadow-xs">
                <Search size={16} className="shrink-0 text-slate-400 dark:text-slate-500" />
                <input
                  type="search"
                  value={toolSearch}
                  onChange={(event) => setToolSearch(event.target.value)}
                  placeholder={t('tbSearchTools')}
                  aria-label={t('tbSearchTools')}
                  className="min-w-0 flex-1 bg-transparent py-2.5 text-xs sm:text-sm font-medium outline-none placeholder:text-slate-400 dark:placeholder:text-slate-500 dark:text-white text-slate-900"
                />
                {toolSearch && (
                  <button
                    type="button"
                    onClick={() => setToolSearch('')}
                    className="min-h-8 px-2 text-xs font-bold text-indigo-500 hover:text-indigo-400"
                  >
                    {t('tbClearSearch')}
                  </button>
                )}
              </label>
            </div>

            {/* Segmented Category Filter Pills with right-edge scroll fade */}
            <div className="relative">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 pr-8">
              <button
                type="button"
                onClick={() => setActiveCategory(null)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 min-h-[38px] ${
                  activeCategory === null
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'dark:bg-slate-900 bg-white border dark:border-slate-800 border-slate-200 dark:text-slate-300 text-slate-700 hover:border-indigo-400'
                }`}
              >
                <span>{language === 'hi' ? 'सभी टूल्स' : 'All Tools'}</span>
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${activeCategory === null ? 'bg-white/20 text-white' : 'dark:bg-slate-800 bg-slate-100 text-slate-500'}`}>
                  {allTools.filter(isToolVisible).length}
                </span>
              </button>
              {visibleCategories.map(({ id, titleKey, Icon }) => {
                const isSelected = activeCategory === id;
                const count = (CATEGORY_TOOLS[id] || []).filter(isToolVisible).length;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveCategory(isSelected ? null : id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 min-h-[38px] ${
                      isSelected
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'dark:bg-slate-900 bg-white border dark:border-slate-800 border-slate-200 dark:text-slate-300 text-slate-700 hover:border-indigo-400'
                    }`}
                  >
                    <Icon size={14} />
                    <span>{t(titleKey)}</span>
                    <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${isSelected ? 'bg-white/20 text-white' : 'dark:bg-slate-800 bg-slate-100 text-slate-500'}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
              </div>
              <div className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-slate-50 dark:from-[#0B1120] to-transparent" aria-hidden="true" />
            </div>

            {/* Unified Flat Tool Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {activeToolPool
                .filter((tool) => isToolVisible(tool) && matchesToolSearch(tool))
                .map((tool) => {
                  const locked = isToolLocked(tool);
                  const Icon = tool.Icon;
                  const isFav = favorites.includes(tool.id);

                  return (
                    <div
                      key={tool.id}
                      data-tool-id={tool.id}
                      className="toolbox-tool-card group rounded-2xl border dark:border-slate-800/80 border-slate-200/90 dark:bg-slate-900/60 bg-white hover:border-indigo-500/40 hover:shadow-xs transition-all p-3.5 flex flex-col justify-between"
                    >
                      <div>
                        {/* Top Bar: Icon + Status Badge + Favorite */}
                        <div className="flex items-center justify-between gap-2">
                          <div className="w-9 h-9 rounded-xl dark:bg-indigo-500/10 bg-indigo-50 border dark:border-indigo-500/20 border-indigo-200 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                            <Icon size={18} />
                          </div>
                          <div className="flex items-center gap-1.5">
                            {locked ? (
                              <span className="px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/30 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                                🔒 ₹{getToolConfig(tool).price ?? 49}
                              </span>
                            ) : tool.isFreemium ? (
                              <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[10px] font-bold">
                                {language === 'hi' ? 'सीमित मुफ़्त' : 'Freemium'}
                              </span>
                            ) : (fullPassPricing?.included_tool_ids?.includes(tool.accessKey || tool.id) || getToolConfig(tool)?.access_type === 'premium') ? (
                              <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                                {language === 'hi' ? 'पास' : 'Pass'}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold">
                                {language === 'hi' ? 'मुफ़्त' : 'Free'}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => toggleFavorite(tool.id)}
                              aria-label={isFav ? t('tbRemoveFavorite') : t('tbAddFavorite')}
                              className="w-11 h-11 min-w-[44px] min-h-[44px] shrink-0 rounded-xl flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            >
                              <Heart
                                size={18}
                                className={isFav ? 'fill-rose-500 text-rose-500' : 'text-slate-400 dark:text-slate-500'}
                              />
                            </button>
                          </div>
                        </div>

                        {/* Title & Description */}
                        <div className="mt-2.5 space-y-0.5">
                          <h3 className="text-sm font-bold dark:text-white text-slate-900 truncate">
                            {t(tool.titleKey)}
                          </h3>
                          <p className="text-xs dark:text-slate-400 text-slate-500 line-clamp-2 leading-relaxed">
                            {t(tool.subtitleKey)}
                          </p>
                        </div>
                      </div>

                      {/* Action Button */}
                      <button
                        type="button"
                        onClick={() => openTool(tool)}
                        className="mt-3.5 w-full py-2.5 px-3 min-h-[44px] rounded-xl dark:bg-slate-800/80 bg-slate-100 hover:bg-indigo-600 hover:text-white dark:hover:bg-indigo-600 dark:hover:text-white dark:text-slate-200 text-slate-700 text-xs font-bold transition-all flex items-center justify-between"
                      >
                        <span>
                          {isToolLocked(tool)
                            ? (language === 'hi' ? `अनलॉक ₹${getToolConfig(tool)?.price || 29}` : `Unlock ₹${getToolConfig(tool)?.price || 29}`)
                            : (language === 'hi' ? 'टूल खोलें' : 'Open Tool')}
                        </span>
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  );
                })}
              {activeToolPool.filter((tool) => isToolVisible(tool) && matchesToolSearch(tool)).length === 0 && (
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
              <ToolUnlockModal
                title={currentToolTitle}
                price={getToolConfig(currentTool).price}
                validityDays={getToolConfig(currentTool).validity_days}
                comboPrice={comboPricing.price}
                comboValidityDays={comboPricing.validity_days}
                onBuy={() => handleUnlockTool(currentTool.id, getToolConfig(currentTool).price)}
                onBuyCombo={openComboCheckout}
                onClose={goBack}
              />
            ) : (
              <div className="rounded-3xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 p-3.5 sm:p-5 min-w-0 overflow-hidden">
                {renderActiveTool()}
              </div>
            )}
          </div>
        )}

        {/* Unlock Modal & Checkout Modal */}
        {checkout && (
          <CheckoutModal
            {...checkout}
            onClose={() => setCheckout(null)}
            onCompleted={() => refreshToolAccess(toolPricing, comboPricing.price > 0).catch((accessError) => setError(accessError.message || t('tbPurchaseVerifyError')))}
          />
        )}

        {unlockTool && (
          <ToolUnlockModal
            title={t(unlockTool.titleKey)}
            price={getToolConfig(unlockTool).price}
            validityDays={getToolConfig(unlockTool).validity_days}
            comboPrice={comboPricing.price}
            comboValidityDays={comboPricing.validity_days}
            onBuy={() => {
              const selectedTool = unlockTool;
              setUnlockTool(null);
              handleUnlockTool(selectedTool.id, getToolConfig(selectedTool).price);
            }}
            onBuyCombo={() => {
              setUnlockTool(null);
              openComboCheckout();
            }}
            onClose={() => setUnlockTool(null)}
          />
        )}
      </div>
  );
}
