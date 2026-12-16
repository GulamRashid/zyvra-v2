export const TEST_PATTERNS = [
  { value: 'standard-4', label: 'Standard 4-Option', optionCount: 4 },
  { value: 'bpsc-classic-5', label: 'BPSC Classic 5-Option', optionCount: 5 },
  { value: 'bpsc-mandatory-e', label: 'BPSC Mandatory Option E Rule', optionCount: 5 }
];

export function normalizeQuizTheme(theme) {
  return ['light', 'sepia', 'dark'].includes(theme) ? theme : 'light';
}

export function applyQuizDocumentTheme(theme, documentRef) {
  const root = documentRef.documentElement;
  const body = documentRef.body;
  const elements = [root, body];
  const previousClasses = elements.map((element) => ({
    dark: element.classList.contains('dark'),
    light: element.classList.contains('light')
  }));
  const previousColorScheme = root.style.colorScheme;
  const isDark = normalizeQuizTheme(theme) === 'dark';

  elements.forEach((element) => {
    element.classList.toggle('dark', isDark);
    element.classList.toggle('light', !isDark);
  });
  root.style.colorScheme = isDark ? 'dark' : 'light';

  return () => {
    elements.forEach((element, index) => {
      element.classList.toggle('dark', previousClasses[index].dark);
      element.classList.toggle('light', previousClasses[index].light);
    });
    root.style.colorScheme = previousColorScheme;
  };
}

export function getQuestionPaletteCounts(questions, responses, subjectFilter = 'ALL') {
  const filteredQuestions = (Array.isArray(questions) ? questions : []).filter((question) => {
    if (subjectFilter === 'ALL') return true;
    return String(question?.subject || question?.section || '').trim() === subjectFilter;
  });
  let answered = 0;
  let marked = 0;

  filteredQuestions.forEach((question) => {
    const response = responses?.[question?.id] || {};
    if (response.selected_option) answered += 1;
    if (response.marked_for_review) marked += 1;
  });

  return {
    total: filteredQuestions.length,
    answered,
    unanswered: filteredQuestions.length - answered,
    marked
  };
}

export function normalizeRpcObject(data) {
  if (Array.isArray(data)) return data[0] || {};
  return data || {};
}

export function getOptionEntries(options) {
  if (typeof options === 'string') {
    try {
      options = JSON.parse(options);
    } catch {
      // ignore non-json options string
    }
  }
  if (Array.isArray(options)) return options.map((option, index) => [String.fromCharCode(65 + index), option]);
  if (options && typeof options === 'object') {
    return Object.entries(options)
      .filter(([key]) => /^[A-E]$/i.test(key))
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, value]) => [key.toUpperCase(), value]);
  }
  return [];
}

export function hasDevanagari(text) {
  return typeof text === 'string' && /[\u0900-\u097F]/.test(text);
}

export function hasLatin(text) {
  return typeof text === 'string' && /[a-zA-Z]/.test(text);
}

export function getQuestionText(value, language = 'en') {
  if (!value) return '';

  if (typeof value === 'string') {
    if (language === 'en') {
      if (hasDevanagari(value) && !hasLatin(value)) {
        return '';
      }
      return value;
    }
    return value;
  }

  if (typeof value === 'object') {
    if (language === 'en') {
      const candidates = [
        value.en,
        value.question_en,
        value.text_en,
        value.question_text_en,
        value.text,
        value.question_text
      ];
      for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim()) {
          if (hasLatin(candidate) || !hasDevanagari(candidate)) {
            return candidate;
          }
        }
      }
      if (typeof value.en === 'string' && value.en.trim() && !hasDevanagari(value.en)) {
        return value.en;
      }
      return '';
    }

    if (language === 'hi') {
      const candidates = [
        value.hi,
        value.question_hi,
        value.text_hi,
        value.question_text_hi,
        value.text,
        value.question_text
      ];
      for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim()) {
          if (hasDevanagari(candidate)) {
            return candidate;
          }
        }
      }
      if (typeof value.hi === 'string' && value.hi.trim()) {
        return value.hi;
      }
      return '';
    }

    return value[language] || value.en || '';
  }

  return '';
}

export function normalizeCorrectAnswer(raw, options = []) {
  if (raw === undefined || raw === null) return '';
  let str = '';
  if (Array.isArray(raw)) {
    str = String(raw[0] ?? '').trim();
  } else if (typeof raw === 'object') {
    str = String(raw.answer || raw.option || raw.value || raw.key || raw.id || raw.correct || '').trim();
  } else {
    str = String(raw).trim();
  }

  // Strip JSON formatting or outer quotes/brackets: e.g. '["A"]' -> 'A', '"A"' -> 'A'
  if (str.startsWith('[') && str.endsWith(']')) {
    str = str.slice(1, -1).trim();
  }
  if ((str.startsWith('"') && str.endsWith('"')) || (str.startsWith("'") && str.endsWith("'"))) {
    str = str.slice(1, -1).trim();
  }

  // 1. Direct option letter match: A, B, C, D, E (or a, b, c, d, e)
  if (/^[A-E]$/i.test(str)) {
    return str.toUpperCase();
  }

  // 2. 1-based numeric: '1' -> 'A', '2' -> 'B', etc.
  if (/^[1-5]$/.test(str)) {
    return String.fromCharCode(65 + Number(str) - 1);
  }

  // 3. 0-based index: '0' -> 'A'
  if (str === '0') {
    return 'A';
  }

  // 4. Option key prefix like "Option A" or "Option (A)" or "(A)"
  const prefixMatch = str.match(/^(?:Option\s*)?\(?([A-E])\)?(?:\s*[:.-]|$)/i);
  if (prefixMatch) {
    return prefixMatch[1].toUpperCase();
  }

  // 5. Match full text against options array or entries
  if (options && (Array.isArray(options) || typeof options === 'object')) {
    const entries = getOptionEntries(options);
    for (const [key, opt] of entries) {
      if (typeof opt === 'string' && opt.trim().toLowerCase() === str.toLowerCase()) {
        return key;
      }
      if (opt && typeof opt === 'object') {
        const en = String(opt.en || opt.text || opt.label || '').trim().toLowerCase();
        const hi = String(opt.hi || opt.text_hi || opt.label || '').trim().toLowerCase();
        if (en && en === str.toLowerCase()) return key;
        if (hi && hi === str.toLowerCase()) return key;
      }
    }
  }

  return str.toUpperCase();
}

