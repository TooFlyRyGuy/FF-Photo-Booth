import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  guestContactEnterShouldSend,
  guestEmailQueueSendDisabled,
  guestEmailShareSendDisabled,
  guestSmsQueueSendDisabled,
  guestSmsShareSendDisabled,
  queuedSendChannels,
  sendAnotherClearsContact,
  sendAnotherFocusChannel,
  sentDeliveryMessageKey,
} from './kioskSend.ts';

const between = (src: string, start: string, end: string) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i + start.length);
  assert.ok(j > i, `missing ${end}`);
  return src.slice(i, j);
};

test('a queued email does not also send SMS just because a phone number is filled in', () => {
  assert.deepEqual(queuedSendChannels({
    smsEnabled: true,
    emailEnabled: true,
    smsQueued: false,
    emailQueued: true,
    phone: '5551234567',
    email: 'guest@example.com',
  }), ['email']);
});

test('a queued SMS does not also send email just because an address is filled in', () => {
  assert.deepEqual(queuedSendChannels({
    smsEnabled: true,
    emailEnabled: true,
    smsQueued: true,
    emailQueued: false,
    phone: '5551234567',
    email: 'guest@example.com',
  }), ['sms']);
});

test('each queued channel is included on its own, and an unqueued pair sends nothing', () => {
  assert.deepEqual(queuedSendChannels({
    smsEnabled: true,
    emailEnabled: true,
    smsQueued: true,
    emailQueued: true,
    phone: '5551234567',
    email: 'guest@example.com',
  }), ['sms', 'email']);
  assert.deepEqual(queuedSendChannels({
    smsEnabled: true,
    emailEnabled: true,
    smsQueued: false,
    emailQueued: false,
    phone: '5551234567',
    email: 'guest@example.com',
  }), []);
});

test('sharing and processing send buttons each trigger only their own channel', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');

  const emailHandler = between(kiosk, 'const handleSendEmail = async () => {', 'const resetKiosk');
  assert.match(emailHandler, /beginSending\('email'\)/);
  assert.doesNotMatch(emailHandler, /sendSms\(/);
  assert.doesNotMatch(emailHandler, /setSmsQueued\(true\)/);
  assert.doesNotMatch(emailHandler, /beginSending\('sms'\)/);
  assert.doesNotMatch(emailHandler, /setSmsSending\(true\)/);

  const smsButton = between(kiosk, '{smsSent && (smsSentTo || phoneNumber)', 'onClick={handleSendWhatsApp}');
  const emailButton = between(kiosk, '{emailSent && (emailSentTo || emailAddress)', 'const qrReady = isShareableHttpsUrl(shareUrl)');
  assert.match(smsButton, /type="button"/);
  assert.match(smsButton, /onClick=\{handleSendSms\}/);
  assert.match(smsButton, /smsBusy/);
  assert.doesNotMatch(smsButton, /emailSending/);
  assert.doesNotMatch(smsButton, /isSending/);
  assert.match(emailButton, /type="button"/);
  assert.match(emailButton, /onClick=\{handleSendEmail\}/);
  assert.match(emailButton, /emailBusy/);
  assert.doesNotMatch(emailButton, /smsSending/);
  assert.doesNotMatch(emailButton, /isSending/);

  const processingEmail = between(kiosk, "onClick={() => { writeShareQueue(queueShareOnSession(readShareQueue(), 'email')); }}", "t('kiosk.invalidEmail')");
  assert.match(kiosk, /onClick=\{\(\) => \{ writeShareQueue\(queueShareOnSession\(readShareQueue\(\), 'email'\)\); \}\}/);
  assert.doesNotMatch(processingEmail, /setSmsQueued/);
  assert.doesNotMatch(processingEmail, /setSmsSending/);
  assert.doesNotMatch(processingEmail, /handleSendSms/);
});


