import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, CheckCircle2, ChevronDown, ChevronUp, Plus, RotateCcw, Shuffle, Sparkles, Zap } from 'lucide-react';
import { useThemeLanguage } from '../../../context/ThemeLanguageContext';
import useStudentToolboxData from '../../../hooks/useStudentToolboxData';
import useSwipeGesture from '../../../hooks/useSwipeGesture';
import { FLASHCARD_STARTER_DECKS } from '../../../data/flashcardStarterDecks';
import { FREE_FLASHCARDS_LIMIT, PRO_FLASHCARDS_LIMIT } from '../../../lib/studentToolbox';

const MASTERY_STORAGE_KEY = 'zyvra-flashcard-mastery-v1';

function readMasteryMap() {
  try {
    const raw = window.localStorage.getItem(MASTERY_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export default function Flashcards({ isPremium = false, onUnlock = null }) {
  const { t, language } = useThemeLanguage();
  const isHindi = language === 'hi';
  const [cards, setCards, syncState] = useStudentToolboxData('flashcards', []);
  const [activeDeckId, setActiveDeckId] = useState(FLASHCARD_STARTER_DECKS[0].id);
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [masteryMap, setMasteryMap] = useState(readMasteryMap);
  const [shuffledOrder, setShuffledOrder] = useState(null);
  const cardStageRef = useRef(null);

  const maxLimit = isPremium ? PRO_FLASHCARDS_LIMIT : FREE_FLASHCARDS_LIMIT;
  const isLimitReached = cards.length >= maxLimit;

  const activeDeckCards = useMemo(() => {
    const base = activeDeckId === 'custom'
      ? cards
      : (FLASHCARD_STARTER_DECKS.find((d) => d.id === activeDeckId)?.cards || []).map((c) => ({
          id: c.id,
          front: isHindi ? c.frontHi : c.frontEn,
          back: isHindi ? c.backHi : c.backEn,
          isBuiltIn: true
        }));
    if (shuffledOrder && shuffledOrder.deckId === activeDeckId && shuffledOrder.ids.length === base.length) {
      const byId = new Map(base.map((c) => [c.id, c]));
      return shuffledOrder.ids.map((id) => byId.get(id)).filter(Boolean);
    }
    return base;
  }, [activeDeckId, cards, isHindi, shuffledOrder]);

  const masteredCount = useMemo(
    () => activeDeckCards.filter((c) => masteryMap[c.id] === 'mastered').length,
    [activeDeckCards, masteryMap]
  );

  const safeIndex = activeDeckCards.length ? ((activeIndex % activeDeckCards.length) + activeDeckCards.length) % activeDeckCards.length : 0;
  const activeCard = activeDeckCards[safeIndex] || null;

  const setCardMastery = (cardId, status) => {
    setMasteryMap((prev) => {
      const next = { ...prev, [cardId]: status };
      try {
        window.localStorage.setItem(MASTERY_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage failures
      }
      return next;
    });
    if (activeDeckCards.length > 1) {
      setActiveIndex((current) => (current + 1) % activeDeckCards.length);
      setRevealed(false);
    }
  };

  const addCard = (event) => {
    event.preventDefault();
    if (!front.trim() || !back.trim()) return;

    if (!isPremium && cards.length >= FREE_FLASHCARDS_LIMIT) {
      if (onUnlock) onUnlock();
      return;
    }

    if (cards.length >= PRO_FLASHCARDS_LIMIT) return;

    setCards((current) => [
      ...current,
      {
        id: `fc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        front: front.trim().slice(0, 500),
        back: back.trim().slice(0, 1000)
      }
    ]);
    setActiveDeckId('custom');
    setActiveIndex(cards.length);
    setRevealed(false);
    setFront('');
    setBack('');
    setShowCreateForm(false);
  };

  const shuffle = () => {
    const ids = activeDeckCards.map((c) => c.id).sort(() => Math.random() - 0.5);
    setShuffledOrder({ deckId: activeDeckId, ids });
    setActiveIndex(0);
    setRevealed(false);
  };

  const move = (step) => {
    if (!activeDeckCards.length) return;
    setActiveIndex((current) => (current + step + activeDeckCards.length) % activeDeckCards.length);
    setRevealed(false);
  };

  const { swipeHandlers: cardSwipeHandlers } = useSwipeGesture({
    targetRef: cardStageRef,
    canSwipeLeft: activeDeckCards.length > 1,
    canSwipeRight: activeDeckCards.length > 1,
    onSwipeLeft: () => move(1),
    onSwipeRight: () => move(-1)
  });

  return (
    <section className="toolbox-section mini-tool space-y-4">
      {/* Header */}
      <div className="section-heading flex items-start justify-between gap-2">
        <div>
          <div className="eyebrow">{t('tbRevisionEyebrow')}</div>
          <h3 className="text-base sm:text-lg font-black dark:text-white text-slate-900 flex items-center gap-2">
            <BookOpen size={18} /> {t('tbFlashcardsTitle')}
          </h3>
        </div>
        <span className="text-xs text-slate-500 font-semibold" role="status">
          {t(
            syncState === 'syncing'
              ? 'tbSyncing'
              : syncState === 'synced'
              ? 'tbSynced'
              : syncState === 'offline'
              ? 'tbOfflineLocalSave'
              : 'tbNotesLocalOnly'
          )}
        </span>
      </div>

      {/* Tier Quota & Upgrade Banner */}
      {isPremium ? (
        <div className="flex items-center justify-between gap-2 rounded-2xl bg-gradient-to-r from-amber-500/15 via-indigo-500/10 to-transparent p-3.5 border border-amber-500/30">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-500 dark:text-amber-400">
            <Sparkles size={16} />
            <span>{isHindi ? 'प्रो फ्लैशकार्ड्स सक्रिय' : 'Pro Flashcards Active'}</span>
          </div>
          <span className="text-xs font-extrabold text-slate-600 dark:text-slate-300">
            {cards.length} / {PRO_FLASHCARDS_LIMIT} {isHindi ? 'कार्ड' : 'cards'}
          </span>
        </div>
      ) : (
        <div className="rounded-2xl dark:bg-slate-800/80 bg-slate-100 p-3.5 border dark:border-slate-700/60 border-slate-200 space-y-2.5">
          <div className="flex items-center justify-between text-xs font-bold">
            <span className="dark:text-slate-300 text-slate-700 flex items-center gap-1.5">
              <span>{isHindi ? '🎯 फ्री कोटा:' : '🎯 Free Tier Quota:'}</span>
              <strong className="text-indigo-600 dark:text-indigo-400">
                {cards.length} / {FREE_FLASHCARDS_LIMIT} {isHindi ? 'कार्ड' : 'Cards'}
              </strong>
            </span>
            {onUnlock && (
              <button
                type="button"
                onClick={onUnlock}
                className="text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 font-black"
              >
                <Zap size={13} />
                <span>{isHindi ? 'अनलॉक करें' : 'Unlock Unlimited'}</span>
              </button>
            )}
          </div>
          <div className="w-full bg-slate-200 dark:bg-slate-700 rounded-full h-2 overflow-hidden">
            <div
              className={`h-full transition-colors rounded-full ${
                isLimitReached ? 'bg-amber-500' : 'bg-indigo-600'
              }`}
              style={{ width: `${Math.min(100, (cards.length / FREE_FLASHCARDS_LIMIT) * 100)}%` }}
            />
          </div>
          {isLimitReached && (
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <span className="text-amber-600 dark:text-amber-300 font-semibold">
                {isHindi
                  ? 'फ्री कार्ड सीमा पूरी (10/10)। असीमित एक्टिव रिकॉल कार्ड्स के लिए अपग्रेड करें!'
                  : 'Free card limit reached (10/10). Upgrade for unlimited active recall cards!'}
              </span>
              {onUnlock && (
                <button
                  type="button"
                  onClick={onUnlock}
                  className="w-full sm:w-auto px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shrink-0 text-center"
                >
                  {isHindi ? 'अपग्रेड करें' : 'Upgrade'}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Deck Selector Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 w-full max-w-full">
        {FLASHCARD_STARTER_DECKS.map((deck) => (
          <button
            key={deck.id}
            type="button"
            onClick={() => {
              setActiveDeckId(deck.id);
              setActiveIndex(0);
              setRevealed(false);
              setShuffledOrder(null);
            }}
            className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-colors min-h-[38px] ${
              activeDeckId === deck.id
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'dark:bg-slate-800 bg-slate-100 dark:text-slate-300 text-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {isHindi ? deck.titleHi : deck.titleEn} ({deck.cards.length})
          </button>
        ))}
        <button
          key="custom"
          type="button"
          onClick={() => {
            setActiveDeckId('custom');
            setActiveIndex(0);
            setRevealed(false);
            setShuffledOrder(null);
          }}
          className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-colors min-h-[38px] ${
            activeDeckId === 'custom'
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'dark:bg-slate-800 bg-slate-100 dark:text-slate-300 text-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
          }`}
        >
          {isHindi ? 'मेरे कस्टम कार्ड्स' : 'My Custom Cards'} ({cards.length})
        </button>
      </div>

      {/* Mastery Progress Bar */}
      {activeDeckCards.length > 0 && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs font-bold">
          <span className="text-emerald-700 dark:text-emerald-300">
            {isHindi ? `महारत (Mastered): ${masteredCount} / ${activeDeckCards.length}` : `Mastered: ${masteredCount} / ${activeDeckCards.length}`}
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {Math.round((masteredCount / activeDeckCards.length) * 100)}%
          </span>
        </div>
      )}

      {/* Card Presentation (supports smooth horizontal swipe) */}
      {activeCard ? (
        <div className="grid gap-3" {...cardSwipeHandlers}>
          <button
            ref={cardStageRef}
            type="button"
            onClick={() => setRevealed((current) => !current)}
            aria-label={t('tbFlashcardReveal')}
            className="grid min-h-44 place-items-center rounded-2xl border border-indigo-500/20 bg-indigo-500/5 p-5 sm:p-6 text-center text-base sm:text-lg font-bold leading-relaxed dark:text-slate-100 hover:border-indigo-500/40 transition-colors cursor-pointer"
          >
            <span>
              <small className="mb-3 block text-xs font-black uppercase tracking-wider text-indigo-500">
                {t(revealed ? 'tbFlashcardAnswer' : 'tbFlashcardQuestion')} ({isHindi ? 'पलटने के लिए टैप करें' : 'Tap to flip'})
              </small>
              {revealed ? activeCard.back : activeCard.front}
            </span>
          </button>

          {/* Spaced Repetition Self-Rating Buttons when flipped */}
          {revealed && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setCardMastery(activeCard.id, 'review')}
                className="py-2.5 px-3 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-extrabold flex items-center justify-center gap-1.5 min-h-[44px] transition-colors"
              >
                <RotateCcw size={14} />
                <span>{isHindi ? 'दोबारा देखें' : 'Needs Review'}</span>
              </button>
              <button
                type="button"
                onClick={() => setCardMastery(activeCard.id, 'mastered')}
                className="py-2.5 px-3 rounded-xl border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-xs font-extrabold flex items-center justify-center gap-1.5 min-h-[44px] transition-colors"
              >
                <CheckCircle2 size={14} />
                <span>{isHindi ? 'याद हो गया ✓' : 'Got It ✓'}</span>
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => move(-1)}
              aria-label={t('tbPreviousCard')}
              className="grid min-h-11 min-w-11 place-items-center rounded-xl border dark:border-slate-700 border-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <ArrowLeft size={18} />
            </button>
            <span className="text-sm font-bold">
              {safeIndex + 1} / {activeDeckCards.length}
            </span>
            <button
              type="button"
              onClick={() => move(1)}
              aria-label={t('tbNextCard')}
              className="grid min-h-11 min-w-11 place-items-center rounded-xl border dark:border-slate-700 border-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <ArrowRight size={18} />
            </button>
            <button
              type="button"
              onClick={shuffle}
              className="button button-outline min-h-11 flex items-center gap-1.5"
            >
              <Shuffle size={15} /> {t('tbShuffle')}
            </button>
          </div>
          {!activeCard.isBuiltIn && (
            <button
              type="button"
              onClick={() => {
                setCards((current) => current.filter((item) => item.id !== activeCard.id));
                setActiveIndex(0);
                setRevealed(false);
              }}
              className="min-h-10 justify-self-end text-xs font-bold text-rose-500 hover:underline"
            >
              {t('tbDeleteCard')}
            </button>
          )}
        </div>
      ) : (
        <div className="empty-content p-6 rounded-2xl border dark:border-slate-800 border-slate-200 text-center">
          {t('tbFlashcardsEmpty')}
        </div>
      )}

      {/* Collapsible Add Card Form */}
      <div className="border-t border-slate-200 pt-3 dark:border-slate-700 space-y-2.5">
        <button
          type="button"
          onClick={() => setShowCreateForm((prev) => !prev)}
          className="w-full py-2.5 px-3.5 rounded-xl border border-dashed border-indigo-400/50 dark:border-indigo-500/40 bg-indigo-50/50 dark:bg-indigo-950/20 text-indigo-700 dark:text-indigo-300 text-xs font-extrabold flex items-center justify-between gap-2 min-h-[44px] hover:bg-indigo-100/60 dark:hover:bg-indigo-950/40 transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <Plus size={15} />
            <span>{isHindi ? '+ कस्टम फ्लैशकार्ड बनाएँ' : '+ Create Custom Flashcard'}</span>
          </span>
          {showCreateForm ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>

        {showCreateForm && (
          <form onSubmit={addCard} className="grid gap-2 p-3 rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/60 dark:bg-slate-800/40">
            <label className="field-label">
              {t('tbFlashcardQuestion')}
              <textarea
                rows={2}
                className="sticky-notes-textarea"
                maxLength={500}
                value={front}
                onChange={(event) => setFront(event.target.value)}
                placeholder={t('tbFlashcardQuestionHint')}
              />
            </label>
            <label className="field-label">
              {t('tbFlashcardAnswer')}
              <textarea
                rows={2}
                className="sticky-notes-textarea"
                maxLength={1000}
                value={back}
                onChange={(event) => setBack(event.target.value)}
                placeholder={t('tbFlashcardAnswerHint')}
              />
            </label>

            {isLimitReached && !isPremium ? (
              <button
                type="button"
                onClick={onUnlock}
                className="button bg-gradient-to-r from-amber-400 to-yellow-500 text-slate-950 font-black min-h-11 shadow-glowGold flex items-center justify-center gap-1.5"
              >
                <Zap size={16} /> Unlock Unlimited Flashcards
              </button>
            ) : (
              <button
                type="submit"
                disabled={!front.trim() || !back.trim()}
                className="button button-gold min-h-11 flex items-center justify-center gap-1.5"
              >
                <Plus size={15} /> {t('tbAddFlashcard')}
              </button>
            )}
          </form>
        )}
      </div>
    </section>
  );
}
