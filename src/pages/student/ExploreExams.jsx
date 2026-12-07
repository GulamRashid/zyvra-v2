import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, BookOpen, CheckCircle2, Crown, Folder, GraduationCap, Search, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import ContentIcon from '../../components/common/ContentIcon';
import CheckoutModal from '../../components/common/CheckoutModal';
import useContentCatalog from '../../hooks/useContentCatalog';
import useSmoothSwipe from '../../hooks/useSmoothSwipe';
import { normalizeAccessResult } from '../../lib/commerce';
import { getExamCategory, isPublished, sortContentItems } from '../../lib/content';
import { useAuth } from '../../context/AuthContext';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';

const DEFAULT_FULL_PASS = {
  title: 'ZYVRA All-Access Full Pass',
  subtitle: 'सभी परीक्षाओं, टेस्ट्स और टूल्स का 1 साल का अनलिमिटेड एक्सेस',
  price: 499,
  validity_days: 365,
  is_active: true,
  show_banner: true,
  banner_image_url: '',
  cta_text: '',
  include_all: true,
  included_exam_ids: [],
  included_tool_ids: ['mistake-notebook', 'flashcards', 'math-shortcuts', 'formula-sheet', 'polity-articles', 'risk-simulator']
};

export default function ExploreExams() {
  const { exams, folders, chapters, loading, error } = useContentCatalog();
  const { user, supabase, accountAccess } = useAuth();
  const { language } = useThemeLanguage();
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [search, setSearch] = useState('');
  const [fullPassConfig, setFullPassConfig] = useState(DEFAULT_FULL_PASS);
  const [hasFullPass, setHasFullPass] = useState(false);
  const [userGrants, setUserGrants] = useState([]);
  const [accessLoaded, setAccessLoaded] = useState(!supabase || !user?.id);
  const [activeHubTab, setActiveHubTab] = useState('explore'); // 'my' | 'explore'
  const [tabInitialized, setTabInitialized] = useState(false);
  const [checkout, setCheckout] = useState(null);
  const [bannerImageFailed, setBannerImageFailed] = useState(false);

  // Load platform full pass configuration and verify user access
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const loadFullPass = async () => {
      try {
        const { data } = await supabase
          .from('platform_settings')
          .select('setting_value, value')
          .or('setting_key.eq.full_pass_config,key.eq.full_pass_config')
          .maybeSingle();

        if (!active) return;
        let val = data?.setting_value ?? data?.value;
        if (typeof val === 'string') {
          try { val = JSON.parse(val); } catch { val = null; }
        }
        if (val && typeof val === 'object') {
          setBannerImageFailed(false);
          setFullPassConfig((prev) => ({
            ...prev,
            ...val,
            price: val.price !== undefined ? Number(val.price) : prev.price,
            validity_days: val.validity_days !== undefined ? Number(val.validity_days) : prev.validity_days,
            is_active: val.is_active !== false,
            show_banner: val.show_banner !== false,
            banner_image_url: typeof val.banner_image_url === 'string' ? val.banner_image_url.trim() : '',
            cta_text: typeof val.cta_text === 'string' ? val.cta_text.trim() : '',
            include_all: val.include_all !== false
          }));
        } else if (!data) {
          // Auto-seed default row in platform_settings if missing
          supabase
            .from('platform_settings')
            .upsert({
              setting_key: 'full_pass_config',
              key: 'full_pass_config',
              setting_value: DEFAULT_FULL_PASS
            }, { onConflict: 'setting_key' })
            .then(() => {})
            .catch(() => {});
        }

        if (user?.id) {
          const [{ data: accessData }, { data: grantRows }] = await Promise.all([
            supabase.rpc('check_user_access', {
              p_user_id: user.id,
              p_item_type: 'full_pass',
              p_item_id: 'global'
            }),
            supabase
              .from('user_access')
              .select('item_type, item_id, is_active, status, expires_at')
              .eq('user_id', user.id)
          ]);
          if (active) {
            setHasFullPass(normalizeAccessResult(accessData));
            const nowMs = Date.now();
            setUserGrants(
              (grantRows || []).filter((g) => {
                if (g.is_active === false) return false;
                if (g.status && !['active', 'granted', 'lifetime'].includes(String(g.status).toLowerCase())) return false;
                if (g.expires_at && Date.parse(g.expires_at) <= nowMs) return false;
                return true;
              })
            );
          }
        } else if (active) {
          setHasFullPass(false);
          setUserGrants([]);
        }
      } catch (e) {
        console.warn('Could not load full pass config in ExploreExams:', e);
      } finally {
        if (active) setAccessLoaded(true);
      }
    };
    setAccessLoaded(false);
    setTabInitialized(false);
    void loadFullPass();
    return () => { active = false; };
  }, [supabase, user?.id]);

  const effectiveHasFullPass = hasFullPass || Boolean(accountAccess?.ready && accountAccess?.isPremium);

  // Determine which published exams the user has purchased / unlocked
  const myExamIds = useMemo(() => {
    const publishedExams = exams.filter(isPublished);
    const publishedIdSet = new Set(publishedExams.map((e) => e.id));
    if (effectiveHasFullPass) {
      return publishedIdSet;
    }
    const ids = new Set();
    const folderById = new Map(folders.map((f) => [f.id, f]));
    userGrants.forEach((g) => {
      if (g.item_type === 'exam' && g.item_id && publishedIdSet.has(g.item_id)) {
        ids.add(g.item_id);
      } else if (g.item_type === 'folder' && g.item_id) {
        const f = folderById.get(g.item_id);
        if (f?.exam_id && publishedIdSet.has(f.exam_id)) ids.add(f.exam_id);
      } else if (g.item_type === 'chapter' && g.item_id) {
        const ch = chapters.find((c) => c.id === g.item_id);
        const f = ch ? folderById.get(ch.folder_id) : null;
        if (f?.exam_id && publishedIdSet.has(f.exam_id)) ids.add(f.exam_id);
      } else if (g.item_type === 'full_pass') {
        publishedExams.forEach((e) => ids.add(e.id));
      }
    });
    return ids;
  }, [exams, folders, chapters, userGrants, effectiveHasFullPass]);

  const hasPurchasedExams = myExamIds.size > 0;

  const switchHubTab = (nextTab) => {
    setActiveHubTab(nextTab);
    setSelectedCategory('All');
  };

  useEffect(() => {
    if (!tabInitialized && !loading && accessLoaded) {
      setActiveHubTab(hasPurchasedExams ? 'my' : 'explore');
      setTabInitialized(true);
    }
  }, [tabInitialized, loading, accessLoaded, hasPurchasedExams]);

  const effectiveTab = hasPurchasedExams ? activeHubTab : 'explore';

  const { containerRef: examsTabSwipeRef, swipeHandlers: examsTabSwipeHandlers } = useSmoothSwipe({
    tabs: ['my', 'explore'],
    activeTab: effectiveTab,
    onTabChange: switchHubTab,
    disabled: !hasPurchasedExams,
  });

  // Dynamically derive categories and counts for the active tab
  const categories = useMemo(() => {
    const published = exams.filter(isPublished);
    const scoped = hasPurchasedExams && effectiveTab === 'my'
      ? published.filter((exam) => myExamIds.has(exam.id))
      : published;
    const catMap = new Map();
    catMap.set('All', scoped.length);

    scoped.forEach((exam) => {
      const cat = getExamCategory(exam);
      catMap.set(cat, (catMap.get(cat) || 0) + 1);
    });

    return Array.from(catMap.entries()).map(([name, count]) => ({
      name,
      count
    }));
  }, [exams, hasPurchasedExams, effectiveTab, myExamIds]);

  const visibleExams = useMemo(() => {
    const filtered = exams.filter((exam) => {
      if (!isPublished(exam)) return false;
      if (hasPurchasedExams && effectiveTab === 'my' && !myExamIds.has(exam.id)) return false;
      if (selectedCategory !== 'All') {
        const cat = getExamCategory(exam);
        if (cat.toLowerCase() !== selectedCategory.toLowerCase()) return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return `${exam.title} ${exam.slug} ${exam.description || ''} ${getExamCategory(exam)}`.toLowerCase().includes(q);
      }
      return true;
    });

    return sortContentItems(filtered);
  }, [exams, hasPurchasedExams, effectiveTab, myExamIds, selectedCategory, search]);

  return (
    <div
      ref={examsTabSwipeRef}
      className="w-full max-w-4xl min-w-0 mx-auto space-y-4 sm:space-y-5 pb-10 text-slate-900 dark:text-slate-100 overflow-x-hidden"
      {...examsTabSwipeHandlers}
    >
      {/* Page Heading Banner */}
        <div className="rounded-3xl dark:bg-slate-900/90 bg-white border dark:border-slate-800 border-slate-200/80 p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-500 text-sm">
                <GraduationCap size={16} />
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                {language === 'hi' ? 'पाठ्यक्रम एक्सप्लोरर' : 'Syllabus Explorer'}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold dark:text-white text-slate-900 tracking-tight">
              {language === 'hi' ? 'परीक्षाएं और पाठ्यक्रम' : 'Explore Exams'}
            </h1>
            <p className="text-xs dark:text-slate-400 text-slate-600 font-medium">
              {language === 'hi' ? 'अपनी परीक्षा चुनें और विषयवार नोट्स व टेस्ट सीरीज एक्सप्लोर करें।' : 'Choose an exam to view its syllabus, chapters and test series.'}
            </p>
          </div>

          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full dark:bg-slate-800/80 bg-slate-100 border dark:border-slate-700/60 border-slate-200 text-xs font-bold dark:text-indigo-300 text-indigo-700 shrink-0">
            <GraduationCap size={15} />
            <span>
              {loading
                ? (language === 'hi' ? 'लोड हो रहा है…' : 'Loading…')
                : `${visibleExams.length} ${language === 'hi' ? 'परीक्षाएं उपलब्ध' : visibleExams.length === 1 ? 'Exam' : 'Exams'}`}
            </span>
          </div>
        </div>

        {/* Segmented Tabs: Only shown when user has at least 1 purchased/unlocked exam */}
        {hasPurchasedExams && (
          <div className="flex items-center gap-1.5 p-1 rounded-2xl dark:bg-slate-900 bg-white border dark:border-slate-800 border-slate-200/90 shadow-xs">
            <button
              type="button"
              onClick={() => switchHubTab('my')}
              className={`flex-1 min-h-[44px] px-3 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-colors ${
                effectiveTab === 'my'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <CheckCircle2 size={15} />
              <span>{language === 'hi' ? 'मेरी परीक्षाएं' : 'My Exams'}</span>
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                effectiveTab === 'my' ? 'bg-white/20 text-white' : 'dark:bg-slate-800 bg-slate-100 text-slate-500'
              }`}>
                {myExamIds.size}
              </span>
            </button>
            <button
              type="button"
              onClick={() => switchHubTab('explore')}
              className={`flex-1 min-h-[44px] px-3 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-colors ${
                effectiveTab === 'explore'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <GraduationCap size={15} />
              <span>{language === 'hi' ? 'सभी परीक्षाएं' : 'Explore All'}</span>
            </button>
          </div>
        )}

        {/* Minimalist Search Bar */}
        <div className="relative">
          <label className="flex min-h-11 items-center gap-2 rounded-2xl border dark:border-slate-800 border-slate-200 dark:bg-slate-900 bg-white px-3.5 shadow-xs">
            <Search size={16} className="shrink-0 text-slate-400 dark:text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={language === 'hi' ? 'परीक्षा, विषय या टॉपिक खोजें...' : 'Search exams, subjects or syllabus...'}
              aria-label="Search exams"
              className="min-w-0 flex-1 bg-transparent py-2.5 text-xs sm:text-sm font-medium outline-none placeholder:text-slate-400 dark:placeholder:text-slate-500 dark:text-white text-slate-900"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="min-h-[44px] min-w-[44px] px-3 text-xs font-bold text-indigo-500 hover:text-indigo-400 flex items-center justify-center"
              >
                Clear
              </button>
            )}
          </label>
        </div>

        {/* Category Filters */}
        {categories.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5" aria-label="Filter by exam category">
            {categories.map((item) => {
              const isSelected = selectedCategory === item.name;
              return (
                <button
                  key={item.name}
                  onClick={() => setSelectedCategory(item.name)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-colors flex items-center gap-1.5 min-h-[44px] ${
                    isSelected
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'dark:bg-slate-900 bg-white border dark:border-slate-800 border-slate-200 dark:text-slate-300 text-slate-700 hover:border-indigo-400'
                  }`}
                >
                  <span>{item.name}</span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                    isSelected ? 'bg-white/20 text-white' : 'dark:bg-slate-800 bg-slate-100 text-slate-500'
                  }`}>
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {error && (
          <div className="p-3 rounded-2xl dark:bg-rose-950/40 bg-rose-50 border dark:border-rose-500/30 border-rose-200 text-rose-600 dark:text-rose-300 text-xs font-bold">
            {error}
          </div>
        )}

        {loading && <LoadingSkeleton variant="cards" count={6} />}

        {!loading && !error && !visibleExams.length && (
          <div className="p-8 rounded-3xl dark:bg-slate-900 bg-white shadow-xs border dark:border-slate-800 border-slate-200 text-center space-y-2">
            <BookOpen size={28} className="mx-auto text-indigo-500 opacity-60" />
            <strong className="block text-sm dark:text-white text-slate-900">No exams available matching your search.</strong>
            <span className="text-xs text-slate-500 dark:text-slate-400">Try a different keyword or view all exams.</span>
          </div>
        )}

        {/* Full Pass Active Compact Status */}
        {effectiveHasFullPass && !search.trim() && (
          <div className="px-4 py-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <Crown size={15} className="text-amber-500 shrink-0" />
              <span>{language === 'hi' ? 'फुल पास एक्टिव — सभी परीक्षाएं अनलॉक हैं ✓' : 'Full Pass Active — All Exams Unlocked ✓'}</span>
            </span>
          </div>
        )}

        {/* All-Access Platform Full Pass Banner (Shown in Explore view for non-Full-Pass users) */}
        {effectiveTab === 'explore' && fullPassConfig && fullPassConfig.is_active !== false && fullPassConfig.show_banner !== false && !search.trim() && !effectiveHasFullPass && (
          fullPassConfig.banner_image_url && !bannerImageFailed ? (
            <button
              type="button"
              onClick={() => setCheckout({
                itemType: 'full_pass',
                itemId: 'global',
                itemTitle: fullPassConfig.title || 'ZYVRA All-Access Full Pass',
                basePrice: fullPassConfig.price ?? DEFAULT_FULL_PASS.price,
                validityDays: fullPassConfig.validity_days || 365
              })}
              aria-label={`${fullPassConfig.title || 'ZYVRA All-Access Full Pass'} — ₹${fullPassConfig.price ?? DEFAULT_FULL_PASS.price}`}
              className="w-full min-h-[44px] rounded-2xl overflow-hidden border border-amber-400/35 dark:border-amber-500/25 shadow-sm hover:opacity-95 active:scale-[0.99] transition-all block text-left bg-slate-100 dark:bg-slate-900"
            >
              <img
                src={fullPassConfig.banner_image_url}
                alt={fullPassConfig.title || 'ZYVRA All-Access Full Pass'}
                onError={() => setBannerImageFailed(true)}
                className="w-full h-auto max-h-[210px] sm:max-h-[260px] object-cover block"
              />
            </button>
          ) : (
            <div className="rounded-2xl p-4 sm:p-5 bg-gradient-to-r from-amber-500/10 via-yellow-500/5 to-indigo-500/10 border border-amber-400/30 dark:border-amber-400/20 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-400/20 text-amber-800 dark:text-amber-300 border border-amber-400/30 flex items-center gap-1">
                    <Crown size={12} className="shrink-0" />
                    <span>{language === 'hi' ? 'ऑल-एक्सेस प्लेटफॉर्म पास' : 'All-Access Platform Pass'}</span>
                  </span>
                  <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400">
                    {fullPassConfig.validity_days || 365} {language === 'hi' ? 'दिन अनलिमिटेड' : 'Days Unlimited'}
                  </span>
                </div>
                <h2 className="text-base sm:text-lg font-bold dark:text-white text-slate-900 tracking-tight">
                  {fullPassConfig.title && /\p{L}{3,}/u.test(fullPassConfig.title) ? fullPassConfig.title : 'ZYVRA All-Access Full Pass'}
                </h2>
                <p className="text-xs dark:text-slate-200 text-slate-800 font-medium">
                  {fullPassConfig.subtitle && /\p{L}{5,}/u.test(fullPassConfig.subtitle)
                    ? fullPassConfig.subtitle
                    : (language === 'hi' ? 'सभी परीक्षाओं, टेस्ट्स और टूल्स का अनलिमिटेड 1 साल का एक्सेस' : 'Unlimited 1-year access to all exams, tests and study tools')}
                </p>
                <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/15 dark:bg-amber-400/10 border border-amber-500/25">✓ {language === 'hi' ? 'सभी वर्तमान और भविष्य की परीक्षाएं' : 'All Current & Future Exams'}</span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/15 dark:bg-amber-400/10 border border-amber-500/25">✓ {language === 'hi' ? 'पूर्ण टेस्ट सीरीज और मॉक टेस्ट' : 'Full Test Series & Mock Tests'}</span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/15 dark:bg-amber-400/10 border border-amber-500/25">✓ {language === 'hi' ? 'प्रो स्टडी टूल्स' : 'Pro Study Tools'}</span>
                </div>
              </div>

              <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center gap-2 shrink-0 border-t sm:border-t-0 dark:border-slate-800 border-slate-200 pt-2.5 sm:pt-0">
                {hasFullPass ? (
                  <div className="px-3.5 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-xs font-bold flex items-center gap-1.5">
                    <span>✓</span>
                    <span>{language === 'hi' ? 'फुल पास एक्टिव है' : 'Full Pass Active'}</span>
                  </div>
                ) : (
                  <>
                    <div className="text-left sm:text-right">
                      <div className="text-2xl font-bold text-amber-600 dark:text-amber-400 leading-none">
                        ₹{fullPassConfig.price ?? DEFAULT_FULL_PASS.price}
                      </div>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 font-medium">
                        {fullPassConfig.validity_days || 365} {language === 'hi' ? 'दिनों के लिए' : 'days validity'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCheckout({
                        itemType: 'full_pass',
                        itemId: 'global',
                        itemTitle: fullPassConfig.title || 'ZYVRA All-Access Full Pass',
                        basePrice: fullPassConfig.price ?? DEFAULT_FULL_PASS.price,
                        validityDays: fullPassConfig.validity_days || 365
                      })}
                      className="px-4 py-2 min-h-[44px] rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs shadow-xs transition-colors active:scale-95 flex items-center gap-1.5"
                    >
                      <span>{fullPassConfig.cta_text || (language === 'hi' ? 'पूरा पास अनलॉक करें' : 'Unlock Full Pass')}</span>
                      <ArrowRight size={14} />
                    </button>
                  </>
                )}
              </div>
            </div>
          )
        )}

        {/* Exams List (Compact High-Clarity Rows) */}
        <div className="space-y-2.5">
          {visibleExams.map((exam, index) => {
            const examFolders = folders.filter((folder) => folder.exam_id === exam.id && isPublished(folder));
            const folderIds = new Set(examFolders.map((folder) => folder.id));
            const examChapters = chapters.filter((chapter) => folderIds.has(chapter.folder_id) && isPublished(chapter));
            const chapterCount = examChapters.length;
            const freeCount = examChapters.filter((chapter) => chapter.access_mode === 'free').length;
            const numLabel = String(index + 1).padStart(2, '0');

            return (
              <Link
                key={exam.id}
                to={`/explore/${encodeURIComponent(exam.slug || exam.id)}`}
                className="group rounded-2xl dark:border-slate-800 border-slate-200 dark:bg-[#1E293B]/80 bg-white hover:border-indigo-500/50 transition-colors px-3.5 py-3 sm:px-4 sm:py-3.5 min-h-[64px] flex items-center justify-between gap-3 text-left border shadow-xs active:scale-[0.99]"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span className="w-7 h-7 rounded-lg bg-slate-200/80 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-[11px] font-black tabular-nums text-slate-800 dark:text-slate-100 flex items-center justify-center shrink-0">
                    {numLabel}
                  </span>

                  <div className="w-9 h-9 rounded-xl dark:bg-indigo-500/15 bg-indigo-50 border dark:border-indigo-500/25 border-indigo-200 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                    <ContentIcon icon={exam.icon_url || exam.icon} className="w-4 h-4 text-indigo-600 dark:text-indigo-400" fallback={GraduationCap} />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h2 className="text-sm font-extrabold dark:text-white text-slate-900 tracking-tight truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                        {exam.title}
                      </h2>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25 shrink-0">
                        {getExamCategory(exam)}
                      </span>
                      {myExamIds.has(exam.id) && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/35 shrink-0">
                          {language === 'hi' ? 'अनलॉक ✓' : 'Unlocked ✓'}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold dark:text-slate-300 text-slate-600 mt-0.5">
                      <span className="inline-flex items-center gap-1">
                        <Folder size={11} className="text-indigo-500 dark:text-indigo-400" />
                        <span>{examFolders.length} {language === 'hi' ? 'फोल्डर' : examFolders.length === 1 ? 'folder' : 'folders'}</span>
                      </span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <BookOpen size={11} className="text-indigo-500 dark:text-indigo-400" />
                        <span>{chapterCount} {language === 'hi' ? 'अध्याय' : chapterCount === 1 ? 'chapter' : 'chapters'}</span>
                      </span>
                      {freeCount > 0 && (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-bold">
                            <Sparkles size={11} className="shrink-0" />
                            <span>{language === 'hi' ? `${freeCount} मुफ़्त` : `${freeCount} Free`}</span>
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <ArrowRight size={16} className="text-slate-500 dark:text-slate-400 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 group-hover:translate-x-0.5 transition-all shrink-0" />
              </Link>
            );
          })}
        </div>

                {/* Full Pass Checkout Modal */}
        {checkout && (
          <CheckoutModal
            {...checkout}
            onClose={() => setCheckout(null)}
            onCompleted={() => {
              setHasFullPass(true);
              setTabInitialized(false);
              setCheckout(null);
            }}
          />
        )}
      </div>
  );
}
