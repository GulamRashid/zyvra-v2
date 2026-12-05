import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeCorrectAnswer,
  sanitizeLiveQuestion,
  getOptionEntries,
  getQuestionText,
  extractLocalizedExplanation,
  extractLocalizedDistractorNote,
  getAnsweredQuestionCount,
  hasDevanagari,
  hasLatin,
  formatScore,
  calculateTestScore,
  gradeShuffledResponses,
  isOptionUuid,
  normalizeOptionKey,
  resolveSolutionStatus,
  formatTime,
  calculateSubjectWiseScores
} from '../src/lib/tests.js';

test('getAnsweredQuestionCount uses response data and never treats score/total as answered questions', () => {
  assert.equal(getAnsweredQuestionCount({ score: 18, total_questions: 20 }), 0);
  assert.equal(getAnsweredQuestionCount({ state_json: { answers: { q1: 'A', q2: '' }, responses: { q3: { selected_option: 'C' } } } }), 2);
  assert.equal(getAnsweredQuestionCount({ answered_count: 4, total_questions: 20 }), 4);
});

test('normalizeCorrectAnswer: correctly resolves various answer formats', () => {
  // Direct letter
  assert.equal(normalizeCorrectAnswer('A'), 'A');
  assert.equal(normalizeCorrectAnswer('b'), 'B');
  assert.equal(normalizeCorrectAnswer(' E '), 'E');

  // JSON formatted or brackets
  assert.equal(normalizeCorrectAnswer('["A"]'), 'A');
  assert.equal(normalizeCorrectAnswer('["C"]'), 'C');
  assert.equal(normalizeCorrectAnswer('"B"'), 'B');

  // Numeric index (1-based)
  assert.equal(normalizeCorrectAnswer('1'), 'A');
  assert.equal(normalizeCorrectAnswer('2'), 'B');
  assert.equal(normalizeCorrectAnswer('5'), 'E');

  // 0-based index
  assert.equal(normalizeCorrectAnswer('0'), 'A');

  // Prefix formats
  assert.equal(normalizeCorrectAnswer('Option A'), 'A');
  assert.equal(normalizeCorrectAnswer('Option (B)'), 'B');
  assert.equal(normalizeCorrectAnswer('(C)'), 'C');
  assert.equal(normalizeCorrectAnswer('Option D - Some Text'), 'D');

  // Object shape
  assert.equal(normalizeCorrectAnswer({ answer: 'B' }), 'B');
  assert.equal(normalizeCorrectAnswer({ option: 'C' }), 'C');

  // Null / undefined handling
  assert.equal(normalizeCorrectAnswer(null), '');
  assert.equal(normalizeCorrectAnswer(undefined), '');
});

test('normalizeCorrectAnswer: text matching against options list', () => {
  const options = ['New Delhi', 'Mumbai', 'Kolkata', 'Chennai'];
  assert.equal(normalizeCorrectAnswer('New Delhi', options), 'A');
  assert.equal(normalizeCorrectAnswer('Mumbai', options), 'B');
  assert.equal(normalizeCorrectAnswer('kolkata', options), 'C');
  assert.equal(normalizeCorrectAnswer('Chennai', options), 'D');
});

test('sanitizeLiveQuestion: properly normalizes options and correct answers', () => {
  const rawQuestion = {
    id: 'q-101',
    question_en: 'What is the capital of India?',
    options: ['New Delhi', 'Mumbai', 'Chennai', 'Kolkata'],
    correct_answer: 'New Delhi',
    explanation: 'New Delhi is the official capital.'
  };

  const sanitized = sanitizeLiveQuestion(rawQuestion);
  assert.equal(sanitized.id, 'q-101');
  assert.equal(sanitized.correct_answer, 'A', 'Should normalize text answer to option key A');
  assert.equal(sanitized.options.length, 4);
  assert.equal(sanitized.options[0].en, 'New Delhi');
});

