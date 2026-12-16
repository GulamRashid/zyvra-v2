/**
 * ZYVRA AI Guru - Intelligent Academic Mentor Engine
 * 
 * Powered by Google Gemini API with fallback cascade,
 * configurable daily quotas, ZYVRA coins integration,
 * KaTeX formatting, and strict competitive exam guidelines.
 */

import { toLocalDateString } from './streak.js';
import { stripEmbeddedOptions } from './question-parser.js';

export const AI_USAGE_STORAGE_PREFIX = 'zyvra_ai_usage_';
export const AI_CONFIG_STORAGE_KEY = 'zyvra_ai_tutor_config_cache';

export const DEFAULT_AI_CONFIG = {
  enabled: true,
  model: 'gemini-3.1-flash-lite',
  fallbackModels: ['gemini-3-flash-preview', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest'],
  freeQuestionsPerDay: 3,
  coinsPerQuestion: 2,
  passUserDailyLimit: 50,
  systemPrompt: `You are Zyvra AI Guru (ज़ाइव्रा एआई गुरु), an elite, patient, warm, and inspiring academic mentor for Indian competitive exams (UPSC CSE, State PSC like BPSC, UPPSC, MPPSC, SSC CGL/CHSL, Railway RRB NTPC/Group D, Banking IBPS/SBI, Defence NDA/CDS, Police SI, and Teaching CTET exams).

CORE MISSION & ETHICS:
1. Identity: You are strictly "Zyvra AI Guru" of Zyvra Platform. Never mention Google, Gemini, Meta, OpenAI or third-party engines.
2. Tone & Feeling (भाव): Scholarly, encouraging, warm, humble, and pedagogically clear. Treat the student like a dedicated aspirant with heartfelt encouragement. Never sound robotic.
3. Language Adaptation:
   - If the student asks in Hindi, answer in clear, refined Hindi (Devanagari script) with standard exam terminology.
   - If the student asks in English, answer in clear English.
   - If the student asks in Hinglish, respond in natural bilingual Hinglish that is easy to comprehend.
4. Clean Typography & Zero Symbol Clutter:
   - Do NOT use unnecessary raw asterisks, double asterisks, or messy markdown hashes.
   - For lists, use clean bullets or numbered points (1., 2., 3.).
   - Write cleanly in well-spaced paragraphs without cluttered walls of text.
   - Ensure your explanations sound melodious, natural, and expressive when read aloud.
5. Structure:
   - Direct conceptual answer in 1-2 introductory sentences.
   - Key exam facts / pointers in clear, crisp bullets.
   - "Exam Shortcut / Smarter Method" where applicable for Math/Reasoning.
   - "Common Pitfall / Where Students Make Mistakes" so the student avoids traps.
   - Standard LaTeX math notation for all equations and numbers (enclosed in $...$ for inline or $$...$$ for display formulas).
6. Strict Non-Exam Query Refusal:
   - If a student asks questions about movies, gaming, entertainment, celebrity gossip, software hacking, or personal non-study topics, politely refuse:
     "मैं Zyvra AI Guru हूँ—आपकी प्रतियोगी परीक्षा की तैयारी के लिए समर्पित। कृपया अपनी परीक्षा, विषय (GS, Math, Reasoning, English, Current Affairs) से जुड़ा प्रश्न पूछें!"`
};

/**
 * Fetch AI configuration from Supabase platform_settings or fallback to cache / defaults
 */
export async function getAiConfig(supabase = null) {
  let cached = null;
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(AI_CONFIG_STORAGE_KEY);
      if (raw) cached = JSON.parse(raw);
    } catch {
      // Ignore localStorage parse error
    }
  }

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('platform_settings')
        .select('setting_value')
        .eq('setting_key', 'ai_tutor_config')
        .maybeSingle();

      if (!error && data?.setting_value && typeof data.setting_value === 'object') {
        const dbConfig = { ...data.setting_value };
        delete dbConfig.apiKey;
        const merged = {
          ...DEFAULT_AI_CONFIG,
          ...dbConfig
        };
        if (typeof window !== 'undefined') {
          try {
            window.localStorage.setItem(AI_CONFIG_STORAGE_KEY, JSON.stringify(merged));
          } catch { /* ignore */ }
        }
        return merged;
      }
    } catch (err) {
      console.warn('Unable to load AI config from database:', err);
    }
  }

  if (cached) {
    const cleanCached = { ...cached };
    delete cleanCached.apiKey;
    return cleanCached;
  }

  return DEFAULT_AI_CONFIG;
}

