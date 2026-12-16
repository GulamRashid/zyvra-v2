import { stripEmbeddedOptions } from '../src/lib/question-parser.js';

function extractJsonArray(rawText) {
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

export async function handleAdminGenerateQuestions({
  body,
  candidateKeys = [],
  models = [],
  respond
}) {
  const subject = String(body?.subject || 'General Studies').trim().slice(0, 120) || 'General Studies';
  const topic = String(body?.topic || '').trim().slice(0, 240);
  const subtopic = String(body?.subtopic || '').trim().slice(0, 240);
  const examTarget = String(body?.examTarget || 'bpsc').trim().toLowerCase();
  const questionMix = String(body?.questionMix || 'balanced').trim().toLowerCase();
  const difficulty = String(body?.difficulty || 'pcs_prelims').trim().toLowerCase();
  const chapterId = body?.chapterId ? String(body.chapterId).trim() : null;
  const count = Math.min(15, Math.max(1, Math.round(Number(body?.count) || 5)));

  if (!topic) {
    return respond(400, { error: 'Topic is required to generate questions.' });
  }
  if (!candidateKeys.length) {
    return respond(500, { error: 'AI engine API keys are not configured on the server.' });
  }

  const isBpsc = examTarget.includes('bpsc');
  const targetExamLabel = {
    bpsc: 'BPSC (Bihar Public Service Commission - 5 options with Option E)',
    uppsc: 'UPPSC (Uttar Pradesh Public Service Commission - 4 options, Assertion-Reason & Match List)',
    mppsc: 'MPPSC (Madhya Pradesh Public Service Commission - 4 options)',
    upsc: 'UPSC Civil Services Prelims (High Analytical Depth, Statement Evaluation)',
    general_pcs: 'State PCS Examination (High Quality Analytical MCQ)'
  }[examTarget] || 'State PCS Examination';

  const systemInstruction = `You are a Senior Question Paper Setter & Chief Examiner for Indian State Public Service Commissions (BPSC, UPPSC, MPPSC, RAS, JPSC) and UPSC Civil Services with 20+ years of paper moderation experience.

CORE PHILOSOPHY & EXAMINER RULES:
1. NO TRIVIAL QUESTIONS: Never generate superficial one-liners. Emulate authentic State PSC preliminary exam papers.
2. AUTHORITY & SOURCE GROUNDING: Ground questions in NCERT (Class 6-12), M. Laxmikanth (Polity), Bipin Chandra & Spectrum Rajiv Ahir (Modern History), GC Leong & Majid Husain (Geography), Ramesh Singh & Economic Survey (Economy), and authentic state gazettes.
3. BILINGUAL EXCELLENCE:
   - Provide "question_text" in clear, formal English.
   - Provide "question_text_hi" in authentic, standard Devanagari Hindi using official commission terminology (e.g., 'अनुच्छेद', 'संवैधानिक संशोधन', 'अधिनियम', 'प्रायद्वीपीय', 'अपवाह तंत्र').
   - Provide options in both English and Hindi.
4. EXAM PATTERN & OPTIONS SPECIFICATION:
   ${isBpsc ? `- BPSC SPECIAL RULE: Each question MUST have exactly 5 options (A, B, C, D, E).
   Option E MUST be strictly:
   {"en": "None of the above / More than one of the above", "hi": "उपर्युक्त में से कोई नहीं / उपर्युक्त में से एक से अधिक"}
   - Option E can be the correct answer if appropriate.` : `- Provide exactly 4 options (A, B, C, D) with distinct plausible choices.`}
5. QUESTION FORMAT MIX & CONCISENESS:
   ${questionMix === 'statements' ? '- Use Multi-statement format: "Consider the following statements... 1, 2, 3... Which of the statements given above is/are correct?"' :
   questionMix === 'assertion_reason' ? '- Use Assertion-Reason format: "Assertion (A): ... | Reason (R): ... | Choose the correct code:"' :
   questionMix === 'match_columns' ? '- Use Match the Following: "Match List-I with List-II and select the correct answer using the codes given below..."' :
   '- Keep Statement + Matching questions combined at 10-15% (max 50% only if essential), and make the rest crisp, high-cognition direct MCQs. Interleave types (max 2 consecutive same-type). Keep stems concise (1-3 short lines).'}
   - NEVER embed options ("A) ... B) ... C) ... D) ...") inside "question_text" or "question_text_hi". Options belong ONLY in the "options" array.
6. DISTRACTOR (TRAP) ENGINEERING:
   - The incorrect options must be realistic traps that test student vigilance against common misconceptions, near-miss years, swapped terms, or partial truths.
   - For each incorrect option, include a brief note in "distractor_notes" explaining why an aspirant might mistakenly choose it and why it is wrong.
7. COMPREHENSIVE EXPLANATION:
   - Provide a thorough, authoritative explanation in "explanation" (English) and "explanation_hi" (Hindi) explaining why the correct answer is right, citing the specific Article, Act, or historical fact.
   - Use KaTeX math ($...$) for any formula or equation.

OUTPUT FORMAT:
Respond ONLY with a valid JSON array of question objects matching:
{
  "question_text": "...",
  "question_text_hi": "...",
  "question_type": "mcq",
  "options": [
    { "en": "...", "hi": "..." },
    { "en": "...", "hi": "..." },
    { "en": "...", "hi": "..." },
    { "en": "...", "hi": "..." }
    ${isBpsc ? ',{ "en": "None of the above / More than one of the above", "hi": "उपर्युक्त में से कोई नहीं / उपर्युक्त में से एक से अधिक" }' : ''}
  ],
  "correct_answer": "A",
  "explanation": "...",
  "explanation_hi": "...",
  "distractor_notes": { "B": "...", "C": "..." },
  "subject": "${subject}",
  "difficulty": "${difficulty === 'pcs_advanced' ? 'hard' : difficulty === 'moderate' ? 'medium' : 'hard'}",
  "tags": ["${examTarget.toUpperCase()}", "${subject}", "${topic}"]
}`;

  const prompt = `Generate exactly ${count} authentic ${targetExamLabel} examination questions on the following curriculum:
- Subject: ${subject}
- Main Topic: ${topic}
${subtopic ? `- Specific Sub-topic: ${subtopic}\n` : ''}- Target Standard: ${difficulty}
- Pattern Focus: ${questionMix}

Ensure all ${count} questions are deep, rigorous, authentically phrased, and formatted as a strict JSON array conforming to the specified schema.`;

  const modelsToTry = [...new Set([
    ...models,
    'gemini-2.5-flash',
    'gemini-3.1-flash-lite',
    'gemini-3.5-flash-lite',
    'gemini-flash-lite-latest'
  ].filter(Boolean))];

  let lastError = null;
  for (const model of modelsToTry) {
    for (const apiKey of candidateKeys) {
      const timeoutCtrl = new globalThis.AbortController();
      const timer = setTimeout(() => timeoutCtrl.abort(), 35_000);
      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey
            },
            signal: timeoutCtrl.signal,
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemInstruction }] },
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: {
                responseMimeType: 'application/json',
                temperature: 0.35,
                maxOutputTokens: 8192
              }
            })
          }
        );

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          const errMsg = errorData?.error?.message || `HTTP ${response.status} from ${model}`;
          lastError = new Error(errMsg);
          if (response.status === 404) break; // try next model
          continue;
        }

        const data = await response.json();
        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawText) {
          lastError = new Error('AI returned an empty question batch.');
          continue;
        }

        const parsed = extractJsonArray(rawText);
        if (!Array.isArray(parsed) || parsed.length === 0) {
          lastError = new Error('AI failed to return a valid JSON array.');
          continue;
        }

        const questions = parsed.map((q) => ({
          ...q,
          question_text: typeof q.question_text === 'string' ? stripEmbeddedOptions(q.question_text) : q.question_text,
          question_text_hi: typeof q.question_text_hi === 'string' ? stripEmbeddedOptions(q.question_text_hi) : q.question_text_hi,
          chapter_id: chapterId || null,
          status: 'published',
          usage_scope: 'both'
        }));

        return respond(200, { questions, modelUsed: model });
      } catch (err) {
        lastError = err;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  return respond(502, {
    error: lastError?.message || 'Could not generate questions with PCS Examiner engine.'
  });
}
