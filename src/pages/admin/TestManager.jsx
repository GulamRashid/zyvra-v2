import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, CheckSquare, ClipboardList, Clock3, Coins, FileQuestion, Plus, Search, Sparkles, Square, Trash2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import useContentCatalog from '../../hooks/useContentCatalog';
import { getOptionEntries, TEST_PATTERNS } from '../../lib/tests';
import { getContentErrorMessage } from '../../lib/content';
import { fetchAllSupabaseRows } from '../../lib/supabaseQuery';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import HierarchicalChapterSelect from '../../components/admin/HierarchicalChapterSelect';
import HierarchicalFolderSelect from '../../components/admin/HierarchicalFolderSelect';

const initialTest = {
  title: '', instructions: '', pattern: TEST_PATTERNS[0].value, duration_minutes: 60,
  attempt_limit: 99, positive_marks: 1, negative_marks: 0.25,
  mandatory_option_e_penalty: 0.25, coin_reward_enabled: true,
  shuffle_options: false,
  chapter_id: '', folder_id: '', test_type: 'chapter_test',
  solution_mode: 'after_submit', status: 'draft'
};

function slugifyTestTitle(title) {
  let slug = String(title || '')
    .trim()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  while (slug.startsWith('-')) slug = slug.slice(1);
  while (slug.endsWith('-')) slug = slug.slice(0, -1);
  return slug || 'test';
}

