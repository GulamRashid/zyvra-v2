import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTEMPT_LEASE_PREFIX,
  PENDING_ANSWERS_PREFIX,
  SUBMITTED_BACKUP_PREFIX,
  clearPendingAnswers,
  createAttemptTabLease,
  enqueuePendingAnswer,
  flushPendingAnswers,
  isAttemptLeaseOwnedByOther,
  mergePendingAnswersIntoResponses,
  readPendingAnswers,
  recoverOfflineSubmittedBackups
} from '../src/lib/examResilience.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(index) { return Array.from(map.keys())[index] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); }
  };
}

test('enqueuePendingAnswer, mergePendingAnswersIntoResponses & flushPendingAnswers handle offline queue cleanly', async () => {
  const storage = createMemoryStorage();
  const attemptId = 'att-100';
  const q1 = 'q-1';
  const q2 = 'q-2';
  const optUuid = '11111111-1111-4111-8111-111111111111';

  enqueuePendingAnswer(attemptId, {
    question_id: q1,
    selected_option_id: optUuid,
    selected_option: 'A',
    marked_for_review: true
  }, storage);

  enqueuePendingAnswer(attemptId, {
    question_id: q2,
    selected_option_id: null,
    selected_option: 'C',
    marked_for_review: false
  }, storage);

  const pending = readPendingAnswers(attemptId, storage);
  assert.equal(Object.keys(pending).length, 2);

  // Merge into submission payload before submit_test_attempt
  const merged = mergePendingAnswersIntoResponses([
    { question_id: q1, selected_option: null, selected_option_ids: null, marked_for_review: false },
    { question_id: q2, selected_option: null, selected_option_ids: null, marked_for_review: false }
  ], pending);

  assert.deepEqual(merged[0].selected_option_ids, [optUuid]);
  assert.equal(merged[0].selected_option, null);
  assert.equal(merged[0].marked_for_review, true);
  assert.equal(merged[1].selected_option, 'C');

  // Partial failure: q1 succeeds, q2 fails -> q2 stays in queue
  const mockSupabasePartial = {
    async rpc(fn, params) {
      assert.equal(fn, 'submit_question_answer');
      if (params.p_question_id === q2) return { error: new Error('network drop') };
      return { error: null };
    }
  };
  const partialRes = await flushPendingAnswers({ attemptId, supabase: mockSupabasePartial, storage });
  assert.equal(partialRes.flushed, 1);
  assert.equal(partialRes.remaining, 1);
  assert.ok(readPendingAnswers(attemptId, storage)[q2]);
  assert.equal(readPendingAnswers(attemptId, storage)[q1], undefined);

  // Full recovery: q2 succeeds -> queue key removed
  const mockSupabaseOk = { async rpc() { return { error: null }; } };
  const okRes = await flushPendingAnswers({ attemptId, supabase: mockSupabaseOk, storage });
  assert.equal(okRes.flushed, 1);
  assert.equal(okRes.remaining, 0);
  assert.equal(storage.getItem(`${PENDING_ANSWERS_PREFIX}${attemptId}`), null);

  clearPendingAnswers(attemptId, storage);
});

test('createAttemptTabLease & isAttemptLeaseOwnedByOther detect duplicate tab takeover', () => {
  const storage = createMemoryStorage();
  const attemptId = 'att-lease-1';

  const release1 = createAttemptTabLease({ attemptId, storage, onLeaseLost: () => {} });
  const lease1 = JSON.parse(storage.getItem(`${ATTEMPT_LEASE_PREFIX}${attemptId}`));
  assert.ok(lease1?.tabId);
  assert.equal(isAttemptLeaseOwnedByOther(attemptId, lease1.tabId, storage), false);

  // Second tab claims lease
  const release2 = createAttemptTabLease({ attemptId, storage, onLeaseLost: () => {} });
  assert.equal(isAttemptLeaseOwnedByOther(attemptId, lease1.tabId, storage), true);

  release2();
  release1();
});

test('recoverOfflineSubmittedBackups auto-submits in_progress backups and cleans completed ones', async () => {
  const storage = createMemoryStorage();
  const inProgressId = 'att-offline-1';
  const completedId = 'att-done-2';

  storage.setItem(`${SUBMITTED_BACKUP_PREFIX}${inProgressId}`, JSON.stringify([
    { question_id: 'q1', selected_option: null, selected_option_ids: ['11111111-1111-4111-8111-111111111111'] }
  ]));
  storage.setItem(`${SUBMITTED_BACKUP_PREFIX}${completedId}`, JSON.stringify([
    { question_id: 'q1', selected_option: 'A' }
  ]));

  const submittedCalls = [];
  const mockSupabase = {
    from(table) {
      assert.equal(table, 'test_attempts');
      return {
        select() {
          return {
            eq(_col, id) {
              return {
                async maybeSingle() {
                  if (id === inProgressId) return { data: { id, status: 'in_progress', completed_at: null }, error: null };
                  if (id === completedId) return { data: { id, status: 'completed', completed_at: '2026-12-05T00:00:00Z' }, error: null };
                  return { data: null, error: null };
                }
              };
            }
          };
        }
      };
    },
    async rpc(fn, params) {
      assert.equal(fn, 'submit_test_attempt');
      submittedCalls.push(params.p_attempt_id);
      return { error: null };
    }
  };

  const recoveredNotifications = [];
  const recovered = await recoverOfflineSubmittedBackups({
    supabase: mockSupabase,
    storage,
    onRecovered: (info) => recoveredNotifications.push(info.attemptId)
  });

  assert.deepEqual(recovered, [inProgressId]);
  assert.deepEqual(submittedCalls, [inProgressId]);
  assert.deepEqual(recoveredNotifications, [inProgressId]);
  assert.equal(storage.getItem(`${SUBMITTED_BACKUP_PREFIX}${inProgressId}`), null);
  assert.equal(storage.getItem(`${SUBMITTED_BACKUP_PREFIX}${completedId}`), null);
});
