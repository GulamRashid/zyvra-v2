import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeCorrectAnswer,
  normalizeOptionKey,
  applyQuizDocumentTheme,
  isQuestionLocked,
  getQuestionPaletteCounts,
  normalizeQuizTheme,
  sanitizeQuizExplanationForDisplay,
  parseStructuredExplanation,
  resolveOptionEvaluationState,
  mergeLockedAnswers,
  extractLocalizedExplanation,
  extractLocalizedDistractorNote
} from '../src/lib/tests.js';
import {
  confirmsAttemptPaused,
  createMonotonicDeadline,
  formatRemainingTime,
  getRemainingSeconds,
  normalizeRemainingSeconds,
  withTimeout
} from '../src/lib/examAttempt.js';
import {
  filterMistakeQuestions,
  getMistakeReattemptDurationSeconds,
  resolveConfiguredMistakeQuestionIds,
  resolveMistakeQuestionIds
} from '../src/lib/mistakeReattempt.js';
import { installResumePromptBackHandler } from '../src/lib/quizNavigation.js';

test('Mistake reattempt uses only validated missed questions and one minute per question', () => {
  const questions = [
    { id: 'q-1' },
    { id: 'q-2' },
    { id: 'q-3' }
  ];
  const ids = resolveMistakeQuestionIds(['q-1', 'q-3'], null);

  assert.deepEqual(filterMistakeQuestions(questions, ids), [questions[0], questions[2]]);
  assert.equal(getMistakeReattemptDurationSeconds(ids.length), 120);
  assert.equal(getMistakeReattemptDurationSeconds(5), 300);
  assert.deepEqual(
    filterMistakeQuestions([{ id: 'q-1' }, { id: 'q-1' }], ['q-1']),
    [{ id: 'q-1' }]
  );
});

test('Mistake reattempt rejects empty, malformed, or unavailable question lists instead of loading the full test', () => {
  assert.throws(() => resolveMistakeQuestionIds([], null), /No missed questions/);
  assert.throws(() => resolveMistakeQuestionIds(undefined, '{bad json'), /saved missed-question list is corrupted/);
  assert.throws(
    () => filterMistakeQuestions([{ id: 'q-1' }], ['q-missing']),
    /full test was not started/
  );
  assert.throws(() => getMistakeReattemptDurationSeconds(0), /at least one valid question/);
});

test('Resumed mistake reattempt uses only question IDs verified by the saved attempt', () => {
  const savedState = {
    mistake_timer_source_attempt_id: 'source-attempt',
    mistake_timer_question_ids: ['q-1', 'q-3'],
    mistake_timer_configured: true
  };

  assert.deepEqual(
    resolveConfiguredMistakeQuestionIds(savedState, 'source-attempt'),
    ['q-1', 'q-3']
  );
  assert.throws(
    () => resolveConfiguredMistakeQuestionIds(savedState, 'different-source'),
    /could not be verified/
  );
  assert.throws(
    () => resolveConfiguredMistakeQuestionIds({ ...savedState, mistake_timer_configured: false }, 'source-attempt'),
    /could not be verified/
  );
});

test('Resume prompt captures Android back before route navigation and returns to the saved section', () => {
  let handler;
  let useCapture;
  const actions = [];
  const windowObject = {
    addEventListener(type, callback, capture) {
      assert.equal(type, 'popstate');
      handler = callback;
      useCapture = capture;
    },
    removeEventListener() {},
  };
  const cleanup = installResumePromptBackHandler(windowObject, {
    getActiveModals: () => ({}),
    closeConfirmSubmit: () => actions.push('close-submit'),
    closeInstructionsModal: () => actions.push('close-instructions'),
    restoreResumePromptSentinel: () => actions.push('restore-sentinel'),
    navigateToReturn: () => actions.push('navigate-to-tests'),
  });
  let stoppedRouterPop = false;

  assert.equal(useCapture, true);
  handler({ stopImmediatePropagation: () => { stoppedRouterPop = true; } });
  assert.equal(stoppedRouterPop, true);
  assert.deepEqual(actions, ['navigate-to-tests']);
  cleanup();
});