test('the Sent dialog message matches the delivery methods that succeeded', () => {
  assert.equal(sentDeliveryMessageKey({ smsSent: true, emailSent: false }), 'kiosk.sentViaText');
  assert.equal(sentDeliveryMessageKey({ smsSent: false, emailSent: true }), 'kiosk.sentViaEmail');
  assert.equal(sentDeliveryMessageKey({ smsSent: true, emailSent: true }), 'kiosk.sentViaTextAndEmail');
  assert.equal(sentDeliveryMessageKey({ smsSent: false, emailSent: false, whatsappSent: true }), 'kiosk.checkYourPhone');
  assert.equal(sentDeliveryMessageKey({ smsSent: false, emailSent: true, whatsappSent: true }), 'kiosk.sentViaWhatsAppAndEmail');
  assert.equal(sentDeliveryMessageKey({ smsSent: true, emailSent: true, whatsappSent: true }), 'kiosk.sentViaTextAndEmail');
  assert.equal(sentDeliveryMessageKey({ smsSent: false, emailSent: false }), 'kiosk.checkYourPhone');
});

test('the Sent dialog uses the delivery-method key in all three layouts, and the strings are translatable', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  const i18n = readFileSync(new URL('./i18n.tsx', import.meta.url), 'utf8');
  const modal = readFileSync(new URL('../components/LanguageModal.tsx', import.meta.url), 'utf8');

  assert.match(kiosk, /const sentViaKey = sentDeliveryMessageKey\(\{ smsSent, emailSent, whatsappSent \}\)/);
  assert.equal(kiosk.split('t(sentViaKey)').length - 1, 3);
  assert.equal(kiosk.includes("t('kiosk.checkYourPhone')"), false);

  const keys = [
    'kiosk.sentViaText',
    'kiosk.sentViaEmail',
    'kiosk.sentViaTextAndEmail',
    'kiosk.sentViaWhatsAppAndEmail',
  ];
  const start = modal.indexOf("label: 'Result / Delivery'");
  assert.ok(start >= 0, 'missing Result / Delivery group');
  const group = modal.slice(start, modal.indexOf('],', start));
  for (const key of keys) {
    assert.equal(i18n.split(`'${key}':`).length - 1, 8, `${key} has all 8 languages`);
    assert.ok(group.includes(`'${key}'`), `${key} is listed under Result / Delivery`);
  }
});

test('Enter sends only when the matching SEND button is enabled', () => {
  assert.equal(guestContactEnterShouldSend({ key: 'Enter', sendDisabled: false }), true);
  assert.equal(guestContactEnterShouldSend({ key: 'Enter', sendDisabled: true }), false);
  assert.equal(guestContactEnterShouldSend({ key: 'Tab', sendDisabled: false }), false);
  assert.equal(guestContactEnterShouldSend({ key: 'Enter', sendDisabled: false, repeat: true }), false);
  assert.equal(guestContactEnterShouldSend({ key: 'Enter', sendDisabled: false, composing: true }), false);
});

test('processing SMS Enter uses the same disabled guard as SEND', () => {
  assert.equal(guestSmsQueueSendDisabled({ phone: '', smsQueued: false, smsSending: false }), true);
  assert.equal(guestSmsQueueSendDisabled({ phone: '555123456', smsQueued: false, smsSending: false }), true);
  assert.equal(guestSmsQueueSendDisabled({ phone: '5551234567', smsQueued: true, smsSending: false }), true);
  assert.equal(guestSmsQueueSendDisabled({ phone: '5551234567', smsQueued: false, smsSending: true }), true);
  assert.equal(guestSmsQueueSendDisabled({ phone: '5551234567', smsQueued: false, smsSending: false }), false);
  assert.equal(guestContactEnterShouldSend({
    key: 'Enter',
    sendDisabled: guestSmsQueueSendDisabled({ phone: '5551234567', smsQueued: false, smsSending: false }),
  }), true);
  assert.equal(guestContactEnterShouldSend({
    key: 'Enter',
    sendDisabled: guestSmsQueueSendDisabled({ phone: '5551234567', smsQueued: false, smsSending: true }),
  }), false);
});

