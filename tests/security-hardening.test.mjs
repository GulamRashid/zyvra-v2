import test from 'node:test';
import assert from 'node:assert/strict';
import { handleEvictDevice } from '../api/_evictDevice.js';
import { REFERRAL_CODE_REGEX, handleClaimReferral } from '../api/claim-referral.js';
import { isSafeRemoteNoteUrl } from '../api/_notesGithub.js';
import { handlePracticeQuestions } from '../api/practice-questions.js';
import { handleSupportChat } from '../api/support-chat.js';
import { handleUpdateProfile } from '../api/update-profile.js';

function createMockResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(key, value) {
      this.headers[key] = value;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

test('handleEvictDevice rejects non-POST methods (405) and malformed payloads (400)', async () => {
  const getRes = await handleEvictDevice(
    new Request('https://www.zyvra.me/api/evict-device', { method: 'GET' })
  );
  assert.equal(getRes.status, 405);

  const mockRes = createMockResponse();
  await handleEvictDevice(
    {
      method: 'POST',
      headers: { 'x-forwarded-for': '203.0.113.10' },
      body: { email: 'student@example.com', password: '' }
    },
    mockRes
  );
  assert.equal(mockRes.statusCode, 400);
  assert.equal(mockRes.body?.success, false);
});

test('handleEvictDevice enforces IP rate limiting after 8 attempts in window', async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    for (let i = 0; i < 8; i += 1) {
      const res = createMockResponse();
      await handleEvictDevice(
        {
          method: 'POST',
          headers: { 'x-forwarded-for': '198.51.100.77' },
          body: { email: '', password: '' }
        },
        res
      );
      assert.equal(res.statusCode, 400);
    }

    const limitedRes = createMockResponse();
    await handleEvictDevice(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '198.51.100.77' },
        body: { email: '', password: '' }
      },
      limitedRes
    );
    assert.equal(limitedRes.statusCode, 429);
  } finally {
    if (prevUrl !== undefined) process.env.SUPABASE_URL = prevUrl;
    if (prevService !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
  }
});

test('REFERRAL_CODE_REGEX blocks SQL LIKE wildcards and invalid formats; handleClaimReferral requires bearer auth', async () => {
  assert.equal(REFERRAL_CODE_REGEX.test('ZYVRA2026'), true);
  assert.equal(REFERRAL_CODE_REGEX.test('TOP_99-A'), true);
  assert.equal(REFERRAL_CODE_REGEX.test('%'), false);
  assert.equal(REFERRAL_CODE_REGEX.test('____'), true); // 4 underscores match regex, exact eq prevents wildcard scan
  assert.equal(REFERRAL_CODE_REGEX.test('AB%'), false);
  assert.equal(REFERRAL_CODE_REGEX.test('A*B'), false);
  assert.equal(REFERRAL_CODE_REGEX.test('AB'), false);

  const unauthRes = await handleClaimReferral(
    new Request('https://www.zyvra.me/api/claim-referral', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referral_code: 'AB%' })
    })
  );
  assert.equal(unauthRes.status, 401);
});

test('isSafeRemoteNoteUrl allows HTTPS public hosts and blocks SSRF loopback/private/metadata targets', () => {
  assert.equal(isSafeRemoteNoteUrl('https://raw.githubusercontent.com/org/repo/main/note.json'), true);
  assert.equal(isSafeRemoteNoteUrl('http://raw.githubusercontent.com/org/repo/main/note.json'), false);
  assert.equal(isSafeRemoteNoteUrl('https://localhost/secret.json'), false);
  assert.equal(isSafeRemoteNoteUrl('https://127.0.0.1/secret.json'), false);
  assert.equal(isSafeRemoteNoteUrl('https://[::1]/secret.json'), false);
  assert.equal(isSafeRemoteNoteUrl('https://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isSafeRemoteNoteUrl('https://10.0.0.5/internal.json'), false);
  assert.equal(isSafeRemoteNoteUrl('https://192.168.1.10/router.json'), false);
  assert.equal(isSafeRemoteNoteUrl('https://172.16.0.2/vpc.json'), false);
  assert.equal(isSafeRemoteNoteUrl('https://metadata.internal/token'), false);
});

test('handlePracticeQuestions rejects GET with 405 and unauthenticated POST with 401', async () => {
  const getRes = await handlePracticeQuestions(
    new Request('https://www.zyvra.me/api/practice-questions', { method: 'GET' })
  );
  assert.equal(getRes.status, 405);

  const postRes = await handlePracticeQuestions(
    new Request('https://www.zyvra.me/api/practice-questions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'solution', chapterId: '00000000-0000-0000-0000-000000000001' })
    })
  );
  assert.equal(postRes.status, 401);

  const supportRes = await handleSupportChat(
    new Request('https://www.zyvra.me/api/support-chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'list' })
    })
  );
  assert.equal(supportRes.status, 401);

  const profileRes = await handleUpdateProfile(
    new Request('https://www.zyvra.me/api/update-profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ full_name: 'Student' })
    })
  );
  assert.equal(profileRes.status, 401);
});
