export const PENDING_ANSWERS_PREFIX = 'zyvra_pending_answers_';
export const SUBMITTED_BACKUP_PREFIX = 'zyvra_submitted_backup_';
export const ATTEMPT_LEASE_PREFIX = 'zyvra_attempt_lease_';

function getSafeStorage(storage) {
  if (storage) return storage;
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

export function readPendingAnswers(attemptId, storage = null) {
  const store = getSafeStorage(storage);
  if (!attemptId || !store) return {};
  try {
    const raw = store.getItem(`${PENDING_ANSWERS_PREFIX}${attemptId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function enqueuePendingAnswer(attemptId, entry, storage = null) {
  const store = getSafeStorage(storage);
  if (!attemptId || !entry?.question_id || !store) return null;
  const current = readPendingAnswers(attemptId, store);
  const qKey = String(entry.question_id);
  const next = {
    ...current,
    [qKey]: {
      question_id: entry.question_id,
      target_question_id: entry.target_question_id || entry.question_id,
      selected_option_id: entry.selected_option_id || null,
      selected_option: entry.selected_option || null,
      marked_for_review: Boolean(entry.marked_for_review),
      updated_at: entry.updated_at || new Date().toISOString()
    }
  };
  try {
    store.setItem(`${PENDING_ANSWERS_PREFIX}${attemptId}`, JSON.stringify(next));
  } catch { /* ignore storage quota errors */ }
  return next;
}

export function clearPendingAnswers(attemptId, storage = null) {
  const store = getSafeStorage(storage);
  if (!attemptId || !store) return;
  try {
    store.removeItem(`${PENDING_ANSWERS_PREFIX}${attemptId}`);
  } catch { /* ignore */ }
}

export async function flushPendingAnswers({ attemptId, supabase, storage = null }) {
  const store = getSafeStorage(storage);
  if (!attemptId || !supabase || !store) return { flushed: 0, remaining: 0 };
  const pending = readPendingAnswers(attemptId, store);
  const entries = Object.values(pending);
  if (entries.length === 0) return { flushed: 0, remaining: 0 };

  let flushed = 0;
  const remainingMap = { ...pending };

  for (const item of entries) {
    try {
      const optId = item.selected_option_id || null;
      const { error } = await supabase.rpc('submit_question_answer', {
        p_attempt_id: attemptId,
        p_question_id: item.target_question_id || item.question_id,
        p_selected_option: optId ? null : (item.selected_option || null),
        p_selected_option_ids: optId ? [optId] : null
      });
      if (!error) {
        delete remainingMap[String(item.question_id)];
        flushed += 1;
      }
    } catch {
      // Keep failed items in queue for next retry
    }
  }

  const remainingKeys = Object.keys(remainingMap);
  try {
    if (remainingKeys.length === 0) {
      store.removeItem(`${PENDING_ANSWERS_PREFIX}${attemptId}`);
    } else {
      store.setItem(`${PENDING_ANSWERS_PREFIX}${attemptId}`, JSON.stringify(remainingMap));
    }
  } catch { /* ignore */ }

  return { flushed, remaining: remainingKeys.length };
}

export function mergePendingAnswersIntoResponses(responsesList, pendingMap) {
  if (!Array.isArray(responsesList) || !pendingMap || typeof pendingMap !== 'object') {
    return responsesList || [];
  }
  return responsesList.map((row) => {
    const pending = pendingMap[String(row.question_id)];
    if (!pending) return row;
    const optId = pending.selected_option_id || null;
    return {
      ...row,
      selected_option: optId ? null : (pending.selected_option ?? row.selected_option ?? null),
      selected_option_ids: optId ? [optId] : (row.selected_option_ids ?? null),
      marked_for_review: typeof pending.marked_for_review === 'boolean'
        ? pending.marked_for_review
        : Boolean(row.marked_for_review)
    };
  });
}

export function isAttemptLeaseOwnedByOther(attemptId, currentTabId, storage = null) {
  const store = getSafeStorage(storage);
  if (!attemptId || !currentTabId || !store) return false;
  try {
    const raw = store.getItem(`${ATTEMPT_LEASE_PREFIX}${attemptId}`);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return Boolean(parsed?.tabId && parsed.tabId !== currentTabId);
  } catch {
    return false;
  }
}

export function createAttemptTabLease({ attemptId, onLeaseLost, storage = null }) {
  if (!attemptId) return () => {};
  const store = getSafeStorage(storage);
  const generateTabId = () => {
    if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(8);
      globalThis.crypto.getRandomValues(bytes);
      return `tab_${Date.now()}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    }
    return `tab_${Date.now()}`;
  };
  const tabId = generateTabId();
  const leaseKey = `${ATTEMPT_LEASE_PREFIX}${attemptId}`;
  let released = false;

  const writeLease = () => {
    if (!store || released) return;
    try {
      store.setItem(leaseKey, JSON.stringify({ tabId, updatedAt: Date.now() }));
    } catch { /* ignore */ }
  };

  writeLease();

  let channel = null;
  if (typeof globalThis.BroadcastChannel !== 'undefined') {
    try {
      channel = new globalThis.BroadcastChannel(leaseKey);
      channel.postMessage({ type: 'CLAIM_LEASE', tabId });
      channel.onmessage = (event) => {
        if (released) return;
        const data = event?.data;
        if (data?.type === 'CLAIM_LEASE' && data?.tabId && data.tabId !== tabId) {
          onLeaseLost?.(data.tabId);
        }
      };
    } catch {
      channel = null;
    }
  }

  const onStorage = (event) => {
    if (released || event?.key !== leaseKey || !event?.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue);
      if (parsed?.tabId && parsed.tabId !== tabId) {
        onLeaseLost?.(parsed.tabId);
      }
    } catch { /* ignore */ }
  };

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', onStorage);
  }

  return () => {
    released = true;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('storage', onStorage);
    }
    if (channel) {
      try { channel.close(); } catch { /* ignore */ }
    }
    if (store) {
      try {
        const raw = store.getItem(leaseKey);
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed?.tabId === tabId) {
          store.removeItem(leaseKey);
        }
      } catch { /* ignore */ }
    }
  };
}

