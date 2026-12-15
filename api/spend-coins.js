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
    const source = String(body?.source || '').trim().slice(0, 50);
    const toolId = String(body?.toolId || body?.tool_id || '').trim().toLowerCase().slice(0, 80);
    const mode = String(body?.mode || '24h').trim().toLowerCase();

    if (!['tool_unlock', 'ai_tutor'].includes(source)) {
      return respond(400, { error: 'Unsupported coin spend source.' });
    }

    let authoritativeCost = 0;
    let authoritativeReason = '';
    let authoritativeRef = '';

    if (source === 'tool_unlock') {
      if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(toolId)) {
        return respond(400, { error: 'A valid toolId is required to unlock tools with coins.' });
      }
      if (!['24h', 'per_use'].includes(mode)) {
        return respond(400, { error: 'Invalid coin unlock mode.' });
      }

      const { data: pricingRow, error: pricingErr } = await adminClient
        .from('platform_settings')
        .select('setting_value, value')
        .or('setting_key.eq.toolbox_pricing,key.eq.toolbox_pricing')
        .maybeSingle();

      if (pricingErr) throw pricingErr;
      let pricingCfg = pricingRow?.setting_value ?? pricingRow?.value ?? {};
      if (typeof pricingCfg === 'string') {
        try { pricingCfg = JSON.parse(pricingCfg); } catch { pricingCfg = {}; }
      }

      const coinUnlock = pricingCfg?.tools?.[toolId]?.coinUnlock;
      if (!coinUnlock || coinUnlock.enabled !== true) {
        return respond(403, { error: 'Coin unlock is not enabled for this tool.' });
      }
      const allowedMode = ['24h', 'per_use', 'both'].includes(coinUnlock.mode) ? coinUnlock.mode : '24h';
      if (allowedMode !== 'both' && allowedMode !== mode) {
        return respond(403, { error: `The ${mode} coin unlock mode is not enabled for this tool.` });
      }

      const rawCost = mode === 'per_use'
        ? (coinUnlock.coinsPerUse ?? 3)
        : (coinUnlock.coins24h ?? 10);
      authoritativeCost = Math.max(1, Math.min(10000, Math.round(Number(rawCost) || (mode === 'per_use' ? 3 : 10))));
      authoritativeRef = `${toolId}:${mode}`;
      authoritativeReason = String(body?.description || '').trim().slice(0, 200)
        || (mode === 'per_use' ? `Used ${toolId} (Per-Use)` : `Unlocked ${toolId} (24h Pass)`);
    } else if (source === 'ai_tutor') {
      const { data: aiRow, error: aiErr } = await adminClient
        .from('platform_settings')
        .select('setting_value, value')
        .or('setting_key.eq.ai_tutor_config,key.eq.ai_tutor_config')
        .maybeSingle();
      if (aiErr) throw aiErr;
      let aiCfg = aiRow?.setting_value ?? aiRow?.value ?? {};
      if (typeof aiCfg === 'string') {
        try { aiCfg = JSON.parse(aiCfg); } catch { aiCfg = {}; }
      }
      if (aiCfg.enabled === false) {
        return respond(503, { error: 'Zyvra AI Guru is currently disabled.' });
      }
      authoritativeCost = Math.max(1, Math.min(10000, Math.round(Number(aiCfg.coinsPerQuestion) || 2)));
      authoritativeRef = 'ai_tutor';
      authoritativeReason = 'Zyvra AI Guru doubt query';
    }

    const { data: rpcData, error: rpcErr } = await adminClient.rpc('spend_coins_atomic', {
      p_user_id: userId,
      p_cost: authoritativeCost,
      p_reason: authoritativeReason,
      p_reference_id: authoritativeRef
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
