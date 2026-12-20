export const contentTables = ['exams', 'folders', 'chapters'];

export function getContentErrorMessage(error, fallback) {
  const message = typeof error?.message === 'string' && error.message.trim()
    ? error.message
    : fallback;
  if (/schema cache|could not find the .* column/i.test(message)) {
    return `${message} Apply the Zyvra content schema migration in Supabase, then retry.`;
  }
  return message;
}

export function slugify(value) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function getExamStatus(exam) {
  return String(exam?.status || '').toLowerCase();
}

export function isPublished(item) {
  return ['published', 'active', 'live', 'coming-soon', 'coming_soon'].includes(String(item?.status || '').toLowerCase());
}

export function getFolderPath(folder, folders) {
  const path = [];
  const visited = new Set();
  let current = folder;
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    path.unshift(current);
    const parentId = current.parent_folder_id || current.parent_id;
    current = folders.find((item) => item.id === parentId);
  }
  return path;
}

export function isFolderUnlocked(folderId, foldersMapOrArray, purchasedFolderIds = []) {
  if (!folderId) return false;
  const purchasedSet = purchasedFolderIds instanceof Set
    ? purchasedFolderIds
    : new Set(Array.isArray(purchasedFolderIds) ? purchasedFolderIds : []);

  if (purchasedSet.has(folderId)) return true;

  const getFolder = typeof foldersMapOrArray?.get === 'function'
    ? (id) => foldersMapOrArray.get(id)
    : Array.isArray(foldersMapOrArray)
      ? (id) => foldersMapOrArray.find((f) => f.id === id)
      : (id) => foldersMapOrArray?.[id];

  let current = getFolder(folderId);
  const visited = new Set();

  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    if (purchasedSet.has(current.id)) {
      return true;
    }
    const parentId = current.parent_folder_id || current.parent_id;
    if (!parentId) break;
    current = getFolder(parentId);
  }

  return false;
}

export function isChapterUnlocked(chapter, folders, purchasedFolderIds = [], purchasedChapterIds = []) {
  if (!chapter) return false;
  const chapterSet = purchasedChapterIds instanceof Set
    ? purchasedChapterIds
    : new Set(Array.isArray(purchasedChapterIds) ? purchasedChapterIds : []);
  if (chapterSet.has(chapter.id)) return true;

  const folderId = chapter.folder_id;
  if (!folderId) return false;
  return isFolderUnlocked(folderId, folders, purchasedFolderIds);
}

export function getFolderPricing(folder, folders) {
  if (!folder || folder.pricing_mode === 'free') return { label: 'Free', amount: 0, source: null };
  if (folder.pricing_mode === 'paid-own' || folder.pricing_mode === 'paid_own') {
    return { label: folder.price > 0 ? `Paid · ₹${Number(folder.price).toLocaleString('en-IN')}` : 'Paid · price not set', amount: Number(folder.price) || 0, source: folder };
  }
  const parentId = folder.parent_folder_id || folder.parent_id;
  if (!['inherit', 'inherit-parent', 'inherit_parent'].includes(folder.pricing_mode) || !parentId) {
    return { label: 'Free · no inherited price', amount: 0, source: null };
  }
  const parent = folders.find((item) => item.id === parentId);
  if (!parent) return { label: 'Free · parent unavailable', amount: 0, source: null };
  const inherited = getFolderPricing(parent, folders);
  if (inherited.amount > 0) {
    return { label: `${inherited.label} · from ${parent.title}`, amount: inherited.amount, source: inherited.source };
  }
  return { label: `Free · ${parent.title} has no price`, amount: 0, source: null };
}

export function getChapterAccess(chapter, folder, folders) {
  if (['coming-soon', 'coming_soon'].includes(String(chapter?.status || '').toLowerCase())) {
    return { label: 'Coming Soon', amount: 0 };
  }
  const mode = chapter?.access_mode || 'inherit';
  if (mode === 'free') return { label: 'Free', amount: 0 };
  if (mode === 'paid-own' || mode === 'paid_own') {
    return { label: Number(chapter.price) > 0 ? `Paid · ₹${Number(chapter.price).toLocaleString('en-IN')}` : 'Paid', amount: Number(chapter.price) || 0 };
  }
  const pricing = getFolderPricing(folder, folders);
  return pricing.amount > 0 ? { label: `Locked · ${pricing.label}`, amount: pricing.amount } : { label: 'Free', amount: 0 };
}

