import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDetailedPaletteCounts,
  isMiniTestConfig,
  resolveSolutionStatus,
  shuffleQuestionOptionsDeterministically
} from '../src/lib/tests.js';
import { parseVirtualChapterTestId, saveVirtualAttempt } from '../src/lib/virtualMiniTest.js';

test('getDetailedPaletteCounts: mutual-exclusive 5 states always sum to total', () => {
  const questions = [
    { id: 'q1', subject: 'History' },
    { id: 'q2', subject: 'History' },
    { id: 'q3', subject: 'History' },
    { id: 'q4', subject: 'Polity' },
    { id: 'q5', subject: 'Polity' }
  ];
  const responses = {
    q1: { selected_option: 'A', marked_for_review: false },
    q2: { selected_option: 'B', marked_for_review: true },
    q3: { selected_option: null, marked_for_review: true }
  };
  const visited = new Set(['q1', 'q2', 'q3', 'q4']);

  const all = getDetailedPaletteCounts(questions, responses, visited, 'ALL');
  assert.equal(all.answered, 1);
  assert.equal(all.markedAndAnswered, 1);
  assert.equal(all.marked, 1);
  assert.equal(all.notAnswered, 1);
  assert.equal(all.notVisited, 1);
  assert.equal(
    all.answered + all.markedAndAnswered + all.marked + all.notAnswered + all.notVisited,
    all.total
  );

  const historyOnly = getDetailedPaletteCounts(questions, responses, visited, 'History');
  assert.equal(historyOnly.total, 3);
  assert.equal(historyOnly.notVisited, 0);
});

test('shuffleQuestionOptionsDeterministically: deterministic per seed and pins Option E / All of the above', () => {
  const entries = [
    ['A', { en: 'Patna', hi: 'पटना' }],
    ['B', { en: 'Gaya', hi: 'गया' }],
    ['C', { en: 'Bhagalpur', hi: 'भागलपुर' }],
    ['D', { en: 'All of the above', hi: 'उपरोक्त सभी' }],
    ['E', { en: 'None of the above / More than one of the above', hi: 'उपरोक्त में से कोई नहीं / एक से अधिक' }]
  ];

  const run1 = shuffleQuestionOptionsDeterministically(entries, 'att-1:q-10');
  const run2 = shuffleQuestionOptionsDeterministically(entries, 'att-1:q-10');

  assert.deepEqual(
    run1.map(([k]) => k),
    run2.map(([k]) => k)
  );
  // Both D ("All of the above") and E must remain pinned at the end
  assert.deepEqual(run1.slice(3).map(([k]) => k), ['D', 'E']);
});

test('isMiniTestConfig: classifies 10-Q chapter tests as mini-tests and 100-Q mocks as full tests', () => {
  assert.equal(isMiniTestConfig({ test_type: 'chapter_test', duration_minutes: 60 }, 50), true);
  assert.equal(isMiniTestConfig({ duration_minutes: 10 }, 10), true);
  assert.equal(isMiniTestConfig({ test_type: 'full_mock', duration_minutes: 120 }, 150), false);
  assert.equal(isMiniTestConfig({ duration_minutes: 120 }, 100), false);
});

test('resolveSolutionStatus: avoids bogus B fallback, treats empty array as unattempted, and reads UUID option metadata', () => {
  const skipped = resolveSolutionStatus({
    student_selected: [],
    student_selected_ids: [],
    correct_answer: null,
    options: [
      { id: '11111111-1111-1111-1111-111111111111', en: 'Opt 1', is_correct: false },
      { id: '22222222-2222-2222-2222-222222222222', en: 'Opt 2', is_correct: false },
      { id: '33333333-3333-3333-3333-333333333333', en: 'Opt 3', is_correct: true },
      { id: '44444444-4444-4444-4444-444444444444', en: 'Opt 4', is_correct: false }
    ]
  });
  assert.equal(skipped.hasSelection, false);
  assert.equal(skipped.isUnattempted, true);
  assert.equal(skipped.isCorrect, false);
  assert.equal(skipped.correctKey, 'C');

  const noAnswerMeta = resolveSolutionStatus({
    student_selected: 'A',
    correct_answer: null,
    options: [{ en: 'X' }, { en: 'Y' }]
  });
  assert.equal(noAnswerMeta.correctKey, '');
});

test('parseVirtualChapterTestId and saveVirtualAttempt: preserve authoritative serverGrade solutions', () => {
  const parsed = parseVirtualChapterTestId('chapter-set-123e4567-e89b-12d3-a456-426614174000-2');
  assert.deepEqual(parsed, {
    chapterId: '123e4567-e89b-12d3-a456-426614174000',
    setIdx: 2
  });
  assert.equal(parseVirtualChapterTestId('not-a-virtual-test'), null);

  const serverGrade = {
    score: 1,
    max_score: 1,
    correct_count: 1,
    incorrect_count: 0,
    unattempted_count: 0,
    solutions: [
      {
        question_id: 'q-1',
        correct_answer: 'D',
        correct_option_ids: ['opt-d'],
        student_selected: ['D'],
        student_selected_ids: ['opt-d'],
        is_correct: true,
        marks_obtained: 1,
        question: {
          id: 'q-1',
          question_text: 'Sample question',
          explanation: 'Because D is right.',
          options: [
            { id: 'opt-a', en: 'A', is_correct: false },
            { id: 'opt-b', en: 'B', is_correct: false },
            { id: 'opt-c', en: 'C', is_correct: false },
            { id: 'opt-d', en: 'D', is_correct: true }
          ]
        }
      }
    ]
  };

  const saved = saveVirtualAttempt({
    userId: 'u-1',
    test: { id: 'chapter-set-123e4567-e89b-12d3-a456-426614174000-0', positive_marks: 1, negative_marks: 0.25 },
    questions: [{ id: 'q-1', question_text: 'Sample question', options: [{ id: 'opt-d', en: 'D' }] }],
    responses: { 'q-1': { selected_option: 'D', selected_option_id: 'opt-d' } },
    serverGrade
  });

  assert.equal(saved.score, 1);
  assert.equal(saved.correct_count, 1);
  assert.equal(saved.solutions.length, 1);
  assert.equal(saved.solutions[0].correct_answer, 'D');
  assert.equal(saved.questions[0].correct_answer, 'D');
});
