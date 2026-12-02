/**
 * Shared configuration and atomic coin-spending helpers for Coin-Gated Tools.
 */

export const TOOL_COIN_MODES = {
  PASS_24H: '24h',
  PER_USE: 'per_use',
  BOTH: 'both'
};

export const DEFAULT_TOOL_COIN_CONFIG = {
  enabled: false,
  mode: TOOL_COIN_MODES.PASS_24H,
  coins24h: 10,
  coinsPerUse: 3
};

const VALID_MODES = new Set(Object.values(TOOL_COIN_MODES));
const UNLOCK_DURATION_MS = 24 * 60 * 60 * 1000;

/**
 * Normalizes raw coin-unlock config from platform_settings.
 */
export function normalizeToolCoinConfig(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_TOOL_COIN_CONFIG };
  }
  const mode = VALID_MODES.has(raw.mode) ? raw.mode : DEFAULT_TOOL_COIN_CONFIG.mode;
  const coins24h = Math.max(1, Math.min(10000, Math.round(Number(raw.coins24h) || DEFAULT_TOOL_COIN_CONFIG.coins24h)));
  const coinsPerUse = Math.max(1, Math.min(10000, Math.round(Number(raw.coinsPerUse) || DEFAULT_TOOL_COIN_CONFIG.coinsPerUse)));
  return {
    enabled: Boolean(raw.enabled),
    mode,
    coins24h,
    coinsPerUse
  };
}

function unlockStorageKey(userId, toolId) {
  return `zyvra_tool_unlock_${userId || 'guest'}_${toolId}`;
}

/**
 * Returns active 24h unlock { expiresAt } if still valid, otherwise null.
 */
export function getActiveToolUnlock(userId, toolId, now = Date.now()) {
  if (!userId || !toolId || typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(unlockStorageKey(userId, toolId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const expiresAt = Number(parsed?.expiresAt || 0);
    if (expiresAt > now) {
      return { expiresAt };
    }
    window.localStorage.removeItem(unlockStorageKey(userId, toolId));
    return null;
  } catch {
    return null;
  }
}

/**
 * Records a 24-hour unlock for a user + tool in localStorage.
 */
export function recordTool24hUnlock(userId, toolId, now = Date.now()) {
  const expiresAt = now + UNLOCK_DURATION_MS;
  if (userId && toolId && typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(unlockStorageKey(userId, toolId), JSON.stringify({ expiresAt }));
    } catch { /* ignore storage quota */ }
  }
  return expiresAt;
}

/**
 * Formats remaining unlock time for badge display.
 */
export function formatRemainingUnlockTime(expiresAt, isHindi = false, now = Date.now()) {
  const diffMs = Math.max(0, Number(expiresAt) - now);
  const totalMins = Math.ceil(diffMs / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours > 0) {
    return isHindi ? `${hours}घं ${mins}मि बाकी` : `${hours}h ${mins}m left`;
  }
  return isHindi ? `${mins}मि बाकी` : `${mins}m left`;
}

/**
 * Atomically deducts coins from coin_wallets and logs to coin_transactions.
 */
export async function spendCoinsForTool({
  supabase,
  userId,
  currentBalance,
  toolId,
  toolName,
  cost,
  mode = TOOL_COIN_MODES.PASS_24H
}) {
  const numericCost = Math.round(Number(cost) || 0);
  const numericBalance = Number(currentBalance) || 0;

  if (!userId) {
    return { success: false, error: 'Please sign in to unlock tools with coins.' };
  }
  if (numericCost <= 0) {
    return { success: false, error: 'Invalid coin cost.' };
  }
  if (numericBalance < numericCost) {
    return { success: false, error: 'Insufficient coins.' };
  }

  const nextBalance = Math.max(0, numericBalance - numericCost);
  const label = mode === TOOL_COIN_MODES.PASS_24H
    ? `Unlocked ${toolName || toolId} (24h Pass)`
    : `Used ${toolName || toolId} (Per-Use)`;

  if (supabase) {
    const { error: walletErr } = await supabase
      .from('coin_wallets')
      .upsert({ user_id: userId, balance: nextBalance, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });

    if (walletErr) {
      return { success: false, error: walletErr.message || 'Could not update coin wallet.' };
    }

    const { error: txErr } = await supabase.from('coin_transactions').insert({
      user_id: userId,
      amount: -numericCost,
      transaction_type: 'debit',
      description: label,
      source: 'tool_unlock'
    });
    if (txErr) {
      console.warn('Could not log tool unlock transaction:', txErr.message);
    }
  }

  const expiresAt = mode === TOOL_COIN_MODES.PASS_24H ? recordTool24hUnlock(userId, toolId) : null;
  return { success: true, nextBalance, expiresAt };
}
