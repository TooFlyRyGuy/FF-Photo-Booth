import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  canRetryPhotoSave,
  claimShareSend,
  guestEmailShareSendDisabled,
  guestSmsShareSendDisabled,
  isShareableHttpsUrl,
  shareSendReady,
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