test('processing email Enter uses the same disabled guard as SEND', () => {
  assert.equal(guestEmailQueueSendDisabled({ email: '', emailQueued: false, emailSending: false }), true);
  assert.equal(guestEmailQueueSendDisabled({ email: 'not-an-email', emailQueued: false, emailSending: false }), true);
  assert.equal(guestEmailQueueSendDisabled({ email: 'guest@example.com', emailQueued: true, emailSending: false }), true);
  assert.equal(guestEmailQueueSendDisabled({ email: 'guest@example.com', emailQueued: false, emailSending: true }), true);
  assert.equal(guestEmailQueueSendDisabled({ email: 'guest@example.com', emailQueued: false, emailSending: false }), false);
  assert.equal(guestContactEnterShouldSend({
    key: 'Enter',
    sendDisabled: guestEmailQueueSendDisabled({ email: 'guest@example.com', emailQueued: false, emailSending: false }),
  }), true);
  assert.equal(guestContactEnterShouldSend({
    key: 'Enter',
    sendDisabled: guestEmailQueueSendDisabled({ email: 'guest@example.com', emailQueued: false, emailSending: true }),
  }), false);
});

test('sharing SMS Enter uses the same disabled guard as SEND', () => {
  assert.equal(guestSmsShareSendDisabled({ phone: '', smsSending: false }), true);
  assert.equal(guestSmsShareSendDisabled({ phone: '555123456', smsSending: false }), true);
  assert.equal(guestSmsShareSendDisabled({ phone: '5551234567', smsSending: true }), true);
  assert.equal(guestSmsShareSendDisabled({ phone: '5551234567', smsSending: false, smsQueued: true }), true);
  assert.equal(guestSmsShareSendDisabled({ phone: '5551234567', smsSending: false }), false);
  assert.equal(guestContactEnterShouldSend({
    key: 'Enter',
    sendDisabled: guestSmsShareSendDisabled({ phone: '5551234567', smsSending: false }),
  }), true);
  assert.equal(guestContactEnterShouldSend({
    key: 'Enter',
    sendDisabled: guestSmsShareSendDisabled({ phone: '5551234567', smsSending: true }),
  }), false);
});

test('sharing email Enter uses the same disabled guard as SEND', () => {
  assert.equal(guestEmailShareSendDisabled({ email: '', emailSending: false }), true);
  assert.equal(guestEmailShareSendDisabled({ email: 'bad', emailSending: false }), true);
  assert.equal(guestEmailShareSendDisabled({ email: 'guest@example.com', emailSending: true }), true);
  assert.equal(guestEmailShareSendDisabled({ email: 'guest@example.com', emailSending: false, emailQueued: true }), true);
  assert.equal(guestEmailShareSendDisabled({ email: 'guest@example.com', emailSending: false }), false);
  assert.equal(guestContactEnterShouldSend({
    key: 'Enter',
    sendDisabled: guestEmailShareSendDisabled({ email: 'guest@example.com', emailSending: false }),
  }), true);
  assert.equal(guestContactEnterShouldSend({
    key: 'Enter',
    sendDisabled: guestEmailShareSendDisabled({ email: 'guest@example.com', emailSending: true }),
  }), false);
});

test('every guest phone and email input submits SEND on Enter with the matching guard', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');

  const processingSms = between(kiosk, 'onChange={(e) => { setPhoneNumber(e.target.value); smsQueuedRef.current = false; setSmsQueued(false); markQueueActivity(); }}', 'placeholder="(555) 123-4567"');
  assert.match(processingSms, /onKeyDown=/);
  assert.match(processingSms, /guestContactEnterShouldSend/);
  assert.match(processingSms, /guestSmsQueueSendDisabled\(\{ phone: phoneNumber, smsQueued, smsSending \}\)/);
  assert.match(processingSms, /e\.preventDefault\(\)/);
  assert.match(processingSms, /queueShareOnSession\(readShareQueue\(\), 'sms'\)/);

  const processingEmail = between(kiosk, 'onChange={(e) => { setEmailAddress(e.target.value); emailQueuedRef.current = false; setEmailQueued(false); markQueueActivity(); }}', 'placeholder="your@email.com"');
  assert.match(processingEmail, /onKeyDown=/);
  assert.match(processingEmail, /guestContactEnterShouldSend/);
  assert.match(processingEmail, /guestEmailQueueSendDisabled\(\{ email: emailAddress, emailQueued, emailSending \}\)/);
  assert.match(processingEmail, /e\.preventDefault\(\)/);
  assert.match(processingEmail, /queueShareOnSession\(readShareQueue\(\), 'email'\)/);

  const sharingSms = between(kiosk, 'onChange={(e) => { setPhoneNumber(e.target.value); bumpShareActivity(); }}', 'placeholder="(555) 123-4567"');
  assert.match(sharingSms, /onKeyDown=/);
  assert.match(sharingSms, /guestContactEnterShouldSend/);
  assert.match(sharingSms, /guestSmsShareSendDisabled\(\{ phone: phoneNumber, smsSending, smsQueued \}\)/);
  assert.match(sharingSms, /e\.preventDefault\(\)/);
  assert.match(sharingSms, /void handleSendSms\(\)/);

  const sharingEmail = between(kiosk, 'onChange={(e) => { setEmailAddress(e.target.value); bumpShareActivity(); }}', 'placeholder="your@email.com"');
  assert.match(sharingEmail, /onKeyDown=/);
  assert.match(sharingEmail, /guestContactEnterShouldSend/);
  assert.match(sharingEmail, /guestEmailShareSendDisabled\(\{ email: emailAddress, emailSending, emailQueued \}\)/);
  assert.match(sharingEmail, /e\.preventDefault\(\)/);
  assert.match(sharingEmail, /void handleSendEmail\(\)/);

  assert.equal(kiosk.split('type="tel"').length - 1, 2);
  // Both phone fields request the digits-only keypad (honored on iPhone/iPad and Android Chrome).
  kiosk.split('type="tel"').slice(1).forEach((telChunk) => {
    const attrs = telChunk.slice(0, 300);
    assert.match(attrs, /inputMode="numeric"/);
    assert.match(attrs, /pattern="\[0-9\]\*"/);
  });
  assert.equal(kiosk.split('type="email"').length - 1, 2);
});

