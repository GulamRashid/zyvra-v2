import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatQuestionPreview,
  normalizeQuestionTokens,
  parseMatchingQuestion,
  parseStatementQuestion,
  stripEmbeddedOptions
} from '../src/lib/question-parser.js';

test('stripEmbeddedOptions removes trailing A/B/C/D options from bilingual/Hindi stems', () => {
  const raw = `ऋग्वैदिक सूक्तों में स्तुति किए गए देवताओं के संदर्भ में निम्नलिखित कथनों पर विचार कीजिए:

1. अग्नि को अग्नि के देवता के रूप में पूजा जाता था।
2. इंद्र युद्ध के प्रमुख देवता थे।

उपर्युक्त कथनों में से कौन-से सही हैं?

A) केवल 1 और 2
B) केवल 2 और 3
C) केवल 1 और 3
D) 1, 2 और 3`;

  const cleaned = stripEmbeddedOptions(raw);
  assert.ok(!cleaned.includes('A) केवल'), 'should strip embedded options');
  assert.ok(cleaned.includes('उपर्युक्त कथनों में से कौन-से सही हैं?'), 'should preserve question postamble');
});

test('parseStatementQuestion does not split intro sentence on अभिकथन (A) or कारण (R) without colon', () => {
  const arStem = `नीचे दो कथन दिए गए हैं, एक को अभिकथन (A) और दूसरे को कारण (R) कहा गया है:
अभिकथन (A): ऋग्वेद में 'ऋत' (Rta) ब्रह्मांडीय व्यवस्था को दर्शाता है।
कारण (R): वरुण देवता को 'ऋतस्य गोपा' कहा जाता था।
नीचे दिए गए कूट का प्रयोग कर सही उत्तर चुनिए:`;

  const parsed = parseStatementQuestion(arStem);
  assert.ok(parsed, 'should parse AR statements');
  assert.equal(parsed.statements.length, 2, 'should only have 2 statements (A and R), not split intro');
  assert.equal(parsed.preamble, 'नीचे दो कथन दिए गए हैं, एक को अभिकथन (A) और दूसरे को कारण (R) कहा गया है:');
  assert.equal(parsed.statements[0].badge, 'अभिकथन (A):');
  assert.equal(parsed.statements[1].badge, 'कारण (R):');
});

test('parseStatementQuestion does not split mid-sentence "के कारण" into a कारण badge', () => {
  const stem = `हिमालयी पर्वतीय पारिस्थितिकी तंत्र की भू-पर्यावरणीय संवेदनशीलता के संदर्भ में निम्नलिखित कथनों पर विचार कीजिए:
1. एक युवा वलित पर्वत श्रृंखला होने के कारण हिमालय विवर्तनिक रूप से अत्यधिक सक्रिय है।
2. ग्लोबल वार्मिंग के कारण हिमनदों के तेजी से पिघलने से GLOF का खतरा पैदा होता है।
3. गहरी जड़ों वाली वनस्पति बाढ़ के खतरे को पूरी तरह समाप्त कर देती है।
उपर्युक्त कथनों में से कौन-से सही हैं?`;

  const parsed = parseStatementQuestion(stem);
  assert.ok(parsed, 'should parse 3 numbered statements');
  assert.equal(parsed.statements.length, 3, 'should have exactly 3 statements');
  assert.ok(parsed.statements[0].text.includes('होने के कारण हिमालय'), 'statement 1 should remain intact');
  assert.ok(parsed.statements[1].text.includes('ग्लोबल वार्मिंग के कारण हिमनदों'), 'statement 2 should remain intact');
});

test('parseMatchingQuestion splits inline pipe-paired List-I and List-II items into both columns', () => {
  const stem = 'Match List-I (Constitutional Systems/Models) with List-II (Decision-Making Authority) and choose the correct code | (a) Monarchical Constitution | (1) The people through representative institutions like Parliament | (b) Soviet Union Constitution (Historical) | (2) A monarch | (c) Democratic Constitution | (3) One single ruling political party | (d) Ancient Greek City-States | (4) Direct voting by citizens on each matter';

  const parsed = parseMatchingQuestion(stem);
  assert.ok(parsed, 'should parse inline paired matching question');
  assert.equal(parsed.col1Items.length, 4, 'List-I should have 4 items');
  assert.equal(parsed.col2Items.length, 4, 'List-II should have 4 items');
  assert.equal(parsed.col1Items[0], '(a) Monarchical Constitution');
  assert.equal(parsed.col2Items[0], '(1) The people through representative institutions like Parliament');
});