export async function recoverOfflineSubmittedBackups({ supabase, storage = null, onRecovered = null } = {}) {
  const store = getSafeStorage(storage);
  if (!supabase || !store) return [];

  const backupKeys = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key && key.startsWith(SUBMITTED_BACKUP_PREFIX)) {
      backupKeys.push(key);
    }
  }

  const recoveredAttemptIds = [];
  for (const key of backupKeys) {
    const attemptId = key.slice(SUBMITTED_BACKUP_PREFIX.length).trim();
    if (!attemptId) continue;

    let payload = null;
    try {
      payload = JSON.parse(store.getItem(key) || 'null');
    } catch {
      payload = null;
    }
    if (!Array.isArray(payload)) {
      try { store.removeItem(key); } catch { /* ignore */ }
      continue;
    }

    try {
      const { data: attemptRow, error: fetchErr } = await supabase
        .from('test_attempts')
        .select('id, status, completed_at')
        .eq('id', attemptId)
        .maybeSingle();

      if (fetchErr) continue;

      if (!attemptRow) {
        store.removeItem(key);
        continue;
      }

      const status = String(attemptRow.status || '').toLowerCase();
      if (attemptRow.completed_at || ['completed', 'submitted', 'graded', 'finished'].includes(status)) {
        store.removeItem(key);
        clearPendingAnswers(attemptId, store);
        continue;
      }

      const pendingMap = readPendingAnswers(attemptId, store);
      const mergedPayload = mergePendingAnswersIntoResponses(payload, pendingMap);

      const { error: submitErr } = await supabase.rpc('submit_test_attempt', {
        p_attempt_id: attemptId,
        p_responses: mergedPayload
      });

      if (!submitErr) {
        store.removeItem(key);
        clearPendingAnswers(attemptId, store);
        recoveredAttemptIds.push(attemptId);
        onRecovered?.({ attemptId });
      }
    } catch {
      // Keep backup intact for next online recovery pass
    }
  }

  return recoveredAttemptIds;
}
