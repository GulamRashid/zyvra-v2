import { AlertTriangle, Clock3, ListChecks, X } from 'lucide-react';
import { formatRemainingTime } from '../../lib/examAttempt';

const SUBMIT_MODAL_STRINGS = {
  en: {
    title: 'Submit Test Confirmation',
    subtitle: 'Review your question summary below before final submission. Unanswered questions receive zero marks.',
    answered: 'Answered',
    ansAndMarked: 'Ans & Marked',
    ansAndMarkedNote: 'Evaluated for score',
    markedReview: 'Marked for Review',
    notAnswered: 'Not Answered',
    notVisited: 'Not Visited',
    total: 'Total Questions',
    timeRemaining: 'Time Remaining',
    continueBtn: 'Resume Test',
    submitBtn: 'Confirm & Submit',
    submittingBtn: 'Submitting…',
    unansweredWarning: 'You have {count} unanswered question(s). Are you sure you want to submit?',
    sectionCol: 'Section',
    totalCol: 'Total',
    ansCol: 'Ans',
    notAnsCol: 'Not Ans',
    markedCol: 'Marked',
    notVisitedCol: 'Not Visited'
  },
  hi: {
    title: 'टेस्ट सबमिशन की पुष्टि',
    subtitle: 'अंतिम सबमिशन से पहले अपने प्रश्नों का सारांश देखें। अनुत्तरित प्रश्नों के लिए शून्य अंक मिलेंगे।',
    answered: 'उत्तर दिए',
    ansAndMarked: 'उत्तर व चिह्नित',
    ansAndMarkedNote: 'मूल्यांकन में मान्य',
    markedReview: 'समीक्षा हेतु',
    notAnswered: 'उत्तर नहीं दिए',
    notVisited: 'देखे नहीं गए',
    total: 'कुल प्रश्न',
    timeRemaining: 'शेष समय',
    continueBtn: 'टेस्ट जारी रखें',
    submitBtn: 'पुष्टि करें व सबमिट करें',
    submittingBtn: 'सबमिट हो रहा है…',
    unansweredWarning: 'आपके {count} प्रश्न अनुत्तरित हैं। क्या आप वाकई सबमिट करना चाहते हैं?',
    sectionCol: 'सेक्शन',
    totalCol: 'कुल',
    ansCol: 'उत्तर',
    notAnsCol: 'बाकी',
    markedCol: 'चिह्नित',
    notVisitedCol: 'अदेखे'
  }
};

