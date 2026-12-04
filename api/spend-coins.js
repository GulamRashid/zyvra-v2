import { createClient } from '@supabase/supabase-js';
import { getBearerToken, getPaymentAdminClient, parseRequestBody, sanitizeErrorMessage, sendJson } from './_payment.js';
import { isRateLimited } from './_rateLimit.js';

const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_USER = 20;

export async function handleSpendCoins(req, res) {
  const isWebStandard = typeof res === 'undefined' || typeof res?.status !== 'function';
  const respond = (status, payload) => {
    if (isWebStandard) {
      return new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });
    }
    sendJson(res, status, payload);
  };

  const method = req?.method || 'POST';
  if (method !== 'POST') {
    if (isWebStandard) {
      return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
        status: 405,
        headers: { 'Content-Type': 'application/json', Allow: 'POST' }
      });
    }
    if (typeof res?.setHeader === 'function') res.setHeader('Allow', 'POST');
    return respond(405, { error: 'Method Not Allowed' });
  }

  try {
    const accessToken = getBearerToken(req);
    if (!accessToken) {
      return respond(401, { error: 'Please sign in to use coins.' });
    }

    const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
    const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
    if (!url || !anonKey) {
      return respond(500, { error: 'Supabase configuration is missing.' });
    }

    const client = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } }
    });

    const { data: userData, error: userError } = await client.auth.getUser(accessToken);
    if (userError || !userData?.user) {
      return respond(401, { error: 'Session expired. Please sign in again.' });
    }

    const userId = userData.user.id;
    const adminClient = getPaymentAdminClient();

    if (await isRateLimited({ scope: 'spend_coins', key: userId, windowMs: RATE_WINDOW_MS, maxHits: MAX_REQUESTS_PER_USER, adminClient })) {
      return respond(429, { error: 'Too many coin requests. Please wait a moment.' });
    }

    const body = await parseRequestBody(req);
    const cost = Math.round(Number(body?.cost) || 0);
    const source = String(body?.source || 'tool_unlock').trim().slice(0, 50);
    const description = String(body?.description || 'Tool unlock').trim().slice(0, 200);
    const referenceId = String(body?.referenceId || body?.reference_id || source).trim().slice(0, 120);

    if (cost <= 0 || cost > 10000) {
      return respond(400, { error: 'Invalid coin amount.' });
    }

    const { data: rpcData, error: rpcErr } = await adminClient.rpc('spend_coins_atomic', {
      p_user_id: userId,
      p_cost: cost,
      p_reason: description,
      p_reference_id: referenceId
    });

    if (rpcErr) throw rpcErr;

    const result = Array.isArray(rpcData) ? rpcData[0] : rpcData;
    if (!result?.success) {
      return respond(400, { error: result?.error || 'Insufficient coins.' });
    }

    const nextBalance = Math.max(0, Number(result.next_balance) || 0);
    return respond(200, { success: true, nextBalance });
  } catch (err) {
    console.error('spend-coins error:', err);
    return respond(err?.statusCode || 500, {
      error: sanitizeErrorMessage(err, 'Unable to process coin transaction.')
    });
  }
}

export default handleSpendCoins;

export async function POST(request) {
  return handleSpendCoins(request);
}
