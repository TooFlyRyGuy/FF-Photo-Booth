import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  KNOWN_GEMINI_IMAGE_MODEL_IDS,
  NANO_BANANA_3_LABEL,
  NANO_BANANA_3_MODEL_ID,
  isKnownGeminiImageModel,
} from './geminiImageModels.ts';

const OPTION = `<option value={NANO_BANANA_3_MODEL_ID}>{NANO_BANANA_3_LABEL}</option>`;

test('Nano Banana 3 is a known selectable id alongside Latest', () => {
  assert.equal(NANO_BANANA_3_MODEL_ID, 'gemini-nano-banana-3');
  assert.equal(NANO_BANANA_3_LABEL, 'Nano Banana 3');
  assert.equal(isKnownGeminiImageModel(NANO_BANANA_3_MODEL_ID), true);
  assert.equal(isKnownGeminiImageModel('latest'), true);
  assert.equal(isKnownGeminiImageModel('gemini-nano-banana-2.1'), true);
  assert.equal(isKnownGeminiImageModel('gemini-3.1-flash-image'), true);
  assert.equal(isKnownGeminiImageModel('some-other-model'), false);
  assert.equal(isKnownGeminiImageModel(''), false);
  assert.equal(isKnownGeminiImageModel(null), false);
  assert.equal(isKnownGeminiImageModel(undefined), false);
  assert.ok(KNOWN_GEMINI_IMAGE_MODEL_IDS.includes('latest'));
  assert.equal(
    KNOWN_GEMINI_IMAGE_MODEL_IDS.filter((id) => id === NANO_BANANA_3_MODEL_ID).length,
    1
  );
});

test('account, event, and prompt dropdowns offer Nano Banana 3', () => {
  const settings = readFileSync(new URL('../components/Settings.tsx', import.meta.url), 'utf8');
  const admin = readFileSync(new URL('../components/AdminDashboard.tsx', import.meta.url), 'utf8');

  const settingsSelect = between(settings, 'Gemini Model', 'Image Resolution');
  assert.ok(settingsSelect.includes(OPTION), 'account/global settings dropdown');
  assert.ok(settingsSelect.includes('value="latest">Latest'), 'Latest stays on the account dropdown');

  const eventSelect = nthBetween(admin, 'Gemini Model', 'Photo Overlay Image', 0);
  assert.ok(eventSelect.includes(OPTION), 'event dropdown');
  assert.ok(eventSelect.includes('>Account default<'), 'event still inherits the account model');
  assert.ok(eventSelect.includes('value="latest">Latest'));

  const promptSelect = nthBetween(admin, 'Gemini Model', 'Kiosk Thumbnail', 1);
  assert.ok(promptSelect.includes(OPTION), 'prompt dropdown');
  assert.ok(promptSelect.includes('>Event / Account default<'));
  assert.ok(promptSelect.includes('value="latest">Latest'));

  assert.equal(admin.split(OPTION).length - 1, 2);
});

test('saved model strings still pass through to gemini-generate-image', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  assert.match(
    kiosk,
    /selectedPrompt\.geminiModel \|\| event\.geminiModel \|\| undefined/
  );

  const request = readFileSync(new URL('./stickerKey.ts', import.meta.url), 'utf8');
  assert.match(request, /if \(modelName\) \{\s*body\.modelName = modelName;/);
});

test('Latest resolves to Nano Banana 3 inside gemini-generate-image', () => {
  const fn = readFileSync(
    new URL('../supabase/functions/gemini-generate-image/index.ts', import.meta.url),
    'utf8'
  );
  assert.match(fn, /const NANO_BANANA_21 = 'gemini-nano-banana-2\.1';/);
  assert.match(fn, /const NANO_BANANA_3 = 'gemini-nano-banana-3';/);
  assert.match(fn, /if \(trimmed\.toLowerCase\(\) === 'latest'\) return NANO_BANANA_3;/);
  assert.doesNotMatch(fn, /'latest'\) return NANO_BANANA_21;/);
  assert.match(fn, /const model = requestModel \|\| eventModel \|\| globalModel \|\| NANO_BANANA_21;/);

  const requestBody = between(fn, 'const requestBody = {', "console.log('Request body");
  for (const key of ['temperature', 'topP', 'topK', 'seed', 'logprobs', 'responseLogprobs', 'maxOutputTokens']) {
    assert.equal(requestBody.includes(key), false, `${key} is not sent`);
  }
});

test('empty-model fallbacks stay on the previous defaults', () => {
  const settings = readFileSync(new URL('../components/Settings.tsx', import.meta.url), 'utf8');
  const backend = readFileSync(new URL('../services/backendService.ts', import.meta.url), 'utf8');
  const library = readFileSync(new URL('../components/PromptLibrary.tsx', import.meta.url), 'utf8');

  assert.match(settings, /globalSettings\.geminiModel \|\| 'gemini-3\.1-flash-image'/);
  assert.match(backend, /data\.gemini_model \|\| 'gemini-3\.1-flash-image'/);
  assert.match(library, /settings\.geminiModel \|\| 'gemini-3\.1-flash-image-preview'/);
});

function between(src: string, start: string, end: string): string {
  return nthBetween(src, start, end, 0);
}

function nthBetween(src: string, start: string, end: string, occurrence: number): string {
  let from = 0;
  let i = -1;
  for (let n = 0; n <= occurrence; n += 1) {
    i = src.indexOf(start, from);
    assert.ok(i >= 0, `missing ${start} occurrence ${n}`);
    from = i + start.length;
  }
  const j = src.indexOf(end, i + start.length);
  assert.ok(j > i, `missing ${end} after ${start} occurrence ${occurrence}`);
  return src.slice(i, j);
}

test('new events and new prompts default to Latest', () => {
  const admin = readFileSync(new URL('../components/AdminDashboard.tsx', import.meta.url), 'utf8');
  const newEvent = between(admin, 'setIsStartTimeLocked(false); // New events', 'draftEventIdRef.current');
  assert.match(newEvent, /geminiModel: 'latest',/);
  const newPrompt = between(admin, 'const handleAddNewPrompt', 'const savedPrompt = await savePrompt');
  assert.match(newPrompt, /geminiModel: 'latest',/);
});

test('Latest is described as Nano Banana 3 in the admin copy', () => {
  const settings = readFileSync(new URL('../components/Settings.tsx', import.meta.url), 'utf8');
  const admin = readFileSync(new URL('../components/AdminDashboard.tsx', import.meta.url), 'utf8');
  assert.match(settings, /Latest uses Nano Banana 3\./);
  assert.match(admin, /Latest uses Nano Banana 3 when a photo is generated\./);
  assert.equal(settings.includes('Latest uses Nano Banana 2.1'), false);
  assert.equal(admin.includes('Latest uses Nano Banana 2.1'), false);
});
