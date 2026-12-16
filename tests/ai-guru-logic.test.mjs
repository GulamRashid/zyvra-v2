import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_AI_CONFIG,
  checkAiPermission,
  queryZyvraAiGuru
} from '../src/lib/gemini.js';
import {
  prepareSpeechText,
  splitIntoSentences,
  pickBestVoice
} from '../src/lib/speechVoice.js';

test('checkAiPermission: allows free queries within daily free limit', () => {
  const config = { ...DEFAULT_AI_CONFIG, freeQuestionsPerDay: 3, coinsPerQuestion: 2 };
  
  // Simulation: 0 used so far
  const res = checkAiPermission('test-user-fresh', 0, config, false);
  assert.equal(res.allowed, true);
  assert.equal(res.isFree, true);
  assert.equal(res.coinsNeeded, 0);
});

test('checkAiPermission: prompts for coins when free questions are exhausted', () => {
  const config = { ...DEFAULT_AI_CONFIG, freeQuestionsPerDay: 0, coinsPerQuestion: 2 };
  
  // 0 free questions left, user has 1 coin (needs 2)
  const resNoCoins = checkAiPermission('test-user-spent', 1, config, false);
  assert.equal(resNoCoins.allowed, false);
  assert.equal(resNoCoins.isFree, false);
  assert.equal(resNoCoins.coinsNeeded, 2);
  assert.equal(resNoCoins.reason, 'insufficient_coins');

  // User has 5 coins (needs 2)
  const resWithCoins = checkAiPermission('test-user-spent', 5, config, false);
  assert.equal(resWithCoins.allowed, true);
  assert.equal(resWithCoins.isFree, false);
  assert.equal(resWithCoins.coinsNeeded, 2);
});

test('checkAiPermission: blocks when AI is disabled globally by admin', () => {
  const config = { ...DEFAULT_AI_CONFIG, enabled: false };
  const res = checkAiPermission('any-user', 100, config, true);

  assert.equal(res.allowed, false);
  assert.equal(res.reason, 'ai_disabled');
});

test('queryZyvraAiGuru: rejects empty prompt before network call', async () => {
  await assert.rejects(
    async () => {
      await queryZyvraAiGuru({ prompt: '   ' });
    },
    { message: /Please enter a question/ }
  );
});

test('prepareSpeechText: scrubs emojis and markdown asterisks for natural voice synthesis', () => {
  const raw = '### 🏔️ **रोहतांग दर्रा** (Rohtang Pass)\n* **ऊंचाई**: 3,978 मीटर। ⚡ ट्रिक याद रखें: $v = \\frac{d}{t}$!';
  const cleaned = prepareSpeechText(raw);

  // Emojis must be scrubbed
  assert.equal(cleaned.includes('🏔️'), false);
  assert.equal(cleaned.includes('⚡'), false);
  // Markdown hashes and asterisks must be scrubbed
  assert.equal(cleaned.includes('*'), false);
  assert.equal(cleaned.includes('#'), false);
  // Fractions must be natural words
  assert.equal(cleaned.includes('बटा'), true);
});

test('splitIntoSentences: splits Hindi and English by natural sentence terminators', () => {
  const text = 'रोहतांग दर्रा हिमाचल प्रदेश में है। यह कुल्लू को जोड़ता है! क्या आप समझ गए?';
  const sentences = splitIntoSentences(text);

  assert.equal(sentences.length, 3);
  assert.equal(sentences[0].includes('हिमाचल'), true);
  assert.equal(sentences[1].includes('कुल्लू'), true);
});

test('pickBestVoice: selects Google or Natural Hindi voice when available', () => {
  const mockVoices = [
    { name: 'Microsoft David', lang: 'en-US' },
    { name: 'Google हिन्दी', lang: 'hi-IN' },
    { name: 'Microsoft Ravi', lang: 'en-IN' }
  ];

  const bestHi = pickBestVoice(mockVoices, 'hi-IN');
  assert.equal(bestHi.name, 'Google हिन्दी');

  const bestEn = pickBestVoice(mockVoices, 'en-IN');
  assert.equal(bestEn.name, 'Microsoft Ravi');
});