export function getChapterVisiblePracticeSets(practiceSets, isLocked) {
  const sets = Array.isArray(practiceSets) ? practiceSets : [];
  return isLocked ? sets.filter((test) => test.is_free === true) : sets;
}

export const EXAM_CATEGORIES = [
  { id: 'all', labelEn: 'All Exams', labelHi: 'सभी परीक्षाएं', icon: '🌟' },
  { id: 'ncert', labelEn: 'NCERT Foundation (Class 6-12)', labelHi: 'NCERT फाउंडेशन (कक्षा 6–12)', icon: '📚' },
  { id: 'state-psc', labelEn: 'State PSC & Civil Services', labelHi: 'राज्य लोक सेवा (BPSC/UPPSC)', icon: '🏛️' },
  { id: 'ssc', labelEn: 'SSC & Central Govt', labelHi: 'कर्मचारी चयन आयोग (SSC)', icon: '💼' },
  { id: 'railway', labelEn: 'Railways & Police', labelHi: 'रेलवे एवं पुलिस भर्ती', icon: '🚂' },
  { id: 'teaching', labelEn: 'Teaching & CTET', labelHi: 'शिक्षक भर्ती (CTET/STET)', icon: '🎓' },
  { id: 'defence', labelEn: 'Defence & NDA/CDS', labelHi: 'डिफेंस (NDA/CDS/Agniveer)', icon: '🛡️' }
];

export function getExamCategory(exam) {
  if (!exam) return 'General';
  const explicit = String(exam.category || '').trim();
  if (explicit && explicit.toLowerCase() !== String(exam.title || '').trim().toLowerCase()) {
    return explicit;
  }
  const str = `${exam.title || ''} ${exam.slug || ''} ${exam.description || ''}`.toLowerCase();
  if (str.includes('ncert') || /class\s*(6|7|8|9|10|11|12)/i.test(str)) {
    return 'NCERT Foundation';
  }
  if (str.includes('bpsc') || str.includes('psc') || str.includes('upsc') || str.includes('civil')) {
    return 'State PSC & Civil Services';
  }
  if (str.includes('ssc') || str.includes('cgl') || str.includes('chsl') || str.includes('mts')) {
    return 'SSC & Central Govt';
  }
  if (str.includes('railway') || str.includes('rrb') || str.includes('ntpc') || str.includes('group d') || str.includes('police') || str.includes('si')) {
    return 'Railways & Police';
  }
  if (str.includes('ctet') || str.includes('tet') || str.includes('stet') || str.includes('teaching') || str.includes('bed')) {
    return 'Teaching & CTET';
  }
  if (str.includes('nda') || str.includes('cds') || str.includes('defence') || str.includes('army') || str.includes('navy') || str.includes('airforce')) {
    return 'Defence & NDA/CDS';
  }
  return 'General Competitive';
}

const ROMAN_SUFFIX_MAP = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6 };

function extractRomanPartNumber(title) {
  const m = String(title || '').match(/(?:Part\s+|[-–—]\s*)(I{1,3}|IV|V|VI)\b/i);
  if (!m) return null;
  return ROMAN_SUFFIX_MAP[m[1].toUpperCase()] ?? null;
}

/**
 * Normalizes corrupted PDF-scraped NCERT folder, chapter, and test titles
 * as a frontend safety fallback alongside the DB migration.
 */
