import { createClient } from '@supabase/supabase-js';
import { getBearerToken, getPaymentAdminClient, parseRequestBody, sanitizeErrorMessage, sendJson } from './_payment.js';
import { getClientIp, isRateLimited } from './_rateLimit.js';

const RATE_WINDOW_MS = 60_000;
const MAX_LIST_REQUESTS_PER_USER = 20;
const MAX_SOLUTION_REQUESTS_PER_USER = 45;
const MAX_REQUESTS_PER_IP = 60;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handlePracticeQuestions(req, res) {
  const isWebStandard = typeof res === 'undefined' || typeof res?.status !== 'function';
  const respond = (status, payload) => {
    if (isWebStandard) {
      return new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    }
    if (typeof res?.setHeader === 'function') res.setHeader('Cache-Control', 'no-store');
    sendJson(res, status, payload);
  };

  if ((req?.method || 'POST') !== 'POST') {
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
      return respond(401, { error: 'Please sign in to access practice questions.' });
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
    const clientIp = getClientIp(req);
    const adminClient = getPaymentAdminClient();

    if (await isRateLimited({ scope: 'practice_ip', key: `ip:${clientIp}`, windowMs: RATE_WINDOW_MS, maxHits: MAX_REQUESTS_PER_IP, adminClient })) {
      return respond(429, { error: 'Too many practice requests from this network. Please slow down.' });
    }

    const body = await parseRequestBody(req);
    const action = String(body?.action || 'list').trim().toLowerCase();

    if (action === 'solution') {
      const questionId = String(body?.questionId || body?.question_id || '').trim();
      if (!UUID_REGEX.test(questionId)) {
        return respond(400, { error: 'Valid questionId is required.' });
      }
      if (await isRateLimited({ scope: 'practice_solution', key: userId, windowMs: RATE_WINDOW_MS, maxHits: MAX_SOLUTION_REQUESTS_PER_USER, adminClient })) {
        return respond(429, { error: 'Too many solution requests. Please wait a moment.' });
      }
      const { data, error } = await client.rpc('get_practice_question_solution', { p_question_id: questionId });
      if (error) throw error;
      return respond(200, data || { allowed: false });
    }

    const chapterId = String(body?.chapterId || body?.chapter_id || '').trim();
    if (!UUID_REGEX.test(chapterId)) {
      return respond(400, { error: 'Valid chapterId is required.' });
    }
    if (await isRateLimited({ scope: 'practice_list', key: userId, windowMs: RATE_WINDOW_MS, maxHits: MAX_LIST_REQUESTS_PER_USER, adminClient })) {
      return respond(429, { error: 'Too many chapter practice loads. Please wait a moment.' });
    }

    const { data, error } = await client.rpc('get_practice_questions', { p_chapter_id: chapterId });
    if (error) throw error;
    return respond(200, data || { questions: [] });
  } catch (err) {
    console.error('practice-questions error:', err);
    return respond(err?.statusCode || 500, {
      error: sanitizeErrorMessage(err, 'Unable to load practice questions.')
    });
  }
}

export default handlePracticeQuestions;

export async function POST(request) {
  return handlePracticeQuestions(request);
}
