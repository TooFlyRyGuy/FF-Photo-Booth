import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { QUEUE_HOLD_IDLE_MS, shouldHoldProcessingForQueueInput } from './kioskQueueHold.ts';

const idle = {
  phoneTyped: '',
  emailTyped: '',
  inputFocused: false,
  smsQueued: false,
  emailQueued: false,
  msSinceLastInputActivity: 0,
};

test('guests who never started typing are not held', () => {
  assert.equal(shouldHoldProcessingForQueueInput(idle), false);
  assert.equal(shouldHoldProcessingForQueueInput({ ...idle, msSinceLastInputActivity: 1_000 }), false);
});

test('a focused field or unsent typed text holds the processing screen', () => {
  assert.equal(shouldHoldProcessingForQueueInput({ ...idle, inputFocused: true }), true);
  assert.equal(shouldHoldProcessingForQueueInput({ ...idle, phoneTyped: '5551234567' }), true);
  assert.equal(shouldHoldProcessingForQueueInput({ ...idle, emailTyped: 'a@b.com' }), true);
  assert.equal(shouldHoldProcessingForQueueInput({ ...idle, emailTyped: 'not-yet' }), true);
  assert.equal(shouldHoldProcessingForQueueInput({ ...idle, phoneTyped: '   ' }), false);
});

test('queuing or clearing typed contact info releases the hold', () => {
  assert.equal(shouldHoldProcessingForQueueInput({ ...idle, phoneTyped: '5551234567', smsQueued: true }), false);
  assert.equal(shouldHoldProcessingForQueueInput({ ...idle, emailTyped: 'a@b.com', emailQueued: true }), false);
  assert.equal(shouldHoldProcessingForQueueInput({ ...idle, phoneTyped: '5551234567', smsQueued: true, emailTyped: 'a@b.com' }), true);
  assert.equal(shouldHoldProcessingForQueueInput({ ...idle, phoneTyped: '', emailTyped: '' }), false);
});

test('an abandoned field proceeds after 60 seconds so the kiosk cannot get stuck', () => {
  assert.equal(QUEUE_HOLD_IDLE_MS, 60_000);
  const held = { ...idle, phoneTyped: '5551234567', msSinceLastInputActivity: QUEUE_HOLD_IDLE_MS - 1 };
  assert.equal(shouldHoldProcessingForQueueInput(held), true);
  assert.equal(shouldHoldProcessingForQueueInput({ ...held, msSinceLastInputActivity: QUEUE_HOLD_IDLE_MS }), false);
  assert.equal(shouldHoldProcessingForQueueInput({ ...idle, inputFocused: true, msSinceLastInputActivity: QUEUE_HOLD_IDLE_MS }), false);
});

test('the kiosk holds setView result until send, clear, or idle, and still saves in the background', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  assert.match(kiosk, /shouldHoldProcessingForQueueInput/);
  assert.match(kiosk, /QUEUE_HOLD_IDLE_MS/);
  const gen = kiosk.slice(kiosk.indexOf('const handleGenerate'), kiosk.indexOf('// --- SMS LOGIC ---'));
  assert.match(gen, /setView\('result'\)/);
  assert.match(gen, /savePhotoInBackground\(\)/);
  assert.match(gen, /holdBackgroundPhotoSave\(sendEpoch/);
  assert.ok(gen.indexOf('shouldHoldProcessingForQueueInput') < gen.indexOf("setView('result')"));
});

test('photo-ready hold copy exists in all 8 languages', () => {
  const i18n = readFileSync(new URL('./i18n.tsx', import.meta.url), 'utf8');
  assert.equal(i18n.split("'kiosk.photoReadySendWhenDone':").length - 1, 8);
});