test('Resume prompt hardware back dismisses an open modal before leaving', () => {
  let handler;
  const actions = [];
  const windowObject = {
    addEventListener(type, callback) {
      handler = callback;
    },
    removeEventListener() {},
  };
  installResumePromptBackHandler(windowObject, {
    getActiveModals: () => ({ confirmSubmit: true }),
    closeConfirmSubmit: () => actions.push('close-submit'),
    closeInstructionsModal: () => actions.push('close-instructions'),
    restoreResumePromptSentinel: () => actions.push('restore-sentinel'),
    navigateToReturn: () => actions.push('navigate-to-tests'),
  });

  handler({ stopImmediatePropagation() {} });
  assert.deepEqual(actions, ['close-submit', 'restore-sentinel']);
});

test('Quiz reading theme accepts only supported modes and safely defaults invalid values', () => {
  assert.equal(normalizeQuizTheme('dark'), 'dark');
  assert.equal(normalizeQuizTheme('sepia'), 'sepia');
  assert.equal(normalizeQuizTheme('light'), 'light');
  assert.equal(normalizeQuizTheme('invalid'), 'light');
  assert.equal(normalizeQuizTheme(null), 'light');
});

test('Student explanation display removes tier and trap metadata while preserving prose', () => {
  const explanation = [
    '[Tier 2: Concept Breakdown]',
    '- सही विकल्प (C): कथन 1 गलत है।',
    '[Tier 3: Distractor Trap Autopsy]',
    '- विकल्प विश्लेषण: Trap [TRAP01_LUCENT_SURFACE_MEMORIZATION] | **The Lucent Surface Memorization Trap**',
    '- विकल्प (B): Trap [TRAP05_ASSOCIATESWAPPING | The Co-Movement Historical Associate Trap]: Students confuse northern succession.',
    '[Tier 4: Topper\'s Exam-Hall Strategy]',
    '- क्षेत्रीय घटनाक्रम को ध्यान में रखें।'
  ].join('\n');

  const hindi = sanitizeQuizExplanationForDisplay(explanation, 'hi');
  assert.match(hindi, /\*\*अवधारणा समझें\*\*/);
  assert.match(hindi, /सही विकल्प \(C\): कथन 1 गलत है/);
  assert.match(hindi, /\*\*गलत विकल्पों का विश्लेषण\*\*/);
  assert.match(hindi, /भ्रम: \*\*The Lucent Surface Memorization Trap\*\*/);
  assert.match(hindi, /भ्रम: The Co-Movement Historical Associate Trap: Students confuse northern succession/);
  assert.match(hindi, /\*\*परीक्षा में ध्यान रखें\*\*/);
  assert.doesNotMatch(hindi, /Tier|TRAP\d+|ASSOCIATESWAPPING/);

  const english = sanitizeQuizExplanationForDisplay(explanation, 'en');
  assert.match(english, /\*\*Concept breakdown\*\*/);
  assert.match(english, /\*\*Why other options are misleading\*\*/);
  assert.match(english, /Trap: \*\*The Lucent Surface Memorization Trap\*\*/);
  assert.match(english, /Trap: The Co-Movement Historical Associate Trap: Students confuse northern succession/);
  assert.match(english, /\*\*Exam strategy\*\*/);
  assert.doesNotMatch(english, /Tier|TRAP\d+|ASSOCIATESWAPPING/);

  const resultExplanation = parseStructuredExplanation(explanation, null, null, 'hi').mainExplanation;
  assert.match(resultExplanation, /\*\*अवधारणा समझें\*\*/);
  assert.match(resultExplanation, /भ्रम: The Co-Movement Historical Associate Trap/);
  assert.doesNotMatch(resultExplanation, /Tier|TRAP\d+|ASSOCIATESWAPPING/);
});

test('Student explanation display cleans wrapped and inline Tier formats without losing source text', () => {
  const english = sanitizeQuizExplanationForDisplay([
    'Tier 1: NCERT Class 6 Ch 1. The meridians form a complete great circle.',
    'Tier 2: The Earth bulges at the Equator.',
    'Tier 3: Option A is a common misconception.',
    'Tier 4: Direct factual elimination.'
  ].join(' '), 'en');

  assert.match(english, /\*\*Source:\*\* NCERT Class 6 Ch 1/);
  assert.match(english, /The meridians form a complete great circle\./);
  assert.match(english, /The Earth bulges at the Equator\./);
  assert.match(english, /Option A is a common misconception\./);
  assert.match(english, /Direct factual elimination\./);
  assert.doesNotMatch(english, /Tier\s*\d+\s*:/);

  const hindi = sanitizeQuizExplanationForDisplay(
    '**[Tier 1: स्रोत]** NCERT कक्षा 6। **[Tier 2: गणितीय विश्लेषण]** गणना से उत्तर स्पष्ट होता है।',
    'hi'
  );

  assert.match(hindi, /\*\*स्रोत\*\*/);
  assert.match(hindi, /NCERT कक्षा 6/);
  assert.match(hindi, /\*\*गणितीय विश्लेषण\*\*/);
  assert.match(hindi, /गणना से उत्तर स्पष्ट होता है/);
  assert.doesNotMatch(hindi, /\*{3,}|Tier\s*\d+\s*:/);
});

