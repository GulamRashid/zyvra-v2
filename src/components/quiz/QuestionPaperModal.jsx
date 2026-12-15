import { useMemo } from 'react';
import { FileText, X } from 'lucide-react';
import QuestionFormatter from '../common/QuestionFormatter';
import MathRenderer from '../common/MathRenderer';
import { getOptionEntries, getQuestionText } from '../../lib/tests';

function resolveOptionDisplay(opt, key, question, isEn) {
  if (opt && typeof opt === 'object') {
    const enText = String(opt.en || opt.EN || opt.text_en || opt.text || opt.label || opt.value || '').trim();
    const hiText = String(opt.hi || opt.HI || opt.text_hi || opt.text || opt.label || opt.value || '').trim();
    return isEn ? (enText || hiText) : (hiText || enText);
  }
  if (typeof opt === 'string') return opt;
  const k = String(key).toLowerCase();
  const flatEn = String(question?.[`option_${k}_en`] || question?.[`option_${k}`] || '').trim();
  const flatHi = String(question?.[`option_${k}_hi`] || '').trim();
  return isEn ? (flatEn || flatHi) : (flatHi || flatEn);
}

export default function QuestionPaperModal({
  open,
  onClose,
  questions = [],
  responses = {},
  language = 'en',
  onJumpToQuestion
}) {
  const isEn = String(language).toUpperCase() === 'EN';

  const grouped = useMemo(() => {
    const map = new Map();
    (questions || []).forEach((q, idx) => {
      const sec = String(q.subject || q.section || (isEn ? 'General' : 'सामान्य')).trim();
      if (!map.has(sec)) map.set(sec, []);
      map.get(sec).push({ q, idx });
    });
    return Array.from(map.entries());
  }, [questions, isEn]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop overscroll-contain z-[90]"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-3xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label={isEn ? 'Question Paper View' : 'पूरा प्रश्न पत्र'}
      >
        <header className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-500 shrink-0">
              <FileText size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white truncate">
                {isEn ? 'Question Paper' : 'संपूर्ण प्रश्न पत्र'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {isEn ? `${questions.length} Questions • Click any question to jump` : `${questions.length} प्रश्न • किसी प्रश्न पर जाने के लिए क्लिक करें`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
            aria-label={isEn ? 'Close' : 'बंद करें'}
          >
            <X size={20} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {grouped.map(([sectionTitle, items]) => (
            <div key={sectionTitle} className="space-y-3">
              {grouped.length > 1 && (
                <div className="sticky top-0 z-10 py-1.5 px-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-500/30 text-xs font-extrabold text-indigo-700 dark:text-indigo-300">
                  {sectionTitle} ({items.length})
                </div>
              )}

              {items.map(({ q, idx }) => {
                const rawText = getQuestionText(q.question_text ?? q.text ?? q.stem ?? q.question, language);
                const opts = getOptionEntries(q.options);
                const selected = responses?.[q.id]?.selected_option;

                return (
                  <div
                    key={q.id || idx}
                    className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-indigo-600 dark:text-indigo-400">
                        Q. {idx + 1}
                      </span>
                      <div className="flex items-center gap-2">
                        {selected && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
                            {isEn ? `Marked: ${selected}` : `चुना: ${selected}`}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            onJumpToQuestion?.(idx);
                            onClose();
                          }}
                          className="min-h-[36px] px-3 py-1 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
                        >
                          {isEn ? 'Go to Q' : 'प्रश्न पर जाएं'}
                        </button>
                      </div>
                    </div>

                    <div className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                      <QuestionFormatter text={rawText} language={language} />
                    </div>

                    {opts.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 text-xs text-slate-600 dark:text-slate-300">
                        {opts.map(([k, o]) => (
                          <div key={k} className="flex items-start gap-1.5">
                            <span className="font-bold text-slate-800 dark:text-slate-200">({k})</span>
                            <span className="min-w-0">
                              <MathRenderer>{resolveOptionDisplay(o, k, q, isEn)}</MathRenderer>
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        <footer className="px-4 sm:px-6 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-xs font-bold transition-colors"
          >
            {isEn ? 'Back to Test' : 'टेस्ट पर वापस जाएं'}
          </button>
        </footer>
      </section>
    </div>
  );
}
