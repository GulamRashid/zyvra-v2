import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Brain,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Lightbulb,
  RefreshCw,
  Sparkles
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useThemeLanguage } from '../../../context/ThemeLanguageContext';
import useStudentToolboxData from '../../../hooks/useStudentToolboxData';
import { supabase } from '../../../lib/supabase';
import { getFriendlyErrorMessage } from '../../../lib/errors';
import QuestionFormatter from '../../common/QuestionFormatter';
import MathRenderer from '../../common/MathRenderer';

export default function RevisionStudio() {
  const { user } = useAuth();
  const { language } = useThemeLanguage();
  const isHindi = language === 'hi';

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [sourceFilter, setSourceFilter] = useState('all'); // 'all' | 'mistakes' | 'bookmarks'
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [includeMastered, setIncludeMastered] = useState(false);
  const [currentIdx, setCurrentIdx] = useState(0);

  // Per-question active recall state (selected guess + revealed)
  const [pickedOptionByQ, setPickedOptionByQ] = useState({});
  const [revealedByQ, setRevealedByQ] = useState({});

  const [masteredIds, setMasteredIds] = useStudentToolboxData('revision-mastered-ids', []);
  const masteredSet = useMemo(
    () => new Set(Array.isArray(masteredIds) ? masteredIds : []),
    [masteredIds]
  );

  const loadItems = useCallback(async () => {
    if (!supabase || !user?.id) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { data, error: rpcError } = await supabase.rpc('get_revision_studio_items', {
        p_limit: 60,
      });
      if (rpcError) throw rpcError;
      const nextItems = Array.isArray(data?.items) ? data.items : [];
      setItems(nextItems);
    } catch (err) {
      setError(
        getFriendlyErrorMessage(
          err,
          isHindi ? 'रिवीजन प्रश्न लोड नहीं हो सके।' : 'Unable to load revision items.'
        )
      );
    } finally {
      setLoading(false);
    }
  }, [user?.id, isHindi]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const subjects = useMemo(() => {
    const set = new Set(items.map((it) => String(it.subject || 'General').trim()).filter(Boolean));
    return ['all', ...Array.from(set)];
  }, [items]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (sourceFilter === 'mistakes' && !item.is_mistake) return false;
      if (sourceFilter === 'bookmarks' && !item.is_bookmark) return false;
      if (subjectFilter !== 'all' && String(item.subject || 'General').trim() !== subjectFilter) {
        return false;
      }
      if (!includeMastered && masteredSet.has(item.question_id)) return false;
      return true;
    });
  }, [items, sourceFilter, subjectFilter, includeMastered, masteredSet]);

  useEffect(() => {
    setCurrentIdx(0);
  }, [sourceFilter, subjectFilter, includeMastered]);

  const safeIdx = filteredItems.length > 0 ? Math.min(currentIdx, filteredItems.length - 1) : 0;
  const activeItem = filteredItems[safeIdx] || null;

  const toggleMastered = (questionId) => {
    setMasteredIds((prev) => {
      const list = Array.isArray(prev) ? prev : [];
      return list.includes(questionId)
        ? list.filter((id) => id !== questionId)
        : [...list, questionId];
    });
  };

  const mistakeCount = useMemo(() => items.filter((i) => i.is_mistake).length, [items]);
  const bookmarkCount = useMemo(() => items.filter((i) => i.is_bookmark).length, [items]);
  const dueCount = useMemo(
    () => items.filter((i) => !masteredSet.has(i.question_id)).length,
    [items, masteredSet]
  );

  return (
    <section className="space-y-4 min-w-0">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <div className="text-[10px] font-black uppercase text-violet-600 dark:text-violet-400 tracking-wider">
            {isHindi ? 'एक्टिव रिकॉल रिवीजन स्टूडियो' : 'ACTIVE-RECALL REVISION STUDIO'}
          </div>
          <h3 className="text-base sm:text-lg font-black dark:text-white text-slate-900 flex items-center gap-2">
            <Brain size={18} className="text-violet-500 shrink-0" />
            <span>{isHindi ? 'गलतियों व बुकमार्क का त्वरित अभ्यास' : 'Smart Mistake & Bookmark Recall'}</span>
          </h3>
        </div>
        <button
          type="button"
          onClick={loadItems}
          disabled={loading}
          aria-label="Refresh revision items"
          className="px-3 py-2 min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5 active:scale-[0.98] transition-all shrink-0"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          <span className="hidden sm:inline">{isHindi ? 'ताज़ा करें' : 'Refresh'}</span>
        </button>
      </div>

      {/* 3 Source Filter Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1.5 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60 w-full max-w-full min-w-0">
        {[
          { id: 'all', labelEn: `All Due (${dueCount})`, labelHi: `सभी बाकी (${dueCount})` },
          { id: 'mistakes', labelEn: `Mistakes (${mistakeCount})`, labelHi: `गलतियाँ (${mistakeCount})` },
          { id: 'bookmarks', labelEn: `Bookmarks (${bookmarkCount})`, labelHi: `बुकमार्क (${bookmarkCount})` },
        ].map((tab) => {
          const selected = sourceFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSourceFilter(tab.id)}
              className={`px-2 py-2 min-h-[44px] rounded-xl text-[11px] sm:text-xs font-bold transition-all active:scale-[0.98] truncate ${
                selected
                  ? 'bg-violet-600 text-white shadow-xs font-black'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-900/60'
              }`}
            >
              {isHindi ? tab.labelHi : tab.labelEn}
            </button>
          );
        })}
      </div>

      {/* Subject Filter Chips + Mastered Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full pb-0.5">
          {subjects.map((sub) => (
            <button
              key={sub}
              type="button"
              onClick={() => setSubjectFilter(sub)}
              className={`px-3 py-2 min-h-[44px] rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all active:scale-[0.98] ${
                subjectFilter === sub
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {sub === 'all' ? (isHindi ? 'सभी विषय' : 'All Subjects') : sub}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setIncludeMastered((v) => !v)}
          className={`px-3 py-2 min-h-[44px] rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-all active:scale-[0.98] ${
            includeMastered
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
          }`}
        >
          <CheckCircle2 size={14} />
          <span>{isHindi ? 'पूर्ण भी दिखाएं' : 'Show Mastered'}</span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-bold">
          {error}
        </div>
      )}

      {/* Active Recall Card */}
      {loading ? (
        <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 min-h-[260px] animate-pulse space-y-3" aria-busy="true">
          <div className="h-4 w-1/3 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-20 w-full rounded bg-slate-200/80 dark:bg-slate-800/70" />
          <div className="h-11 w-full rounded-xl bg-slate-200/70 dark:bg-slate-800/60" />
          <div className="h-11 w-full rounded-xl bg-slate-200/70 dark:bg-slate-800/60" />
        </div>
      ) : !user?.id ? (
        <div className="p-6 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
          {isHindi
            ? 'अपने टेस्ट की गलतियों और बुकमार्क का अभ्यास करने के लिए साइन इन करें।'
            : 'Sign in to review your test mistakes and bookmarked questions.'}
        </div>
      ) : !activeItem ? (
        <div className="p-6 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
          <Sparkles size={24} className="mx-auto text-emerald-500 opacity-75" />
          <strong className="block text-sm font-black dark:text-white text-slate-900">
            {isHindi ? 'इस फ़िल्टर में कोई प्रश्न बाकी नहीं!' : 'All caught up in this view!'}
          </strong>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {isHindi
              ? 'टेस्ट दें या प्रश्नों को बुकमार्क करें — वे यहाँ स्वतः दिखाई देंगे।'
              : 'Complete a mock test or bookmark questions during practice to revise them here.'}
          </p>
        </div>
      ) : (
        (() => {
          const qId = activeItem.question_id;
          const pickedKey = pickedOptionByQ[qId] || null;
          const isRevealed = Boolean(revealedByQ[qId]);
          const isMastered = masteredSet.has(qId);

          const stemText = isHindi
            ? activeItem.question_text_hi || activeItem.question_text || ''
            : activeItem.question_text || activeItem.question_text_hi || '';

          const explanationText = isHindi
            ? activeItem.explanation_hi || activeItem.explanation || ''
            : activeItem.explanation || activeItem.explanation_hi || '';

          const options = Array.isArray(activeItem.options) ? activeItem.options : [];
          const correctOpt = options.find((o) => o.is_correct) || null;
          const correctKey = correctOpt?.option_key || String(activeItem.correct_answer || '').toUpperCase();

          return (
            <div className="p-4 sm:p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
              {/* Top Meta + Navigation */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25 tabular-nums">
                    {safeIdx + 1} / {filteredItems.length}
                  </span>
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    {activeItem.subject}
                  </span>
                  {activeItem.is_mistake && (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20">
                      {isHindi ? 'टेस्ट गलती' : 'Test Mistake'}
                    </span>
                  )}
                  {activeItem.is_bookmark && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                      <Bookmark size={10} /> {isHindi ? 'बुकमार्क' : 'Bookmarked'}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeIdx <= 0}
                    onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                    aria-label="Previous question"
                    className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-300 disabled:opacity-40 active:scale-[0.98] transition-all"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    type="button"
                    disabled={safeIdx >= filteredItems.length - 1}
                    onClick={() => setCurrentIdx((i) => Math.min(filteredItems.length - 1, i + 1))}
                    aria-label="Next question"
                    className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-300 disabled:opacity-40 active:scale-[0.98] transition-all"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>

              {/* Question Stem */}
              <div
                lang={isHindi ? 'hi' : 'en'}
                className={`text-sm sm:text-base font-bold text-slate-900 dark:text-white ${isHindi ? 'leading-[1.75]' : 'leading-relaxed'}`}
              >
                <QuestionFormatter text={stemText} language={language} />
              </div>

              {/* Interactive Options */}
              <div className="space-y-2">
                {options.map((opt) => {
                  const key = opt.option_key;
                  const optText = isHindi ? opt.hi || opt.en : opt.en || opt.hi;
                  const isPicked = pickedKey === key;
                  const isRight = Boolean(opt.is_correct || (correctKey && key === correctKey));

                  let cardCls =
                    'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-slate-800 dark:text-slate-200 hover:border-indigo-400';
                  if (isRevealed) {
                    if (isRight) {
                      cardCls =
                        'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-100 font-bold';
                    } else if (isPicked && !isRight) {
                      cardCls =
                        'border-rose-500 bg-rose-50 dark:bg-rose-950/30 text-rose-900 dark:text-rose-100';
                    }
                  } else if (isPicked) {
                    cardCls =
                      'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/30 text-indigo-900 dark:text-indigo-100 font-semibold';
                  }

                  return (
                    <button
                      key={opt.id || key}
                      type="button"
                      onClick={() => setPickedOptionByQ((p) => ({ ...p, [qId]: key }))}
                      className={`w-full text-left p-3 min-h-[48px] rounded-2xl border flex items-start gap-3 transition-all active:scale-[0.99] ${cardCls}`}
                    >
                      <span className="w-7 h-7 rounded-full border border-current/25 flex items-center justify-center text-xs font-black shrink-0 mt-0.5">
                        {key}
                      </span>
                      <span
                        lang={isHindi ? 'hi' : 'en'}
                        className={`text-xs sm:text-sm flex-1 ${isHindi ? 'leading-[1.75]' : 'leading-relaxed'}`}
                      >
                        <MathRenderer>{optText}</MathRenderer>
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Active Recall Actions */}
              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRevealedByQ((p) => ({ ...p, [qId]: !p[qId] }))}
                  className="flex-1 px-4 py-2.5 min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-black flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
                >
                  {isRevealed ? <EyeOff size={16} /> : <Eye size={16} />}
                  <span>
                    {isRevealed
                      ? isHindi ? 'उत्तर छिपाएं' : 'Hide Answer & Explanation'
                      : isHindi ? 'उत्तर व व्याख्या देखें' : 'Reveal Answer & Explanation'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => toggleMastered(qId)}
                  className={`px-4 py-2.5 min-h-[44px] rounded-xl border text-xs sm:text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all ${
                    isMastered
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-emerald-500'
                  }`}
                >
                  <CheckCircle2 size={16} />
                  <span>
                    {isMastered
                      ? isHindi ? 'रिवाइज़्ड ✓' : 'Mastered ✓'
                      : isHindi ? 'पूर्ण चिह्नित करें' : 'Mark Revised'}
                  </span>
                </button>
              </div>

              {/* Revealed Explanation & Distractor Notes */}
              {isRevealed && (
                <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-500/30 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-black text-amber-700 dark:text-amber-300">
                    <Lightbulb size={15} />
                    <span>
                      {isHindi
                        ? `सही उत्तर: विकल्प ${correctKey}`
                        : `Correct Answer: Option ${correctKey}`}
                    </span>
                  </div>
                  {explanationText ? (
                    <div
                      lang={isHindi ? 'hi' : 'en'}
                      className={`text-xs sm:text-sm text-slate-800 dark:text-slate-200 ${isHindi ? 'leading-[1.75]' : 'leading-relaxed'}`}
                    >
                      <MathRenderer>{explanationText}</MathRenderer>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {isHindi ? 'इस प्रश्न के लिए अतिरिक्त व्याख्या उपलब्ध नहीं है।' : 'No additional explanation recorded.'}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })()
      )}
    </section>
  );
}