export function normalizeImportQuestionText(question) {
  const rawText = typeof question === 'string'
    ? question
    : question?.question_en
      || question?.question_text_en
      || (typeof question?.question_text === 'object'
        ? question.question_text.en || question.question_text.hi
        : question?.question_text)
      || question?.question
      || question?.question_hi
      || question?.question_text_hi
      || '';
  return String(rawText).trim().replace(/\s+/g, ' ').toLowerCase();
}

export function parseImportCsv(text) {
  const records = [];
  let record = [];
  let field = '';
  let inQuotes = false;
  let quoteClosed = false;
  const source = String(text || '').replace(/^\uFEFF/, '');

  const pushField = () => {
    record.push(field.trim());
    field = '';
    quoteClosed = false;
  };

  const pushRecord = () => {
    pushField();
    if (record.some((value) => value.length > 0)) records.push(record);
    record = [];
  };

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (inQuotes) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          quoteClosed = true;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      if (field.trim()) throw new Error('CSV contains a quote inside an unquoted field.');
      inQuotes = true;
    } else if (char === ',' ) {
      pushField();
    } else if ((char === '\n' || char === '\r')) {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      pushRecord();
    } else if (quoteClosed) {
      if (!/\s/.test(char)) throw new Error('CSV contains characters after a closing quote.');
      field += char;
    } else {
      field += char;
    }
  }

  if (inQuotes) throw new Error('CSV contains an unclosed quoted field.');
  if (field.length > 0 || record.length > 0) pushRecord();
  if (records.length < 2) return [];

  const headers = records[0].map((header) => header.toLowerCase().trim());
  return records.slice(1).map((values) => {
    const obj = {};
    headers.forEach((header, index) => {
      if (header) obj[header] = values[index] !== undefined ? values[index].trim() : '';
    });

    const qEn = obj.question_en || obj.question_text_en || obj.text_en || '';
    const qHi = obj.question_hi || obj.question_text_hi || obj.text_hi || obj.question_hindi || '';
    const qRaw = obj.question_text || obj.question || obj.text || '';

    if (qEn) {
      obj.question_text = qEn;
      obj.question_en = qEn;
    } else if (qRaw) {
      if (hasDevanagari(qRaw) && !hasLatin(qRaw)) {
        if (!obj.question_text_hi && !qHi) obj.question_text_hi = qRaw;
      } else {
        obj.question_text = qRaw;
        obj.question_en = qRaw;
      }
    }

    if (qHi) {
      obj.question_text_hi = qHi;
      obj.question_hi = qHi;
    }

    const expEn = obj.explanation_en || obj.explanation_text_en || '';
    const expHi = obj.explanation_hi || obj.explanation_text_hi || obj.explanation_hindi || '';
    if (expEn) obj.explanation_en = expEn;
    if (expHi) obj.explanation_hi = expHi;
    if (!obj.explanation) {
      if (expEn && expHi) {
        obj.explanation = `English: ${expEn}\n\nHindi: ${expHi}`;
      } else {
        obj.explanation = expEn || expHi || '';
      }
    }

    let qType = String(obj.question_type || obj.type || '').trim().toLowerCase();
    if (!['mcq', 'statement', 'matching'].includes(qType)) {
      const combined = `${obj.question_text || ''} ${obj.question_text_hi || ''}`.trim();
      if (/(?:Column|List|स्तंभ|सूची) *(?:[-–—] *)?(?:I|1)\b/i.test(combined) && /(?:Column|List|स्तंभ|सूची) *(?:[-–—] *)?(?:II|2)\b/i.test(combined)) {
        qType = 'matching';
      } else if (/(?:^|\s|[|;])(?:\([1-9ivx]+\)|[1-9ivx]+\.)(?=\s+\S)/i.test(combined) && /(?:^|\s|[|;])(?:\([A-Ea-e]\)|[A-Ea-e]\.)(?=\s+\S)/i.test(combined)) {
        qType = 'matching';
      } else if (/(?:^|\s|[|;])(?:\(([1-9ivxlcdm]+)\)|([1-9ivxlcdm]+)\.)(?=\s+\S)/i.test(combined) && /(?:statements?|कथन|उपर्युक्त|Which of)/i.test(combined)) {
        qType = 'statement';
      } else {
        qType = 'mcq';
      }
    }
    obj.question_type = qType;

    if (!obj.options) {
      const options = [];
      ['a', 'b', 'c', 'd', 'e'].forEach((letter) => {
        let en = obj[`option_${letter}_en`] ?? obj[`option_${letter}`] ?? obj[`${letter}_en`] ?? obj[letter] ?? '';
        let hi = obj[`option_${letter}_hi`] ?? obj[`${letter}_hi`] ?? obj[`option_${letter}_hindi`] ?? '';
        if (hasDevanagari(en) && !hasLatin(en)) {
          if (!hi) hi = en;
          en = '';
        }
        if (en !== '' || hi !== '') options.push({ en, hi });
      });
      if (options.length) obj.options = options;
    } else if (typeof obj.options === 'string') {
      try {
        obj.options = JSON.parse(obj.options);
      } catch {
        // Validation reports the malformed options value.
      }
    }

    if (typeof obj.tags === 'string' && obj.tags) {
      obj.tags = obj.tags.split(';').join(',').split(',').map((tag) => tag.trim()).filter(Boolean);
    }
    return obj;
  });
}

