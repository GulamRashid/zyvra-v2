import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, BarChart3, CalendarDays, CheckCircle2, Clock3, Target, Trophy } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import LoadingSkeleton from '../../components/common/LoadingSkeleton';
import { useAuth } from '../../context/AuthContext';
import { useStudentStats } from '../../context/StudentStatsContext';
import { useThemeLanguage } from '../../context/ThemeLanguageContext';
import { getFriendlyErrorMessage } from '../../lib/errors';
import { formatQuestions, formatTests } from '../../lib/formatters';
import { computeAttemptScorePercentage } from '../../lib/studentStats';

const QUERY_PAGE_SIZE = 1000;
const ID_BATCH_SIZE = 500;

async function fetchAllPages(makeQuery) {
  const rows = [];
  for (let offset = 0; ; offset += QUERY_PAGE_SIZE) {
    const { data, error } = await makeQuery(offset, offset + QUERY_PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < QUERY_PAGE_SIZE) return rows;
  }
}

async function fetchByIds(makeQuery, ids) {
  const rows = [];
  for (let index = 0; index < ids.length; index += ID_BATCH_SIZE) {
    const batch = ids.slice(index, index + ID_BATCH_SIZE);
    rows.push(...await fetchAllPages((start, end) => makeQuery(batch).range(start, end)));
  }
  return rows;
}

function numberFrom(row, keys, fallback = 0) {
  for (const key of keys) {
    if (row?.[key] !== undefined && row[key] !== null && Number.isFinite(Number(row[key]))) return Number(row[key]);
  }
  return fallback;
}

function scorePercentage(attempt) {
  return computeAttemptScorePercentage(attempt);
}

function optionECount(attempt, responses) {
  const explicit = numberFrom(attempt, ['option_e_penalty_count', 'blank_penalty_count', 'option_e_penalties']);
  if (explicit) return explicit;
  return responses.filter((response) =>
    response.blank_penalty === true
    || response.option_e_penalty === true
    || response.blank_penalty_applied === true
    || (Number(response.blank_penalty_amount || response.option_e_penalty_amount) > 0)
  ).length;
}

