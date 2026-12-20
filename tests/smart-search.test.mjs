import test from 'node:test';
import assert from 'node:assert/strict';
import {
  editDistance,
  getHighlightSegments,
  normalizeSearchText,
  smartSearch
} from '../src/lib/smartSearch.js';

const CATALOG = [
  { id: 'c1', title: 'Ch 1: Bricks, Beads and Bones', subtitle: 'NCERT Foundation • Class 12 • History', keywords: 'harappa indus valley' },
  { id: 'c2', title: 'Ch 1: Chemical Reactions and Equations', subtitle: 'NCERT Foundation • Class 10 • Science', keywords: 'chemistry equations' },
  { id: 'c3', title: 'Class 6 Science (Curiosity) — Full Book Mock Test', subtitle: 'Full Mock • 120 Qs', keywords: 'mock test' },
  { id: 'c4', title: 'Geography — India — People and Economy', subtitle: 'NCERT Foundation • Class 12', keywords: 'bhugol population' },
  { id: 'c5', title: 'Indian Constitution at Work', subtitle: 'NCERT Foundation • Class 11 • Political Science', keywords: 'polity samvidhan' },
  { id: 'c6', title: 'BPSC 71st CCE Prelims Full Mock', subtitle: 'Bihar PCS • Full Mock', keywords: 'pyq' }
];

test('normalizeSearchText handles dashes, chapter shorthands, and ordinals', () => {
  assert.equal(normalizeSearchText('Chapter 1: Bricks, Beads—and Bones'), 'ch 1 bricks beads and bones');
  assert.equal(normalizeSearchText('10th Science'), 'class 10 science');
});

test('editDistance handles typos and adjacent transpositions', () => {
  assert.equal(editDistance('scince', 'science', 2), 1);
  assert.equal(editDistance('histroy', 'history', 2), 1);
  assert.equal(editDistance('geogrophy', 'geography', 2), 1);
});

test('smartSearch matches unordered multi-word queries', () => {
  const { results } = smartSearch(CATALOG, '12 history ch 1');
  assert.equal(results[0]?.id, 'c1');
});

test('smartSearch matches fuzzy typos and returns Did You Mean suggestion', () => {
  const { results, suggestion } = smartSearch(CATALOG, 'geogrophy');
  assert.equal(results[0]?.id, 'c4');
  assert.equal(suggestion, 'geography');

  const sci = smartSearch(CATALOG, 'scince');
  assert.ok(sci.results.some((r) => r.id === 'c3'));
});

test('smartSearch matches Hinglish, Devanagari Hindi, and exam abbreviations', () => {
  assert.ok(smartSearch(CATALOG, 'vigyan').results.some((r) => r.id === 'c3'));
  assert.ok(smartSearch(CATALOG, 'विज्ञान').results.some((r) => r.id === 'c2'));
  assert.ok(smartSearch(CATALOG, 'bhugol').results.some((r) => r.id === 'c4'));
  assert.ok(smartSearch(CATALOG, 'samvidhan').results.some((r) => r.id === 'c5'));
  assert.ok(smartSearch(CATALOG, '10th chem').results.some((r) => r.id === 'c2'));
  assert.ok(smartSearch(CATALOG, 'harappa').results.some((r) => r.id === 'c1'));
});

test('smartSearch ranks exact/title matches above keyword/subtitle matches', () => {
  const { results } = smartSearch(CATALOG, 'Indian Constitution at Work');
  assert.equal(results[0]?.id, 'c5');
});

test('getHighlightSegments splits text safely for JSX bold highlighting', () => {
  const segs = getHighlightSegments('Class 6 Science Full Mock', 'science mock');
  assert.deepEqual(segs, [
    { text: 'Class 6 ', match: false },
    { text: 'Science', match: true },
    { text: ' Full ', match: false },
    { text: 'Mock', match: true }
  ]);
});
