import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  firstRpcRow,
  isMissingFunctionError,
  isPermissionDeniedError,
  withOpenedPasscode,
  withoutColumn,
} from './kioskPasscodeLookup.ts';

test('missing function is detected by code or message', () => {
  assert.equal(isMissingFunctionError({ code: 'PGRST202' }), true);
  assert.equal(isMissingFunctionError({ code: '42883' }), true);
  assert.equal(isMissingFunctionError({ message: 'Could not find the function public.get_event_by_passcode(p_passcode) in the schema cache' }), true);
  assert.equal(isMissingFunctionError({ code: '42501', message: 'permission denied for function' }), false);
  assert.equal(isMissingFunctionError(null), false);
});

test('permission denied is detected', () => {
  assert.equal(isPermissionDeniedError({ code: '42501' }), true);
  assert.equal(isPermissionDeniedError({ message: 'permission denied for table events' }), true);
  assert.equal(isPermissionDeniedError({ code: '42703' }), false);
});

test('withoutColumn drops only that column', () => {
  assert.equal(withoutColumn('id, passcode, name, kiosk_passcode', 'passcode'), 'id, name, kiosk_passcode');
});

test('firstRpcRow handles a set, a single row and empty results', () => {
  assert.deepEqual(firstRpcRow([{ id: 'a' }]), { id: 'a' });
  assert.deepEqual(firstRpcRow({ id: 'b' }), { id: 'b' });
  assert.equal(firstRpcRow([]), null);
  assert.equal(firstRpcRow(null), null);
});

test('withOpenedPasscode keeps a returned passcode and fills a missing one', () => {
  assert.equal(withOpenedPasscode({ passcode: 'Abc' }, 'Abc').passcode, 'Abc');
  assert.equal(withOpenedPasscode<{ passcode?: string | null }>({ passcode: null }, 'Xyz').passcode, 'Xyz');
  assert.equal(withOpenedPasscode<{ passcode?: string | null }>({}, 'Xyz').passcode, 'Xyz');
});

test('kiosk passcode lookup uses the public client and keeps the public fallback query', () => {
  const src = readFileSync(new URL('../services/backendService.ts', import.meta.url), 'utf8');
  const start = src.indexOf('export const getEventByPasscode');
  const end = src.indexOf('export const saveGeneratedImage', start);
  const block = src.slice(start, end);
  assert.ok(start >= 0 && end > start, 'getEventByPasscode is missing');
  assert.match(block, /supabasePublic\.rpc\('get_event_by_passcode'/);
  assert.match(block, /selectEventRow\(passcode, 'passcode', true, supabasePublic, true\)/);
  assert.match(block, /loadEventPrompts\(eventData\.id, supabasePublic\)/);
  assert.equal(block.includes('supabase.rpc('), false, 'kiosk lookup must not take the auth-lock client');
});
