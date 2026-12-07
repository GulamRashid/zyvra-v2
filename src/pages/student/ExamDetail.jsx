import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Atom, BookMarked, BookOpen, Brain, Calculator, ChevronRight, Clock3, Crown, FlaskConical, Folder, Globe2, GraduationCap, Landmark, LockKeyhole, ScrollText } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import useContentCatalog from '../../hooks/useContentCatalog';
import { getFolderPricing, isPublished, sortContentItems } from '../../lib/content';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import CheckoutModal from '../../components/common/CheckoutModal';
import useContentAccess from '../../hooks/useContentAccess';
import { useAuth } from '../../context/AuthContext';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import { formatCount, formatDays } from '../../lib/formatters';
import { supabase } from '../../lib/supabase';

const examIcons = { BookOpen, GraduationCap, Landmark, Atom, Calculator, Globe2, Brain, ScrollText, FlaskConical, BookMarked };

const DEFAULT_FULL_PASS = {
  title: 'ZYVRA All-Access Full Pass',
  subtitle: 'सभी परीक्षाओं, टेस्ट्स और टूल्स का 1 साल का अनलिमिटेड एक्सेस',
  price: 499,
  validity_days: 365,
  is_active: true,
  include_all: true
};

export default function ExamDetail() {
  const { examSlug } = useParams();
  const { exams, folders, chapters, loading, error } = useContentCatalog();
  const { user } = useAuth();
  const { language } = useThemeLanguage();
  const [checkoutItem, setCheckoutItem] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [fullPassConfig, setFullPassConfig] = useState(DEFAULT_FULL_PASS);

  useEffect(() => {
    if (!supabase) return;
    supabase
      .from('platform_settings')
      .select('setting_value, value')
      .or('setting_key.eq.full_pass_config,key.eq.full_pass_config')
      .maybeSingle()
      .then(({ data }) => {
        let val = data?.setting_value || data?.value;
        if (typeof val === 'string') {
          try { val = JSON.parse(val); } catch { val = null; }
        }
        if (val && typeof val === 'object') {
          setFullPassConfig((prev) => ({
            ...prev,
            ...val,
            price: val.price !== undefined ? Number(val.price) : prev.price,
            validity_days: val.validity_days !== undefined ? Number(val.validity_days) : prev.validity_days,
            is_active: val.is_active !== false,
            include_all: val.include_all !== false
          }));
        }
      })
      .catch((err) => console.warn('Could not load full pass config in ExamDetail:', err));
  }, []);
  const exam = useMemo(() => exams.find((item) => item.slug === examSlug && isPublished(item)), [exams, examSlug]);
  const rootFolders = useMemo(() => {
    const list = folders.filter((folder) => folder.exam_id === exam?.id && !folder.parent_folder_id && !folder.parent_id && isPublished(folder));
    return sortContentItems(list);
  }, [folders, exam?.id]);
  const examFolderIds = new Set(folders.filter((folder) => folder.exam_id === exam?.id && isPublished(folder)).map((folder) => folder.id));
  const totalExamChapters = chapters.filter((chapter) => examFolderIds.has(chapter.folder_id) && isPublished(chapter)).length;
  const Icon = examIcons[exam?.icon] || GraduationCap;
  const examPrice = Number(exam?.price || 0);
  const examIsPaid = examPrice > 0 || exam?.access_mode === 'paid-own' || exam?.access_mode === 'paid_own' || exam?.pricing_mode === 'paid-own' || exam?.pricing_mode === 'paid_own';
  const accessItems = useMemo(() => [
    ...(exam && examIsPaid ? [{ type: 'exam', id: exam.id, paid: true }] : []),
    ...rootFolders.filter((f) => getFolderPricing(f, folders).amount > 0).map((f) => ({ type: 'folder', id: f.id, paid: true }))
  ], [exam, examIsPaid, rootFolders, folders]);
  const { accessByKey, loading: accessLoading, error: accessError } = useContentAccess(accessItems, user, supabase, refreshKey);
  const hasExamAccess = !examIsPaid || accessByKey[`exam:${exam?.id}`] === true;
  const countFolder = (rootId) => {
    const descendantIds = new Set([rootId]);
    let updated = true;
    while (updated) {
      updated = false;
      folders.filter((folder) => folder.exam_id === exam.id && isPublished(folder)).forEach((folder) => {
        if (folder.parent_folder_id && descendantIds.has(folder.parent_folder_id) && !descendantIds.has(folder.id)) {
          descendantIds.add(folder.id);
          updated = true;
        }
      });
    }
    return {
      folders: Math.max(0, descendantIds.size - 1),
      chapters: chapters.filter((chapter) => descendantIds.has(chapter.folder_id) && isPublished(chapter)).length
    };
  };
  return (
    <div className="w-full max-w-4xl min-w-0 mx-auto space-y-4 sm:space-y-5 pb-10 text-slate-900 dark:text-slate-100">
      <nav className="student-breadcrumbs flex items-center gap-1.5 text-xs font-bold text-slate-500 dark:text-indigo-400/80 overflow-x-auto no-scrollbar py-1">
        <Link
          to="/explore"
          className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl dark:bg-slate-800 bg-slate-100 border dark:border-slate-700 border-slate-300 flex items-center justify-center text-slate-700 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-white shrink-0 mr-1 transition-colors"
          aria-label="Back to explore"
        >
          <ArrowLeft size={14} />
        </Link>
        <Link to="/explore">{language === 'hi' ? 'परीक्षाएं' : 'Explore'}</Link>
        <ChevronRight size={13} className="shrink-0 text-slate-400" />
        <span className="dark:text-white text-slate-900 font-extrabold truncate">{exam?.title || (language === 'hi' ? 'पाठ्यक्रम' : 'Exam syllabus')}</span>
      </nav>
    {error && <div className="feedback error-feedback">{error}</div>}
    {loading && <LoadingSkeleton rows={4} />}
    {!loading && !error && !exam && <div className="empty-content"><GraduationCap size={25} /><strong>{language === 'hi' ? 'यह परीक्षा नहीं मिली।' : 'We couldn’t find this exam.'}</strong><span>{language === 'hi' ? 'यह अभी अप्रकाशित हो सकती है।' : 'It may be unpublished or no longer available.'}</span><Link className="button button-outline" to="/explore"><ArrowLeft size={15} /> {language === 'hi' ? 'सभी परीक्षाएं देखें' : 'Browse exams'}</Link></div>}
    {!loading && !error && exam && <>
      {/* Compact Exam Summary Header */}
      <section className="rounded-2xl dark:bg-[#1E293B]/80 bg-white border dark:border-slate-800 border-slate-200 p-3.5 sm:p-4 shadow-xs space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-10 h-10 rounded-xl dark:bg-indigo-500/15 bg-indigo-50 border dark:border-indigo-500/25 border-indigo-200 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
              <Icon size={20} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                {language === 'hi' ? 'परीक्षा पाठ्यक्रम' : 'Exam Syllabus'}
              </div>
              <h1 className="text-base sm:text-lg font-extrabold dark:text-white text-slate-900 tracking-tight truncate">
                {exam.title}
              </h1>
            </div>
          </div>

          <Link
            to={`/syllabus/${encodeURIComponent(exam.slug || exam.id)}`}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold transition-colors shrink-0"
          >
            <span>{language === 'hi' ? 'सिलेबस ट्रैकर' : 'Syllabus Tracker'}</span>
            <ArrowRight size={13} />
          </Link>
        </div>

        <div className="flex items-center gap-3 flex-wrap text-xs font-semibold text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1">
            <Folder size={13} className="text-indigo-500 dark:text-indigo-400" />
            {rootFolders.length} {language === 'hi' ? 'मुख्य विषय' : rootFolders.length === 1 ? 'section' : 'sections'}
          </span>
          <span>·</span>
          <span className="inline-flex items-center gap-1">
            <BookOpen size={13} className="text-indigo-500 dark:text-indigo-400" />
            {totalExamChapters} {language === 'hi' ? 'अध्याय' : totalExamChapters === 1 ? 'chapter' : 'chapters'}
          </span>
          {examIsPaid && accessLoading && (
            <span className="text-xs text-slate-500 dark:text-slate-300">
              · {language === 'hi' ? 'एक्सेस जाँचा जा रहा है…' : 'Checking access…'}
            </span>
          )}
        </div>
      </section>
      {accessError && <div className="feedback error-feedback">{accessError}</div>}
      {examIsPaid && !accessLoading && !accessError && !hasExamAccess && (
        <section className="paywall-banner exam-paywall-banner">
          <span className="paywall-icon"><LockKeyhole size={19} /></span>
          <div>
            <strong>{language === 'hi' ? `पूरा ${exam.title} अनलॉक करें` : `Unlock Complete ${exam.title}`} · ₹{examPrice.toLocaleString('en-IN')}</strong>
            <span>
              {language === 'hi'
                ? `₹${examPrice.toLocaleString('en-IN')} में ${rootFolders.length} विषय, ${totalExamChapters} अध्याय और सभी टेस्ट्स शामिल हैं।`
                : `Includes all ${formatCount(rootFolders.length, 'subject')}, ${formatCount(totalExamChapters, 'chapter')}, and all tests for ₹${examPrice.toLocaleString('en-IN')}.`}
              {fullPassConfig && fullPassConfig.is_active && (
                <>
                  {' '}
                  {language === 'hi'
                    ? `Full Pass (₹${fullPassConfig.price ?? DEFAULT_FULL_PASS.price}) में सभी परीक्षाएं + सभी प्रो स्टडी टूल्स (${fullPassConfig.validity_days || 365} दिन) अतिरिक्त मिलते हैं।`
                    : `Full Pass (₹${fullPassConfig.price ?? DEFAULT_FULL_PASS.price}) adds all exams + all Pro study tools for ${formatDays(fullPassConfig.validity_days || 365, 'en')}.`}
                </>
              )}
            </span>
          </div>
          <div className="paywall-actions flex flex-wrap items-center gap-2">
            <button
              className="button button-gold"
              disabled={!user || accessLoading}
              onClick={() => setCheckoutItem({
                itemType: 'exam',
                itemId: exam.id,
                itemTitle: exam.title,
                tier: 'Complete Exam Bundle',
                basePrice: examPrice
              })}
            >
              {accessLoading ? (language === 'hi' ? 'जाँच जारी है…' : 'Checking access…') : `${language === 'hi' ? `पूरा ${exam.title} अनलॉक करें` : `Unlock Complete ${exam.title}`} · ₹${examPrice.toLocaleString('en-IN')}`} <ArrowRight size={14} />
            </button>
            {fullPassConfig && fullPassConfig.is_active && (
              <button
                type="button"
                className="button button-outline"
                disabled={!user || accessLoading}
                onClick={() => setCheckoutItem({
                  itemType: 'full_pass',
                  itemId: 'global',
                  itemTitle: fullPassConfig.title || 'ZYVRA All-Access Full Pass',
                  tier: 'All-Access Pass',
                  basePrice: fullPassConfig.price ?? DEFAULT_FULL_PASS.price,
                  validityDays: fullPassConfig.validity_days || 365
                })}
              >
                <Crown size={14} className="text-amber-400" />
                <span>{language === 'hi' ? `या पूरा Full Pass लें · ₹${fullPassConfig.price ?? DEFAULT_FULL_PASS.price}` : `Or Get Full Pass · ₹${fullPassConfig.price ?? DEFAULT_FULL_PASS.price}`}</span>
              </button>
            )}
          </div>
        </section>
      )}
      <div className="flex items-center justify-between gap-2 px-1">
        <h2 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
          {language === 'hi' ? 'पाठ्यक्रम और विषय' : 'Syllabus Folders'} ({rootFolders.length})
        </h2>
        <Link to="/explore" className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline min-h-[44px] px-1">
          <ArrowLeft size={13} />
          <span>{language === 'hi' ? 'सभी परीक्षाएं' : 'All exams'}</span>
        </Link>
      </div>

      {!rootFolders.length && (
        <div className="empty-content">
          <Folder size={24} />
          <strong>{language === 'hi' ? 'पाठ्यक्रम जल्द आ रहा है' : 'Syllabus coming soon'}</strong>
          <span>{language === 'hi' ? 'इस परीक्षा के अध्ययन अनुभाग तैयार किए जा रहे हैं।' : 'Learning sections for this exam are being prepared.'}</span>
        </div>
      )}

      {/* Compact Horizontal Folder Rows */}
      <div className="space-y-2">
        {rootFolders.map((folder, index) => {
          const counts = countFolder(folder.id);
          const numLabel = String(index + 1).padStart(2, '0');
          const price = getFolderPricing(folder, folders);
          const hasPurchasedExam = examIsPaid && accessByKey[`exam:${exam?.id}`] === true;
          const isRootUnlocked = hasPurchasedExam || price.amount <= 0 || accessByKey[`folder:${folder.id}`] === true;

          return (
            <article
              key={folder.id}
              className={`px-3.5 py-2.5 sm:px-4 sm:py-3 rounded-2xl dark:bg-[#1E293B]/80 bg-white shadow-xs border transition-colors ${
                isRootUnlocked
                  ? 'dark:border-emerald-500/25 border-emerald-200/80 hover:border-emerald-500/50'
                  : 'dark:border-slate-800 border-slate-200 hover:border-amber-500/40'
              }`}
            >
              <div className="flex items-center justify-between gap-2.5">
                <Link to={`/folder/${folder.id}`} className="flex items-center gap-2.5 min-w-0 flex-1 min-h-[44px] group">
                  <span className="w-7 h-7 rounded-lg bg-slate-200/90 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-[11px] font-black tabular-nums text-slate-900 dark:text-slate-100 flex items-center justify-center shrink-0">
                    {numLabel}
                  </span>
                  <div className="w-8 h-8 rounded-xl dark:bg-slate-800/90 bg-slate-100 border dark:border-slate-700 border-slate-200 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                    <Folder size={16} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-xs sm:text-sm font-bold dark:text-white text-slate-900 truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                      {folder.title}
                    </h3>
                    <div className="text-[11px] font-medium dark:text-slate-300 text-slate-600 flex items-center gap-1.5 mt-0.5 truncate">
                      <span>{counts.folders} {language === 'hi' ? 'सब-फ़ोल्डर' : counts.folders === 1 ? 'subfolder' : 'subfolders'}</span>
                      <span>·</span>
                      <span>{counts.chapters} {language === 'hi' ? 'अध्याय' : counts.chapters === 1 ? 'chapter' : 'chapters'}</span>
                    </div>
                  </div>
                </Link>

                <div className="flex items-center gap-2 shrink-0">
                  {price.amount > 0 && accessLoading ? (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700">
                      {language === 'hi' ? 'जाँच…' : 'Checking…'}
                    </span>
                  ) : price.amount > 0 ? (
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                        isRootUnlocked
                          ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/35'
                          : 'bg-amber-400/20 text-amber-900 dark:text-amber-300 border-amber-500/40'
                      }`}
                    >
                      {isRootUnlocked ? (language === 'hi' ? 'अनलॉक' : 'Unlocked') : `₹${price.amount.toLocaleString('en-IN')}`}
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/35">
                      {language === 'hi' ? 'मुफ़्त' : 'Free'}
                    </span>
                  )}

                  {price.amount > 0 && !accessLoading && !accessError && !isRootUnlocked ? (
                    <button
                      type="button"
                      className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black shadow-xs flex items-center gap-1 min-h-[40px] transition-all active:scale-[0.98]"
                      onClick={() => setCheckoutItem({ itemType: 'folder', itemId: folder.id, itemTitle: folder.title, tier: 'Folder Bundle', basePrice: price.amount })}
                    >
                      <span>{language === 'hi' ? 'खरीदें' : 'Buy'}</span>
                      <ArrowRight size={12} />
                    </button>
                  ) : (
                    <Link to={`/folder/${folder.id}`} aria-label={`Open ${folder.title}`} className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-indigo-500">
                      <ChevronRight size={15} />
                    </Link>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <div className="flex items-center gap-2 px-3 py-2.5 rounded-2xl bg-slate-100/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300">
        <Clock3 size={14} className="text-indigo-500 dark:text-indigo-400 shrink-0" />
        <span>
          {language === 'hi'
            ? 'प्लान लेने से पहले आप मुफ़्त अध्यायों को देख और हल कर सकते हैं।'
            : 'You can explore free chapters before committing to a study plan.'}
        </span>
      </div>
      {checkoutItem && <CheckoutModal {...checkoutItem} onClose={() => setCheckoutItem(null)} onCompleted={() => setRefreshKey((value) => value + 1)} />}
      </>}
    </div>
  );
}