export function normalizeCurriculumTitle(rawTitle, context = {}) {
  let title = String(rawTitle || '').trim();
  if (!title) return title;

  // Fix common typos and Roman numeral casing (e.g. "Indla", "Part Iii" -> "Part III")
  title = title
    .replace(/\bIndla\b/g, 'India')
    .replace(/\bIndia\s*[-–—]\s*People\s+And\s+Economy\b/gi, 'India — People and Economy')
    .replace(/\bIndia Constitution at Work\b/gi, 'Indian Constitution at Work')
    .replace(/\bThemes In Indian History\b/g, 'Themes in Indian History')
    .replace(/\b(Part\s+|[-–—]\s*)(I{1,3}|IV|V|VI)\b/gi, (_, prefix, roman) => `${prefix}${roman.toUpperCase()}`);

  const slug = String(context.slug || '').toLowerCase();
  const subject = String(context.subject || context.folderTitle || '').toLowerCase();
  const order = Number(context.display_order ?? context.order_index ?? context.chapter_no);

  // Class 12 History: Themes in Indian History-I corrupted chapter titles
  if (/^Ch\s*3:\s*In the previous chapter/i.test(title) || (slug.includes('themes-in-indian-history-i') && order === 3 && /previous chapter/i.test(title))) {
    return 'Ch 3: Kinship, Caste and Class';
  }
  if (/^Ch\s*4:\s*Fig\.\s*15\.2/i.test(title)) {
    return subject.includes('science') || slug.includes('science')
      ? 'Ch 4: Carbon and Its Compounds'
      : 'Ch 4: Thinkers, Beliefs and Buildings';
  }
  if (/^Themes in Indian History$/i.test(title) || /^Ch\s*[24]:\s*Themes in Indian History$/i.test(title)) {
    if (order === 2 || slug.includes('ch-2') || slug.includes('chapter-2')) return 'Ch 2: Kings, Farmers and Towns';
    if (order === 4 || slug.includes('ch-4') || slug.includes('chapter-4')) return 'Ch 4: Thinkers, Beliefs and Buildings';
  }

  // Class 11 Political Science: Indian Constitution at Work corrupted/truncated titles
  if (/^Ch\s*3:\s*Election And$/i.test(title)) {
    return 'Ch 3: Election and Representation';
  }
  if (/^Indian Constitution at Work$/i.test(title) || /^Ch\s*[245]:\s*Indian Constitution at Work$/i.test(title)) {
    if (order === 2 || slug.includes('ch-2') || slug.includes('chapter-2')) return 'Ch 2: Rights in the Indian Constitution';
    if (order === 4 || slug.includes('ch-4') || slug.includes('chapter-4')) return 'Ch 4: Executive';
    if (order === 5 || slug.includes('ch-5') || slug.includes('chapter-5')) return 'Ch 5: Legislature';
  }

  return title;
}

export function sortContentItems(items) {
  if (!Array.isArray(items)) return [];
  return [...items].sort((a, b) => {
    const titleA = String(a?.title || '').trim();
    const titleB = String(b?.title || '').trim();

    // 0. If both items are parts of the same multi-part book (e.g. "Themes in Indian History-I / II / III"),
    // always enforce Part I -> Part II -> Part III order regardless of stale display_order.
    const baseA = titleA.replace(/(?:Part\s+|[-–—]\s*)(I{1,3}|IV|V|VI)\b/i, '').trim().toLowerCase();
    const baseB = titleB.replace(/(?:Part\s+|[-–—]\s*)(I{1,3}|IV|V|VI)\b/i, '').trim().toLowerCase();
    if (baseA && baseA === baseB) {
      const partA = extractRomanPartNumber(titleA);
      const partB = extractRomanPartNumber(titleB);
      if (partA !== null && partB !== null && partA !== partB) {
        return partA - partB;
      }
    }

    // 1. Sort by display_order if valid number
    const orderA = typeof a?.display_order === 'number' && !Number.isNaN(a.display_order)
      ? a.display_order
      : (typeof a?.order_index === 'number' ? a.order_index : 999999);
    const orderB = typeof b?.display_order === 'number' && !Number.isNaN(b.display_order)
      ? b.display_order
      : (typeof b?.order_index === 'number' ? b.order_index : 999999);
    if (orderA !== orderB) return orderA - orderB;

    // 2. Natural numeric sort by title (e.g., "Class 6" before "Class 10", "Chapter 2" before "Chapter 10")
    return titleA.localeCompare(titleB, undefined, { numeric: true, sensitivity: 'base' });
  });
}

/**
 * Sanitizes and formats document URLs for in-app viewing.
 * Auto-converts Google Drive sharing links to embeddable preview links,
 * handles Dropbox raw links, and generates Google Docs Viewer fallbacks.
 *
 * @param {string} rawUrl
 * @returns {{
 *   type: 'gdrive' | 'dropbox' | 'gdocs' | 'pdf' | 'generic',
 *   embedUrl: string,
 *   directUrl: string,
 *   googleDocsViewerUrl: string,
 *   isGoogleDrive: boolean,
 *   fileId?: string
 * }}
 */