export function sanitizeLiveQuestion(question) {
  const source = question || {};
  const safeQuestion = { ...source };
  for (const key of ['id', 'question_id', 'question_text', 'question_text_en', 'question_text_hi', 'question_en', 'question_hi', 'text', 'text_hi', 'subject', 'topic', 'tags', 'passage', 'image_url', 'language', 'explanation', 'explanation_en', 'explanation_hi', 'correct_answer', 'correct_option', 'answer', 'distractor_notes']) {
    if (source[key] !== undefined && source[key] !== null) safeQuestion[key] = source[key];
  }
  safeQuestion.id = safeQuestion.id || safeQuestion.question_id;

  // Resolve English candidate
  const rawQEn = source.question_en
    || source.question_text_en
    || source.text_en
    || (typeof source.question_text === 'object' ? source.question_text?.en : null)
    || (typeof source.text === 'object' ? source.text?.en : null)
    || (typeof source.question_text === 'string' ? source.question_text : '')
    || (typeof source.text === 'string' ? source.text : '');

  // Resolve Hindi candidate
  const rawQHi = source.question_hi
    || source.question_text_hi
    || source.text_hi
    || (typeof source.question_text === 'object' ? source.question_text?.hi : null)
    || (typeof source.text === 'object' ? source.text?.hi : null)
    || '';

  let resolvedEn = typeof rawQEn === 'string' ? rawQEn : '';
  let resolvedHi = typeof rawQHi === 'string' ? rawQHi : '';

  // If resolvedEn contains pure Devanagari and no Latin, but resolvedHi is empty,
  // it was mistakenly put in the English slot: route to Hindi!
  if (hasDevanagari(resolvedEn) && !hasLatin(resolvedEn)) {
    if (!resolvedHi) resolvedHi = resolvedEn;
    const altEn = source.question_en || source.question_text_en || source.text_en;
    resolvedEn = (typeof altEn === 'string' && hasLatin(altEn)) ? altEn : '';
  }

  // If resolvedHi contains Latin and no Devanagari while resolvedEn is empty, swap
  if (hasLatin(resolvedHi) && !hasDevanagari(resolvedHi) && !resolvedEn) {
    resolvedEn = resolvedHi;
    resolvedHi = '';
  }

  safeQuestion.question_text = {
    en: resolvedEn,
    hi: resolvedHi
  };
  safeQuestion.question_en = resolvedEn;
  safeQuestion.question_text_en = resolvedEn;
  safeQuestion.question_hi = resolvedHi;
  safeQuestion.question_text_hi = resolvedHi;

  // Options sanitization
  let rawOptions = source.options;
  if (typeof rawOptions === 'string') {
    try {
      rawOptions = JSON.parse(rawOptions);
    } catch {
      // ignore non-json options string
    }
  }

  // Handle { en: [...], hi: [...] } parallel arrays
  if (rawOptions && typeof rawOptions === 'object' && !Array.isArray(rawOptions) && (Array.isArray(rawOptions.en) || Array.isArray(rawOptions.hi))) {
    const enArr = Array.isArray(rawOptions.en) ? rawOptions.en : [];
    const hiArr = Array.isArray(rawOptions.hi) ? rawOptions.hi : [];
    const maxLen = Math.max(enArr.length, hiArr.length);
    rawOptions = Array.from({ length: maxLen }, (_, i) => ({
      en: enArr[i] || '',
      hi: hiArr[i] || ''
    }));
  }

  // Fallback to option_a ... option_e if rawOptions is null or empty
  const hasValidRawOptions = rawOptions != null && (
    Array.isArray(rawOptions) ? rawOptions.length > 0 : (typeof rawOptions === 'object' && Object.keys(rawOptions).length > 0)
  );
  if (!hasValidRawOptions && ['A', 'B', 'C', 'D', 'E'].some((key) => {
    const k = key.toLowerCase();
    return source[`option_${k}`] !== undefined || source[`option_${k}_en`] !== undefined || source[`option_${k}_hi`] !== undefined;
  })) {
    rawOptions = ['A', 'B', 'C', 'D', 'E']
      .filter((key) => {
        const k = key.toLowerCase();
        return source[`option_${k}`] !== undefined || source[`option_${k}_en`] !== undefined || source[`option_${k}_hi`] !== undefined;
      })
      .map((key) => {
        const k = key.toLowerCase();
        return {
          id: key,
          en: source[`option_${k}_en`] || source[`option_${k}`] || '',
          hi: source[`option_${k}_hi`] || source[`option_${k}`] || ''
        };
      });
  }

  const sanitizeOption = (option) => {
    if (!option) return { en: '', hi: '' };
    if (typeof option === 'string') {
      if (hasDevanagari(option) && !hasLatin(option)) {
        return { en: '', hi: option };
      }
      return { en: option, hi: '' };
    }
    let optEn = String(option.en || option.text || option.label || option.value || '').trim();
    let optHi = String(option.hi || option.text_hi || '').trim();

    if (hasDevanagari(optEn) && !hasLatin(optEn)) {
      if (!optHi) optHi = optEn;
      optEn = hasLatin(option.en) ? option.en : '';
    }
    if (hasLatin(optHi) && !hasDevanagari(optHi) && !optEn) {
      optEn = optHi;
      optHi = '';
    }

    return typeof option === 'object' ? { ...option, en: optEn, hi: optHi } : { en: optEn, hi: optHi };
  };

  if (Array.isArray(rawOptions)) {
    safeQuestion.options = rawOptions.map(sanitizeOption);
  } else if (rawOptions && typeof rawOptions === 'object') {
    safeQuestion.options = Object.fromEntries(
      Object.entries(rawOptions)
        .filter(([key]) => /^[A-E]$/i.test(key))
        .map(([key, value]) => [key.toUpperCase(), sanitizeOption(value)])
    );
  } else {
    safeQuestion.options = [];
  }

  // Authoritative correct answer resolution and normalization
  const rawCorrect =
    source.correct_answer ??
    source.correct_option ??
    source.answer ??
    source.right_option ??
    source.ans ??
    source.correctOption ??
    source.correctAnswer ??
    source.correct;

  const normalizedAnswer = normalizeCorrectAnswer(rawCorrect, safeQuestion.options);
  if (normalizedAnswer) {
    safeQuestion.correct_answer = normalizedAnswer;
    safeQuestion.correct_option = normalizedAnswer;
    safeQuestion.answer = normalizedAnswer;
  }

  return safeQuestion;
}

