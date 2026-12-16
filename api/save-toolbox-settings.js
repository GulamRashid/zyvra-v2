import { authenticateBearerUser, createApiResponder, isAdminUser, rejectMethodNotAllowed } from './_authHandler.js';
import { parseRequestBody, sanitizeErrorMessage } from './_payment.js';
import { isRateLimited } from './_rateLimit.js';
import { handleNotesGithub } from './_notesGithub.js';

const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_USER = 20;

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

  const method = (req?.method || 'POST').toUpperCase();
  if (method !== 'POST') {
    return rejectMethodNotAllowed(req, res, ['POST']);
  }
  const respond = createApiResponder(req, res);

  try {
    const body = await parseRequestBody(req);
    if (body?.route === 'notes-github') {
      if (typeof res === 'undefined' && typeof globalThis.Request !== 'undefined') {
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

    const { userId, adminClient } = await authenticateBearerUser(req, {
      missingTokenMessage: 'Authentication required.',
      expiredMessage: 'Session expired. Please sign in again.'
    });

    if (await isRateLimited({ scope: 'save_toolbox_settings', key: userId, windowMs: RATE_WINDOW_MS, maxHits: MAX_REQUESTS_PER_USER, adminClient })) {
      return respond(429, { error: 'Too many settings updates. Please wait a moment.' });
    }

    const adminOk = await isAdminUser(adminClient, userId);
    if (!adminOk) {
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
    if (!err?.statusCode || err.statusCode >= 500) {
      console.error('save-toolbox-settings error:', err);
    }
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
