import { memo } from 'react';
import { Check, FileText, Flag, X } from 'lucide-react';
import { normalizeCorrectAnswer, normalizeOptionKey } from '../../lib/tests';

const QuestionPalette = memo(function QuestionPalette({
  paletteOpen,
  setPaletteOpen,
  paletteSwipeHandlers,
  paletteCloseRef,
  paletteGridRef,
  currentIndex,
  questions,
  responses,
  visitedQuestions,
  lockedAnswersMap,
  isImmediate,
  paletteFilter,
  setPaletteFilter,
  paletteCounts,
  availableSubjects,
  selectedSubjectFilter,
  setSelectedSubjectFilter,
  attemptedCount,
  markedCount,
  language,
  goTo,
  onConfirmSubmit,
  onOpenQuestionPaper,
  legendNode
}) {
  return (
    <aside className={`quiz-palette ${paletteOpen ? 'palette-open' : ''}`} {...paletteSwipeHandlers}>
      <div className="palette-heading">
        <div>
          <div className="eyebrow">{language === 'hi' ? 'आपकी प्रगति' : 'YOUR PROGRESS'}</div>
          <h2>{language === 'hi' ? `प्रश्न ${currentIndex + 1} / ${questions.length}` : `Question ${currentIndex + 1} of ${questions.length}`}</h2>
        </div>
        <button ref={paletteCloseRef} className="icon-button palette-close min-w-[44px] min-h-[44px]" onClick={() => setPaletteOpen(false)} aria-label={language === 'hi' ? 'पैलेट बंद करें' : 'Close palette'}>
          <X size={18} />
        </button>
      </div>

      {legendNode}

      {availableSubjects.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto py-1 my-1.5 no-scrollbar">
          <button
            type="button"
            onClick={() => setSelectedSubjectFilter('ALL')}
            aria-pressed={selectedSubjectFilter === 'ALL'}
            className={`min-h-[44px] sm:min-h-[36px] px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${
              selectedSubjectFilter === 'ALL'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'dark:bg-slate-800 bg-slate-100 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {language === 'hi' ? 'सभी विषय' : 'All Subjects'}
          </button>
          {availableSubjects.map((subj) => (
            <button
              key={subj}
              type="button"
              onClick={() => setSelectedSubjectFilter(subj)}
              aria-pressed={selectedSubjectFilter === subj}
              className={`min-h-[44px] sm:min-h-[36px] px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${
                selectedSubjectFilter === subj
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'dark:bg-slate-800 bg-slate-100 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {subj}
            </button>
          ))}
        </div>
      )}

      <div className="quiz-palette-filter-bar grid grid-cols-4 gap-1 p-1.5 bg-slate-100 dark:bg-slate-800/80 rounded-xl my-2.5 text-[11px] font-bold">
        {[
          { key: 'all', label: language === 'hi' ? 'सभी' : 'All', count: paletteCounts.total, activeCls: 'bg-indigo-600 text-white font-black' },
          { key: 'answered', label: language === 'hi' ? 'उत्तर' : 'Ans', count: paletteCounts.answered, activeCls: 'bg-emerald-700 text-white font-black' },
          { key: 'unanswered', label: language === 'hi' ? 'बाकी' : 'Unans', count: paletteCounts.unanswered, activeCls: 'bg-rose-700 text-white font-black' },
          { key: 'marked', label: language === 'hi' ? 'चिह्नित' : 'Marked', count: paletteCounts.marked, activeCls: 'bg-purple-700 text-white font-black' }
        ].map(({ key, label, count, activeCls }) => (
          <button
            key={key}
            type="button"
            onClick={() => setPaletteFilter(key)}
            aria-pressed={paletteFilter === key}
            className={`min-h-[40px] py-1.5 px-1 rounded-lg transition-colors text-center whitespace-nowrap focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${
              paletteFilter === key
                ? activeCls
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            {label} ({count})
          </button>
        ))}
      </div>

      <div ref={paletteGridRef} className="palette-grid">
        {(paletteFilter === 'all' ? paletteCounts.total : paletteCounts[paletteFilter]) === 0 && (
          <p className="palette-empty-state" role="status">
            {language === 'hi' ? 'इन फ़िल्टर से कोई प्रश्न नहीं मिला।' : 'No questions match these filters.'}
          </p>
        )}
        {questions.map((item, index) => {
          const qId = item.id;
          const response = responses[qId];
          const hasAnswer = Boolean(response?.selected_option || response?.selected_option_id);
          const isMarked = Boolean(response?.marked_for_review);

          if (paletteFilter === 'answered' && !hasAnswer) return null;
          if (paletteFilter === 'unanswered' && hasAnswer) return null;
          if (paletteFilter === 'marked' && !isMarked) return null;

          if (selectedSubjectFilter !== 'ALL') {
            const itemSubj = String(item.subject || item.section || '').trim();
            if (itemSubj !== selectedSubjectFilter) return null;
          }

          const isOptionE = response?.selected_option === 'E';
          const isVisited = visitedQuestions.has(qId) || hasAnswer || isMarked || currentIndex === index;

          const correctOpt = isImmediate
            ? normalizeCorrectAnswer(item?.correct_answer ?? item?.correct_option ?? item?.answer, item?.options)
            : '';
          const chosenOpt = normalizeOptionKey(lockedAnswersMap?.get(qId) || response?.selected_option);
          const isWrongImmediate = isImmediate && hasAnswer && Boolean(correctOpt) && Boolean(chosenOpt) && chosenOpt !== correctOpt;

          let stateClass = 'not-visited';
          let stateLabel = 'Not Visited';

          if (hasAnswer && isMarked) {
            stateClass = 'answered-marked';
            stateLabel = 'Answered & Marked for Review';
          } else if (isMarked) {
            stateClass = 'marked';
            stateLabel = 'Marked for Review';
          } else if (isWrongImmediate) {
            stateClass = 'answered !bg-rose-800 !border-rose-700 !text-white';
            stateLabel = 'Incorrect';
          } else if (hasAnswer) {
            stateClass = 'answered';
            stateLabel = 'Answered';
          } else if (isVisited) {
            stateClass = 'not-answered';
            stateLabel = 'Not Answered';
          }

          return (
            <button
              key={qId}
              type="button"
              data-question-index={index}
              className={`palette-number ${stateClass} ${isOptionE ? 'option-e-selected' : ''} ${currentIndex === index ? 'current' : ''}`}
              onClick={() => {
                goTo(index);
                setPaletteOpen(false);
              }}
              aria-label={`Question ${index + 1}: ${stateLabel}${isOptionE ? ', Option E selected' : ''}`}
              title={`Question ${index + 1} — ${stateLabel}${isOptionE ? ', Option E selected' : ''}`}
            >
              {index + 1}
              {stateClass === 'answered-marked' && <span className="eval-dot" />}
            </button>
          );
        })}
      </div>

      <div className="palette-summary">
        <span><Check size={14} /> {attemptedCount}{' '}{language === 'hi' ? 'उत्तर दिए' : 'answered'}</span>
        <span><Flag size={14} /> {markedCount}{' '}{language === 'hi' ? 'समीक्षा के लिए' : 'for review'}</span>
      </div>

      {onOpenQuestionPaper && (
        <div className="pt-2 pb-2">
          <button
            type="button"
            onClick={() => {
              setPaletteOpen(false);
              onOpenQuestionPaper();
            }}
            className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 transition-colors"
          >
            <FileText size={14} />
            <span>{language === 'hi' ? 'संपूर्ण प्रश्न पत्र देखें' : 'Question Paper'}</span>
          </button>
        </div>
      )}

      <div className="palette-footer flex flex-col gap-2 pt-2.5 border-t border-slate-200 dark:border-slate-800">
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 text-center">
          {questions.length - attemptedCount}{' '}{language === 'hi' ? 'बिना उत्तर के शेष' : 'unanswered remaining'}
        </span>
        <button type="button" className="button button-primary w-full min-h-[44px] text-xs font-black rounded-xl" onClick={onConfirmSubmit}>
          {language === 'hi' ? 'टेस्ट सबमिट करें' : 'Submit Test'}
        </button>
      </div>
    </aside>
  );
});

export default QuestionPalette;
