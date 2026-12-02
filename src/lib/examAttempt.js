export function getMonotonicNow() {
  if (typeof globalThis !== 'undefined' && typeof globalThis.performance?.now === 'function') {
    return globalThis.performance.now();
  }
  return Date.now();
}

export function createMonotonicDeadline(seconds, now = getMonotonicNow()) {
  return now + Math.max(0, Number(seconds) || 0) * 1000;
}

export function getRemainingSeconds(deadline, now = getMonotonicNow()) {
  return Math.max(0, Math.ceil((Number(deadline) - now) / 1000));
}

export function normalizeRemainingSeconds(seconds) {
  const numericSeconds = Number(seconds);
  return Number.isFinite(numericSeconds) ? Math.max(0, Math.ceil(numericSeconds)) : 0;
}

export function confirmsAttemptPaused(progressData, expectedAttemptId) {
  const progress = Array.isArray(progressData) ? progressData[0] : progressData;
  const expectedId = String(expectedAttemptId || '');
  return Boolean(expectedId)
    && String(progress?.attempt_id || '') === expectedId
    && String(progress?.status || '').toLowerCase() === 'paused';
}

export function formatRemainingTime(seconds) {
  const safeSecs = normalizeRemainingSeconds(seconds);
  const hrs = Math.floor(safeSecs / 3600);
  const mins = Math.floor((safeSecs % 3600) / 60);
  const secs = safeSecs % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function withTimeout(request, timeoutMs, message, onTimeout) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      onTimeout?.();
      reject(new Error(message));
    }, timeoutMs);
  });

  return Promise.race([Promise.resolve(request), timeout]).finally(() => {
    clearTimeout(timeoutId);
  });
}
