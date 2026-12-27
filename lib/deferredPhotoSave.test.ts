import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  beginCommit,
  canRegenerateDuringDeferredSave,
  canShareLastPhoto,
  commitThenDispatch,
  countdownMayTickWithoutShareUrl,
  createDeferredPhotoSession,
  failCommit,
  finishCommit,
  holdContact,
  onDownload,
  onGenerationReady,
  onRegenerateRequested,
  onShowQrCode,
  onSkipOrStartOver,
  onWalkAwayTimeout,
  qrAreaMode,
  savedIdsForReuse,
  sharingActionsReady,
  shouldApplyAbandonedRegenerateSaveToCurrentPhoto,
  shouldApplyDeferredCommitResult,
  shouldAutoPrintUnapprovedTry,
  shouldCommitBeforeDispatch,
  shouldDeferPhotoSave,
  shouldHideRegenerateAfterCommit,
  shouldSaveAbandonedRegeneratePhoto,
  shouldSavePhotoImmediately,
} from './deferredPhotoSave.ts';

test('deferred-save gating: Guest Regenerate off keeps immediate save, on holds the photo', () => {
  assert.equal(shouldDeferPhotoSave(false), false);
  assert.equal(shouldDeferPhotoSave(undefined), false);
  assert.equal(shouldDeferPhotoSave(null), false);
  assert.equal(shouldSavePhotoImmediately(false), true);
  assert.equal(shouldSavePhotoImmediately(undefined), true);
  assert.equal(shouldDeferPhotoSave(true), true);
  assert.equal(shouldSavePhotoImmediately(true), false);

  const immediate = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: false }));
  assert.equal(immediate.status, 'committed');
  assert.equal(immediate.saveCount, 1);
  assert.ok(immediate.shareUrl);
  assert.ok(immediate.generatedImageId);

  const deferred = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  assert.equal(deferred.status, 'pending');
  assert.equal(deferred.saveCount, 0);
  assert.equal(deferred.shareUrl, null);
  assert.equal(deferred.generatedImageId, null);
  assert.equal(deferred.lastPhotoGeneration, null);
});

test('commit-once is idempotent: later share/print reuse the saved ids', () => {
  let session = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  const first = beginCommit(session, 'sms');
  assert.equal(first.shouldRunSave, true);
  assert.equal(first.alreadySaved, false);
  session = finishCommit(first.session);
  assert.equal(session.status, 'committed');
  assert.equal(session.saveCount, 1);
  const ids = savedIdsForReuse(session);
  assert.ok(ids);

  const second = beginCommit(session, 'email');
  assert.equal(second.shouldRunSave, false);
  assert.equal(second.alreadySaved, true);
  session = commitThenDispatch(session, 'email');
  session = commitThenDispatch(session, 'print');
  assert.equal(session.saveCount, 1);
  assert.deepEqual(savedIdsForReuse(session), ids);
  assert.deepEqual(session.dispatched, ['email', 'print']);
});

test('a commit already in flight does not start a second save', () => {
  let session = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  const first = beginCommit(session, 'qr');
  assert.equal(first.shouldRunSave, true);
  const overlapping = beginCommit(first.session, 'sms');
  assert.equal(overlapping.shouldRunSave, false);
  assert.equal(overlapping.session.status, 'committing');
  session = finishCommit(overlapping.session);
  assert.equal(session.saveCount, 1);
});

test('a failed commit returns the photo to pending so the guest can retry', () => {
  let session = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  session = beginCommit(session, 'sms').session;
  session = failCommit(session);
  assert.equal(session.status, 'pending');
  assert.equal(session.saveCount, 0);
  session = commitThenDispatch(session, 'sms');
  assert.equal(session.status, 'committed');
  assert.equal(session.saveCount, 1);
});

