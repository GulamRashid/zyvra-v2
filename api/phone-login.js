import { createHmac } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { createApiResponder, rejectMethodNotAllowed } from './_authHandler.js';
import { handleEvictDevice } from './_evictDevice.js';
import { getPaymentAdminClient, parseRequestBody, sanitizeErrorMessage } from './_payment.js';
import { getClientIp, isRateLimited } from './_rateLimit.js';

const PHONE_RATE_WINDOW_MS = 15 * 60_000;
const PHONE_RATE_MAX = 10;

function isDeviceLimitError(err) {
  const msg = String(err?.message || '');
  return /two devices|already signed in|device limit/i.test(msg);
}

export function derivePhoneAuthPassword(secret, cleanMobile) {
  return createHmac('sha256', secret)
    .update(`zyvra_phone_${cleanMobile}`)
    .digest('hex');
}

export async function handlePhoneLogin(req, res) {
  const reqUrl = typeof req?.url === 'string' ? req.url : '';
  const queryAction = typeof req?.query?.action === 'string' ? req.query.action : '';
  if (queryAction === 'evict' || reqUrl.includes('evict-device') || reqUrl.includes('action=evict')) {
    return handleEvictDevice(req, res);
  }

  const method = (req?.method || 'POST').toUpperCase();
  if (method !== 'POST') {
    return rejectMethodNotAllowed(req, res, ['POST']);
  }
  const respond = createApiResponder(req, res);

  try {
    const body = await parseRequestBody(req);
    const idToken = String(body.idToken || '').trim();
    const providedMobile = String(body.mobile || '').replace(/\D/g, '').slice(-10);
    const clientIp = getClientIp(req);
    let rateAdminClient = null;
    try {
      rateAdminClient = getPaymentAdminClient();
    } catch { /* fallback cleanly when service-role env is absent in isolated unit tests */ }

    if (
      await isRateLimited({ scope: 'phone', key: `ip:${clientIp}`, windowMs: PHONE_RATE_WINDOW_MS, maxHits: PHONE_RATE_MAX, adminClient: rateAdminClient }) ||
      (providedMobile && await isRateLimited({ scope: 'phone', key: `mob:${providedMobile}`, windowMs: PHONE_RATE_WINDOW_MS, maxHits: PHONE_RATE_MAX, adminClient: rateAdminClient }))
    ) {
      return respond(429, { error: 'Too many login attempts. Please try again in 15 minutes.' });
    }

    if (!idToken) {
      return respond(400, { error: 'Phone verification token is required.' });
    }

    // Authoritative Google token verification
    const apiKey = (process.env.FIREBASE_WEB_API_KEY || process.env.VITE_FIREBASE_API_KEY || '').trim();
    if (!apiKey) {
      return respond(500, { error: 'Firebase phone verification is not configured on the server.' });
    }
    const googleRes = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken })
    });

    const googleData = await googleRes.json().catch(() => null);
    const googleUser = googleData?.users?.[0];

    if (!googleRes.ok || !googleUser?.phoneNumber) {
      return respond(401, { error: 'Phone verification failed or expired. Please request a new OTP.' });
    }

    const verifiedPhone = googleUser.phoneNumber; // e.g. "+919876543210"
    const cleanMobile = verifiedPhone.replace(/\D/g, '').slice(-10);

    if (providedMobile && cleanMobile !== providedMobile) {
      return respond(400, { error: 'Phone number mismatch.' });
    }

    const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
    const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
    const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

    if (!url || !anonKey || !serviceRoleKey) {
      return respond(500, { error: 'Supabase server configuration is missing.' });
    }

    const supabaseAdmin = getPaymentAdminClient();
    const supabaseAnon = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });

    const syntheticEmail = `phone_91${cleanMobile}@phone.zyvra.me`;
    const primarySecret = (process.env.PHONE_AUTH_SECRET || process.env.PHONE_AUTH_PEPPER || serviceRoleKey).trim();
    const deterministicPassword = derivePhoneAuthPassword(primarySecret, cleanMobile);

    // Attempt sign-in with primary phone auth secret first
    const { data: signInData, error: signInError } = await supabaseAnon.auth.signInWithPassword({
      email: syntheticEmail,
      password: deterministicPassword
    });

    if (isDeviceLimitError(signInError)) {
      return respond(409, {
        code: 'DEVICE_LIMIT_REACHED',
        error: 'This account is already signed in on two devices. Sign out from another device first.'
      });
    }

    let session = signInData?.session || null;

    // Seamless key-rotation migration: if dedicated PHONE_AUTH_SECRET failed, verify legacy service-role secret once and upgrade user password
    if (!session && primarySecret !== serviceRoleKey) {
      const legacyPassword = derivePhoneAuthPassword(serviceRoleKey, cleanMobile);
      const { data: legacySignIn, error: legacySignInError } = await supabaseAnon.auth.signInWithPassword({
        email: syntheticEmail,
        password: legacyPassword
      });
      if (isDeviceLimitError(legacySignInError)) {
        return respond(409, {
          code: 'DEVICE_LIMIT_REACHED',
          error: 'This account is already signed in on two devices. Sign out from another device first.'
        });
      }
      if (legacySignIn?.session?.user?.id) {
        const { error: migrateErr } = await supabaseAdmin.auth.admin.updateUserById(legacySignIn.session.user.id, {
          password: deterministicPassword
        });
        if (!migrateErr) {
          const { data: refreshedSignIn } = await supabaseAnon.auth.signInWithPassword({
            email: syntheticEmail,
            password: deterministicPassword
          });
          session = refreshedSignIn?.session || legacySignIn.session;
        } else {
          session = legacySignIn.session;
        }
      }
    }

    let isNewUser = false;

    if (!session) {
      // User doesn't exist yet, create with pre-confirmed status
      const { data: createData, error: createError } = await supabaseAdmin.auth.admin.createUser({
        email: syntheticEmail,
        password: deterministicPassword,
        email_confirm: true,
        phone: verifiedPhone,
        phone_confirm: true,
        user_metadata: {
          full_name: `Student ${cleanMobile.slice(-4)}`,
          mobile: cleanMobile,
          auth_provider: 'phone_otp'
        }
      });

      if (createError) {
        if (createError.message?.toLowerCase().includes('already registered')) {
          return respond(409, { error: 'This mobile number is already registered with different credentials. Please sign in with your existing method.' });
        }
        console.error('User creation failed:', createError);
        return respond(500, { error: 'Unable to initialize student account.' });
      }

      isNewUser = true;
      const userId = createData?.user?.id;

      if (userId) {
        // Ensure profile row
        const { error: profileErr } = await supabaseAdmin.from('profiles').upsert({
          id: userId,
          email: syntheticEmail,
          mobile: cleanMobile,
          full_name: `Student ${cleanMobile.slice(-4)}`,
          mobile_verified: true,
          updated_at: new Date().toISOString()
        }, { onConflict: 'id' });
        if (profileErr) console.error('Phone login profile upsert failed:', profileErr);

        // Ensure wallet (only if not already exists to prevent resetting student balance)
        const { data: existingWallet } = await supabaseAdmin
          .from('coin_wallets')
          .select('id')
          .eq('user_id', userId)
          .maybeSingle();

        if (!existingWallet) {
          const { error: walletErr } = await supabaseAdmin.from('coin_wallets').insert({
            user_id: userId,
            balance: 0,
            updated_at: new Date().toISOString()
          });
          if (walletErr) console.error('Phone login wallet insert failed:', walletErr);
        }
      }

      // Sign in now that user is created
      const { data: nextSignIn, error: nextSignInError } = await supabaseAnon.auth.signInWithPassword({
        email: syntheticEmail,
        password: deterministicPassword
      });

      if (nextSignInError || !nextSignIn?.session) {
        console.error('Next sign in error:', nextSignInError);
        return respond(500, { error: 'Account created, but sign in failed. Please try again.' });
      }

      session = nextSignIn.session;
    }

    // Ensure mobile is set on profiles table
    if (session?.user?.id) {
      await supabaseAdmin.from('profiles').update({
        mobile: cleanMobile,
        mobile_verified: true,
        updated_at: new Date().toISOString()
      }).eq('id', session.user.id);
    }

    return respond(200, {
      success: true,
      session,
      isNewUser,
      mobile: cleanMobile
    });
  } catch (error) {
    if (!error?.statusCode || error.statusCode >= 500) {
      console.error('Unhandled phone login error:', error);
    }
    const sanitized = sanitizeErrorMessage(error, 'An unexpected error occurred during phone verification.');
    return respond(error?.statusCode || 500, { error: sanitized });
  }
}

export default async function handler(req, res) {
  return handlePhoneLogin(req, res);
}

export async function POST(req) {
  return handlePhoneLogin(req);
}
