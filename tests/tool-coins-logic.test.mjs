import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOOL_COIN_CONFIG,
  TOOL_COIN_MODES,
  formatRemainingUnlockTime,
  normalizeToolCoinConfig,
  spendCoinsForTool
} from '../src/lib/toolCoins.js';
import { handleSaveToolboxSettings } from '../api/save-toolbox-settings.js';
import { handleSpendCoins } from '../api/spend-coins.js';

test('normalizeToolCoinConfig returns defaults for invalid input', () => {
  assert.deepEqual(normalizeToolCoinConfig(null), DEFAULT_TOOL_COIN_CONFIG);
  assert.deepEqual(normalizeToolCoinConfig({ mode: 'invalid', coins24h: -5, coinsPerUse: 0 }), {
    enabled: false,
    mode: TOOL_COIN_MODES.PASS_24H,
    coins24h: 1,
    coinsPerUse: 3
  });
});

test('normalizeToolCoinConfig preserves valid admin settings', () => {
  const cfg = normalizeToolCoinConfig({
    enabled: true,
    mode: TOOL_COIN_MODES.BOTH,
    coins24h: 25,
    coinsPerUse: 5
  });
  assert.deepEqual(cfg, {
    enabled: true,
    mode: 'both',
    coins24h: 25,
    coinsPerUse: 5
  });
});

test('formatRemainingUnlockTime formats hours and minutes cleanly', () => {
  const now = 1_000_000;
  assert.equal(formatRemainingUnlockTime(now + 2 * 3600000 + 15 * 60000, false, now), '2h 15m left');
  assert.equal(formatRemainingUnlockTime(now + 45 * 60000, true, now), '45मि बाकी');
});

test('spendCoinsForTool rejects insufficient balance and unauthenticated users', async () => {
  const noUser = await spendCoinsForTool({ userId: null, currentBalance: 100, toolId: 'flashcards', cost: 10 });
  assert.equal(noUser.success, false);

  const lowBal = await spendCoinsForTool({ userId: 'u1', currentBalance: 5, toolId: 'flashcards', cost: 10 });
  assert.equal(lowBal.success, false);
});

test('spendCoinsForTool deducts coins and returns nextBalance', async () => {
  const res = await spendCoinsForTool({
    supabase: null,
    userId: 'u1',
    currentBalance: 1010,
    toolId: 'flashcards',
    toolName: 'Flashcards',
    cost: 10,
    mode: TOOL_COIN_MODES.PASS_24H
  });
  assert.equal(res.success, true);
  assert.equal(res.nextBalance, 1000);
  assert.ok(res.expiresAt > Date.now());
});

test('api/save-toolbox-settings enforces POST and Bearer auth', async () => {
  const getRes = await handleSaveToolboxSettings(new Request('https://zyvra.me/api/save-toolbox-settings', { method: 'GET' }));
  assert.equal(getRes.status, 405);

  const unauthRes = await handleSaveToolboxSettings(new Request('https://zyvra.me/api/save-toolbox-settings', {
    method: 'POST',
    body: JSON.stringify({})
  }));
  assert.equal(unauthRes.status, 401);
});

test('api/spend-coins enforces POST and Bearer auth', async () => {
  const getRes = await handleSpendCoins(new Request('https://zyvra.me/api/spend-coins', { method: 'GET' }));
  assert.equal(getRes.status, 405);

  const unauthRes = await handleSpendCoins(new Request('https://zyvra.me/api/spend-coins', {
    method: 'POST',
    body: JSON.stringify({ toolId: 'flashcards', mode: '24h', source: 'tool_unlock' })
  }));
  assert.equal(unauthRes.status, 401);
});

test('spendCoinsForTool requires userId and valid numeric cost cleanly', async () => {
  const invalidCost = await spendCoinsForTool({ userId: 'u1', currentBalance: 50, toolId: 'flashcards', cost: 0 });
  assert.equal(invalidCost.success, false);
});
