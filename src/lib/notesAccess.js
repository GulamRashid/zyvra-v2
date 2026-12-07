import { getFolderPath, getFolderPricing } from './content.js';

export function normalizeNotesAccessMode(mode) {
  const clean = String(mode || '').trim().toLowerCase();
  if (clean === 'free') return 'free';
  if (clean === 'included' || clean === 'include_with_exam') return 'included';
  if (clean === 'paid' || clean === 'paid_own' || clean === 'paid-own') return 'paid_own';
  return 'inherit';
}

function isEntityTestsPaid(entity, modeField = 'access_mode') {
  if (!entity) return false;
  const price = Number(entity.price ?? entity.custom_price ?? entity.base_price ?? entity.pass_price ?? 0);
  const mode = String(entity[modeField] || entity.pricing_mode || entity.access_mode || '').trim().toLowerCase();
  if (mode === 'free') return false;
  if (['paid', 'paid_own', 'paid-own'].includes(mode) && price > 0) return true;
  return price > 0;
}

export function isContentPassPaid(chapter, folder, folders = [], exam = null) {
  if (chapter) {
    const chMode = String(chapter.access_mode || 'inherit').trim().toLowerCase();
    if (chMode === 'free') return false;
    if (['paid', 'paid_own', 'paid-own'].includes(chMode)) {
      return Number(chapter.price || chapter.custom_price || 0) > 0;
    }
  }
  if (folder) {
    const folderPricing = getFolderPricing(folder, folders);
    if (Number(folderPricing?.amount || 0) > 0) return true;
  }
  if (exam && isEntityTestsPaid(exam, 'access_mode')) {
    return true;
  }
  return false;
}

/**
 * Resolves strict notes pricing and access mode independently from Exam/Test pricing.
 * Rules enforced:
 * - Exam-only buyers do NOT receive paid/inherit notes under a paid exam/folder/chapter
 *   unless notes_access_mode === 'included' or 'free'.
 * - Notes purchases use item_type 'chapter_notes' | 'folder_notes' | 'exam_notes'.
 * - Notes-only buyers NEVER unlock tests/mock tests/practice quizzes.
 */
export function getChapterNotesPricing(chapter, folder, folders = [], exam = null) {
  const folderChain = folder ? getFolderPath(folder, folders).reverse() : [];

  const candidates = [];
  if (chapter) candidates.push({ kind: 'chapter_notes', entity: chapter });
  folderChain.forEach((f) => candidates.push({ kind: 'folder_notes', entity: f }));
  if (exam) candidates.push({ kind: 'exam_notes', entity: exam });

  let resolvedMode = 'inherit';
  let resolvedPrice = 0;
  let ownerKind = null;
  let ownerEntity = null;

  for (const candidate of candidates) {
    const mode = normalizeNotesAccessMode(candidate.entity?.notes_access_mode);
    const price = Math.max(0, Number(candidate.entity?.notes_price || 0));

    if (resolvedMode === 'inherit' && mode !== 'inherit') {
      resolvedMode = mode;
    }
    if (resolvedPrice <= 0 && price > 0) {
      resolvedPrice = price;
      ownerKind = candidate.kind;
      ownerEntity = candidate.entity;
    }
    if (resolvedMode !== 'inherit' && (resolvedPrice > 0 || resolvedMode === 'free' || resolvedMode === 'included')) {
      break;
    }
  }

  const contentIsPaid = isContentPassPaid(chapter, folder, folders, exam);

  // Free only if explicitly free (with 0 notes price), or inheriting from completely free content with 0 notes price
  const isFree =
    (resolvedMode === 'free' && resolvedPrice <= 0) ||
    (resolvedMode === 'inherit' && !contentIsPaid && resolvedPrice <= 0);

  const includedWithExam = resolvedMode === 'included' && resolvedPrice <= 0;
  const requiresSeparatePurchase = !isFree && !includedWithExam;

  const checkoutTarget =
    requiresSeparatePurchase && resolvedPrice > 0 && ownerEntity
      ? {
          itemType: ownerKind,
          itemId: ownerEntity.id,
          itemTitle: `${ownerEntity.title || 'Study'} — Notes`,
          tier:
            ownerKind === 'exam_notes'
              ? 'Exam Notes'
              : ownerKind === 'folder_notes'
                ? 'Folder Notes'
                : 'Chapter Notes',
          basePrice: resolvedPrice
        }
      : null;

  return {
    mode: resolvedMode,
    price: resolvedPrice,
    ownerKind,
    ownerEntity,
    contentIsPaid,
    isFree,
    includedWithExam,
    requiresSeparatePurchase,
    checkoutTarget
  };
}

export function getFolderNotesPricing(folder, folders = [], exam = null) {
  return getChapterNotesPricing(null, folder, folders, exam);
}

/**
 * Computes whether a chapter's notes are unlocked for a user.
 * `hasServerNotesGrant` comes from `check_user_access(userId, 'chapter_notes', chapterId)`
 * which enforces Full Pass `include_notes_in_full_pass`, separate Notes purchases, and Exam/Folder isolation.
 */
export function isChapterNotesUnlocked({
  isAdmin = false,
  hasServerNotesGrant = false,
  hasDirectChapterNotes = false,
  hasFolderNotes = false,
  hasExamNotes = false,
  hasFullPass = false,
  fullPassIncludeNotes = false,
  hasContentAccess = false,
  pricing
}) {
  if (isAdmin) return true;
  if (pricing?.isFree) return true;
  if (hasServerNotesGrant) return true;
  if (hasDirectChapterNotes || hasFolderNotes || hasExamNotes) return true;
  if (hasFullPass && Boolean(fullPassIncludeNotes)) return true;
  if (pricing?.includedWithExam && hasContentAccess) return true;
  return false;
}

/**
 * Ensures Notes-only entitlements can NEVER unlock Quizzes / Tests / Practice Sets.
 */
export function isTestsUnlockedStrict({
  isAdmin = false,
  isFreeContent = false,
  hasFullPassForExam = false,
  hasExamPass = false,
  hasFolderPass = false,
  hasChapterPass = false
}) {
  if (isAdmin || isFreeContent) return true;
  return Boolean(hasFullPassForExam || hasExamPass || hasFolderPass || hasChapterPass);
}