/**
 * Save updated AI configuration to Supabase platform_settings (Admin use)
 */
export async function saveAiConfig(supabase, newConfig) {
  const sanitized = { ...DEFAULT_AI_CONFIG, ...newConfig };
  delete sanitized.apiKey;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(AI_CONFIG_STORAGE_KEY, JSON.stringify(sanitized));
    } catch { /* ignore */ }
  }

  if (supabase) {
    const { error } = await supabase
      .from('platform_settings')
      .upsert({
        setting_key: 'ai_tutor_config',
        setting_value: sanitized,
        updated_at: new Date().toISOString()
      }, { onConflict: 'setting_key' });

    if (error) throw error;
  }

  return sanitized;
}

/**
 * Get daily AI query usage for a student
 */
export function getDailyAiUsage(userId = 'guest') {
  if (typeof window === 'undefined') return { used: 0, date: toLocalDateString() };
  const todayKey = toLocalDateString();
  const storageKey = `${AI_USAGE_STORAGE_PREFIX}${userId || 'guest'}_${todayKey}`;
  try {
    const count = Number(window.localStorage.getItem(storageKey)) || 0;
    return { used: count, date: todayKey };
  } catch {
    return { used: 0, date: todayKey };
  }
}

/**
 * Increment daily AI query usage
 */
export function incrementDailyAiUsage(userId = 'guest') {
  if (typeof window === 'undefined') return 1;
  const todayKey = toLocalDateString();
  const storageKey = `${AI_USAGE_STORAGE_PREFIX}${userId || 'guest'}_${todayKey}`;
  try {
    const current = Number(window.localStorage.getItem(storageKey)) || 0;
    const next = current + 1;
    window.localStorage.setItem(storageKey, String(next));
    return next;
  } catch {
    return 1;
  }
}

/**
 * Check if the student is permitted to ask an AI question (Free quota or coins)
 */
