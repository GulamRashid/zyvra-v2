export const POPULAR_EXAM_GOALS = [
  'SSC CGL / CHSL',
  'Railway RRB (NTPC/Group D)',
  'BPSC & State PSC',
  'Banking (IBPS / SBI)',
  'State Police & SI',
  'CTET & Teaching Exams',
  'Defence (NDA / CDS)',
  'NCERT Foundation'
];

const LEGACY_EXAM_ALIAS_MAP = {
  bpsc: 'BPSC & State PSC',
  ssc: 'SSC CGL / CHSL',
  ctet: 'CTET & Teaching Exams',
  ncert: 'NCERT Foundation'
};

export function normalizeTargetExams(exams) {
  if (!Array.isArray(exams)) return [];
  const seen = new Set();
  const normalized = [];
  for (const raw of exams) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    const mapped = LEGACY_EXAM_ALIAS_MAP[trimmed.toLowerCase()] || trimmed;
    if (!seen.has(mapped)) {
      seen.add(mapped);
      normalized.push(mapped);
    }
  }
  return normalized;
}
