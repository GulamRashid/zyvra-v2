const MAX_LOCAL_BUCKETS = 5000;
const localBuckets = new Map();

/**
 * Extract client IP address from Node IncomingMessage or Web Standard Request.
 */
export function getClientIp(req) {
  const forwarded =
    (typeof req?.headers?.get === 'function' ? req.headers.get('x-forwarded-for') : null) ||
    req?.headers?.['x-forwarded-for'] ||
    (typeof req?.headers?.get === 'function' ? req.headers.get('x-real-ip') : null) ||
    req?.headers?.['x-real-ip'] ||
    'unknown';
  return String(forwarded).split(',')[0].trim() || 'unknown';
}

function pruneBuckets(now, windowMs) {
  if (localBuckets.size < MAX_LOCAL_BUCKETS) return;
  for (const [key, entry] of localBuckets.entries()) {
    if (!entry || now >= entry.resetAt || now - entry.windowStart > windowMs) {
      localBuckets.delete(key);
    }
    if (localBuckets.size < MAX_LOCAL_BUCKETS * 0.8) break;
  }
}

function checkMemoryLimit(bucketKey, windowMs, maxHits) {
  const now = Date.now();
  pruneBuckets(now, windowMs);

  const existing = (localBuckets.get(bucketKey)?.timestamps || []).filter((ts) => now - ts < windowMs);
  if (existing.length >= maxHits) {
    localBuckets.set(bucketKey, { timestamps: existing, resetAt: now + windowMs, windowStart: existing[0] || now });
    return true;
  }
  existing.push(now);
  localBuckets.set(bucketKey, { timestamps: existing, resetAt: now + windowMs, windowStart: existing[0] });
  return false;
}

/**
 * Check distributed rate limit when Upstash REST env vars or Supabase RPC are available,
 * with bounded in-memory sliding-window fallback so requests never crash on cold start.
 */
export async function isRateLimited({ scope, key, windowMs, maxHits, adminClient = null }) {
  if (!key || !Number.isFinite(maxHits) || maxHits <= 0) return false;
  const bucketKey = `zyvra:rl:${scope}:${key}`;

  const redisUrl = (process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const redisToken = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (redisUrl && redisToken) {
    try {
      const ttlSeconds = Math.max(1, Math.ceil(windowMs / 1000));
      const res = await fetch(`${redisUrl}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${redisToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify([
          ['INCR', bucketKey],
          ['EXPIRE', bucketKey, ttlSeconds, 'NX']
        ])
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        const count = Number(data?.[0]?.result);
        if (Number.isFinite(count)) {
          return count > maxHits;
        }
      }
    } catch {
      // Fall back safely to local sliding window
    }
  }

  if (adminClient && typeof adminClient.rpc === 'function') {
    try {
      const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));
      const { data, error } = await adminClient.rpc('check_api_rate_limit', {
        p_bucket: bucketKey,
        p_window_seconds: windowSeconds,
        p_max_hits: maxHits
      });
      if (!error && typeof data === 'boolean') {
        return data;
      }
    } catch {
      // Optional RPC not provisioned; use bounded memory bucket
    }
  }

  return checkMemoryLimit(bucketKey, windowMs, maxHits);
}

/**
 * Reset in-memory rate limit buckets (intended strictly for isolated test suites).
 */
export function _resetLocalRateLimits() {
  localBuckets.clear();
}
