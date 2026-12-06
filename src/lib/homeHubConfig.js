import { isPublished, sortContentItems } from './content.js';

export const DEFAULT_HOME_HUB_ITEMS = [
  {
    id: 'practice_sets',
    titleEn: 'Practice Sets',
    titleHi: 'अध्याय अभ्यास',
    subtitleEn: 'Chapter-wise exam practice',
    subtitleHi: 'विषयवार परीक्षा अभ्यास',
    path: '/tests?tab=chapters',
    icon: 'GraduationCap',
    order: 1,
    enabled: true
  },
  {
    id: 'mock_tests',
    titleEn: 'Mock Exams',
    titleHi: 'मॉक परीक्षाएं',
    subtitleEn: 'Timed exam mocks',
    subtitleHi: 'फुल परीक्षाएं व टाइमर',
    path: '/tests?tab=tests',
    icon: 'Target',
    order: 2,
    enabled: true
  },
  {
    id: 'exams_gateway',
    titleEn: 'Explore Exams',
    titleHi: 'परीक्षाएं देखें',
    subtitleEn: 'All exam syllabus & packs',
    subtitleHi: 'सभी परीक्षाओं का सिलेबस',
    path: '/explore',
    icon: 'Compass',
    order: 3,
    enabled: true
  },
  {
    id: 'notes',
    titleEn: 'Notes',
    titleHi: 'नोट्स',
    subtitleEn: 'Folder-wise exam notes & PDFs',
    subtitleHi: 'फोल्डर-वार नोट्स एवं PDF',
    path: '/notes',
    icon: 'FileText',
    order: 4,
    enabled: true
  },
  {
    id: 'toolbox',
    titleEn: 'Study Toolbox',
    titleHi: 'स्टडी टूल्स',
    subtitleEn: 'AI Guru, flashcards & timer',
    subtitleHi: 'AI गुरु, फ्लैशकार्ड व टाइमर',
    path: '/toolbox',
    icon: 'Wrench',
    order: 5,
    enabled: true
  }
];

/**
 * Filter active grants from user_access rows.
 */
export function filterActiveGrants(grants = [], now = new Date()) {
  return (grants || []).filter((g) => {
    if (!g || g.is_active === false) return false;
    if (g.status && !['active', 'granted', 'lifetime'].includes(String(g.status).toLowerCase())) {
      return false;
    }
    if (g.expires_at) {
      const expiresAt = new Date(g.expires_at);
      if (Number.isNaN(expiresAt.getTime()) || expiresAt <= now) return false;
    }
    return true;
  });
}

/**
 * Resolve purchased / enrolled published exams from active user_access grants.
 * Includes direct exam grants, folder grants belonging to an exam, and full_pass grants.
 */
export function resolveEnrolledExams({ exams = [], folders = [], grants = [], isFullPass = false } = {}) {
  const publishedExams = sortContentItems((exams || []).filter(isPublished));
  if (!publishedExams.length) return [];

  const activeGrants = filterActiveGrants(grants);
  const hasFullPassGrant = isFullPass || activeGrants.some(
    (g) => g.item_type === 'full_pass' || g.item_type === 'all_access'
  );

  if (hasFullPassGrant) {
    return publishedExams;
  }

  const grantedExamIds = new Set(
    activeGrants.filter((g) => g.item_type === 'exam').map((g) => g.item_id)
  );
  const grantedFolderIds = new Set(
    activeGrants.filter((g) => g.item_type === 'folder').map((g) => g.item_id)
  );

  if (grantedFolderIds.size > 0) {
    (folders || []).forEach((folder) => {
      if (grantedFolderIds.has(folder.id) && folder.exam_id) {
        grantedExamIds.add(folder.exam_id);
      }
    });
  }

  return publishedExams.filter((exam) => grantedExamIds.has(exam.id));
}

/**
 * Build the config-driven Home Hub item list.
 * Supports admin overrides & custom items from platform_settings (`home_hub_config`)
 * while dynamically switching `exams_gateway` between "My Exams" and "Explore Exams".
 */
export function resolveHomeHubItems({ enrolledExams = [], adminConfig = null } = {}) {
  const enrolledCount = Array.isArray(enrolledExams) ? enrolledExams.length : 0;
  const baseItems = DEFAULT_HOME_HUB_ITEMS.map((item) => {
    if (item.id !== 'exams_gateway') return { ...item };

    if (enrolledCount > 0) {
      return {
        ...item,
        titleEn: 'My Exams',
        titleHi: 'मेरी परीक्षाएं',
        subtitleEn: `${enrolledCount} ${enrolledCount === 1 ? 'exam unlocked' : 'exams unlocked'}`,
        subtitleHi: `${enrolledCount} ${enrolledCount === 1 ? 'परीक्षा अनलॉक' : 'परीक्षाएं अनलॉक'}`,
        path: '/purchases',
        icon: 'BookOpen',
        badgeEn: `${enrolledCount} Active`,
        badgeHi: `${enrolledCount} सक्रिय`
      };
    }

    return {
      ...item,
      titleEn: 'Explore Exams',
      titleHi: 'परीक्षाएं देखें',
      subtitleEn: 'All exam syllabus & packs',
      subtitleHi: 'सभी परीक्षाओं का सिलेबस',
      path: '/explore',
      icon: 'Compass'
    };
  });

  const adminItems = Array.isArray(adminConfig?.items) ? adminConfig.items : [];
  if (!adminItems.length) {
    return baseItems.filter((item) => item.enabled !== false).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  }

  const mergedMap = new Map(baseItems.map((item) => [item.id, item]));
  adminItems.forEach((custom, idx) => {
    if (!custom || !custom.id) return;
    const existing = mergedMap.get(custom.id);
    if (existing) {
      mergedMap.set(custom.id, {
        ...existing,
        ...custom,
        // Keep dynamic My Exams / Explore Exams path & label unless admin explicitly overrides
        titleEn: custom.titleEn || existing.titleEn,
        titleHi: custom.titleHi || existing.titleHi,
        subtitleEn: custom.subtitleEn || existing.subtitleEn,
        subtitleHi: custom.subtitleHi || existing.subtitleHi,
        path: custom.path || existing.path
      });
    } else if (custom.path && (custom.titleEn || custom.titleHi)) {
      mergedMap.set(custom.id, {
        id: String(custom.id),
        titleEn: custom.titleEn || custom.titleHi,
        titleHi: custom.titleHi || custom.titleEn,
        subtitleEn: custom.subtitleEn || '',
        subtitleHi: custom.subtitleHi || custom.subtitleEn || '',
        path: custom.path,
        icon: custom.icon || 'Compass',
        order: Number.isFinite(Number(custom.order)) ? Number(custom.order) : 100 + idx,
        enabled: custom.enabled !== false,
        badgeEn: custom.badgeEn || '',
        badgeHi: custom.badgeHi || ''
      });
    }
  });

  return [...mergedMap.values()]
    .filter((item) => item.enabled !== false)
    .sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
}
