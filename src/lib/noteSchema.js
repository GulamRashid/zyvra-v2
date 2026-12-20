const DANGEROUS_TAG_BLOCK_REGEX = /<\s*(script|foreignObject|iframe|object|embed|meta|link|base|animate|animateTransform|animateMotion|set)\b[\s\S]*?<\s*\/\s*\1\s*>/gi;
const DANGEROUS_TAG_SELF_REGEX = /<\s*(script|foreignObject|iframe|object|embed|meta|link|base|animate|animateTransform|animateMotion|set)\b[^>]*\/?>/gi;
const EVENT_HANDLER_ATTR_REGEX = /\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const DANGEROUS_HREF_ATTR_REGEX = /\s(?:href|xlink:href)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const UNSAFE_STYLE_ATTR_REGEX = /\sstyle\s*=\s*(?:"[^"]*(?:expression|url\s*\(|@import|javascript:|behavior\s*:)[^"]*"|'[^']*(?:expression|url\s*\(|@import|javascript:|behavior\s*:)[^']*')/gi;
const JAVASCRIPT_URI_REGEX = /(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/gi;

function decodeBasicEntities(input) {
  return String(input || '')
    .replace(/&#(\d+);?/g, (_, dec) => String.fromCodePoint(Math.min(0x10ffff, Number(dec) || 0)))
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCodePoint(Math.min(0x10ffff, parseInt(hex, 16) || 0)));
}

/**
 * Strips script execution vectors from inline SVG markup and ensures
 * responsive viewBox scaling so diagrams fit mobile screens cleanly.
 */
export function sanitizeSvgMarkup(rawSvg) {
  let clean = String(rawSvg || '').trim();
  if (!clean) return '';

  // Strip HTML comments before tag sanitization to defeat split-tag bypasses
  clean = clean.replace(/<!--[\s\S]*?-->/g, '');
  for (let pass = 0; pass < 3; pass += 1) {
    clean = clean
      .replace(DANGEROUS_TAG_BLOCK_REGEX, '')
      .replace(DANGEROUS_TAG_SELF_REGEX, '')
      .replace(EVENT_HANDLER_ATTR_REGEX, '');
  }

  clean = clean.replace(DANGEROUS_HREF_ATTR_REGEX, (attrMatch) => {
    const stripped = Array.from(decodeBasicEntities(attrMatch))
      .filter((ch) => ch.charCodeAt(0) > 31)
      .join('');
    const decoded = stripped.replace(/\s+/g, '').toLowerCase();
    // Only allow internal fragment identifiers (#id) for SVG refs/uses
    const valMatch = decoded.match(/=["']?([^"'>\s]+)/);
    const val = valMatch?.[1] || '';
    return val.startsWith('#') ? attrMatch : '';
  });

  clean = clean
    .replace(UNSAFE_STYLE_ATTR_REGEX, '')
    .replace(JAVASCRIPT_URI_REGEX, '');

  const svgStartMatch = clean.match(/<svg\b([^>]*)>/i);
  if (!svgStartMatch) return '';

  const attrs = svgStartMatch[1] || '';
  const hasViewBox = /\bviewBox\s*=/i.test(attrs);

  let derivedViewBox = '0 0 600 360';
  if (!hasViewBox) {
    const wMatch = attrs.match(/\bwidth\s*=\s*["']?\s*(\d+(?:\.\d+)?)/i);
    const hMatch = attrs.match(/\bheight\s*=\s*["']?\s*(\d+(?:\.\d+)?)/i);
    const w = wMatch ? Math.max(40, Math.round(Number(wMatch[1]))) : 600;
    const h = hMatch ? Math.max(40, Math.round(Number(hMatch[1]))) : 360;
    derivedViewBox = `0 0 ${w} ${h}`;
  }

  let updatedAttrs = attrs
    .replace(/\bstyle\s*=\s*(?:"[^"]*(?:expression|url\s*\(|@import|javascript:)[^"]*"|'[^']*(?:expression|url\s*\(|@import|javascript:)[^']*')/gi, '')
    .replace(/\bwidth\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\bheight\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  if (!hasViewBox) {
    updatedAttrs = `${updatedAttrs} viewBox="${derivedViewBox}"`;
  }
  if (!/\bpreserveAspectRatio\s*=/i.test(updatedAttrs)) {
    updatedAttrs = `${updatedAttrs} preserveAspectRatio="xMidYMid meet"`;
  }

  const rebuiltOpenTag = `<svg ${updatedAttrs.trim()} style="max-width:100%;height:auto;display:block">`;
  clean = clean.replace(/<svg\b[^>]*>/i, rebuiltOpenTag);

  // Defense-in-depth: in browser environments, re-serialize strictly through DOMParser allowlist
  if (typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined') {
    const ALLOWED_TAGS = new Set([
      'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
      'text', 'tspan', 'defs', 'lineargradient', 'radialgradient', 'stop', 'clippath',
      'mask', 'pattern', 'marker', 'title', 'desc', 'use', 'symbol'
    ]);
    const doc = new DOMParser().parseFromString(clean, 'image/svg+xml');
    if (doc.querySelector('parsererror')) return '';
    const root = doc.documentElement;
    if (!root || root.tagName.toLowerCase() !== 'svg') return '';

    const sanitizeNode = (el) => {
      const children = Array.from(el.children || []);
      for (const child of children) {
        const tag = child.tagName.toLowerCase();
        if (!ALLOWED_TAGS.has(tag)) {
          child.remove();
          continue;
        }
        for (const attr of Array.from(child.attributes || [])) {
          const name = attr.name.toLowerCase();
          const val = String(attr.value || '').trim();
          const compactVal = val.replace(/\s+/g, '').toLowerCase();
          if (name.startsWith('on')) {
            child.removeAttribute(attr.name);
          } else if ((name === 'href' || name === 'xlink:href') && !val.startsWith('#')) {
            child.removeAttribute(attr.name);
          } else if (name === 'style' && /(expression|url\s*\(|@import|javascript:|vbscript:)/i.test(val)) {
            child.removeAttribute(attr.name);
          } else if (/(javascript:|vbscript:|data:text\/html)/i.test(compactVal)) {
            child.removeAttribute(attr.name);
          }
        }
        sanitizeNode(child);
      }
    };
    sanitizeNode(root);
    return new XMLSerializer().serializeToString(root);
  }

  return clean;
}

function normalizeChartBlock(block) {
  const rawType = String(block.chartType || block.chart_type || block.variant || 'bar').trim().toLowerCase();
  const chartType = ['bar', 'line', 'pie'].includes(rawType) ? rawType : 'bar';
  const title_hi = typeof block.title_hi === 'string' ? block.title_hi.trim() : '';
  const title = String(block.title || title_hi || '').trim();
  const unit_hi = typeof block.unit_hi === 'string' ? block.unit_hi.trim() : '';
  const unit = String(block.unit || unit_hi || '').trim();

  // Support either { data: [{ label, label_hi, value, color }] } OR { labels: [...], labels_hi: [...], series: [{ label, label_hi, data: [...] }] }
  let labels = Array.isArray(block.labels) ? block.labels.map((l) => String(l ?? '')) : [];
  let labels_hi = Array.isArray(block.labels_hi) ? block.labels_hi.map((l) => String(l ?? '')) : [];
  if (labels.length === 0 && labels_hi.length > 0) {
    labels = [...labels_hi];
  }
  let series = [];

  if (Array.isArray(block.series) && block.series.length > 0) {
    series = block.series.map((s, idx) => ({
      label: String(s?.label || s?.label_hi || `Series ${idx + 1}`),
      label_hi: typeof s?.label_hi === 'string' ? s.label_hi.trim() : '',
      color: typeof s?.color === 'string' ? s.color : null,
      data: (Array.isArray(s?.data) ? s.data : []).map((v) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : 0;
      })
    }));
  } else if (Array.isArray(block.data) && block.data.length > 0) {
    labels = block.data.map((d, idx) => String(d?.label ?? d?.label_hi ?? d?.name ?? `Item ${idx + 1}`));
    const dataHiLabels = block.data.map((d) => (typeof d?.label_hi === 'string' ? d.label_hi.trim() : ''));
    if (dataHiLabels.some(Boolean)) {
      labels_hi = dataHiLabels;
    }
    series = [
      {
        label: title || 'Value',
        label_hi: title_hi || '',
        color: null,
        data: block.data.map((d) => {
          const n = Number(d?.value ?? d?.y ?? d?.count ?? 0);
          return Number.isFinite(n) ? n : 0;
        }),
        colors: block.data.map((d) => (typeof d?.color === 'string' ? d.color : null))
      }
    ];
  }

  return {
    type: 'chart',
    chartType,
    title,
    title_hi,
    unit,
    unit_hi,
    labels,
    labels_hi,
    series,
    caption: typeof block.caption === 'string' ? block.caption.trim() : '',
    caption_hi: typeof block.caption_hi === 'string' ? block.caption_hi.trim() : ''
  };
}

function getFirstArray(obj, keys) {
  if (!obj || typeof obj !== 'object') return [];
  for (const key of keys) {
    if (Array.isArray(obj[key])) return obj[key];
  }
  return [];
}

function normalizeMindmapNode(node, depth = 0, maxDepth = 10, hiPeer = null) {
  if ((node === null || node === undefined) && (hiPeer === null || hiPeer === undefined)) return null;
  if (depth > maxDepth) return null;

  if (typeof node === 'string' || (node === null && typeof hiPeer === 'string')) {
    const clean = String(node ?? hiPeer ?? '').trim();
    const cleanHi = typeof hiPeer === 'string' ? hiPeer.trim() : '';
    return clean ? { label: clean, label_hi: cleanHi, note: '', note_hi: '', children: [] } : null;
  }

  const primary = node && typeof node === 'object' ? node : (hiPeer && typeof hiPeer === 'object' ? hiPeer : null);
  if (!primary) return null;

  const hiObj = hiPeer && typeof hiPeer === 'object' ? hiPeer : primary;
  const label_hi_raw =
    primary.label_hi ?? primary.topic_hi ?? primary.title_hi ?? primary.name_hi ??
    (hiObj !== primary ? (hiObj.label ?? hiObj.topic ?? hiObj.title ?? hiObj.name ?? '') : '');
  const label_hi = typeof label_hi_raw === 'string' ? label_hi_raw.trim() : '';

  const label = String(
    primary.label ?? primary.topic ?? primary.central_topic ?? primary.name ?? primary.title ?? primary.text ?? label_hi ?? ''
  ).trim();
  if (!label) return null;

  const rawChildren = getFirstArray(primary, ['children', 'branches', 'nodes', 'subtopics', 'points', 'items']);
  const rawChildrenHi = getFirstArray(primary, ['children_hi', 'branches_hi', 'nodes_hi', 'subtopics_hi', 'points_hi', 'items_hi']);

  const effectiveChildren = rawChildren.length > 0 ? rawChildren : rawChildrenHi;
  const children = effectiveChildren
    .map((c, idx) => normalizeMindmapNode(c, depth + 1, maxDepth, rawChildrenHi[idx] ?? null))
    .filter(Boolean);

  const rawNote = primary.note ?? primary.description ?? primary.summary ?? primary.details ?? primary.subtitle ?? '';
  const rawNoteHi = primary.note_hi ?? primary.description_hi ?? primary.summary_hi ?? primary.details_hi ?? primary.subtitle_hi ?? '';

  return {
    label,
    label_hi,
    note: typeof rawNote === 'string' ? rawNote.trim() : '',
    note_hi: typeof rawNoteHi === 'string' ? rawNoteHi.trim() : '',
    children
  };
}

function buildMindmapRootInput(rawBlock) {
  const blockChildren = getFirstArray(rawBlock, ['branches', 'children', 'nodes', 'subtopics', 'points', 'items']);
  const blockChildrenHi = getFirstArray(rawBlock, ['branches_hi', 'children_hi', 'nodes_hi', 'subtopics_hi', 'points_hi', 'items_hi']);

  // Case 1: { type: 'mindmap', root: 'Carbon', root_hi: 'कार्बन', branches: [...] }
  if (typeof rawBlock.root === 'string' && rawBlock.root.trim()) {
    return {
      label: rawBlock.root.trim(),
      label_hi: typeof rawBlock.root_hi === 'string' ? rawBlock.root_hi.trim() : '',
      note: typeof rawBlock.note === 'string' ? rawBlock.note.trim() : '',
      note_hi: typeof rawBlock.note_hi === 'string' ? rawBlock.note_hi.trim() : '',
      children: blockChildren,
      children_hi: blockChildrenHi
    };
  }

  // Case 2: { type: 'mindmap', root: { label: '...', ... }, branches?: [...] }
  const objectCandidate = rawBlock.root || rawBlock.tree || rawBlock.data || rawBlock.mindmap;
  if (objectCandidate && typeof objectCandidate === 'object' && !Array.isArray(objectCandidate)) {
    const hasOwnChildren = getFirstArray(objectCandidate, ['children', 'branches', 'nodes', 'subtopics', 'points', 'items']).length > 0;
    if (!hasOwnChildren && (blockChildren.length > 0 || blockChildrenHi.length > 0)) {
      return {
        ...objectCandidate,
        children: blockChildren,
        children_hi: blockChildrenHi
      };
    }
    return objectCandidate;
  }

  // Case 3: Direct block-level mindmap fields without `root` wrapper
  if (
    blockChildren.length > 0 ||
    blockChildrenHi.length > 0 ||
    rawBlock.topic ||
    rawBlock.central_topic ||
    rawBlock.label
  ) {
    return rawBlock;
  }

  return null;
}

function normalizeTableBlock(block) {
  const rawHeaders = Array.isArray(block.headers)
    ? block.headers.map((h) => String(h ?? '').trim())
    : Array.isArray(block.columns)
      ? block.columns.map((h) => String(h ?? '').trim())
      : [];
  const headers_hi = Array.isArray(block.headers_hi)
    ? block.headers_hi.map((h) => String(h ?? '').trim())
    : [];
  const headers = rawHeaders.length > 0 ? rawHeaders : [...headers_hi];

  const normalizeRowList = (list) =>
    Array.isArray(list)
      ? list
          .filter((r) => Array.isArray(r) || (r && typeof r === 'object'))
          .map((r) =>
            Array.isArray(r)
              ? r.map((cell) => String(cell ?? ''))
              : headers.map((h) => String(r[h] ?? ''))
          )
      : [];

  const rawRows = normalizeRowList(block.rows);
  const rows_hi = normalizeRowList(block.rows_hi);
  const rows = rawRows.length > 0 ? rawRows : rows_hi;

  return {
    type: 'table',
    title: typeof block.title === 'string' ? block.title.trim() : '',
    title_hi: typeof block.title_hi === 'string' ? block.title_hi.trim() : '',
    caption: typeof block.caption === 'string' ? block.caption.trim() : '',
    caption_hi: typeof block.caption_hi === 'string' ? block.caption_hi.trim() : '',
    headers,
    headers_hi,
    rows,
    rows_hi
  };
}

export function normalizeStructuredNote(rawInput, fallbackTitle = 'Chapter Notes') {
  let source = rawInput;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) throw new Error('Note JSON cannot be empty.');
    source = JSON.parse(trimmed);
  }

  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new Error('Note JSON must be an object with a "blocks" array.');
  }

  const rawBlocks = Array.isArray(source.blocks)
    ? source.blocks
    : Array.isArray(source.sections)
      ? source.sections
      : Array.isArray(source.content)
        ? source.content
        : null;

  if (!rawBlocks || rawBlocks.length === 0) {
    throw new Error('Note JSON must contain at least one block in "blocks".');
  }

  const errors = [];
  const blocks = [];

  rawBlocks.forEach((rawBlock, idx) => {
    if (!rawBlock || typeof rawBlock !== 'object') {
      errors.push(`Block #${idx + 1} is not an object.`);
      return;
    }

    const type = String(rawBlock.type || 'paragraph').trim().toLowerCase();
    if (type === 'heading') {
      const level = [1, 2, 3].includes(Number(rawBlock.level)) ? Number(rawBlock.level) : 2;
      const text_hi = String(rawBlock.text_hi || rawBlock.title_hi || '').trim();
      const text = String(rawBlock.text || rawBlock.title || text_hi || '').trim();
      if (!text) {
        errors.push(`Block #${idx + 1} (heading) requires "text".`);
        return;
      }
      blocks.push({
        type: 'heading',
        level,
        text,
        text_hi
      });
    } else if (type === 'paragraph') {
      const text_hi = String(rawBlock.text_hi || rawBlock.content_hi || '').trim();
      const text = String(rawBlock.text || rawBlock.content || text_hi || '').trim();
      if (!text) {
        errors.push(`Block #${idx + 1} (paragraph) requires "text".`);
        return;
      }
      blocks.push({
        type: 'paragraph',
        text,
        text_hi,
        tone: ['note', 'callout', 'tip', 'warning'].includes(String(rawBlock.tone || '').toLowerCase())
          ? String(rawBlock.tone).toLowerCase()
          : 'default'
      });
    } else if (type === 'bullets' || type === 'list') {
      const items_hi = Array.isArray(rawBlock.items_hi)
        ? rawBlock.items_hi.map((item) => String(item ?? '').trim()).filter(Boolean)
        : [];
      const rawItems = (Array.isArray(rawBlock.items) ? rawBlock.items : [])
        .map((item) => String(item ?? '').trim())
        .filter(Boolean);
      const items = rawItems.length > 0 ? rawItems : items_hi;
      if (items.length === 0) {
        errors.push(`Block #${idx + 1} (bullets) requires a non-empty "items" array.`);
        return;
      }
      blocks.push({
        type: 'bullets',
        title: typeof rawBlock.title === 'string' ? rawBlock.title.trim() : '',
        title_hi: typeof rawBlock.title_hi === 'string' ? rawBlock.title_hi.trim() : '',
        ordered: Boolean(rawBlock.ordered),
        items,
        items_hi
      });
    } else if (type === 'table') {
      const table = normalizeTableBlock(rawBlock);
      if (table.headers.length === 0 && table.rows.length === 0) {
        errors.push(`Block #${idx + 1} (table) requires "headers" or "rows".`);
        return;
      }
      blocks.push(table);
    } else if (type === 'chart') {
      const chart = normalizeChartBlock(rawBlock);
      if (chart.labels.length === 0 || chart.series.length === 0) {
        errors.push(`Block #${idx + 1} (chart) requires valid labels and data series.`);
        return;
      }
      blocks.push(chart);
    } else if (type === 'mindmap' || type === 'mind_map' || type === 'mind-map') {
      const root = normalizeMindmapNode(buildMindmapRootInput(rawBlock));
      if (!root) {
        errors.push(`Block #${idx + 1} (mindmap) requires a valid "root" node.`);
        return;
      }
      blocks.push({
        type: 'mindmap',
        title: typeof rawBlock.title === 'string' ? rawBlock.title.trim() : '',
        title_hi: typeof rawBlock.title_hi === 'string' ? rawBlock.title_hi.trim() : '',
        root
      });
    } else if (type === 'svg') {
      const sanitizedSvg = sanitizeSvgMarkup(rawBlock.svg || rawBlock.markup || rawBlock.content || '');
      const sanitizedSvgHi = sanitizeSvgMarkup(rawBlock.svg_hi || rawBlock.markup_hi || '');
      if (!sanitizedSvg) {
        errors.push(`Block #${idx + 1} (svg) has invalid or empty SVG markup.`);
        return;
      }
      blocks.push({
        type: 'svg',
        title: typeof rawBlock.title === 'string' ? rawBlock.title.trim() : '',
        title_hi: typeof rawBlock.title_hi === 'string' ? rawBlock.title_hi.trim() : '',
        caption: typeof rawBlock.caption === 'string' ? rawBlock.caption.trim() : '',
        caption_hi: typeof rawBlock.caption_hi === 'string' ? rawBlock.caption_hi.trim() : '',
        svg: sanitizedSvg,
        ...(sanitizedSvgHi ? { svg_hi: sanitizedSvgHi } : {})
      });
    } else {
      errors.push(`Block #${idx + 1} has unsupported type "${type}".`);
    }
  });

  if (blocks.length === 0) {
    throw new Error(errors[0] || 'No valid blocks found in Note JSON.');
  }

  return {
    note: {
      schema_version: Number(source.schema_version || 1),
      title: String(source.title || source.title_hi || fallbackTitle || 'Chapter Notes').trim() || 'Chapter Notes',
      title_hi: typeof source.title_hi === 'string' ? source.title_hi.trim() : '',
      subtitle: typeof source.subtitle === 'string' ? source.subtitle.trim() : '',
      subtitle_hi: typeof source.subtitle_hi === 'string' ? source.subtitle_hi.trim() : '',
      subject: typeof source.subject === 'string' ? source.subject.trim() : '',
      subject_hi: typeof source.subject_hi === 'string' ? source.subject_hi.trim() : '',
      exam: typeof source.exam === 'string' ? source.exam.trim() : '',
      exam_hi: typeof source.exam_hi === 'string' ? source.exam_hi.trim() : '',
      chapter: typeof source.chapter === 'string' ? source.chapter.trim() : '',
      chapter_hi: typeof source.chapter_hi === 'string' ? source.chapter_hi.trim() : '',
      language: ['hi', 'bilingual'].includes(String(source.language || '').toLowerCase())
        ? String(source.language).toLowerCase()
        : 'en',
      updated_at: source.updated_at || new Date().toISOString(),
      blocks
    },
    errors
  };
}

export const ALLOWED_CHAPTER_RESOURCE_TYPES = Object.freeze([
  'pdf',
  'formula_sheet',
  'revision_sheet',
  'notes',
  'structured_json',
  'json_notes',
  'book_notes',
  'doc',
  'document',
  'video',
  'link'
]);

export function normalizeChapterResourceType(type, fallback = 'pdf') {
  const clean = String(type || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (ALLOWED_CHAPTER_RESOURCE_TYPES.includes(clean)) return clean;
  return fallback;
}

export function isStructuredNoteResource(resource, url = '') {
  const fmt = String(resource?.note_format || '').toLowerCase();
  const rType = String(resource?.resource_type || '').toLowerCase();
  const provider = String(resource?.storage_provider || '').toLowerCase();
  const targetUrl = String(url || resource?.raw_url || resource?.file_url || '').toLowerCase();

  if (fmt === 'structured_json' || rType === 'structured_json' || provider === 'github') {
    return true;
  }
  if (/\.json(?:\?|#|$)/i.test(targetUrl)) {
    return true;
  }
  return false;
}

export function createSampleStructuredNote({ examTitle = 'BPSC Prelims', chapterTitle = 'Chapter Overview' } = {}) {
  return {
    schema_version: 1,
    title: `${chapterTitle} — Master Revision Notes`,
    title_hi: `${chapterTitle} — मुख्य पुनरीक्षण नोट्स`,
    subtitle: `High-yield conceptual summary for ${examTitle}`,
    exam: examTitle,
    chapter: chapterTitle,
    language: 'bilingual',
    blocks: [
      {
        type: 'heading',
        level: 1,
        text: '1. Core Conceptual Framework',
        text_hi: '1. मूल अवधारणात्मक रूपरेखा'
      },
      {
        type: 'paragraph',
        tone: 'callout',
        text: 'High-yield exam rule: Focus on cause-and-effect chronology, key constitutional or scientific terms, and frequent distractor traps.',
        text_hi: 'परीक्षा के लिए महत्वपूर्ण: कारण-प्रभाव क्रम, प्रमुख शब्दावली और अक्सर पूछे जाने वाले अपवादों पर ध्यान दें।'
      },
      {
        type: 'bullets',
        title: 'Key Takeaways for Revision',
        title_hi: 'पुनरीक्षण के मुख्य बिंदु',
        ordered: false,
        items: [
          'Distinguish primary statutory provisions from subsequent amendments.',
          'Always verify units, boundary conditions, and exception clauses in statement MCQs.',
          'Memorize milestone years and chronological sequence for Match-the-Following sets.'
        ]
      },
      {
        type: 'table',
        title: 'Comparative Quick-Reference Matrix',
        caption: 'Compare core dimensions side-by-side before mock tests.',
        headers: ['Dimension', 'Primary Concept', 'Exam Trap to Avoid'],
        rows: [
          ['Jurisdiction', 'Enumerated & Statutory Scope', 'Confusing advisory vs binding power'],
          ['Timeline', 'Foundation -> Amendment Phase', 'Swapping earlier Act with later Reform'],
          ['Output', 'Measurable Exam Weightage', 'Ignoring qualifying vs merit criteria']
        ]
      },
      {
        type: 'chart',
        chartType: 'bar',
        title: 'Past 5-Year Topic Weightage Trend',
        unit: 'Questions',
        labels: ['2021', '2022', '2023', '2024', '2025'],
        series: [
          {
            label: 'Prelims Questions Asked',
            color: '#6366f1',
            data: [4, 6, 5, 7, 8]
          }
        ]
      },
      {
        type: 'mindmap',
        title: 'Chapter Concept Map',
        root: {
          label: chapterTitle,
          label_hi: 'मुख्य विषय',
          children: [
            {
              label: 'Foundations',
              note: 'Definitions & Core Laws',
              children: [
                { label: 'Core Principle' },
                { label: 'Key Exceptions' }
              ]
            },
            {
              label: 'Applications',
              note: 'Exam-Hall Execution',
              children: [
                { label: 'Statement Analysis' },
                { label: 'Numerical / Case Traps' }
              ]
            }
          ]
        }
      },
      {
        type: 'svg',
        title: 'Conceptual Cycle Diagram',
        caption: 'Sanitized inline vector diagram scaled cleanly for mobile & print.',
        svg: '<svg viewBox="0 0 560 150" xmlns="http://www.w3.org/2000/svg"><rect x="12" y="25" width="150" height="90" rx="14" fill="#eef2ff" stroke="#6366f1" stroke-width="2"/><text x="87" y="66" text-anchor="middle" font-size="14" font-weight="700" fill="#1e1b4b">1. Concept</text><text x="87" y="88" text-anchor="middle" font-size="11" fill="#4338ca">NCERT Root</text><line x1="168" y1="70" x2="202" y2="70" stroke="#6366f1" stroke-width="2.5"/><rect x="206" y="25" width="150" height="90" rx="14" fill="#fef3c7" stroke="#d97706" stroke-width="2"/><text x="281" y="66" text-anchor="middle" font-size="14" font-weight="700" fill="#78350f">2. Trap Check</text><text x="281" y="88" text-anchor="middle" font-size="11" fill="#92400e">Statement Filter</text><line x1="362" y1="70" x2="396" y2="70" stroke="#d97706" stroke-width="2.5"/><rect x="400" y="25" width="148" height="90" rx="14" fill="#ecfdf5" stroke="#059669" stroke-width="2"/><text x="474" y="66" text-anchor="middle" font-size="14" font-weight="700" fill="#064e3b">3. Mastery</text><text x="474" y="88" text-anchor="middle" font-size="11" fill="#047857">Accuracy + Speed</text></svg>'
      }
    ]
  };
}
