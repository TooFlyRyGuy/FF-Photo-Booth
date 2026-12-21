import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isPublicKioskEntry, readPublicKioskParams } from './kioskEntry.ts';

test('kiosk and access query params are public guest entry', () => {
  assert.equal(isPublicKioskEntry('?kiosk=0524'), true);
  assert.equal(isPublicKioskEntry('kiosk=0524'), true);
  assert.equal(isPublicKioskEntry('?access=abc'), true);
  assert.equal(isPublicKioskEntry('?kiosk=0524&foo=1'), true);
  assert.equal(isPublicKioskEntry(''), false);
  assert.equal(isPublicKioskEntry('?marketing=1'), false);
});

test('reads the kiosk passcode and access token from the query string', () => {
  assert.deepEqual(readPublicKioskParams('?kiosk=0524'), { kioskPasscode: '0524', accessToken: null });
  assert.deepEqual(readPublicKioskParams('?access=tok'), { kioskPasscode: null, accessToken: 'tok' });
});

test('App startup handles public kiosk entry before any auth session lookup', () => {
  const src = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const initStart = src.indexOf('const initializeAuth');
  const kioskBranch = src.indexOf('if (kioskPasscode)', initStart);
  const accessBranch = src.indexOf('if (accessToken)', initStart);
  const normalFlow = src.indexOf('No kiosk mode - normal flow', initStart);
  const accessBlock = src.slice(accessBranch, kioskBranch);
  const kioskBlock = src.slice(kioskBranch, normalFlow);

  assert.ok(initStart >= 0, 'initializeAuth is missing');
  assert.ok(kioskBranch >= 0, 'kiosk branch is missing');
  assert.ok(accessBranch >= 0, 'access branch is missing');
  assert.ok(normalFlow >= 0, 'normal signed-in flow is missing');
  assert.ok(accessBranch < normalFlow, 'access links must load before the signed-in session check');
  assert.ok(kioskBranch < normalFlow, 'kiosk links must load before the signed-in session check');
  assert.equal(accessBlock.includes('readSession()'), false, 'access entry must not wait on readSession()');
  assert.equal(kioskBlock.includes('getEventByPasscode'), true, 'kiosk entry must load the event');
  assert.ok(
    kioskBlock.indexOf('getEventByPasscode') < kioskBlock.indexOf('attachSessionUserInBackground'),
    'kiosk event load must happen before any background session attach',
  );
  assert.match(src, /Public kiosk\/access links must never wait on a login\/session check/);
});
