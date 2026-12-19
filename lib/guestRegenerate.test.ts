import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  canShowApproveAndSend,
  canShowGuestRegenerate,
  clampMaxGuestRegenerations,
  guestHasSharedPhoto,
  guestRegenerateColumns,
  hasHeldQueuedSend,
  heldQueuedContactsAfterRegenerate,
  readGuestRegenerateSettings,
  regenerationsLeft,
  shouldAutoSendQueuedWhenPhotoReady,
  shouldDeferTimeoutUntilRegenerateSettles,
  shouldDispatchHeldSendOnTimeout,
  shouldHoldQueuedSendForApproval,
} from './guestRegenerate.ts';

test('defaults: off, max 2, hide after share', () => {
  assert.deepEqual(readGuestRegenerateSettings({}), {
    allowGuestRegenerate: false,
    maxGuestRegenerations: 2,
    hideRegenerateAfterShare: true,
  });
  assert.deepEqual(readGuestRegenerateSettings(null), readGuestRegenerateSettings({}));
  // Columns not in the database yet: the row simply lacks them.
  assert.deepEqual(readGuestRegenerateSettings({ id: 'x', hide_skip_start_over: true }), readGuestRegenerateSettings({}));
});

test('reads snake_case rows and camelCase events', () => {
  assert.deepEqual(
    readGuestRegenerateSettings({ allow_guest_regenerate: true, max_guest_regenerations: 5, hide_regenerate_after_share: false }),
    { allowGuestRegenerate: true, maxGuestRegenerations: 5, hideRegenerateAfterShare: false }
  );
  assert.deepEqual(
    readGuestRegenerateSettings({ allowGuestRegenerate: true, maxGuestRegenerations: 3, hideRegenerateAfterShare: false }),
    { allowGuestRegenerate: true, maxGuestRegenerations: 3, hideRegenerateAfterShare: false }
  );
});

test('max regenerations is clamped to 1-10', () => {
  assert.equal(clampMaxGuestRegenerations(0), 1);
  assert.equal(clampMaxGuestRegenerations(-4), 1);
  assert.equal(clampMaxGuestRegenerations(11), 10);
  assert.equal(clampMaxGuestRegenerations(2.9), 2);
  assert.equal(clampMaxGuestRegenerations('4'), 4);
  assert.equal(clampMaxGuestRegenerations(null), 2);
  assert.equal(clampMaxGuestRegenerations('abc'), 2);
  assert.equal(clampMaxGuestRegenerations(undefined), 2);
});

test('columns written on save use the clamped values', () => {
  assert.deepEqual(guestRegenerateColumns({ allowGuestRegenerate: true, maxGuestRegenerations: 25 }), {
    allow_guest_regenerate: true,
    max_guest_regenerations: 10,
    hide_regenerate_after_share: true,
  });
  assert.deepEqual(guestRegenerateColumns(undefined), {
    allow_guest_regenerate: false,
    max_guest_regenerations: 2,
    hide_regenerate_after_share: true,
  });
});

test('shared = any send, queued send, download, print or QR open', () => {
  assert.equal(guestHasSharedPhoto({}), false);
  for (const key of ['smsSent', 'emailSent', 'whatsappSent', 'smsQueued', 'emailQueued', 'downloaded', 'printStarted', 'qrOpened'] as const) {
    assert.equal(guestHasSharedPhoto({ [key]: true }), true, key);
  }
});

test('remaining count', () => {
  assert.equal(regenerationsLeft({ maxGuestRegenerations: 2 }, 0), 2);
  assert.equal(regenerationsLeft({ maxGuestRegenerations: 2 }, 1), 1);
  assert.equal(regenerationsLeft({ maxGuestRegenerations: 2 }, 2), 0);
  assert.equal(regenerationsLeft({ maxGuestRegenerations: 2 }, 5), 0);
});

