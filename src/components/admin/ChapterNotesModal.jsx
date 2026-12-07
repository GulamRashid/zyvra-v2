import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, BookOpen, CheckCircle2, CloudUpload, Eye, FileJson,
  FileText, Link2, LoaderCircle, Pencil, Plus, RefreshCw, Sparkles, Trash2, Upload, X
} from 'lucide-react';
import PdfReaderModal from '../common/PdfReaderModal';
import { supabase } from '../../lib/supabase';
import { uploadAsset, formatBytes } from '../../lib/storage';
import { getContentErrorMessage, sanitizeDocumentInputUrl, slugify } from '../../lib/content';
import {
  createSampleStructuredNote,
  isStructuredNoteResource,
  normalizeChapterResourceType,
  normalizeStructuredNote
} from '../../lib/noteSchema';
import { normalizeNotesAccessMode } from '../../lib/notesAccess';

const BLOCK_SNIPPETS = {
  heading: {
    type: 'heading',
    level: 2,
    text: 'New Section Heading',
    text_hi: 'नया अनुभाग शीर्षक'
  },
  paragraph: {
    type: 'paragraph',
    tone: 'callout',
    text: 'Concise conceptual explanation or exam-hall rule.',
    text_hi: 'संक्षिप्त अवधारणा या परीक्षा नियम।'
  },
  bullets: {
    type: 'bullets',
    title: 'Key Revision Points',
    ordered: false,
    items: ['First high-yield point', 'Second distinction / exception']
  },
  table: {
    type: 'table',
    title: 'Quick Comparison Table',
    headers: ['Concept', 'Feature', 'Key Exception'],
    rows: [
      ['Item A', 'Primary rule', 'Watch out for date'],
      ['Item B', 'Secondary rule', 'Applies only to State list']
    ]
  },
  chart: {
    type: 'chart',
    chartType: 'bar',
    title: 'Exam Weightage Chart',
    unit: 'Questions',
    labels: ['2022', '2023', '2024', '2025'],
    series: [{ label: 'Questions Asked', color: '#6366f1', data: [3, 5, 4, 7] }]
  },
  mindmap: {
    type: 'mindmap',
    title: 'Concept Tree',
    root: {
      label: 'Main Topic',
      children: [
        { label: 'Branch 1', children: [{ label: 'Leaf 1A' }, { label: 'Leaf 1B' }] },
        { label: 'Branch 2', children: [{ label: 'Leaf 2A' }] }
      ]
    }
  },
  svg: {
    type: 'svg',
    title: 'Diagram Sketch',
    caption: 'Clean vector diagram',
    svg: '<svg viewBox="0 0 400 120" xmlns="http://www.w3.org/2000/svg"><rect x="16" y="20" width="140" height="72" rx="12" fill="#eef2ff" stroke="#6366f1" stroke-width="2"/><text x="86" y="61" text-anchor="middle" font-size="13" font-weight="700" fill="#1e1b4b">Input</text><line x1="162" y1="56" x2="232" y2="56" stroke="#6366f1" stroke-width="2.5"/><rect x="238" y="20" width="140" height="72" rx="12" fill="#ecfdf5" stroke="#059669" stroke-width="2"/><text x="308" y="61" text-anchor="middle" font-size="13" font-weight="700" fill="#064e3b">Outcome</text></svg>'
  }
};