test('api/tts: enforces method check and requires Bearer authentication', async () => {
  const { default: ttsHandler } = await import('../api/tts.js');

  let statusCode = null;
  let bodyPayload = '';
  const res = {
    setHeader: () => {},
    status: (code) => {
      statusCode = code;
      return res;
    },
    send: (msg) => { bodyPayload = msg; },
    json: (obj) => { bodyPayload = obj; }
  };

  // Test invalid method
  const reqInvalid = { method: 'DELETE' };
  await ttsHandler(reqInvalid, res);
  assert.equal(statusCode, 405);

  // Test unauthenticated request is rejected with 401
  const reqUnauth = { method: 'GET', url: '/api/tts?text=hello', headers: {} };
  await ttsHandler(reqUnauth, res);
  assert.equal(statusCode, 401);
  assert.ok(bodyPayload?.error);

  // Test Web Standard Request runtime (405 + 401)
  const webDeleteRes = await ttsHandler(new Request('https://zyvra.me/api/tts', { method: 'DELETE' }));
  assert.equal(webDeleteRes.status, 405);

  const webUnauthRes = await ttsHandler(new Request('https://zyvra.me/api/tts?text=hello', { method: 'GET' }));
  assert.equal(webUnauthRes.status, 401);
  const webUnauthJson = await webUnauthRes.json();
  assert.ok(webUnauthJson?.error);
});

test('api/ai-guru: works on Node ServerResponse (Vite dev) and Web Standard Request', async () => {
  const { handleAiGuru } = await import('../api/ai-guru.js');
  assert.equal(DEFAULT_AI_CONFIG.model, 'gemini-3.1-flash-lite');

  // Node http.ServerResponse mock (has statusCode + setHeader + end, NO res.status)
  let nodeStatus = null;
  let nodeBody = '';
  const nodeRes = {
    setHeader: () => {},
    end: (chunk) => { nodeBody = chunk; }
  };
  Object.defineProperty(nodeRes, 'statusCode', {
    get: () => nodeStatus,
    set: (v) => { nodeStatus = v; }
  });

  await handleAiGuru({ method: 'GET', headers: {} }, nodeRes);
  assert.equal(nodeStatus, 405);
  assert.match(nodeBody, /Method Not Allowed/);

  await handleAiGuru({ method: 'POST', headers: {} }, nodeRes);
  assert.equal(nodeStatus, 401);
  assert.match(nodeBody, /Please sign in/);

  // Web Standard Request runtime
  const webGetRes = await handleAiGuru(new Request('https://zyvra.me/api/ai-guru', { method: 'GET' }));
  assert.equal(webGetRes.status, 405);

  const webUnauthRes = await handleAiGuru(new Request('https://zyvra.me/api/ai-guru', { method: 'POST', body: '{}' }));
  assert.equal(webUnauthRes.status, 401);
});

test('streamZyvraAiGuru: parses real SSE chunk and done events progressively', async () => {
  const { streamZyvraAiGuru } = await import('../src/lib/gemini.js');
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  const sseBody = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('event: chunk\ndata: {"delta":"Hello "}\n\n'));
      controller.enqueue(encoder.encode('event: chunk\ndata: {"delta":"Aspirant!"}\n\n'));
      controller.enqueue(encoder.encode('event: done\ndata: {"text":"Hello Aspirant!","modelUsed":"gemini-3.5-flash-lite","finishReason":"STOP"}\n\n'));
      controller.close();
    }
  });

  globalThis.fetch = async () => new Response(sseBody, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
  });

  try {
    const chunks = [];
    const result = await streamZyvraAiGuru({
      prompt: 'Test SSE',
      accessToken: 'tok',
      onChunk: (acc) => chunks.push(acc)
    });
    assert.deepEqual(chunks, ['Hello ', 'Hello Aspirant!']);
    assert.equal(result.text, 'Hello Aspirant!');
    assert.equal(result.modelUsed, 'gemini-3.5-flash-lite');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

