import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getChapterNotesPricing,
  isChapterNotesUnlocked,
  isTestsUnlockedStrict
} from '../src/lib/notesAccess.js';
import {
  ALLOWED_CHAPTER_RESOURCE_TYPES,
  createSampleStructuredNote,
  isStructuredNoteResource,
  normalizeChapterResourceType,
  normalizeStructuredNote,
  sanitizeSvgMarkup
} from '../src/lib/noteSchema.js';

test('Exam-only buyer does NOT get paid/inherited Chapter Notes unless included or separately purchased', () => {
  const exam = { id: 'e1', title: 'BPSC Prelims', access_mode: 'paid_own', price: 499, notes_access_mode: 'inherit', notes_price: 149 };
  const folder = { id: 'f1', exam_id: 'e1', title: 'History', pricing_mode: 'inherit', price: 0, notes_access_mode: 'inherit', notes_price: 0 };
  const chapter = { id: 'c1', folder_id: 'f1', title: 'Ancient India', access_mode: 'inherit', price: 0, notes_access_mode: 'inherit', notes_price: 49 };

  const pricing = getChapterNotesPricing(chapter, folder, [folder], exam);
  assert.equal(pricing.isFree, false);
  assert.equal(pricing.includedWithExam, false);
  assert.equal(pricing.requiresSeparatePurchase, true);
  assert.deepEqual(pricing.checkoutTarget, {
    itemType: 'chapter_notes',
    itemId: 'c1',
    itemTitle: 'Ancient India — Notes',
    tier: 'Chapter Notes',
    basePrice: 49
  });

  // Exam buyer only: hasContentAccess = true, NO notes grant
  const unlockedForExamBuyer = isChapterNotesUnlocked({
    hasContentAccess: true,
    pricing
  });
  assert.equal(unlockedForExamBuyer, false);

  // Separately purchased notes unlocks Notes ONLY
  const unlockedForNotesBuyer = isChapterNotesUnlocked({
    hasDirectChapterNotes: true,
    pricing
  });
  assert.equal(unlockedForNotesBuyer, true);
});

test('Notes-only buyer CANNOT access paid tests / practice sets', () => {
  // User has ONLY notes purchases (no exam/folder/chapter/full_pass grants)
  const testsAccess = isTestsUnlockedStrict({
    isFreeContent: false,
    hasFullPassForExam: false,
    hasExamPass: false,
    hasFolderPass: false,
    hasChapterPass: false
  });
  assert.equal(testsAccess, false);
});

test('Full Pass holder gets notes ONLY when include_notes_in_full_pass is enabled', () => {
  const exam = { id: 'e1', title: 'BPSC', access_mode: 'paid_own', price: 499, notes_access_mode: 'paid_own', notes_price: 199 };
  const folder = { id: 'f1', exam_id: 'e1', title: 'Polity', pricing_mode: 'inherit', notes_access_mode: 'inherit', notes_price: 0 };
  const chapter = { id: 'c1', folder_id: 'f1', title: 'Parliament', access_mode: 'inherit', notes_access_mode: 'inherit', notes_price: 0 };

  const pricing = getChapterNotesPricing(chapter, folder, [folder], exam);
  assert.equal(pricing.checkoutTarget?.itemType, 'exam_notes');
  assert.equal(pricing.checkoutTarget?.basePrice, 199);

  // Full Pass WITHOUT include_notes_in_full_pass
  assert.equal(
    isChapterNotesUnlocked({ hasFullPass: true, fullPassIncludeNotes: false, pricing }),
    false
  );

  // Full Pass WITH include_notes_in_full_pass
  assert.equal(
    isChapterNotesUnlocked({ hasFullPass: true, fullPassIncludeNotes: true, pricing }),
    true
  );
});

test('sanitizeSvgMarkup strips XSS script, foreignObject, and inline event handlers while ensuring viewBox', () => {
  const dirty = '<svg width="400" height="200" onload="alert(1)"><script>fetch("x")</script><foreignObject><b>x</b></foreignObject><circle onclick="evil()" cx="50" cy="50" r="20"/><a xlink:href="javascript:alert(2)"><text>Click</text></a></svg>';
  const clean = sanitizeSvgMarkup(dirty);
  assert.doesNotMatch(clean, /<script/i);
  assert.doesNotMatch(clean, /<foreignObject/i);
  assert.doesNotMatch(clean, /\sonload=/i);
  assert.doesNotMatch(clean, /\sonclick=/i);
  assert.doesNotMatch(clean, /javascript:/i);
  assert.match(clean, /viewBox="0 0 400 200"/);
  assert.match(clean, /<circle/);
});