test('Regenerate saves the previous unsaved photo once and settles its credit once', () => {
  let session = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  assert.equal(session.generation, 1);
  assert.equal(session.saveCount, 0);
  assert.equal(session.creditSettleCount, 0);
  session = onRegenerateRequested(session);
  assert.equal(session.status, 'committed');
  assert.equal(session.saveCount, 1);
  assert.equal(session.creditSettleCount, 1);
  assert.deepEqual(session.savedGenerations, [1]);
  assert.deepEqual(session.discardedGenerations, []);
  session = onRegenerateRequested(session);
  assert.equal(session.saveCount, 1);
  assert.equal(session.creditSettleCount, 1);
  session = onGenerationReady(session);
  assert.equal(session.generation, 2);
  assert.equal(session.status, 'pending');
  assert.equal(session.saveCount, 1);
  assert.equal(session.creditSettleCount, 1);
  assert.equal(canShareLastPhoto(session), false);
  session = commitThenDispatch(session, 'sms');
  assert.equal(session.saveCount, 2);
  assert.equal(session.creditSettleCount, 2);
  assert.equal(session.savedGeneration, 2);
  assert.deepEqual(session.savedGenerations, [1, 2]);
  assert.deepEqual(session.discardedGenerations, []);
});

test('a photo already saved by Download or share is not saved again on Regenerate', () => {
  let downloaded = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  downloaded = onDownload(downloaded);
  assert.equal(downloaded.saveCount, 1);
  assert.equal(downloaded.creditSettleCount, 1);
  downloaded = onRegenerateRequested(downloaded);
  assert.equal(downloaded.status, 'committed');
  assert.equal(downloaded.saveCount, 1);
  assert.equal(downloaded.creditSettleCount, 1);
  assert.equal(shouldSaveAbandonedRegeneratePhoto({
    allowGuestRegenerate: true,
    hasPendingSave: false,
    saved: true,
  }), false);

  let shared = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  shared = commitThenDispatch(shared, 'sms');
  assert.equal(shared.saveCount, 1);
  shared = onRegenerateRequested(shared);
  assert.equal(shared.saveCount, 1);
  assert.equal(shared.creditSettleCount, 1);
  assert.deepEqual(shared.savedGenerations, [1]);
});

test('Skip / Start Over discards an unsaved try so nothing is written', () => {
  let session = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  session = onSkipOrStartOver(session);
  assert.equal(session.status, 'discarded');
  assert.equal(session.saveCount, 0);
  assert.equal(session.creditSettleCount, 1);
  assert.deepEqual(session.discardedGenerations, [1]);
  assert.deepEqual(session.savedGenerations, []);
  assert.equal(canShareLastPhoto(session), false);
  assert.equal(session.shareUrl, null);
});

test('Start Over during regeneration saves the previous photo instead of discarding it', () => {
  let session = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  session = onSkipOrStartOver(session, { regenerateInFlight: true });
  assert.equal(session.status, 'committed');
  assert.equal(session.saveCount, 1);
  assert.equal(session.creditSettleCount, 1);
  assert.deepEqual(session.savedGenerations, [1]);
  assert.deepEqual(session.discardedGenerations, []);
});

test('Download commits an unsaved Guest Regenerate photo once, then later shares reuse it', () => {
  let session = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  assert.equal(shouldCommitBeforeDispatch({
    allowGuestRegenerate: true,
    status: session.status,
    trigger: 'download',
  }), true);
  assert.equal(session.saveCount, 0);
  session = onDownload(session);
  assert.equal(session.status, 'committed');
  assert.equal(session.saveCount, 1);
  assert.deepEqual(session.dispatched, ['download']);
  assert.equal(canShareLastPhoto(session), true);
  const ids = savedIdsForReuse(session);
  assert.ok(ids);

  session = onDownload(session);
  session = commitThenDispatch(session, 'sms');
  assert.equal(session.saveCount, 1);
  assert.deepEqual(savedIdsForReuse(session), ids);
  assert.deepEqual(session.dispatched, ['download', 'sms']);
});

test('Download followed by Regenerate while the save is running keeps the download save', () => {
  let session = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  const started = beginCommit(session, 'download');
  assert.equal(started.shouldRunSave, true);
  session = started.session;
  assert.equal(session.status, 'committing');
  assert.equal(canRegenerateDuringDeferredSave(session.status), false);
  assert.equal(shouldApplyDeferredCommitResult({ epochAtCommit: 4, currentEpoch: 4 }), true);
  assert.equal(shouldApplyDeferredCommitResult({ epochAtCommit: 4, currentEpoch: 5 }), false);

  const afterRegen = onRegenerateRequested(session);
  assert.equal(afterRegen.status, 'committing');
  assert.equal(afterRegen.saveCount, 0);
  assert.deepEqual(afterRegen.discardedGenerations, []);
  assert.equal(shouldSaveAbandonedRegeneratePhoto({
    allowGuestRegenerate: true,
    hasPendingSave: true,
    committing: true,
  }), false);

  session = finishCommit(afterRegen);
  assert.equal(session.status, 'committed');
  assert.equal(session.saveCount, 1);
  assert.equal(session.savedGeneration, 1);
  assert.equal(canShareLastPhoto(session), true);
  assert.equal(canRegenerateDuringDeferredSave('pending'), true);
  assert.equal(canRegenerateDuringDeferredSave('committed'), true);
});