export function validateImportQuestion(question, index, seenIds = new Set(), seenQuestionTexts = new Set()) {
  const errors = [];
  if (!question || typeof question !== 'object' || Array.isArray(question)) {
    return { valid: false, errors: [`Row ${index + 1}: must be a question object.`] };
  }
  const qText = question.question_text || question.question_en || question.question_text_en || question.question;
  if (!qText || (typeof qText === 'string' && !qText.trim()) || (typeof qText === 'object' && !qText.en && !qText.hi)) {
    errors.push('question_text (or question_en) is required.');
  }
  if (!Array.isArray(question.options) || ![4, 5].includes(question.options.length)) errors.push('options must contain exactly 4 or 5 values.');
  else if (question.options.some((option) => {
    if (typeof option === 'string') return !option.trim();
    return typeof option !== 'object' || !option || !(option.en || option.text || option.hi || option.text_hi);
  })) errors.push('each option must contain non-empty text.');
  const answer = question.correct_answer;
  if (typeof question.subject !== 'string' || !question.subject.trim()) errors.push('subject is required.');
  const allowedAnswers = Array.isArray(question.options) ? question.options.map((_, optionIndex) => String.fromCharCode(65 + optionIndex)) : [];
  const normalizedAnswer = Array.isArray(answer) ? answer : [answer];
  if (!normalizedAnswer.length || normalizedAnswer.some((value) => !allowedAnswers.includes(String(value).toUpperCase()))) errors.push('correct_answer must be an option letter present in options.');
  if (question.difficulty && !['easy', 'medium', 'hard'].includes(String(question.difficulty).toLowerCase())) errors.push('difficulty must be easy, medium or hard.');
  if (question.question_type && !['mcq', 'statement', 'matching'].includes(String(question.question_type).toLowerCase())) {
    errors.push('question_type must be mcq, statement, or matching.');
  }
  if (question.id && seenIds.has(String(question.id))) errors.push('duplicate question id in import.');
  if (question.id) seenIds.add(String(question.id));
  const normalizedText = normalizeImportQuestionText(question);
  if (normalizedText && seenQuestionTexts.has(normalizedText)) errors.push('duplicate question text in import or question bank.');
  if (normalizedText) seenQuestionTexts.add(normalizedText);
  return { valid: errors.length === 0, errors: errors.map((message) => `Row ${index + 1}: ${message}`) };
}

export function unwrapRpcPayload(data) {
  const value = normalizeRpcObject(data);
  if (Array.isArray(data)) return data;
  for (const key of ['questions', 'result', 'attempt', 'data']) {
    if (Array.isArray(value[key])) return value[key];
    if (value[key] && typeof value[key] === 'object') return value[key];
  }
  return value;
}

function cleanLanguagePrefix(text, lang) {
  if (!text || typeof text !== 'string') return '';
  let str = text.trim();
  if (lang === 'hi') {
    str = str.replace(/^(?:Hindi|HI|हिंदी|हिन्दी)\s*[:：\-–—]\s*/i, '');
  } else {
    str = str.replace(/^(?:English|EN|अंग्रेजी|अंग्रेज़ी)\s*[:：\-–—]\s*/i, '');
  }
  return str.trim();
}

function splitBilingualSections(text, includeHindiWords = true) {
  const headerRe = includeHindiWords
    ? /^(English|EN|अंग्रेजी|अंग्रेज़ी|Hindi|HI|हिंदी|हिन्दी)[\t ]*[:：\-–—]/i
    : /^(English|EN|Hindi|HI)[\t ]*[:：\-–—]/i;
  const isHindiLabel = (label) => /^(hi|hindi|हिंदी|हिन्दी)$/i.test(label);

  const lines = String(text || '').split('\n');
  let active = null;
  let hasEn = false;
  let hasHi = false;
  const enLines = [];
  const hiLines = [];
  const withoutEnLines = [];
  const withoutHiLines = [];

  for (const line of lines) {
    const trimmedStart = line.trimStart();
    const match = headerRe.exec(trimmedStart);
    if (match) {
      const rest = trimmedStart.slice(match[0].length).trimStart();
      if (isHindiLabel(match[1])) {
        active = 'hi';
        hasHi = true;
        hiLines.push(rest);
        withoutEnLines.push(line);
      } else {
        active = 'en';
        hasEn = true;
        enLines.push(rest);
        withoutHiLines.push(line);
      }
      continue;
    }

    if (active === 'en') {
      enLines.push(line);
      withoutHiLines.push(line);
    } else if (active === 'hi') {
      hiLines.push(line);
      withoutEnLines.push(line);
    } else {
      withoutEnLines.push(line);
      withoutHiLines.push(line);
    }
  }

  return {
    enText: hasEn ? enLines.join('\n').trim() : '',
    hiText: hasHi ? hiLines.join('\n').trim() : '',
    hasEn,
    hasHi,
    withoutEn: withoutEnLines.join('\n').trim(),
    withoutHi: withoutHiLines.join('\n').trim()
  };
}

function stripSurroundingBoldMarkers(str) {
  let left = str.length;
  while (left > 0 && (str[left - 1] === '*' || str[left - 1] === ' ')) left -= 1;
  return str.slice(0, left);
}

