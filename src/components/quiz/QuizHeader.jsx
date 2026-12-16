import { memo } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Clock3, Grid3X3, Info, Maximize2, Minimize2, Pause, Swords, Target } from 'lucide-react';
import { formatRemainingTime } from '../../lib/examAttempt';
import { useAttemptTimer } from '../../hooks/useAttemptTimer';

const LiveQuizCountdownTimer = memo(function LiveQuizCountdownTimer({
  attemptId,
  supabase,
  deadline,
  fallbackRemaining,
  testPhase,
  submitting,
  pausing,
  timeExpired,
  staleTabLocked,
  onSyncDeadline,
  onTickRemaining,
  onWarning5Min,
  onWarning1Min,
  onTimeExpired
}) {
  const displayRemaining = useAttemptTimer({
    attemptId,
    supabase,
    deadline,
    fallbackRemaining,
    testPhase,
    submitting,
    pausing,
    timeExpired,
    staleTabLocked,
    onSyncDeadline,
    onTickRemaining,
    onWarning5Min,
    onWarning1Min,
    onTimeExpired
  });

  return (
    <div
      className={`quiz-timer-pill px-3.5 sm:px-4 py-1.5 rounded-xl text-base sm:text-lg font-black tracking-tight tabular-nums shadow-xs transition-colors ${
        displayRemaining < 60
          ? 'timer-danger bg-rose-500/20 text-rose-700 dark:text-rose-400 border border-rose-500 ring-1 ring-rose-500/35'
          : displayRemaining <= 300
          ? 'timer-warning bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500'
          : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700'
      }`}
      aria-live="polite"
    >
      <Clock3 size={16} className="timer-icon shrink-0" />
      <span className="timer-digits">{formatRemainingTime(displayRemaining)}</span>
    </div>
  );
});

