import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  LockKeyhole,
  Search,
  Unlock,
  X
} from 'lucide-react';
import { FileTextIcon, FolderOpenIcon } from '@animateicons/react/lucide';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import AnimatedLucideIcon from '../../components/common/AnimatedLucideIcon';
import CheckoutModal from '../../components/common/CheckoutModal';
import ContentIcon from '../../components/common/ContentIcon';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import PdfReaderModal from '../../components/common/PdfReaderModal';
import { useAuth } from '../../context/AuthContext';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import useContentAccess from '../../hooks/useContentAccess';
import useContentCatalog from '../../hooks/useContentCatalog';
import { getFolderPath, isPublished, sortContentItems } from '../../lib/content';
import { getChapterNotesPricing, getFolderNotesPricing } from '../../lib/notesAccess';
import { buildFolderChain, getNotesParentState, notesStateToParams } from '../../lib/notesNavigation';
import { isStructuredNoteResource } from '../../lib/noteSchema';
import { getFriendlyErrorMessage } from '../../lib/errors';
import { supabase } from '../../lib/supabase';

function AccessBadge({ isPaid, isUnlocked, price, language }) {
  if (!isPaid) {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 shrink-0">
        {language === 'hi' ? 'मुफ़्त' : 'Free'}
      </span>
    );
  }
  if (isUnlocked) {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 shrink-0">
        {language === 'hi' ? 'अनलॉक' : 'Unlocked'}
      </span>
    );
  }
  return (
    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/30 shrink-0 tabular-nums">
      {price > 0 ? `₹${price}` : (language === 'hi' ? 'पेड' : 'Paid')}
    </span>
  );
}

