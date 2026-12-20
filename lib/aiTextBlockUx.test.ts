// AI-assisted custom prompt text blocks on the kiosk "Tell us about you" screen: clearer hint above the box,
// a bigger multi-line box with a placeholder, and a prominent "Write with AI" / "Polish with AI" button.
// Source checks so a later edit cannot quietly shrink the box or drop the card-back wording.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const i18n = read('./i18n.tsx');
const kiosk = read('../components/KioskMode.tsx');
const modal = read('../components/LanguageModal.tsx');

const KEYS = ['kiosk.aiCreateButton', 'kiosk.aiExpandButton', 'kiosk.aiExpandHint', 'kiosk.aiExpandCardHint', 'kiosk.aiExpandPlaceholder'];

// split lib/i18n.tsx into its per-language dictionaries
const dictNames = ['enUS', 'es', 'fr', 'de', 'pt', 'zh', 'ja', 'ko'];
const dicts = dictNames.map((name, i) => {
  const start = i18n.indexOf('const ' + name + ': TranslationDict = {');
  assert.ok(start >= 0, 'missing dictionary ' + name);
  const next = i + 1 < dictNames.length ? i18n.indexOf('const ' + dictNames[i + 1] + ': TranslationDict = {') : i18n.indexOf('const TRANSLATIONS');
  return { name, src: i18n.slice(start, next) };
});

test('all 8 kiosk languages define the AI text block strings as non-empty text', () => {
  for (const { name, src } of dicts) {
    for (const key of KEYS) {
      // plain string lookup (no regex) for the "'key': 'value'" entry
      const prefix = "'" + key + "': '";
      const at = src.indexOf(prefix);
      assert.ok(at >= 0, name + ' is missing ' + key);
      const valueStart = at + prefix.length;
      let end = valueStart;
      while (end < src.length && !(src[end] === "'" && src[end - 1] !== '\\')) end++;
      assert.ok(src.slice(valueStart, end).trim().length > 0, name + ' has an empty ' + key);
    }
  }
});

test('English wording: Write with AI / Polish with AI and the back-of-card callout', () => {
  const en = dicts[0].src;
  assert.match(en, /'kiosk\.aiCreateButton': 'Write with AI'/);
  assert.match(en, /'kiosk\.aiExpandButton': 'Polish with AI'/);
  assert.match(en, /'kiosk\.aiExpandHint': 'Type your own or use AI\.'/);
  assert.match(en, /'kiosk\.aiExpandCardHint': 'Back of your card — type your own or use AI\.'/);
  assert.match(en, /'kiosk\.aiExpandPlaceholder': 'Type your own description here, or tap Write with AI above…'/);
});

test('the new keys are editable in the Language modal', () => {
  assert.match(modal, /'kiosk\.aiExpandCardHint'/);
  assert.match(modal, /'kiosk\.aiExpandPlaceholder'/);
});

test('AI-assisted text fields get the bigger multi-line box with the placeholder', () => {
  const block = kiosk.slice(kiosk.indexOf("{field.aiGenerated && (field.type === 'text' || field.type === 'textarea') && ("));
  assert.match(kiosk, /\{field\.type === 'text' && !field\.aiGenerated && \(/);
  assert.match(kiosk, /\{field\.type === 'textarea' && !field\.aiGenerated && \(/);
  assert.match(block, /placeholder=\{t\('kiosk\.aiExpandPlaceholder'\)\}/);
  assert.match(block, /rows=\{5\}/);
  assert.match(block, /min-h-\[140px\]/);
  assert.match(block, /clampFieldAnswer\(field, e\.target\.value\)/);
  // the big box is a textarea, not a single-line input
  const aiBox = block.slice(block.indexOf('<textarea'), block.indexOf('/>', block.indexOf('placeholder={t(\'kiosk.aiExpandPlaceholder\')}')));
  assert.ok(aiBox.includes('rows={5}'));
});

test('trading card prompts say the text appears on the back of the card, others use the general hint', () => {
  assert.match(kiosk, /\{isCardMode \? t\('kiosk\.aiExpandCardHint'\) : t\('kiosk\.aiExpandHint'\)\}/);
  // the hint is rendered before the big textarea
  const hint = kiosk.indexOf("{isCardMode ? t('kiosk.aiExpandCardHint')");
  const box = kiosk.indexOf("placeholder={t('kiosk.aiExpandPlaceholder')}");
  const button = kiosk.indexOf("border-amber-300 text-amber-950");
  assert.ok(hint > 0 && button > hint && box > button, 'order should be hint and AI button in the header, then the box');
});

test('the AI button is prominent and keeps its loading and error states', () => {
  assert.match(kiosk, /bg-amber-50 hover:bg-amber-100 border-2 border-amber-300 text-amber-950/);
  assert.match(kiosk, /guestAnswers\[field\.placeholder\]\?\.trim\(\) \? t\('kiosk\.aiExpandButton'\) : t\('kiosk\.aiCreateButton'\)/);
  assert.match(kiosk, /t\('kiosk\.aiExpandWorking'\)/);
  assert.match(kiosk, /t\('kiosk\.aiExpandFailed'\)/);
});


test('the AI button sits in the compact header row above the textarea', () => {
  const start = kiosk.indexOf("{field.aiGenerated && (field.type === 'text' || field.type === 'textarea') && (\n                  <>");
  assert.ok(start > 0, 'AI-assisted field block should render a fragment with the header row');
  const block = kiosk.slice(start);
  const header = block.indexOf('flex items-end justify-between gap-2 mb-1.5');
  const buttonIndex = block.indexOf('<button');
  const textareaIndex = block.indexOf('<textarea');
  assert.ok(header >= 0 && header < buttonIndex, 'header row should come first');
  assert.ok(buttonIndex > 0 && textareaIndex > 0 && buttonIndex < textareaIndex, 'AI button should be rendered before the textarea');
  // only one AI button: it is no longer rendered below the box
  const blockEnd = block.indexOf("{field.type === 'number' && (");
  assert.equal(block.slice(0, blockEnd).split('<button').length - 1, 1);
  // the error text stays directly below the textarea
  const error = block.indexOf('aiExpandErrors[field.placeholder] && (');
  assert.ok(error > textareaIndex);
  // the standalone label above the field is skipped for AI-assisted fields so the header stays compact
  assert.ok(kiosk.includes("!(field.aiGenerated && (field.type === 'text' || field.type === 'textarea')) && ("));
  assert.ok(block.includes('text-xs text-slate-500 leading-snug mt-0.5'));
});

test('the placeholder points above the box, not below, in every language', () => {
  const belowWords = ['below', 'abajo', 'ci-dessous', 'unten', 'abaixo', '下方', '下の', '아래'];
  for (const { name, src } of dicts) {
    const prefix = "'kiosk.aiExpandPlaceholder': '";
    const at = src.indexOf(prefix);
    assert.ok(at >= 0, name + ' is missing kiosk.aiExpandPlaceholder');
    const valueStart = at + prefix.length;
    let end = valueStart;
    while (end < src.length && !(src[end] === "'" && src[end - 1] !== '\\')) end++;
    const value = src.slice(valueStart, end);
    for (const word of belowWords) {
      assert.ok(!value.includes(word), name + ' placeholder still says "' + word + '": ' + value);
    }
  }
});
