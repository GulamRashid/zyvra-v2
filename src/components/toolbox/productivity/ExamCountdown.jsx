import { useMemo, useState } from 'react';
import { CalendarDays, Edit3, Flag, Pin, Plus, Trash2 } from 'lucide-react';
import { useThemeLanguage } from '../../../context/ThemeLanguageContext';
import useStudentToolboxData from '../../../hooks/useStudentToolboxData';

function computeDaysLeft(dateStr) {
  if (!dateStr) return null;
  const target = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  target.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - now.getTime()) / 86400000);
}

function normalizeExamsPayload(raw) {
  if (!raw) return [];
  if (Array.isArray(raw.exams)) return raw.exams;
  if (Array.isArray(raw)) return raw;
  // Seamless migration for legacy single { title, date } payload
  if (typeof raw === 'object' && (raw.title || raw.date)) {
    return [{
      id: 'legacy-exam-1',
      title: String(raw.title || '').trim() || 'Target Exam',
      date: String(raw.date || ''),
      pinned: true,
    }];
  }
  return [];
}

export default function ExamCountdown() {
  const { t, language } = useThemeLanguage();
  const isHindi = language === 'hi';
  const [rawPlan, setRawPlan, syncState] = useStudentToolboxData('exam-countdown', { exams: [] });

  const [editingId, setEditingId] = useState(null);
  const [titleInput, setTitleInput] = useState('');
  const [dateInput, setDateInput] = useState('');
  const [formOpen, setFormOpen] = useState(false);

  const exams = useMemo(() => {
    const list = normalizeExamsPayload(rawPlan);
    return [...list].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      const da = computeDaysLeft(a.date);
      const db = computeDaysLeft(b.date);
      if (da === null && db === null) return 0;
      if (da === null) return 1;
      if (db === null) return -1;
      // Upcoming exams first (smallest non-negative daysLeft), then passed
      if (da >= 0 && db < 0) return -1;
      if (da < 0 && db >= 0) return 1;
      return da - db;
    });
  }, [rawPlan]);

  const saveExams = (nextList) => {
    setRawPlan({ exams: nextList });
  };

  const handleOpenAdd = () => {
    setEditingId(null);
    setTitleInput('');
    setDateInput('');
    setFormOpen(true);
  };

  const handleOpenEdit = (exam) => {
    setEditingId(exam.id);
    setTitleInput(exam.title || '');
    setDateInput(exam.date || '');
    setFormOpen(true);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const cleanTitle = titleInput.trim();
    if (!cleanTitle || !dateInput) return;

    const current = normalizeExamsPayload(rawPlan);
    if (editingId) {
      saveExams(
        current.map((item) =>
          item.id === editingId ? { ...item, title: cleanTitle, date: dateInput } : item
        )
      );
    } else {
      saveExams([
        ...current,
        {
          id: `exam-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: cleanTitle,
          date: dateInput,
          pinned: current.length === 0,
        },
      ]);
    }
    setFormOpen(false);
    setEditingId(null);
    setTitleInput('');
    setDateInput('');
  };

  const handleDelete = (id) => {
    const current = normalizeExamsPayload(rawPlan);
    saveExams(current.filter((item) => item.id !== id));
  };

  const handleTogglePin = (id) => {
    const current = normalizeExamsPayload(rawPlan);
    saveExams(
      current.map((item) => ({
        ...item,
        pinned: item.id === id ? !item.pinned : false,
      }))
    );
  };

  const locale = isHindi ? 'hi-IN' : 'en-IN';

  return (
    <section className="toolbox-section mini-tool exam-countdown-tool space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="toolbox-icon shrink-0"><CalendarDays size={20} /></span>
          <div className="min-w-0">
            <h2 className="text-base font-extrabold dark:text-white text-slate-900 truncate">
              {t('tbCountdownTitle')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isHindi
                ? 'अपने सभी आगामी परीक्षा लक्ष्यों की उल्टी गिनती ट्रैक करें'
                : 'Track countdowns for multiple upcoming target exams'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleOpenAdd}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shrink-0 active:scale-[0.98] transition-all"
        >
          <Plus size={15} />
          <span>{isHindi ? 'परीक्षा जोड़ें' : 'Add Exam'}</span>
        </button>
      </div>

      {formOpen && (
        <form
          onSubmit={handleSubmit}
          className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="grid gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t('tbExamName')}
              <input
                required
                value={titleInput}
                maxLength={60}
                placeholder={t('tbExamNameExample')}
                onChange={(e) => setTitleInput(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </label>
            <label className="grid gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t('tbExamDate')}
              <input
                required
                type="date"
                value={dateInput}
                onChange={(e) => setDateInput(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </label>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-3.5 py-2 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 active:scale-[0.98] transition-all"
            >
              {isHindi ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              className="px-4 py-2 min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold active:scale-[0.98] transition-all"
            >
              {editingId ? (isHindi ? 'अपडेट करें' : 'Update Exam') : (isHindi ? 'सहेजें' : 'Save Exam')}
            </button>
          </div>
        </form>
      )}

      {exams.length === 0 ? (
        <div className="p-6 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
          <Flag size={22} className="mx-auto text-indigo-500 opacity-70" />
          <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
            {isHindi ? 'अभी कोई परीक्षा लक्ष्य जोड़ा नहीं गया है।' : 'No target exams added yet.'}
          </p>
          <button
            type="button"
            onClick={handleOpenAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold active:scale-[0.98] transition-all"
          >
            <Plus size={14} />
            <span>{isHindi ? 'पहली परीक्षा जोड़ें' : 'Add Your First Exam'}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {exams.map((exam) => {
            const daysLeft = computeDaysLeft(exam.date);
            const countdownLabel =
              daysLeft === null
                ? '—'
                : daysLeft < 0
                ? t('tbExamPassed')
                : daysLeft === 0
                ? t('tbExamToday')
                : `${new Intl.NumberFormat(locale).format(daysLeft)} ${t('tbDaysRemaining')}`;

            return (
              <div
                key={exam.id}
                className={`p-3.5 rounded-2xl border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  exam.pinned
                    ? 'bg-indigo-50/90 dark:bg-indigo-950/30 border-indigo-300 dark:border-indigo-500/40'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Flag size={17} className={`shrink-0 ${exam.pinned ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <strong className="text-sm font-black dark:text-white text-slate-900 truncate">
                        {exam.title}
                      </strong>
                      {exam.pinned && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-600 text-white uppercase tracking-wider">
                          {isHindi ? 'मुख्य' : 'Primary'}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                      {exam.date ? new Date(`${exam.date}T00:00:00`).toLocaleDateString(locale, { dateStyle: 'medium' }) : '—'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                  <strong className="text-base sm:text-lg font-black text-indigo-600 dark:text-indigo-300 tabular-nums mr-1">
                    {countdownLabel}
                  </strong>
                  <button
                    type="button"
                    onClick={() => handleTogglePin(exam.id)}
                    aria-label={exam.pinned ? 'Unpin primary exam' : 'Pin as primary exam'}
                    title={exam.pinned ? (isHindi ? 'मुख्य से हटाएं' : 'Unpin') : (isHindi ? 'मुख्य परीक्षा बनाएं' : 'Pin as Primary')}
                    className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center border transition-all active:scale-[0.98] ${
                      exam.pinned
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400'
                    }`}
                  >
                    <Pin size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenEdit(exam)}
                    aria-label={`Edit ${exam.title}`}
                    className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-500/40 transition-all active:scale-[0.98]"
                  >
                    <Edit3 size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(exam.id)}
                    aria-label={`Delete ${exam.title}`}
                    className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-all active:scale-[0.98]"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-1">
        <span role="status">
          {t(syncState === 'syncing' ? 'tbSyncing' : syncState === 'synced' ? 'tbSynced' : syncState === 'offline' ? 'tbOfflineLocalSave' : 'tbNotesLocalOnly')}
        </span>
        <span className="tabular-nums font-semibold">
          {exams.length} {isHindi ? 'परीक्षाएं' : exams.length === 1 ? 'exam' : 'exams'}
        </span>
      </div>
    </section>
  );
}