test('Download on an immediate-save event does not run a second save', () => {
  const session = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: false }));
  assert.equal(session.saveCount, 1);
  assert.equal(shouldCommitBeforeDispatch({
    allowGuestRegenerate: false,
    status: session.status,
    trigger: 'download',
  }), false);
  const after = onDownload(session);
  assert.equal(after.saveCount, 1);
  assert.deepEqual(after.dispatched, ['download']);
});

test('Show QR Code commits, then reveals the real QR instead of a placeholder', () => {
  let session = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  assert.equal(qrAreaMode(session), 'showQrButton');
  assert.equal(session.qrRevealed, false);
  session = onShowQrCode(session);
  assert.equal(session.status, 'committed');
  assert.equal(session.saveCount, 1);
  assert.equal(qrAreaMode(session), 'qr');
  assert.equal(session.qrRevealed, true);
  assert.ok(session.shareUrl?.startsWith('https://photo.funframephoto.com/'));
  const again = onShowQrCode(session);
  assert.equal(again.saveCount, 1);
});

test('Approve & Send, SMS, Email, Print, and Download commit before dispatch', () => {
  for (const trigger of ['approveAndSend', 'sms', 'email', 'print', 'download'] as const) {
    let session = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
    assert.equal(shouldCommitBeforeDispatch({
      allowGuestRegenerate: true,
      status: session.status,
      trigger,
    }), true);
    assert.equal(session.saveCount, 0);
    session = commitThenDispatch(session, trigger);
    assert.equal(session.status, 'committed', trigger);
    assert.equal(session.saveCount, 1, trigger);
    assert.deepEqual(session.dispatched, [trigger]);
    session = commitThenDispatch(session, trigger);
    assert.equal(session.saveCount, 1, `${trigger} stays idempotent`);
  }
});

test('immediate-save events do not commit-before-dispatch; the photo is already saved', () => {
  const session = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: false }));
  assert.equal(shouldCommitBeforeDispatch({
    allowGuestRegenerate: false,
    status: session.status,
    trigger: 'sms',
  }), false);
  const after = commitThenDispatch(session, 'sms');
  assert.equal(after.saveCount, 1);
  assert.deepEqual(after.dispatched, ['sms']);
});

test('walk-away timeout saves with no held contact, and auto-sends when a contact was held', () => {
  let noContact = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  noContact = onWalkAwayTimeout(noContact);
  assert.equal(noContact.status, 'committed');
  assert.equal(noContact.saveCount, 1);
  assert.deepEqual(noContact.dispatched, ['timeout']);
  assert.equal(canShareLastPhoto(noContact), true);

  let held = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  held = holdContact(held, { phone: '5551234567', email: 'guest@example.com' });
  held = onWalkAwayTimeout(held);
  assert.equal(held.status, 'committed');
  assert.equal(held.saveCount, 1);
  assert.deepEqual(held.dispatched, ['sms', 'email', 'timeout']);
});

test('Share last photo only references a committed photo, never an unsaved try', () => {
  let session = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  assert.equal(canShareLastPhoto(session), false);
  session = onRegenerateRequested(session);
  assert.equal(canShareLastPhoto(session), true);
  assert.equal(session.lastPhotoGeneration, 1);
  session = onGenerationReady(session);
  assert.equal(canShareLastPhoto(session), false);
  session = commitThenDispatch(session, 'email');
  assert.equal(canShareLastPhoto(session), true);
  assert.equal(session.lastPhotoGeneration, 2);
});

