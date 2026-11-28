import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  canGuestPrintMore,
  hasSharingTimeout,
  normalizeSharingTimeoutInput,
  pickSharingLayout,
  sharingTimeoutSeconds,
  showStartOverControls,
} from './sharingScreen.ts';

test('missing timeout keeps the 30 second default', () => {
  assert.equal(sharingTimeoutSeconds(undefined), 30);
  assert.equal(sharingTimeoutSeconds(null), 30);
  assert.equal(sharingTimeoutSeconds(45), 45);
});

test('0 means no timeout', () => {
  assert.equal(sharingTimeoutSeconds(0), 0);
  assert.equal(hasSharingTimeout(0), false);
  assert.equal(hasSharingTimeout(30), true);
});

test('editor input keeps 0 and clamps everything else', () => {
  assert.equal(normalizeSharingTimeoutInput('0'), 0);
  assert.equal(normalizeSharingTimeoutInput('2'), 5);
  assert.equal(normalizeSharingTimeoutInput('500'), 120);
  assert.equal(normalizeSharingTimeoutInput(''), 30);
});

test('start over is forced on when there is no timeout, even if the event hides it', () => {
  assert.equal(showStartOverControls({ hideSkipStartOver: true, sharingScreenTimeout: 0 }), true);
  assert.equal(showStartOverControls({ hideSkipStartOver: true, sharingScreenTimeout: 30 }), false);
  assert.equal(showStartOverControls({ hideSkipStartOver: false, sharingScreenTimeout: 30 }), true);
});

test('touch devices get the touch layout at every width, including the 12.9 inch iPad', () => {
  const base = { coarsePointer: false, anyFinePointer: true, canHover: true, maxTouchPoints: 0, wide: true };
  assert.equal(pickSharingLayout(base), 'desktop');
  assert.equal(pickSharingLayout({ ...base, wide: false }), 'touch');
  assert.equal(pickSharingLayout({ ...base, coarsePointer: true, anyFinePointer: false, canHover: false, maxTouchPoints: 5 }), 'touch');
  assert.equal(pickSharingLayout({ ...base, anyFinePointer: false, maxTouchPoints: 5 }), 'touch');
  assert.equal(pickSharingLayout({ ...base, maxTouchPoints: 10 }), 'desktop', 'touchscreen laptop with a mouse stays desktop');
  assert.equal(pickSharingLayout({ ...base, override: 'touch' }), 'touch');
});

test('auto-print guests can print more up to the per-photo cap', () => {
  assert.equal(canGuestPrintMore({ printEnabled: true, printMaxCopies: 1, copiesSent: 1 }), false);
  assert.equal(canGuestPrintMore({ printEnabled: true, printMaxCopies: 3, copiesSent: 1 }), true);
  assert.equal(canGuestPrintMore({ printEnabled: false, printMaxCopies: 3, copiesSent: 0 }), false);
});

test('kiosk countdown does not run when there is no timeout', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  const i = kiosk.indexOf('// Handle delivery countdown');
  assert.ok(i >= 0);
  const effect = kiosk.slice(i, kiosk.indexOf('}, [', i));
  assert.match(effect, /if \(!sharingHasTimeout\) return;/);
});
