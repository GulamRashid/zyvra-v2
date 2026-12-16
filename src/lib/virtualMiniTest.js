import { gradeShuffledResponses, sanitizeLiveQuestion } from './tests.js';

const STORAGE_PREFIX = 'zyvra_virtual_attempts_v1_';

export function parseVirtualChapterTestId(testId) {
  const match = String(testId || '').match(
    /^chapter-set-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-(\d+)$/i
  );
  if (!match) return null;
  return {
    chapterId: match[1],
    setIdx: Number(match[2])
  };
}

export function buildVirtualChapterTest({ chapter, setIdx = 0, questions = [], title = '' }) {
  const safeCount = Array.isArray(questions) ? questions.length : 10;
  const chapterId = chapter?.id || 'chapter';
  const virtualId = `chapter-set-${chapterId}-${setIdx}`;

  return {
    id: virtualId,
    is_virtual: true,
    chapter_id: chapterId,
    test_type: 'chapter_test',
    title: title || `${chapter?.title || 'Chapter'} · Mini-Test ${setIdx + 1}`,
    pattern: 'standard-4',
    duration_minutes: Math.max(6, Math.ceil(safeCount * 0.8)),
    positive_marks: 1,
    negative_marks: 0.25,
    mandatory_option_e_penalty: 0,
    attempt_limit: 99,
    shuffle_options: false,
    solution_mode: 'after_submit',
    cutoff_marks: Math.round(safeCount * 0.6 * 100) / 100
  };
}

export function normalizeVirtualQuestions(rawQuestions = [], subject = '') {
  return (Array.isArray(rawQuestions) ? rawQuestions : []).map((q, idx) => {
    const sanitized = sanitizeLiveQuestion(q);
    return {
      ...q,
      ...sanitized,
      id: sanitized.id || q.id || `vq-${idx}`,
      subject: sanitized.subject || q.subject || subject || 'General',
      marks: Number(q.marks || 1)
    };
  });
}

function readUserVirtualAttempts(userId) {
  if (!userId || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeUserVirtualAttempts(userId, attempts) {
  if (!userId || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(attempts.slice(0, 100)));
  } catch {
    // ignore storage quota errors
  }
}

export function saveVirtualAttempt({
  userId,
  test,
  questions,
  responses,
  timeSpentMap = {},
  startedAt,
  serverGrade = null
}) {
  const responseList = Object.entries(responses || {}).map(([qId, resp]) => ({
    question_id: qId,
    selected_option: resp?.selected_option || null,
    selected_option_id: resp?.selected_option_id || null,
    marked_for_review: Boolean(resp?.marked_for_review),
    time_spent_seconds: Number(timeSpentMap?.[qId] ?? resp?.time_spent_seconds ?? 0)
  }));

  const hasServerGrade = Boolean(serverGrade && Array.isArray(serverGrade.solutions));
  const graded = hasServerGrade
    ? {
        score: Number(serverGrade.score ?? 0),
        maxScore: Number(serverGrade.max_score ?? serverGrade.total_marks ?? (questions.length * Number(test?.positive_marks || 1))),
        correctCount: Number(serverGrade.correct_count ?? 0),
        incorrectCount: Number(serverGrade.incorrect_count ?? 0),
        blankCount: Number(serverGrade.unattempted_count ?? 0)
      }
    : gradeShuffledResponses({
        questions,
        responses: responseList,
        positiveMarks: Number(test?.positive_marks || 1),
        negativeMarks: Number(test?.negative_marks || 0),
        mandatoryOptionE: false,
        blankPenalty: 0
      });

  const serverSolutionMap = new Map(
    (hasServerGrade ? serverGrade.solutions : []).map((sol) => [String(sol.question_id), sol])
  );
  const enrichedQuestions = (Array.isArray(questions) ? questions : []).map((q) => {
    const sol = serverSolutionMap.get(String(q.id));
    if (!sol) return q;
    const solQ = sol.question || {};
    return {
      ...q,
      ...solQ,
      id: q.id,
      correct_answer: sol.correct_answer ?? solQ.correct_answer ?? q.correct_answer,
      correct_option_ids: sol.correct_option_ids ?? q.correct_option_ids
    };
  });

  const existing = readUserVirtualAttempts(userId);
  const priorForTest = existing.filter((a) => a.test_id === test.id);
  const attemptNumber = priorForTest.length + 1;
  const nowIso = new Date().toISOString();
  const attemptId = `virtual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const totalTimeSeconds = Object.values(timeSpentMap || {}).reduce((acc, s) => acc + (Number(s) || 0), 0);

  const record = {
    id: attemptId,
    is_virtual: true,
    user_id: userId,
    test_id: test.id,
    attempt_number: attemptNumber,
    status: 'completed',
    score: graded.score,
    max_score: graded.maxScore,
    correct_count: graded.correctCount,
    incorrect_count: graded.incorrectCount,
    unanswered_count: graded.blankCount,
    time_taken_seconds: totalTimeSeconds,
    started_at: startedAt || nowIso,
    completed_at: nowIso,
    submitted_at: nowIso,
    test,
    questions: enrichedQuestions,
    solutions: hasServerGrade ? serverGrade.solutions : [],
    responses: responseList
  };

  writeUserVirtualAttempts(userId, [record, ...existing]);
  return record;
}

export function updateVirtualAttempt(userId, attemptId, patch = {}) {
  if (!attemptId) return null;
  const existing = readUserVirtualAttempts(userId);
  let updatedRecord = null;
  const nextList = existing.map((item) => {
    if (item.id !== attemptId) return item;
    updatedRecord = { ...item, ...patch };
    return updatedRecord;
  });
  if (updatedRecord) {
    writeUserVirtualAttempts(userId, nextList);
  }
  return updatedRecord;
}

export function getVirtualAttemptById(userId, attemptId) {
  if (!attemptId) return null;
  const list = readUserVirtualAttempts(userId);
  return list.find((a) => a.id === attemptId) || null;
}

export function listVirtualAttemptsForTest(userId, testId) {
  if (!testId) return [];
  const list = readUserVirtualAttempts(userId);
  return list
    .filter((a) => a.test_id === testId)
    .sort((a, b) => new Date(a.submitted_at || a.completed_at) - new Date(b.submitted_at || b.completed_at));
}
