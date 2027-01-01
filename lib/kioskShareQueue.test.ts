import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  canRetryPhotoSave,
  claimShareSend,
  guestEmailShareSendDisabled,
  guestSmsShareSendDisabled,
  isShareableHttpsUrl,
  queuedShareStillCurrent,
  shareSendReady,
  shareSessionStillCurrent,
  shouldQueueShareSendUntilReady,
} from './kioskSend.ts';
import { sharingCountdownShouldTick, sharingSendHoldActive } from './sharingScreen.ts';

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
  assert.match(sms, /queueShareSend\('sms'\)/);
  assert.equal(sms.includes('if (!pageUrl || !imageId) return;'), false);
  assert.match(email, /shouldQueueShareSendUntilReady/);
  assert.match(email, /queueShareSend\('email'\)/);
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

test('the sharing timeout stays paused while a text, email, or print is queued or sending', () => {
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
  assert.match(kiosk, /sharingSendHoldActive\(/);
  assert.match(kiosk, /printQueued: printQueuedRef\.current/);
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

test('Start Over during a pending commit does not re-queue the send or print', () => {
  assert.equal(shareSessionStillCurrent(4, 4), true);
  assert.equal(shareSessionStillCurrent(4, 5), false);

  const handlers = [
    ['const handleSendSms = async () => {', 'const handleSendWhatsApp'],
    ['const handleSendWhatsApp = async () => {', 'const handleSendEmail'],
    ['const handleSendEmail = async () => {', 'const resetKiosk'],
    ['const handlePrint = async (copies: number, imageId?: string) => {', 'handlePrintRef.current = handlePrint'],
  ] as const;
  for (const [start, end] of handlers) {
    const body = kiosk.slice(kiosk.indexOf(start), kiosk.indexOf(end));
    const epochAt = body.indexOf('deliveryEpochRef.current');
    const awaitAt = body.indexOf('await ');
    assert.ok(epochAt >= 0 && awaitAt > epochAt, `${start} captures the epoch before awaiting`);
    assert.match(body, /shareSessionStillCurrent\(/);
    const guardAt = body.indexOf('shareSessionStillCurrent(');
    const queueAt = Math.max(body.indexOf('queueShareSend('), body.indexOf('setPrintQueued(true)'), body.indexOf('window.open('));
    assert.ok(guardAt >= 0 && (queueAt < 0 || guardAt < queueAt), `${start} checks the epoch before queuing or sending`);
  }
});

test('a stale queue never fires for the next guest photo', () => {
  assert.equal(queuedShareStillCurrent(3, 3), true);
  assert.equal(queuedShareStillCurrent(3, 4), false);
  assert.equal(queuedShareStillCurrent(null, 4), false);

  const sendEffect = kiosk.slice(
    kiosk.indexOf('// Once the share link and image record exist'),
    kiosk.indexOf('// If generation finished while the guest was entering'),
  );
  assert.match(sendEffect, /queuedShareStillCurrent\(queuedSendEpochRef\.current, deliveryEpochRef\.current\)/);
  assert.match(sendEffect, /setSmsQueued\(false\)/);
  assert.match(sendEffect, /setEmailQueued\(false\)/);

  const printEffect = kiosk.slice(
    kiosk.indexOf('// A print tap that landed before the photo record existed'),
    kiosk.indexOf('// Keep one in-memory last photo'),
  );
  assert.match(printEffect, /queuedShareStillCurrent\(printQueuedEpochRef\.current, deliveryEpochRef\.current\)/);
  assert.match(printEffect, /setPrintQueued\(false\)/);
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
});