test('a late save from the previous photo cannot replace the new try pending save or IDs', () => {
  assert.equal(shouldApplyAbandonedRegenerateSaveToCurrentPhoto({
    epochAtAbandonedSave: 4,
    currentEpoch: 4,
  }), true);
  assert.equal(shouldApplyAbandonedRegenerateSaveToCurrentPhoto({
    epochAtAbandonedSave: 4,
    currentEpoch: 5,
  }), false);
  assert.equal(shouldApplyDeferredCommitResult({ epochAtCommit: 4, currentEpoch: 5 }), false);

  let session = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  session = onRegenerateRequested(session);
  const previousIds = savedIdsForReuse(session);
  assert.ok(previousIds);
  session = onGenerationReady(session);
  assert.equal(session.status, 'pending');
  assert.equal(session.shareUrl, null);
  assert.equal(session.generatedImageId, null);
  assert.equal(session.savedGeneration, null);
  // The previous save finishing after the epoch bump must not write those IDs
  // onto the new pending try.
  if (!shouldApplyAbandonedRegenerateSaveToCurrentPhoto({
    epochAtAbandonedSave: 4,
    currentEpoch: 5,
  })) {
    assert.equal(session.shareUrl, null);
    assert.equal(session.generatedImageId, null);
    assert.equal(session.status, 'pending');
  }
  session = commitThenDispatch(session, 'download');
  assert.equal(session.savedGeneration, 2);
  assert.notEqual(session.generatedImageId, previousIds.generatedImageId);
  assert.equal(session.saveCount, 2);
});

test('auto-print does not fire on an unapproved deferred try', () => {
  const pending = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true, autoPrintEnabled: true }));
  assert.equal(shouldAutoPrintUnapprovedTry({
    allowGuestRegenerate: true,
    autoPrintEnabled: true,
    status: pending.status,
  }), false);
  const committed = commitThenDispatch(pending, 'sms');
  assert.equal(shouldAutoPrintUnapprovedTry({
    allowGuestRegenerate: true,
    autoPrintEnabled: true,
    status: committed.status,
  }), true);
  assert.equal(committed.autoPrinted, true);

  const immediate = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: false, autoPrintEnabled: true }));
  assert.equal(shouldAutoPrintUnapprovedTry({
    allowGuestRegenerate: false,
    autoPrintEnabled: true,
    status: immediate.status,
  }), true);
});

test('sharing actions and the walk-away countdown work before a deferred photo is saved', () => {
  const pending = onGenerationReady(createDeferredPhotoSession({ allowGuestRegenerate: true }));
  assert.equal(sharingActionsReady({
    allowGuestRegenerate: true,
    status: pending.status,
    shareUrl: pending.shareUrl,
    generatedImageId: pending.generatedImageId,
  }), true);
  assert.equal(countdownMayTickWithoutShareUrl({ allowGuestRegenerate: true, status: pending.status }), true);
  assert.equal(countdownMayTickWithoutShareUrl({ allowGuestRegenerate: false, status: 'committed' }), false);
  assert.equal(shouldHideRegenerateAfterCommit({
    allowGuestRegenerate: true,
    status: 'pending',
    shared: false,
  }), false);
  const committed = commitThenDispatch(pending, 'print');
  assert.equal(shouldHideRegenerateAfterCommit({
    allowGuestRegenerate: true,
    status: committed.status,
    shared: false,
  }), true);
});

