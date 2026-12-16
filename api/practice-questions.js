import { authenticateBearerUser, createApiResponder, rejectMethodNotAllowed } from './_authHandler.js';
import { parseRequestBody, sanitizeErrorMessage } from './_payment.js';
import { getClientIp, isRateLimited } from './_rateLimit.js';

const RATE_WINDOW_MS = 60_000;
const MAX_LIST_REQUESTS_PER_USER = 20;
const MAX_REQUESTS_PER_IP = 60;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handlePracticeQuestions(req, res) {
  if ((req?.method || 'POST').toUpperCase() !== 'POST') {
    return rejectMethodNotAllowed(req, res, ['POST']);
  }
  const respond = createApiResponder(req, res, { 'Cache-Control': 'no-store' });

  try {
    const { userId, client, adminClient } = await authenticateBearerUser(req, {
      missingTokenMessage: 'Please sign in to access practice questions.',
      expiredMessage: 'Session expired. Please sign in again.'
    });

    const clientIp = getClientIp(req);
    if (await isRateLimited({ scope: 'practice_ip', key: `ip:${clientIp}`, windowMs: RATE_WINDOW_MS, maxHits: MAX_REQUESTS_PER_IP, adminClient })) {
      return respond(429, { error: 'Too many practice requests from this network. Please slow down.' });
    }

    const body = await parseRequestBody(req);
    const action = String(body?.action || 'list').trim().toLowerCase();

    if (action === 'solution') {
      return respond(410, {
        allowed: false,
        error: 'Direct question solution lookup is disabled. Solutions are available after submitting the test.'
      });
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
    if (!err?.statusCode || err.statusCode >= 500) {
      console.error('practice-questions error:', err);
    }
    return respond(err?.statusCode || 500, {
      error: sanitizeErrorMessage(err, 'Unable to load practice questions.')
    });
  }
}

export default handlePracticeQuestions;

export async function POST(request) {
  return handlePracticeQuestions(request);
}