function TestEditor({ test, chapters, folders, exams, linkedOptionCounts, onClose, onSaved }) {
  const [values, setValues] = useState(() => test
    ? { ...initialTest, ...test, status: String(test.status || 'draft').toLowerCase() }
    : { ...initialTest });
  const [placementMode, setPlacementMode] = useState(() => (test?.folder_id && !test?.chapter_id ? 'folder' : 'chapter'));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const setField = (field, value) => setValues((current) => ({ ...current, [field]: value }));

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
  const save = async (event) => {
    event.preventDefault();
    setError('');
    const title = String(values.title || '').trim();
    if (title.length < 3 || title.length > 120) { setError('Test title must be between 3 and 120 characters.'); return; }
    if (placementMode === 'chapter') {
      if (!values.chapter_id || !chapters.some((chapter) => chapter.id === values.chapter_id)) {
        setError('Select a valid chapter for this test (or switch placement to Book / Folder).');
        return;
      }
    } else if (!values.folder_id || !folders.some((folder) => folder.id === values.folder_id)) {
      setError('Select a valid Book / Folder for this test.');
      return;
    }
    if (!Number.isInteger(Number(values.duration_minutes)) || Number(values.duration_minutes) < 1 || Number(values.duration_minutes) > 1440) { setError('Duration must be between 1 and 1440 minutes.'); return; }
    if (!Number.isInteger(Number(values.attempt_limit)) || Number(values.attempt_limit) < 1 || Number(values.attempt_limit) > 100) { setError('Attempt limit must be between 1 and 100.'); return; }
    if (!(Number(values.positive_marks) > 0) || !Number.isFinite(Number(values.positive_marks))) { setError('Positive marks must be greater than zero.'); return; }
    if (Number(values.negative_marks) < 0 || !Number.isFinite(Number(values.negative_marks))) { setError('Negative marks cannot be less than zero.'); return; }
    if (values.pattern === 'bpsc-mandatory-e' && (Number(values.mandatory_option_e_penalty) < 0 || !Number.isFinite(Number(values.mandatory_option_e_penalty)))) { setError('The blank Option E penalty must be zero or greater.'); return; }
    const requiredOptions = TEST_PATTERNS.find((pattern) => pattern.value === values.pattern)?.optionCount;
    if (linkedOptionCounts.some((count) => count !== requiredOptions)) { setError(`This test contains questions that do not match the ${requiredOptions}-option pattern. Remove incompatible questions before changing its pattern.`); return; }
    if (!supabase) { setError('Supabase is not configured.'); return; }
    const selectedChapterObj = placementMode === 'chapter' ? chapters.find((c) => c.id === values.chapter_id) : null;
    const resolvedFolderId = placementMode === 'folder' ? values.folder_id : (selectedChapterObj?.folder_id || null);
    const resolvedFolderObj = resolvedFolderId ? folders.find((f) => f.id === resolvedFolderId) : null;
    const payload = {
      title,
      slug: slugifyTestTitle(title),
      instructions: String(values.instructions || '').trim() || null,
      pattern: values.pattern,
      duration_minutes: Number(values.duration_minutes),
      attempt_limit: Number(values.attempt_limit),
      positive_marks: Number(values.positive_marks),
      negative_marks: Number(values.negative_marks),
      mandatory_option_e_penalty: values.pattern === 'bpsc-mandatory-e' ? Number(values.mandatory_option_e_penalty) : 0,
      coin_reward_enabled: Boolean(values.coin_reward_enabled),
      shuffle_options: Boolean(values.shuffle_options),
      chapter_id: placementMode === 'chapter' ? values.chapter_id : null,
      folder_id: resolvedFolderId,
      exam_id: resolvedFolderObj?.exam_id || null,
      test_type: values.test_type || 'chapter_test',
      solution_mode: values.solution_mode || 'after_submit',
      status: String(values.status || 'draft').toLowerCase()
    };
    setSaving(true);
    try {
      const request = test ? supabase.from('tests').update(payload).eq('id', test.id) : supabase.from('tests').insert(payload);
      const { error: saveError } = await request;
      if (saveError) throw saveError;
      await onSaved();
      onClose();
    } catch (saveError) {
      setError(getContentErrorMessage(saveError, 'Unable to save test configuration.'));
    } finally { setSaving(false); }
  };
  const handleTestKeyDown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (!saving) save(e);
    } else if (e.key === 'Escape') {
      onClose();
    }
  };
  return <div className="modal-backdrop" role="presentation" onClick={onClose}><form className="content-dialog test-editor-dialog" role="dialog" aria-modal="true" aria-labelledby="test-editor-title" onSubmit={save} onKeyDown={handleTestKeyDown} onClick={(e) => e.stopPropagation()}>
    <button className="modal-close" type="button" aria-label="Close dialog" onClick={onClose}>×</button>
    <div className="eyebrow">TEST CONFIGURATION</div>
    <h2 id="test-editor-title">{test ? 'Edit test' : 'Create a test'}</h2>

    {/* 1-Click Exam Presets for Quick Configuration */}
    <div className="p-3 mb-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
          <Sparkles size={13} className="text-amber-500 dark:text-amber-400" /> Quick Exam Presets (1-Click Setup)
        </span>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">Auto-fills timing & marking</span>
      </div>
      <div className="flex flex-wrap gap-1.5 pt-1">
        <button
          type="button"
          className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30 transition-colors font-medium text-xs"
          onClick={() => {
            setValues((cur) => ({
              ...cur,
              pattern: 'bpsc-mandatory-e',
              positive_marks: 1,
              negative_marks: 0.25,
              mandatory_option_e_penalty: 0.25,
              duration_minutes: 120,
              attempt_limit: 3,
              solution_mode: 'after_submit'
            }));
          }}
        >
          🎯 BPSC 5-Option (1 Mark, -0.25)
        </button>
        <button
          type="button"
          className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 transition-colors font-medium text-xs"
          onClick={() => {
            setValues((cur) => ({
              ...cur,
              pattern: 'standard-4',
              positive_marks: 2,
              negative_marks: 0.5,
              mandatory_option_e_penalty: 0,
              duration_minutes: 60,
              attempt_limit: 3,
              solution_mode: 'after_submit'
            }));
          }}
        >
          ⚡ Standard 4-Option (2 Marks, -0.50)
        </button>
        <button
          type="button"
          className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 transition-colors font-medium text-xs"
          onClick={() => {
            setValues((cur) => ({
              ...cur,
              pattern: 'standard-4',
              positive_marks: 1,
              negative_marks: 0.25,
              mandatory_option_e_penalty: 0,
              duration_minutes: 10,
              attempt_limit: 99,
              solution_mode: 'after_submit'
            }));
          }}
        >
          ⚡ Chapter 10-Q Mini-Test (10m, Reattempts ON)
        </button>
      </div>
    </div>

    <label className="field-label">Test title *<input className="text-input" value={values.title} onChange={(event) => setField('title', event.target.value)} minLength="3" maxLength="120" required placeholder="e.g. Indian Polity — Full Mock 1" /></label>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <label className="field-label">Test type
        <select className="text-input" value={values.test_type || 'chapter_test'} onChange={(event) => setField('test_type', event.target.value)}>
          <option value="chapter_test">Chapter Mini-Test (10 Qs)</option>
          <option value="full_mock">Full Mock Test (Book / Exam)</option>
          <option value="sectional_test">Sectional / Subject Test</option>
          <option value="pyq">Previous Year Paper (PYQ)</option>
        </select>
      </label>
      <div className="field-label">
        <span>Placement (Attach to) *</span>
        <div className="flex gap-1.5 mt-1">
          <button
            type="button"
            onClick={() => setPlacementMode('chapter')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold border transition-colors ${
              placementMode === 'chapter'
                ? 'bg-indigo-600 text-white border-indigo-500'
                : 'bg-slate-800/50 text-slate-300 border-slate-700'
            }`}
          >
            Chapter
          </button>
          <button
            type="button"
            onClick={() => setPlacementMode('folder')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold border transition-colors ${
              placementMode === 'folder'
                ? 'bg-indigo-600 text-white border-indigo-500'
                : 'bg-slate-800/50 text-slate-300 border-slate-700'
            }`}
          >
            Book / Folder
          </button>
        </div>
      </div>
    </div>
    {placementMode === 'chapter' ? (
      <div className="field-label">
        <span>Chapter mapping *</span>
        <HierarchicalChapterSelect
          chapters={chapters}
          folders={folders}
          exams={exams}
          value={values.chapter_id}
          onChange={(chapterId) => setField('chapter_id', chapterId)}
          required
        />
      </div>
    ) : (
      <div className="field-label">
        <span>Book / Folder mapping *</span>
        <HierarchicalFolderSelect
          folders={folders}
          exams={exams}
          value={values.folder_id}
          onChange={(folderId) => setField('folder_id', folderId)}
          allOptionLabel="Select a Book or Folder…"
          showSearch={true}
        />
      </div>
    )}
    <label className="field-label">Question pattern *<select className="text-input" value={values.pattern} onChange={(event) => setField('pattern', event.target.value)}>{TEST_PATTERNS.map((pattern) => <option value={pattern.value} key={pattern.value}>{pattern.label}</option>)}</select><small>{TEST_PATTERNS.find((item) => item.value === values.pattern)?.optionCount} options per question.</small></label>
    {values.pattern === 'bpsc-mandatory-e' && <label className="field-label">Penalty when student leaves Option E blank *<div className="number-input"><input aria-label="Mandatory Option E blank penalty" type="number" min="0" step="0.01" value={values.mandatory_option_e_penalty} onChange={(event) => setField('mandatory_option_e_penalty', event.target.value)} required /><span>marks deducted</span></div><small>Applies only when no answer is selected. Selecting option E is a valid response.</small></label>}
    <div className="test-config-grid"><label className="field-label">Duration (minutes) *<input className="text-input" type="number" min="1" max="1440" step="1" value={values.duration_minutes} onChange={(event) => setField('duration_minutes', event.target.value)} required /></label><label className="field-label">Attempt limit *<input className="text-input" type="number" min="1" max="100" step="1" value={values.attempt_limit} onChange={(event) => setField('attempt_limit', event.target.value)} required /></label><label className="field-label">Positive marks *<input className="text-input" type="number" min="0.01" step="0.01" value={values.positive_marks} onChange={(event) => setField('positive_marks', event.target.value)} required /></label><label className="field-label">Negative marks *<input className="text-input" type="number" min="0" step="0.01" value={values.negative_marks} onChange={(event) => setField('negative_marks', event.target.value)} required /></label></div>
    <label className="field-label">Instructions<textarea className="text-input content-textarea" rows="3" value={values.instructions || ''} onChange={(event) => setField('instructions', event.target.value)} placeholder="Instructions shown before the student starts." /></label>
    <label className="content-switch"><input type="checkbox" checked={Boolean(values.coin_reward_enabled)} onChange={(event) => setField('coin_reward_enabled', event.target.checked)} /><span>Enable Zyvra Coins reward (qualification and first-attempt rules enforced by server)</span></label>
    <label className="content-switch"><input type="checkbox" checked={Boolean(values.shuffle_options)} onChange={(event) => setField('shuffle_options', event.target.checked)} /><span>Shuffle options per attempt (deterministic per-attempt order; Option E &amp; &ldquo;All/None of the above&rdquo; stay pinned at the bottom)</span></label>
    <label className="field-label">Answer & explanation display
      <select className="text-input" value={values.solution_mode || 'after_submit'} onChange={(event) => setField('solution_mode', event.target.value)}>
        <option value="after_submit">Exam Mode (परीक्षा मोड — सबमिट करने के बाद रिजल्ट व समाधान दिखेगा)</option>
        <option value="immediate">Practice Mode (प्रैक्टिस मोड — विकल्प चुनते ही तुरंत सही उत्तर व व्याख्या दिखेगी)</option>
      </select>
      <small>Practice mode reveals correct answer, explanation, and option notes right as the student picks an answer.</small>
    </label>
    <label className="field-label">Availability
      <select className="text-input" value={values.status} onChange={(event) => { setField('status', event.target.value); setError(''); }}>
        <option value="draft">Draft (केवल एडमिन को दिखेगा — अप्रकाशित)</option>
        <option value="published">Published (लाइव — छात्र टेस्ट दे सकते हैं)</option>
        <option value="scheduled">Scheduled (शेड्यूल किया गया)</option>
        <option value="paused">Paused (अस्थायी रूप से रोका गया)</option>
      </select>
    </label>
    {error && <div className="feedback error-feedback" role="alert">{error}</div>}
    <div className="modal-actions"><button type="button" className="button button-outline" onClick={onClose}>Cancel</button><button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Saving…' : test ? 'Save test' : 'Create test'}</button></div>
  </form></div>;
}