test('kiosk wires deferred save, Show QR, skip discard, timeout commit, and download commit', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  assert.match(kiosk, /shouldDeferPhotoSave/);
  assert.match(kiosk, /commitPendingPhotoIfNeeded/);
  assert.match(kiosk, /discardPendingPhoto/);
  assert.match(kiosk, /t\('kiosk.showQrCode'\)/);
  assert.match(kiosk, /Show QR Code/);
  assert.match(kiosk, /t\('kiosk.regenerate'\)/);
  assert.match(kiosk, /Not happy with this image\? Tap to regenerate!/);
  const skipUses = kiosk.split('onClick={handleSkipOrStartOver}').length - 1;
  assert.ok(skipUses >= 3, 'sharing-screen Skip / Start Over discards an unsaved try');

  const downloadStart = kiosk.indexOf('const handleDownload = async () => {');
  assert.ok(downloadStart >= 0);
  const downloadBody = kiosk.slice(downloadStart, kiosk.indexOf('\n  };', downloadStart));
  assert.match(downloadBody, /commitPendingPhotoIfNeeded/);
  const commitAt = downloadBody.indexOf('commitPendingPhotoIfNeeded');
  const shareAt = downloadBody.indexOf('navigator.share');
  assert.ok(commitAt >= 0 && shareAt >= 0 && commitAt < shareAt, 'download starts the save before the iPhone share sheet');
  assert.equal(downloadBody.includes('await commitPendingPhotoIfNeeded()'), false, 'do not await the save before navigator.share');
  assert.match(downloadBody, /await downloadCommit/);

  const commitStart = kiosk.indexOf('const commitPendingPhotoIfNeeded');
  const commitBody = kiosk.slice(commitStart, kiosk.indexOf('\n  };', commitStart));
  assert.match(commitBody, /shouldApplyDeferredCommitResult/);
  assert.match(commitBody, /epochAtCommit/);
  assert.match(commitBody, /pendingSaveRef\.current === pending/);
  assert.match(commitBody, /commitEpochRef\.current === deliveryEpochRef\.current/);

  const regenStart = kiosk.indexOf('const handleGuestRegenerate');
  const regenBody = kiosk.slice(regenStart, kiosk.indexOf('\n  };', regenStart));
  assert.match(regenBody, /canRegenerateDuringDeferredSave\(deferredSaveStatusRef\.current\)/);
  assert.match(regenBody, /await persistCurrentAbandonedPhoto\(previous, \{ keepOnReload: true \}\)/);
  assert.match(regenBody, /void saveAbandonedPendingPhoto\(previous, deliveryEpochRef\.current\)/);
  assert.match(kiosk, /disabled=\{regenerateInFlight \|\| !guestRegenerateVisible \|\| !canRegenerateDuringDeferredSave\(deferredSaveStatus\)\}/);
  assert.match(kiosk, /shouldSaveAbandonedRegeneratePhoto/);
  assert.match(kiosk, /loadAbandonedRegeneratePhotos\(event\.id\)/);
  assert.match(kiosk, /createJoinablePhotoSave/);
  assert.match(kiosk, /pending\.savePromise/);
  assert.match(kiosk, /pagehide/);
  assert.match(kiosk, /resolveAbandonedPersistId/);
  assert.match(kiosk, /resolveAbandonedPersistImage/);
  assert.equal(kiosk.includes('abandonedPersistRecordRef.current?.id || abandonedRegenerateRecordId'), false);
  assert.match(kiosk, /await persistCurrentAbandonedPhoto\(previous, \{ keepOnReload: true \}\)/);
  assert.equal(kiosk.includes('settleDiscardedPendingSave(previousPendingSaveRef.current)'), false);

  const abandonedStart = kiosk.indexOf('const saveAbandonedPendingPhoto');
  const abandonedBody = kiosk.slice(abandonedStart, kiosk.indexOf('\n  };', abandonedStart));
  assert.match(abandonedBody, /retryAbandonedPhotoSave/);
  assert.match(abandonedBody, /pending\.run\(\)/);
  assert.match(abandonedBody, /pending\.savePromise/);
  assert.match(abandonedBody, /shouldKeepAbandonedPhotoUntilSaved/);
  assert.match(abandonedBody, /await clearAbandonedRegeneratePhoto\(pending\.persistId\)/);
  assert.match(abandonedBody, /shouldApplyAbandonedRegenerateSaveToCurrentPhoto/);
  assert.match(abandonedBody, /pendingSaveRef\.current === pending/);
  assert.equal(abandonedBody.includes('shareUrlRef.current ='), false);
  assert.equal(abandonedBody.includes('generatedImageIdRef.current ='), false);
  assert.equal(abandonedBody.includes('settleDiscardedPendingSave'), false);

  const skipStart = kiosk.indexOf('const handleSkipOrStartOver');
  const skipBody = kiosk.slice(skipStart, kiosk.indexOf('\n  };', skipStart));
  assert.match(skipBody, /shouldDiscardPendingOnStartOver/);
  assert.match(skipBody, /saveAbandonedPendingPhoto/);
  assert.match(skipBody, /await persistCurrentAbandonedPhoto\(previous, \{ keepOnReload: true \}\)/);
  assert.match(skipBody, /discardPendingPhoto/);
});
