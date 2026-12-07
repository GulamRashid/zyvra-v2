/**
 * Build the ancestor-to-target folder chain with cycle protection.
 */
export function buildFolderChain(folder, folders = []) {
  if (!folder) return [];
  const chain = [];
  let cur = folder;
  const seen = new Set();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    const pid = cur.parent_folder_id || cur.parent_id || null;
    cur = pid ? folders.find((f) => f.id === pid) || null : null;
  }
  return chain;
}

/**
 * Compute the next-up parent navigation state inside NotesHub.
 * Returns null when already at the NotesHub root.
 */
export function getNotesParentState({
  examId = null,
  folderId = null,
  chapterId = null,
  folders = [],
  publishedExamCount = 0
} = {}) {
  if (chapterId) {
    return { examId, folderId, chapterId: null };
  }
  if (folderId) {
    const current = folders.find((f) => f.id === folderId) || null;
    const parentId = current?.parent_folder_id || current?.parent_id || null;
    return { examId, folderId: parentId, chapterId: null };
  }
  if (examId && publishedExamCount > 1) {
    return { examId: null, folderId: null, chapterId: null };
  }
  return null;
}

/**
 * Convert NotesHub navigation state into clean search params object.
 */
export function notesStateToParams({ examId = null, folderId = null, chapterId = null } = {}) {
  const params = {};
  if (examId) params.exam = String(examId);
  if (folderId) params.folder = String(folderId);
  if (chapterId) params.chapter = String(chapterId);
  return params;
}