const base = {
  settings: { allowGuestRegenerate: true, maxGuestRegenerations: 2, hideRegenerateAfterShare: true },
  view: 'result',
  regenerationsUsed: 0,
  hasSourceImage: true,
  hasSelectedPrompt: true,
  shared: false,
};

test('button shows when allowed, on the result screen, with regenerations left', () => {
  assert.equal(canShowGuestRegenerate(base), true);
  assert.equal(canShowGuestRegenerate({ ...base, regenerationsUsed: 1 }), true);
});

test('button hidden when the event does not allow it (default)', () => {
  assert.equal(canShowGuestRegenerate({ ...base, settings: {} }), false);
  assert.equal(canShowGuestRegenerate({ ...base, settings: null }), false);
  assert.equal(canShowGuestRegenerate({ ...base, settings: { allowGuestRegenerate: false } }), false);
});

test('button hidden once the limit is used up', () => {
  assert.equal(canShowGuestRegenerate({ ...base, regenerationsUsed: 2 }), false);
  assert.equal(canShowGuestRegenerate({ ...base, settings: { ...base.settings, maxGuestRegenerations: 1 }, regenerationsUsed: 1 }), false);
  assert.equal(canShowGuestRegenerate({ ...base, settings: { ...base.settings, maxGuestRegenerations: 3 }, regenerationsUsed: 2 }), true);
});

test('button only on the sharing result screen', () => {
  for (const view of ['delivery', 'thank-you', 'processing', 'review', 'attract']) {
    assert.equal(canShowGuestRegenerate({ ...base, view }), false, view);
  }
});

test('button needs the source photo and the selected prompt', () => {
  assert.equal(canShowGuestRegenerate({ ...base, hasSourceImage: false }), false);
  assert.equal(canShowGuestRegenerate({ ...base, hasSelectedPrompt: false }), false);
});

test('hide after share: hidden once shared only when the setting is on', () => {
  assert.equal(canShowGuestRegenerate({ ...base, shared: true }), false);
  assert.equal(canShowGuestRegenerate({ ...base, shared: true, settings: { ...base.settings, hideRegenerateAfterShare: false } }), true);
  // Missing setting behaves like the default (hide).
  assert.equal(canShowGuestRegenerate({ ...base, shared: true, settings: { allowGuestRegenerate: true } }), false);
});

test('queued sends auto-send when Guest Regenerate is off, and hold when it is on', () => {
  assert.equal(shouldHoldQueuedSendForApproval(false), false);
  assert.equal(shouldHoldQueuedSendForApproval(undefined), false);
  assert.equal(shouldHoldQueuedSendForApproval(null), false);
  assert.equal(shouldAutoSendQueuedWhenPhotoReady(false), true);
  assert.equal(shouldAutoSendQueuedWhenPhotoReady(undefined), true);
  assert.equal(shouldHoldQueuedSendForApproval(true), true);
  assert.equal(shouldAutoSendQueuedWhenPhotoReady(true), false);
});

test('a held queued send is not treated as shared, so Regenerate stays visible', () => {
  assert.equal(guestHasSharedPhoto({ smsQueued: true, queuedHeldForApproval: true }), false);
  assert.equal(guestHasSharedPhoto({ emailQueued: true, queuedHeldForApproval: true }), false);
  assert.equal(guestHasSharedPhoto({ smsQueued: true, emailQueued: true, queuedHeldForApproval: true }), false);
  const heldShared = guestHasSharedPhoto({ smsQueued: true, queuedHeldForApproval: true });
  assert.equal(canShowGuestRegenerate({ ...base, shared: heldShared }), true);
});

test('once the held send actually goes out, hide-after-share applies', () => {
  const sentShared = guestHasSharedPhoto({ smsQueued: false, smsSent: true, queuedHeldForApproval: true });
  assert.equal(sentShared, true);
  assert.equal(canShowGuestRegenerate({ ...base, shared: sentShared }), false);
  assert.equal(canShowGuestRegenerate({
    ...base,
    shared: sentShared,
    settings: { ...base.settings, hideRegenerateAfterShare: false },
  }), true);
});