export default function SubmitConfirmationModal({
  open,
  titleId,
  submitting,
  onClose,
  onConfirm,
  stats,
  sectionRows = [],
  remaining,
  error,
  language = 'en',
  quizTheme = 'light'
}) {
  if (!open) return null;
  const strings = language === 'hi' ? SUBMIT_MODAL_STRINGS.hi : SUBMIT_MODAL_STRINGS.en;
  const isDark = quizTheme === 'dark';

  const summaryTiles = [
    {
      label: strings.answered,
      value: stats.answered,
      cardClass: isDark ? 'bg-emerald-950/60 border border-emerald-500/30' : 'bg-emerald-50 border border-emerald-200',
      textClass: isDark ? 'text-emerald-400' : 'text-emerald-700'
    },
    {
      label: strings.ansAndMarked,
      value: stats.answeredAndMarked,
      note: strings.ansAndMarkedNote,
      cardClass: isDark ? 'bg-indigo-950/60 border border-indigo-500/30' : 'bg-indigo-50 border border-indigo-200',
      textClass: isDark ? 'text-indigo-400' : 'text-indigo-700'
    },
    {
      label: strings.markedReview,
      value: stats.markedOnly,
      cardClass: isDark ? 'bg-purple-950/60 border border-purple-500/30' : 'bg-purple-50 border border-purple-200',
      textClass: isDark ? 'text-purple-400' : 'text-purple-700'
    },
    {
      label: strings.notAnswered,
      value: stats.notAnswered,
      cardClass: isDark ? 'bg-rose-950/60 border border-rose-500/30' : 'bg-rose-50 border border-rose-200',
      textClass: isDark ? 'text-rose-400' : 'text-rose-700'
    },
    {
      label: strings.notVisited,
      value: stats.notVisited,
      cardClass: isDark ? 'bg-slate-800 border border-slate-700' : 'bg-slate-100 border border-slate-300',
      labelClass: isDark ? 'text-slate-400' : 'text-slate-600',
      valueClass: isDark ? 'text-slate-200' : 'text-slate-800'
    },
    {
      label: strings.total,
      value: stats.totalQuestions,
      cardClass: isDark ? 'bg-slate-800 border border-slate-700' : 'bg-slate-100 border border-slate-300',
      labelClass: isDark ? 'text-slate-400' : 'text-slate-600',
      valueClass: isDark ? 'text-white' : 'text-slate-900'
    }
  ];

  return (
    <div
      className="modal-backdrop overscroll-contain"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <section
        className={`confirm-modal max-w-xl overscroll-contain ${isDark ? '!bg-[#0F172A] !text-slate-100 !border-slate-800' : '!bg-white !text-slate-900 !border-slate-200'}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <button
          type="button"
          className="modal-close min-w-[44px] min-h-[44px] flex items-center justify-center"
          onClick={onClose}
          aria-label="Close"
        >
          <X size={18} />
        </button>

        <div className="flex items-start gap-3 mb-2 pr-10">
          <div className="w-10 h-10 rounded-2xl dark:bg-emerald-500/10 bg-emerald-50 border dark:border-emerald-500/20 border-emerald-200 flex items-center justify-center text-emerald-500 shrink-0">
            <ListChecks size={20} />
          </div>
          <div className="min-w-0">
            <h2 id={titleId} className="text-base sm:text-lg font-black dark:text-white text-slate-900 m-0 text-left leading-tight">
              {strings.title}
            </h2>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400 mt-0.5">
              <Clock3 size={13} />
              <span>
                {strings.timeRemaining}: <strong>{formatRemainingTime(remaining)}</strong>
              </span>
            </div>
          </div>
        </div>

        <p className="text-xs dark:text-slate-300 text-slate-600 mb-3 text-left">
          {strings.subtitle}
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 my-3 text-center">
          {summaryTiles.map((tile) => (
            <div key={tile.label} className={`p-2.5 rounded-2xl ${tile.cardClass}`}>
              <span className={`text-[11px] uppercase font-bold block truncate ${tile.labelClass || tile.textClass}`}>
                {tile.label}
              </span>
              <strong className={`text-xl font-black ${tile.valueClass || tile.textClass}`}>
                {tile.value}
              </strong>
              {tile.note && (
                <span className="text-[11px] text-indigo-400 block -mt-0.5">
                  {tile.note}
                </span>
              )}
            </div>
          ))}
        </div>

        {Array.isArray(sectionRows) && sectionRows.length > 1 && (
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 my-3">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-slate-100 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 font-bold">
                <tr>
                  <th className="py-2 px-2.5">{strings.sectionCol}</th>
                  <th className="py-2 px-2 text-center">{strings.totalCol}</th>
                  <th className="py-2 px-2 text-center text-emerald-600 dark:text-emerald-400">{strings.ansCol}</th>
                  <th className="py-2 px-2 text-center text-rose-600 dark:text-rose-400">{strings.notAnsCol}</th>
                  <th className="py-2 px-2 text-center text-purple-600 dark:text-purple-400">{strings.markedCol}</th>
                  <th className="py-2 px-2 text-center">{strings.notVisitedCol}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {sectionRows.map((row) => (
                  <tr key={row.section} className="dark:bg-slate-900/50 bg-white">
                    <td className="py-1.5 px-2.5 font-semibold dark:text-slate-200 text-slate-800 truncate max-w-[120px]">{row.section}</td>
                    <td className="py-1.5 px-2 text-center font-bold dark:text-slate-300 text-slate-700">{row.total}</td>
                    <td className="py-1.5 px-2 text-center font-bold text-emerald-600 dark:text-emerald-400">{row.answered + row.markedAndAnswered}</td>
                    <td className="py-1.5 px-2 text-center font-bold text-rose-600 dark:text-rose-400">{row.notAnswered}</td>
                    <td className="py-1.5 px-2 text-center font-bold text-purple-600 dark:text-purple-400">{row.marked + row.markedAndAnswered}</td>
                    <td className="py-1.5 px-2 text-center text-slate-500 dark:text-slate-400">{row.notVisited}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {stats.totalUnanswered > 0 && (
          <div className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-500 text-xs font-semibold my-2">
            <AlertTriangle size={16} className="shrink-0" />
            <span>{strings.unansweredWarning.replace('{count}', String(stats.totalUnanswered))}</span>
          </div>
        )}

        {error && <div className="feedback error-feedback my-2">{typeof error === 'object' ? error.message : error}</div>}

        <div className="grid grid-cols-2 gap-2.5 pt-3">
          <button type="button" className="button button-outline min-h-[44px] w-full justify-center" onClick={onClose}>
            {strings.continueBtn}
          </button>
          <button type="button" className="button button-primary min-h-[44px] w-full justify-center" disabled={submitting} onClick={onConfirm}>
            {submitting ? strings.submittingBtn : strings.submitBtn}
          </button>
        </div>
      </section>
    </div>
  );
}