const QuizHeader = memo(function QuizHeader({
  overflowMenuRef,
  challengerInfo,
  isMistakesMode,
  returnTo,
  testTitle,
  fontSizeLevel,
  setFontSizeLevel,
  isFullscreen,
  toggleFullscreen,
  onOpenInstructions,
  onOpenPause,
  language,
  changeLanguage,
  quizTheme,
  cycleQuizTheme,
  focusWidth,
  setFocusWidth,
  paletteTriggerRef,
  paletteOpenerRef,
  setPaletteOpen,
  overflowTriggerRef,
  overflowOpen,
  setOverflowOpen,
  onConfirmSubmit,
  currentIndex,
  questionsCount,
  attemptId,
  supabase,
  deadline,
  remaining,
  testPhase,
  submitting,
  pausing,
  timeExpired,
  staleTabLocked,
  onSyncDeadline,
  onTickRemaining,
  onWarning5Min,
  onWarning1Min,
  onTimeExpired,
  questionStripNode
}) {
  return (
    <header ref={overflowMenuRef} className="quiz-header cbt-two-row-header">
      {challengerInfo && (
        <div className="bg-amber-500/10 border-b border-amber-500/20 px-3 py-1.5 text-center text-xs font-bold text-amber-700 dark:text-amber-300 flex items-center justify-center gap-1.5 shrink-0">
          <Swords size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />
          <span>1v1 मुकाबला:</span>
          <span><strong>{challengerInfo.cName}</strong> ने आपको चुनौती दी है ({challengerInfo.cScore}/{challengerInfo.cTotal} अंक)!</span>
        </div>
      )}
      {isMistakesMode && (
        <div className="bg-rose-500/10 border-b border-rose-500/20 px-3 py-1.5 text-center text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center justify-center gap-1.5 shrink-0">
          <Target size={14} className="shrink-0 text-rose-600 dark:text-rose-400" />
          <span>गलती सुधार अभ्यास (Mistake Retest):</span>
          <span>केवल आपके द्वारा पहले गलत किए गए प्रश्नों का अभ्यास</span>
        </div>
      )}

      <div className="quiz-header-top-row flex items-center justify-between gap-2 min-w-0">
        <div className="quiz-header-brand-wrap flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
          <Link to={returnTo || '/tests'} className="quiz-brand-compact shrink-0" title="Exit to tests">
            <img src="/logo-192.png" alt="Zyvra" className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg object-contain shadow-xs flex-shrink-0" />
          </Link>
          <div className="quiz-title-truncated min-w-0 flex-1">
            <strong title={testTitle} className="truncate block">{testTitle || 'Test Mode'}</strong>
          </div>
        </div>

        <div className="quiz-header-actions-compact flex items-center gap-1.5 shrink-0">
          <div className="hidden sm:flex items-center rounded-lg border dark:border-slate-700/60 border-slate-200 bg-slate-50 dark:bg-slate-800/80 p-0.5 text-[11px] font-extrabold" title="Adjust text size">
            {['sm', 'md', 'lg'].map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setFontSizeLevel(sz)}
                className={`px-2 py-1 min-h-[30px] rounded transition-colors ${fontSizeLevel === sz ? 'bg-indigo-600 text-white font-black' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'}`}
                aria-label={sz === 'sm' ? 'Small text' : sz === 'lg' ? 'Large text' : 'Normal text'}
              >
                {sz === 'sm' ? 'A-' : sz === 'lg' ? 'A+' : 'A'}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="icon-button hidden sm:inline-flex"
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Exit Fullscreen' : 'Distraction-free Fullscreen'}
            aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>

          <button
            type="button"
            className="icon-button quiz-info-button"
            onClick={onOpenInstructions}
            title="View Exam Instructions"
            aria-label="View exam instructions"
          >
            <Info size={16} />
          </button>

          <button
            type="button"
            className="icon-button quiz-pause-icon-button"
            onClick={onOpenPause}
            title="Pause and resume later"
            aria-label="Pause test"
          >
            <Pause size={15} />
          </button>

          <div className="native-language-toggle compact-lang-toggle shrink-0" role="group" aria-label="Test language">
            <button
              type="button"
              className={language === 'en' ? 'active' : ''}
              aria-pressed={language === 'en'}
              onClick={() => changeLanguage('en')}
            >
              EN
            </button>
            <button
              type="button"
              className={language === 'hi' ? 'active' : ''}
              aria-pressed={language === 'hi'}
              onClick={() => changeLanguage('hi')}
            >
              HI
            </button>
          </div>

          <button
            type="button"
            className="px-2.5 py-1.5 rounded-xl border dark:border-slate-700 border-slate-300 text-[11px] font-bold min-h-[44px] min-w-[44px] inline-flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 shrink-0 whitespace-nowrap"
            onClick={cycleQuizTheme}
            title={`Reading theme: ${quizTheme} (tap to switch)`}
            aria-label={`Switch reading theme (current: ${quizTheme})`}
          >
            {quizTheme === 'sepia' ? 'Sepia' : quizTheme === 'dark' ? 'Dark' : 'Light'}
          </button>

          <button
            type="button"
            className={`hidden sm:inline-flex items-center justify-center px-2.5 py-1.5 rounded-xl border text-[11px] font-bold min-h-[44px] ${focusWidth ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'}`}
            onClick={() => setFocusWidth((w) => !w)}
            title="Toggle narrow focus reading width"
            aria-pressed={focusWidth}
          >
            Focus
          </button>

          <button
            type="button"
            className="icon-button quiz-palette-toggle min-w-[44px] min-h-[44px]"
            ref={paletteTriggerRef}
            onClick={() => {
              paletteOpenerRef.current = paletteTriggerRef.current;
              setPaletteOpen(true);
            }}
            title="Open question palette"
            aria-label="Open question palette"
          >
            <Grid3X3 size={17} />
          </button>

          <button
            type="button"
            className="icon-button quiz-overflow-toggle min-w-[44px] min-h-[44px]"
            ref={overflowTriggerRef}
            onClick={() => setOverflowOpen((open) => !open)}
            aria-expanded={overflowOpen}
            aria-haspopup="menu"
            aria-label="More test options"
          >
            <span aria-hidden="true">⋯</span>
          </button>
        </div>
      </div>

      {overflowOpen && (
        <div className="quiz-overflow-menu" role="menu" aria-label={language === 'hi' ? 'अतिरिक्त विकल्प' : 'More test options'}>
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-slate-200 dark:border-slate-700/60 mb-1">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              {language === 'hi' ? 'फ़ॉन्ट आकार' : 'Text Size'}
            </span>
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-0.5">
              {['sm', 'md', 'lg'].map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setFontSizeLevel(sz)}
                  className={`min-w-[30px] min-h-[30px] px-1.5 rounded text-[11px] font-bold ${
                    fontSizeLevel === sz
                      ? 'bg-indigo-600 text-white font-black'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {sz === 'sm' ? 'A-' : sz === 'lg' ? 'A+' : 'A'}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            className="quiz-overflow-menu-item min-h-[44px]"
            role="menuitem"
            onClick={() => {
              setOverflowOpen(false);
              onConfirmSubmit();
            }}
          >
            <CheckCircle2 size={16} /> {language === 'hi' ? 'टेस्ट सबमिट करें' : 'Submit Test'}
          </button>
          <button
            type="button"
            className="quiz-overflow-menu-item"
            role="menuitem"
            onClick={() => {
              setOverflowOpen(false);
              onOpenInstructions();
            }}
          >
            <Info size={16} /> {language === 'hi' ? 'निर्देश देखें' : 'Instructions'}
          </button>
          <button
            type="button"
            className="quiz-overflow-menu-item"
            role="menuitem"
            onClick={() => {
              setOverflowOpen(false);
              onOpenPause();
            }}
          >
            <Pause size={16} /> {language === 'hi' ? 'टेस्ट रोकें' : 'Pause test'}
          </button>
          <button
            type="button"
            className="quiz-overflow-menu-item"
            role="menuitem"
            onClick={() => {
              setOverflowOpen(false);
              paletteOpenerRef.current = overflowTriggerRef.current;
              setPaletteOpen(true);
            }}
          >
            <Grid3X3 size={16} /> {language === 'hi' ? 'प्रश्न पैलेट' : 'Question palette'}
          </button>
        </div>
      )}

      <div className="quiz-header-sub-bar">
        <div className="quiz-question-counter tabular-nums">
          <span className="counter-label">{language === 'hi' ? 'प्रश्न' : 'Question'}</span>
          <strong className="counter-current">{currentIndex + 1}</strong>
          <span className="counter-divider">{language === 'hi' ? '/' : 'of'}</span>
          <span className="counter-total">{questionsCount}</span>
        </div>

        <div className="quiz-header-sub-right">
          <LiveQuizCountdownTimer
            attemptId={attemptId}
            supabase={supabase}
            deadline={deadline}
            fallbackRemaining={remaining}
            testPhase={testPhase}
            submitting={submitting}
            pausing={pausing}
            timeExpired={timeExpired}
            staleTabLocked={staleTabLocked}
            onSyncDeadline={onSyncDeadline}
            onTickRemaining={onTickRemaining}
            onWarning5Min={onWarning5Min}
            onWarning1Min={onWarning1Min}
            onTimeExpired={onTimeExpired}
          />
        </div>
      </div>

      <div className="quiz-header-progress-track">
        <div
          className="quiz-header-progress-fill"
          style={{
            width: `${Math.min(100, Math.max(0, ((currentIndex + 1) / Math.max(1, questionsCount || 1)) * 100))}%`
          }}
        />
      </div>

      {questionStripNode}
    </header>
  );
});

export default QuizHeader;