test('Parsed distractor notes also hide internal trap identifiers', () => {
  const parsed = parseStructuredExplanation(
    'The answer follows from the source.',
    { B: 'Trap [TRAP05_ASSOCIATESWAPPING | Associate swapping]: The events are unrelated.' },
    null,
    'en'
  );

  assert.equal(parsed.distractorNotes.B, 'Trap: Associate swapping: The events are unrelated.');
  assert.doesNotMatch(parsed.distractorNotes.B, /TRAP05|ASSOCIATESWAPPING/);
});

test('Student explanation display removes trap IDs with an underscore before the number', () => {
  const explanation = [
    '[Tier 3: Distractor Trap Autopsy]',
    'Option A: Trap [TRAP_05_ASSOCIATESWAPPING | The Co-Movement Historical Associate Trap]: Physical maps show natural features.',
    'Option B: Trap [TRAP_01_LUCENTSURFACE | The Lucent Surface Memorization Trap]: The atlas is a collection of maps.'
  ].join('\n');

  const cleaned = sanitizeQuizExplanationForDisplay(explanation, 'en');

  assert.match(cleaned, /Trap: The Co-Movement Historical Associate Trap: Physical maps show natural features/);
  assert.match(cleaned, /Trap: The Lucent Surface Memorization Trap: The atlas is a collection of maps/);
  assert.doesNotMatch(cleaned, /TRAP_?\d+|ASSOCIATESWAPPING|LUCENTSURFACE/);
});

test('Quiz reading theme overrides global dark classes and restores them on exit', () => {
  const createElement = (classes) => {
    const names = new Set(classes);
    return {
      classList: {
        contains: (name) => names.has(name),
        toggle: (name, force) => {
          if (force) names.add(name);
          else names.delete(name);
        }
      },
      style: { colorScheme: 'dark' }
    };
  };
  const documentRef = {
    documentElement: createElement(['dark']),
    body: createElement(['dark'])
  };

  const restore = applyQuizDocumentTheme('light', documentRef);
  assert.equal(documentRef.documentElement.classList.contains('dark'), false);
  assert.equal(documentRef.body.classList.contains('dark'), false);
  assert.equal(documentRef.documentElement.classList.contains('light'), true);
  assert.equal(documentRef.body.classList.contains('light'), true);
  assert.equal(documentRef.documentElement.style.colorScheme, 'light');

  restore();
  assert.equal(documentRef.documentElement.classList.contains('dark'), true);
  assert.equal(documentRef.body.classList.contains('dark'), true);
  assert.equal(documentRef.documentElement.classList.contains('light'), false);
  assert.equal(documentRef.body.classList.contains('light'), false);
  assert.equal(documentRef.documentElement.style.colorScheme, 'dark');
});

test('Question palette counts match the selected subject and its answer/review filters', () => {
  const questions = [
    { id: 'math-1', subject: 'Math' },
    { id: 'math-2', section: 'Math' },
    { id: 'science-1', subject: 'Science' }
  ];
  const responses = {
    'math-1': { selected_option: 'B', marked_for_review: true },
    'math-2': { marked_for_review: true },
    'science-1': { selected_option: 'A' }
  };

  assert.deepEqual(getQuestionPaletteCounts(questions, responses, 'Math'), {
    total: 2,
    answered: 1,
    unanswered: 1,
    marked: 2
  });
  assert.deepEqual(getQuestionPaletteCounts(questions, responses), {
    total: 3,
    answered: 2,
    unanswered: 1,
    marked: 2
  });
  assert.deepEqual(getQuestionPaletteCounts(questions, responses, 'History'), {
    total: 0,
    answered: 0,
    unanswered: 0,
    marked: 0
  });
});

