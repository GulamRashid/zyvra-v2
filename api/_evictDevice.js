import { createApiResponder, rejectMethodNotAllowed } from './_authHandler.js';
import { getPaymentAdminClient, parseRequestBody, sanitizeErrorMessage } from './_payment.js';
import { getClientIp, isRateLimited } from './_rateLimit.js';

const EVICT_WINDOW_MS = 15 * 60_000;
const EVICT_MAX_PER_IP = 8;
const EVICT_MAX_PER_EMAIL = 6;

export async function handleEvictDevice(req, res) {
  if ((req?.method || 'POST').toUpperCase() !== 'POST') {
    return rejectMethodNotAllowed(req, res, ['POST']);
  }
  const respond = createApiResponder(req, res, { 'Cache-Control': 'no-store' });

  try {
    const clientIp = getClientIp(req);
    let adminClient = null;
    try {
      adminClient = getPaymentAdminClient();
    } catch {
      adminClient = null;
    }

    if (await isRateLimited({ scope: 'evict_device_ip', key: `ip:${clientIp}`, windowMs: EVICT_WINDOW_MS, maxHits: EVICT_MAX_PER_IP, adminClient })) {
      return respond(429, { success: false, error: 'Too many device reset attempts. Please try again in 15 minutes.' });
    }

    const body = await parseRequestBody(req);
    const cleanEmail = String(body?.email || '').trim().toLowerCase();
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!cleanEmail || !password || cleanEmail.length > 254 || password.length > 512) {
      return respond(400, { success: false, error: 'Valid email and password are required.' });
    }

    if (await isRateLimited({ scope: 'evict_device_email', key: `em:${cleanEmail}`, windowMs: EVICT_WINDOW_MS, maxHits: EVICT_MAX_PER_EMAIL, adminClient })) {
      return respond(429, { success: false, error: 'Too many attempts for this account. Please wait 15 minutes.' });
    }

    if (!adminClient) {
      return respond(500, { success: false, error: 'Server configuration is missing.' });
    }

    const { data, error } = await adminClient.rpc('evict_oldest_device_session', {
      p_email: cleanEmail,
      p_password: password
    });

    if (error) {
      console.error('evict_oldest_device_session RPC error:', error.message);
      return respond(400, { success: false, error: 'Unable to sign out prior device.' });
    }

    if (!data?.success) {
      return respond(401, { success: false, error: data?.error || 'Invalid email or password.' });
    }

    return respond(200, {
      success: true,
      message: data.message || 'Oldest device session was successfully terminated.'
    });
  } catch (err) {
    console.error('evict-device error:', err);
    return respond(err?.statusCode || 500, {
      success: false,
      error: sanitizeErrorMessage(err, 'Unable to reset active device session.')
    });
  }
}