test('Send to Another clears a finished contact and leaves a queued destination alone', () => {
  assert.equal(sendAnotherClearsContact({ queued: false }), true);
  assert.equal(sendAnotherClearsContact({ queued: true }), false);
  assert.equal(sendAnotherFocusChannel({
    smsSent: true,
    emailSent: false,
    smsAvailable: true,
    emailAvailable: true,
  }), 'sms');
  assert.equal(sendAnotherFocusChannel({
    smsSent: false,
    emailSent: true,
    smsAvailable: true,
    emailAvailable: true,
  }), 'email');
  assert.equal(sendAnotherFocusChannel({
    smsSent: true,
    emailSent: true,
    smsAvailable: true,
    emailAvailable: true,
  }), 'sms');
  assert.equal(sendAnotherFocusChannel({
    smsSent: false,
    emailSent: false,
    smsAvailable: false,
    emailAvailable: true,
  }), 'email');
});

test('Send to Another resets the share fields without touching queued-send or epoch state', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  const start = kiosk.indexOf('const returnToSharing = () => {');
  assert.ok(start >= 0, 'returnToSharing exists');
  const body = kiosk.slice(start, kiosk.indexOf('\n  };', start));
  assert.match(body, /sendAnotherClearsContact\(\{ queued: smsQueuedRef\.current \}\)/);
  assert.match(body, /sendAnotherClearsContact\(\{ queued: emailQueuedRef\.current \}\)/);
  assert.match(body, /setPhoneNumber\(''\)/);
  assert.match(body, /setEmailAddress\(''\)/);
  assert.match(body, /setSmsSent\(false\)/);
  assert.match(body, /setEmailSent\(false\)/);
  assert.match(body, /setSmsSentTo\(''\)/);
  assert.match(body, /setEmailSentTo\(''\)/);
  assert.match(body, /setErrorMsg\(''\)/);
  assert.match(body, /setView\('result'\)/);
  assert.doesNotMatch(body, /clearSendFlags/);
  assert.doesNotMatch(body, /deliveryEpochRef/);
  assert.doesNotMatch(body, /setSmsQueued/);
  assert.doesNotMatch(body, /setEmailQueued/);
  assert.doesNotMatch(body, /smsQueuedRef\.current = false/);
  assert.doesNotMatch(body, /emailQueuedRef\.current = false/);
  assert.doesNotMatch(body, /smsInFlightRef/);
  assert.doesNotMatch(body, /emailInFlightRef/);
  assert.equal(kiosk.split('onClick={returnToSharing}').length - 1, 2);
  assert.match(kiosk, /ref=\{sharePhoneInputRef\}/);
  assert.match(kiosk, /ref=\{shareEmailInputRef\}/);
});