test('parseStatementQuestion extracts pipe-delimited closing prompts and normalizes opening colon', () => {
  const pairStem = 'Consider the following pairs | (1) Kalibangan: Ploughed field | (2) Lothal: Dockyard | (3) Banawali: Terracotta models of plough | How many of the above pairs are correctly matched?';
  const parsed = parseStatementQuestion(pairStem);
  assert.ok(parsed);
  assert.equal(parsed.preamble, 'Consider the following pairs:');
  assert.equal(parsed.statements.length, 3);
  assert.equal(parsed.statements[2].text, 'Banawali: Terracotta models of plough');
  assert.equal(parsed.postamble, 'How many of the above pairs are correctly matched?');

  const hindiStem = 'निम्नलिखित कथनों पर विचार कीजिए | (1) कथन एक है। | (2) कथन दो है। | उपर लिखे कथनों में से कौन-सा सही है?';
  const parsedHi = parseStatementQuestion(hindiStem);
  assert.ok(parsedHi);
  assert.equal(parsedHi.statements[1].text, 'कथन दो है।');
  assert.equal(parsedHi.postamble, 'उपर लिखे कथनों में से कौन-सा सही है?');
});

test('parseMatchingQuestion strips trailing commas and joins broken opening stem lines', () => {
  const stem = 'Match List-I (Site) with List-II (Feature) and\nselect the correct code:\nList-I\n(A) Mohenjodaro,\n(B) Harappa,\nList-II\n(1) Canal traces,\n(2) Great Bath,';
  const parsed = parseMatchingQuestion(stem);
  assert.ok(parsed);
  assert.equal(parsed.preamble, 'Match List-I (Site) with List-II (Feature) and select the correct code');
  assert.equal(parsed.col1Items[0], '(A) Mohenjodaro');
  assert.equal(parsed.col1Items[1], '(B) Harappa');
  assert.equal(parsed.col2Items[0], '(1) Canal traces');
  assert.equal(parsed.col2Items[1], '(2) Great Bath');
});

test('normalizeQuestionTokens converts ASCII arrows and chemical subscripts without touching LaTeX', () => {
  const input = 'A -> B -> C and Ca(OH)2(aq) + CO2(g) -> CaCO3(s) + H2O(l) with H2SO4 and O2, keep $x -> y$';
  const out = normalizeQuestionTokens(input);
  assert.ok(out.includes('A → B → C'));
  assert.ok(out.includes('Ca(OH)₂(aq)'));
  assert.ok(out.includes('CO₂(g)'));
  assert.ok(out.includes('H₂O(l)'));
  assert.ok(out.includes('H₂SO₄'));
  assert.ok(out.includes('O₂'));
  assert.ok(out.includes('$x -> y$'));
});

test('formatQuestionPreview removes raw pipes and trailing commas for Review cards', () => {
  const raw = 'Consider the following statements: | (1) First statement, | (2) Second statement | Which is correct?';
  const preview = formatQuestionPreview(raw);
  assert.ok(!preview.includes('|'));
  assert.ok(preview.includes('Consider the following statements: (1) First statement (2) Second statement Which is correct?'));
});

test('parseMatchingQuestion splits Hindi (क)/(ख)/(ग)/(घ) pipe-paired items into both columns', () => {
  const hiStem = 'सूची-I में दिए गए संवैधानिक अवधारणाओं को सूची-II में उनकी परिभाषाओं के साथ सुमेलित करें | (क) संविधान का पहला कार्य | 1. सरकार नागरिकों पर क्या थोप सकती है, इस पर मौलिक सीमाएं तय करना | (ख) संविधान का दूसरा कार्य | 2. न्यूनतम समन्वय और आश्वासन के लिए बुनियादी नियम प्रदान करना | (ग) संविधान का तीसरा कार्य | 3. यह निर्दिष्ट करना कि निर्णय लेने की शक्ति किसके पास है | (घ) सक्षम ढांचा | 4. सामाजिक आकांक्षाओं के लिए सरकार को सशक्त बनाना';

  const parsed = parseMatchingQuestion(hiStem);
  assert.ok(parsed, 'should parse Hindi paired matching question');
  assert.equal(parsed.col1Items.length, 4, 'सूची-I should have 4 items');
  assert.equal(parsed.col2Items.length, 4, 'सूची-II should have 4 items');
  assert.ok(parsed.col1Items[0].startsWith('(क)'), 'first left item should start with (क)');
  assert.ok(parsed.col2Items[0].startsWith('1.'), 'first right item should start with 1.');
});
