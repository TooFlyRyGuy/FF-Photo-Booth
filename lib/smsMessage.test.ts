import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_SMS_MESSAGE, smsMessageOrDefault } from './smsMessage.ts';

describe('default SMS message', () => {
  it('uses the new Fun Frame wording and keeps {image_url} at the end', () => {
    assert.equal(
      DEFAULT_SMS_MESSAGE,
      "Thanks for having fun with Fun Frame Photo at {event_name}! Here's your photo: {image_url}",
    );
    assert.ok(DEFAULT_SMS_MESSAGE.endsWith('{image_url}'));
    assert.ok(DEFAULT_SMS_MESSAGE.includes('{event_name}'));
  });

  it('falls back to the default only when the event template is missing or blank', () => {
    assert.equal(smsMessageOrDefault(undefined), DEFAULT_SMS_MESSAGE);
    assert.equal(smsMessageOrDefault(null), DEFAULT_SMS_MESSAGE);
    assert.equal(smsMessageOrDefault('   '), DEFAULT_SMS_MESSAGE);
    assert.equal(smsMessageOrDefault('Custom {image_url}'), 'Custom {image_url}');
  });

  it('keeps the Edge Function fallbacks in sync with the shared default', () => {
    for (const file of ['../supabase/functions/twilio-send-sms/index.ts', '../supabase/functions/send-whatsapp/index.ts']) {
      const src = readFileSync(new URL(file, import.meta.url), 'utf8');
      assert.ok(src.includes(`let messageTemplate = ${JSON.stringify(DEFAULT_SMS_MESSAGE)};`), `${file} fallback out of sync`);
    }
  });

  it('no longer uses the old default in app or function code', () => {
    for (const file of [
      '../components/AdminDashboard.tsx',
      '../components/KioskMode.tsx',
      '../services/backendService.ts',
      '../supabase/functions/twilio-send-sms/index.ts',
      '../supabase/functions/send-whatsapp/index.ts',
    ]) {
      const src = readFileSync(new URL(file, import.meta.url), 'utf8');
      assert.ok(!src.includes("Here's your AI-generated photo from"), `${file} still has the old default`);
    }
  });
});
