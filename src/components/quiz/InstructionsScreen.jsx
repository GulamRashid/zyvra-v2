import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  Clock3,
  Grid3X3,
  Info,
  ListChecks,
  LoaderCircle,
  Play,
  RotateCcw,
  Target
} from 'lucide-react';
import ThemeToggle from '../common/ThemeToggle';

export default function InstructionsScreen({
  test,
  returnTo,
  language,
  changeLanguage,
  isMistakesMode,
  isMiniTest,
  effectiveCount,
  getPatternLabel,
  FormattedInstructions,
  PaletteLegend,
  declared,
  setDeclared,
  startingTest,
  onStartTest,
  error,
  syncBannersNode
}) {
  const [step, setStep] = useState(1);
  const isHi = language === 'hi';
  const durationMins = isMistakesMode ? effectiveCount : (test?.duration_minutes || 60);
  const maxMarks = (effectiveCount * (test?.positive_marks || 1)).toFixed(0);
  const showOptionENotice =
    Number(test?.mandatory_option_e_penalty) > 0 &&
    (String(test?.pattern || '').toLowerCase().includes('bpsc') || String(test?.pattern || '').includes('5'));

  // 1-STEP COMPACT START SCREEN FOR MINI-TESTS (10-20 Qs)
  if (isMiniTest && !isMistakesMode) {
    return (
      <main className="quiz-instructions-screen">
        <header className="instructions-header">
          <Link to={returnTo} replace className="quiz-brand">
            <img src="/logo-192.png" alt="Zyvra" className="w-8 h-8 rounded-xl object-contain shadow-sm" />
            <span>ZYVRA<span>MINI-TEST</span></span>
          </Link>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link to={returnTo} replace className="button button-outline text-xs min-h-[44px] inline-flex items-center">
              <ArrowLeft size={14} /> {isHi ? 'बाहर निकलें' : 'Exit'}
            </Link>
          </div>
        </header>

        {syncBannersNode}

        <div className="w-full max-w-2xl mx-auto px-4 py-6 sm:py-10">
          <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 sm:p-8 shadow-xl space-y-6">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="pattern-pill text-xs">{getPatternLabel(test?.pattern)}</span>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20">
                  {isHi ? 'त्वरित अभ्यास टेस्ट' : 'Chapter Mini-Test'}
                </span>
              </div>
              <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white leading-snug">
                {test?.title}
              </h1>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block">
                  {isHi ? 'प्रश्न' : 'Questions'}
                </span>
                <strong className="text-lg font-black text-slate-900 dark:text-white">{effectiveCount}</strong>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block">
                  {isHi ? 'समय' : 'Duration'}
                </span>
                <strong className="text-lg font-black text-slate-900 dark:text-white">{durationMins}m</strong>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block">
                  {isHi ? 'कुल अंक' : 'Max Marks'}
                </span>
                <strong className="text-lg font-black text-slate-900 dark:text-white">{maxMarks}</strong>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block">
                  {isHi ? 'मार्किंग' : 'Marking'}
                </span>
                <strong className="text-sm font-black text-emerald-600 dark:text-emerald-400">
                  +{test?.positive_marks ?? 1} / -{test?.negative_marks ?? 0}
                </strong>
              </div>
            </div>

            {showOptionENotice && (
              <div className="bpsc-notice-banner">
                <AlertTriangle size={18} className="text-gold flex-shrink-0" />
                <div className="text-xs">
                  <strong>{isHi ? 'BPSC अनिवार्य विकल्प E नियम:' : 'BPSC Mandatory Option E Rule:'}</strong>{' '}
                  {isHi
                    ? `प्रश्न खाली छोड़ने पर -${test.mandatory_option_e_penalty || test.negative_marks || 0.25} अंक कटेंगे।`
                    : `Leaving both an answer and Option E unselected carries -${test.mandatory_option_e_penalty || test.negative_marks || 0.25} penalty.`}
                </div>
              </div>
            )}

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="font-bold text-sm text-slate-900 dark:text-white block">
                  {isHi ? 'अपनी भाषा चुनें' : 'Select Test Language'}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isHi ? 'टेस्ट के दौरान भी भाषा बदली जा सकती है।' : 'You can also switch language per question inside the test.'}
                </span>
              </div>
              <div className="native-language-toggle !grid !grid-cols-2 !w-full sm:!w-auto shrink-0">
                <button
                  type="button"
                  className={`!w-full !justify-center ${language === 'en' ? 'active' : ''}`}
                  onClick={() => changeLanguage('en')}
                >
                  English
                </button>
                <button
                  type="button"
                  className={`!w-full !justify-center ${language === 'hi' ? 'active' : ''}`}
                  onClick={() => changeLanguage('hi')}
                >
                  हिंदी
                </button>
              </div>
            </div>

            {error && (
              <div className="feedback error-feedback">
                {typeof error === 'object' ? error.message : error}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-2">
              <Link to={returnTo} className="button button-outline min-h-[44px] inline-flex items-center">
                {isHi ? 'वापस जाएं' : 'Back'}
              </Link>
              <button
                type="button"
                className="button button-primary start-test-btn min-h-[48px] px-6"
                disabled={startingTest}
                onClick={onStartTest}
              >
                {startingTest ? (
                  <>
                    <LoaderCircle className="animate-spin" size={16} /> {isHi ? 'शुरू हो रहा है…' : 'Starting…'}
                  </>
                ) : (
                  <>
                    <Play size={16} /> {isHi ? 'टेस्ट शुरू करें' : 'Start Test'}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  // 2-STEP TESTBOOK INSTRUCTIONS FOR FULL MOCKS & PYQs
  return (
    <main className="quiz-instructions-screen">
      <header className="instructions-header">
        <Link to={returnTo} replace className="quiz-brand">
          <img src="/logo-192.png" alt="Zyvra" className="w-8 h-8 rounded-xl object-contain shadow-sm" />
          <span>ZYVRA<span>{isHi ? 'परीक्षा निर्देश' : 'EXAM INSTRUCTIONS'}</span></span>
        </Link>
        <div className="flex items-center gap-2">
          <span className="hidden sm:inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20">
            {isHi ? `चरण ${step} / 2` : `Step ${step} of 2`}
          </span>
          <Link to={returnTo} replace className="button button-outline text-xs min-h-[44px] inline-flex items-center">
            <ArrowLeft size={14} /> {isHi ? 'बाहर निकलें' : 'Exit to Tests'}
          </Link>
        </div>
      </header>

      {syncBannersNode}

      <div className="instructions-container">
        <div className="instructions-hero">
          <div className="instructions-hero-title">
            <div className="flex items-center justify-between gap-2">
              <div className="eyebrow">
                {step === 1
                  ? (isHi ? 'चरण 1: सामान्य निर्देश' : 'STEP 1: GENERAL INSTRUCTIONS')
                  : (isHi ? 'चरण 2: परीक्षा नियम व घोषणा' : 'STEP 2: TEST SPECIFICS & DECLARATION')}
              </div>
              <ThemeToggle />
            </div>
            <h1>{test?.title}</h1>
            <div className="flex flex-wrap gap-2 items-center mt-1">
              <span className="pattern-pill text-xs">{getPatternLabel(test?.pattern)}</span>
              {test?.chapter_id && <span className="subject-pill text-xs">Chapter Test</span>}
            </div>
          </div>

          {isMistakesMode && (
            <div className="mb-4 p-3.5 sm:p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center gap-3">
              <RotateCcw size={20} className="text-amber-500 dark:text-amber-400 shrink-0" />
              <div className="text-xs">
                <strong className="text-amber-600 dark:text-amber-400 font-bold block text-sm">
                  {isHi ? 'केवल गलत प्रश्नों का री-अटेम्प्ट मोड' : 'Mistakes Re-attempt Mode Active'}
                </strong>
                <span className="text-slate-600 dark:text-slate-300">
                  {isHi
                    ? 'इस सत्र में केवल वे प्रश्न शामिल हैं जो आपने पिछले टेस्ट में गलत किए थे।'
                    : 'This session includes only the questions answered incorrectly in your previous attempt.'}
                </span>
              </div>
            </div>
          )}

          <div className="instructions-stat-grid">
            <div className="instruction-stat-card">
              <Clock3 className="stat-icon text-accent" size={20} />
              <div>
                <strong>{durationMins} Mins</strong>
                <span>{isMistakesMode ? 'Time Limit' : 'Total Duration'}</span>
              </div>
            </div>
            <div className="instruction-stat-card">
              <Target className="stat-icon text-accent" size={20} />
              <div>
                <strong>{effectiveCount} Questions</strong>
                <span>{isMistakesMode ? 'Mistake Questions' : 'Total Questions'}</span>
              </div>
            </div>
            <div className="instruction-stat-card">
              <Award className="stat-icon text-accent" size={20} />
              <div>
                <strong>{maxMarks} Marks</strong>
                <span>Maximum Score</span>
              </div>
            </div>
            <div className="instruction-stat-card">
              <ListChecks className="stat-icon text-text" size={20} />
              <div>
                <strong>+{test?.positive_marks ?? 1} / -{test?.negative_marks ?? 0}</strong>
                <span>Marking Scheme</span>
              </div>
            </div>
          </div>
        </div>

        {step === 1 ? (
          <>
            <div className="instructions-main-panel">
              <section className="instructions-content-section">
                <h2 className="instructions-section-title">
                  <Info size={18} className="text-accent" />
                  {isHi ? 'कृपया सामान्य निर्देश ध्यान से पढ़ें' : 'Please Read General Instructions Carefully'}
                </h2>
                <div className="instructions-scrollable">
                  <FormattedInstructions text={test?.instructions} />
                </div>
              </section>

              <section className="instructions-legend-section">
                <h3 className="instructions-section-title">
                  <Grid3X3 size={18} className="text-accent" />
                  {isHi ? 'प्रश्न पैलेट प्रतीक गाइड' : 'Question Palette Symbol Guide'}
                </h3>
                <PaletteLegend compact={false} language={language} />
              </section>
            </div>

            <div className="instructions-declaration-card">
              <div className="declaration-footer">
                <Link to={returnTo} className="button button-outline min-h-[44px] inline-flex items-center">
                  {isHi ? 'रद्द करें' : 'Cancel & Exit'}
                </Link>
                <button
                  type="button"
                  className="button button-primary start-test-btn min-h-[44px]"
                  onClick={() => setStep(2)}
                >
                  {isHi ? 'आगे बढ़ें' : 'Next'} <ArrowRight size={16} />
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            {showOptionENotice && (
              <div className="bpsc-notice-banner">
                <AlertTriangle size={18} className="text-gold flex-shrink-0" />
                <div>
                  <strong>{isHi ? 'BPSC अनिवार्य विकल्प E नियम सक्रिय:' : 'BPSC Mandatory Option E Rule Active:'}</strong>
                  <span>
                    {isHi
                      ? ` किसी भी प्रश्न को खाली छोड़ने पर -${test.mandatory_option_e_penalty || test.negative_marks || 0.25} अंक की पेनल्टी लगेगी। यदि आप उत्तर के बारे में निश्चित नहीं हैं, तो पेनल्टी से बचने के लिए विकल्प E चुनें।`
                      : ` Leaving both an answer and Option E unselected carries a negative penalty of -${test.mandatory_option_e_penalty || test.negative_marks || 0.25} marks. If unsure, select Option E to avoid penalty.`}
                  </span>
                </div>
              </div>
            )}

            <div className="instructions-declaration-card space-y-4">
              <div className="declaration-language-select">
                <div>
                  <span className="font-semibold text-sm block">
                    {isHi ? 'डिफ़ॉल्ट टेस्ट भाषा चुनें:' : 'Choose Your Default Language:'}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isHi ? 'टेस्ट के अंदर भी हर प्रश्न की भाषा बदल सकते हैं।' : 'You can switch language per question anytime during the test.'}
                  </span>
                </div>
                <div className="native-language-toggle !grid !grid-cols-2 !w-full sm:!w-auto shrink-0">
                  <button
                    type="button"
                    className={`!w-full !justify-center ${language === 'en' ? 'active' : ''}`}
                    onClick={() => changeLanguage('en')}
                  >
                    English (EN)
                  </button>
                  <button
                    type="button"
                    className={`!w-full !justify-center ${language === 'hi' ? 'active' : ''}`}
                    onClick={() => changeLanguage('hi')}
                  >
                    Hindi (हिंदी)
                  </button>
                </div>
              </div>

              <label className="declaration-checkbox-label">
                <input
                  type="checkbox"
                  checked={declared}
                  onChange={(e) => setDeclared(e.target.checked)}
                />
                <span>
                  {isHi
                    ? 'मैंने ऊपर दिए गए सभी निर्देशों को पढ़ और समझ लिया है और मैं परीक्षा के नियमों का पालन करने के लिए सहमत हूँ।'
                    : 'I have read and understood all the instructions above and agree to follow the test guidelines.'}
                </span>
              </label>

              {error && (
                <div className="feedback error-feedback mt-3">
                  {typeof error === 'object' ? error.message : error}
                </div>
              )}

              <div className="declaration-footer">
                <button
                  type="button"
                  className="button button-outline min-h-[44px] inline-flex items-center gap-1.5"
                  onClick={() => setStep(1)}
                >
                  <ArrowLeft size={15} /> {isHi ? 'पिछला चरण' : 'Previous'}
                </button>
                <button
                  type="button"
                  className="button button-primary start-test-btn min-h-[44px]"
                  disabled={!declared || startingTest}
                  onClick={onStartTest}
                >
                  {startingTest ? (
                    <>
                      <LoaderCircle className="animate-spin" size={16} /> {isHi ? 'तैयार हो रहा है…' : 'Preparing Test…'}
                    </>
                  ) : (
                    <>
                      <Play size={16} /> {isHi ? 'मैं शुरू करने के लिए तैयार हूँ' : 'I Am Ready To Begin'}
                    </>
                  )}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