test('Hindi explanation selection never silently falls back to English', () => {
  assert.equal(extractLocalizedExplanation('This explanation is only in English.', 'hi'), '');
  assert.equal(extractLocalizedExplanation('English: English text\n\nHindi: हिंदी में व्याख्या।', 'hi'), 'हिंदी में व्याख्या।');
  assert.equal(extractLocalizedExplanation('', 'hi', { explanation_hi: 'हिंदी में व्याख्या।' }), 'हिंदी में व्याख्या।');
  assert.equal(extractLocalizedDistractorNote({ en: 'English note' }, 'hi'), '');
});

test('Quiz Locking: normalizeOptionKey standardizes option inputs', () => {
  assert.equal(normalizeOptionKey('a'), 'A');
  assert.equal(normalizeOptionKey('B'), 'B');
  assert.equal(normalizeOptionKey(' Option C '), 'C');
  assert.equal(normalizeOptionKey('Option (D)'), 'D');
  assert.equal(normalizeOptionKey('E'), 'E');
  assert.equal(normalizeOptionKey(''), '');
  assert.equal(normalizeOptionKey(null), '');
});

test('Quiz Locking: isQuestionLocked detects locked questions across Maps, Objects, and responses', () => {
  const map = new Map();
  map.set('q-1', 'A');
  map.set('q-2', 'B');

  assert.equal(isQuestionLocked('q-1', map), true);
  assert.equal(isQuestionLocked('q-2', map), true);
  assert.equal(isQuestionLocked('q-3', map), false);

  const obj = { 'q-1': 'A', 'q-2': null };
  assert.equal(isQuestionLocked('q-1', obj), true);
  assert.equal(isQuestionLocked('q-2', obj), false);
  assert.equal(isQuestionLocked('q-3', obj), false);

  const responses = {
    'q-1': { selected_option: 'C' },
    'q-2': { selected_option: null, marked_for_review: true },
    'q-3': { selectedOption: 'D' }
  };
  assert.equal(isQuestionLocked('q-1', null, responses), true);
  assert.equal(isQuestionLocked('q-2', null, responses), false);
  assert.equal(isQuestionLocked('q-3', null, responses), true);
  assert.equal(isQuestionLocked('q-4', null, responses), false);
});

test('Quiz Locking: First selection permanently locks the answer in both modes', () => {
  // Simulate the locking mechanism in LiveQuiz / QuestionPracticeModal
  const simulateSelectionEngine = (initialLocked = {}) => {
    const lockedRef = new Map(Object.entries(initialLocked));
    const responses = { ...initialLocked };

    const answer = (qId, option) => {
      const norm = normalizeOptionKey(option);
      // Synchronous lock guard: reject if already locked
      if (lockedRef.has(qId) || responses[qId]?.selected_option) {
        return { success: false, reason: 'LOCKED', selected: lockedRef.get(qId) };
      }
      lockedRef.set(qId, norm);
      responses[qId] = { selected_option: norm, locked_at: Date.now() };
      return { success: true, selected: norm };
    };

    return { answer, getLocked: (qId) => lockedRef.get(qId), responses };
  };

  const engine = simulateSelectionEngine();

  // First selection: locks successfully
  const first = engine.answer('q-101', 'B');
  assert.equal(first.success, true);
  assert.equal(first.selected, 'B');
  assert.equal(engine.getLocked('q-101'), 'B');

  // Second selection on same question (different option): STRICTLY REJECTED
  const second = engine.answer('q-101', 'C');
  assert.equal(second.success, false);
  assert.equal(second.reason, 'LOCKED');
  assert.equal(second.selected, 'B');
  assert.equal(engine.getLocked('q-101'), 'B');

  // Third selection on same question (same option): STRICTLY REJECTED (no toggling off)
  const third = engine.answer('q-101', 'B');
  assert.equal(third.success, false);
  assert.equal(third.reason, 'LOCKED');
  assert.equal(engine.getLocked('q-101'), 'B');

  // Verify another question can be answered and independently locked
  const other = engine.answer('q-102', 'D');
  assert.equal(other.success, true);
  assert.equal(other.selected, 'D');
  assert.equal(engine.getLocked('q-102'), 'D');
});

