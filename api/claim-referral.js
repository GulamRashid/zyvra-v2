import { authenticateBearerUser, createApiResponder, rejectMethodNotAllowed } from './_authHandler.js';
import { parseRequestBody, sanitizeErrorMessage } from './_payment.js';
import { isRateLimited } from './_rateLimit.js';

const REFERRAL_RATE_WINDOW_MS = 15 * 60_000;
const REFERRAL_RATE_MAX = 10;
export const REFERRAL_CODE_REGEX = /^[A-Z0-9_-]{3,20}$/;

export async function handleClaimReferral(req, res) {
  if ((req?.method || 'POST').toUpperCase() !== 'POST') {
    return rejectMethodNotAllowed(req, res, ['POST']);
  }
  const respond = createApiResponder(req, res);

  try {
    const { user, client, adminClient } = await authenticateBearerUser(req, {
      missingTokenMessage: 'Authentication required to claim referral.',
      expiredMessage: 'Session is invalid or expired.'
    });

    if (await isRateLimited({ scope: 'referral', key: user.id, windowMs: REFERRAL_RATE_WINDOW_MS, maxHits: REFERRAL_RATE_MAX, adminClient })) {
      return respond(429, { success: false, error: 'Too many referral attempts. Please try again later.' });
    }
    const body = await parseRequestBody(req);
    const cleanCode = String(body.referral_code || '').trim().toUpperCase();

    if (!cleanCode || !REFERRAL_CODE_REGEX.test(cleanCode)) {
      return respond(400, { success: false, error: 'A valid alphanumeric referral code is required.' });
    }

    // 1. Authoritative atomic claim_referral_code RPC (never fall back to non-atomic wallet read-modify-write)
    const rpcRes = await client.rpc('claim_referral_code', { p_ref_code: cleanCode });
    if (!rpcRes.error && rpcRes.data) {
      return respond(rpcRes.data.success ? 200 : 400, rpcRes.data);
    }

    if (rpcRes.error) {
      console.error('claim_referral_code RPC failed:', rpcRes.error.message || rpcRes.error);
      return respond(503, {
        success: false,
        retryable: true,
        error: 'Referral service is temporarily unavailable. Please try again shortly.'
      });
    }

    return respond(400, {
      success: false,
      error: 'Unable to apply referral code.'
    });
  } catch (error) {
    if (!error?.statusCode || error.statusCode >= 500) {
      console.error('Unhandled claim-referral error:', error);
    }
    const sanitized = sanitizeErrorMessage(error, 'An unexpected error occurred while processing referral.');
    return respond(error?.statusCode || 500, { success: false, error: sanitized });
  }
}

export default async function handler(req, res) {
  return handleClaimReferral(req, res);
}

export async function POST(req) {
  return handleClaimReferral(req);
}
