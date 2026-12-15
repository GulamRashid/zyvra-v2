import { createClient } from '@supabase/supabase-js';
import { getBearerToken, getPaymentAdminClient, parseRequestBody, sanitizeErrorMessage, sendJson } from './_payment.js';
import { isRateLimited } from './_rateLimit.js';
import { handleNotesGithub } from './_notesGithub.js';

const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_USER = 20;

const ADMIN_ROLES = new Set(['admin', 'super_admin']);

async function upsertSettingCleanly(adminClient, settingKey, payload, userId, now) {
  const { data: existingRows, error: lookupError } = await adminClient
    .from('platform_settings')
    .select('setting_key, key')
    .or(`setting_key.eq.${settingKey},key.eq.${settingKey}`);

  if (lookupError) throw lookupError;

  if (existingRows && existingRows.length > 0) {
    // Prefer the row whose primary key already matches settingKey
    const primaryRow = existingRows.find((r) => r.setting_key === settingKey) || existingRows[0];

    // Remove any duplicate stale rows so .find() / .maybeSingle() never reads stale data
    const staleKeys = existingRows
      .map((r) => r.setting_key)
      .filter((k) => k && k !== primaryRow.setting_key);

    if (staleKeys.length > 0) {
      await adminClient.from('platform_settings').delete().in('setting_key', staleKeys);
    }

    const { error: updateError } = await adminClient
      .from('platform_settings')
      .update({
        key: settingKey,
        setting_value: payload,
        value: payload,
        updated_at: now,
        updated_by: userId
      })
      .eq('setting_key', primaryRow.setting_key);

    if (updateError) throw updateError;
    return;
  }

  const { error: insertError } = await adminClient
    .from('platform_settings')
    .insert({
      setting_key: settingKey,
      key: settingKey,
      setting_value: payload,
      value: payload,
      updated_at: now,
      updated_by: userId
    });

  if (insertError) throw insertError;
}

function isNotesGithubRequest(req) {
  const url = typeof req?.url === 'string' ? req.url : '';
  const routeParam = typeof req?.query?.route === 'string' ? req.query.route : '';
  return routeParam === 'notes-github' || url.includes('notes-github') || url.includes('route=notes-github');
}

export async function handleSaveToolboxSettings(req, res) {
  if (isNotesGithubRequest(req)) {
    return handleNotesGithub(req, res);
  }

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
    const body = await parseRequestBody(req);
    if (body?.route === 'notes-github') {
      if (isWebStandard && typeof globalThis.Request !== 'undefined') {
        const cloned = new globalThis.Request(req.url, {
          method: req.method,
          headers: req.headers,
          body: JSON.stringify(body)
        });
        return handleNotesGithub(cloned);
      }
      req.body = body;
      return handleNotesGithub(req, res);
    }

    const accessToken = getBearerToken(req);
    if (!accessToken) {
      return respond(401, { error: 'Authentication required.' });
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

    if (await isRateLimited({ scope: 'save_toolbox_settings', key: userId, windowMs: RATE_WINDOW_MS, maxHits: MAX_REQUESTS_PER_USER, adminClient })) {
      return respond(429, { error: 'Too many settings updates. Please wait a moment.' });
    }

    const { data: profile, error: profError } = await adminClient
      .from('profiles')
      .select('role')
      .eq('id', userId)
      .maybeSingle();

    if (profError) throw profError;
    const role = String(profile?.role || '').toLowerCase();
    if (!ADMIN_ROLES.has(role)) {
      return respond(403, { error: 'Admin privileges required to update toolbox settings.' });
    }

    const { study_toolbox_config: toolsConfig, toolbox_pricing: pricingConfig } = body || {};

    if (!Array.isArray(toolsConfig) || !pricingConfig || typeof pricingConfig !== 'object') {
      return respond(400, { error: 'Invalid toolbox settings payload.' });
    }

    const now = new Date().toISOString();
    await upsertSettingCleanly(adminClient, 'study_toolbox_config', toolsConfig, userId, now);
    await upsertSettingCleanly(adminClient, 'toolbox_pricing', pricingConfig, userId, now);

    return respond(200, { success: true, updated_at: now, tools_count: toolsConfig.length });
  } catch (err) {
    console.error('save-toolbox-settings error:', err);
    return respond(err?.statusCode || 500, {
      error: sanitizeErrorMessage(err, 'Unable to save toolbox settings.')
    });
  }
}

export default handleSaveToolboxSettings;

export async function GET(request) {
  if (isNotesGithubRequest(request)) {
    return handleNotesGithub(request);
  }
  return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
    status: 405,
    headers: { 'Content-Type': 'application/json', Allow: 'POST' }
  });
}

export async function POST(request) {
  return handleSaveToolboxSettings(request);
}