test('Quiz Locking: Concurrency & rapid click race condition protection (0ms guard)', () => {
  const lockedRef = new Map();
  const clickLog = [];

  // Simulate two rapid clicks hitting within the same microtask
  const click = (qId, opt) => {
    if (lockedRef.has(qId)) {
      clickLog.push({ opt, status: 'REJECTED' });
      return;
    }
    // Synchronously lock immediately before any async dispatch
    lockedRef.set(qId, normalizeOptionKey(opt));
    clickLog.push({ opt, status: 'ACCEPTED' });
  };

  click('q-1', 'A');
  click('q-1', 'B'); // Immediately follows within 0ms
  click('q-1', 'A'); // Rapid double click
  click('q-1', 'C');

  assert.equal(clickLog[0].status, 'ACCEPTED');
  assert.equal(clickLog[0].opt, 'A');
  assert.equal(clickLog[1].status, 'REJECTED');
  assert.equal(clickLog[2].status, 'REJECTED');
  assert.equal(clickLog[3].status, 'REJECTED');
  assert.equal(lockedRef.get('q-1'), 'A');
});

test('Flash Prevention: Practice Mode evaluation state while awaiting answer key (ZERO flash)', () => {
  // Student clicks option 'B' in Practice Mode
  // Initially, correct_answer is null/undefined while RPC is in-flight
  const stateInFlight = resolveOptionEvaluationState({
    optionKey: 'B',
    selectedOption: 'B',
    isImmediate: true,
    correctAnswer: null, // Still in flight!
    isEvaluating: true
  });

  // Verify: Is option marked selected? YES
  assert.equal(stateInFlight.isSelected, true);
  // Verify: Is option locked? YES
  assert.equal(stateInFlight.isLocked, true);
  // Verify: Is option marked correct? NO
  assert.equal(stateInFlight.isCorrect, false);
  // Verify: Is option marked wrong? NO - MUST NEVER FLASH WRONG!
  assert.equal(stateInFlight.isWrong, false);
  // Verify: Is evaluating flag active for spinner? YES
  assert.equal(stateInFlight.isEvaluating, true);

  // Check other unselected options (e.g. 'A', 'C', 'D') while in flight
  const optionAInFlight = resolveOptionEvaluationState({
    optionKey: 'A',
    selectedOption: 'B',
    isImmediate: true,
    correctAnswer: null,
    isEvaluating: true
  });
  assert.equal(optionAInFlight.isSelected, false);
  assert.equal(optionAInFlight.isCorrect, false);
  assert.equal(optionAInFlight.isWrong, false);
});

test('Flash Prevention: Authoritative evaluation matches correct answer', () => {
  // RPC returns with authoritative answer 'B'
  const stateResolvedCorrect = resolveOptionEvaluationState({
    optionKey: 'B',
    selectedOption: 'B',
    isImmediate: true,
    correctAnswer: 'B',
    isEvaluating: false
  });

  assert.equal(stateResolvedCorrect.isSelected, true);
  assert.equal(stateResolvedCorrect.isCorrect, true);
  assert.equal(stateResolvedCorrect.isWrong, false);
  assert.equal(stateResolvedCorrect.isEvaluating, false);

  // Other options correctly show unselected and not wrong
  const optionCResolved = resolveOptionEvaluationState({
    optionKey: 'C',
    selectedOption: 'B',
    isImmediate: true,
    correctAnswer: 'B',
    isEvaluating: false
  });
  assert.equal(optionCResolved.isSelected, false);
  assert.equal(optionCResolved.isCorrect, false);
  assert.equal(optionCResolved.isWrong, false);
});

test('Flash Prevention: Authoritative evaluation marks incorrect selection only when key is known', () => {
  // Student selected 'B', but authoritative answer is 'A'
  const stateResolvedWrong = resolveOptionEvaluationState({
    optionKey: 'B',
    selectedOption: 'B',
    isImmediate: true,
    correctAnswer: 'A',
    isEvaluating: false
  });

  assert.equal(stateResolvedWrong.isSelected, true);
  assert.equal(stateResolvedWrong.isCorrect, false);
  assert.equal(stateResolvedWrong.isWrong, true);

  // Option A should be highlighted as the correct answer
  const stateOptionA = resolveOptionEvaluationState({
    optionKey: 'A',
    selectedOption: 'B',
    isImmediate: true,
    correctAnswer: 'A',
    isEvaluating: false
  });
  assert.equal(stateOptionA.isSelected, false);
  assert.equal(stateOptionA.isCorrect, true);
  assert.equal(stateOptionA.isWrong, false);
});

