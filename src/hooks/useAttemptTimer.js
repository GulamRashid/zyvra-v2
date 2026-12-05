import { useEffect, useRef, useState } from 'react';
import { createMonotonicDeadline, getMonotonicNow, getRemainingSeconds } from '../lib/examAttempt.js';
import { normalizeRpcObject } from '../lib/tests.js';

/**
 * Pure helper evaluating timer warning thresholds & expiry for a given remaining second count.
 * Exported for deterministic unit testing.
 */
export function evaluateTimerTick({
  remaining,
  warned5Min = false,
  warned1Min = false,
  expiredTriggered = false
}) {
  const next = Math.max(0, Math.floor(Number(remaining) || 0));
  const trigger5Min = !warned5Min && next <= 300 && next > 280;
  const trigger1Min = !warned1Min && next <= 60 && next > 45;
  const triggerExpired = !expiredTriggered && next === 0;

  return {
    remaining: next,
    trigger5Min,
    trigger1Min,
    triggerExpired,
    nextWarned5Min: warned5Min || trigger5Min,
    nextWarned1Min: warned1Min || trigger1Min,
    nextExpiredTriggered: expiredTriggered || triggerExpired
  };
}

/**
 * Custom hook managing monotonic exam countdown, 5m/1m warnings,
 * background/sleep server timer re-sync (>10s hidden), and stale-tab guard.
 */
export function useAttemptTimer({
  attemptId,
  supabase,
  deadline,
  fallbackRemaining = 0,
  testPhase = 'loading',
  submitting = false,
  pausing = false,
  timeExpired = false,
  staleTabLocked = false,
  onSyncDeadline,
  onTickRemaining,
  onWarning5Min,
  onWarning1Min,
  onTimeExpired
}) {
  const [displayRemaining, setDisplayRemaining] = useState(() =>
    testPhase === 'active' && deadline ? getRemainingSeconds(deadline) : fallbackRemaining
  );
  const hiddenAtRef = useRef(0);
  const warned5Ref = useRef(false);
  const warned1Ref = useRef(false);
  const expiredRef = useRef(false);

  // Reset per-attempt warning latches when attemptId changes
  useEffect(() => {
    warned5Ref.current = false;
    warned1Ref.current = false;
    expiredRef.current = false;
  }, [attemptId]);

  useEffect(() => {
    if (testPhase !== 'active' || !deadline || submitting || pausing || timeExpired || staleTabLocked) {
      setDisplayRemaining(fallbackRemaining);
      return undefined;
    }

    const checkTimer = () => {
      const next = getRemainingSeconds(deadline);
      setDisplayRemaining(next);
      onTickRemaining?.(next);

      const state = evaluateTimerTick({
        remaining: next,
        warned5Min: warned5Ref.current,
        warned1Min: warned1Ref.current,
        expiredTriggered: expiredRef.current
      });

      warned5Ref.current = state.nextWarned5Min;
      warned1Ref.current = state.nextWarned1Min;
      expiredRef.current = state.nextExpiredTriggered;

      if (state.trigger5Min) onWarning5Min?.();
      if (state.trigger1Min) onWarning1Min?.();
      if (state.triggerExpired) onTimeExpired?.();
    };

    checkTimer();
    const interval = window.setInterval(checkTimer, 1000);

    const syncAfterSleep = async () => {
      const hiddenForMs = hiddenAtRef.current ? (Date.now() - hiddenAtRef.current) : 0;
      if (!attemptId || !supabase || hiddenForMs <= 10_000) {
        checkTimer();
        return;
      }
      hiddenAtRef.current = 0;
      try {
        const reqStartedAt = getMonotonicNow();
        const { data, error } = await supabase.rpc('get_test_attempt_progress', {
          p_attempt_id: attemptId
        });
        if (error || !data) {
          checkTimer();
          return;
        }
        const progress = normalizeRpcObject(data);
        const serverRemainingRaw = Number(progress.remaining_seconds);
        if (!Number.isFinite(serverRemainingRaw) || serverRemainingRaw < 0) {
          checkTimer();
          return;
        }
        const adjusted = Math.max(0, serverRemainingRaw - ((getMonotonicNow() - reqStartedAt) / 1000));
        setDisplayRemaining(adjusted);
        onSyncDeadline?.(adjusted, createMonotonicDeadline(adjusted));
      } catch {
        checkTimer();
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
      } else if (document.visibilityState === 'visible') {
        void syncAfterSleep();
      }
    };

    const handleFocus = () => {
      if (hiddenAtRef.current) {
        void syncAfterSleep();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [
    attemptId,
    supabase,
    testPhase,
    deadline,
    fallbackRemaining,
    submitting,
    pausing,
    timeExpired,
    staleTabLocked,
    onSyncDeadline,
    onTickRemaining,
    onWarning5Min,
    onWarning1Min,
    onTimeExpired
  ]);

  return displayRemaining;
}