export function formatDocumentEmbedUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return {
      type: 'generic',
      embedUrl: '',
      directUrl: '',
      googleDocsViewerUrl: '',
      isGoogleDrive: false
    };
  }

  const url = rawUrl.trim();

  // 1. Google Drive URLs
  // Handles:
  // - https://drive.google.com/file/d/1XyZ_123-abc/view?usp=sharing
  // - https://drive.google.com/file/d/1XyZ_123-abc/view
  // - https://drive.google.com/file/d/1XyZ_123-abc/edit
  // - https://drive.google.com/open?id=1XyZ_123-abc
  // - https://drive.google.com/uc?id=1XyZ_123-abc
  // - https://drive.google.com/file/d/1XyZ_123-abc/preview
  const gdriveRegex = /(?:drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?id=))([a-zA-Z0-9_-]+)/;
  const gdriveMatch = url.match(gdriveRegex);
  if (gdriveMatch && gdriveMatch[1]) {
    const fileId = gdriveMatch[1];
    const previewUrl = `https://drive.google.com/file/d/${fileId}/preview`;
    const directDownloadUrl = `https://drive.google.com/uc?export=download&id=${fileId}`;
    return {
      type: 'gdrive',
      embedUrl: previewUrl,
      directUrl: directDownloadUrl,
      googleDocsViewerUrl: `https://docs.google.com/viewer?url=${encodeURIComponent(previewUrl)}&embedded=true`,
      isGoogleDrive: true,
      fileId
    };
  }

  // 2. Google Docs / Sheets / Slides publish URLs
  if (url.includes('docs.google.com')) {
    const embedUrl = url.replace(/\/edit(\?.*)?$/, '/preview');
    return {
      type: 'gdocs',
      embedUrl,
      directUrl: url,
      googleDocsViewerUrl: embedUrl,
      isGoogleDrive: true
    };
  }

  // 3. Dropbox links
  if (url.includes('dropbox.com')) {
    const cleanDrop = url.replace('?dl=0', '?raw=1').replace('&dl=0', '&raw=1');
    const rawDrop = cleanDrop.includes('?raw=1') || cleanDrop.includes('&raw=1')
      ? cleanDrop
      : `${cleanDrop}${cleanDrop.includes('?') ? '&' : '?'}raw=1`;
    return {
      type: 'dropbox',
      embedUrl: rawDrop,
      directUrl: rawDrop,
      googleDocsViewerUrl: `https://docs.google.com/viewer?url=${encodeURIComponent(rawDrop)}&embedded=true`,
      isGoogleDrive: false
    };
  }

  // 4. Direct PDF URLs or Supabase Storage links
  const isPdf = /\.pdf(\?.*)?$/i.test(url) || url.includes('/storage/v1/object/public/');
  return {
    type: isPdf ? 'pdf' : 'generic',
    embedUrl: url,
    directUrl: url,
    googleDocsViewerUrl: `https://docs.google.com/viewer?url=${encodeURIComponent(url)}&embedded=true`,
    isGoogleDrive: false
  };
}

/**
 * Sanitizes input URL for admin pasting.
 * If user pastes a Google Drive view link, it automatically converts to preview link.
 */
export function sanitizeDocumentInputUrl(input) {
  if (!input || typeof input !== 'string') return '';
  const trimmed = input.trim();
  const formatted = formatDocumentEmbedUrl(trimmed);
  if (formatted.isGoogleDrive && formatted.embedUrl) {
    return formatted.embedUrl;
  }
  if (formatted.type === 'dropbox') {
    return formatted.embedUrl;
  }
  return trimmed;
}

/**
 * Splits practice questions into sets of `chunkSize` (default 10).
 * If the final remainder has 1-3 questions and there is at least one prior set,
 * merges those trailing questions into the previous set to avoid 1-question micro-sets.
 */
export function chunkPracticeQuestions(questions = [], chunkSize = 10) {
  const list = Array.isArray(questions) ? questions : [];
  if (list.length === 0) return [];
  const size = Math.max(1, Number(chunkSize) || 10);
  const chunks = [];
  for (let i = 0; i < list.length; i += size) {
    const end = Math.min(i + size, list.length);
    chunks.push({
      start: i,
      end,
      questions: list.slice(i, end)
    });
  }
  if (chunks.length > 1) {
    const last = chunks[chunks.length - 1];
    if (last.questions.length <= 3) {
      const prev = chunks[chunks.length - 2];
      prev.end = last.end;
      prev.questions = list.slice(prev.start, prev.end);
      chunks.pop();
    }
  }
  return chunks;
}

export function getPracticeSetChunkCount(totalQuestions, chunkSize = 10) {
  const total = Math.max(0, Number(totalQuestions) || 0);
  if (total === 0) return 0;
  const size = Math.max(1, Number(chunkSize) || 10);
  const count = Math.ceil(total / size);
  const remainder = total % size;
  if (count > 1 && remainder > 0 && remainder <= 3) {
    return count - 1;
  }
  return count;
}