test('non-regenerate events still treat a queued send as shared', () => {
  assert.equal(guestHasSharedPhoto({ smsQueued: true }), true);
  assert.equal(guestHasSharedPhoto({ emailQueued: true, queuedHeldForApproval: false }), true);
});

test('held contacts survive regeneration, and Approve & Send remains after the last regeneration', () => {
  const held = heldQueuedContactsAfterRegenerate({
    smsQueued: true,
    emailQueued: true,
    phone: '5551234567',
    email: 'guest@example.com',
  });
  assert.deepEqual(held, {
    smsQueued: true,
    emailQueued: true,
    phone: '5551234567',
    email: 'guest@example.com',
  });
  assert.equal(hasHeldQueuedSend({
    allowGuestRegenerate: true,
    smsQueued: held.smsQueued,
    emailQueued: held.emailQueued,
    phone: held.phone,
    email: held.email,
  }), true);
  assert.equal(canShowGuestRegenerate({ ...base, regenerationsUsed: 2, shared: false }), false);
  assert.equal(canShowApproveAndSend({
    allowGuestRegenerate: true,
    view: 'result',
    smsQueued: true,
    phone: '5551234567',
    regenerateInFlight: false,
  }), true);
});

test('Approve & Send is hidden while regenerating, after send, and when Guest Regenerate is off', () => {
  const held = {
    allowGuestRegenerate: true,
    view: 'result',
    smsQueued: true,
    phone: '5551234567',
  };
  assert.equal(canShowApproveAndSend(held), true);
  assert.equal(canShowApproveAndSend({ ...held, regenerateInFlight: true }), false);
  assert.equal(canShowApproveAndSend({ ...held, smsSent: true }), false);
  assert.equal(canShowApproveAndSend({ ...held, allowGuestRegenerate: false }), false);
  assert.equal(canShowApproveAndSend({ ...held, view: 'processing' }), false);
});

test('timeout auto-sends a held queue once regeneration is idle, and never double-sends', () => {
  const ready = {
    allowGuestRegenerate: true,
    hasHeldQueuedSend: true,
    regenerateInFlight: false,
    timeoutFired: true,
  };
  assert.equal(shouldDispatchHeldSendOnTimeout(ready), true);
  assert.equal(shouldDispatchHeldSendOnTimeout({ ...ready, timeoutFired: false }), false);
  assert.equal(shouldDispatchHeldSendOnTimeout({ ...ready, allowGuestRegenerate: false }), false);
  assert.equal(shouldDispatchHeldSendOnTimeout({ ...ready, hasHeldQueuedSend: false }), false);
  assert.equal(shouldDispatchHeldSendOnTimeout({ ...ready, regenerateInFlight: true }), false);
  assert.equal(shouldDeferTimeoutUntilRegenerateSettles({ timeoutFired: true, regenerateInFlight: true }), true);
  assert.equal(shouldDeferTimeoutUntilRegenerateSettles({ timeoutFired: true, regenerateInFlight: false }), false);
  // Guest tapped Approve & Send just before timeout: do not send again.
  assert.equal(shouldDispatchHeldSendOnTimeout({ ...ready, alreadyDispatched: true }), false);
  assert.equal(shouldDispatchHeldSendOnTimeout({ ...ready, sendInFlight: true }), false);
});

test('kiosk result screen shows a regenerate loading overlay and disables share actions', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  assert.match(kiosk, /data-testid="guest-regenerate-overlay"/);
  assert.match(kiosk, /t\('kiosk.regeneratingPhoto'\)/);
  assert.match(kiosk, /Regenerating your photo\.\.\./);
  assert.match(kiosk, /regenerateInFlight/);
  assert.match(kiosk, /disabled=\{regenerateInFlight/);
  assert.match(kiosk, /t\('kiosk.approveAndSend'\)/);
  assert.match(kiosk, /shouldHoldQueuedSendForApproval/);
  assert.match(kiosk, /shouldDispatchHeldSendOnTimeout/);
});
