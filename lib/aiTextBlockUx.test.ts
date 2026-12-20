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
  assert.match(en, /'kiosk\.aiExpandHint': 'Type your own, or let AI write or polish it for you\.'/);
  assert.match(en, /'kiosk\.aiExpandCardHint': 'Appears on the back of your card — type your own, or let AI write or polish it for you\.'/);
  assert.match(en, /'kiosk\.aiExpandPlaceholder': 'Type your own description here, or tap the button below to have AI write or polish it…'/);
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
  assert.match(kiosk, /selectedPrompt\?\.mode === 'card' \? t\('kiosk\.aiExpandCardHint'\) : t\('kiosk\.aiExpandHint'\)/);
  // the hint is rendered before the big textarea
  const hint = kiosk.indexOf("selectedPrompt?.mode === 'card' ? t('kiosk.aiExpandCardHint')");
  const box = kiosk.indexOf("placeholder={t('kiosk.aiExpandPlaceholder')}");
  const button = kiosk.indexOf("border-amber-300 text-amber-950");
  assert.ok(hint > 0 && box > hint && button > box, 'order should be hint, then box, then AI button');
});

test('the AI button is prominent and keeps its loading and error states', () => {
  assert.match(kiosk, /bg-amber-50 hover:bg-amber-100 border-2 border-amber-300 text-amber-950/);
  assert.match(kiosk, /guestAnswers\[field\.placeholder\]\?\.trim\(\) \? t\('kiosk\.aiExpandButton'\) : t\('kiosk\.aiCreateButton'\)/);
  assert.match(kiosk, /t\('kiosk\.aiExpandWorking'\)/);
  assert.match(kiosk, /t\('kiosk\.aiExpandFailed'\)/);
});