test('normalizeStructuredNote validates sample blocks and identifies structured JSON resources', () => {
  const sample = createSampleStructuredNote({ examTitle: 'BPSC 71st', chapterTitle: 'Mauryan Empire' });
  const { note, errors } = normalizeStructuredNote(sample);
  assert.equal(errors.length, 0);
  assert.equal(note.blocks.length, 7);
  assert.deepEqual(
    note.blocks.map((b) => b.type),
    ['heading', 'paragraph', 'bullets', 'table', 'chart', 'mindmap', 'svg']
  );

  assert.equal(isStructuredNoteResource({ note_format: 'structured_json' }, ''), true);
  assert.equal(isStructuredNoteResource({ resource_type: 'pdf' }, 'https://cdn.jsdelivr.net/gh/u/r@main/notes/e/c.json'), true);
  assert.equal(isStructuredNoteResource({ resource_type: 'pdf' }, 'https://example.com/file.pdf'), false);
});

test('normalizeStructuredNote supports Hindi-only blocks and preserves bilingual table/chart/mindmap/svg fields', () => {
  const hindiOnly = {
    language: 'hi',
    title_hi: 'मौर्य साम्राज्य',
    subtitle_hi: 'मुख्य पुनरीक्षण नोट्स',
    blocks: [
      { type: 'heading', level: 1, text_hi: '1. परिचय' },
      { type: 'paragraph', text_hi: 'चंद्रगुप्त मौर्य ने मौर्य साम्राज्य की स्थापना की।' },
      { type: 'bullets', title_hi: 'प्रमुख बिंदु', items_hi: ['कौटिल्य का अर्थशास्त्र', 'अशोक के शिलालेख'] },
      { type: 'table', title_hi: 'तुलना तालिका', headers_hi: ['शासक', 'विशेषता'], rows_hi: [['अशोक', 'धम्म नीति']] },
      { type: 'chart', chartType: 'bar', title_hi: 'प्रश्न भार', unit_hi: 'प्रश्न', labels_hi: ['2023', '2024'], series: [{ label_hi: 'पूछे गए प्रश्न', data: [4, 6] }] },
      { type: 'mindmap', title_hi: 'मानचित्र', root: { label_hi: 'मौर्य प्रशासन', note_hi: 'केंद्रीकृत शासन', children: [{ label_hi: 'प्रांत' }] } }
    ]
  };

  const { note, errors } = normalizeStructuredNote(hindiOnly);
  assert.equal(errors.length, 0);
  assert.equal(note.language, 'hi');
  assert.equal(note.title, 'मौर्य साम्राज्य');
  assert.equal(note.subtitle_hi, 'मुख्य पुनरीक्षण नोट्स');
  assert.equal(note.blocks[0].text, '1. परिचय');
  assert.equal(note.blocks[2].items[0], 'कौटिल्य का अर्थशास्त्र');
  assert.deepEqual(note.blocks[3].headers_hi, ['शासक', 'विशेषता']);
  assert.deepEqual(note.blocks[4].labels_hi, ['2023', '2024']);
  assert.equal(note.blocks[5].root.note_hi, 'केंद्रीकृत शासन');
});

test('normalizeChapterResourceType normalizes structured_json and legacy types to DB-allowed values', () => {
  assert.equal(ALLOWED_CHAPTER_RESOURCE_TYPES.includes('structured_json'), true);
  assert.equal(normalizeChapterResourceType('structured_json'), 'structured_json');
  assert.equal(normalizeChapterResourceType('Formula Sheet'), 'formula_sheet');
  assert.equal(normalizeChapterResourceType('unknown_custom_type', 'notes'), 'notes');
});

test('normalizeStructuredNote supports mindmap branch/point/topic/description aliases', () => {
  const aliasNote = {
    title: 'Polity Mindmap',
    blocks: [
      {
        type: 'mindmap',
        title: 'Parliament',
        topic: 'Union Legislature',
        topic_hi: 'संघीय विधायिका',
        description: 'Article 79',
        branches: [
          {
            name: 'Lok Sabha',
            points: ['Lower House', { title: 'Max 550 seats', subtitle: 'Directly elected' }]
          },
          {
            name: 'Rajya Sabha',
            subtopics: [{ label: 'Permanent House', details: '1/3rd retire every 2 years' }]
          }
        ]
      }
    ]
  };

  const { note, errors } = normalizeStructuredNote(aliasNote);
  assert.equal(errors.length, 0);
  const mm = note.blocks[0];
  assert.equal(mm.root.label, 'Union Legislature');
  assert.equal(mm.root.label_hi, 'संघीय विधायिका');
  assert.equal(mm.root.note, 'Article 79');
  assert.equal(mm.root.children.length, 2);
  assert.equal(mm.root.children[0].children[1].note, 'Directly elected');
  assert.equal(mm.root.children[1].children[0].note, '1/3rd retire every 2 years');
});