test('sanitizeLiveQuestion: bilingual question text routing (Hindi in English slot)', () => {
  const misplacedQuestion = {
    id: 'q-102',
    question_text: 'भारत की राजधानी क्या है?', // Hindi in default slot
    question_hi: '',
    options: ['नई दिल्ली', 'मुंबई', 'कोलकाता', 'चेन्नई'],
    correct_answer: 'A'
  };

  const sanitized = sanitizeLiveQuestion(misplacedQuestion);
  assert.equal(sanitized.question_text.hi, 'भारत की राजधानी क्या है?', 'Should route Devanagari text to Hindi slot');
});

test('extractLocalizedExplanation: language-specific extraction and prefix cleanup', () => {
  const bilingualExplanation = `English: Photosynthesis is the process used by plants to convert light energy.
Hindi: प्रकाश संश्लेषण वह प्रक्रिया है जिसके द्वारा पौधे प्रकाश ऊर्जा को परिवर्तित करते हैं।`;

  const enResult = extractLocalizedExplanation(bilingualExplanation, 'en');
  assert.ok(!enResult.includes('Hindi:'), 'English explanation must not contain Hindi section');
  assert.ok(enResult.includes('Photosynthesis'), 'Should contain English content');

  const hiResult = extractLocalizedExplanation(bilingualExplanation, 'hi');
  assert.ok(!hiResult.includes('English:'), 'Hindi explanation must not contain English section');
  assert.ok(hiResult.includes('प्रकाश संश्लेषण'), 'Should contain Hindi content');
});

test('extractLocalizedDistractorNote: extracts note by language', () => {
  const slashNote = 'गलत उत्तर / Incorrect answer because of historical reasons';
  const hiNote = extractLocalizedDistractorNote(slashNote, 'hi');
  const enNote = extractLocalizedDistractorNote(slashNote, 'en');

  assert.equal(hiNote, 'गलत उत्तर');
  assert.equal(enNote, 'Incorrect answer because of historical reasons');
});

test('formatScore: formats numbers cleanly with zero decimal drift and handles negatives and edge cases', () => {
  assert.equal(formatScore(10), '10');
  assert.equal(formatScore(9.25), '9.25');
  assert.equal(formatScore(8.333333333333334), '8.33');
  assert.equal(formatScore(0.6699999999999999), '0.67');
  assert.equal(formatScore(-0.6666666666666666), '-0.67');
  assert.equal(formatScore(-2.5), '-2.5');
  assert.equal(formatScore(0), '0');
  assert.equal(formatScore(-0), '0');
  assert.equal(formatScore(null), '0');
  assert.equal(formatScore(undefined), '0');
  assert.equal(formatScore(NaN), '0');
});

test('calculateTestScore: standard 4-option test with 0.25 negative marking', () => {
  const questions = [
    { id: 'q1', correct_answer: 'A' },
    { id: 'q2', correct_answer: 'B' },
    { id: 'q3', correct_answer: 'C' },
    { id: 'q4', correct_answer: 'D' }
  ];

  // Case 1: All correct
  const allCorrect = calculateTestScore({
    questions,
    responses: { q1: { selected_option: 'A' }, q2: { selected_option: 'B' }, q3: { selected_option: 'C' }, q4: { selected_option: 'D' } },
    positiveMarks: 1,
    negativeMarks: 0.25
  });
  assert.equal(allCorrect.correctCount, 4);
  assert.equal(allCorrect.incorrectCount, 0);
  assert.equal(allCorrect.unattemptedCount, 0);
  assert.equal(allCorrect.score, 4);
  assert.equal(allCorrect.maxScore, 4);
  assert.equal(allCorrect.percentage, 100);
  assert.equal(allCorrect.formattedScore, '4');

  // Case 2: 3 correct, 1 wrong (Score: 3 - 0.25 = 2.75)
  const threeCorrect = calculateTestScore({
    questions,
    responses: { q1: { selected_option: 'A' }, q2: { selected_option: 'B' }, q3: { selected_option: 'C' }, q4: { selected_option: 'A' } },
    positiveMarks: 1,
    negativeMarks: 0.25
  });
  assert.equal(threeCorrect.correctCount, 3);
  assert.equal(threeCorrect.incorrectCount, 1);
  assert.equal(threeCorrect.score, 2.75);
  assert.equal(threeCorrect.percentage, 69); // 2.75 / 4 = 68.75% -> 69%
  assert.equal(threeCorrect.formattedScore, '2.75');

  // Case 3: All skipped
  const allSkipped = calculateTestScore({
    questions,
    responses: {},
    positiveMarks: 1,
    negativeMarks: 0.25
  });
  assert.equal(allSkipped.correctCount, 0);
  assert.equal(allSkipped.incorrectCount, 0);
  assert.equal(allSkipped.unattemptedCount, 4);
  assert.equal(allSkipped.score, 0);
  assert.equal(allSkipped.percentage, 0);
  assert.equal(allSkipped.formattedScore, '0');

  // Case 4: All wrong with negative total score
  const allWrong = calculateTestScore({
    questions,
    responses: { q1: { selected_option: 'B' }, q2: { selected_option: 'C' }, q3: { selected_option: 'A' }, q4: { selected_option: 'B' } },
    positiveMarks: 1,
    negativeMarks: 0.25
  });
  assert.equal(allWrong.correctCount, 0);
  assert.equal(allWrong.incorrectCount, 4);
  assert.equal(allWrong.score, -1);
  assert.equal(allWrong.percentage, 0); // clamped to 0% for negative total score
  assert.equal(allWrong.formattedScore, '-1');
});

