import { createClient } from '@supabase/supabase-js';
import { getBearerToken, getPaymentAdminClient, parseRequestBody, sanitizeErrorMessage, sendJson } from './_payment.js';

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
    const body = await parseRequestBody(req);
    const cost = Math.round(Number(body?.cost) || 0);
    const source = String(body?.source || 'tool_unlock').trim().slice(0, 50);
    const description = String(body?.description || 'Tool unlock').trim().slice(0, 200);

    if (cost <= 0 || cost > 10000) {
      return respond(400, { error: 'Invalid coin amount.' });
    }

    const adminClient = getPaymentAdminClient();

    const { data: wallet, error: walletErr } = await adminClient
      .from('coin_wallets')
      .select('balance')
      .eq('user_id', userId)
      .maybeSingle();

    if (walletErr) throw walletErr;

    const currentBalance = Number(wallet?.balance) || 0;
    if (currentBalance < cost) {
      return respond(400, { error: 'Insufficient coins.' });
    }

    const nextBalance = Math.max(0, currentBalance - cost);
    const now = new Date().toISOString();

    const { error: updateErr } = await adminClient
      .from('coin_wallets')
      .upsert({ user_id: userId, balance: nextBalance, updated_at: now }, { onConflict: 'user_id' });

    if (updateErr) throw updateErr;

    const { error: txErr } = await adminClient.from('coin_transactions').insert({
      user_id: userId,
      amount: -cost,
      transaction_type: 'debit',
      description,
      source
    });
    if (txErr) {
      console.warn('coin_transactions insert warning:', txErr.message);
    }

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
