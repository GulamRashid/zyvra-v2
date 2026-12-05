import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateTimerTick } from '../src/hooks/useAttemptTimer.js';

test('evaluateTimerTick: triggers 5-min warning, 1-min warning, and expiry exactly once', () => {
  // Normal countdown (> 300s)
  let s = evaluateTimerTick({ remaining: 400 });
  assert.equal(s.trigger5Min, false);
  assert.equal(s.trigger1Min, false);
  assert.equal(s.triggerExpired, false);

  // Hits 5-minute threshold (300s)
  s = evaluateTimerTick({ remaining: 300, warned5Min: s.nextWarned5Min, warned1Min: s.nextWarned1Min, expiredTriggered: s.nextExpiredTriggered });
  assert.equal(s.trigger5Min, true);
  assert.equal(s.nextWarned5Min, true);

  // Subsequent ticks inside 281-299s do NOT re-fire 5-min warning
  s = evaluateTimerTick({ remaining: 295, warned5Min: s.nextWarned5Min, warned1Min: s.nextWarned1Min, expiredTriggered: s.nextExpiredTriggered });
  assert.equal(s.trigger5Min, false);

  // Hits 1-minute threshold (60s)
  s = evaluateTimerTick({ remaining: 60, warned5Min: s.nextWarned5Min, warned1Min: s.nextWarned1Min, expiredTriggered: s.nextExpiredTriggered });
  assert.equal(s.trigger1Min, true);
  assert.equal(s.nextWarned1Min, true);

  // Subsequent ticks inside 46-59s do NOT re-fire 1-min warning
  s = evaluateTimerTick({ remaining: 50, warned5Min: s.nextWarned5Min, warned1Min: s.nextWarned1Min, expiredTriggered: s.nextExpiredTriggered });
  assert.equal(s.trigger1Min, false);

  // Reaches 0 -> triggers onTimeExpired once
  s = evaluateTimerTick({ remaining: 0, warned5Min: s.nextWarned5Min, warned1Min: s.nextWarned1Min, expiredTriggered: s.nextExpiredTriggered });
  assert.equal(s.triggerExpired, true);
  assert.equal(s.nextExpiredTriggered, true);

  // Subsequent 0s tick does NOT re-trigger expiry
  s = evaluateTimerTick({ remaining: 0, warned5Min: s.nextWarned5Min, warned1Min: s.nextWarned1Min, expiredTriggered: s.nextExpiredTriggered });
  assert.equal(s.triggerExpired, false);
});

test('evaluateTimerTick: clamps negative remaining seconds to 0 and triggers expiry', () => {
  const s = evaluateTimerTick({ remaining: -5 });
  assert.equal(s.remaining, 0);
  assert.equal(s.triggerExpired, true);
});