export default function StudentAnalytics() {
  const navigate = useNavigate();
  const { user, supabase } = useAuth();
  const { language } = useThemeLanguage();
  const {
    completedAttempts: attempts,
    responses,
    testsAttempted,
    accuracy,
    averageScore,
    currentStreak,
    loading: statsLoading,
    error: statsError
  } = useStudentStats();
  const [questions, setQuestions] = useState({});
  const [tests, setTests] = useState({});
  const [metaLoading, setMetaLoading] = useState(false);
  const [metaError, setMetaError] = useState('');

  useEffect(() => {
    let active = true;
    const loadMetadata = async () => {
      if (statsLoading) return;
      if (!supabase || !user) {
        if (active) {
          setMetaError('Sign in to view your learning analytics.');
          setMetaLoading(false);
        }
        return;
      }
      if (!attempts.length) {
        if (active) {
          setQuestions({});
          setTests({});
          setMetaLoading(false);
        }
        return;
      }

      setMetaLoading(true);
      setMetaError('');
      try {
        const questionIds = [...new Set(responses.map((response) => response.question_id).filter(Boolean))];
        const testIds = [...new Set(attempts.map((attempt) => attempt.test_id).filter(Boolean))];
        const [questionRows, testRows] = await Promise.all([
          questionIds.length
            ? fetchByIds((batch) => supabase.rpc('get_published_question_metadata', { p_question_ids: batch }), questionIds)
            : Promise.resolve([]),
          testIds.length
            ? fetchByIds((batch) => supabase.from('tests').select('id,title').in('id', batch), testIds)
            : Promise.resolve([])
        ]);
        if (!active) return;
        setQuestions(Object.fromEntries(questionRows.map((question) => [question.id, question])));
        setTests(Object.fromEntries(testRows.map((test) => [test.id, test])));
      } catch (loadError) {
        if (active) {
          setMetaError(getFriendlyErrorMessage(loadError, 'Unable to load your performance analytics.'));
        }
      } finally {
        if (active) setMetaLoading(false);
      }
    };
    void loadMetadata();
    return () => { active = false; };
  }, [supabase, user, attempts, responses, statsLoading]);

  const loading = statsLoading || metaLoading;
  const error = metaError || statsError;

  const responseByAttempt = useMemo(() => responses.reduce((map, response) => {
    const key = response.attempt_id;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(response);
    return map;
  }, new Map()), [responses]);

  const stats = useMemo(() => ({
    total: testsAttempted,
    accuracy,
    averageScore,
    streak: currentStreak
  }), [testsAttempted, accuracy, averageScore, currentStreak]);

  const subjectStats = useMemo(() => {
    const subjects = new Map();
    responses.forEach((response) => {
      if (response.selected_option === null || response.selected_option === undefined || response.selected_option === '') return;
      const question = questions[response.question_id];
      const subject = response.subject || question?.subject || question?.topic || 'General';
      if (!subjects.has(subject)) subjects.set(subject, { total: 0, correct: 0 });
      const entry = subjects.get(subject);
      entry.total += 1;
      if (response.is_correct === true || response.correct === true || response.was_correct === true) entry.correct += 1;
    });
    return [...subjects.entries()].map(([subject, values]) => ({
      subject,
      count: values.total,
      accuracy: values.total ? values.correct / values.total * 100 : 0
    })).sort((left, right) => right.count - left.count);
  }, [responses, questions]);

  return (
    <div className="w-full max-w-4xl min-w-0 mx-auto space-y-4 sm:space-y-6 pb-6 text-slate-900 dark:text-slate-100">
      {/* Page Heading Banner */}
      <div className="relative overflow-hidden rounded-3xl dark:bg-gradient-to-br dark:from-[#1E293B] dark:to-[#0B1120] bg-gradient-to-br from-indigo-50 via-slate-50 to-white border dark:border-indigo-500/25 border-slate-200 p-4 sm:p-6 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <button
              type="button"
              onClick={() => {
                if (window.history.state && window.history.state.idx > 0) {
                  navigate(-1);
                } else {
                  navigate('/tests', { replace: true });
                }
              }}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl dark:bg-slate-800 bg-white border dark:border-slate-700 border-slate-200 flex items-center justify-center text-slate-700 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-white shrink-0 shadow-xs active:scale-95 transition-colors"
              aria-label="Back"
            >
              <ArrowLeft size={14} />
            </button>
            <span className="text-[11px] uppercase font-bold text-indigo-500 dark:text-indigo-400 tracking-wider">
              {language === 'hi' ? 'आपकी अध्ययन यात्रा' : 'Your Learning Journey'}
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black dark:text-white text-slate-900 tracking-tight">
            {language === 'hi' ? 'प्रदर्शन एवं विश्लेषण' : 'Performance Analytics'}
          </h1>
          <p className="text-xs sm:text-sm dark:text-slate-300 text-slate-600 font-medium mt-0.5">
            {language === 'hi'
              ? 'अपनी प्रगति देखें, मज़बूत विषय पहचानें और पूरे किए गए टेस्ट दोहराएँ।'
              : 'See your progress, identify strong subjects and revisit completed tests.'}
          </p>
        </div>

        <Link
          className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-black inline-flex items-center gap-1.5 shrink-0 min-h-[44px]"
          to="/tests"
        >
          <span>{language === 'hi' ? 'और अभ्यास करें' : 'Practice more'}</span>
          <ArrowRight size={14} />
        </Link>
      </div>

      {error && (
        <div className="p-3 rounded-2xl dark:bg-rose-950/40 bg-rose-50 border dark:border-rose-500/30 border-rose-200 text-rose-600 dark:text-rose-300 text-xs font-bold">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton variant="dashboard" />
      ) : (
        <>
          {/* 4 Analytics Stat Cards (2x2 on mobile 360px, 4 across on desktop) */}
          <section className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
            <article className="p-3 sm:p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 flex flex-col justify-between">
              <div className="w-8 h-8 rounded-xl dark:bg-indigo-500/20 bg-indigo-100 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mb-1">
                <CheckCircle2 size={16} />
              </div>
              <small className="text-[11px] uppercase font-bold dark:text-slate-400 text-slate-500">
                {language === 'hi' ? 'कुल टेस्ट' : 'Tests taken'}
              </small>
              <strong className="text-lg sm:text-2xl font-black dark:text-white text-slate-900 tracking-tight">
                {stats.total}
              </strong>
              <span className="text-sm dark:text-slate-400 text-slate-500">
                {language === 'hi' ? 'पूर्ण किए गए प्रयास' : 'Completed attempts'}
              </span>
            </article>

            <article className="p-3 sm:p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 flex flex-col justify-between">
              <div className="w-8 h-8 rounded-xl dark:bg-emerald-500/20 bg-emerald-100 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-1">
                <Target size={16} />
              </div>
              <small className="text-[11px] uppercase font-bold dark:text-slate-400 text-slate-500">
                {language === 'hi' ? 'कुल सटीकता' : 'Overall accuracy'}
              </small>
              <strong className="text-lg sm:text-2xl font-black dark:text-white text-slate-900 tracking-tight">
                {stats.total > 0 && Number.isFinite(Number(stats.accuracy))
                  ? `${Number(stats.accuracy).toFixed(1)}%`
                  : '—'}
              </strong>
              <span className="text-xs dark:text-slate-400 text-slate-500">
                {language === 'hi' ? 'सही ÷ हल किए गए प्रश्न' : 'Correct ÷ Attempted Qs'}
              </span>
            </article>

            <article className="p-3 sm:p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 flex flex-col justify-between">
              <div className="w-8 h-8 rounded-xl dark:bg-cyan-500/20 bg-cyan-100 text-cyan-600 dark:text-cyan-400 flex items-center justify-center mb-1">
                <BarChart3 size={16} />
              </div>
              <small className="text-[11px] uppercase font-bold dark:text-slate-400 text-slate-500">
                {language === 'hi' ? 'औसत स्कोर' : 'Average score'}
              </small>
              <strong className="text-lg sm:text-2xl font-black dark:text-white text-slate-900 tracking-tight">
                {stats.total > 0 && Number.isFinite(Number(stats.averageScore))
                  ? `${Number(stats.averageScore).toFixed(1)}%`
                  : '—'}
              </strong>
              <span className="text-xs dark:text-slate-400 text-slate-500">
                {language === 'hi' ? 'शुद्ध अंक % (नेगेटिव के बाद)' : 'Net marks % (after negative)'}
              </span>
            </article>

            <article className="p-3 sm:p-4 rounded-2xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-orange-500/30 border-orange-200 flex flex-col justify-between">
              <div className="w-8 h-8 rounded-xl dark:bg-orange-500/20 bg-orange-100 text-orange-500 flex items-center justify-center mb-1 shadow-xs">
                <Trophy size={16} />
              </div>
              <small className="text-[11px] uppercase font-bold text-orange-500 dark:text-orange-400">
                {language === 'hi' ? 'वर्तमान स्ट्रीक' : 'Current streak'}
              </small>
              <strong className="text-lg sm:text-2xl font-black text-orange-500 dark:text-orange-400 tracking-tight">
                {stats.streak}{' '}{language === 'hi' ? 'दिन' : 'd'}
              </strong>
              <span className="text-sm dark:text-slate-400 text-slate-500">
                {language === 'hi' ? 'लगातार अध्ययन दिन' : 'Consecutive days'}
              </span>
            </article>
          </section>

          {/* 7-Day Study Activity Trend (IST) */}
          {(() => {
            const days = [];
            const now = new Date();
            for (let i = 6; i >= 0; i -= 1) {
              const d = new Date(now.getTime() - i * 86400000);
              const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
              const label = new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(d);
              days.push({ key, label, count: 0 });
            }
            const dayMap = Object.fromEntries(days.map((d) => [d.key, d]));
            attempts.forEach((a) => {
              const dt = a.completed_at || a.submitted_at || a.created_at;
              if (!dt) return;
              const k = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(dt));
              if (dayMap[k]) dayMap[k].count += 1;
            });
            const maxC = Math.max(1, ...days.map((d) => d.count));
            const total7Days = days.reduce((s, d) => s + d.count, 0);
            return (
              <section className="p-4 sm:p-5 rounded-3xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] uppercase font-bold text-indigo-400 tracking-wider">
                      {language === 'hi' ? 'साप्ताहिक रुझान' : 'Weekly Trend'}
                    </div>
                    <h2 className="text-sm sm:text-base font-black dark:text-white text-slate-900">
                      {language === 'hi' ? 'पिछले 7 दिनों में पूरे टेस्ट' : 'Tests Completed (Last 7 Days)'}
                    </h2>
                  </div>
                  <div className="text-right">
                    <span className="text-xs font-bold text-indigo-500 block">
                      {formatTests(total7Days, language)}
                    </span>
                    <span className="text-[11px] text-slate-600 dark:text-slate-400 block">
                      {language === 'hi' ? `अधिकतम स्केल: ${maxC}/दिन` : `Scale: 0–${maxC}/day`}
                    </span>
                  </div>
                </div>
                <div className="flex items-end gap-2 h-24 pt-2 border-b dark:border-slate-800 border-slate-200 pb-1">
                  {days.map((d) => (
                    <div key={d.key} className="flex-1 flex flex-col items-center justify-end h-full">
                      <span className={`text-[11px] font-bold mb-1 tabular-nums ${d.count > 0 ? 'text-indigo-500 dark:text-indigo-300' : 'text-slate-400 dark:text-slate-500'}`}>
                        {d.count}
                      </span>
                      <div
                        className={`w-full max-w-[28px] rounded-t-md ${d.count > 0 ? 'bg-indigo-500' : 'bg-slate-200 dark:bg-slate-800'}`}
                        style={{ height: `${Math.max(d.count > 0 ? 18 : 6, Math.round((d.count / maxC) * 72))}%` }}
                        title={`${d.label}: ${formatTests(d.count, language)}`}
                      />
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-medium">{d.label}</span>
                    </div>
                  ))}
                </div>
              </section>
            );
          })()}

          {/* Detailed Grids: Subject Accuracy & Recent Attempts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Subject-wise Accuracy */}
            <section className="p-4 sm:p-5 rounded-3xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[11px] uppercase font-bold text-indigo-400 tracking-wider">
                    {language === 'hi' ? 'अपनी बढ़त पहचानें' : 'Find Your Edge'}
                  </div>
                  <h2 className="text-base font-black dark:text-white text-slate-900">
                    {language === 'hi' ? 'विषय-वार सटीकता' : 'Subject-wise accuracy'}
                  </h2>
                </div>
                <Target size={18} className="text-indigo-400" />
              </div>

              {!subjectStats.length ? (
                <div className="p-6 text-center space-y-2 dark:text-slate-400 text-slate-500 text-xs">
                  <BarChart3 size={24} className="mx-auto text-indigo-400 opacity-60" />
                  <strong className="block text-sm dark:text-white text-slate-900">
                    {language === 'hi' ? 'विषय विश्लेषण यहाँ दिखाई देगा।' : 'Subject insights will appear here.'}
                  </strong>
                  <span>
                    {language === 'hi'
                      ? 'यह विश्लेषण देखने के लिए विषय-टैग किए गए टेस्ट पूरे करें।'
                      : 'Complete tests with tagged questions to build this breakdown.'}
                  </span>
                </div>
              ) : (
                <div className="space-y-3">
                  {subjectStats.map((item) => (
                    <div key={item.subject} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <div>
                          <strong className="dark:text-white text-slate-900 font-bold">{item.subject}</strong>
                          <span className="text-sm text-slate-400 dark:text-slate-400 ml-2">
                            {formatQuestions(item.count, language)}
                          </span>
                        </div>
                        <span className="font-extrabold text-emerald-400">{item.accuracy.toFixed(1)}%</span>
                      </div>
                      <div className="w-full h-2 rounded-full dark:bg-slate-900 bg-slate-200 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-emerald-400"
                          style={{ width: `${Math.min(100, item.accuracy)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Recent Test Attempts */}
            <section className="p-4 sm:p-5 rounded-3xl dark:bg-[#1E293B]/85 bg-white shadow-sm border dark:border-slate-700/60 border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[11px] uppercase font-bold text-indigo-400 tracking-wider">
                    {language === 'hi' ? 'निरंतर सुधार करें' : 'Keep Getting Better'}
                  </div>
                  <h2 className="text-base font-black dark:text-white text-slate-900">
                    {language === 'hi' ? 'हाल के टेस्ट प्रयास' : 'Recent test attempts'}
                  </h2>
                </div>
                <span className="text-xs font-bold dark:text-indigo-300 text-indigo-800">
                  {attempts.length}{' '}{language === 'hi' ? 'पूर्ण' : 'completed'}
                </span>
              </div>

              {!attempts.length ? (
                <div className="p-6 text-center space-y-2 dark:text-slate-400 text-slate-500 text-xs">
                  <CalendarDays size={24} className="mx-auto text-indigo-400 opacity-60" />
                  <strong className="block text-sm dark:text-white text-slate-900">
                    {language === 'hi' ? 'आपका पहला परिणाम केवल एक टेस्ट दूर है।' : 'Your first result is one test away.'}
                  </strong>
                  <span>
                    {language === 'hi'
                      ? 'एक टेस्ट दें और अपने समाधान यहाँ देखें।'
                      : 'Take a mock test and review your solutions here.'}
                  </span>
                  <div className="pt-2">
                    <Link className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-black inline-block" to="/tests">
                      {language === 'hi' ? 'टेस्ट चुनें' : 'Find a test'}
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="divide-y dark:divide-slate-800 divide-slate-100 max-h-[380px] overflow-y-auto pr-1">
                  {attempts.slice(0, 20).map((attempt) => {
                    const attemptResponses = responseByAttempt.get(attempt.id) || [];
                    const percent = scorePercentage(attempt);
                    const score = numberFrom(attempt, ['score', 'total_score', 'final_score']);
                    const blankCount = optionECount(attempt, attemptResponses);
                    const date = attempt.completed_at || attempt.submitted_at || attempt.finished_at || attempt.created_at;

                    return (
                      <article key={attempt.id} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-lg dark:bg-slate-800 bg-indigo-50 border dark:border-slate-700 border-indigo-200 flex items-center justify-center text-indigo-400 shrink-0">
                            <Trophy size={14} />
                          </div>
                          <div className="min-w-0">
                            <strong className="text-xs sm:text-sm font-bold dark:text-white text-slate-900 block truncate">
                              {tests[attempt.test_id]?.title || attempt.test_title || (language === 'hi' ? 'अभ्यास टेस्ट' : 'Practice test')}
                            </strong>
                            <small className="text-[11px] text-slate-400 dark:text-slate-400 block truncate">
                              {date ? new Date(date).toLocaleDateString(language === 'hi' ? 'hi-IN' : undefined, { dateStyle: 'medium' }) : (language === 'hi' ? 'तिथि उपलब्ध नहीं' : 'Date unavailable')} • {formatQuestions(attemptResponses.length, language)}
                            </small>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <strong className="text-sm font-black dark:text-emerald-400 text-emerald-600 block">
                              {percent !== null && percent !== undefined && Number.isFinite(percent)
                                ? `${percent.toFixed(1)}%`
                                : (attempt.score !== null && attempt.score !== undefined ? score.toLocaleString() : '—')}
                            </strong>
                            {blankCount > 0 && (
                              <small className="text-[11px] text-red-500 block">
                                {blankCount} Opt E
                              </small>
                            )}
                          </div>
                          <Link
                            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl dark:bg-slate-800 bg-slate-100 flex items-center justify-center text-slate-400 hover:text-indigo-400 transition-colors"
                            aria-label={language === 'hi' ? 'समाधान देखें' : 'Review test solutions'}
                            to={`/quiz/result/${attempt.id}`}
                          >
                            <ArrowRight size={14} />
                          </Link>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          <p className="text-center text-xs dark:text-slate-400 text-slate-500 font-medium pt-2">
            <Clock3 size={13} className="inline mr-1" />
            {language === 'hi'
              ? 'सटीकता सभी पूर्ण किए गए टेस्ट के सहेजे गए उत्तरों के आधार पर है।'
              : 'Accuracy reflects saved response correctness across completed tests.'}
          </p>
        </>
      )}
    </div>
  );
}
