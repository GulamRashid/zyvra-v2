import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Percent,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Zap
} from 'lucide-react';
import { useThemeLanguage } from '../../../context/ThemeLanguageContext';

const PRESETS = [
  { id: 'bpsc', name: 'BPSC Prelims', marks: 1, penalty: 0.333, defaultCutoff: 91, total: 150 },
  { id: 'ssc', name: 'SSC CGL Tier-1', marks: 2, penalty: 0.50, defaultCutoff: 138, total: 100 },
  { id: 'railway', name: 'Railway RRB', marks: 1, penalty: 0.333, defaultCutoff: 72, total: 100 },
  { id: 'upsc', name: 'UPSC CSE Prelims', marks: 2, penalty: 0.666, defaultCutoff: 88, total: 100 },
  { id: 'custom', name: 'Custom Scheme', marks: 1, penalty: 0.25, defaultCutoff: 70, total: 100 }
];

export default function NegativeMarkingSimulator() {
  const { language } = useThemeLanguage();
  const isHindi = language === 'hi';

  const [selectedPresetId, setSelectedPresetId] = useState('bpsc');
  const [totalQuestions, setTotalQuestions] = useState(150);
  const [marksPerQ, setMarksPerQ] = useState(1);
  const [penaltyPerQ, setPenaltyPerQ] = useState(0.333);
  const [targetCutoff, setTargetCutoff] = useState(91);

  // Question counts
  const [sureCount, setSureCount] = useState(65);
  const [fiftyFiftyCount, setFiftyFiftyCount] = useState(25);
  const [oneEliminatedCount, setOneEliminatedCount] = useState(15);
  const [blindGuessCount, setBlindGuessCount] = useState(5);

  const applyPreset = (preset) => {
    setSelectedPresetId(preset.id);
    setTotalQuestions(preset.total);
    setMarksPerQ(preset.marks);
    setPenaltyPerQ(preset.penalty);
    setTargetCutoff(preset.defaultCutoff);
  };

  const totalAttempted = sureCount + fiftyFiftyCount + oneEliminatedCount + blindGuessCount;
  const unattemptedCount = Math.max(0, totalQuestions - totalAttempted);
  const isOverAttempted = totalAttempted > totalQuestions;

  const clampAttemptsToTotal = () => {
    let remaining = totalQuestions;
    const nextSure = Math.min(sureCount, remaining);
    remaining -= nextSure;
    const nextFifty = Math.min(fiftyFiftyCount, remaining);
    remaining -= nextFifty;
    const nextOne = Math.min(oneEliminatedCount, remaining);
    remaining -= nextOne;
    const nextBlind = Math.min(blindGuessCount, remaining);
    setSureCount(nextSure);
    setFiftyFiftyCount(nextFifty);
    setOneEliminatedCount(nextOne);
    setBlindGuessCount(nextBlind);
  };

  const results = useMemo(() => {
    const sureScore = sureCount * marksPerQ;

    // 50-50 EV: P(correct) = 0.5, P(wrong) = 0.5
    const evFifty = fiftyFiftyCount * (0.5 * marksPerQ - 0.5 * penaltyPerQ);

    // 1 eliminated EV: P(correct) = 0.333, P(wrong) = 0.667
    const evOne = oneEliminatedCount * (0.333 * marksPerQ - 0.667 * penaltyPerQ);

    // Blind guess EV: P(correct) = 0.25, P(wrong) = 0.75
    const evBlind = blindGuessCount * (0.25 * marksPerQ - 0.75 * penaltyPerQ);

    const expectedScore = Math.max(0, sureScore + evFifty + evOne + evBlind);

    // Standard deviation approximation for variance bounds
    const variance =
      fiftyFiftyCount * (0.25 * Math.pow(marksPerQ + penaltyPerQ, 2)) +
      oneEliminatedCount * (0.222 * Math.pow(marksPerQ + penaltyPerQ, 2)) +
      blindGuessCount * (0.1875 * Math.pow(marksPerQ + penaltyPerQ, 2));

    const stdDev = Math.sqrt(variance);

    const bestCase = Math.max(0, expectedScore + 1.28 * stdDev); // ~80th percentile
    const worstCase = Math.max(0, expectedScore - 1.28 * stdDev); // ~20th percentile

    const marginToCutoff = expectedScore - targetCutoff;
    const accuracyRequired = totalAttempted > 0 && (marksPerQ + penaltyPerQ) > 0
      ? Math.max(0, Math.min(100, ((targetCutoff + totalAttempted * penaltyPerQ) / (totalAttempted * (marksPerQ + penaltyPerQ))) * 100))
      : 0;

    return {
      sureScore,
      evFifty,
      evOne,
      evBlind,
      expectedScore: Number(expectedScore.toFixed(2)),
      bestCase: Number(bestCase.toFixed(2)),
      worstCase: Number(worstCase.toFixed(2)),
      marginToCutoff: Number(marginToCutoff.toFixed(2)),
      accuracyRequired: Number(accuracyRequired.toFixed(1)),
      isAboveCutoff: expectedScore >= targetCutoff
    };
  }, [sureCount, fiftyFiftyCount, oneEliminatedCount, blindGuessCount, marksPerQ, penaltyPerQ, targetCutoff, totalAttempted]);

  const resetValues = () => {
    setSureCount(65);
    setFiftyFiftyCount(25);
    setOneEliminatedCount(15);
    setBlindGuessCount(0);
  };

  return (
    <div className="space-y-4 min-w-0">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 min-w-0">
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-black uppercase text-amber-500 tracking-wider">
            {isHindi ? 'परीक्षा रणनीति और संभावना विश्लेषक' : 'EXAM STRATEGY & RISK SIMULATOR'}
          </div>
          <h3 className="text-sm sm:text-lg font-black dark:text-white text-slate-900 flex items-center gap-2 truncate">
            <Target size={18} className="text-amber-500 shrink-0" />
            <span className="truncate">{isHindi ? 'नेगेटिव मार्किंग व तुक्का रिस्क कैलकुलेटर' : 'Negative Marking & Cutoff Risk Simulator'}</span>
          </h3>
          <p className="text-[11px] sm:text-xs text-slate-500 font-medium line-clamp-2">
            {isHindi
              ? 'गणितीय संभाव्यता (Expected Value) से जानें कि किन सवालों में रिस्क लेना फायदेमंद है'
              : 'Calculate expected score, cutoff safety margin and elimination odds'}
          </p>
        </div>
        <button
          type="button"
          onClick={resetValues}
          className="px-3 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white flex items-center gap-1 border dark:border-slate-700 border-slate-200 shrink-0 min-h-[44px] active:scale-[0.98] transition-all"
        >
          <RotateCcw size={13} />
          <span>{isHindi ? 'रीसेट' : 'Reset'}</span>
        </button>
      </div>

      {/* Quick-Fill Exam Presets (Optional) */}
      <div className="space-y-1.5 min-w-0">
        <label className="text-xs font-bold dark:text-slate-300 text-slate-700 block">
          {isHindi ? 'त्वरित प्रीसेट (या नीचे स्वयं मान दर्ज करें):' : 'Quick-Fill Presets (or edit any value below):'}
        </label>
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 touch-pan-x w-full max-w-full min-w-0">
          {PRESETS.map((preset) => {
            const isSelected = selectedPresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                className={`px-3 py-2 rounded-xl text-[11px] sm:text-xs font-bold whitespace-nowrap transition-all active:scale-[0.98] min-h-[44px] flex items-center justify-center shrink-0 ${
                  isSelected
                    ? 'bg-indigo-600 text-white shadow-glowIndigo font-black'
                    : 'dark:bg-slate-800 bg-slate-100 dark:text-slate-300 text-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {preset.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Editable Scheme Inputs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-2.5 sm:p-3 rounded-2xl dark:bg-slate-800/80 bg-slate-100 border dark:border-slate-700/60 border-slate-200">
        <label className="min-w-0 space-y-1 text-center">
          <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400 block uppercase truncate">
            {isHindi ? 'कुल प्रश्न' : 'Total Qs'}
          </span>
          <input
            type="number"
            min="1"
            max="500"
            value={totalQuestions}
            onChange={(e) => {
              setSelectedPresetId('custom');
              setTotalQuestions(Math.max(1, Math.min(500, Number(e.target.value) || 1)));
            }}
            className="w-full min-h-[44px] text-center font-black text-xs sm:text-sm rounded-xl border dark:border-slate-700 border-slate-300 bg-white dark:bg-slate-900 outline-none text-indigo-600 dark:text-indigo-400 tabular-nums"
          />
        </label>
        <label className="min-w-0 space-y-1 text-center">
          <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400 block uppercase truncate">
            {isHindi ? 'सही अंक (+)' : 'Marks / Right (+)'}
          </span>
          <input
            type="number"
            min="0.25"
            step="0.25"
            value={marksPerQ}
            onChange={(e) => {
              setSelectedPresetId('custom');
              setMarksPerQ(Math.max(0, Number(e.target.value) || 0));
            }}
            className="w-full min-h-[44px] text-center font-black text-xs sm:text-sm rounded-xl border dark:border-slate-700 border-slate-300 bg-white dark:bg-slate-900 outline-none text-emerald-600 dark:text-emerald-400 tabular-nums"
          />
        </label>
        <label className="min-w-0 space-y-1 text-center">
          <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400 block uppercase truncate">
            {isHindi ? 'कटौती (-)' : 'Penalty / Wrong (-)'}
          </span>
          <input
            type="number"
            min="0"
            step="0.05"
            value={penaltyPerQ}
            onChange={(e) => {
              setSelectedPresetId('custom');
              setPenaltyPerQ(Math.max(0, Number(e.target.value) || 0));
            }}
            className="w-full min-h-[44px] text-center font-black text-xs sm:text-sm rounded-xl border dark:border-slate-700 border-slate-300 bg-white dark:bg-slate-900 outline-none text-rose-600 dark:text-rose-400 tabular-nums"
          />
        </label>
        <label className="min-w-0 space-y-1 text-center">
          <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400 block uppercase truncate">
            {isHindi ? 'लक्ष्य कटऑफ' : 'Target Cutoff'}
          </span>
          <input
            type="number"
            min="0"
            step="0.5"
            value={targetCutoff}
            onChange={(e) => setTargetCutoff(Math.max(0, Number(e.target.value) || 0))}
            className="w-full min-h-[44px] text-center font-black text-xs sm:text-sm rounded-xl border dark:border-slate-700 border-slate-300 bg-white dark:bg-slate-900 outline-none text-amber-600 dark:text-amber-400 tabular-nums"
          />
        </label>
      </div>

      {isOverAttempted && (
        <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-300">
          <span className="font-bold">
            {isHindi
              ? `चेतावनी: हल किए गए प्रश्न (${totalAttempted}) कुल प्रश्नों (${totalQuestions}) से अधिक हैं।`
              : `Warning: Attempted questions (${totalAttempted}) exceed Total Questions (${totalQuestions}).`}
          </span>
          <button
            type="button"
            onClick={clampAttemptsToTotal}
            className="px-3 py-2 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs shrink-0 active:scale-[0.98] transition-all"
          >
            {isHindi ? `${totalQuestions} तक सीमित करें` : `Clamp to ${totalQuestions}`}
          </button>
        </div>
      )}

      {/* Question Attempt Categories Inputs */}
      <div className="space-y-2.5 pt-1 min-w-0">
        <h4 className="text-xs font-black dark:text-white text-slate-900 uppercase tracking-wider">
          {isHindi ? 'आपके प्रश्नों का विभाजन (Questions Breakdown):' : 'Attempt Breakdown by Confidence:'}
        </h4>

        {/* 1. 100% Sure Questions */}
        <div className="p-3 sm:p-3.5 rounded-2xl border dark:border-emerald-500/30 border-emerald-200 dark:bg-emerald-950/20 bg-emerald-50/60 space-y-2 min-w-0">
          <div className="flex items-center justify-between text-xs font-bold gap-2 min-w-0">
            <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 min-w-0 flex-1">
              <CheckCircle2 size={15} className="shrink-0" />
              <span className="truncate">{isHindi ? '100% पक्के सवाल (Sure Questions)' : '100% Confident (Sure)'}</span>
            </span>
            <span className="text-xs sm:text-sm font-black shrink-0 px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
              {sureCount} Qs
            </span>
          </div>
          <input
            type="range"
            min="0"
            max="150"
            value={sureCount}
            onChange={(e) => setSureCount(Number(e.target.value))}
            className="w-full accent-emerald-500 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] text-slate-500 font-medium">
            <span>{isHindi ? 'सटीकता: ~100%' : 'Accuracy: ~100%'}</span>
            <span>{isHindi ? 'प्राप्त' : 'Yield'}: +{(sureCount * marksPerQ).toFixed(1)} marks</span>
          </div>
        </div>

        {/* 2. 50-50 Elimination (2 Options Eliminated) */}
        <div className="p-3 sm:p-3.5 rounded-2xl border dark:border-indigo-500/30 border-indigo-200 dark:bg-indigo-950/20 bg-indigo-50/60 space-y-2 min-w-0">
          <div className="flex items-center justify-between text-xs font-bold gap-2 min-w-0">
            <span className="flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400 min-w-0 flex-1">
              <Zap size={15} className="shrink-0" />
              <span className="truncate">{isHindi ? '50-50 एलिमिनेशन (2 विकल्प हटा दिए)' : '50-50 Elimination'}</span>
            </span>
            <span className="text-xs sm:text-sm font-black shrink-0 px-2 py-0.5 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border border-indigo-500/30">
              {fiftyFiftyCount} Qs
            </span>
          </div>
          <input
            type="range"
            min="0"
            max="60"
            value={fiftyFiftyCount}
            onChange={(e) => setFiftyFiftyCount(Number(e.target.value))}
            className="w-full accent-indigo-500 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] text-slate-500 font-medium">
            <span>{isHindi ? 'संभावना: 50%' : 'Prob: 50%'}</span>
            <span className={results.evFifty >= 0 ? 'text-emerald-500 font-bold' : 'text-rose-500'}>
              {isHindi ? 'लाभ' : 'Gain'}: {results.evFifty >= 0 ? `+${results.evFifty.toFixed(2)}` : results.evFifty.toFixed(2)} marks
            </span>
          </div>
        </div>

        {/* 3. 1 Option Eliminated (3 Options Remaining) */}
        <div className="p-3 sm:p-3.5 rounded-2xl border dark:border-amber-500/30 border-amber-200 dark:bg-amber-950/20 bg-amber-50/60 space-y-2 min-w-0">
          <div className="flex items-center justify-between text-xs font-bold gap-2 min-w-0">
            <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400 min-w-0 flex-1">
              <HelpCircle size={15} className="shrink-0" />
              <span className="truncate">{isHindi ? '1 विकल्प एलिमिनेट (3 में से अनुमान)' : '1 Option Eliminated'}</span>
            </span>
            <span className="text-xs sm:text-sm font-black shrink-0 px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
              {oneEliminatedCount} Qs
            </span>
          </div>
          <input
            type="range"
            min="0"
            max="40"
            value={oneEliminatedCount}
            onChange={(e) => setOneEliminatedCount(Number(e.target.value))}
            className="w-full accent-amber-500 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] text-slate-500 font-medium">
            <span>{isHindi ? 'संभावना: 33.3%' : 'Prob: 33.3%'}</span>
            <span className={results.evOne >= 0 ? 'text-emerald-500 font-bold' : 'text-rose-500'}>
              {isHindi ? 'लाभ' : 'Gain'}: {results.evOne >= 0 ? `+${results.evOne.toFixed(2)}` : results.evOne.toFixed(2)} marks
            </span>
          </div>
        </div>

        {/* 4. Pure Wild Guess / Blind Luck */}
        <div className="p-3 sm:p-3.5 rounded-2xl border dark:border-rose-500/30 border-rose-200 dark:bg-rose-950/20 bg-rose-50/60 space-y-2 min-w-0">
          <div className="flex items-center justify-between text-xs font-bold gap-2 min-w-0">
            <span className="flex items-center gap-1.5 text-rose-600 dark:text-rose-400 min-w-0 flex-1">
              <AlertTriangle size={15} className="shrink-0" />
              <span className="truncate">{isHindi ? 'अंधा तुक्का (कोई विकल्प नहीं हटा)' : 'Blind Guess (Wild)'}</span>
            </span>
            <span className="text-xs sm:text-sm font-black shrink-0 px-2 py-0.5 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30">
              {blindGuessCount} Qs
            </span>
          </div>
          <input
            type="range"
            min="0"
            max="30"
            value={blindGuessCount}
            onChange={(e) => setBlindGuessCount(Number(e.target.value))}
            className="w-full accent-rose-500 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] text-slate-500 font-medium">
            <span>{isHindi ? 'संभावना: 25%' : 'Prob: 25%'}</span>
            <span className={results.evBlind >= 0 ? 'text-slate-500 font-bold' : 'text-rose-500 font-black'}>
              {isHindi ? 'अपेक्षित' : 'Expected'}: {results.evBlind.toFixed(2)} marks
            </span>
          </div>
        </div>
      </div>

      {/* RESULTS DISPLAY COCKPIT */}
      <div className="p-4 sm:p-5 rounded-3xl dark:bg-gradient-to-br dark:from-slate-900 dark:via-[#1E293B] dark:to-slate-900 bg-gradient-to-br from-indigo-50/90 via-white to-slate-50 border dark:border-indigo-500/30 border-indigo-200 shadow-md space-y-4">
        <div className="flex items-center justify-between border-b dark:border-slate-700/60 border-slate-200 pb-3">
          <div>
            <span className="text-[10px] font-black uppercase text-indigo-500 dark:text-indigo-400 tracking-wider block">
              {isHindi ? 'सिम्युलेटेड स्कोर परिणाम' : 'SIMULATED SCORE OUTCOME'}
            </span>
            <h3 className="text-base sm:text-lg font-black dark:text-white text-slate-900">
              {isHindi ? 'अनुमानित नेट स्कोर (Expected Score)' : 'Expected Net Score'}
            </h3>
          </div>
          <div className="text-right">
            <div className="text-2xl sm:text-3xl font-black text-indigo-600 dark:text-indigo-400">
              {results.expectedScore}
            </div>
            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 tabular-nums">
              {isHindi ? 'हल:' : 'Attempted:'} {totalAttempted}/{totalQuestions} · {isHindi ? 'छोड़े:' : 'Unattempted:'} {unattemptedCount}
            </span>
          </div>
        </div>

        {/* Unattempted & Accuracy Required Row */}
        <div className="grid grid-cols-2 gap-2 text-center">
          <div className="p-2.5 rounded-xl dark:bg-slate-800/80 bg-white border dark:border-slate-700/40 border-slate-200">
            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block">
              {isHindi ? 'छोड़े गए प्रश्न (Unattempted)' : 'Unattempted Questions'}
            </span>
            <strong className="text-sm font-black text-slate-800 dark:text-slate-200 tabular-nums">
              {unattemptedCount} Qs
            </strong>
          </div>
          <div className="p-2.5 rounded-xl dark:bg-slate-800/80 bg-white border dark:border-slate-700/40 border-slate-200">
            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block">
              {isHindi ? 'कटऑफ हेतु आवश्यक सटीकता' : 'Accuracy Required for Cutoff'}
            </span>
            <strong className="text-sm font-black text-indigo-600 dark:text-indigo-400 tabular-nums">
              {totalAttempted > 0 ? `${results.accuracyRequired}%` : '—'}
            </strong>
          </div>
        </div>

        {/* Score Range & Cut-off Comparison */}
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="p-2.5 rounded-xl dark:bg-slate-800/80 bg-white border dark:border-slate-700/40 border-slate-200">
            <span className="text-[10px] font-bold text-slate-400 block flex items-center justify-center gap-1">
              <TrendingDown size={11} className="text-rose-500" />
              <span>{isHindi ? 'न्यूनतम (Worst)' : 'Worst Case'}</span>
            </span>
            <strong className="text-sm font-black text-rose-500">{results.worstCase}</strong>
          </div>
          <div className="p-2.5 rounded-xl dark:bg-slate-800/80 bg-white border dark:border-slate-700/40 border-slate-200">
            <span className="text-[10px] font-bold text-slate-400 block flex items-center justify-center gap-1">
              <Percent size={11} className="text-indigo-500" />
              <span>{isHindi ? 'लक्ष्य कटऑफ' : 'Target Cutoff'}</span>
            </span>
            <strong className="text-sm font-black dark:text-white text-slate-900">{targetCutoff}</strong>
          </div>
          <div className="p-2.5 rounded-xl dark:bg-slate-800/80 bg-white border dark:border-slate-700/40 border-slate-200">
            <span className="text-[10px] font-bold text-slate-400 block flex items-center justify-center gap-1">
              <TrendingUp size={11} className="text-emerald-500" />
              <span>{isHindi ? 'अधिकतम (Best)' : 'Best Case'}</span>
            </span>
            <strong className="text-sm font-black text-emerald-500">{results.bestCase}</strong>
          </div>
        </div>

        {/* Cut-off Safety Status Badge */}
        <div
          className={`p-3 rounded-2xl flex items-center gap-3 border ${
            results.isAboveCutoff
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
          }`}
        >
          {results.isAboveCutoff ? (
            <ShieldCheck size={22} className="text-emerald-500 shrink-0" />
          ) : (
            <AlertTriangle size={22} className="text-rose-500 shrink-0" />
          )}
          <div className="min-w-0 text-xs">
            <strong className="block font-black text-sm">
              {results.isAboveCutoff
                ? isHindi
                  ? `कट-ऑफ सुरक्षित है (+${results.marginToCutoff} अंक ऊपर)`
                  : `Safe Zone (+${results.marginToCutoff} above Cutoff)`
                : isHindi
                ? `कट-ऑफ से ${Math.abs(results.marginToCutoff)} अंक पीछे`
                : `Below Cutoff by ${Math.abs(results.marginToCutoff)} marks`}
            </strong>
            <span className="text-[11px] opacity-90 block leading-tight">
              {results.isAboveCutoff
                ? isHindi
                  ? 'आपकी वर्तमान रणनीति कट-ऑफ पार करने के लिए गणितीय रूप से पर्याप्त है।'
                  : 'Your strategy achieves positive mathematical expectation above the cutoff.'
                : isHindi
                ? 'कट-ऑफ पार करने के लिए 50-50 एलिमिनेशन वाले अधिक सवालों को अटेम्प्ट करना आवश्यक है।'
                : 'You need to attempt more 50-50 elimination questions to safely clear cutoff.'}
            </span>
          </div>
        </div>

        {/* Topper Mathematical Insights */}
        <div className="p-3.5 rounded-2xl dark:bg-slate-900/60 bg-white border dark:border-slate-700/50 border-slate-200 space-y-2 text-xs leading-relaxed">
          <div className="flex items-center gap-1.5 font-black text-amber-500">
            <Sparkles size={14} />
            <span>{isHindi ? 'टॉपर्स का गणितीय नियम (Topper Insight):' : 'Mathematical Rule of Competitive Exams:'}</span>
          </div>
          <p className="dark:text-slate-300 text-slate-700 font-medium">
            {isHindi ? (
              <>
                <strong>50-50 एलिमिनेशन वाले प्रश्न कभी न छोड़ें!</strong> 1/3 नेगेटिव मार्किंग में भी 50-50 गेस का Expected Score प्रति सवाल <strong>+0.33 अंक</strong> बढ़ाता है। 20 सवालों में यह औसतन <strong>+6 से +7 अतिरिक्त अंक</strong> देता है, जो कट-ऑफ पार कराने में निर्णायक होता है।
              </>
            ) : (
              <>
                <strong>Never skip 50-50 eliminated questions!</strong> Even with 1/3 negative marking, 50-50 elimination yields a positive expected value of <strong>+0.33 marks per question</strong> (+6 to +7 marks over 20 questions).
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