function getQuestionTags(question) {
  if (!question || !question.tags) return [];
  if (Array.isArray(question.tags)) return question.tags.map((t) => String(t).trim()).filter(Boolean);
  if (typeof question.tags === 'string') {
    return question.tags.split(',').map((t) => t.trim()).filter(Boolean);
  }
  return [];
}

export default function TestManager() {
  const { exams, folders, chapters } = useContentCatalog();
  const [tests, setTests] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [testQuestions, setTestQuestions] = useState([]);
  const [allTestQuestions, setAllTestQuestions] = useState([]);
  const [selectedTestId, setSelectedTestId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [query, setQuery] = useState('');
  const [selectedExamFilter, setSelectedExamFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [bulkMovingEmpty, setBulkMovingEmpty] = useState(false);
  const [questionSearch, setQuestionSearch] = useState('');
  const [usageScopeFilter, setUsageScopeFilter] = useState('all');
  const [tagFilter, setTagFilter] = useState('all');
  const [hideUsedInOtherSets, setHideUsedInOtherSets] = useState(false);
  const [selectedQuestionIds, setSelectedQuestionIds] = useState([]);
  const [editor, setEditor] = useState(null);
  const [testToDelete, setTestToDelete] = useState(null);
  const [deletingTest, setDeletingTest] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);

  const questionCountByTest = useMemo(() => {
    const counts = new Map();
    (allTestQuestions || []).forEach((tq) => {
      counts.set(tq.test_id, (counts.get(tq.test_id) || 0) + 1);
    });
    return counts;
  }, [allTestQuestions]);

  const refresh = async () => {
    if (!supabase) { setError('Supabase is not configured.'); setLoading(false); return; }
    const [loadedTests, loadedQuestions, loadedTq] = await Promise.all([
      fetchAllSupabaseRows((start, end) =>
        supabase.from('tests').select('id, chapter_id, folder_id, exam_id, test_type, title, slug, instructions, pattern, duration_minutes, attempt_limit, positive_marks, negative_marks, mandatory_option_e_penalty, coin_reward_enabled, shuffle_options, solution_mode, is_free, status, created_at, updated_at').order('created_at', { ascending: false }).range(start, end)
      ),
      fetchAllSupabaseRows((start, end) =>
        supabase.from('questions').select('id, chapter_id, question_type, question_text, question_text_hi, options, correct_answer, explanation, explanation_hi, distractor_notes, subject, topic, difficulty, tags, usage_scope, status, created_at, updated_at').order('created_at', { ascending: false }).range(start, end)
      ),
      fetchAllSupabaseRows((start, end) =>
        supabase.from('test_questions').select('id, test_id, question_id, display_order').range(start, end)
      )
    ]);
    setTests(loadedTests);
    setQuestions(loadedQuestions);
    setAllTestQuestions(loadedTq);
    setLoading(false);
  };
  useEffect(() => { refresh().catch((loadError) => { setError(getContentErrorMessage(loadError, 'Unable to load tests.')); setLoading(false); }); }, []);

  const selectedTest = tests.find((test) => test.id === selectedTestId);
  const testPattern = TEST_PATTERNS.find((pattern) => pattern.value === selectedTest?.pattern) || TEST_PATTERNS[0];
  const testById = useMemo(() => new Map(tests.map((test) => [test.id, test])), [tests]);

  const scopedChapterIds = useMemo(() => {
    if (!selectedTest) return new Set();
    if (selectedTest.chapter_id) return new Set([selectedTest.chapter_id]);
    if (!selectedTest.folder_id) return new Set();
    const folderIds = new Set([selectedTest.folder_id]);
    let added = true;
    while (added) {
      added = false;
      folders.forEach((f) => {
        const parentId = f.parent_folder_id || f.parent_id;
        if (parentId && folderIds.has(parentId) && !folderIds.has(f.id)) {
          folderIds.add(f.id);
          added = true;
        }
      });
    }
    return new Set(chapters.filter((c) => folderIds.has(c.folder_id)).map((c) => c.id));
  }, [selectedTest, folders, chapters]);

  // Map from question_id to array of tests where this question is assigned
  const questionUsageMap = useMemo(() => {
    const map = new Map();
    (allTestQuestions || []).forEach((tq) => {
      const test = testById.get(tq.test_id);
      if (!test) return;
      const list = map.get(tq.question_id) || [];
      if (!list.some((t) => t.id === test.id)) {
        list.push(test);
      }
      map.set(tq.question_id, list);
    });
    return map;
  }, [allTestQuestions, testById]);

  // Unique tags across questions in this chapter or folder bundle
  const availableTags = useMemo(() => {
    if (!selectedTest || scopedChapterIds.size === 0) return [];
    const tagSet = new Set();
    questions.forEach((q) => {
      if (scopedChapterIds.has(q.chapter_id)) {
        getQuestionTags(q).forEach((tag) => tagSet.add(tag));
      }
    });
    return Array.from(tagSet).sort((a, b) => a.localeCompare(b));
  }, [questions, selectedTest, scopedChapterIds]);

  // Count of compatible questions in scope already used in other tests
  const usedInOtherSetsCount = useMemo(() => {
    if (!selectedTest || scopedChapterIds.size === 0) return 0;
    const currentTestQuestionIds = new Set(testQuestions.map((tq) => tq.question_id));
    return questions.filter((q) => {
      if (!scopedChapterIds.has(q.chapter_id)) return false;
      if (currentTestQuestionIds.has(q.id)) return false;
      const otherTests = (questionUsageMap.get(q.id) || []).filter(
        (t) => t.id !== selectedTest.id && (
          selectedTest.chapter_id
            ? t.chapter_id === selectedTest.chapter_id
            : (scopedChapterIds.has(t.chapter_id) || t.folder_id === selectedTest.folder_id)
        )
      );
      return otherTests.length > 0;
    }).length;
  }, [questions, selectedTest, scopedChapterIds, testQuestions, questionUsageMap]);

  const compatibleQuestions = useMemo(() => {
    if (!selectedTest || scopedChapterIds.size === 0) return [];
    return questions.filter((question) => {
      const optionCount = getOptionEntries(question.options).length;
      if (optionCount !== testPattern.optionCount || question.status !== 'published') return false;
      const usageScope = question.usage_scope || 'both';
      if (!['both', 'test_only'].includes(usageScope)) return false;
      if (usageScopeFilter !== 'all' && usageScope !== usageScopeFilter) return false;
      if (!scopedChapterIds.has(question.chapter_id)) return false;

      // Tag filter
      if (tagFilter !== 'all') {
        const qTags = getQuestionTags(question).map((t) => t.toLowerCase());
        if (!qTags.includes(tagFilter.toLowerCase())) return false;
      }

      // Hide questions already used in other sets in the same scope
      if (hideUsedInOtherSets) {
        const otherTests = (questionUsageMap.get(question.id) || []).filter(
          (t) => t.id !== selectedTest.id && (
            selectedTest.chapter_id
              ? t.chapter_id === selectedTest.chapter_id
              : (scopedChapterIds.has(t.chapter_id) || t.folder_id === selectedTest.folder_id)
          )
        );
        if (otherTests.length > 0) return false;
      }

      const search = questionSearch.trim().toLowerCase();
      if (!search) return true;

      const qTextEn = question.question_text?.en || question.question_text || '';
      const qTextHi = question.question_text_hi || question.question_hi || '';
      const qSubject = question.subject || '';
      const qType = question.question_type || 'mcq';
      const qTags = getQuestionTags(question).join(' ');
      const combined = `${qTextEn} ${qTextHi} ${qSubject} ${qType} ${qTags}`.toLowerCase();
      return combined.includes(search);
    });
  }, [questions, selectedTest, scopedChapterIds, testPattern, questionSearch, usageScopeFilter, tagFilter, hideUsedInOtherSets, questionUsageMap]);

  const unlinkedQuestions = useMemo(() => {
    const existing = new Set(testQuestions.map((item) => item.question_id));
    return compatibleQuestions.filter((question) => !existing.has(question.id));
  }, [compatibleQuestions, testQuestions]);

  const allSelected = unlinkedQuestions.length > 0 && unlinkedQuestions.every((q) => selectedQuestionIds.includes(q.id));
  const toggleSelectAll = () => {
    if (allSelected) {
      const unlinkedIds = new Set(unlinkedQuestions.map((q) => q.id));
      setSelectedQuestionIds((current) => current.filter((id) => !unlinkedIds.has(id)));
    } else {
      const unlinkedIds = unlinkedQuestions.map((q) => q.id);
      setSelectedQuestionIds((current) => Array.from(new Set([...current, ...unlinkedIds])));
    }
  };
  const orderedQuestions = testQuestions.map((link) => ({ ...link, question: questions.find((question) => question.id === link.question_id) })).filter((item) => item.question);
  const chapterTitle = useCallback((chapterId) => chapters.find((chapter) => chapter.id === chapterId)?.title || 'Unmapped chapter', [chapters]);
  const resolveTestExamId = useCallback((test) => {
    if (!test) return null;
    if (test.exam_id) return test.exam_id;
    if (test.chapter_id) {
      const ch = chapters.find((c) => c.id === test.chapter_id);
      const fo = ch ? folders.find((f) => f.id === ch.folder_id) : null;
      if (fo?.exam_id) return fo.exam_id;
    }
    if (test.folder_id) {
      const fo = folders.find((f) => f.id === test.folder_id);
      if (fo?.exam_id) return fo.exam_id;
    }
    return null;
  }, [chapters, folders]);
  const testLocationLabel = useCallback((test) => {
    if (!test) return 'Unmapped chapter';
    if (test.chapter_id) return chapterTitle(test.chapter_id);
    if (test.folder_id) {
      const fo = folders.find((f) => f.id === test.folder_id);
      return fo ? `Book/Folder · ${fo.title}` : 'Folder Bundle';
    }
    if (test.exam_id) {
      const ex = exams.find((e) => e.id === test.exam_id);
      return ex ? `Exam · ${ex.title}` : 'Exam Mock';
    }
    return 'Unmapped chapter';
  }, [chapterTitle, folders, exams]);
  const loadTestQuestions = async (testId) => {
    if (!testId || !supabase) { setTestQuestions([]); return; }
    const { data, error: loadError } = await supabase.from('test_questions').select('id, test_id, question_id, display_order, created_at, updated_at').eq('test_id', testId).order('display_order', { ascending: true });
    if (loadError) throw loadError;
    const links = data || [];
    const loadedIds = new Set(questions.map((q) => q.id));
    const missingIds = [...new Set(links.map((l) => l.question_id).filter((id) => id && !loadedIds.has(id)))];
    if (missingIds.length > 0) {
      const { data: missingQuestions } = await supabase.from('questions').select('id, chapter_id, question_type, question_text, question_text_hi, options, correct_answer, explanation, explanation_hi, distractor_notes, subject, topic, difficulty, tags, usage_scope, status, created_at, updated_at').in('id', missingIds);
      if (Array.isArray(missingQuestions) && missingQuestions.length > 0) {
        setQuestions((prev) => {
          const existing = new Set(prev.map((q) => q.id));
          return [...prev, ...missingQuestions.filter((q) => !existing.has(q.id))];
        });
      }
    }
    setTestQuestions(links);
    setSelectedQuestionIds([]);
  };
  const selectTest = async (testId) => {
    setSelectedTestId(testId);
    setError('');
    try { await loadTestQuestions(testId); }
    catch (loadError) { setError(getContentErrorMessage(loadError, 'Unable to load this test’s question order.')); }
  };
  const saveTest = async () => {
    await refresh();
    if (editor?.test) await loadTestQuestions(editor.test.id);
  };
  const addSelected = async () => {
    if (!selectedTest || !selectedQuestionIds.length || !supabase) return;
    setError('');
    try {
      const existing = new Set(testQuestions.map((item) => item.question_id));
      const additions = selectedQuestionIds.filter((id) => !existing.has(id)).map((question_id, index) => ({
        test_id: selectedTest.id,
        question_id,
        display_order: testQuestions.length + index
      }));
      if (additions.length) {
        const { data: insertedTq, error: addError } = await supabase
          .from('test_questions')
          .insert(additions)
          .select('id, test_id, question_id, display_order');
        if (addError) throw addError;
        if (insertedTq) {
          setAllTestQuestions((prev) => [...prev, ...insertedTq]);
        }
      }
      await loadTestQuestions(selectedTest.id);
    } catch (addError) { setError(getContentErrorMessage(addError, 'Unable to add questions to this test.')); }
  };
  const moveQuestion = async (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= testQuestions.length || savingOrder) return;
    const reordered = [...testQuestions];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    const normalized = reordered.map((item, order) => ({ ...item, display_order: order }));
    setSavingOrder(true);
    try {
      const { error: orderError } = await supabase.from('test_questions').upsert(normalized, { onConflict: 'id' });
      if (orderError) throw orderError;
      setTestQuestions(normalized);
    } catch (orderError) { setError(getContentErrorMessage(orderError, 'Unable to update question order.')); }
    finally { setSavingOrder(false); }
  };
  const removeQuestion = async (link) => {
    if (!supabase) return;
    try {
      const { error: removeError } = await supabase.from('test_questions').delete().eq('id', link.id);
      if (removeError) throw removeError;
      setAllTestQuestions((prev) => prev.filter((item) => item.id !== link.id));
      await loadTestQuestions(selectedTest.id);
    } catch (removeError) { setError(getContentErrorMessage(removeError, 'Unable to remove question.')); }
  };

  const executeDeleteTest = async (test) => {
    if (!test || !supabase) return;
    setDeletingTest(true);
    setError('');
    try {
      // 1. Delete dependent records cleanly
      await supabase.from('test_questions').delete().eq('test_id', test.id);
      await supabase.from('test_attempts').delete().eq('test_id', test.id);
      setAllTestQuestions((prev) => prev.filter((item) => item.test_id !== test.id));
      await supabase.from('test_attempts').delete().eq('test_id', test.id);

      // 2. Delete test from tests table and verify rows deleted
      const { data, error: deleteError } = await supabase
        .from('tests')
        .delete()
        .eq('id', test.id)
        .select();

      if (deleteError) throw deleteError;
      if (!data || data.length === 0) {
        throw new Error('Test could not be deleted. Check admin permissions (RLS policy).');
      }

      // 3. Immediately update state
      setTests((current) => current.filter((item) => item.id !== test.id));
      if (selectedTestId === test.id) {
        setSelectedTestId('');
        setTestQuestions([]);
      }
      setTestToDelete(null);
      setSuccessMessage(`“${test.title}” was permanently deleted.`);
      setTimeout(() => setSuccessMessage(''), 5000);
    } catch (err) {
      setError(getContentErrorMessage(err, 'Unable to delete this test.'));
    } finally {
      setDeletingTest(false);
    }
  };

  const emptyPublishedTests = useMemo(() => {
    return tests.filter((t) => String(t.status || '').toLowerCase() === 'published' && (questionCountByTest.get(t.id) || 0) === 0);
  }, [tests, questionCountByTest]);

  const moveEmptyPublishedToDraft = async () => {
    if (!supabase || emptyPublishedTests.length === 0 || bulkMovingEmpty) return;
    const confirmed = window.confirm(`Move ${emptyPublishedTests.length} empty published tests (0 questions) to Draft so students don't see empty tests?`);
    if (!confirmed) return;
    setBulkMovingEmpty(true);
    setError('');
    setSuccessMessage('');
    try {
      const ids = emptyPublishedTests.map((t) => t.id);
      const { error: updErr } = await supabase
        .from('tests')
        .update({ status: 'draft', updated_at: new Date().toISOString() })
        .in('id', ids);
      if (updErr) throw updErr;
      setSuccessMessage(`Moved ${ids.length} empty published tests to Draft.`);
      await refresh();
    } catch (err) {
      setError(getContentErrorMessage(err, 'Unable to move empty tests to Draft.'));
    } finally {
      setBulkMovingEmpty(false);
    }
  };

  const filteredTests = useMemo(() => {
    return tests.filter((test) => {
      if (selectedExamFilter !== 'all') {
        if (resolveTestExamId(test) !== selectedExamFilter) return false;
      }
      const qCount = questionCountByTest.get(test.id) || 0;
      const st = String(test.status || 'draft').toLowerCase();
      if (statusFilter === 'published' && st !== 'published') return false;
      if (statusFilter === 'draft' && st !== 'draft') return false;
      if (statusFilter === 'empty' && qCount > 0) return false;
      if (statusFilter === 'has_questions' && qCount === 0) return false;

      if (!query.trim()) return true;
      const q = query.trim().toLowerCase();
      const locName = testLocationLabel(test).toLowerCase();
      const title = (test.title || '').toLowerCase();
      const pattern = (test.pattern || '').toLowerCase();
      return title.includes(q) || pattern.includes(q) || locName.includes(q);
    });
  }, [tests, selectedExamFilter, resolveTestExamId, statusFilter, questionCountByTest, query, testLocationLabel]);

  return <div className="test-manager-page">
    <div className="page-heading"><div><div className="eyebrow">ADMINISTRATION / ASSESSMENT DESIGN</div><h1>Test manager</h1><p>Configure BPSC patterns, scoring rules and question order.</p></div><button className="button button-primary" onClick={() => setEditor({ test: null })}><Plus size={15} /> Create test</button></div>
    <div className="rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/90 dark:bg-indigo-950/30 px-3.5 py-2.5 text-xs text-indigo-950 dark:text-indigo-200 flex items-center gap-2 mb-4">
      <span className="leading-relaxed">💡 <strong className="font-bold text-indigo-900 dark:text-indigo-100">त्वरित सहायता:</strong> नया टेस्ट बनाने के लिए 'Create test' पर क्लिक करें। टेस्ट बनने के बाद उस पर क्लिक करके दाईं ओर प्रश्न बैंक से सवाल जोड़ें और 'Published' स्टेटस सेट करें ताकि छात्र उसे हल कर सकें।</span>
    </div>
    {error && <div className="feedback error-feedback" role="alert">{error}</div>}
    {successMessage && <div className="feedback success-feedback" role="status">{successMessage}</div>}
    <div className="test-manager-layout">
      <aside className="test-list-panel panel-card">
        <div className="section-heading"><div><div className="eyebrow">ASSESSMENTS</div><h2>All tests</h2></div><span className="chapter-item-count">{filteredTests.length}</span></div>
        {exams.length > 1 && (
          <div className="mb-2">
            <select
              className="text-input text-xs py-1.5 px-2 bg-slate-100 dark:bg-slate-900 border-slate-300 dark:border-slate-700/80 w-full rounded-lg text-slate-800 dark:text-slate-200 focus:ring-1 focus:ring-indigo-400"
              value={selectedExamFilter}
              onChange={(e) => setSelectedExamFilter(e.target.value)}
              aria-label="Filter tests by exam"
            >
              <option value="all">📚 All Exams ({tests.length})</option>
              {exams.map((exam) => {
                const count = tests.filter((t) => resolveTestExamId(t) === exam.id).length;
                return (
                  <option value={exam.id} key={exam.id}>
                    {exam.title} ({count})
                  </option>
                );
              })}
            </select>
          </div>
        )}
        <div className="mb-2 flex flex-wrap gap-1">
          {[
            { id: 'all', label: `All (${tests.length})` },
            { id: 'published', label: 'Published' },
            { id: 'draft', label: 'Draft' },
            { id: 'empty', label: `Empty (${tests.filter((t) => (questionCountByTest.get(t.id) || 0) === 0).length})` },
            { id: 'has_questions', label: 'With Qs' }
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                statusFilter === f.id
                  ? 'bg-indigo-600 text-white border-indigo-500'
                  : 'dark:bg-slate-900 bg-slate-100 dark:text-slate-300 text-slate-700 dark:border-slate-700 border-slate-300'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        {emptyPublishedTests.length > 0 && (
          <button
            type="button"
            onClick={moveEmptyPublishedToDraft}
            disabled={bulkMovingEmpty}
            className="w-full mb-2 py-1.5 px-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-600 dark:text-amber-300 text-[11px] font-bold transition-colors"
          >
            {bulkMovingEmpty ? 'Moving empty tests…' : `Move ${emptyPublishedTests.length} Empty Published → Draft`}
          </button>
        )}
        <label className="content-search min-h-[42px] py-2"><Search size={14} /><input aria-label="Find a test" className="py-1" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a test…" /></label>
        <div className="test-list-items">
          {loading ? <LoadingSkeleton rows={3} /> : filteredTests.map((test) => {
            const qCount = questionCountByTest.get(test.id) || 0;
            return (
              <div key={test.id} className={`test-list-item-row ${selectedTestId === test.id ? 'selected' : ''}`}>
                <button
                  type="button"
                  className={`test-list-item ${selectedTestId === test.id ? 'selected' : ''}`}
                  onClick={() => selectTest(test.id)}
                >
                  <span className="test-list-icon"><ClipboardList size={17} /></span>
                  <span className="min-w-0 flex-1">
                    <strong>{test.title}</strong>
                    <small className="truncate block">{testLocationLabel(test)} · {test.duration_minutes} min</small>
                    <span className="flex items-center gap-1.5 pt-1">
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${qCount > 0 ? 'bg-indigo-500/20 text-indigo-300' : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'}`}>
                        {qCount > 0 ? `${qCount} Qs` : '⚠️ 0 Qs (Empty)'}
                      </span>
                      <span className="text-[10px] font-mono uppercase text-slate-400">
                        {test.pattern === 'bpsc-mandatory-e' ? 'BPSC 5-Opt' : test.pattern === 'bpsc-classic-5' ? 'Classic 5-Opt' : '4-Opt'}
                      </span>
                    </span>
                  </span>
                  <span className={`content-status status-${test.status || 'draft'}`}>{test.status || 'draft'}</span>
                </button>
                <button
                  type="button"
                  className="icon-button test-delete-btn"
                  title={`Delete ${test.title}`}
                  aria-label={`Delete ${test.title}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    setTestToDelete(test);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })}
        </div>
      </aside>
      <section className="test-builder-panel panel-card">{!selectedTest ? <div className="content-empty-state"><div className="placeholder-icon"><ClipboardList size={23} /></div><h2>Create a test or select one.</h2><p>Then add eligible published questions and arrange them in the order students will see.</p></div> : <>
        <div className="workspace-title-row">
          <div><div className="eyebrow">TEST BUILDER</div><h2>{selectedTest.title}</h2><p>{testLocationLabel(selectedTest)} · {testPattern.label}</p></div>
          <div className="test-builder-actions">
            {selectedTest.status === 'published' && (
              <a
                href={`/quiz/${selectedTest.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="button button-outline"
                title="Open this test in student view"
              >
                Preview as Student
              </a>
            )}
            <button type="button" className="button button-outline" onClick={() => setEditor({ test: selectedTest })}>Edit settings</button>
            <button
              type="button"
              className="button button-danger-outline"
              onClick={() => setTestToDelete(selectedTest)}
              title="Delete this test permanently"
            >
              <Trash2 size={14} /> Delete test
            </button>
          </div>
        </div>
        <div className="test-config-chips"><span><Clock3 size={14} /> {selectedTest.duration_minutes} min</span><span><FileQuestion size={14} /> {orderedQuestions.length} questions</span><span>+{selectedTest.positive_marks} / −{selectedTest.negative_marks}</span><span><Coins size={14} /> {selectedTest.coin_reward_enabled ? 'Rewards enabled' : 'No rewards'}</span></div>
        <section className="test-order-section"><div className="section-heading"><div><div className="eyebrow">QUESTION SEQUENCE</div><h2>Test questions</h2></div><span className="chapter-item-count">Drag-free ordering controls</span></div>{!orderedQuestions.length && <div className="empty-content test-empty"><FileQuestion size={22} /><strong>No questions added yet.</strong><span>Use the question bank below to build this test.</span></div>}{orderedQuestions.map(({ id, question }, index) => <div className="test-order-row" key={id}><span className="order-number">{String(index + 1).padStart(2, '0')}</span><div><strong>{question.question_text?.en || question.question_text}</strong><span>{question.subject} · {getOptionEntries(question.options).length} options</span></div><div className="order-controls"><button title="Move up" aria-label="Move question up" disabled={!index || savingOrder} onClick={() => moveQuestion(index, -1)}><ArrowUp size={15} /></button><button title="Move down" aria-label="Move question down" disabled={index === orderedQuestions.length - 1 || savingOrder} onClick={() => moveQuestion(index, 1)}><ArrowDown size={15} /></button><button title="Remove question" aria-label="Remove question" onClick={() => removeQuestion(testQuestions[index])}><Trash2 size={15} /></button></div></div>)}</section>
        <section className="test-question-picker">
          <div className="section-heading">
            <div>
              <div className="eyebrow">COMPATIBLE QUESTIONS</div>
              <h2>Question bank</h2>
            </div>
            <span className="chapter-item-count">{testPattern.optionCount}-option · Published</span>
          </div>

          <div className="test-question-picker-toolbar">
            <label className="content-search">
              <Search size={14} />
              <input
                value={questionSearch}
                onChange={(event) => setQuestionSearch(event.target.value)}
                placeholder="Search text, tags (e.g. Part 1, Set 2), type…"
              />
            </label>

            {availableTags.length > 0 && (
              <label className="filter-select">
                <span>Tag</span>
                <select className="text-input" value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
                  <option value="all">All tags ({availableTags.length})</option>
                  {availableTags.map((tag) => (
                    <option key={tag} value={tag}>#{tag}</option>
                  ))}
                </select>
              </label>
            )}

            <label className="filter-select">
              <span>Usage scope</span>
              <select className="text-input" value={usageScopeFilter} onChange={(event) => setUsageScopeFilter(event.target.value)}>
                <option value="all">All test-eligible</option>
                <option value="test_only">Test Only</option>
                <option value="both">Both</option>
              </select>
            </label>

            <button
              type="button"
              className="button button-outline"
              disabled={!unlinkedQuestions.length}
              onClick={toggleSelectAll}
              title={allSelected ? 'Deselect all filtered questions' : 'Select all filtered questions'}
            >
              {allSelected ? <CheckSquare size={14} /> : <Square size={14} />} {allSelected ? 'Deselect all' : unlinkedQuestions.length ? `Select all (${unlinkedQuestions.length})` : 'Select all'}
            </button>
          </div>

          {/* Smart Multi-Set Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 p-2.5 mb-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700/60 text-xs">
            <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors">
              <input
                type="checkbox"
                className="rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500 bg-white dark:bg-slate-950"
                checked={hideUsedInOtherSets}
                onChange={(e) => setHideUsedInOtherSets(e.target.checked)}
              />
              <span>Hide questions already used in other sets</span>
              {usedInOtherSetsCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                  {usedInOtherSetsCount} in other sets
                </span>
              )}
            </label>

            {tagFilter !== 'all' && (
              <div className="flex items-center gap-1.5 text-slate-400">
                <span>Active Tag:</span>
                <span className="px-2 py-0.5 rounded bg-indigo-600 text-white font-bold text-[11px] flex items-center gap-1">
                  #{tagFilter}
                  <button
                    type="button"
                    onClick={() => setTagFilter('all')}
                    className="hover:text-rose-200 ml-1 font-black"
                    title="Clear tag filter"
                  >
                    ×
                  </button>
                </span>
              </div>
            )}
          </div>

          <div className="compatible-list">
            {unlinkedQuestions.map((question) => {
              const otherTests = (questionUsageMap.get(question.id) || []).filter(
                (t) => t.chapter_id === selectedTest.chapter_id && t.id !== selectedTest.id
              );
              const qTags = getQuestionTags(question);

              const qCheckboxId = `compatible-question-${question.id}`;

              return (
                <div className="compatible-question" key={question.id}>
                  <input
                    id={qCheckboxId}
                    type="checkbox"
                    checked={selectedQuestionIds.includes(question.id)}
                    onChange={(event) =>
                      setSelectedQuestionIds((current) =>
                        event.target.checked
                          ? [...current, question.id]
                          : current.filter((id) => id !== question.id)
                      )
                    }
                  />
                  <span>
                    <label htmlFor={qCheckboxId} className="grid gap-[3px] cursor-pointer">
                      <strong>{question.question_text?.en || question.question_text}</strong>
                      <small>
                        {question.subject} · {question.difficulty} · {question.usage_scope === 'test_only' ? 'Test Only' : 'Both'}
                      </small>
                    </label>
                    <span className="flex items-center gap-1.5 flex-wrap pt-1">
                      <span className="text-[10px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700/60">
                        {question.question_type || 'mcq'}
                      </span>
                      {otherTests.length > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                          Used in: {otherTests.map((t) => t.title).join(', ')}
                        </span>
                      )}
                      {qTags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setTagFilter(tagFilter === tag ? 'all' : tag)}
                          className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                            tagFilter === tag
                              ? 'bg-indigo-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                          title={`Filter by tag "${tag}"`}
                        >
                          #{tag}
                        </button>
                      ))}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>

          {!unlinkedQuestions.length && (
            <p className="field-hint">
              {hideUsedInOtherSets && usedInOtherSetsCount > 0
                ? `All available ${testPattern.optionCount}-option questions in this chapter are already assigned to other sets (or current filters match 0 questions). Uncheck "Hide questions already used in other sets" to view them.`
                : `No additional published ${testPattern.optionCount}-option questions match the current filters.`}
            </p>
          )}

          <button className="button button-primary" disabled={!selectedQuestionIds.length} onClick={addSelected}>
            <Plus size={14} /> Add {selectedQuestionIds.length || ''} selected question{selectedQuestionIds.length === 1 ? '' : 's'}
          </button>
        </section>
      </>}</section>
    </div>
    {editor && createPortal(
      <TestEditor
        test={editor.test}
        chapters={chapters}
        folders={folders}
        exams={exams}
        linkedOptionCounts={editor.test ? testQuestions.map((item) => getOptionEntries(questions.find((question) => question.id === item.question_id)?.options).length) : []}
        onClose={() => setEditor(null)}
        onSaved={saveTest}
      />,
      document.body
    )}
    {testToDelete && createPortal(
      <div className="modal-backdrop" role="presentation">
        <div className="content-dialog confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-delete-test-title">
          <div className="eyebrow text-danger">DANGER ZONE</div>
          <h2 id="confirm-delete-test-title">Permanently delete test?</h2>
          <p className="dialog-intro">
            Are you sure you want to delete <strong>“{testToDelete.title}”</strong>?
            This action cannot be undone. All linked questions, question order, and student attempts associated with this test will be permanently removed.
          </p>
          {error && <div className="feedback error-feedback" role="alert">{error}</div>}
          <div className="modal-actions">
            <button
              type="button"
              className="button button-outline"
              disabled={deletingTest}
              onClick={() => { setTestToDelete(null); setError(''); }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button button-danger"
              disabled={deletingTest}
              onClick={() => executeDeleteTest(testToDelete)}
            >
              {deletingTest ? 'Deleting…' : 'Delete test permanently'}
            </button>
          </div>
        </div>
      </div>,
      document.body
    )}
  </div>;
}
