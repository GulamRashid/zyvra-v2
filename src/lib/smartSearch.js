/**
 * Zero-dependency, fast (<2ms) Smart Study Search Engine for Zyvra.
 * Supports:
 *  - Multi-word unordered matching ("12 history ch 1")
 *  - Typo / transposition tolerance ("scince", "histroy", "geogrophy")
 *  - Hinglish & Hindi (Devanagari) <-> English academic synonyms ("vigyan", "विज्ञान", "bhugol")
 *  - Exam abbreviations ("bio", "phy", "chem", "10th", "pyq", "ch")
 *  - Weighted relevance ranking & "Did you mean?" suggestions
 *  - XSS-safe highlight segments
 *  - Local recent searches persistence
 */

const SYNONYM_GROUPS = [
  ['science', 'sci', 'vigyan', 'विज्ञान', 'samanya vigyan', 'curiosity'],
  ['physics', 'phy', 'bhautiki', 'भौतिकी', 'भौतिक विज्ञान'],
  ['chemistry', 'chem', 'rasayan', 'रसायन', 'रसायन विज्ञान'],
  ['biology', 'bio', 'jeev', 'jiv', 'jeev vigyan', 'जीव विज्ञान', 'जंतु विज्ञान'],
  ['history', 'hist', 'itihas', 'इतिहास', 'past', 'pasts', 'themes'],
  ['geography', 'geo', 'bhugol', 'भूगोल', 'earth', 'map', 'maps'],
  ['polity', 'political', 'civics', 'constitution', 'rajniti', 'samvidhan', 'संविधान', 'राजनीति', 'नागरिक शास्त्र'],
  ['economics', 'economy', 'eco', 'arthshastra', 'अर्थशास्त्र', 'अर्थव्यवस्था'],
  ['mathematics', 'maths', 'math', 'ganit', 'गणित'],
  ['sociology', 'samajshastra', 'समाजशास्त्र'],
  ['psychology', 'manovigyan', 'मनोविज्ञान'],
  ['english', 'angreji', 'अंग्रेजी'],
  ['hindi', 'हिन्दी', 'हिंदी'],
  ['chapter', 'ch', 'chp', 'chap', 'adhyay', 'अध्याय', 'lesson', 'unit'],
  ['test', 'mock', 'quiz', 'exam', 'pariksha', 'परीक्षा', 'मॉक'],
  ['pyq', 'previous', 'paper', 'papers', 'old'],
  ['notes', 'note', 'pdf', 'summary', 'revision', 'नोट्स'],
  ['class', 'std', 'kaksha', 'कक्षा'],
  ['bihar', 'bpsc', 'bpssc', 'csbc', 'daroga', 'police', 'बिहार'],
  ['calculator', 'calc', 'ganak', 'कैलकुलेटर'],
  ['flashcard', 'flashcards', 'card', 'cards'],
  ['pomodoro', 'timer', 'focus'],
  ['formula', 'formulas', 'sutra', 'सूत्र'],
  ['mistake', 'mistakes', 'error', 'wrong', 'galti', 'गलती']
];

const SYNONYM_MAP = new Map();
for (const group of SYNONYM_GROUPS) {
  const expanded = new Set(group.map((term) => term.toLowerCase()));
  for (const term of group) {
    const key = term.toLowerCase();
    const existing = SYNONYM_MAP.get(key) || new Set();
    for (const alt of expanded) {
      if (alt !== key) existing.add(alt);
    }
    SYNONYM_MAP.set(key, existing);
  }
}

const ORDINAL_CLASS_RE = /\b(6|7|8|9|10|11|12)(?:th)?\b/g;

/**
 * Normalizes text for robust comparison across English, Hinglish, Hindi & punctuation.
 */
