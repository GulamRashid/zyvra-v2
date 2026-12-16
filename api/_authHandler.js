import { createClient } from '@supabase/supabase-js';
import { getBearerToken, getPaymentAdminClient, sendJson } from './_payment.js';

export function isWebStandardRequest(req, res) {
  return !res || (typeof req?.text === 'function' && typeof res?.end !== 'function');
}

export function createApiResponder(req, res, extraHeaders = {}) {
  const webStandard = isWebStandardRequest(req, res);
  return (status, payload) => {
    if (webStandard) {
      return new Response(JSON.stringify(payload), {
        status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          ...extraHeaders
        }
      });
    }
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (typeof res?.setHeader === 'function') res.setHeader(k, v);
    }
    return sendJson(res, status, payload);
  };
}

export function rejectMethodNotAllowed(req, res, allowedMethods = ['POST']) {
  const allowHeader = Array.isArray(allowedMethods) ? allowedMethods.join(', ') : String(allowedMethods || 'POST');
  if (isWebStandardRequest(req, res)) {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
      status: 405,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Allow: allowHeader
      }
    });
  }
  if (typeof res?.setHeader === 'function') res.setHeader('Allow', allowHeader);
  return sendJson(res, 405, { error: 'Method Not Allowed' });
}

export async function authenticateBearerUser(
  req,
  {
    missingTokenMessage = 'Authentication required.',
    expiredMessage = 'Session is invalid or expired.',
    requireAdminClient = true
  } = {}
) {
  const accessToken = getBearerToken(req);
  if (!accessToken) {
    const err = new Error(missingTokenMessage);
    err.statusCode = 401;
    throw err;
  }

  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey) {
    const err = new Error('Supabase configuration is missing.');
    err.statusCode = 500;
    throw err;
  }

  const client = createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } }
  });

  const { data: userData, error: userError } = await client.auth.getUser(accessToken);
  if (userError || !userData?.user) {
    const err = new Error(expiredMessage);
    err.statusCode = 401;
    throw err;
  }

  let adminClient = null;
  if (requireAdminClient) {
    adminClient = getPaymentAdminClient();
  } else {
    try {
      adminClient = getPaymentAdminClient();
    } catch {
      adminClient = null;
    }
  }

  return {
    accessToken,
    user: userData.user,
    userId: userData.user.id,
    client,
    adminClient
  };
}

export async function isAdminUser(adminClient, userId) {
  if (!adminClient || !userId) return false;
  const { data: profile, error } = await adminClient
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return ['admin', 'super_admin'].includes(String(profile?.role || '').toLowerCase());
}
