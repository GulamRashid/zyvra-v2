/**
 * ZYVRA Neural TTS Serverless Handler
 *
 * Converts educational Hindi / English explanations into natural,
 * crystal-clear MP3 speech using Google's Neural TTS Engine.
 * Supports sentence chunking, mathematical symbol transliteration,
 * and immutable CDN caching.
 */

import { createClient } from '@supabase/supabase-js';
import { pcm16ToWav, prepareSpeechText, splitIntoSentences } from '../src/lib/speechVoice.js';
import { getBearerToken, getPaymentAdminClient, sanitizeErrorMessage, sendJson } from './_payment.js';
import { isRateLimited } from './_rateLimit.js';

const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_USER = 30;

/**
 * High-fidelity Gemini Neural TTS generator
 * Primary: gemini-2.5-flash-preview-tts (AI Studio speech model, ~4s latency)
 * Fallback: gemini-3.8-flash-tts (Interactions API)
 * Voices: Sulafat (Hindi, warm female), Kore (English, authoritative female).
 */
function resolveTtsApiKey() {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.GEMINI_API_KEYS,
    process.env.GOOGLE_AI_API_KEY
  ]
    .flatMap((v) => String(v || '').split(/[,\n]/))
    .map((k) => k.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
  return candidates[0] || '';
}

async function generateGeminiSpeech(text, lang) {
  const apiKey = resolveTtsApiKey();
  if (!apiKey) return null;

  const isHindi = String(lang).toLowerCase().startsWith('hi');
  const voiceName = isHindi ? 'Sulafat' : 'Kore';

  // 1. Primary: gemini-2.5-flash-preview-tts via generateContent
  try {
    const prompt = isHindi
      ? `एक आत्मविश्वासी और स्पष्ट भारतीय शिक्षक की तरह सहज गति से पढ़ें: ${text}`
      : `Read clearly in a confident, warm educator voice at a natural pace: ${text}`;

    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName }
              }
            }
          }
        })
      }
    );

    if (res.ok) {
      const data = await res.json();
      const inlineData = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (inlineData?.data) {
        const rawBytes = Buffer.from(inlineData.data, 'base64');
        const mime = String(inlineData.mimeType || '').toLowerCase();
        const rateMatch = mime.match(/rate=(\d+)/);
        const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
        const wavBytes = mime.includes('wav') ? rawBytes : Buffer.from(pcm16ToWav(rawBytes, sampleRate, 1));
        return {
          buffer: wavBytes,
          mimeType: 'audio/wav'
        };
      }
    } else {
      console.warn('Gemini 2.5 TTS non-200 response:', res.status);
    }
  } catch (err) {
    console.warn('Gemini 2.5 TTS exception:', err.message);
  }

  // 2. Secondary Gemini fallback: gemini-3.8-flash-tts via interactions
  const url = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  const style = isHindi
    ? 'confident, warm Indian teacher speaking clear, expressive Hindi at a natural conversational pace with perfect pronunciation'
    : 'confident, warm educator speaking clear, expressive English at a natural conversational pace with crisp pronunciation';

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        model: 'gemini-3.8-flash-tts',
        input: [{
          type: 'user_input',
          content: [{
            type: 'text',
            text: text,
            annotations: [{
              type: 'speech_metadata',
              style: style
            }]
          }]
        }],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            { voice: voiceName }
          ]
        }
      })
    });

    if (!res.ok) {
      console.warn('Gemini 3.8 TTS non-200 response:', res.status);
      return null;
    }

    const data = await res.json();
    for (const step of (data.steps || [])) {
      for (const item of (step.content || [])) {
        if (item.type === 'audio' && item.data) {
          return {
            buffer: Buffer.from(item.data, 'base64'),
            mimeType: item.mime_type || 'audio/wav'
          };
        }
      }
    }
    return null;
  } catch (err) {
    console.warn('Gemini 3.8 TTS generator exception:', err.message);
    return null;
  }
}

/**
 * Split text into chunks safe for Google TTS (<180 chars per chunk)
 */