export function normalizeSearchText(raw = '') {
  return String(raw || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u2013\u2014\-_/.,:;!?()[\]{}'"`]+/g, ' ')
    .replace(/\bchapter\s*(\d+)\b/g, 'ch $1')
    .replace(/\bch\s*(\d+)\b/g, 'ch $1')
    .replace(/\b(6|7|8|9|10|11|12)th\b/g, 'class $1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeSearchText(raw = '') {
  const norm = normalizeSearchText(raw);
  if (!norm) return [];
  return norm.split(' ').filter((tok) => tok.length > 0);
}

/**
 * Returns expanded synonym tokens for a single normalized token.
 */
export function getTokenSynonyms(token) {
  if (!token) return [];
  const syns = SYNONYM_MAP.get(token);
  if (!syns) return [];
  return Array.from(syns);
}

/**
 * Fast Damerau-Levenshtein distance (early exits when distance > maxDist).
 */
export function editDistance(a, b, maxDist = 2) {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;

  const dp = Array.from({ length: la + 1 }, () => new Array(lb + 1).fill(0));
  for (let i = 0; i <= la; i += 1) dp[i][0] = i;
  for (let j = 0; j <= lb; j += 1) dp[0][j] = j;

  for (let i = 1; i <= la; i += 1) {
    let rowMin = maxDist + 1;
    for (let j = 1; j <= lb; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[la][lb];
}

function maxTyposFor(token) {
  if (!token || token.length < 4 || /^\d+$/.test(token)) return 0;
  if (token.length >= 7) return 2;
  return 1;
}

function scoreSingleToken(token, words, fullNorm, fieldWeight) {
  if (!words.length) return { matched: false, score: 0, viaFuzzy: false, bestWord: null };

  // 1. Exact word match
  if (words.includes(token)) {
    return { matched: true, score: 100 * fieldWeight, viaFuzzy: false, bestWord: token };
  }

  // 2. Prefix word match (great for instant as-you-type!)
  for (const w of words) {
    if (w.startsWith(token) && token.length >= 2) {
      return { matched: true, score: 82 * fieldWeight, viaFuzzy: false, bestWord: w };
    }
  }

  // 3. Substring match inside normalized field
  if (token.length >= 2 && fullNorm.includes(token)) {
    return { matched: true, score: 66 * fieldWeight, viaFuzzy: false, bestWord: null };
  }

  // 4. Synonym / Hinglish / Hindi <-> English match
  const synonyms = getTokenSynonyms(token);
  for (const syn of synonyms) {
    if (words.includes(syn) || (syn.length >= 2 && fullNorm.includes(syn))) {
      return { matched: true, score: 74 * fieldWeight, viaFuzzy: false, bestWord: syn };
    }
  }

  // 5. Fuzzy typo / transposition match
  const allowedDist = maxTyposFor(token);
  if (allowedDist > 0) {
    let bestDist = allowedDist + 1;
    let bestWord = null;
    for (const w of words) {
      if (w.length < 3 || /^\d+$/.test(w)) continue;
      const d = editDistance(token, w, allowedDist);
      if (d < bestDist) {
        bestDist = d;
        bestWord = w;
      }
    }
    if (bestWord !== null) {
      const fuzzyScore = (bestDist === 1 ? 52 : 36) * fieldWeight;
      return { matched: true, score: fuzzyScore, viaFuzzy: true, bestWord };
    }
    // Also allow fuzzy match against synonyms (e.g. "vigyn" -> "vigyan" -> "science")
    for (const syn of synonyms) {
      if (syn.includes(' ')) continue;
      // handled above when syn matched
    }
    for (const key of SYNONYM_MAP.keys()) {
      if (key.includes(' ') || key.length < 4) continue;
      if (editDistance(token, key, 1) <= 1) {
        const keySyns = SYNONYM_MAP.get(key);
        if (words.includes(key) || fullNorm.includes(key)) {
          return { matched: true, score: 48 * fieldWeight, viaFuzzy: true, bestWord: key };
        }
        for (const ks of keySyns || []) {
          if (words.includes(ks) || (ks.length >= 2 && fullNorm.includes(ks))) {
            return { matched: true, score: 44 * fieldWeight, viaFuzzy: true, bestWord: ks };
          }
        }
      }
    }
  }

  return { matched: false, score: 0, viaFuzzy: false, bestWord: null };
}

/**
 * Scores a single item against a search query.
 * Fields: { title, subtitle, keywords, description } (or custom extractor).
 */
export function scoreSearchItem(query, fields = {}) {
  const normQuery = normalizeSearchText(query);
  if (!normQuery) return { matched: false, score: 0, viaFuzzy: false, suggestionToken: null };

  const tokens = normQuery.split(' ').filter(Boolean);
  if (!tokens.length) return { matched: false, score: 0, viaFuzzy: false, suggestionToken: null };

  const weightedFields = [
    { text: normalizeSearchText(fields.title || ''), weight: 1.4 },
    { text: normalizeSearchText(fields.subtitle || ''), weight: 0.9 },
    { text: normalizeSearchText(fields.keywords || ''), weight: 0.85 },
    { text: normalizeSearchText(fields.description || ''), weight: 0.55 }
  ].filter((f) => f.text.length > 0).map((f) => ({
    ...f,
    words: f.text.split(' ').filter(Boolean)
  }));

  if (!weightedFields.length) {
    return { matched: false, score: 0, viaFuzzy: false, suggestionToken: null };
  }

  // Exact / prefix full-query bonus on title
  let bonus = 0;
  const titleNorm = weightedFields[0].text;
  if (titleNorm === normQuery) bonus += 260;
  else if (titleNorm.startsWith(normQuery)) bonus += 130;
  else if (titleNorm.includes(normQuery)) bonus += 75;

  // Numeric class shorthand boost ("6" matches "class 6")
  const combinedNorm = weightedFields.map((f) => f.text).join(' ');
  const numericClassMatches = [...normQuery.matchAll(ORDINAL_CLASS_RE)].map((m) => m[1]);
  for (const num of numericClassMatches) {
    if (combinedNorm.includes(`class ${num}`)) bonus += 35;
  }

  let totalScore = bonus;
  let anyFuzzy = false;
  let suggestionFrom = null;
  let suggestionTo = null;

  for (const token of tokens) {
    let best = { matched: false, score: 0, viaFuzzy: false, bestWord: null };
    for (const f of weightedFields) {
      const res = scoreSingleToken(token, f.words, f.text, f.weight);
      if (res.matched && res.score > best.score) {
        best = res;
      }
    }
    if (!best.matched) {
      return { matched: false, score: 0, viaFuzzy: false, suggestionToken: null };
    }
    totalScore += best.score;
    if (best.viaFuzzy && best.bestWord && !suggestionTo) {
      anyFuzzy = true;
      suggestionFrom = token;
      suggestionTo = best.bestWord;
    }
  }

  return {
    matched: true,
    score: Math.round(totalScore * 100) / 100,
    viaFuzzy: anyFuzzy,
    suggestionFrom,
    suggestionTo
  };
}

/**
 * Searches and ranks an array of items using smartSearch.
 * Returns { results, suggestion } where suggestion is a corrected query string or null.
 */
export function smartSearch(items, query, options = {}) {
  const list = Array.isArray(items) ? items : [];
  const normQuery = normalizeSearchText(query);
  if (!normQuery) return { results: [], suggestion: null };

  const getFields = typeof options.getFields === 'function'
    ? options.getFields
    : (item) => ({
        title: item?.title || '',
        subtitle: item?.subtitle || '',
        keywords: Array.isArray(item?.keywords) ? item.keywords.join(' ') : (item?.keywords || ''),
        description: item?.description || ''
      });
  const limit = Number.isFinite(options.limit) ? options.limit : list.length;

  const scored = [];
  let suggestion = null;
  for (const item of list) {
    const res = scoreSearchItem(query, getFields(item));
    if (!res.matched) continue;
    scored.push({ item, score: res.score, viaFuzzy: res.viaFuzzy });
    if (!suggestion && res.viaFuzzy && res.suggestionFrom && res.suggestionTo && res.suggestionFrom !== res.suggestionTo) {
      suggestion = normQuery.replace(res.suggestionFrom, res.suggestionTo);
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const results = scored.slice(0, limit).map((s) => s.item);
  const allFuzzy = scored.length > 0 && scored.every((s) => s.viaFuzzy);

  return {
    results,
    suggestion: allFuzzy && suggestion && suggestion !== normQuery ? suggestion : null
  };
}

/**
 * Splits text into safe highlight segments for JSX rendering (no dangerouslySetInnerHTML).
 */
export function getHighlightSegments(text, query) {
  const rawText = String(text || '');
  if (!rawText) return [];
  const tokens = tokenizeSearchText(query).filter((t) => t.length >= 2 && !/^\d+$/.test(t));
  if (!tokens.length) return [{ text: rawText, match: false }];

  const escaped = Array.from(new Set(tokens))
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = rawText.split(re).filter((p) => p.length > 0);
  const tokenSet = new Set(tokens.map((t) => t.toLowerCase()));

  return parts.map((part) => ({
    text: part,
    match: tokenSet.has(part.toLowerCase())
  }));
}

const RECENT_SEARCHES_MAX = 5;
function recentKey(userId) {
  return `zyvra_recent_searches:${userId || 'guest'}`;
}

export function getRecentSearches(userId) {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(recentKey(userId)) || '[]');
    return Array.isArray(parsed) ? parsed.filter((s) => typeof s === 'string' && s.trim()).slice(0, RECENT_SEARCHES_MAX) : [];
  } catch {
    return [];
  }
}

export function saveRecentSearch(userId, query) {
  const clean = String(query || '').trim().slice(0, 60);
  if (!clean || clean.length < 2 || typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const current = getRecentSearches(userId);
    const next = [clean, ...current.filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, RECENT_SEARCHES_MAX);
    window.localStorage.setItem(recentKey(userId), JSON.stringify(next));
    return next;
  } catch {
    return [];
  }
}

export function clearRecentSearches(userId) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(recentKey(userId));
  } catch { /* ignore */ }
}