export default function ChapterNotesModal({ chapter, exam, onClose, onSaved }) {
  const [resources, setResources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [githubStatus, setGithubStatus] = useState({ checked: false, configured: false, owner: '', repo: '', branch: 'main', basePath: 'notes' });

  // Editor mode: 'github_json' | 'external_url'
  const [sourceMode, setSourceMode] = useState('github_json');
  const [editingId, setEditingId] = useState(null);
  const [title, setTitle] = useState(`${chapter?.title || 'Chapter'} — Study Notes`);
  const [status, setStatus] = useState('published');
  const [isFreePreview, setIsFreePreview] = useState(false);

  // GitHub Structured JSON state
  const defaultPath = useMemo(() => {
    const examSeg = slugify(exam?.slug || exam?.title || 'exam') || 'exam';
    const chSeg = slugify(chapter?.slug || chapter?.title || 'chapter') || 'chapter';
    return `${examSeg}/${chSeg}.json`;
  }, [exam?.slug, exam?.title, chapter?.slug, chapter?.title]);

  const [repoFileName, setRepoFileName] = useState(defaultPath);
  const [jsonText, setJsonText] = useState(() =>
    JSON.stringify(
      createSampleStructuredNote({
        examTitle: exam?.title || 'Competitive Exam',
        chapterTitle: chapter?.title || 'Chapter'
      }),
      null,
      2
    )
  );

  // External URL / PDF fallback state
  const [externalType, setExternalType] = useState('structured_json');
  const [externalUrl, setExternalUrl] = useState('');
  const [fileSize, setFileSize] = useState('');
  const [pageCount, setPageCount] = useState('');
  const [isDownloadable, setIsDownloadable] = useState(false);
  const [fileUploading, setFileUploading] = useState(false);
  const fileInputRef = useRef(null);
  const jsonUploadRef = useRef(null);

  // Chapter Notes Pricing quick editor state
  const [notesAccessMode, setNotesAccessMode] = useState(normalizeNotesAccessMode(chapter?.notes_access_mode));
  const [notesPrice, setNotesPrice] = useState(Number(chapter?.notes_price || 0));
  const [savingPricing, setSavingPricing] = useState(false);

  const [busy, setBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [previewResource, setPreviewResource] = useState(null);

  const validation = useMemo(() => {
    try {
      const parsed = normalizeStructuredNote(jsonText, title);
      return {
        valid: true,
        blockCount: parsed.note.blocks.length,
        errors: parsed.errors || [],
        note: parsed.note
      };
    } catch (err) {
      return {
        valid: false,
        blockCount: 0,
        errors: [err?.message || 'Invalid JSON'],
        note: null
      };
    }
  }, [jsonText, title]);

  const getToken = useCallback(async () => {
    if (!supabase) throw new Error('Supabase client is not configured.');
    const { data, error: sessionErr } = await supabase.auth.getSession();
    if (sessionErr || !data?.session?.access_token) {
      throw new Error('Admin session expired. Please sign in again.');
    }
    return data.session.access_token;
  }, []);

  const loadResources = useCallback(async () => {
    if (!supabase || !chapter?.id) return;
    setLoading(true);
    try {
      const { data, error: fetchErr } = await supabase
        .from('chapter_resources')
        .select('*')
        .eq('chapter_id', chapter.id)
        .order('display_order', { ascending: true });
      if (fetchErr) throw fetchErr;
      setResources((data || []).filter((item) => item.status !== 'archived'));
    } catch (err) {
      setError(getContentErrorMessage(err, 'Unable to load chapter notes.'));
    } finally {
      setLoading(false);
    }
  }, [chapter?.id]);

  useEffect(() => {
    void loadResources();
  }, [loadResources]);

  useEffect(() => {
    let active = true;
    const checkGithubStatus = async () => {
      try {
        const token = await getToken();
        const resp = await fetch('/api/notes-github', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ route: 'notes-github', action: 'status' })
        });
        const data = await resp.json().catch(() => ({}));
        if (!active) return;
        if (resp.ok && data?.ok) {
          setGithubStatus({
            checked: true,
            configured: Boolean(data.configured),
            owner: data.owner || '',
            repo: data.repo || '',
            branch: data.branch || 'main',
            basePath: data.basePath || 'notes'
          });
        } else {
          setGithubStatus((prev) => ({ ...prev, checked: true, configured: false }));
        }
      } catch {
        if (active) setGithubStatus((prev) => ({ ...prev, checked: true, configured: false }));
      }
    };
    void checkGithubStatus();
    return () => { active = false; };
  }, [getToken]);

  const resetForm = () => {
    setEditingId(null);
    setTitle(`${chapter?.title || 'Chapter'} — Study Notes`);
    setStatus('published');
    setIsFreePreview(false);
    setRepoFileName(defaultPath);
    setExternalUrl('');
    setFileSize('');
    setPageCount('');
    setIsDownloadable(false);
    setError('');
  };

  const handleInsertBlock = (blockType) => {
    setError('');
    try {
      const parsed = JSON.parse(jsonText);
      const next = parsed && typeof parsed === 'object' ? { ...parsed } : createSampleStructuredNote({ examTitle: exam?.title, chapterTitle: chapter?.title });
      const currentBlocks = Array.isArray(next.blocks) ? next.blocks : [];
      next.blocks = [...currentBlocks, JSON.parse(JSON.stringify(BLOCK_SNIPPETS[blockType]))];
      setJsonText(JSON.stringify(next, null, 2));
      setNotice(`Added "${blockType}" block cleanly.`);
    } catch {
      const sample = createSampleStructuredNote({ examTitle: exam?.title, chapterTitle: chapter?.title });
      sample.blocks.push(JSON.parse(JSON.stringify(BLOCK_SNIPPETS[blockType])));
      setJsonText(JSON.stringify(sample, null, 2));
      setNotice(`Initialized template with "${blockType}" block.`);
    }
  };

  const handleJsonFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const { note } = normalizeStructuredNote(text, title);
      setJsonText(JSON.stringify(note, null, 2));
      if (!editingId && note.title) setTitle(note.title);
      setNotice(`Loaded JSON from "${file.name}" (${note.blocks.length} blocks).`);
      setError('');
    } catch (err) {
      setError(err?.message || 'Selected file is not valid structured note JSON.');
    } finally {
      if (jsonUploadRef.current) jsonUploadRef.current.value = '';
    }
  };

  const handlePdfUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileUploading(true);
    setError('');
    try {
      const result = await uploadAsset(file, {
        folder: `chapters/${chapter.id}`,
        allowedExtensions: ['pdf', 'json']
      });
      setExternalUrl(result.url);
      if (/\.json$/i.test(file.name)) {
        setExternalType('structured_json');
      } else {
        setExternalType('pdf');
      }
      if (!fileSize && result.size) setFileSize(formatBytes(result.size));
      setNotice(`Uploaded "${file.name}" (${formatBytes(result.size)}). Save Note below to link it.`);
    } catch (err) {
      setError(err?.message || 'Upload failed.');
    } finally {
      setFileUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSaveChapterNotesPricing = async () => {
    if (!supabase || !chapter?.id) return;
    setSavingPricing(true);
    setError('');
    setNotice('');
    try {
      const cleanPrice = notesAccessMode === 'free' || notesAccessMode === 'included' ? 0 : Math.max(0, Number(notesPrice || 0));
      const { error: updateErr } = await supabase
        .from('chapters')
        .update({
          notes_access_mode: notesAccessMode,
          notes_price: cleanPrice
        })
        .eq('id', chapter.id);
      if (updateErr) throw updateErr;
      setNotice('Chapter Notes licensing & price saved.');
      await onSaved?.();
    } catch (err) {
      setError(getContentErrorMessage(err, 'Unable to update chapter notes pricing.'));
    } finally {
      setSavingPricing(false);
    }
  };

  const handleCommitGithubAndSave = async (e) => {
    e.preventDefault();
    if (!supabase) return;
    if (!title.trim()) {
      setError('Note title is required.');
      return;
    }
    if (!validation.valid) {
      setError(validation.errors[0] || 'Fix JSON validation errors before committing.');
      return;
    }

    setBusy(true);
    setError('');
    setNotice('');
    try {
      const token = await getToken();
      const resp = await fetch('/api/notes-github', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          route: 'notes-github',
          action: 'commit',
          examSlug: slugify(exam?.slug || exam?.title || 'exam'),
          chapterSlug: slugify(chapter?.slug || chapter?.title || 'chapter'),
          path: repoFileName.trim() || defaultPath,
          title: title.trim(),
          noteJson: validation.note,
          commitMessage: `${editingId ? 'Update' : 'Publish'} Zyvra notes: ${title.trim()}`
        })
      });
      const result = await resp.json().catch(() => ({}));
      if (!resp.ok || !result?.ok) {
        throw new Error(result?.error || 'Failed to commit chapter notes JSON to GitHub.');
      }

      const payload = {
        chapter_id: chapter.id,
        title: title.trim(),
        resource_type: normalizeChapterResourceType('structured_json', 'notes'),
        note_format: 'structured_json',
        storage_provider: 'github',
        file_url: result.jsdelivrUrl || result.rawUrl,
        raw_url: result.rawUrl,
        github_path: result.path,
        block_count: Number(result.blockCount || validation.blockCount || 0),
        metadata: result.metadata || {},
        is_downloadable: false,
        is_free_preview: Boolean(isFreePreview),
        status
      };

      const { error: dbErr } = editingId
        ? await supabase.from('chapter_resources').update(payload).eq('id', editingId)
        : await supabase.from('chapter_resources').insert(payload);

      if (dbErr) throw dbErr;

      setNotice(`Committed to ${result.path} and saved to chapter notes!`);
      resetForm();
      await loadResources();
    } catch (err) {
      setError(getContentErrorMessage(err, 'Unable to save GitHub chapter note.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveExternalNote = async (e) => {
    e.preventDefault();
    if (!supabase) return;
    if (!title.trim()) {
      setError('Note title is required.');
      return;
    }
    const cleanUrl = sanitizeDocumentInputUrl(externalUrl);
    if (!cleanUrl) {
      setError('Please enter a valid HTTPS URL or upload a file.');
      return;
    }

    setBusy(true);
    setError('');
    setNotice('');
    try {
      const isJson = externalType === 'structured_json' || /\.json(?:\?|$)/i.test(cleanUrl);
      const payload = {
        chapter_id: chapter.id,
        title: title.trim(),
        resource_type: normalizeChapterResourceType(externalType, 'pdf'),
        note_format: isJson ? 'structured_json' : 'pdf',
        storage_provider: isJson ? 'url' : 'url',
        file_url: cleanUrl,
        raw_url: isJson ? cleanUrl : null,
        file_size: String(fileSize || '').trim() || null,
        page_count: pageCount ? Math.trunc(Number(pageCount)) : null,
        is_downloadable: Boolean(isDownloadable),
        is_free_preview: Boolean(isFreePreview),
        status
      };

      const { error: dbErr } = editingId
        ? await supabase.from('chapter_resources').update(payload).eq('id', editingId)
        : await supabase.from('chapter_resources').insert(payload);

      if (dbErr) throw dbErr;

      setNotice('External note / PDF resource saved!');
      resetForm();
      await loadResources();
    } catch (err) {
      setError(getContentErrorMessage(err, 'Unable to save external note resource.'));
    } finally {
      setBusy(false);
    }
  };

  const handleEditResource = async (resRow) => {
    setError('');
    setNotice('');
    setEditingId(resRow.id);
    setTitle(resRow.title || '');
    setStatus(resRow.status || 'published');
    setIsFreePreview(Boolean(resRow.is_free_preview));
    setIsDownloadable(Boolean(resRow.is_downloadable));

    if (isStructuredNoteResource(resRow, resRow.raw_url || resRow.file_url)) {
      setSourceMode('github_json');
      if (resRow.github_path) setRepoFileName(resRow.github_path);
      try {
        const token = await getToken();
        const resp = await fetch('/api/notes-github', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            route: 'notes-github',
            action: 'read',
            resourceId: resRow.id,
            path: resRow.github_path || ''
          })
        });
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data?.note) {
          setJsonText(JSON.stringify(data.note, null, 2));
          setNotice(`Loaded note JSON (${data.source || 'github'}) for editing.`);
          return;
        }
      } catch {
        // Fallback to URL fetch or external tab
      }
      setExternalUrl(resRow.raw_url || resRow.file_url || '');
    } else {
      setSourceMode('external_url');
      setExternalType(resRow.resource_type || 'pdf');
      setExternalUrl(resRow.file_url || '');
      setFileSize(resRow.file_size || '');
      setPageCount(resRow.page_count ? String(resRow.page_count) : '');
    }
  };

  const handleArchiveResource = async (resRow) => {
    if (!window.confirm(`Archive note "${resRow.title}"?`) || !supabase) return;
    try {
      const { error: archErr } = await supabase
        .from('chapter_resources')
        .update({ status: 'archived' })
        .eq('id', resRow.id);
      if (archErr) throw archErr;
      await loadResources();
      setNotice(`Archived "${resRow.title}".`);
    } catch (err) {
      setError(getContentErrorMessage(err, 'Unable to archive note.'));
    }
  };

  const handleDeleteResource = async (resRow) => {
    if (!resRow?.id || deletingId) return;
    setError('');
    setNotice('');
    setDeletingId(resRow.id);
    try {
      const token = await getToken();
      const resp = await fetch('/api/notes-github', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          route: 'notes-github',
          action: 'delete',
          resourceId: resRow.id,
          path: resRow.github_path || resRow.metadata?.github_path || ''
        })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || 'Unable to permanently delete this note.');
      }

      if (previewResource?.resource?.id === resRow.id) {
        if (typeof previewResource?.url === 'string' && previewResource.url.startsWith('blob:')) {
          URL.revokeObjectURL(previewResource.url);
        }
        setPreviewResource(null);
      }
      if (editingId === resRow.id) {
        resetForm();
      }
      setConfirmDeleteId(null);
      setResources((prev) => prev.filter((item) => item.id !== resRow.id));
      await loadResources();
      onSaved?.();

      const ghSuffix = data.githubDeleted
        ? ' (removed from GitHub repo and database)'
        : data.githubMissing
          ? ' (removed from database; file was already absent on GitHub)'
          : ' (removed from database)';
      setNotice(`Permanently deleted "${resRow.title}"${ghSuffix}. You can now upload a fresh note.`);
    } catch (err) {
      setError(getContentErrorMessage(err, 'Unable to permanently delete note.'));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <>
      <div
        className="modal-backdrop p-3 sm:p-4"
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !previewResource) onClose();
        }}
      >
        <section
          className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-700/70 shadow-2xl p-4 sm:p-6 space-y-5 text-slate-900 dark:text-slate-100"
          role="dialog"
          aria-modal="true"
          aria-label={`Chapter notes: ${chapter?.title}`}
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
                  Chapter Notes Studio
                </span>
                {githubStatus.checked && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      githubStatus.configured
                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                        : 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30'
                    }`}
                  >
                    {githubStatus.configured
                      ? `GitHub: ${githubStatus.owner}/${githubStatus.repo} (${githubStatus.branch})`
                      : 'GitHub Repo Env Missing (URL/JSON Fallback Ready)'}
                  </span>
                )}
              </div>
              <h2 className="text-lg sm:text-xl font-black truncate mt-0.5">{chapter?.title}</h2>
              {exam?.title && <p className="text-xs text-slate-500 dark:text-slate-400 truncate">Exam: {exam.title}</p>}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close chapter notes manager"
              className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center shrink-0"
            >
              <X size={16} />
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 text-xs font-semibold text-rose-700 dark:text-rose-200">
              {error}
            </div>
          )}
          {notice && (
            <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-500/30 text-xs font-semibold text-emerald-700 dark:text-emerald-200">
              {notice}
            </div>
          )}

          {/* Notes Licensing Quick Config */}
          <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Strict Chapter Notes Access & Separate Price
              </strong>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Exam buyers only get notes if Free / Included; Notes buyers never unlock tests.
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Notes Access Rule</label>
                <select
                  value={notesAccessMode}
                  onChange={(e) => setNotesAccessMode(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                >
                  <option value="inherit">Inherit (Paid Exam stays separate)</option>
                  <option value="paid_own">Separate Paid Notes (₹)</option>
                  <option value="free">Free Notes for Everyone</option>
                  <option value="included">Include with Exam / Chapter Pass</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Notes Price (₹)</label>
                <input
                  type="number"
                  min="0"
                  disabled={notesAccessMode === 'free' || notesAccessMode === 'included'}
                  value={notesPrice}
                  onChange={(e) => setNotesPrice(Number(e.target.value))}
                  className="w-full px-3 py-2 min-h-[40px] rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-bold disabled:opacity-50"
                />
              </div>
              <button
                type="button"
                disabled={savingPricing}
                onClick={handleSaveChapterNotesPricing}
                className="px-4 py-2 min-h-[40px] rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {savingPricing ? <LoaderCircle size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                <span>Save Notes Rule</span>
              </button>
            </div>
          </div>

          {/* Existing Notes List */}
          <div className="space-y-2">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Published & Draft Notes ({resources.length})
            </h3>
            {loading ? (
              <div className="text-xs text-slate-500 py-2">Loading chapter notes...</div>
            ) : resources.length === 0 ? (
              <div className="p-4 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 text-center">
                No notes linked to this chapter yet. Author structured JSON notes or link a URL below.
              </div>
            ) : (
              <div className="space-y-2">
                {resources.map((item) => {
                  const isJson = isStructuredNoteResource(item, item.raw_url || item.file_url);
                  return (
                    <div
                      key={item.id}
                      className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
                          {isJson ? <FileJson size={16} /> : <FileText size={16} />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <strong className="text-xs sm:text-sm font-bold truncate">{item.title}</strong>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                              {item.storage_provider === 'github' ? 'GitHub JSON' : isJson ? 'JSON Note' : (item.resource_type || 'PDF').toUpperCase()}
                            </span>
                            {item.is_free_preview && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                Free Preview
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {item.github_path || item.raw_url || item.file_url}
                            {item.block_count > 0 ? ` · ${item.block_count} blocks` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        {confirmDeleteId === item.id ? (
                          <div className="flex items-center gap-1.5 bg-rose-500/10 border border-rose-500/30 rounded-xl px-2 py-1">
                            <span className="text-[11px] font-bold text-rose-700 dark:text-rose-200 px-1">
                              Delete permanently?
                            </span>
                            <button
                              type="button"
                              disabled={deletingId === item.id}
                              onClick={() => void handleDeleteResource(item)}
                              className="px-2.5 py-1 min-h-[32px] rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-extrabold inline-flex items-center gap-1 disabled:opacity-60"
                            >
                              {deletingId === item.id ? <LoaderCircle size={12} className="animate-spin" /> : <Trash2 size={12} />}
                              <span>{deletingId === item.id ? 'Deleting...' : 'Confirm'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === item.id}
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 min-h-[32px] rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold disabled:opacity-60"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => setPreviewResource({ resource: item, url: item.raw_url || item.file_url })}
                              className="px-2.5 py-1.5 min-h-[36px] rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 text-xs font-bold inline-flex items-center gap-1"
                            >
                              <Eye size={13} />
                              <span>Preview</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleEditResource(item)}
                              className="p-2 min-h-[36px] min-w-[36px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200"
                              title="Edit note"
                              aria-label="Edit note"
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleArchiveResource(item)}
                              className="p-2 min-h-[36px] min-w-[36px] rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300"
                              title="Archive note"
                              aria-label="Archive note"
                            >
                              <Archive size={13} />
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(deletingId)}
                              onClick={() => setConfirmDeleteId(item.id)}
                              className="px-2.5 py-1.5 min-h-[36px] rounded-xl bg-rose-500/12 hover:bg-rose-500/22 text-rose-700 dark:text-rose-300 text-xs font-bold inline-flex items-center gap-1 disabled:opacity-50"
                              title="Permanently delete note from GitHub & database"
                              aria-label={`Delete ${item.title}`}
                            >
                              <Trash2 size={13} />
                              <span>Delete</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Mode Tabs + Authoring Form */}
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSourceMode('github_json')}
                  className={`px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 ${
                    sourceMode === 'github_json'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <FileJson size={14} />
                  <span>Structured JSON + GitHub Storage</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode('external_url')}
                  className={`px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-bold inline-flex items-center gap-1.5 ${
                    sourceMode === 'external_url'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <Link2 size={14} />
                  <span>External Note URL / PDF Fallback</span>
                </button>
              </div>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white underline"
                >
                  Cancel Editing
                </button>
              )}
            </div>

            {/* Common Meta Row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Note Title</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Indus Valley Civilization — Master Notes"
                  className="w-full px-3 py-2 min-h-[40px] rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                    className="w-full px-2.5 py-2 min-h-[40px] rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                  >
                    <option value="published">Published</option>
                    <option value="draft">Draft</option>
                  </select>
                </div>
                <label className="flex items-center gap-1.5 text-xs font-semibold pt-5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isFreePreview}
                    onChange={(e) => setIsFreePreview(e.target.checked)}
                    className="accent-indigo-600 w-4 h-4"
                  />
                  <span>Free Preview</span>
                </label>
              </div>
            </div>

            {sourceMode === 'github_json' ? (
              <form onSubmit={handleCommitGithubAndSave} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                      GitHub File Path (`{githubStatus.basePath}/...`)
                    </label>
                    <input
                      type="text"
                      value={repoFileName}
                      onChange={(e) => setRepoFileName(e.target.value)}
                      placeholder="exam-slug/chapter-slug.json"
                      className="w-full px-3 py-2 min-h-[40px] rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                    />
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <input
                      ref={jsonUploadRef}
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={handleJsonFileUpload}
                    />
                    <button
                      type="button"
                      onClick={() => jsonUploadRef.current?.click()}
                      className="px-3 py-2 min-h-[40px] rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Upload size={13} />
                      <span>Upload .json</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const sample = createSampleStructuredNote({ examTitle: exam?.title, chapterTitle: chapter?.title });
                        setJsonText(JSON.stringify(sample, null, 2));
                        setNotice('Loaded full sample structured note template.');
                      }}
                      className="px-3 py-2 min-h-[40px] rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Sparkles size={13} className="text-amber-500" />
                      <span>Load Full Sample</span>
                    </button>
                  </div>
                </div>

                {/* Quick Block Inserters */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mr-1">Insert Block:</span>
                  {Object.keys(BLOCK_SNIPPETS).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleInsertBlock(key)}
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 border border-slate-200 dark:border-slate-700 text-[11px] font-bold inline-flex items-center gap-1 capitalize"
                    >
                      <Plus size={11} />
                      <span>{key}</span>
                    </button>
                  ))}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                      Structured Book JSON (`heading`, `paragraph`, `bullets`, `table`, `chart`, `mindmap`, `svg`)
                    </label>
                    <span
                      className={`text-[11px] font-bold ${
                        validation.valid ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {validation.valid
                        ? `✓ Valid (${validation.blockCount} blocks)`
                        : `✕ ${validation.errors[0] || 'Invalid JSON'}`}
                    </span>
                  </div>
                  <textarea
                    rows={10}
                    value={jsonText}
                    onChange={(e) => setJsonText(e.target.value)}
                    spellCheck={false}
                    className="w-full p-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono leading-relaxed focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={!validation.valid}
                    onClick={() => {
                      if (!validation.valid) return;
                      const blobUrl = URL.createObjectURL(
                        new Blob([JSON.stringify(validation.note, null, 2)], { type: 'application/json' })
                      );
                      setPreviewResource({
                        resource: {
                          id: editingId || 'preview-draft',
                          title: title.trim() || validation.note.title,
                          note_format: 'structured_json',
                          storage_provider: 'inline',
                          inlineNote: validation.note
                        },
                        url: blobUrl
                      });
                    }}
                    className="px-4 py-2 min-h-[42px] rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <BookOpen size={14} />
                    <span>Live Book Preview</span>
                  </button>

                  <button
                    type="submit"
                    disabled={busy || !validation.valid || !githubStatus.configured}
                    className="px-5 py-2 min-h-[42px] rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black inline-flex items-center gap-2 disabled:opacity-50"
                  >
                    {busy ? <RefreshCw size={14} className="animate-spin" /> : <CloudUpload size={14} />}
                    <span>{busy ? 'Committing to GitHub...' : editingId ? 'Update GitHub Note & Save' : 'Commit to GitHub & Save'}</span>
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleSaveExternalNote} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Format / Type</label>
                    <select
                      value={externalType}
                      onChange={(e) => setExternalType(e.target.value)}
                      className="w-full px-3 py-2 min-h-[40px] rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                    >
                      <option value="structured_json">Structured Note JSON URL (.json)</option>
                      <option value="pdf">PDF Document</option>
                      <option value="formula_sheet">Formula Sheet</option>
                      <option value="revision_sheet">Revision Sheet</option>
                      <option value="notes">Notes Handout</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">External HTTPS URL or Supabase Path</label>
                    <input
                      type="url"
                      value={externalUrl}
                      onChange={(e) => setExternalUrl(e.target.value)}
                      placeholder="https://cdn.jsdelivr.net/gh/... or PDF URL"
                      className="w-full px-3 py-2 min-h-[40px] rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,.json,application/pdf,application/json"
                      className="hidden"
                      onChange={handlePdfUpload}
                    />
                    <button
                      type="button"
                      disabled={fileUploading}
                      onClick={() => fileInputRef.current?.click()}
                      className="px-3.5 py-2 min-h-[40px] rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      {fileUploading ? <RefreshCw size={13} className="animate-spin" /> : <Upload size={13} />}
                      <span>{fileUploading ? 'Uploading...' : 'Upload PDF / JSON to Storage'}</span>
                    </button>
                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isDownloadable}
                        onChange={(e) => setIsDownloadable(e.target.checked)}
                        className="accent-indigo-600 w-4 h-4"
                      />
                      <span>Allow Download</span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="px-5 py-2 min-h-[42px] rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {busy ? <LoaderCircle size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                    <span>{editingId ? 'Update External Note' : 'Save External Note'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </section>
      </div>

      {previewResource && (
        <PdfReaderModal
          resource={previewResource.resource}
          url={previewResource.url}
          onClose={() => {
            if (typeof previewResource?.url === 'string' && previewResource.url.startsWith('blob:')) {
              URL.revokeObjectURL(previewResource.url);
            }
            setPreviewResource(null);
          }}
        />
      )}
    </>
  );
}