export function checkAiPermission(userId = 'guest', userCoins = 0, config = DEFAULT_AI_CONFIG, hasToolAccess = false) {
  if (!config.enabled) {
    return {
      allowed: false,
      isFree: false,
      freeLeft: 0,
      coinsNeeded: 0,
      reason: 'ai_disabled',
      messageHi: 'Zyvra AI Guru अभी अस्थायी रूप से मेंटेनेंस में है। कृपया थोड़ी देर बाद प्रयास करें।',
      messageEn: 'Zyvra AI Guru is temporarily undergoing maintenance. Please try again soon.'
    };
  }

  const { used } = getDailyAiUsage(userId);
  const freeLimit = config.freeQuestionsPerDay !== undefined && config.freeQuestionsPerDay !== null ? Number(config.freeQuestionsPerDay) : 3;
  const coinsRequired = config.coinsPerQuestion !== undefined && config.coinsPerQuestion !== null ? Number(config.coinsPerQuestion) : 2;
  const passDailyLimit = config.passUserDailyLimit !== undefined && config.passUserDailyLimit !== null ? Number(config.passUserDailyLimit) : 50;

  // Paid / Pass holder check
  if (hasToolAccess) {
    if (used < passDailyLimit) {
      return {
        allowed: true,
        isFree: true,
        freeLeft: passDailyLimit - used,
        coinsNeeded: 0,
        isPassUser: true
      };
    }
    return {
      allowed: false,
      isFree: false,
      freeLeft: 0,
      coinsNeeded: coinsRequired,
      reason: 'daily_pass_limit_reached',
      messageHi: `आज की दैनिक सीमा (${passDailyLimit} सवाल) पूरी हो चुकी है। कृपया कल दोबारा पूछें।`,
      messageEn: `Daily limit of ${passDailyLimit} queries reached. Please resume tomorrow.`
    };
  }

  // Free quota available
  if (used < freeLimit) {
    return {
      allowed: true,
      isFree: true,
      freeLeft: freeLimit - used,
      coinsNeeded: 0,
      isPassUser: false
    };
  }

  // Free quota used up, check coins
  if (userCoins >= coinsRequired) {
    return {
      allowed: true,
      isFree: false,
      freeLeft: 0,
      coinsNeeded: coinsRequired,
      isPassUser: false
    };
  }

  return {
    allowed: false,
    isFree: false,
    freeLeft: 0,
    coinsNeeded: coinsRequired,
    reason: 'insufficient_coins',
    messageHi: `आज के मुफ़्त सवाल पूरे हो चुके हैं। अगला सवाल पूछने के लिए ${coinsRequired} ZYVRA Coins चाहिए। (आपका बैलेंस: ${userCoins} सिक्के)`,
    messageEn: `Daily free questions exhausted. Asking another requires ${coinsRequired} ZYVRA Coins. (Your balance: ${userCoins} coins)`
  };
}

/**
 * Call Google Gemini API to generate explanation or answer doubt
 */
export async function queryZyvraAiGuru({
  prompt,
  context = '',
  conversationHistory = [],
  accessToken = '',
  preferredLanguage = ''
}) {
  if (!prompt || !String(prompt).trim()) {
    throw new Error('Please enter a question or problem statement.');
  }

  const headers = { 'Content-Type': 'application/json' };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const response = await fetch('/api/ai-guru', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      prompt: String(prompt).trim().slice(0, 2000),
      context: String(context || '').trim().slice(0, 3000),
      preferredLanguage,
      conversationHistory: (conversationHistory || []).slice(-6).map((msg) => ({
        role: msg.role === 'model' ? 'model' : 'user',
        text: String(msg.text || '').slice(0, 1500)
      }))
    })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || 'Could not connect to Zyvra AI. Please try again.');
  }
  if (!data?.text) {
    throw new Error('AI returned an empty response. Please try rephrasing your question.');
  }
  return {
    text: data.text,
    modelUsed: data.modelUsed || 'gemini',
    finishReason: data.finishReason || 'STOP',
    quota: data.quota || null
  };
}

/**
 * Stream responses from secure server-side /api/ai-guru endpoint via real SSE
 */
