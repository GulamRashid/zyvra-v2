import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFolderChain,
  getNotesParentState,
  notesStateToParams
} from '../src/lib/notesNavigation.js';

const sampleFolders = [
  { id: 'f-root', exam_id: 'ex-1', parent_folder_id: null, title: 'Science' },
  { id: 'f-sub', exam_id: 'ex-1', parent_folder_id: 'f-root', title: 'Chemistry' }
];

test('buildFolderChain builds ancestor-to-target chain and guards against cycles', () => {
  const chain = buildFolderChain(sampleFolders[1], sampleFolders);
  assert.deepEqual(chain.map((f) => f.id), ['f-root', 'f-sub']);

  const cyclic = [
    { id: 'a', parent_folder_id: 'b' },
    { id: 'b', parent_folder_id: 'a' }
  ];
  const cyclicChain = buildFolderChain(cyclic[0], cyclic);
  assert.deepEqual(cyclicChain.map((f) => f.id), ['b', 'a']);
});

test('getNotesParentState steps back cleanly from chapter -> subfolder -> root folder -> exam -> null', () => {
  // 1. Chapter -> Subfolder
  assert.deepEqual(
    getNotesParentState({
      examId: 'ex-1',
      folderId: 'f-sub',
      chapterId: 'ch-1',
      folders: sampleFolders,
      publishedExamCount: 2
    }),
    { examId: 'ex-1', folderId: 'f-sub', chapterId: null }
  );

  // 2. Subfolder -> Root folder
  assert.deepEqual(
    getNotesParentState({
      examId: 'ex-1',
      folderId: 'f-sub',
      chapterId: null,
      folders: sampleFolders,
      publishedExamCount: 2
    }),
    { examId: 'ex-1', folderId: 'f-root', chapterId: null }
  );

  // 3. Root folder -> Exam root
  assert.deepEqual(
    getNotesParentState({
      examId: 'ex-1',
      folderId: 'f-root',
      chapterId: null,
      folders: sampleFolders,
      publishedExamCount: 2
    }),
    { examId: 'ex-1', folderId: null, chapterId: null }
  );

  // 4. Exam root -> All Exams when multiple exams exist
  assert.deepEqual(
    getNotesParentState({
      examId: 'ex-1',
      folderId: null,
      chapterId: null,
      folders: sampleFolders,
      publishedExamCount: 2
    }),
    { examId: null, folderId: null, chapterId: null }
  );

  // 5. Exam root -> null when only 1 exam exists
  assert.equal(
    getNotesParentState({
      examId: 'ex-1',
      folderId: null,
      chapterId: null,
      folders: sampleFolders,
      publishedExamCount: 1
    }),
    null
  );
});

test('notesStateToParams omits empty/null keys', () => {
  assert.deepEqual(
    notesStateToParams({ examId: 'ex-1', folderId: null, chapterId: 'ch-9' }),
    { exam: 'ex-1', chapter: 'ch-9' }
  );
  assert.deepEqual(notesStateToParams({}), {});
});
