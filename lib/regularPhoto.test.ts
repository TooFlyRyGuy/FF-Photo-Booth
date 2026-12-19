import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_PHOTO_MODE,
  REGULAR_PHOTO_MODE,
  normalizeEnabledModes,
  isRegularPhotoMode,
  eventOffersRegularPhoto,
  isRegularPhotoSession,
  eventIsRegularPhotoOnly,
  eventOffersAiGeneration,
  deferStartCreditCheck,
  regularPhotoRoute,
  regularPhotoBackTarget,
  regularPhotoOverlayUrl,
  recordPromptIdForRegularPhoto,
} from './regularPhoto.ts';
import { routeAfterGuestContinues, routeAfterModeSelected } from './kioskPromptFlow.ts';

test('existing mode values are unchanged: photo stays the AI Photo value', () => {
  assert.equal(AI_PHOTO_MODE, 'photo');
  assert.equal(REGULAR_PHOTO_MODE, 'regular_photo');
  assert.equal(isRegularPhotoMode('photo'), false);
  assert.equal(isRegularPhotoMode(null), false);
  assert.equal(isRegularPhotoMode('regular_photo'), true);
});

test('missing or empty enabled modes mean AI Photo, as before', () => {
  assert.deepEqual(normalizeEnabledModes(undefined), ['photo']);
  assert.deepEqual(normalizeEnabledModes(null), ['photo']);
  assert.deepEqual(normalizeEnabledModes([]), ['photo']);
  assert.deepEqual(normalizeEnabledModes(['', null as unknown as string]), ['photo']);
  assert.deepEqual(normalizeEnabledModes(['photo', 'sticker']), ['photo', 'sticker']);
});

test('existing events never count as Regular Photo', () => {
  for (const modes of [undefined, ['photo'], ['card'], ['photo', 'sticker', 'card']]) {
    assert.equal(eventOffersRegularPhoto(modes), false);
    assert.equal(eventIsRegularPhotoOnly(modes), false);
    assert.equal(isRegularPhotoSession(null, modes), false);
    assert.equal(deferStartCreditCheck(modes), false);
  }
});

test('regular-only events skip AI and credits', () => {
  assert.equal(eventIsRegularPhotoOnly(['regular_photo']), true);
  assert.equal(eventOffersAiGeneration(['regular_photo']), false);
  assert.equal(isRegularPhotoSession(null, ['regular_photo']), true);
  assert.equal(deferStartCreditCheck(['regular_photo']), false);
});

test('mixed events: session depends on the picked mode; start credit check is deferred', () => {
  const mixed = ['photo', 'regular_photo'];
  assert.equal(isRegularPhotoSession('regular_photo', mixed), true);
  assert.equal(isRegularPhotoSession('photo', mixed), false);
  assert.equal(isRegularPhotoSession(null, mixed), false);
  assert.equal(deferStartCreditCheck(mixed), true);
  assert.equal(deferStartCreditCheck(['regular_photo', 'card']), true);
  assert.equal(deferStartCreditCheck(['regular_photo', 'video']), false);
});

test('regular photo route goes straight to the camera with no prompt', () => {
  assert.deepEqual(regularPhotoRoute(), { view: 'camera', mode: 'regular_photo', prompt: null });
});

test('back from the regular photo camera', () => {
  assert.equal(regularPhotoBackTarget(['regular_photo']), 'attract');
  assert.equal(regularPhotoBackTarget(['photo', 'regular_photo']), 'mode-select');
  assert.equal(regularPhotoBackTarget(undefined), 'attract');
});

test('existing routing is unchanged for AI modes', () => {
  const prompts = [{ id: 'a', mode: 'photo' }, { id: 'b', mode: 'photo' }];
  assert.equal(routeAfterGuestContinues({ prompts, enabledModes: ['photo'] }).view, 'prompt-select');
  assert.equal(routeAfterGuestContinues({ prompts, enabledModes: ['photo', 'sticker'] }).view, 'mode-select');
  assert.equal(routeAfterModeSelected({ prompts: [{ id: 'a', mode: 'photo' }], mode: 'photo' }).view, 'camera');
});

test('overlay: event overlay or none', () => {
  assert.equal(regularPhotoOverlayUrl({ overlayImageUrl: 'https://x/o.png' }), 'https://x/o.png');
  assert.equal(regularPhotoOverlayUrl({ overlayImageUrl: '  ' }), null);
  assert.equal(regularPhotoOverlayUrl({ overlayImageUrl: null }), null);
  assert.equal(regularPhotoOverlayUrl(null), null);
});

test('record prompt: AI Photo style first, then any assigned prompt, else null', () => {
  assert.equal(recordPromptIdForRegularPhoto([{ id: 'c', mode: 'card' }, { id: 'p', mode: 'photo' }]), 'p');
  assert.equal(recordPromptIdForRegularPhoto([{ id: 'c', mode: 'card' }, { id: 's', mode: 'sticker' }]), 'c');
  assert.equal(recordPromptIdForRegularPhoto([{ id: 'legacy' }]), 'legacy');
  assert.equal(recordPromptIdForRegularPhoto([{ id: '' }, { id: null }]), null);
  assert.equal(recordPromptIdForRegularPhoto([]), null);
  assert.equal(recordPromptIdForRegularPhoto(undefined), null);
});
