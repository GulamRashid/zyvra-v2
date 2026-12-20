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
 * Fetches authoritative non-expired 24h tool unlocks from public.tool_unlocks.
 * Returns a map { [toolId]: expiresAtMs } or null if the table is unavailable.
 */
export async function fetchServerToolUnlocks(supabase, userId) {
  if (!supabase || !userId) return {};
  try {
    const { data, error } = await supabase
      .from('tool_unlocks')
      .select('tool_id, expires_at')
      .eq('user_id', userId)
      .gt('expires_at', new Date().toISOString());
    if (error) return null;
    const map = {};
    for (const row of data || []) {
      const ms = Date.parse(row.expires_at);
      if (row.tool_id && Number.isFinite(ms) && ms > Date.now()) {
        map[row.tool_id] = ms;
      }
    }
    return map;
  } catch {
    return null;
  }
}

/**
 * Records a 24-hour unlock for a user + tool in localStorage as a display cache.
 */
export function recordTool24hUnlock(userId, toolId, now = Date.now(), serverExpiresAt = null) {
  const expiresAt = Number.isFinite(Number(serverExpiresAt)) && Number(serverExpiresAt) > now
    ? Number(serverExpiresAt)
    : now + UNLOCK_DURATION_MS;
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
 * Atomically deducts coins via /api/spend-coins and logs to coin_transactions.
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

  const label = mode === TOOL_COIN_MODES.PASS_24H
    ? `Unlocked ${toolName || toolId} (24h Pass)`
    : `Used ${toolName || toolId} (Per-Use)`;

  let nextBalance = Math.max(0, numericBalance - numericCost);
  let serverExpiresAt = null;

  if (supabase) {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;
    if (!token) {
      return { success: false, error: 'Please sign in again to unlock tools.' };
    }

    const apiRes = await fetch('/api/spend-coins', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        toolId,
        mode,
        source: 'tool_unlock',
        description: label
      })
    });

    const data = await apiRes.json().catch(() => ({}));
    if (!apiRes.ok) {
      return { success: false, error: data.error || 'Could not unlock tool with coins.' };
    }
    if (Number.isFinite(Number(data.nextBalance))) {
      nextBalance = Number(data.nextBalance);
    }
    if (Number.isFinite(Number(data.expiresAt))) {
      serverExpiresAt = Number(data.expiresAt);
    }
  }

  const expiresAt = mode === TOOL_COIN_MODES.PASS_24H
    ? recordTool24hUnlock(userId, toolId, Date.now(), serverExpiresAt)
    : null;
  return { success: true, nextBalance, expiresAt };
}
