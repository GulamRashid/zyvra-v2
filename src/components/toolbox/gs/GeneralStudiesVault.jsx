import { useEffect, useMemo, useState } from 'react';
import { Atom, BookOpen, Coins, Landmark, Search, Star } from 'lucide-react';
import { useThemeLanguage } from '../../../context/ThemeLanguageContext';
import useStudentToolboxData from '../../../hooks/useStudentToolboxData';

const GS_SUBJECTS = [
  {
    id: 'historyBihar',
    labelEn: 'History & Bihar',
    labelHi: 'इतिहास एवं बिहार',
    Icon: Landmark,
    loader: async () => {
      const mod = await import('../../../data/gs/historyBihar');
      return mod.HISTORY_BIHAR_SECTIONS;
    },
  },
  {
    id: 'generalScience',
    labelEn: 'General Science',
    labelHi: 'सामान्य विज्ञान',
    Icon: Atom,
    loader: async () => {
      const mod = await import('../../../data/gs/generalScience');
      return mod.GENERAL_SCIENCE_SECTIONS;
    },
  },
  {
    id: 'indianEconomy',
    labelEn: 'Indian Economy',
    labelHi: 'भारतीय अर्थव्यवस्था',
    Icon: Coins,
    loader: async () => {
      const mod = await import('../../../data/gs/indianEconomy');
      return mod.INDIAN_ECONOMY_SECTIONS;
    },
  },
];