export default function NotesHub() {
  const { exams, folders, chapters, loading, error } = useContentCatalog();
  const { user, isAdmin } = useAuth();
  const { language } = useThemeLanguage();

  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const navStackRef = useRef([]);

  const urlExamId = searchParams.get('exam') || null;
  const urlFolderId = searchParams.get('folder') || null;
  const urlChapterId = searchParams.get('chapter') || null;

  const [searchQuery, setSearchQuery] = useState('');

  const [resources, setResources] = useState([]);
  const [resourcesLoading, setResourcesLoading] = useState(false);
  const [resourcesError, setResourcesError] = useState('');
  const [reader, setReader] = useState(null);
  const [readerLoading, setReaderLoading] = useState('');
  const [notice, setNotice] = useState('');
  const [checkoutItem, setCheckoutItem] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const publishedExams = useMemo(
    () => sortContentItems(exams.filter(isPublished)),
    [exams]
  );

  const selectedChapter = useMemo(() => {
    if (!urlChapterId) return null;
    return chapters.find((c) => c.id === urlChapterId && isPublished(c)) || null;
  }, [urlChapterId, chapters]);

  // Resolve active exam from URL param, selected chapter/folder, or single-exam default
  const activeExam = useMemo(() => {
    if (urlExamId) return publishedExams.find((e) => e.id === urlExamId) || null;
    if (selectedChapter) {
      const chFolder = folders.find((f) => f.id === selectedChapter.folder_id);
      const derivedExamId = selectedChapter.exam_id || chFolder?.exam_id;
      if (derivedExamId) {
        return publishedExams.find((e) => e.id === derivedExamId) || null;
      }
    }
    if (urlFolderId) {
      const folderItem = folders.find((f) => f.id === urlFolderId);
      if (folderItem?.exam_id) {
        return publishedExams.find((e) => e.id === folderItem.exam_id) || null;
      }
    }
    if (publishedExams.length === 1) return publishedExams[0];
    return null;
  }, [urlExamId, urlFolderId, selectedChapter, folders, publishedExams]);

  const folderStack = useMemo(() => {
    const targetFolderId = urlFolderId || selectedChapter?.folder_id || null;
    if (!targetFolderId) return [];
    const targetFolder = folders.find((f) => f.id === targetFolderId && isPublished(f));
    return buildFolderChain(targetFolder, folders).filter((f) => f.allow_notes !== false);
  }, [urlFolderId, selectedChapter, folders]);

  const currentSearchKey = searchParams.toString();
  useEffect(() => {
    const stack = navStackRef.current;
    if (stack.length > 0 && stack[stack.length - 1] === currentSearchKey) {
      stack.pop();
    }
  }, [currentSearchKey]);

  const pushNotesState = useCallback((nextState) => {
    const nextParams = notesStateToParams(nextState);
    const nextKey = new URLSearchParams(nextParams).toString();
    if (nextKey === currentSearchKey) return;
    navStackRef.current.push(currentSearchKey);
    setSearchParams(nextParams);
  }, [currentSearchKey, setSearchParams]);

  const currentFolder = folderStack[folderStack.length - 1] || null;

  const examNotesFolders = useMemo(() => {
    if (!activeExam) return [];
    return sortContentItems(
      folders.filter(
        (f) => f.exam_id === activeExam.id && isPublished(f) && f.allow_notes !== false
      )
    );
  }, [folders, activeExam]);

  const visibleFolders = useMemo(() => {
    if (!activeExam) return [];
    const parentId = currentFolder?.id || null;
    return examNotesFolders.filter((f) => {
      const fParent = f.parent_folder_id || f.parent_id || null;
      return parentId ? fParent === parentId : !fParent;
    });
  }, [activeExam, currentFolder, examNotesFolders]);

  const visibleChapters = useMemo(() => {
    if (!currentFolder) return [];
    return sortContentItems(
      chapters.filter((c) => c.folder_id === currentFolder.id && isPublished(c))
    );
  }, [chapters, currentFolder]);

  // Search across all published folders & chapters that allow notes
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;

    const noteFolderIds = new Set(
      folders.filter((f) => isPublished(f) && f.allow_notes !== false).map((f) => f.id)
    );
    const matchedFolders = sortContentItems(
      folders.filter((f) => noteFolderIds.has(f.id) && (f.title || '').toLowerCase().includes(q))
    );
    const matchedChapters = sortContentItems(
      chapters.filter(
        (c) =>
          isPublished(c) &&
          noteFolderIds.has(c.folder_id) &&
          ((c.title || '').toLowerCase().includes(q) || (c.subject || '').toLowerCase().includes(q))
      )
    );
    return { folders: matchedFolders, chapters: matchedChapters };
  }, [searchQuery, folders, chapters]);

  // Strict Notes-only access checks for activeExam, folderStack, visibleFolders, visibleChapters, and selectedChapter
  const activeExamNotesFree = useMemo(
    () => (activeExam ? getFolderNotesPricing(null, [], activeExam).isFree : true),
    [activeExam]
  );

  const accessItems = useMemo(() => {
    const items = [];
    if (activeExam && !activeExamNotesFree) {
      items.push({ type: 'exam_notes', id: activeExam.id, paid: true });
    }
    folderStack.forEach((f) => {
      const np = getFolderNotesPricing(f, folders, activeExam);
      if (!np.isFree) items.push({ type: 'folder_notes', id: f.id, paid: true });
    });
    visibleFolders.forEach((f) => {
      const np = getFolderNotesPricing(f, folders, activeExam);
      if (!np.isFree) items.push({ type: 'folder_notes', id: f.id, paid: true });
    });
    visibleChapters.forEach((c) => {
      const parentF = folders.find((f) => f.id === c.folder_id);
      const np = getChapterNotesPricing(c, parentF, folders, activeExam);
      if (!np.isFree) items.push({ type: 'chapter_notes', id: c.id, paid: true });
    });
    if (selectedChapter) {
      const parentF = folders.find((f) => f.id === selectedChapter.folder_id);
      const np = getChapterNotesPricing(selectedChapter, parentF, folders, activeExam);
      if (!np.isFree) items.push({ type: 'chapter_notes', id: selectedChapter.id, paid: true });
    }
    return items;
  }, [activeExam, activeExamNotesFree, folderStack, visibleFolders, visibleChapters, selectedChapter, folders]);

  const { accessByKey } = useContentAccess(accessItems, user, supabase, refreshKey);

  const hasPurchasedExamNotes = isAdmin || (activeExam && accessByKey[`exam_notes:${activeExam.id}`] === true);

  const checkFolderUnlocked = (folder) => {
    if (isAdmin || hasPurchasedExamNotes) return true;
    const np = getFolderNotesPricing(folder, folders, activeExam);
    if (np.isFree) return true;
    if (accessByKey[`folder_notes:${folder.id}`] === true) return true;
    const chain = getFolderPath(folder, folders);
    return chain.some((anc) => accessByKey[`folder_notes:${anc.id}`] === true);
  };

  const checkChapterUnlocked = (chapter) => {
    if (isAdmin || hasPurchasedExamNotes) return true;
    const parentF = folders.find((f) => f.id === chapter.folder_id);
    const np = getChapterNotesPricing(chapter, parentF, folders, activeExam);
    if (np.isFree) return true;
    return (
      accessByKey[`chapter_notes:${chapter.id}`] === true ||
      (parentF ? accessByKey[`folder_notes:${parentF.id}`] === true || checkFolderUnlocked(parentF) : false)
    );
  };

  const getChapterUnlockTarget = (chapter) => {
    const parentF = folders.find((f) => f.id === chapter.folder_id);
    const np = getChapterNotesPricing(chapter, parentF, folders, activeExam);
    return np.checkoutTarget;
  };

  const isSelectedChapterUnlocked = selectedChapter ? checkChapterUnlocked(selectedChapter) : false;
  const selectedChapterUnlockTarget = selectedChapter ? getChapterUnlockTarget(selectedChapter) : null;

  // Load chapter_resources when a chapter is selected
  useEffect(() => {
    let active = true;
    if (!selectedChapter?.id || !supabase) {
      setResources([]);
      setResourcesError('');
      return () => { active = false; };
    }
    setResourcesLoading(true);
    setResourcesError('');
    setNotice('');

    supabase
      .from('chapter_resources')
      .select('id,chapter_id,title,resource_type,note_format,storage_provider,block_count,metadata,file_size,page_count,is_downloadable,is_free_preview,status,display_order')
      .eq('chapter_id', selectedChapter.id)
      .then(({ data, error: resError }) => {
        if (!active) return;
        if (resError) throw resError;
        setResources(sortContentItems((data || []).filter(isPublished)));
      })
      .catch((err) => {
        if (active) setResourcesError(getFriendlyErrorMessage(err, 'Unable to load chapter notes.'));
      })
      .finally(() => {
        if (active) setResourcesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedChapter?.id]);

  const openResource = async (resource) => {
    const canRead = isSelectedChapterUnlocked || resource.is_free_preview;
    if (!canRead) {
      if (selectedChapterUnlockTarget) {
        setCheckoutItem(selectedChapterUnlockTarget);
      } else {
        setNotice(
          language === 'hi'
            ? 'ये नोट्स अलग से लाइसेंस्ड हैं — अनलॉक करने के लिए Notes पास या Full Pass (Notes सहित) लें।'
            : 'Notes access is separate from Exam tests. Purchase a Notes pass or Full Pass with Notes enabled.'
        );
      }
      return;
    }
    if (!supabase) return;
    setReaderLoading(resource.id);
    setNotice('');
    try {
      let authPayload = null;
      const { data: rpcData, error: rpcErr } = await supabase.rpc('get_authorized_chapter_resource_url', {
        p_resource_id: resource.id
      });
      if (!rpcErr && rpcData) {
        if (rpcData.allowed === false) {
          throw new Error(rpcData.error || 'Notes access is locked for this resource.');
        }
        authPayload = rpcData;
      } else {
        const { data: file, error: fileError } = await supabase
          .from('chapter_resources')
          .select('file_url, raw_url, github_path, storage_provider, note_format, metadata')
          .eq('id', resource.id)
          .single();
        if (fileError) throw fileError;
        authPayload = file;
      }

      const mergedResource = { ...resource, ...authPayload };
      const fileUrl = authPayload?.raw_url || authPayload?.file_url || '';
      if (!fileUrl && !authPayload?.github_path) {
        throw new Error('This resource does not have a document URL yet.');
      }
      let url = fileUrl;
      if (url && !/^https?:\/\//i.test(url)) {
        const { data: signed, error: signError } = await supabase.storage
          .from('chapter-resources')
          .createSignedUrl(url, 3600);
        if (signError) throw signError;
        url = signed.signedUrl;
      }
      setReader({ resource: mergedResource, url });
    } catch (openError) {
      setNotice(getFriendlyErrorMessage(openError, 'Unable to open this note.'));
    } finally {
      setReaderLoading('');
    }
  };

  const canGoBack = Boolean(
    searchQuery.trim() ||
    selectedChapter ||
    folderStack.length > 0 ||
    (urlExamId && publishedExams.length > 1)
  );

  const handleBack = useCallback(() => {
    if (searchQuery.trim()) {
      setSearchQuery('');
      return;
    }
    if (navStackRef.current.length > 0) {
      navigate(-1);
      return;
    }
    const parentState = getNotesParentState({
      examId: urlExamId || activeExam?.id || null,
      folderId: urlFolderId || selectedChapter?.folder_id || null,
      chapterId: selectedChapter?.id || null,
      folders,
      publishedExamCount: publishedExams.length
    });
    if (parentState) {
      setSearchParams(notesStateToParams(parentState), { replace: true });
    }
  }, [
    searchQuery,
    navigate,
    urlExamId,
    activeExam?.id,
    urlFolderId,
    selectedChapter,
    folders,
    publishedExams.length,
    setSearchParams
  ]);

  const openFolderFromSearch = (folder) => {
    setSearchQuery('');
    pushNotesState({
      examId: publishedExams.length > 1 ? folder.exam_id : null,
      folderId: folder.id,
      chapterId: null
    });
  };

  const openChapterFromSearch = (chapter) => {
    const parentFolder = folders.find((f) => f.id === chapter.folder_id);
    const examId = parentFolder?.exam_id || chapter.exam_id || null;
    setSearchQuery('');
    pushNotesState({
      examId: publishedExams.length > 1 ? examId : null,
      folderId: parentFolder?.id || null,
      chapterId: chapter.id
    });
  };

  if (loading) return <LoadingSkeleton count={4} />;

  return (
    <div className="w-full max-w-4xl min-w-0 mx-auto space-y-4 sm:space-y-6 pb-6 text-slate-800 dark:text-slate-100">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <span className="text-[10px] font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
            {language === 'hi' ? 'फोल्डर-वार अध्ययन सामग्री' : 'Folder-Wise Study Material'}
          </span>
          <h1 className="text-xl sm:text-2xl font-black dark:text-white text-slate-900 mt-0.5">
            {language === 'hi' ? 'परीक्षा नोट्स व PDF' : 'Exam Notes & PDFs'}
          </h1>
        </div>

        {canGoBack && (
          <button
            type="button"
            onClick={handleBack}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] rounded-2xl dark:bg-slate-800 bg-white border dark:border-slate-700 border-slate-200 text-xs font-bold dark:text-slate-200 text-slate-800 hover:border-indigo-500/40 self-start sm:self-auto"
          >
            <ArrowLeft size={14} />
            <span>{language === 'hi' ? 'पीछे जाएं' : 'Back'}</span>
          </button>
        )}
      </div>

      {/* Search Bar */}
      <div className="relative">
        <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={language === 'hi' ? 'फोल्डर या अध्याय नोट्स खोजें...' : 'Search folders or chapter notes...'}
          className="w-full pl-10 pr-10 py-2.5 min-h-[44px] rounded-2xl dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200 text-sm dark:text-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label={language === 'hi' ? 'खोज साफ़ करें' : 'Clear search'}
            className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white"
          >
            <X size={15} />
          </button>
        )}
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* Breadcrumbs when inside an Exam / Folder */}
      {!searchResults && activeExam && (
        <nav aria-label="Notes breadcrumb" className="flex items-center gap-1.5 flex-wrap text-xs font-bold text-slate-500 dark:text-slate-400 px-1">
          {publishedExams.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => pushNotesState({ examId: null, folderId: null, chapterId: null })}
                className="hover:text-indigo-600 dark:hover:text-indigo-400 min-h-[36px] px-1"
              >
                {language === 'hi' ? 'सभी परीक्षाएं' : 'All Exams'}
              </button>
              <ChevronRight size={13} />
            </>
          )}
          <button
            type="button"
            onClick={() => pushNotesState({
              examId: publishedExams.length > 1 ? activeExam.id : null,
              folderId: null,
              chapterId: null
            })}
            className={`hover:text-indigo-600 dark:hover:text-indigo-400 min-h-[36px] px-1 ${!folderStack.length && !selectedChapter ? 'text-indigo-600 dark:text-indigo-400' : ''}`}
          >
            {activeExam.title}
          </button>
          {folderStack.map((f, idx) => (
            <span key={f.id} className="inline-flex items-center gap-1.5">
              <ChevronRight size={13} />
              <button
                type="button"
                onClick={() => pushNotesState({
                  examId: publishedExams.length > 1 ? activeExam.id : null,
                  folderId: f.id,
                  chapterId: null
                })}
                className={`hover:text-indigo-600 dark:hover:text-indigo-400 min-h-[36px] px-1 ${idx === folderStack.length - 1 && !selectedChapter ? 'text-indigo-600 dark:text-indigo-400' : ''}`}
              >
                {f.title}
              </button>
            </span>
          ))}
          {selectedChapter && (
            <span className="inline-flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400">
              <ChevronRight size={13} />
              <span className="truncate max-w-[200px]">{selectedChapter.title}</span>
            </span>
          )}
        </nav>
      )}

      {/* Search Results View */}
      {searchResults ? (
        <div className="space-y-4">
          {searchResults.folders.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                {language === 'hi' ? 'फोल्डर' : 'Folders'}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {searchResults.folders.map((folder) => (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => openFolderFromSearch(folder)}
                    className="p-3.5 rounded-2xl dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200 hover:border-indigo-500/50 flex items-center justify-between gap-3 text-left transition-colors min-h-[56px]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                        <AnimatedLucideIcon icon={FolderOpenIcon} size={17} color="currentColor" />
                      </div>
                      <span className="text-sm font-bold dark:text-white text-slate-900 truncate">{folder.title}</span>
                    </div>
                    <ChevronRight size={15} className="text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {searchResults.chapters.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                {language === 'hi' ? 'अध्याय नोट्स' : 'Chapter Notes'}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {searchResults.chapters.map((chapter) => (
                  <button
                    key={chapter.id}
                    type="button"
                    onClick={() => openChapterFromSearch(chapter)}
                    className="p-3.5 rounded-2xl dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200 hover:border-indigo-500/50 flex items-center justify-between gap-3 text-left transition-colors min-h-[56px]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <AnimatedLucideIcon icon={FileTextIcon} size={17} color="currentColor" />
                      </div>
                      <div className="min-w-0">
                        <span className="text-sm font-bold dark:text-white text-slate-900 truncate block">{chapter.title}</span>
                        {chapter.subject && (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate block">{chapter.subject}</span>
                        )}
                      </div>
                    </div>
                    <ChevronRight size={15} className="text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {searchResults.folders.length === 0 && searchResults.chapters.length === 0 && (
            <div className="p-6 rounded-3xl dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200 text-center text-sm text-slate-500 dark:text-slate-400">
              {language === 'hi' ? 'कोई संबंधित फोल्डर या नोट्स नहीं मिले।' : 'No matching folders or notes found.'}
            </div>
          )}
        </div>
      ) : !activeExam ? (
        /* Level 0: Exam Picker */
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {publishedExams.map((exam) => (
            <button
              key={exam.id}
              type="button"
              onClick={() => pushNotesState({ examId: exam.id, folderId: null, chapterId: null })}
              className="p-4 rounded-3xl dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200 hover:border-indigo-500/50 flex items-center justify-between gap-3 text-left transition-colors shadow-xs min-h-[76px]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-indigo-500/15 border border-indigo-500/25 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <ContentIcon icon={exam.icon_url || exam.icon || 'BookOpen'} className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-black dark:text-white text-slate-900 truncate">{exam.title}</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {language === 'hi' ? 'फोल्डर-वार नोट्स खोलें' : 'Browse folder-wise notes'}
                  </p>
                </div>
              </div>
              <ChevronRight size={16} className="text-slate-400 shrink-0" />
            </button>
          ))}
        </div>
      ) : selectedChapter ? (
        /* Level 3: Chapter Notes & PDFs */
        <div className="space-y-3">
          <div className="p-4 rounded-3xl dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-black dark:text-white text-slate-900 truncate">{selectedChapter.title}</h2>
                {(() => {
                  const parentF = folders.find((f) => f.id === selectedChapter.folder_id);
                  const np = getChapterNotesPricing(selectedChapter, parentF, folders, activeExam);
                  return (
                    <AccessBadge
                      isPaid={!np.isFree}
                      isUnlocked={isSelectedChapterUnlocked}
                      price={np.price}
                      language={language}
                    />
                  );
                })()}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {language === 'hi' ? 'अध्याय नोट्स एवं अध्ययन सामग्री' : 'Chapter notes & study handouts'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {!isSelectedChapterUnlocked && selectedChapterUnlockTarget && (
                <button
                  type="button"
                  onClick={() => setCheckoutItem(selectedChapterUnlockTarget)}
                  className="px-3.5 py-2 min-h-[44px] rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 shrink-0"
                >
                  <Unlock size={13} />
                  <span>{language === 'hi' ? `नोट्स अनलॉक · ₹${selectedChapterUnlockTarget.basePrice}` : `Unlock Notes · ₹${selectedChapterUnlockTarget.basePrice}`}</span>
                </button>
              )}
              <Link
                to={`/chapter/${selectedChapter.id}`}
                className="px-3.5 py-2 min-h-[44px] rounded-xl dark:bg-slate-800 bg-slate-100 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 shrink-0"
              >
                <span>{language === 'hi' ? 'पूरा अध्याय' : 'Full Chapter'}</span>
                <ChevronRight size={13} />
              </Link>
            </div>
          </div>

          {notice && (
            <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-500/30 text-xs font-semibold text-amber-800 dark:text-amber-200">
              {notice}
            </div>
          )}

          {resourcesLoading ? (
            <LoadingSkeleton count={3} />
          ) : resourcesError ? (
            <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-200">
              {resourcesError}
            </div>
          ) : resources.length === 0 ? (
            <div className="p-6 rounded-3xl dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200 text-center space-y-1">
              <div className="flex justify-center text-slate-400">
                <AnimatedLucideIcon icon={FileTextIcon} size={24} color="currentColor" />
              </div>
              <p className="text-sm font-bold dark:text-white text-slate-900">
                {language === 'hi' ? 'इस अध्याय में अभी कोई नोट्स प्रकाशित नहीं हैं' : 'No published notes in this chapter yet'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {resources.map((resource) => {
                const canRead = isSelectedChapterUnlocked || resource.is_free_preview;
                const isBookNote = isStructuredNoteResource(resource);
                return (
                  <div
                    key={resource.id}
                    className="p-4 rounded-2xl dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                        <AnimatedLucideIcon icon={FileTextIcon} size={18} color="currentColor" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-bold dark:text-white text-slate-900 truncate">{resource.title}</h3>
                          {isBookNote && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/12 text-indigo-600 dark:text-indigo-300 border border-indigo-500/25">
                              {language === 'hi' ? 'बुक नोट्स' : 'Interactive Note'}
                            </span>
                          )}
                          {resource.is_free_preview && !isSelectedChapterUnlocked && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                              {language === 'hi' ? 'मुफ़्त प्रीव्यू' : 'Free Preview'}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {[
                            isBookNote ? 'Structured Book Note' : (resource.resource_type || 'PDF'),
                            resource.block_count > 0 ? `${resource.block_count} blocks` : null,
                            resource.page_count ? `${resource.page_count} pages` : null
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => openResource(resource)}
                      disabled={readerLoading === resource.id}
                      className={`px-4 py-2 min-h-[44px] rounded-xl text-xs font-extrabold flex items-center gap-1.5 shrink-0 transition-colors ${
                        canRead
                          ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                          : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                      }`}
                    >
                      {!canRead && <LockKeyhole size={13} />}
                      <span>
                        {readerLoading === resource.id
                          ? (language === 'hi' ? 'खुल रहा है...' : 'Opening...')
                          : canRead
                            ? (language === 'hi' ? 'नोट्स पढ़ें' : 'Read Note')
                            : (language === 'hi' ? 'अनलॉक करें' : 'Unlock')}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Level 1 & 2: Folders & Chapters inside current folder */
        <div className="space-y-4">
          {visibleFolders.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                {language === 'hi' ? 'विषय फोल्डर' : 'Subject Folders'}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {visibleFolders.map((folder) => {
                  const np = getFolderNotesPricing(folder, folders, activeExam);
                  const unlocked = checkFolderUnlocked(folder);
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => pushNotesState({
                        examId: publishedExams.length > 1 ? activeExam.id : null,
                        folderId: folder.id,
                        chapterId: null
                      })}
                      className="p-4 rounded-3xl dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200 hover:border-indigo-500/50 flex items-center justify-between gap-3 text-left transition-colors shadow-xs min-h-[72px]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-2xl bg-indigo-500/15 border border-indigo-500/25 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                          <AnimatedLucideIcon icon={FolderOpenIcon} size={18} color="currentColor" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h3 className="text-sm font-black dark:text-white text-slate-900 truncate">{folder.title}</h3>
                            <AccessBadge
                              isPaid={!np.isFree}
                              isUnlocked={unlocked}
                              price={np.price}
                              language={language}
                            />
                          </div>
                          {folder.description && (
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">{folder.description}</p>
                          )}
                        </div>
                      </div>
                      <ChevronRight size={16} className="text-slate-400 shrink-0" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {visibleChapters.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
                {language === 'hi' ? 'अध्याय नोट्स' : 'Chapter Notes'}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {visibleChapters.map((chapter) => {
                  const parentF = folders.find((f) => f.id === chapter.folder_id);
                  const np = getChapterNotesPricing(chapter, parentF, folders, activeExam);
                  const unlocked = checkChapterUnlocked(chapter);
                  return (
                    <button
                      key={chapter.id}
                      type="button"
                      onClick={() => pushNotesState({
                        examId: publishedExams.length > 1 ? activeExam.id : null,
                        folderId: currentFolder?.id || chapter.folder_id || null,
                        chapterId: chapter.id
                      })}
                      className="p-3.5 rounded-2xl dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200 hover:border-indigo-500/50 flex items-center justify-between gap-3 text-left transition-colors min-h-[60px]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <BookOpen size={16} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h3 className="text-sm font-bold dark:text-white text-slate-900 truncate">{chapter.title}</h3>
                            <AccessBadge
                              isPaid={!np.isFree}
                              isUnlocked={unlocked}
                              price={np.price}
                              language={language}
                            />
                          </div>
                          {chapter.subject && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{chapter.subject}</p>
                          )}
                        </div>
                      </div>
                      <ChevronRight size={15} className="text-slate-400 shrink-0" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {visibleFolders.length === 0 && visibleChapters.length === 0 && (
            <div className="p-6 rounded-3xl dark:bg-[#1E293B] bg-white border dark:border-slate-800 border-slate-200 text-center text-sm text-slate-500 dark:text-slate-400">
              {language === 'hi' ? 'इस फोल्डर में अभी कोई नोट्स या अध्याय उपलब्ध नहीं हैं।' : 'No notes or chapters available in this folder yet.'}
            </div>
          )}
        </div>
      )}

      {reader && <PdfReaderModal resource={reader.resource} url={reader.url} onClose={() => setReader(null)} />}
      {checkoutItem && (
        <CheckoutModal
          {...checkoutItem}
          onClose={() => setCheckoutItem(null)}
          onCompleted={() => {
            setCheckoutItem(null);
            setRefreshKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}
