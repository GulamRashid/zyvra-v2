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

test('api/ai-guru: resolveOpenAiCompatibleProvider routes gsk_ to Groq and xai- to xAI', async () => {
  const { resolveOpenAiCompatibleProvider } = await import('../api/ai-guru.js');
  const groq = resolveOpenAiCompatibleProvider('gsk_abc123', 'xai');
  assert.equal(groq?.provider, 'groq');
  assert.equal(groq?.endpoint, 'https://api.groq.com/openai/v1/chat/completions');

  const xai = resolveOpenAiCompatibleProvider('xai-xyz789', 'groq');
  assert.equal(xai?.provider, 'xai');
  assert.equal(xai?.endpoint, 'https://api.x.ai/v1/chat/completions');
});

test('api/ai-guru: Web Standard SSE streaming fails over Gemini (429) -> OpenRouter (429) -> Groq (200)', async () => {
  const { handleAiGuru } = await import('../api/ai-guru.js');
  const originalFetch = globalThis.fetch;
  const savedEnv = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    GEMINI_API_KEYS: process.env.GEMINI_API_KEYS,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    GROK_API_KEY: process.env.GROK_API_KEY
  };

  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.GEMINI_API_KEYS = 'gem_key_1';
  delete process.env.GEMINI_API_KEY;
  process.env.OPENROUTER_API_KEY = 'sk-or-v1-test';
  process.env.GROK_API_KEY = 'gsk_test_groq_key';

  const encoder = new TextEncoder();
  const calls = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('/auth/v1/user')) {
      return new Response(JSON.stringify({ id: 'u-failover-1', email: 's@example.com' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.includes('generativelanguage.googleapis.com')) {
      return new Response(JSON.stringify({ error: { code: 429 } }), { status: 429 });
    }
    if (u.includes('openrouter.ai')) {
      return new Response(JSON.stringify({ error: { code: 429 } }), { status: 429 });
    }
    if (u.includes('api.groq.com')) {
      const sse = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Article 21 "}}]}\n\n'));
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"protects life."},"finish_reason":"stop"}]}\n\n'));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        }
      });
      return new Response(sse, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' }
      });
    }
    return new Response('{}', { status: 404 });
  };

  try {
    const res = await handleAiGuru(new Request('https://zyvra.me/api/ai-guru', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test.jwt.token',
        'Content-Type': 'application/json',
        Accept: 'text/event-stream'
      },
      body: JSON.stringify({ prompt: 'Explain Article 21', stream: true })
    }));

    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
    const bodyText = await res.text();
    assert.match(bodyText, /event: chunk/);
    assert.match(bodyText, /Article 21 protects life\./);
    assert.match(bodyText, /event: done/);
    assert.match(bodyText, /groq:/);
    assert.ok(calls.some((u) => u.includes('generativelanguage.googleapis.com')));
    assert.ok(calls.some((u) => u.includes('openrouter.ai')));
    assert.ok(calls.some((u) => u.includes('api.groq.com')));
  } finally {
    globalThis.fetch = originalFetch;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