test('calculateTestScore: State PCS / BPSC 1/3 negative marking with exact floating point rounding', () => {
  const questions = Array.from({ length: 9 }, (_, i) => ({ id: `q${i + 1}`, correct_answer: 'A' }));
  // 6 correct, 3 wrong: grossPositive = 6, grossNegative = 3 * (1/3) = 1.00 -> Net Score = 5.00
  const result = calculateTestScore({
    questions,
    responses: {
      q1: { selected_option: 'A' },
      q2: { selected_option: 'A' },
      q3: { selected_option: 'A' },
      q4: { selected_option: 'A' },
      q5: { selected_option: 'A' },
      q6: { selected_option: 'A' },
      q7: { selected_option: 'B' },
      q8: { selected_option: 'C' },
      q9: { selected_option: 'D' }
    },
    positiveMarks: 1,
    negativeMarks: 1 / 3
  });

  assert.equal(result.correctCount, 6);
  assert.equal(result.incorrectCount, 3);
  assert.equal(result.score, 5);
  assert.equal(result.formattedScore, '5');
});

test('calculateTestScore: BPSC Mandatory Option E Rule with blank penalty', () => {
  const questions = [
    { id: 'q1', correct_answer: 'A', options: ['A', 'B', 'C', 'D', 'E'] },
    { id: 'q2', correct_answer: 'B', options: ['A', 'B', 'C', 'D', 'E'] },
    { id: 'q3', correct_answer: 'E', options: ['A', 'B', 'C', 'D', 'E'] }, // Correct answer is Option E
    { id: 'q4', correct_answer: 'C', options: ['A', 'B', 'C', 'D', 'E'] },
    { id: 'q5', correct_answer: 'D', options: ['A', 'B', 'C', 'D', 'E'] }
  ];

  // Student answers:
  // q1: A (Correct +1)
  // q2: B (Correct +1)
  // q3: E (Correct +1)
  // q4: E (Selected E when correct was C -> Wrong -0.25)
  // q5: Left completely blank -> incurs mandatory blank Option E penalty of -0.25
  const result = calculateTestScore({
    questions,
    responses: {
      q1: { selected_option: 'A' },
      q2: { selected_option: 'B' },
      q3: { selected_option: 'E' },
      q4: { selected_option: 'E' }
      // q5 not answered
    },
    positiveMarks: 1,
    negativeMarks: 0.25,
    mandatoryOptionEPenalty: 0.25
  });

  assert.equal(result.correctCount, 3);
  assert.equal(result.incorrectCount, 1);
  assert.equal(result.unattemptedCount, 1);
  assert.equal(result.optionEPenaltyCount, 1);
  // Net score: (3 * 1) - (1 * 0.25) - (1 * 0.25) = 2.50
  assert.equal(result.score, 2.5);
  assert.equal(result.formattedScore, '2.5');
});

