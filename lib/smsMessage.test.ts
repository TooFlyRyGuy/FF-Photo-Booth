import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_SMS_MESSAGE,
  LEGACY_DEFAULT_SMS_MESSAGE,
  isDefaultSmsMessage,
  smsMessageForNewEvent,
  smsMessageOrDefault,
} from './smsMessage.ts';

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

  it('treats blank, current default, and legacy default text as defaults for new events', () => {
    assert.equal(isDefaultSmsMessage(undefined), true);
    assert.equal(isDefaultSmsMessage(null), true);
    assert.equal(isDefaultSmsMessage('   '), true);
    assert.equal(isDefaultSmsMessage(DEFAULT_SMS_MESSAGE), true);
    assert.equal(isDefaultSmsMessage(LEGACY_DEFAULT_SMS_MESSAGE), true);
    assert.equal(
      isDefaultSmsMessage("Here's your AI-generated photo from New Year's Eve 2027 AI Photo Booth! {image_url}"),
      true,
    );
    assert.equal(isDefaultSmsMessage('Custom {image_url}'), false);
    assert.equal(
      isDefaultSmsMessage("Here's your AI-generated photo from Fun Frame Photo's {event_name}! {image_url}\n\nReply to inquire about your own event!"),
      false,
    );
  });

  it('stores null for a new event default so the send function fallback can apply', () => {
    assert.equal(smsMessageForNewEvent(undefined), null);
    assert.equal(smsMessageForNewEvent(null), null);
    assert.equal(smsMessageForNewEvent(DEFAULT_SMS_MESSAGE), null);
    assert.equal(smsMessageForNewEvent(LEGACY_DEFAULT_SMS_MESSAGE), null);
    assert.equal(
      smsMessageForNewEvent("Here's your AI-generated photo from Starbucks Olympic Sampler! {image_url}"),
      null,
    );
    assert.equal(smsMessageForNewEvent('  See you at the booth {image_url}  '), 'See you at the booth {image_url}');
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

  it('seeds new events without writing the old SMS text', () => {
    const admin = readFileSync(new URL('../components/AdminDashboard.tsx', import.meta.url), 'utf8');
    const backend = readFileSync(new URL('../services/backendService.ts', import.meta.url), 'utf8');
    assert.match(admin, /smsMessage:\s*undefined/);
    assert.match(admin, /placeholder=\{DEFAULT_SMS_MESSAGE\}/);
    assert.match(backend, /smsMessageForNewEvent\(event\.smsMessage\)/);
    assert.doesNotMatch(backend, /smsMessageOrDefault\(event\.smsMessage\)/);
  });

  it('changes only the events.sms_message column default in the new migration', () => {
    const migration = readFileSync(
      new URL('../supabase/migrations/20270101100000_events_sms_message_default.sql', import.meta.url),
      'utf8',
    );
    assert.match(migration, /ALTER COLUMN sms_message SET DEFAULT/);
    assert.ok(migration.includes("Thanks for having fun with Fun Frame Photo at {event_name}! Here''s your photo: {image_url}"));
    assert.doesNotMatch(migration, /\bUPDATE\b/i);
    assert.doesNotMatch(migration, /Here's your AI-generated photo from/);
  });
});
