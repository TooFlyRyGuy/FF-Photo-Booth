import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = new URL('..', import.meta.url).pathname;
const migration = readFileSync(
  join(root, 'supabase/migrations/20261227224000_generation_credit_idempotency.sql'),
  'utf8',
);
const credit = readFileSync(join(root, 'services/creditService.ts'), 'utf8');
const kiosk = readFileSync(join(root, 'components/KioskMode.tsx'), 'utf8');
const promptLibrary = readFileSync(join(root, 'components/PromptLibrary.tsx'), 'utf8');
const settle = readFileSync(join(root, 'lib/abandonedRegenerateSave.ts'), 'utf8');

test('the migration records a successful charge per image and ignores a repeat', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.generation_credit_charges/);
  assert.match(migration, /PRIMARY KEY \(image_id, charge_source, owner_id\)/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON public\.generation_credit_charges FROM PUBLIC, anon, authenticated;/);
  assert.match(migration, /p_image_id text DEFAULT NULL/);
  assert.match(migration, /charge_source = 'account'/);
  assert.match(migration, /charge_source = 'unlimited'/);
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /RETURN true;/);
  assert.match(migration, /INSERT INTO public\.generation_credit_charges/);
});

test('a failed charge is not recorded, so a later retry can still charge', () => {
  const consume = migration.slice(
    migration.indexOf('CREATE FUNCTION public.consume_credit'),
    migration.indexOf('CREATE FUNCTION public.log_bypassed_event_credit_usage'),
  );
  const insufficient = consume.indexOf('v_event + v_sub + v_pur < p_amount THEN');
  const recorded = consume.indexOf("VALUES (v_image_id, 'account', p_user_id, p_amount)");
  assert.ok(insufficient >= 0 && recorded > insufficient);
  assert.match(consume, /RETURN false;/);
  const unlimited = migration.slice(migration.indexOf('CREATE FUNCTION public.log_bypassed_event_credit_usage'));
  const rejected = unlimited.indexOf('IF NOT FOUND OR NOT v_bypass THEN');
  const logged = unlimited.indexOf("VALUES (v_image_id, 'unlimited', p_event_id, p_amount, v_rid)");
  assert.ok(rejected >= 0 && logged > rejected);
});

test('callers that omit an image id keep the previous charge behavior', () => {
  assert.match(migration, /DROP FUNCTION IF EXISTS public\.consume_credit\(uuid, integer\);/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.consume_credit\(uuid, integer, text\) TO anon, authenticated, service_role;/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.log_bypassed_event_credit_usage\(uuid, integer, text\) TO anon, authenticated, service_role;/);
  assert.match(credit, /\.\.\.\(imageId \? \{ p_image_id: imageId \} : \{\}\)/);
  assert.match(promptLibrary, /consumeCredit\(userId, 1\)/);
  assert.equal(promptLibrary.includes('p_image_id'), false);
});

test('the booth sends the returned image id with every generation charge', () => {
  assert.match(settle, /consumeCredit\(input\.userId, input\.amount, input\.chargeId\)/);
  assert.match(settle, /logUnlimitedUsage\(input\.eventId, input\.amount, input\.chargeId\)/);
  assert.match(settle, /consumeCredit\(record\.userId, record\.creditCost, record\.id\)/);
  assert.match(settle, /logUnlimitedUsage\(record\.eventId, record\.creditCost, record\.id\)/);
  assert.match(kiosk, /consumeCredit\(userId, amount, imageId\)/);
  assert.match(credit, /logBypassedEventCreditUsage = async \(eventId: string, amount: number, imageId/);
  assert.match(credit, /unlimitedUsageLogSucceeded\(data\)/);
  assert.equal(credit.includes('return true;\n  } catch (err) {\n    console.warn(\'Bypassed credit usage was not logged:\''), false);
});

test('event credit reservations are left unchanged because a second finish cannot settle twice', () => {
  assert.equal(migration.includes('finish_event_credit_reservation'), true);
  assert.equal(migration.includes('CREATE FUNCTION public.finish_event_credit_reservation'), false);
  assert.equal(migration.includes('CREATE OR REPLACE FUNCTION public.finish_event_credit_reservation'), false);
});