export default function GeneralStudiesVault() {
  const { language } = useThemeLanguage();
  const isHindi = language === 'hi';

  const [activeSubject, setActiveSubject] = useState('historyBihar');
  const [sectionsBySubject, setSectionsBySubject] = useState({});
  const [loadingSubject, setLoadingSubject] = useState(false);
  const [activeSectionId, setActiveSectionId] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [starredOnly, setStarredOnly] = useState(false);

  const [starredIds, setStarredIds] = useStudentToolboxData('gs-vault-stars', []);
  const starredSet = useMemo(
    () => new Set(Array.isArray(starredIds) ? starredIds : []),
    [starredIds]
  );

  useEffect(() => {
    let cancelled = false;
    if (sectionsBySubject[activeSubject]) return undefined;

    const subjectDef = GS_SUBJECTS.find((s) => s.id === activeSubject);
    if (!subjectDef) return undefined;

    setLoadingSubject(true);
    subjectDef
      .loader()
      .then((sections) => {
        if (!cancelled) {
          setSectionsBySubject((prev) => ({ ...prev, [activeSubject]: sections || [] }));
        }
      })
      .catch((err) => {
        console.warn('Unable to load GS sections:', err?.message || err);
      })
      .finally(() => {
        if (!cancelled) setLoadingSubject(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeSubject, sectionsBySubject]);

  const currentSections = useMemo(() => sectionsBySubject[activeSubject] || [], [sectionsBySubject, activeSubject]);

  const toggleStar = (itemId) => {
    setStarredIds((prev) => {
      const list = Array.isArray(prev) ? prev : [];
      return list.includes(itemId) ? list.filter((id) => id !== itemId) : [...list, itemId];
    });
  };

  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return currentSections
      .filter((sec) => activeSectionId === 'all' || sec.id === activeSectionId)
      .map((sec) => {
        const items = (sec.items || []).filter((item) => {
          if (starredOnly && !starredSet.has(item.id)) return false;
          if (!q) return true;
          const hay = `${item.tag || ''} ${item.titleEn} ${item.titleHi} ${item.detailEn} ${item.detailHi}`.toLowerCase();
          return hay.includes(q);
        });
        return { ...sec, items };
      })
      .filter((sec) => sec.items.length > 0);
  }, [currentSections, activeSectionId, searchQuery, starredOnly, starredSet]);

  return (
    <section className="space-y-4 min-w-0">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <div className="text-[10px] font-black uppercase text-emerald-600 dark:text-emerald-400 tracking-wider">
            {isHindi ? 'NCERT एवं BPSC उच्च-उपयोगी सारांश' : 'NCERT & BPSC HIGH-YIELD VAULT'}
          </div>
          <h3 className="text-base sm:text-lg font-black dark:text-white text-slate-900 flex items-center gap-2">
            <BookOpen size={18} className="text-emerald-500 shrink-0" />
            <span>{isHindi ? 'सामान्य अध्ययन (GS) रिवीजन वॉल्ट' : 'General Studies Revision Vault'}</span>
          </h3>
        </div>
      </div>

      {/* Subject Tabs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-1.5 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60">
        {GS_SUBJECTS.map(({ id, labelEn, labelHi, Icon }) => {
          const isSelected = activeSubject === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setActiveSubject(id);
                setActiveSectionId('all');
              }}
              className={`px-3 py-2 min-h-[44px] rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] ${
                isSelected
                  ? 'bg-emerald-600 text-white shadow-xs font-black'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-900/60'
              }`}
            >
              <Icon size={14} className="shrink-0" />
              <span className="truncate">{isHindi ? labelHi : labelEn}</span>
            </button>
          );
        })}
      </div>

      {/* Search + Starred Filter */}
      <div className="flex flex-col sm:flex-row gap-2">
        <label className="relative flex-1 min-w-0">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={isHindi ? 'विषय, वर्ष या तथ्य खोजें...' : 'Search facts, years, vitamins, schemes...'}
            className="w-full min-h-[44px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm text-slate-900 dark:text-white outline-none focus:border-emerald-500"
          />
        </label>
        <button
          type="button"
          onClick={() => setStarredOnly((v) => !v)}
          className={`px-3.5 py-2 min-h-[44px] rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 transition-all active:scale-[0.98] ${
            starredOnly
              ? 'bg-amber-500 text-slate-950 border-amber-500 font-black'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
          }`}
        >
          <Star size={14} className={starredOnly ? 'fill-slate-950' : 'text-amber-500'} />
          <span>{isHindi ? `तारांकित (${starredSet.size})` : `Starred (${starredSet.size})`}</span>
        </button>
      </div>

      {/* Section Filter Pills */}
      {currentSections.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 w-full max-w-full min-w-0">
          <button
            type="button"
            onClick={() => setActiveSectionId('all')}
            className={`px-3 py-2 min-h-[44px] rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all active:scale-[0.98] ${
              activeSectionId === 'all'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {isHindi ? 'सभी' : 'All Topics'}
          </button>
          {currentSections.map((sec) => (
            <button
              key={sec.id}
              type="button"
              onClick={() => setActiveSectionId(sec.id)}
              className={`px-3 py-2 min-h-[44px] rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all active:scale-[0.98] ${
                activeSectionId === sec.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {isHindi ? sec.titleHi : sec.titleEn}
            </button>
          ))}
        </div>
      )}

      {/* Content Cards */}
      {loadingSubject && currentSections.length === 0 ? (
        <div className="space-y-2.5" aria-busy="true">
          <div className="h-24 rounded-2xl bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
          <div className="h-24 rounded-2xl bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
        </div>
      ) : filteredSections.length === 0 ? (
        <div className="p-6 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
          {isHindi ? 'कोई संबंधित तथ्य नहीं मिला।' : 'No matching GS facts found.'}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredSections.map((sec) => (
            <div key={sec.id} className="space-y-2">
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                {isHindi ? sec.titleHi : sec.titleEn}
              </h4>
              <div className="space-y-2">
                {sec.items.map((item) => {
                  const isStarred = starredSet.has(item.id);
                  return (
                    <article
                      key={item.id}
                      className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          {item.tag && (
                            <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-black bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                              {item.tag}
                            </span>
                          )}
                          <h5
                            lang={isHindi ? 'hi' : 'en'}
                            className={`text-sm font-black text-slate-900 dark:text-white ${isHindi ? 'leading-[1.75]' : 'leading-snug'}`}
                          >
                            {isHindi ? item.titleHi : item.titleEn}
                          </h5>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleStar(item.id)}
                          aria-label={isStarred ? 'Remove star' : 'Star for revision'}
                          className="w-11 h-11 min-w-[44px] min-h-[44px] -mt-1 -mr-1 rounded-xl flex items-center justify-center text-slate-400 hover:text-amber-500 hover:bg-amber-500/10 transition-all active:scale-[0.98] shrink-0"
                        >
                          <Star size={16} className={isStarred ? 'fill-amber-500 text-amber-500' : ''} />
                        </button>
                      </div>
                      <p
                        lang={isHindi ? 'hi' : 'en'}
                        className={`text-xs sm:text-sm text-slate-700 dark:text-slate-300 ${isHindi ? 'leading-[1.75]' : 'leading-relaxed'}`}
                      >
                        {isHindi ? item.detailHi : item.detailEn}
                      </p>
                    </article>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
