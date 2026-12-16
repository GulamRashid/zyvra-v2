import { randomInt } from 'node:crypto';
import { authenticateBearerUser, createApiResponder, rejectMethodNotAllowed } from './_authHandler.js';
import { parseRequestBody, sanitizeErrorMessage } from './_payment.js';
import { isRateLimited } from './_rateLimit.js';

const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_USER = 20;

export async function handleUpdateProfile(req, res) {
  if ((req?.method || 'POST').toUpperCase() !== 'POST') {
    return rejectMethodNotAllowed(req, res, ['POST']);
  }
  const respond = createApiResponder(req, res);

  try {
    const { user, adminClient } = await authenticateBearerUser(req, {
      missingTokenMessage: 'Please sign in to update your profile.',
      expiredMessage: 'Session is invalid or expired. Please sign in again.'
    });

    if (await isRateLimited({ scope: 'update_profile', key: user.id, windowMs: RATE_WINDOW_MS, maxHits: MAX_REQUESTS_PER_USER, adminClient })) {
      return respond(429, { error: 'Too many profile update requests. Please wait a moment.' });
    }

    const body = await parseRequestBody(req);

    // If request is purely to ensure or fetch a referral code
    if (body.ensure_referral_code) {
      const { data: prof } = await adminClient
        .from('profiles')
        .select('referral_code')
        .eq('id', user.id)
        .maybeSingle();

      if (prof?.referral_code && prof.referral_code.trim()) {
        return respond(200, {
          success: true,
          referral_code: prof.referral_code.trim().toUpperCase()
        });
      }

      const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
      let candidate = '';
      for (let attempt = 0; attempt < 25; attempt++) {
        candidate = 'ZYV';
        for (let i = 0; i < 3; i++) {
          candidate += chars.charAt(randomInt(0, chars.length));
        }
        const { data: existing } = await adminClient
          .from('profiles')
          .select('id')
          .eq('referral_code', candidate)
          .maybeSingle();
        if (!existing) break;
      }

      await adminClient
        .from('profiles')
        .update({ referral_code: candidate, updated_at: new Date().toISOString() })
        .eq('id', user.id);

      return respond(200, {
        success: true,
        referral_code: candidate
      });
    }

    // Validate and sanitize fields
    const updates = {};
    let metadataUpdates = null;

    if (body.full_name !== undefined) {
      const trimmedName = String(body.full_name || '').trim().slice(0, 100);
      if (trimmedName.length < 2) {
        return respond(400, { error: 'Name must be at least 2 characters long.' });
      }
      updates.full_name = trimmedName;
      metadataUpdates = metadataUpdates || {};
      metadataUpdates.full_name = trimmedName;
      metadataUpdates.name = trimmedName;
    }

    if (body.mobile !== undefined) {
      const cleanMobile = String(body.mobile || '').replace(/\D/g, '').slice(-10);
      if (cleanMobile.length > 0 && !/^[6-9]\d{9}$/.test(cleanMobile)) {
        return respond(400, { error: 'Please enter a valid 10-digit Indian mobile number.' });
      }
      const nextMobile = cleanMobile || null;
      const verifiedAuthPhone = String(user.phone || '').replace(/\D/g, '').slice(-10);
      updates.mobile = nextMobile;
      updates.mobile_verified = Boolean(nextMobile && verifiedAuthPhone && nextMobile === verifiedAuthPhone);
    }

    if (body.avatar_url !== undefined) {
      const avatar = String(body.avatar_url || '').trim().slice(0, 500);
      if (avatar && !/^(https?:\/\/|\/[^/])/i.test(avatar)) {
        return respond(400, { error: 'Avatar URL must be a valid http(s) or relative path.' });
      }
      updates.avatar_url = avatar || null;
      metadataUpdates = metadataUpdates || {};
      metadataUpdates.avatar_url = avatar || null;
    }

    if (Array.isArray(body.target_exams)) {
      updates.target_exams = body.target_exams.map((t) => String(t).trim()).filter(Boolean).slice(0, 10);
    }

    if (Object.keys(updates).length === 0) {
      return respond(400, { error: 'No profile fields provided to update.' });
    }

    updates.updated_at = new Date().toISOString();

    // Use service role admin client to bypass column level privilege restrictions
    const { data: updatedProfile, error: updateError } = await adminClient
      .from('profiles')
      .update(updates)
      .eq('id', user.id)
      .select('id, full_name, email, mobile, avatar_url, target_exams, role, updated_at')
      .single();

    if (updateError) {
      console.error('Profile update failed:', updateError.message);
      return respond(500, { error: 'Failed to save profile changes. Please try again.' });
    }

    // Keep auth.users raw_user_meta_data synchronized with profiles table
    if (metadataUpdates && adminClient.auth?.admin?.updateUserById) {
      try {
        await adminClient.auth.admin.updateUserById(user.id, {
          user_metadata: {
            ...(user.user_metadata || {}),
            ...metadataUpdates
          }
        });
      } catch (metaErr) {
        console.warn('Auth user_metadata sync warning:', metaErr?.message);
      }
    }

    return respond(200, {
      success: true,
      message: 'Profile updated successfully.',
      profile: updatedProfile
    });
  } catch (error) {
    if (!error?.statusCode || error.statusCode >= 500) {
      console.error('Unhandled profile update error:', error);
    }
    const sanitized = sanitizeErrorMessage(error, 'An unexpected error occurred while updating profile.');
    return respond(error?.statusCode || 500, { error: sanitized });
  }
}

export default async function handler(req, res) {
  return handleUpdateProfile(req, res);
}

export async function POST(req) {
  return handleUpdateProfile(req);
}