function replaceTierMarkers(text, sectionTitles) {
  const tierStartRe = /\[ *Tier +\d+ *:/i;
  let result = '';
  let cursor = 0;

  while (cursor < text.length) {
    const m = tierStartRe.exec(text.slice(cursor));
    if (!m) {
      result += text.slice(cursor);
      break;
    }
    const markerIdx = cursor + m.index;
    const closeIdx = text.indexOf(']', markerIdx + m[0].length);
    if (closeIdx === -1) {
      result += text.slice(cursor);
      break;
    }

    const prefix = stripSurroundingBoldMarkers(text.slice(cursor, markerIdx));
    const title = text.slice(markerIdx + m[0].length, closeIdx).trim();
    const displayTitle = sectionTitles[title.toLowerCase()] || title;
    let after = closeIdx + 1;
    while (after < text.length && (text[after] === ' ' || text[after] === '*')) {
      after += 1;
    }
    result += `${prefix}\n\n**${displayTitle}**\n`;
    cursor = after;
  }

  return result;
}

/**
 * Extracts and filters explanations by language:
 * - When language === 'hi', extracts ONLY Hindi explanation (stripping 'Hindi:' prefix)
 * - When language === 'en', extracts ONLY English explanation (stripping 'English:' prefix)
 */
export function extractLocalizedExplanation(rawExplanation, language = 'en', question = null) {
  // 1. Direct language-specific fields on question
  if (language === 'hi') {
    if (question?.explanation_hi && typeof question.explanation_hi === 'string' && question.explanation_hi.trim()) {
      return cleanLanguagePrefix(question.explanation_hi, 'hi');
    }
  } else {
    if (question?.explanation_en && typeof question.explanation_en === 'string' && question.explanation_en.trim()) {
      return cleanLanguagePrefix(question.explanation_en, 'en');
    }
  }

  // 2. Object format: { en: '...', hi: '...' }
  if (rawExplanation && typeof rawExplanation === 'object') {
    if (language === 'hi' && (rawExplanation.hi || rawExplanation.text_hi)) {
      return cleanLanguagePrefix(rawExplanation.hi || rawExplanation.text_hi, 'hi');
    }
    if (language === 'en' && (rawExplanation.en || rawExplanation.text_en || rawExplanation.text)) {
      return cleanLanguagePrefix(rawExplanation.en || rawExplanation.text_en || rawExplanation.text, 'en');
    }
  }

  const text = typeof rawExplanation === 'string' ? rawExplanation.trim() : '';
  if (!text) return '';

  // 3. Combined string format: "English: ... \n Hindi: ..."
  const { enText, hiText, hasEn, hasHi, withoutEn, withoutHi } = splitBilingualSections(text, true);

  if (language === 'hi') {
    if (hiText) {
      return cleanLanguagePrefix(hiText, 'hi');
    }
    // If no explicit header, but text contains Devanagari, return cleaned text
    if (hasDevanagari(text) && !hasEn) {
      return cleanLanguagePrefix(text, 'hi');
    }
    // If there is an English header, strip the English section out
    if (hasEn) {
      return cleanLanguagePrefix(withoutEn, 'hi');
    }
    // Never silently show English while the student has selected Hindi.
    return '';
  } else {
    // English
    if (enText) {
      return cleanLanguagePrefix(enText, 'en');
    }
    // If there's an explicit Hindi section in the text, strip it out completely
    if (hasHi) {
      return cleanLanguagePrefix(withoutHi, 'en');
    }
    return cleanLanguagePrefix(text, 'en');
  }
}

export function sanitizeQuizExplanationForDisplay(explanation, language = 'en') {
  if (typeof explanation !== 'string' || !explanation.trim()) return '';

  const isHindi = language === 'hi';
  const sectionTitles = {
    'source citation': isHindi ? 'स्रोत' : 'Source',
    source: isHindi ? 'स्रोत' : 'Source',
    'concept breakdown': isHindi ? 'अवधारणा समझें' : 'Concept breakdown',
    'distractor trap autopsy': isHindi ? 'गलत विकल्पों का विश्लेषण' : 'Why other options are misleading',
    "topper's exam-hall strategy": isHindi ? 'परीक्षा में ध्यान रखें' : 'Exam strategy'
  };

  return replaceTierMarkers(explanation, sectionTitles)
    .replace(/\bTier +(\d+): */gi, (_match, tier) => (
      Number(tier) === 1
        ? `**${isHindi ? 'स्रोत' : 'Source'}:** `
        : '\n\n'
    ))
    .replace(/\bTrap *\[ *TRAP_?\d+_[A-Z0-9_]+ *\|([^\]\n]+)\] *: */gi, (_match, title) => (
      `${isHindi ? 'भ्रम' : 'Trap'}: ${title.trim()}: `
    ))
    .replace(/\bTrap *\[ *TRAP_?\d+_[A-Z0-9_]+ *\|([^\]\n]+)\] */gi, (_match, title) => (
      `${isHindi ? 'भ्रम' : 'Trap'}: ${title.trim()} `
    ))
    .replace(/\bTrap *\[ *TRAP_?\d+_[A-Z0-9_]+ *\] *\| */gi, isHindi ? 'भ्रम: ' : 'Trap: ')
    .replace(/\[ *TRAP_?\d+_[A-Z0-9_]+ *\]/gi, '')
    .split('\n')
    .map((line) => line.replace(/^ *[-*] +/, '• ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extracts distractor notes for a specific language
 */
export function extractLocalizedDistractorNote(note, language = 'en') {
  if (!note) return '';
  if (typeof note === 'object') {
    return language === 'hi'
      ? cleanLanguagePrefix(note.hi || note.text_hi || '', 'hi')
      : cleanLanguagePrefix(note.en || note.text || '', 'en');
  }
  const str = String(note).trim();

  // Pattern: "Hindi text / English text" or "English text / Hindi text"
  if (str.includes(' / ') || str.includes(' | ')) {
    const delim = str.includes(' | ') ? ' | ' : ' / ';
    const parts = str.split(delim).map((p) => p.trim());
    if (parts.length >= 2) {
      const part0Dev = hasDevanagari(parts[0]);
      const part1Dev = hasDevanagari(parts[1]);
      if (part0Dev && !part1Dev) {
        return cleanLanguagePrefix(language === 'hi' ? parts[0] : parts[1], language);
      }
      if (!part0Dev && part1Dev) {
        return cleanLanguagePrefix(language === 'hi' ? parts[1] : parts[0], language);
      }
    }
  }

  // Header patterns: "English: ... \n Hindi: ..."
  const { enText, hiText, hasEn, hasHi, withoutHi } = splitBilingualSections(str, false);
  if (language === 'hi' && hasHi) return cleanLanguagePrefix(hiText, 'hi');
  if (language === 'en' && hasEn) return cleanLanguagePrefix(enText, 'en');
  if (language === 'en' && hasHi) return cleanLanguagePrefix(withoutHi, 'en');

  if ((language === 'hi' && !hasDevanagari(str)) || (language !== 'hi' && hasDevanagari(str) && !hasLatin(str))) return '';

  return cleanLanguagePrefix(str, language);
}

/**
 * Parses explanation, distractor notes, and references from markdown/JSON
 */
export function parseStructuredExplanation(rawExplanation, distractorNotes = null, rawReference = null, language = 'en', question = null) {
  const localizedExp = extractLocalizedExplanation(rawExplanation, language, question) || '';

  // 1. Check for Reference / Source in text or question
  let reference = rawReference || question?.reference || question?.source || '';
  let cleanedExplanation = localizedExp;

  const refRegex = /(?:^|\n) *(?:Reference|Source|स्रोत|सन्दर्भ) *[:：\-–—] *([^\n]+)/i;
  const refMatch = cleanedExplanation.match(refRegex);
  if (refMatch) {
    if (!reference) reference = refMatch[1].trim();
    cleanedExplanation = cleanedExplanation.replace(refRegex, '').trim();
  }

  // 2. Check for Distractor notes in distractorNotes parameter
  const parsedDistractors = {};
  if (distractorNotes && typeof distractorNotes === 'object') {
    Object.entries(distractorNotes).forEach(([key, note]) => {
      const parsed = extractLocalizedDistractorNote(note, language);
      if (parsed) parsedDistractors[key.toUpperCase()] = parsed;
    });
  }

  // 3. If no distractor notes from object, parse from markdown sections inside explanation text
  const whyWrongRegex = /(?:^|\n) *(?:###? *)?(?:Why other options are wrong|Option Analysis|अन्य विकल्प क्यों गलत हैं\??|विकल्प विश्लेषण) *[:：\-–—]? *([\s\S]*)/i;
  const whyWrongMatch = cleanedExplanation.match(whyWrongRegex);

  if (whyWrongMatch) {
    const whyWrongSection = whyWrongMatch[1];
    cleanedExplanation = cleanedExplanation.slice(0, whyWrongMatch.index).trim();

    // Parse individual options from this section e.g. "• A: ...", "A. ...", "- Option A: ..."
    const optionPrefixRegex = /^([A-E])[\t ]*[:.\-–—)]+/i;
    for (const rawLine of whyWrongSection.split('\n')) {
      const cleanedLine = rawLine.trim().replace(/^[-*•]\s*/, '').replace(/^Option\s+/i, '');
      const match = optionPrefixRegex.exec(cleanedLine);
      if (match) {
        const optKey = match[1].toUpperCase();
        const optReason = cleanedLine.slice(match[0].length).trim();
        if (optReason && !parsedDistractors[optKey]) {
          parsedDistractors[optKey] = optReason;
        }
      }
    }
  }

  // Fallback reference if none provided: generate contextual reference from question subject & topic
  if (!reference && question?.subject) {
    reference = `${question.subject} – Chapter: ${question.topic || question.chapter || 'Fundamentals'}, NCERT / Core Reference`;
  }

  return {
    mainExplanation: sanitizeQuizExplanationForDisplay(cleanedExplanation || localizedExp, language),
    distractorNotes: Object.fromEntries(
      Object.entries(parsedDistractors).map(([key, note]) => [
        key,
        sanitizeQuizExplanationForDisplay(note, language)
      ])
    ),
    reference: reference
  };
}

/**
 * Quiz Engine Permanent Answer Lock & Evaluation State Helpers
 */
export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isOptionUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function normalizeOptionKey(key) {
  if (!key) return '';
  if (isOptionUuid(String(key))) return '';
  const str = String(key).trim().toUpperCase();
  const match = str.match(/(?:OPTION\s*)?([A-E])/i);
  return match ? match[1].toUpperCase() : str;
}

/**
 * Grade responses using stable option UUIDs (supporting shuffled option order),
 * with backward-compatible fallback to legacy 'A'..'E' option keys.
 */
export function gradeShuffledResponses({
  questions = [],
  responses = [],
  positiveMarks = 1,
  negativeMarks = 0.25,
  mandatoryOptionE = false,
  blankPenalty = 0
} = {}) {
  const responseByQ = new Map(
    (responses || []).map((r) => [String(r.question_id), r])
  );
  let score = 0;
  let maxScore = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let blankCount = 0;

  for (const q of questions || []) {
    const qMarks = Number(q.marks ?? positiveMarks ?? 1);
    maxScore += qMarks;
    const resp = responseByQ.get(String(q.id));
    const opts = Array.isArray(q.options) ? q.options : [];
    const selectedIds = Array.isArray(resp?.selected_option_ids) ? resp.selected_option_ids.filter(Boolean) : [];

    let selectedOpt = null;
    if (selectedIds.length > 0) {
      selectedOpt = opts.find((o) => o?.id && selectedIds.includes(o.id)) || null;
    } else if (resp?.selected_option) {
      const norm = normalizeOptionKey(resp.selected_option);
      selectedOpt = opts.find((o, idx) => (o?.option_key || String.fromCharCode(65 + idx)) === norm) || null;
    }

    const optKey = selectedOpt?.option_key
      || (selectedOpt ? String.fromCharCode(65 + opts.indexOf(selectedOpt)) : normalizeOptionKey(resp?.selected_option));

    if (!selectedOpt && !optKey) {
      blankCount += 1;
      if ((mandatoryOptionE || opts.length === 5) && blankPenalty > 0) {
        score -= blankPenalty;
      }
      continue;
    }

    if ((mandatoryOptionE || opts.length === 5) && optKey === 'E') {
      blankCount += 1;
      continue;
    }

    const isCorrect = selectedOpt
      ? Boolean(selectedOpt.is_correct)
      : normalizeOptionKey(q.correct_answer) === optKey;

    if (isCorrect) {
      correctCount += 1;
      score += qMarks;
    } else {
      incorrectCount += 1;
      score -= negativeMarks;
    }
  }

  return {
    score: Number(score.toFixed(4)),
    maxScore: Number(maxScore.toFixed(4)),
    correctCount,
    incorrectCount,
    blankCount
  };
}

export function isQuestionLocked(questionId, lockedRefOrMap, responses = null) {
  if (!questionId) return false;
  if (lockedRefOrMap instanceof Map) {
    if (lockedRefOrMap.has(questionId) && lockedRefOrMap.get(questionId) !== null) return true;
  } else if (lockedRefOrMap && typeof lockedRefOrMap === 'object') {
    if (lockedRefOrMap[questionId] !== undefined && lockedRefOrMap[questionId] !== null) return true;
  }
  if (responses && responses[questionId]) {
    const selected = responses[questionId]?.selected_option ?? responses[questionId]?.selectedOption;
    if (selected !== undefined && selected !== null && String(selected).trim() !== '') {
      return true;
    }
  }
  return false;
}

export function resolveOptionEvaluationState({
  optionKey,
  selectedOption,
  isImmediate = false,
  correctAnswer = null,
  isEvaluating = false
}) {
  const normKey = normalizeOptionKey(optionKey);
  const normSelected = normalizeOptionKey(selectedOption);
  const normCorrect = normalizeOptionKey(correctAnswer);

  const isSelected = Boolean(normSelected && normSelected === normKey);
  const isLocked = Boolean(normSelected);
  const hasAuthoritativeKey = Boolean(normCorrect);

  // In immediate mode, evaluation ONLY happens when authoritative key is available
  const isCorrect = Boolean(isImmediate && hasAuthoritativeKey && normCorrect === normKey);
  // Wrong ONLY when authoritative key is present, option is selected, and it does NOT match
  const isWrong = Boolean(isImmediate && hasAuthoritativeKey && isSelected && normCorrect !== normKey);

  return {
    optionKey: normKey,
    selectedOption: normSelected,
    correctAnswer: normCorrect,
    isSelected,
    isLocked,
    hasAuthoritativeKey,
    isEvaluating: Boolean(isEvaluating && isSelected && !hasAuthoritativeKey),
    isCorrect,
    isWrong
  };
}

export function mergeLockedAnswers(existingAnswers = {}, incomingAnswers = {}) {
  const merged = { ...(incomingAnswers || {}) };
  // Permanent lock: any question that already had a non-null answer cannot be modified or cleared
  Object.entries(existingAnswers || {}).forEach(([qId, val]) => {
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      merged[qId] = val;
    }
  });
  return merged;
}

export function getAnsweredQuestionCount(attempt = {}) {
  const explicit = Number(attempt.attempted_count ?? attempt.answered_count ?? attempt.total_answered);
  if (Number.isFinite(explicit) && explicit >= 0) return explicit;

  let state = attempt.state_json || {};
  if (typeof state === 'string') {
    try { state = JSON.parse(state); } catch { state = {}; }
  }

  const answers = state.answers || attempt.answers || {};
  const responses = state.responses || attempt.responses || {};
  const questionIds = new Set([...Object.keys(answers), ...Object.keys(responses)]);
  let count = 0;
  questionIds.forEach((id) => {
    const answer = answers[id];
    const response = responses[id];
    const selected = response?.selected_option ?? response?.selected_answer ?? response?.answer
      ?? (typeof response === 'string' ? response : null)
      ?? answer?.selected_option ?? answer?.selected_answer ?? answer?.answer
      ?? (typeof answer === 'string' ? answer : null);
    if (selected !== null && selected !== undefined && String(selected).trim() !== '') count += 1;
  });
  return count;
}

export function formatScore(score) {
  if (score === null || score === undefined || Number.isNaN(Number(score))) return '0';
  const num = Number(score);
  if (Math.abs(num) < 0.0001) return '0';
  const rounded = Math.round((num + Number.EPSILON) * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(Number(rounded.toFixed(2)));
}

export function calculateTestScore({
  questions = [],
  responses = {},
  positiveMarks = 1,
  negativeMarks = 0.25,
  mandatoryOptionEPenalty = 0
} = {}) {
  const posMark = Math.max(0, Number(positiveMarks) || 1);
  const negMark = Math.max(0, Number(negativeMarks) || 0);
  const optionEPenalty = Math.max(0, Number(mandatoryOptionEPenalty) || 0);

  let correctCount = 0;
  let incorrectCount = 0;
  let unattemptedCount = 0;
  let optionEPenaltyCount = 0;

  (questions || []).forEach((q) => {
    const qId = q.id || q.question_id;
    const resp = responses?.[qId];
    const selected = resp?.selected_option ?? resp?.selectedOption ?? (typeof resp === 'string' ? resp : null);
    const normSelected = normalizeOptionKey(selected);
    const rawCorrect = q.correct_answer ?? q.correct_option ?? q.answer;
    const normCorrect = normalizeCorrectAnswer(rawCorrect, q.options);

    if (normSelected) {
      if (normCorrect && normSelected === normCorrect) {
        correctCount += 1;
      } else {
        incorrectCount += 1;
      }
    } else {
      unattemptedCount += 1;
      if (optionEPenalty > 0) {
        optionEPenaltyCount += 1;
      }
    }
  });

  const grossPositive = correctCount * posMark;
  const grossNegative = (incorrectCount * negMark) + (optionEPenaltyCount * optionEPenalty);
  const rawScore = grossPositive - grossNegative;
  const netScore = Math.round((rawScore + Number.EPSILON) * 100) / 100;
  const maxScore = Math.round((questions.length * posMark + Number.EPSILON) * 100) / 100;
  const percentage = maxScore > 0 ? Math.max(0, Math.round((netScore / maxScore) * 100)) : 0;

  return {
    correctCount,
    incorrectCount,
    unattemptedCount,
    optionEPenaltyCount,
    totalQuestions: questions.length,
    grossPositive: Math.round((grossPositive + Number.EPSILON) * 100) / 100,
    grossNegative: Math.round((grossNegative + Number.EPSILON) * 100) / 100,
    score: netScore,
    maxScore,
    percentage,
    formattedScore: formatScore(netScore)
  };
}

export function resolveSolutionStatus(item) {
  if (!item || typeof item !== 'object') {
    return {
      selected: null,
      chosenKey: null,
      hasSelection: false,
      correctKey: '',
      isCorrect: false,
      isIncorrect: false,
      isUnattempted: true
    };
  }

  const optsList = getOptionEntries(item.options || item.question?.options);
  const selectedIds = Array.isArray(item.student_selected_ids) ? item.student_selected_ids : [];
  const correctIds = Array.isArray(item.correct_option_ids) ? item.correct_option_ids : [];

  const selected = item.student_selected ?? item.selected_option ?? item.response?.selected_option ?? item.selected_answers ?? null;
  const rawCorrect = item.correct_answer ?? item.answer_key ?? item.correct_option ?? item.question?.correct_answer ?? item.question?.answer ?? item.question?.correct_option ?? null;
  let correctKey = normalizeCorrectAnswer(rawCorrect, item.options || item.question?.options);
  if (!correctKey && optsList.length > 0) {
    const matchedCorrectEntry = optsList.find(([, opt]) => opt?.is_correct === true || (opt?.id && correctIds.includes(opt.id)));
    if (matchedCorrectEntry) correctKey = matchedCorrectEntry[0];
  }

  let chosenKey = Array.isArray(selected) ? selected[0] : selected;
  if ((!chosenKey || String(chosenKey).trim() === '') && selectedIds.length > 0 && optsList.length > 0) {
    const matchedSelEntry = optsList.find(([, opt]) => opt?.id && selectedIds.includes(opt.id));
    if (matchedSelEntry) chosenKey = matchedSelEntry[0];
  }
  const hasSelection = (Array.isArray(selected) ? selected.length > 0 : (chosenKey !== null && chosenKey !== undefined && String(chosenKey).trim() !== '')) || selectedIds.length > 0;

  const normChosen = chosenKey ? normalizeOptionKey(chosenKey) : null;
  const normCorrect = correctKey ? normalizeOptionKey(correctKey) : '';

  const isCorrect = (typeof item.is_correct === 'boolean' ? item.is_correct : undefined)
    ?? (typeof item.response?.is_correct === 'boolean' ? item.response.is_correct : undefined)
    ?? (hasSelection && Boolean(normCorrect) && normChosen === normCorrect);

  return {
    selected,
    chosenKey: normChosen,
    hasSelection: Boolean(hasSelection),
    correctKey: normCorrect,
    isCorrect: Boolean(isCorrect),
    isIncorrect: Boolean(hasSelection && !isCorrect),
    isUnattempted: !hasSelection
  };
}

export function formatTime(seconds) {
  const safeSecs = Math.max(0, Number(seconds) || 0);
  const hrs = Math.floor(safeSecs / 3600);
  const mins = Math.floor((safeSecs % 3600) / 60);
  const secs = Math.floor(safeSecs % 60);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function calculateSubjectWiseScores({
  questions = [],
  responses = {},
  positiveMarks = 1,
  negativeMarks = 0.25
} = {}) {
  const map = new Map();

  (questions || []).forEach((q) => {
    const subject = String(q.subject || q.section || 'General').trim() || 'General';
    if (!map.has(subject)) {
      map.set(subject, {
        subject,
        total: 0,
        answered: 0,
        correct: 0,
        incorrect: 0,
        unattempted: 0,
        score: 0
      });
    }
    const entry = map.get(subject);
    entry.total += 1;

    const qId = q.id || q.question_id;
    const resp = responses?.[qId];
    const selected = resp?.selected_option ?? resp?.selectedOption ?? (typeof resp === 'string' ? resp : null);
    const normSelected = normalizeOptionKey(selected);
    const rawCorrect = q.correct_answer ?? q.correct_option ?? q.answer;
    const normCorrect = normalizeCorrectAnswer(rawCorrect, q.options);

    if (normSelected) {
      entry.answered += 1;
      if (normCorrect && normSelected === normCorrect) {
        entry.correct += 1;
        entry.score += Number(positiveMarks) || 1;
      } else {
        entry.incorrect += 1;
        entry.score -= Number(negativeMarks) || 0;
      }
    } else {
      entry.unattempted += 1;
    }
  });

  return Array.from(map.values()).map((s) => ({
    ...s,
    score: Math.round((s.score + Number.EPSILON) * 100) / 100,
    accuracy: s.answered > 0 ? Math.round((s.correct / s.answered) * 100) : 0,
    formattedScore: formatScore(s.score)
  }));
}

/**
 * Mutual-exclusive 5-state palette counts where every question belongs to
 * exactly one state so the sum always equals total.
 */
export function getDetailedPaletteCounts(questions = [], responses = {}, visitedQuestions = new Set(), subjectFilter = 'ALL') {
  const filteredQuestions = (Array.isArray(questions) ? questions : []).filter((question) => {
    if (subjectFilter === 'ALL') return true;
    return String(question?.subject || question?.section || '').trim() === subjectFilter;
  });

  let answered = 0;
  let markedAndAnswered = 0;
  let marked = 0;
  let notAnswered = 0;
  let notVisited = 0;

  filteredQuestions.forEach((question) => {
    const qId = question?.id;
    const response = responses?.[qId] || {};
    const hasAnswer = Boolean(response.selected_option || response.selected_option_id);
    const isMarked = Boolean(response.marked_for_review);
    const isVisited = visitedQuestions instanceof Set ? visitedQuestions.has(qId) : Boolean(visitedQuestions?.[qId]);

    if (hasAnswer && isMarked) {
      markedAndAnswered += 1;
    } else if (hasAnswer) {
      answered += 1;
    } else if (isMarked) {
      marked += 1;
    } else if (isVisited) {
      notAnswered += 1;
    } else {
      notVisited += 1;
    }
  });

  return {
    total: filteredQuestions.length,
    answered,
    markedAndAnswered,
    marked,
    notAnswered,
    notVisited
  };
}

const PINNED_OPTION_PATTERN = /\b(none of the above|all of the above|more than one of the above|both [a-d] and [a-d]|neither [a-d] nor [a-d])\b|उपरोक्त में से कोई नहीं|उपर्युक्त में से|उपरोक्त सभी|इनमें से कोई नहीं|एक से अधिक/i;

function getOptionTextForPinCheck(opt) {
  if (!opt) return '';
  if (typeof opt === 'string') return opt;
  if (typeof opt === 'object') {
    return [opt.en, opt.hi, opt.text_en, opt.text_hi, opt.text, opt.label, opt.value]
      .filter(Boolean)
      .join(' ');
  }
  return '';
}

function hashSeedString(seedStr) {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i += 1) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministically shuffle option entries [key, opt] for a given seed
 * while pinning Option E and "None/All/More than one/Both" options at the end.
 */
export function shuffleQuestionOptionsDeterministically(entries = [], seed = '') {
  if (!Array.isArray(entries) || entries.length <= 1) return entries;
  const movable = [];
  const pinned = [];

  entries.forEach((entry) => {
    const [key, opt] = entry;
    const text = getOptionTextForPinCheck(opt);
    if (String(key).toUpperCase() === 'E' || PINNED_OPTION_PATTERN.test(text)) {
      pinned.push(entry);
    } else {
      movable.push(entry);
    }
  });

  let state = hashSeedString(String(seed || 'zyvra'));
  const nextRand = () => {
    state += 0x6D2B79F5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (let i = movable.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRand() * (i + 1));
    [movable[i], movable[j]] = [movable[j], movable[i]];
  }

  return [...movable, ...pinned];
}

/**
 * Determines whether a test qualifies for the 1-step compact start screen
 * (Chapter Mini-Tests / short 10-20Q drills) vs 2-step Full Instructions.
 */
export function isMiniTestConfig(test, questionCount = 0) {
  if (!test) return false;
  const type = String(test.test_type || '').toLowerCase();
  if (type === 'chapter_test' || type === 'mini_test' || type === 'current_affairs') return true;
  if (type === 'full_mock' || type === 'pyq') return false;
  const count = Number(questionCount || 0);
  const mins = Number(test.duration_minutes || 0);
  return count > 0 && count <= 20 && mins > 0 && mins <= 25;
}



