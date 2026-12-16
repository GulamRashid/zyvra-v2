import { memo } from 'react';
import {
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Grid3X3,
  LoaderCircle,
  Lock,
  RotateCcw
} from 'lucide-react';

const CbtBottomBar = memo(function CbtBottomBar({
  language = 'en',
  currentIndex = 0,
  questionsCount = 0,
  isImmediate = false,
  hasAnswer = false,
  isMarked = false,
  focusWidth = false,
  submitting = false,
  pausing = false,
  bookmarkSaving = false,
  onPrev,
  onNext,
  onClearResponse,
  onConfirmSubmit,
  onOpenPalette,
  onMarkAndNext,
  onToggleReview
}) {
  const isHi = language === 'hi';

  const statusNode = isImmediate ? (
    hasAnswer ? (
      <div
        className="px-3 py-1.5 rounded-full dark:bg-indigo-950/40 bg-indigo-50 border dark:border-indigo-500/25 border-indigo-200 text-indigo-700 dark:text-indigo-300 text-xs font-bold inline-flex items-center gap-1.5 select-none whitespace-nowrap"
        title="Answer is permanently locked"
      >
        <Lock size={13} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
        <span>{isHi ? 'उत्तर लॉक है' : 'Answer Locked'}</span>
      </div>
    ) : (
      <div className="px-3 py-1.5 rounded-full dark:bg-slate-900/40 bg-slate-100 border dark:border-slate-800 border-slate-300 text-slate-500 dark:text-slate-400 text-xs font-medium inline-flex items-center select-none whitespace-nowrap">
        <span>{isHi ? 'अनुत्तरित' : 'Unanswered'}</span>
      </div>
    )
  ) : hasAnswer ? (
    <div className="flex items-center gap-1.5 flex-wrap">
      <div className="px-3 py-1.5 rounded-full dark:bg-emerald-950/40 bg-emerald-50 border dark:border-emerald-500/25 border-emerald-200 text-emerald-700 dark:text-emerald-300 text-xs font-bold inline-flex items-center gap-1.5 select-none whitespace-nowrap">
        <Check size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
        <span>{isHi ? 'उत्तर दिया' : 'Answered'}</span>
      </div>
      <button
        type="button"
        onClick={onClearResponse}
        disabled={submitting || pausing}
        className="px-3 py-1.5 rounded-full dark:bg-rose-950/30 bg-rose-50 border dark:border-rose-800/40 border-rose-200 text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-xs font-bold inline-flex items-center gap-1 min-h-[36px] sm:min-h-[40px] transition-colors whitespace-nowrap shrink-0"
        title={isHi ? 'उत्तर हटाएं' : 'Clear Response'}
      >
        <RotateCcw size={12} className="shrink-0" />
        <span>{isHi ? 'उत्तर हटाएं' : 'Clear'}</span>
      </button>
    </div>
  ) : (
    <div className="px-3 py-1.5 rounded-full dark:bg-slate-900/40 bg-slate-100 border dark:border-slate-800 border-slate-300 text-slate-500 dark:text-slate-400 text-xs font-medium inline-flex items-center select-none whitespace-nowrap">
      <span>{isHi ? 'अनुत्तरित' : 'Unanswered'}</span>
    </div>
  );

  const showMobilePaletteBtn = focusWidth ? 'flex' : 'flex md:hidden';

  return (
    <div className="cbt-bottom-bar space-y-2 sm:space-y-2.5 pt-2.5 sm:pt-3 mt-3 border-t dark:border-slate-700/60 border-slate-200">
      {/* Mobile status strip (compact, only when answered/locked so mobile bar stays sleek) */}
      {(hasAnswer || isImmediate) && (
        <div className="flex sm:hidden items-center justify-between gap-2">
          {statusNode}
        </div>
      )}

      {/* Primary Thumb Row */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className="px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-xl dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 dark:text-slate-200 text-slate-700 hover:text-slate-900 dark:hover:text-white text-xs sm:text-sm font-bold transition-colors disabled:opacity-30 disabled:pointer-events-none inline-flex items-center gap-1.5 min-h-[44px] whitespace-nowrap shrink-0"
          onClick={onPrev}
          disabled={!currentIndex}
        >
          <ChevronLeft size={16} className="shrink-0" />
          <span>{isHi ? 'पीछे' : 'Previous'}</span>
        </button>

        <div className="hidden sm:flex items-center justify-center">
          {statusNode}
        </div>

        {currentIndex === questionsCount - 1 ? (
          <button
            type="button"
            className="px-4 sm:px-6 py-2 sm:py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs sm:text-sm transition-colors min-h-[44px] shadow-xs whitespace-nowrap shrink-0"
            disabled={submitting}
            onClick={onConfirmSubmit}
          >
            {submitting
              ? (isHi ? 'जमा हो रहा है…' : 'Submitting…')
              : (isHi ? 'टेस्ट सबमिट करें' : 'Submit Test')}
          </button>
        ) : (
          <button
            type="button"
            className="px-4 sm:px-5 py-2 sm:py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs sm:text-sm transition-colors inline-flex items-center justify-center gap-1 min-h-[44px] shadow-xs whitespace-nowrap shrink-0"
            onClick={onNext}
          >
            <span>
              {hasAnswer
                ? (isHi ? 'सेव व आगे →' : 'Save & Next')
                : (isHi ? 'आगे' : 'Next')}
            </span>
            {!hasAnswer && <ChevronRight size={16} className="shrink-0" />}
          </button>
        )}
      </div>

      {/* Secondary Tools Row */}
      <div className={`grid ${focusWidth ? 'grid-cols-3' : 'grid-cols-3 md:grid-cols-2'} gap-1.5 sm:gap-2 pt-2 border-t dark:border-slate-700/50 border-slate-200/80`}>
        <button
          type="button"
          onClick={onOpenPalette}
          className={`${showMobilePaletteBtn} items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:p-2 rounded-xl dark:text-slate-200 text-slate-700 bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors min-h-[44px] text-[11px] sm:text-xs font-bold whitespace-nowrap`}
        >
          <Grid3X3 size={14} className="shrink-0" />
          <span>{isHi ? 'प्रश्न सूची' : 'Question List'}</span>
        </button>
        <button
          type="button"
          onClick={onMarkAndNext}
          disabled={bookmarkSaving || submitting || pausing || currentIndex >= questionsCount - 1}
          className="flex items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:p-2 rounded-xl text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/40 hover:bg-amber-200 dark:hover:bg-amber-950/60 transition-colors min-h-[44px] text-[11px] sm:text-xs font-bold disabled:opacity-45 whitespace-nowrap"
        >
          <Bookmark size={14} className="shrink-0" />
          {isHi ? (
            <>
              <span className="sm:hidden">मार्क + आगे</span>
              <span className="hidden sm:inline">चिह्नित व आगे</span>
            </>
          ) : (
            <span>Mark &amp; Next</span>
          )}
        </button>
        <button
          type="button"
          onClick={onToggleReview}
          disabled={bookmarkSaving}
          className={`flex items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:p-2 rounded-xl transition-colors min-h-[44px] text-[11px] sm:text-xs font-bold whitespace-nowrap ${
            isMarked
              ? 'text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/40 border border-amber-500/40'
              : 'dark:text-slate-200 text-slate-700 bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-800'
          }`}
        >
          {bookmarkSaving
            ? <LoaderCircle size={14} className="animate-spin shrink-0" />
            : <Bookmark size={14} className={`shrink-0 ${isMarked ? 'fill-amber-400 text-amber-500' : ''}`} />}
          <span>
            {isMarked
              ? (isHi ? 'चिह्नित' : 'Marked')
              : (isHi ? 'समीक्षा' : 'Review')}
          </span>
        </button>
      </div>
    </div>
  );
});

export default CbtBottomBar;
