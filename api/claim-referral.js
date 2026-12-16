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

    // 1. Try claim_referral_code RPC via authenticated client first
    const rpcRes = await client.rpc('claim_referral_code', { p_ref_code: cleanCode });
    if (!rpcRes.error && rpcRes.data) {
      return respond(rpcRes.data.success ? 200 : 400, rpcRes.data);
    }

    // 2. Server-side strict exact-match fallback using admin client
    const { data: referrer } = await adminClient
      .from('profiles')
      .select('id, referral_code')
      .eq('referral_code', cleanCode)
      .maybeSingle();

    if (!referrer) {
      return respond(404, { success: false, error: 'Referral code not found.' });
    }

    if (referrer.id === user.id) {
      return respond(400, { success: false, error: 'You cannot refer yourself.' });
    }

    // Check if already claimed
    const { data: existingClaim } = await adminClient
      .from('referrals')
      .select('id')
      .eq('referred_id', user.id)
      .maybeSingle();

    if (existingClaim) {
      return respond(400, { success: false, already_referred: true, error: 'Referral already claimed.' });
    }

    let referrerCoins = 50;
    let referredCoins = 20;

    try {
      const { data: settingData } = await adminClient
        .from('platform_settings')
        .select('value, setting_value')
        .or('key.eq.referral_program_config,setting_key.eq.referral_program_config')
        .limit(1)
        .maybeSingle();

      const config = settingData?.setting_value || settingData?.value;
      if (config && typeof config === 'object') {
        if (config.referral_enabled === false) {
          return respond(400, { success: false, error: 'Referral program is currently paused.' });
        }
        if (typeof config.referrer_reward_coins === 'number' && config.referrer_reward_coins > 0) {
          referrerCoins = Number(config.referrer_reward_coins);
        }
        if (typeof config.referred_reward_coins === 'number' && config.referred_reward_coins > 0) {
          referredCoins = Number(config.referred_reward_coins);
        }
      }
    } catch (confErr) {
      console.warn('Could not read referral settings, using defaults (50/20):', confErr);
    }

    // Insert referral record
    const { error: insertErr } = await adminClient
      .from('referrals')
      .insert({
        referrer_id: referrer.id,
        referred_id: user.id,
        referrer_coins_awarded: referrerCoins,
        referred_coins_awarded: referredCoins
      });

    if (insertErr) {
      if (insertErr.code === '23505') {
        return respond(400, { success: false, already_referred: true, error: 'Referral already claimed.' });
      }
      throw insertErr;
    }

    // Credit referrer
    const { data: refWallet } = await adminClient
      .from('coin_wallets')
      .select('balance')
      .eq('user_id', referrer.id)
      .maybeSingle();

    const newRefBal = (Number(refWallet?.balance) || 0) + referrerCoins;
    await adminClient
      .from('coin_wallets')
      .upsert({ user_id: referrer.id, balance: newRefBal, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });

    try {
      await adminClient.from('coin_ledger').insert({
        user_id: referrer.id,
        amount: referrerCoins,
        tx_type: 'credit',
        source: 'referral_bonus',
        reason: 'Referral reward: invited a student',
        reference_id: String(user.id),
        balance_after: newRefBal
      });
    } catch {}

    try {
      await adminClient.from('coin_transactions').insert({
        user_id: referrer.id,
        amount: referrerCoins,
        transaction_type: 'credit',
        reason: 'Referral reward: invited a student',
        description: 'Referral bonus for inviting a student'
      });
    } catch {}

    // Credit referred student
    const { data: myWallet } = await adminClient
      .from('coin_wallets')
      .select('balance')
      .eq('user_id', user.id)
      .maybeSingle();

    const newMyBal = (Number(myWallet?.balance) || 0) + referredCoins;
    await adminClient
      .from('coin_wallets')
      .upsert({ user_id: user.id, balance: newMyBal, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });

    try {
      await adminClient.from('coin_ledger').insert({
        user_id: user.id,
        amount: referredCoins,
        tx_type: 'credit',
        source: 'referral_bonus',
        reason: 'Referral bonus: joined with invite code',
        reference_id: String(referrer.id),
        balance_after: newMyBal
      });
    } catch {}

    try {
      await adminClient.from('coin_transactions').insert({
        user_id: user.id,
        amount: referredCoins,
        transaction_type: 'credit',
        reason: 'Referral bonus: joined with invite code',
        description: `Welcome bonus for using referral code ${cleanCode}`
      });
    } catch {}

    return respond(200, {
      success: true,
      referrer_coins: referrerCoins,
      referred_coins: referredCoins,
      message: 'Referral bonus credited successfully.'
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