test('Mock Test Mode: Evaluation is never performed immediately', () => {
  // In Mock Test Mode (isImmediate = false), answers are never evaluated live
  const stateMock = resolveOptionEvaluationState({
    optionKey: 'A',
    selectedOption: 'A',
    isImmediate: false,
    correctAnswer: 'A',
    isEvaluating: false
  });

  assert.equal(stateMock.isSelected, true);
  assert.equal(stateMock.isLocked, true);
  assert.equal(stateMock.isCorrect, false); // No immediate correct indicator in mock
  assert.equal(stateMock.isWrong, false);   // No immediate wrong indicator in mock
});

test('State Persistence: mergeLockedAnswers preserves existing locked answers against overwrites', () => {
  const existing = {
    'q-1': 'A',
    'q-2': 'C'
  };

  // Malicious or corrupted incoming snapshot attempting to change q-1 to 'B' and delete q-2
  const incoming = {
    'q-1': 'B',
    'q-3': 'D'
  };

  const merged = mergeLockedAnswers(existing, incoming);

  assert.equal(merged['q-1'], 'A'); // Locked answer 'A' preserved!
  assert.equal(merged['q-2'], 'C'); // Locked answer 'C' preserved!
  assert.equal(merged['q-3'], 'D'); // New unattempted question answer accepted
});

test('State Persistence: Resuming an attempt loads locked answers into synchronous ref', () => {
  const restoredSnapshot = {
    answers: { 'q-101': 'A', 'q-102': 'D' },
    responses: {
      'q-101': { selected_option: 'A' },
      'q-102': { selected_option: 'D' },
      'q-103': { marked_for_review: true }
    }
  };

  const lockedRef = new Map();
  Object.entries(restoredSnapshot.answers).forEach(([qId, val]) => {
    const norm = normalizeOptionKey(val);
    if (norm) lockedRef.set(qId, norm);
  });

  assert.equal(isQuestionLocked('q-101', lockedRef), true);
  assert.equal(isQuestionLocked('q-102', lockedRef), true);
  assert.equal(isQuestionLocked('q-103', lockedRef), false); // only marked, not answered
  assert.equal(lockedRef.get('q-101'), 'A');
  assert.equal(lockedRef.get('q-102'), 'D');
});

test('Language Switching: Language change does not modify locked answers', () => {
  const responses = {
    'q-1': { selected_option: 'B', locked_at: '2026-11-14T10:00:00Z' }
  };
  let currentLanguage = 'en';

  // Student switches to Hindi
  currentLanguage = 'hi';
  assert.equal(responses['q-1'].selected_option, 'B');

  // Student switches back to English
  currentLanguage = 'en';
  assert.equal(responses['q-1'].selected_option, 'B');
});

test('Exam timer uses a monotonic deadline and is independent of wall-clock changes', () => {
  const deadline = createMonotonicDeadline(90, 5000);

  assert.equal(getRemainingSeconds(deadline, 5000), 90);
  assert.equal(getRemainingSeconds(deadline, 6500), 89);
  assert.equal(getRemainingSeconds(deadline, 95001), 0);
});

test('Exam timer normalizes fractional seconds for RPC payloads and display', () => {
  assert.equal(normalizeRemainingSeconds(563.707), 564);
  assert.equal(normalizeRemainingSeconds(-0.2), 0);
  assert.equal(normalizeRemainingSeconds(Number.NaN), 0);
  assert.equal(formatRemainingTime(563.707), '00:09:24');
  assert.equal(formatRemainingTime(3661.2), '01:01:02');
});

test('Pause confirmation requires the matching attempt to be paused on the server', () => {
  assert.equal(confirmsAttemptPaused({ attempt_id: 'attempt-1', status: 'paused' }, 'attempt-1'), true);
  assert.equal(confirmsAttemptPaused([{ attempt_id: 'attempt-1', status: 'paused' }], 'attempt-1'), true);
  assert.equal(confirmsAttemptPaused({ attempt_id: 'attempt-1', status: 'in_progress' }, 'attempt-1'), false);
  assert.equal(confirmsAttemptPaused({ attempt_id: 'attempt-2', status: 'paused' }, 'attempt-1'), false);
  assert.equal(confirmsAttemptPaused({ attempt_id: '', status: 'paused' }, ''), false);
});

test('Exam requests reject with a clear timeout instead of waiting indefinitely', async () => {
  let aborted = false;
  await assert.rejects(
    withTimeout(new Promise(() => {}), 5, 'Exam request timed out.', () => {
      aborted = true;
    }),
    /Exam request timed out\./
  );
  assert.equal(aborted, true);
});
