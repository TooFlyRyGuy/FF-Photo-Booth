import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  beginShareSession,
  canRetryPhotoSave,
  claimShareSend,
  guestEmailShareSendDisabled,
  guestSmsShareSendDisabled,
  isShareableHttpsUrl,
  queueShareAfterAwait,
  queueShareOnSession,
  queuedShareMayFire,
  queuedShareStillCurrent,
  shareSendReady,
  shareSessionStillCurrent,
  shouldQueueShareSendUntilReady,
  type ShareQueueState,
} from './kioskSend.ts';

const freshSession = (): ShareQueueState => ({
  epoch: 1,
  smsQueued: false,
  emailQueued: false,
  printQueued: false,
  queuedSendEpoch: null,
  printQueuedEpoch: null,
});
import { sharingCountdownShouldTick, sharingSendHoldActive } from './sharingScreen.ts';
import { shouldDispatchHeldSendOnTimeout } from './guestRegenerate.ts';
import { runDeferredTimeoutSave } from './deferredPhotoSave.ts';

const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');

test('an early SMS or email tap is allowed before the link exists, and queues until the save is ready', () => {
  assert.equal(guestSmsShareSendDisabled({ phone: '5551234567', smsSending: false }), false);
  assert.equal(guestEmailShareSendDisabled({ email: 'guest@example.com', emailSending: false }), false);
  assert.equal(shouldQueueShareSendUntilReady({ shareUrl: null, generatedImageId: null }), true);
  assert.equal(shouldQueueShareSendUntilReady({
    shareUrl: 'https://photo.example/1',
    generatedImageId: null,
  }), true);
  assert.equal(shareSendReady('https://photo.example/1', 'img-1'), true);
  assert.equal(isShareableHttpsUrl('data:image/jpeg;base64,abc'), false);
  assert.equal(isShareableHttpsUrl('https://photo.funframephoto.com/abcd1234ef/Party-001.jpg'), true);

  const sms = kiosk.slice(kiosk.indexOf('const handleSendSms = async () => {'), kiosk.indexOf('const handleSendWhatsApp'));
  const email = kiosk.slice(kiosk.indexOf('const handleSendEmail = async () => {'), kiosk.indexOf('const resetKiosk'));
  assert.match(sms, /shouldQueueShareSendUntilReady/);
  assert.match(sms, /queueShareAfterAwait\(readShareQueue\(\), epochAtSend, 'sms'\)/);
  assert.equal(sms.includes('if (!pageUrl || !imageId) return;'), false);
  assert.match(email, /shouldQueueShareSendUntilReady/);
  assert.match(email, /queueShareAfterAwait\(readShareQueue\(\), epochAtSend, 'email'\)/);
  assert.equal(email.includes('if (!pageUrl || !imageId) return;'), false);
  assert.match(kiosk, /const smsAvailable = event\.smsEnabled !== false;/);
  assert.match(kiosk, /const qrAvailable = event\.qrSharingEnabled !== false;/);
  assert.match(kiosk, /holdBackgroundPhotoSave\(sendEpoch/);
});

test('the same photo, channel, and destination can be claimed only once', () => {
  const started = new Set<string>();
  assert.equal(claimShareSend(started, 'img-1:sms:5551234567'), true);
  assert.equal(claimShareSend(started, 'img-1:sms:5551234567'), false);
  assert.equal(claimShareSend(started, 'img-1:email:guest@example.com'), true);
  assert.equal(kiosk.split('claimShareSend(autoSendStartedRef.current').length - 1 >= 3, true);
  assert.match(kiosk, /shareUrlRef\.current \|\| pageUrl/);
});

test('an ordinary queue waiting on the save still holds the countdown', () => {
  const ready = { view: 'result', sharingScreenTimeout: 30, shareUrl: 'https://example.com/p' };
  assert.equal(sharingSendHoldActive({ smsQueued: true }), true);
  assert.equal(sharingSendHoldActive({ emailQueued: true }), true);
  assert.equal(sharingSendHoldActive({ smsSending: true }), true);
  assert.equal(sharingSendHoldActive({ emailSending: true }), true);
  assert.equal(sharingSendHoldActive({ printQueued: true }), true);
  assert.equal(sharingSendHoldActive({}), false);
  assert.equal(sharingCountdownShouldTick({ ...ready, smsQueued: true }), false);
  assert.equal(sharingCountdownShouldTick({ ...ready, emailQueued: true }), false);
  assert.equal(sharingCountdownShouldTick({ ...ready, smsSending: true }), false);
  assert.equal(sharingCountdownShouldTick({ ...ready, emailSending: true }), false);
  assert.equal(sharingCountdownShouldTick({ ...ready, printQueued: true }), false);
  assert.equal(sharingCountdownShouldTick(ready), true);
});

test('a walk-away Guest Regenerate hold lets the countdown run, sends once, then resets', async () => {
  const held = {
    view: 'result',
    sharingScreenTimeout: 30,
    shareUrl: null,
    deferredPending: true,
    smsQueued: true,
    heldForApproval: true,
  };
  assert.equal(sharingSendHoldActive({ smsQueued: true, heldForApproval: true }), false);
  assert.equal(sharingCountdownShouldTick(held), true);
  assert.equal(sharingCountdownShouldTick({ ...held, smsSending: true }), false);

  const outcome = await runDeferredTimeoutSave({
    save: async () => ({ shareUrl: 'https://photo.example/1', generatedImageId: 'img-1', photoRecordId: 'p-1' }),
    smsQueued: true,
    emailQueued: false,
    sleep: async () => {},
  });
  assert.equal(outcome.saved?.generatedImageId, 'img-1');
  assert.equal(outcome.smsQueued, true);
  assert.equal(outcome.reset, false);
  assert.equal(outcome.timeoutSaveInFlight, false);
  assert.equal(shouldDispatchHeldSendOnTimeout({
    allowGuestRegenerate: true,
    hasHeldQueuedSend: outcome.smsQueued,
    regenerateInFlight: false,
    sendInFlight: false,
    alreadyDispatched: false,
    timeoutFired: true,
  }), true);
  assert.equal(shouldDispatchHeldSendOnTimeout({
    allowGuestRegenerate: true,
    hasHeldQueuedSend: outcome.smsQueued,
    regenerateInFlight: false,
    sendInFlight: false,
    alreadyDispatched: true,
    timeoutFired: true,
  }), false);
});

test('Start Over during a timeout save does not touch the next guest queue or session', async () => {
  for (const saveResult of [null, { shareUrl: 'https://photo.example/old', generatedImageId: 'old', photoRecordId: 'p-old' }] as const) {
    let epoch = 1;
    let release: (value: typeof saveResult) => void = () => {};
    const pending = new Promise<typeof saveResult>((resolve) => { release = resolve; });
    const nextGuest = queueShareOnSession({
      epoch: 2,
      smsQueued: false,
      emailQueued: false,
      printQueued: false,
      queuedSendEpoch: null,
      printQueuedEpoch: null,
    }, 'sms');

    const run = runDeferredTimeoutSave({
      save: () => pending,
      smsQueued: true,
      emailQueued: false,
      epochAtTimeout: 1,
      currentEpoch: () => epoch,
      sleep: async () => {},
    });
    epoch = 2;
    release(saveResult);
    const outcome = await run;

    assert.equal(outcome.stale, true);
    assert.equal(outcome.reset, false);
    assert.equal(outcome.droppedHeldSend, false);
    assert.equal(outcome.smsQueued, true);
    assert.equal(nextGuest.smsQueued, true);
    assert.equal(nextGuest.queuedSendEpoch, 2);
    // The stale run must not clear an in-flight flag that now belongs to the new session.
    assert.equal(outcome.timeoutSaveInFlight, true);
  }
});

test('a failed Guest Regenerate timeout save clears the held queue and resets', async () => {
  let calls = 0;
  const outcome = await runDeferredTimeoutSave({
    save: async () => {
      calls += 1;
      return null;
    },
    smsQueued: true,
    emailQueued: true,
    sleep: async () => {},
  });
  assert.equal(calls, 3);
  assert.equal(outcome.saved, null);
  assert.equal(outcome.smsQueued, false);
  assert.equal(outcome.emailQueued, false);
  assert.equal(outcome.photoSaveFailed, true);
  assert.equal(outcome.timeoutSaveInFlight, false);
  assert.equal(outcome.reset, true);
  assert.equal(outcome.droppedHeldSend, true);
  assert.equal(outcome.attempts, 3);
});

test('retry is offered only after a failed save, and the kiosk keeps the queued send', () => {
  assert.equal(canRetryPhotoSave({ saveFailed: true, saveInFlight: false }), true);
  assert.equal(canRetryPhotoSave({ saveFailed: true, saveInFlight: true }), false);
  assert.equal(canRetryPhotoSave({ saveFailed: false, saveInFlight: false }), false);
  assert.match(kiosk, /const retryPhotoSave = async/);
  assert.match(kiosk, /t\('kiosk\.retrySave'\)/);
  assert.match(kiosk, /t\('kiosk\.photoSaveFailed'\)/);
  const retry = kiosk.slice(kiosk.indexOf('const retryPhotoSave = async'), kiosk.indexOf('// --- GENERATION LOGIC ---'));
  assert.equal(retry.includes('setSmsQueued(false)'), false);
  assert.equal(retry.includes('setPhoneNumber('), false);
  assert.equal(retry.includes('setEmailAddress('), false);
});

test('a regenerate with a preserved queue still sends once on the new photo', async () => {
  let session = queueShareOnSession(freshSession(), 'sms');
  session = queueShareOnSession(session, 'email');
  assert.equal(session.queuedSendEpoch, 1);

  // Guest Regenerate keeps the held queue and moves it onto the new photo's epoch.
  session = beginShareSession(session, { preserveQueued: true });
  assert.equal(session.epoch, 2);
  assert.equal(session.smsQueued, true);
  assert.equal(session.emailQueued, true);
  assert.equal(session.queuedSendEpoch, 2);
  assert.equal(queuedShareMayFire({
    queued: session.smsQueued,
    queuedEpoch: session.queuedSendEpoch,
    currentEpoch: session.epoch,
    ready: false,
  }), false);

  let sends = 0;
  const save = Promise.resolve().then(() => {
    if (queuedShareMayFire({
      queued: session.smsQueued,
      queuedEpoch: session.queuedSendEpoch,
      currentEpoch: session.epoch,
      ready: true,
    })) {
      sends += 1;
      session = { ...session, smsQueued: false };
    }
  });
  await save;
  await save;
  assert.equal(sends, 1);
  assert.equal(session.smsQueued, false);
  assert.equal(session.emailQueued, true);
});

test('a regenerate with a queued print clears it, and the countdown is not held', () => {
  let session = queueShareOnSession(freshSession(), 'print');
  assert.equal(session.printQueued, true);
  assert.equal(sharingCountdownShouldTick({
    view: 'result',
    sharingScreenTimeout: 30,
    shareUrl: 'https://example.com/p',
    printQueued: session.printQueued,
  }), false);

  session = beginShareSession(session, { preserveQueued: true });
  assert.equal(session.printQueued, false);
  assert.equal(session.printQueuedEpoch, null);
  assert.equal(sharingSendHoldActive({ printQueued: session.printQueued }), false);
  assert.equal(sharingCountdownShouldTick({
    view: 'result',
    sharingScreenTimeout: 30,
    shareUrl: 'https://example.com/p',
    printQueued: session.printQueued,
  }), true);

  // A queue left over from an older epoch is not rebound onto the new photo.
  const stale = beginShareSession({
    ...freshSession(),
    smsQueued: true,
    queuedSendEpoch: 0,
  }, { preserveQueued: true });
  assert.equal(stale.smsQueued, false);
  assert.equal(stale.queuedSendEpoch, null);
});

test('Start Over during a pending commit does not re-queue the send or print', async () => {
  let session = freshSession();
  const epochAtTap = session.epoch;
  let release: () => void = () => {};
  const pendingCommit = new Promise<void>((resolve) => { release = resolve; });

  const tap = pendingCommit.then(() => {
    session = queueShareAfterAwait(session, epochAtTap, 'sms');
    session = queueShareAfterAwait(session, epochAtTap, 'print');
  });

  session = beginShareSession(session);
  assert.equal(session.epoch, 2);
  assert.equal(session.smsQueued, false);
  release();
  await tap;

  assert.equal(session.smsQueued, false);
  assert.equal(session.printQueued, false);
  assert.equal(session.queuedSendEpoch, null);
  assert.equal(session.printQueuedEpoch, null);
});

test('a stale queue never fires for the next guest photo', async () => {
  let session = queueShareOnSession(freshSession(), 'sms');
  session = queueShareOnSession(session, 'print');
  // Start Over drops the queue. A leftover epoch from the previous guest must not send.
  const staleSendEpoch = session.queuedSendEpoch;
  const stalePrintEpoch = session.printQueuedEpoch;
  session = beginShareSession(session);
  session = { ...session, smsQueued: true, printQueued: true, queuedSendEpoch: staleSendEpoch, printQueuedEpoch: stalePrintEpoch };

  let fired = 0;
  await Promise.resolve().then(() => {
    if (queuedShareMayFire({
      queued: session.smsQueued,
      queuedEpoch: session.queuedSendEpoch,
      currentEpoch: session.epoch,
      ready: true,
    })) fired += 1;
    if (queuedShareMayFire({
      queued: session.printQueued,
      queuedEpoch: session.printQueuedEpoch,
      currentEpoch: session.epoch,
      ready: true,
    })) fired += 1;
  });
  assert.equal(fired, 0);
  assert.equal(queuedShareStillCurrent(staleSendEpoch, session.epoch), false);
  assert.equal(queuedShareStillCurrent(null, session.epoch), false);
});

test('WhatsApp shows the save-failed state instead of spinning after a failed save', () => {
  const whatsapp = kiosk.slice(kiosk.indexOf('const renderWhatsAppForm'), kiosk.indexOf('const renderEmailForm'));
  assert.match(whatsapp, /photoSaveFailed && !shareLinkReady/);
  assert.match(whatsapp, /kiosk\.photoSaveFailed/);
  assert.match(kiosk, /activeSheet === 'whatsapp'[\s\S]*renderSaveRetry\(\)/);
});

test('a Regular Photo retry reuses uploads and the inserted photo row', () => {
  const regular = kiosk.slice(kiosk.indexOf('const handleRegularPhoto'), kiosk.indexOf('const restoreAfterFailedRegenerate'));
  assert.match(regular, /regularSaveProgress/);
  assert.match(regular, /archivePlan\.uploadClean && !regularSaveProgress\.bucketPath/);
  assert.match(regular, /if \(!photoRecordId\) photoRecordId = await retryAsync/);
  assert.match(regular, /if \(!imageId\)/);
  assert.match(regular, /autoPrintStarted: false/);
  assert.match(regular, /if \(!regularSaveProgress\.autoPrintStarted\)/);
});

test('clean and overlay uploads use distinct storage names when both are stored', () => {
  const save = kiosk.slice(kiosk.indexOf('const savePhotoInBackground'), kiosk.indexOf('const startGalleryUploads'));
  assert.match(save, /stableAbandonedPhotoFileName\(saveCheckpoint\.persistId, 'final'\)/);
  assert.match(save, /replace\(\/-final\\\.jpg\$\/, '-overlay\.jpg'\)/);
  assert.match(save, /archivePlan\.uploadClean/);
  assert.match(save, /uploadGeneratedPhoto\(finalComposite, event\.id, overlayFileName/);
  assert.match(save, /const localShareUrl = overlayUrl \|\| bucketUrl;/);
  assert.match(save, /existingHttpsUrl: cardPrintSheet \? null : compositedHttpsUrl/);
});

test('the background save wrapper retries the whole save and is the only immediate-save error banner', () => {
  const hold = kiosk.slice(kiosk.indexOf('const holdBackgroundPhotoSave'), kiosk.indexOf('const retryPhotoSave'));
  assert.match(hold, /attempt < 4/);
  assert.match(hold, /\[1000, 2000, 4000\]/);
  assert.match(hold, /deliveryEpochRef\.current !== epoch/);
  assert.match(hold, /shareSendReady\(shareUrlRef\.current, generatedImageIdRef\.current\)/);
  assert.match(hold, /markPhotoSaveReady\(\)/);
  assert.match(hold, /markPhotoSaveFailed\(\)/);
  assert.match(hold, /photoSaveInFlightRef\.current = true/);
  const gen = kiosk.slice(kiosk.indexOf('const handleGenerate'), kiosk.indexOf('const handleRegularPhoto'));
  assert.match(gen, /if \(deferPhotoSave\) setErrorMsg\(t\('kiosk\.photoSaveFailed'\)\)/);
  assert.match(gen, /firstCleanUpload/);
  assert.match(gen, /backgroundGalleryStarted/);
  assert.match(gen, /backgroundAutoPrintStarted/);
  const immediateCatch = gen.slice(gen.indexOf('void holdBackgroundPhotoSave(sendEpoch, () => savePhotoInBackground()'));
  assert.equal(immediateCatch.includes('markPhotoSaveFailed()'), false);
  const regular = kiosk.slice(kiosk.indexOf('const handleRegularPhoto'), kiosk.indexOf('const restoreAfterFailedRegenerate'));
  assert.equal(regular.includes("setErrorMsg(t('kiosk.photoSaveFailed'))"), false);
  assert.equal(regular.includes('markPhotoSaveFailed()'), false);
});
