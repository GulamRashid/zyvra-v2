import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDetailedPaletteCounts,
  isMiniTestConfig,
  shuffleQuestionOptionsDeterministically
} from '../src/lib/tests.js';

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