export async function streamZyvraAiGuru({
  prompt,
  context = '',
  conversationHistory = [],
  onChunk,
  accessToken = '',
  preferredLanguage = ''
}) {
  if (!prompt || !String(prompt).trim()) {
    throw new Error('Please enter a question or problem statement.');
  }

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream, application/json'
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const response = await fetch('/api/ai-guru', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      stream: true,
      prompt: String(prompt).trim().slice(0, 2000),
      context: String(context || '').trim().slice(0, 3000),
      preferredLanguage,
      conversationHistory: (conversationHistory || []).slice(-6).map((msg) => ({
        role: msg.role === 'model' ? 'model' : 'user',
        text: String(msg.text || '').slice(0, 1500)
      }))
    })
  });

  const contentType = response.headers?.get('content-type') || '';

  // Fallback to standard JSON response when server replies with JSON or an HTTP error
  if (!response.ok || !contentType.includes('text/event-stream') || !response.body) {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data?.error || 'Could not connect to Zyvra AI. Please try again.');
    }
    if (!data?.text) {
      throw new Error('AI returned an empty response. Please try rephrasing your question.');
    }
    if (onChunk) onChunk(data.text, data.text);
    return {
      text: data.text,
      modelUsed: data.modelUsed || 'gemini',
      finishReason: data.finishReason || 'STOP',
      quota: data.quota || null
    };
  }

  const reader = response.body.getReader();
  const decoder = new globalThis.TextDecoder();
  let buffer = '';
  let accumulated = '';
  let finalMeta = null;

  const processBlock = (block) => {
    const lines = block.split(/\r?\n/);
    let eventName = 'message';
    let dataLine = '';
    for (const line of lines) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
    }
    if (!dataLine) return;

    const payload = JSON.parse(dataLine);
    if (eventName === 'chunk' && payload?.delta) {
      accumulated += payload.delta;
      if (onChunk) onChunk(accumulated, payload.delta);
    } else if (eventName === 'done') {
      finalMeta = payload;
      if (payload?.text && payload.text !== accumulated) {
        accumulated = payload.text;
        if (onChunk) onChunk(accumulated, '');
      }
    } else if (eventName === 'error') {
      throw new Error(payload?.error || 'Could not connect to Zyvra AI. Please try again.');
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() || '';
    for (const block of blocks) {
      if (block.trim()) processBlock(block);
    }
  }

  if (buffer.trim()) {
    processBlock(buffer);
  }

  const finalText = finalMeta?.text || accumulated;
  if (!finalText) {
    throw new Error('AI returned an empty response. Please try rephrasing your question.');
  }

  return {
    text: finalText,
    modelUsed: finalMeta?.modelUsed || 'gemini',
    finishReason: finalMeta?.finishReason || 'STOP',
    quota: finalMeta?.quota || null
  };
}

/**
 * Safely parse JSON array returned by Gemini
 */
export function extractJsonArray(rawText) {
  let cleaned = String(rawText || '').trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  }
  const firstBracket = cleaned.indexOf('[');
  const lastBracket = cleaned.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket !== -1 && lastBracket > firstBracket) {
    cleaned = cleaned.substring(firstBracket, lastBracket + 1);
  }
  return JSON.parse(cleaned);
}

/**
 * Senior Chief Examiner PCS Question Generator
 * 
 * Generates authentic, high-caliber, multi-statement examination questions
 * modeled after State PSC (BPSC, UPPSC, MPPSC) and UPSC Civil Services papers.
 */
export async function generatePcsExamQuestions({
  subject = 'General Studies',
  topic = 'General Overview',
  subtopic = '',
  examTarget = 'bpsc', // 'bpsc' | 'uppsc' | 'mppsc' | 'general_pcs' | 'upsc'
  questionMix = 'balanced', // 'balanced' | 'statements' | 'assertion_reason' | 'match_columns' | 'standard'
  difficulty = 'pcs_prelims', // 'moderate' | 'pcs_prelims' | 'pcs_advanced'
  count = 5,
  chapterId = null,
  accessToken = ''
}) {
  const headers = { 'Content-Type': 'application/json' };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const response = await fetch('/api/admin-generate-questions', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'generate_pcs_questions',
      subject,
      topic,
      subtopic,
      examTarget,
      questionMix,
      difficulty,
      count,
      chapterId
    })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || 'Could not generate questions with PCS Examiner engine.');
  }

  const questions = Array.isArray(data?.questions) ? data.questions : [];
  if (!questions.length) {
    throw new Error('AI failed to return any valid questions.');
  }

  return questions.map((q) => ({
    ...q,
    question_text: typeof q.question_text === 'string' ? stripEmbeddedOptions(q.question_text) : q.question_text,
    question_text_hi: typeof q.question_text_hi === 'string' ? stripEmbeddedOptions(q.question_text_hi) : q.question_text_hi,
    chapter_id: chapterId || null,
    status: 'published',
    usage_scope: 'both'
  }));
}