test('normalizeStructuredNote parses string root + branches with title/points and title_hi/points_hi', () => {
  const carbonMapNote = {
    language: 'bilingual',
    title: 'Carbon and its Compounds',
    title_hi: 'कार्बन और इसके यौगिक',
    blocks: [
      {
        type: 'mindmap',
        title: 'Carbon and its Compounds (Master Map)',
        title_hi: 'कार्बन और इसके यौगिक (मास्टर मैप)',
        root: 'Carbon (Z = 6)',
        root_hi: 'कार्बन (Z = 6)',
        branches: [
          {
            title: 'Covalent Bonding',
            title_hi: 'सहसंयोजक बंधन',
            points: ['Electron sharing', 'Tetravalency (4 valence e-)'],
            points_hi: ['इलेक्ट्रॉन साझेदारी', 'चतुःसंयोजकता']
          },
          {
            title_hi: 'सजातीय श्रेणी',
            points_hi: ['-CH2- अंतर', 'समान रासायनिक गुण']
          }
        ]
      }
    ]
  };

  const { note, errors } = normalizeStructuredNote(carbonMapNote);
  assert.equal(errors.length, 0);
  const mm = note.blocks[0];
  assert.equal(mm.title, 'Carbon and its Compounds (Master Map)');
  assert.equal(mm.title_hi, 'कार्बन और इसके यौगिक (मास्टर मैप)');
  assert.equal(mm.root.label, 'Carbon (Z = 6)');
  assert.equal(mm.root.label_hi, 'कार्बन (Z = 6)');
  assert.equal(mm.root.children.length, 2);

  assert.equal(mm.root.children[0].label, 'Covalent Bonding');
  assert.equal(mm.root.children[0].label_hi, 'सहसंयोजक बंधन');
  assert.equal(mm.root.children[0].children[0].label, 'Electron sharing');
  assert.equal(mm.root.children[0].children[0].label_hi, 'इलेक्ट्रॉन साझेदारी');
  assert.equal(mm.root.children[0].children[1].label_hi, 'चतुःसंयोजकता');

  // Hindi-only branch without English points still populates children
  assert.equal(mm.root.children[1].label, 'सजातीय श्रेणी');
  assert.equal(mm.root.children[1].children[0].label, '-CH2- अंतर');
});

test('handleNotesGithub: rejects unsupported PUT method with 405 and unauthenticated delete with 401', async () => {
  const { handleNotesGithub } = await import('../api/_notesGithub.js');

  const putRes = await handleNotesGithub(
    new Request('https://www.zyvra.me/api/notes-github', { method: 'PUT' })
  );
  assert.equal(putRes.status, 405);

  const prevUrl = process.env.SUPABASE_URL;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  try {
    const unauthDelRes = await handleNotesGithub(
      new Request('https://www.zyvra.me/api/notes-github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', resourceId: '00000000-0000-0000-0000-000000000001' })
      })
    );
    assert.equal(unauthDelRes.status, 401);
  } finally {
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
  }
});

test('sanitizeSvgMarkup blocks SMIL animations, external hrefs, CSS url() exfiltration, and entity-encoded javascript:', () => {
  const payload = [
    '<svg viewBox="0 0 100 100">',
    '<!-- hidden <script> -->',
    '<rect width="50" height="50" style="fill:red;background:url(https://evil.example/track)">',
    '<animate attributeName="x" from="0" to="100" dur="1s" />',
    '<animateTransform attributeName="transform" type="rotate" />',
    '<set attributeName="href" to="javascript&#58;alert(1)" />',
    '</rect>',
    '<use href="https://evil.example/sprite.svg#x" />',
    '<a href="javascript&#x3a;alert(2)"><text y="20">bad</text></a>',
    '<a href="#local-node"><text y="40">ok</text></a>',
    '</svg>'
  ].join('');
  const clean = sanitizeSvgMarkup(payload);
  assert.doesNotMatch(clean, /<!--/);
  assert.doesNotMatch(clean, /<animate/i);
  assert.doesNotMatch(clean, /<set\b/i);
  assert.doesNotMatch(clean, /url\s*\(/i);
  assert.doesNotMatch(clean, /evil\.example/i);
  assert.doesNotMatch(clean, /javascript/i);
  assert.match(clean, /href="#local-node"/);
  assert.match(clean, /<rect/);
});
