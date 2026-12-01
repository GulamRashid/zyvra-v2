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
