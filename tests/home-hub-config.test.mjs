import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveEnrolledExams,
  resolveHomeHubItems
} from '../src/lib/homeHubConfig.js';

const exams = [
  { id: 'exam-1', title: 'BPSC CCE Prelims', status: 'published', display_order: 1 },
  { id: 'exam-2', title: 'NCERT Foundation', status: 'published', display_order: 2 },
  { id: 'exam-draft', title: 'Draft Exam', status: 'draft', display_order: 3 }
];

const folders = [
  { id: 'folder-1', exam_id: 'exam-2', title: 'History', status: 'published' }
];

test('resolveEnrolledExams returns empty when user has no active grants', () => {
  const result = resolveEnrolledExams({
    exams,
    folders,
    grants: [
      { item_type: 'exam', item_id: 'exam-1', is_active: false },
      { item_type: 'exam', item_id: 'exam-2', status: 'expired' },
      { item_type: 'exam', item_id: 'exam-1', expires_at: '2020-01-01T00:00:00Z' }
    ]
  });
  assert.deepEqual(result, []);
});

test('resolveEnrolledExams resolves direct exam grants and folder grants to parent exams', () => {
  const result = resolveEnrolledExams({
    exams,
    folders,
    grants: [
      { item_type: 'folder', item_id: 'folder-1', is_active: true, status: 'active' }
    ]
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'exam-2');
});

test('resolveHomeHubItems shows Explore Exams first then Notes when no exams are purchased', () => {
  const items = resolveHomeHubItems({ enrolledExams: [] });
  assert.deepEqual(items.map((i) => i.id), ['explore_exams', 'notes']);
  assert.equal(items[0].titleEn, 'Explore Exams');
  assert.equal(items[0].path, '/explore');
  assert.equal(items[1].titleEn, 'Notes');
  assert.equal(items[1].path, '/notes');
  assert.equal(items.some((i) => /course/i.test(`${i.titleEn} ${i.subtitleEn}`)), false);
});

test('resolveHomeHubItems shows My Exams at top, then Explore Exams, then Notes when enrolled, and supports admin custom rows', () => {
  const items = resolveHomeHubItems({
    enrolledExams: [exams[0]],
    adminConfig: {
      items: [
        {
          id: 'current_affairs',
          titleEn: 'Current Affairs',
          titleHi: 'करेंट अफेयर्स',
          subtitleEn: 'Daily exam digest',
          path: '/explore',
          order: 4
        }
      ]
    }
  });

  assert.deepEqual(items.map((i) => i.id), ['my_exams', 'explore_exams', 'notes', 'current_affairs']);
  assert.equal(items[0].titleEn, 'My Exams');
  assert.equal(items[0].path, '/purchases');
});