test('resolveSolutionStatus: accurately classifies correct, incorrect, unattempted and handles fallbacks', () => {
  // Correct match
  const correctItem = {
    student_selected: 'B',
    correct_answer: 'B'
  };
  const status1 = resolveSolutionStatus(correctItem);
  assert.equal(status1.isCorrect, true);
  assert.equal(status1.isIncorrect, false);
  assert.equal(status1.isUnattempted, false);
  assert.equal(status1.chosenKey, 'B');
  assert.equal(status1.correctKey, 'B');

  // Incorrect match
  const incorrectItem = {
    selected_option: 'C',
    correct_option: 'A'
  };
  const status2 = resolveSolutionStatus(incorrectItem);
  assert.equal(status2.isCorrect, false);
  assert.equal(status2.isIncorrect, true);
  assert.equal(status2.isUnattempted, false);
  assert.equal(status2.chosenKey, 'C');
  assert.equal(status2.correctKey, 'A');

  // Unattempted
  const unattemptedItem = {
    selected_option: null,
    correct_answer: 'D'
  };
  const status3 = resolveSolutionStatus(unattemptedItem);
  assert.equal(status3.isCorrect, false);
  assert.equal(status3.isIncorrect, false);
  assert.equal(status3.isUnattempted, true);
  assert.equal(status3.hasSelection, false);

  // Nested question object fallback
  const nestedItem = {
    student_selected: 'A',
    question: {
      correct_answer: 'A',
      options: ['Option 1', 'Option 2', 'Option 3', 'Option 4']
    }
  };
  const status4 = resolveSolutionStatus(nestedItem);
  assert.equal(status4.isCorrect, true);
  assert.equal(status4.correctKey, 'A');

  // Malformed or null object safe handling
  const nullStatus = resolveSolutionStatus(null);
  assert.equal(nullStatus.isCorrect, false);
  assert.equal(nullStatus.isUnattempted, true);
  assert.equal(nullStatus.hasSelection, false);
});

test('formatTime: correctly formats seconds into HH:MM:SS with non-negative clamping', () => {
  assert.equal(formatTime(0), '00:00:00');
  assert.equal(formatTime(-15), '00:00:00');
  assert.equal(formatTime(null), '00:00:00');
  assert.equal(formatTime(undefined), '00:00:00');
  assert.equal(formatTime(NaN), '00:00:00');
  assert.equal(formatTime(45), '00:00:45');
  assert.equal(formatTime(60), '00:01:00');
  assert.equal(formatTime(125), '00:02:05');
  assert.equal(formatTime(3600), '01:00:00');
  assert.equal(formatTime(3665), '01:01:05');
  assert.equal(formatTime(7322), '02:02:02');
});

test('calculateSubjectWiseScores: calculates scores by subject and handles negative marks without drift', () => {
  const questions = [
    { id: 'q1', subject: 'History', correct_answer: 'A' },
    { id: 'q2', subject: 'History', correct_answer: 'B' },
    { id: 'q3', subject: 'Science', correct_answer: 'C' },
    { id: 'q4', subject: 'Science', correct_answer: 'D' },
    { id: 'q5', section: 'Science', correct_answer: 'A' },
    { id: 'q6', correct_answer: 'B' } // should default to 'General'
  ];

  const responses = {
    q1: { selected_option: 'A' }, // History: correct (+1)
    q2: { selected_option: 'C' }, // History: incorrect (-0.25) => net 0.75
    q3: { selected_option: 'C' }, // Science: correct (+1)
    q4: { selected_option: 'D' }, // Science: correct (+1)
    q5: null,                     // Science: unattempted (0) => net 2.0
    q6: { selected_option: 'B' }  // General: correct (+1) => net 1.0
  };

  const results = calculateSubjectWiseScores({
    questions,
    responses,
    positiveMarks: 1,
    negativeMarks: 0.25
  });

  assert.equal(results.length, 3);

  const history = results.find((r) => r.subject === 'History');
  assert.ok(history);
  assert.equal(history.total, 2);
  assert.equal(history.answered, 2);
  assert.equal(history.correct, 1);
  assert.equal(history.incorrect, 1);
  assert.equal(history.unattempted, 0);
  assert.equal(history.score, 0.75);
  assert.equal(history.accuracy, 50);
  assert.equal(history.formattedScore, '0.75');

  const science = results.find((r) => r.subject === 'Science');
  assert.ok(science);
  assert.equal(science.total, 3);
  assert.equal(science.answered, 2);
  assert.equal(science.correct, 2);
  assert.equal(science.incorrect, 0);
  assert.equal(science.unattempted, 1);
  assert.equal(science.score, 2);
  assert.equal(science.accuracy, 100);
  assert.equal(science.formattedScore, '2');

  const general = results.find((r) => r.subject === 'General');
  assert.ok(general);
  assert.equal(general.total, 1);
  assert.equal(general.answered, 1);
  assert.equal(general.correct, 1);
  assert.equal(general.score, 1);
  assert.equal(general.formattedScore, '1');
});