function chunkForTTS(text, maxChars = 175) {
  const sentences = splitIntoSentences(text);
  const chunks = [];
  let current = '';

  for (const sentence of sentences) {
    if (!sentence) continue;
    if ((current + ' ' + sentence).trim().length <= maxChars) {
      current = (current + ' ' + sentence).trim();
    } else {
      if (current) chunks.push(current);
      // If a single sentence is longer than maxChars, break by commas or spaces
      if (sentence.length > maxChars) {
        const words = sentence.split(' ');
        let sub = '';
        for (const w of words) {
          if ((sub + ' ' + w).trim().length <= maxChars) {
            sub = (sub + ' ' + w).trim();
          } else {
            if (sub) chunks.push(sub);
            sub = w;
          }
        }
        if (sub) current = sub;
        else current = '';
      } else {
        current = sentence;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [text.slice(0, maxChars)];
}

export default async function handler(req, res) {
  const isWebStandard = typeof res === 'undefined' || typeof res?.status !== 'function';
  const respondJson = (status, payload, extraHeaders = {}) => {
    if (isWebStandard) {
      return new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders }
      });
    }
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (typeof res?.setHeader === 'function') res.setHeader(k, v);
    }
    return sendJson(res, status, payload);
  };

  // Support GET and POST
  if (req?.method !== 'GET' && req?.method !== 'POST') {
    if (isWebStandard) {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { Allow: 'GET, POST' }
      });
    }
    if (typeof res?.setHeader === 'function') res.setHeader('Allow', 'GET, POST');
    res.status(405).send('Method Not Allowed');
    return;
  }

  try {
    // Require valid authenticated user to protect GEMINI_API_KEY quota
    const accessToken = getBearerToken(req);
    if (!accessToken) {
      return respondJson(401, { error: 'Please sign in to use voice narration.' });
    }

    const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
    const supabaseAnonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
    if (!supabaseUrl || !supabaseAnonKey) {
      return respondJson(500, { error: 'Server authentication configuration is missing.' });
    }

    const authClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } }
    });
    const { data: userData, error: userError } = await authClient.auth.getUser(accessToken);
    if (userError || !userData?.user) {
      return respondJson(401, { error: 'Session expired. Please sign in again.' });
    }

    let adminClient = null;
    try {
      adminClient = getPaymentAdminClient();
    } catch { /* optional in local env */ }

    if (await isRateLimited({ scope: 'tts', key: userData.user.id, windowMs: RATE_WINDOW_MS, maxHits: MAX_REQUESTS_PER_USER, adminClient })) {
      return respondJson(429, { error: 'Too many voice requests. Please wait a moment.' });
    }

    let text = '';
    let lang = 'hi';

    if (req.method === 'GET') {
      const url = new URL(req.url, 'http://localhost');
      text = url.searchParams.get('text') || '';
      lang = url.searchParams.get('lang') || 'hi';
    } else if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch {
          body = {};
        }
      } else if (typeof req.text === 'function') {
        try {
          const raw = await req.text();
          body = raw ? JSON.parse(raw) : {};
        } catch {
          body = {};
        }
      }
      text = body?.text || '';
      lang = body?.lang || 'hi';
    }

    const cleaned = prepareSpeechText(String(text || '').slice(0, 3000));
    if (!cleaned) {
      if (isWebStandard) {
        return new Response('Missing text parameter', { status: 400 });
      }
      res.status(400).send('Missing text parameter');
      return;
    }

    // Normalize language: 'hi' or 'en'
    const isHindi = lang.toLowerCase().startsWith('hi');
    const targetLang = isHindi ? 'hi' : 'en-IN';

    // 1. Primary: Studio-quality Gemini Neural TTS
    const geminiAudio = await generateGeminiSpeech(cleaned, targetLang);
    if (geminiAudio && geminiAudio.buffer && geminiAudio.buffer.length > 0) {
      if (isWebStandard) {
        return new Response(geminiAudio.buffer, {
          status: 200,
          headers: {
            'Content-Type': geminiAudio.mimeType,
            'Content-Length': String(geminiAudio.buffer.byteLength),
            'X-TTS-Engine': 'gemini',
            'Cache-Control': 'public, max-age=604800, s-maxage=604800, immutable'
          }
        });
      }

      res.setHeader('Content-Type', geminiAudio.mimeType);
      res.setHeader('Content-Length', geminiAudio.buffer.byteLength);
      res.setHeader('X-TTS-Engine', 'gemini');
      res.setHeader('Cache-Control', 'public, max-age=604800, s-maxage=604800, immutable');
      res.status(200).send(geminiAudio.buffer);
      return;
    }

    // 2. Secondary fallback: Chunked Google TTS
    const chunks = chunkForTTS(cleaned, 175);
    const audioBuffers = [];

    for (const chunk of chunks) {
      const gUrl = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(chunk)}&tl=${targetLang}&client=tw-ob`;
      const gRes = await fetch(gUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Referer': 'https://translate.google.com/'
        }
      });

      if (!gRes.ok) {
        throw new Error(`Google TTS returned ${gRes.status}`);
      }

      const arrayBuf = await gRes.arrayBuffer();
      audioBuffers.push(Buffer.from(arrayBuf));
    }

    const combinedMp3 = Buffer.concat(audioBuffers);

    if (isWebStandard) {
      return new Response(combinedMp3, {
        status: 200,
        headers: {
          'Content-Type': 'audio/mpeg',
          'Content-Length': String(combinedMp3.byteLength),
          'X-TTS-Engine': 'google-translate',
          'Cache-Control': 'public, max-age=604800, s-maxage=604800, immutable'
        }
      });
    }

    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', combinedMp3.byteLength);
    res.setHeader('X-TTS-Engine', 'google-translate');
    res.setHeader('Cache-Control', 'public, max-age=604800, s-maxage=604800, immutable');
    res.status(200).send(combinedMp3);
  } catch (err) {
    const status = err?.statusCode || 500;
    if (status >= 500) console.error('TTS generation failed:', err);
    const safeError = sanitizeErrorMessage(err, 'TTS generation failed');
    if (isWebStandard) {
      return new Response(JSON.stringify({ error: safeError }), {
        status,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    res.status(status).json({ error: safeError });
  }
}
