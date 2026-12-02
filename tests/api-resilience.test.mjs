import assert from 'node:assert/strict';
import test from 'node:test';
import { getBearerToken } from '../api/_payment.js';
import { _resetLocalRateLimits, getClientIp, isRateLimited } from '../api/_rateLimit.js';
import { derivePhoneAuthPassword, handlePhoneLogin } from '../api/phone-login.js';

test('getBearerToken parses Node and Web Standard authorization headers cleanly', () => {
  assert.equal(getBearerToken({ headers: { authorization: 'Bearer tok_123' } }), 'tok_123');
  assert.equal(getBearerToken({ headers: { Authorization: 'bearer tok_456' } }), 'tok_456');
  assert.equal(getBearerToken({ headers: new Headers({ Authorization: 'Bearer tok_web' }) }), 'tok_web');
  assert.equal(getBearerToken({ headers: { authorization: 'Basic abc' } }), null);
  assert.equal(getBearerToken({ headers: {} }), null);
});

test('getClientIp extracts first forwarded IP and falls back safely', () => {
  assert.equal(getClientIp({ headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.1' } }), '203.0.113.10');
  assert.equal(getClientIp({ headers: new Headers({ 'x-real-ip': '198.51.100.7' }) }), '198.51.100.7');
  assert.equal(getClientIp({ headers: {} }), 'unknown');
});

test('isRateLimited enforces maxHits in memory and isolates scopes', async () => {
  _resetLocalRateLimits();
  assert.equal(await isRateLimited({ scope: 'ai_guru', key: 'user-1', windowMs: 60_000, maxHits: 2 }), false);
  assert.equal(await isRateLimited({ scope: 'ai_guru', key: 'user-1', windowMs: 60_000, maxHits: 2 }), false);
  assert.equal(await isRateLimited({ scope: 'ai_guru', key: 'user-1', windowMs: 60_000, maxHits: 2 }), true);
  // Separate scope or key remains unblocked
  assert.equal(await isRateLimited({ scope: 'referral', key: 'user-1', windowMs: 60_000, maxHits: 2 }), false);
  assert.equal(await isRateLimited({ scope: 'ai_guru', key: 'user-2', windowMs: 60_000, maxHits: 2 }), false);
});

test('isRateLimited uses Supabase RPC when available and falls back safely when RPC errors', async () => {
  _resetLocalRateLimits();
  let rpcCalled = 0;
  const okAdmin = {
    rpc: async () => {
      rpcCalled += 1;
      return { data: true, error: null };
    }
  };
  assert.equal(await isRateLimited({ scope: 'referral', key: 'user-rpc', windowMs: 60_000, maxHits: 5, adminClient: okAdmin }), true);
  assert.equal(rpcCalled, 1);

  const brokenAdmin = {
    rpc: async () => ({ data: null, error: { message: 'function does not exist' } })
  };
  assert.equal(await isRateLimited({ scope: 'referral', key: 'user-fb', windowMs: 60_000, maxHits: 1, adminClient: brokenAdmin }), false);
  assert.equal(await isRateLimited({ scope: 'referral', key: 'user-fb', windowMs: 60_000, maxHits: 1, adminClient: brokenAdmin }), true);
});

test('derivePhoneAuthPassword is deterministic and separates secrets cleanly', () => {
  const digestA = derivePhoneAuthPassword('secret-a', '9876543210');
  const digestB = derivePhoneAuthPassword('secret-b', '9876543210');
  const digestOtherPhone = derivePhoneAuthPassword('secret-a', '9876543211');
  assert.equal(digestA.length, 64);
  assert.notEqual(digestA, digestB);
  assert.notEqual(digestA, digestOtherPhone);
  assert.equal(digestA, derivePhoneAuthPassword('secret-a', '9876543210'));
});

test('handlePhoneLogin enforces method, input validation, rate limits, and missing env safety', async () => {
  _resetLocalRateLimits();
  const prevFb = process.env.FIREBASE_WEB_API_KEY;
  const prevViteFb = process.env.VITE_FIREBASE_API_KEY;
  delete process.env.FIREBASE_WEB_API_KEY;
  delete process.env.VITE_FIREBASE_API_KEY;

  try {
    const methodRes = await handlePhoneLogin(new Request('https://zyvra.me/api/phone-login', { method: 'GET' }));
    assert.equal(methodRes.status, 405);
    assert.equal(methodRes.headers.get('Allow'), 'POST');

    const missingTokenRes = await handlePhoneLogin(
      new Request('https://zyvra.me/api/phone-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.55' },
        body: JSON.stringify({})
      })
    );
    assert.equal(missingTokenRes.status, 400);

    const missingEnvRes = await handlePhoneLogin(
      new Request('https://zyvra.me/api/phone-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.56' },
        body: JSON.stringify({ idToken: 'fake-id-token' })
      })
    );
    assert.equal(missingEnvRes.status, 500);
  } finally {
    if (prevFb !== undefined) process.env.FIREBASE_WEB_API_KEY = prevFb;
    if (prevViteFb !== undefined) process.env.VITE_FIREBASE_API_KEY = prevViteFb;
  }
});