test('isOptionUuid & normalizeOptionKey: UUIDs are never misparsed as option letters A-E', () => {
  const sampleUuid = 'aa0aaaf8-73dd-41b4-975b-72ce86c3f685';
  assert.equal(isOptionUuid(sampleUuid), true);
  assert.equal(isOptionUuid('A'), false);
  assert.equal(normalizeOptionKey(sampleUuid), '');
  assert.equal(normalizeOptionKey('b'), 'B');
});

test('gradeShuffledResponses: grades shuffled option UUIDs accurately with negative marking & BPSC 5-option rules', () => {
  const optA = '11111111-1111-4111-8111-111111111111';
  const optB = '22222222-2222-4222-8222-222222222222';
  const optC = '33333333-3333-4333-8333-333333333333';
  const optD = '44444444-4444-4444-8444-444444444444';
  const optE = '55555555-5555-4555-8555-555555555555';

  // Shuffled order: C (correct) is at index 0 ('A' visually), E is at index 4
  const questions = [
    {
      id: 'q1',
      marks: 1,
      options: [
        { id: optC, option_key: 'C', is_correct: true },
        { id: optA, option_key: 'A', is_correct: false },
        { id: optD, option_key: 'D', is_correct: false },
        { id: optB, option_key: 'B', is_correct: false },
        { id: optE, option_key: 'E', is_correct: false }
      ]
    },
    {
      id: 'q2',
      marks: 1,
      options: [
        { id: optB, option_key: 'B', is_correct: false },
        { id: optA, option_key: 'A', is_correct: true },
        { id: optC, option_key: 'C', is_correct: false },
        { id: optD, option_key: 'D', is_correct: false },
        { id: optE, option_key: 'E', is_correct: false }
      ]
    },
    {
      id: 'q3',
      marks: 1,
      options: [
        { id: optA, option_key: 'A', is_correct: true },
        { id: optB, option_key: 'B', is_correct: false },
        { id: optC, option_key: 'C', is_correct: false },
        { id: optD, option_key: 'D', is_correct: false },
        { id: optE, option_key: 'E', is_correct: false }
      ]
    },
    {
      id: 'q4',
      marks: 1,
      options: [
        { id: optA, option_key: 'A', is_correct: true },
        { id: optB, option_key: 'B', is_correct: false },
        { id: optC, option_key: 'C', is_correct: false },
        { id: optD, option_key: 'D', is_correct: false },
        { id: optE, option_key: 'E', is_correct: false }
      ]
    }
  ];

  const result = gradeShuffledResponses({
    questions,
    responses: [
      { question_id: 'q1', selected_option_ids: [optC] }, // correct (+1)
      { question_id: 'q2', selected_option_ids: [optB] }, // wrong (-0.25)
      { question_id: 'q3', selected_option_ids: [optE] }, // Option E blank (0 penalty)
      { question_id: 'q4', selected_option_ids: null }    // unattempted (-0.33 blank penalty)
    ],
    positiveMarks: 1,
    negativeMarks: 0.25,
    mandatoryOptionE: true,
    blankPenalty: 0.33
  });

  assert.equal(result.correctCount, 1);
  assert.equal(result.incorrectCount, 1);
  assert.equal(result.blankCount, 2);
  assert.equal(result.score, 0.42); // 1 - 0.25 - 0.33 = 0.42
});



