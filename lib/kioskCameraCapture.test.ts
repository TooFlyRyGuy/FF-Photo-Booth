import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  CAMERA_CAPTURE_IGNORE_SELECTOR,
  CAMERA_TAP_GUARD_MS,
  isInteractiveCameraTapTarget,
  shouldStartCaptureFromCameraTap,
} from './kioskCameraCapture.ts';

const ready = {
  view: 'camera',
  countdownActive: false,
  cameraReady: true,
  cameraError: false,
  msSinceViewEntered: CAMERA_TAP_GUARD_MS,
  target: { closest: () => null },
};

test('the first-second guard is one second and the boundary is inclusive', () => {
  assert.equal(CAMERA_TAP_GUARD_MS, 1000);
  assert.equal(shouldStartCaptureFromCameraTap({ ...ready, msSinceViewEntered: 999 }), false);
  assert.equal(shouldStartCaptureFromCameraTap({ ...ready, msSinceViewEntered: 1000 }), true);
});

test('background taps start a capture only on a ready camera screen', () => {
  assert.equal(shouldStartCaptureFromCameraTap(ready), true);
  assert.equal(shouldStartCaptureFromCameraTap({ ...ready, view: 'review' }), false);
  assert.equal(shouldStartCaptureFromCameraTap({ ...ready, countdownActive: true }), false);
  assert.equal(shouldStartCaptureFromCameraTap({ ...ready, cameraReady: false }), false);
  assert.equal(shouldStartCaptureFromCameraTap({ ...ready, cameraError: true }), false);
});

test('taps on buttons and other controls are ignored so those controls keep working', () => {
  const button = { closest: (sel: string) => (sel === CAMERA_CAPTURE_IGNORE_SELECTOR ? {} : null) };
  const link = { closest: (sel: string) => (String(sel).includes('a') && String(sel).includes('button') ? {} : null) };
  assert.equal(isInteractiveCameraTapTarget(button), true);
  assert.equal(isInteractiveCameraTapTarget(link), true);
  assert.equal(isInteractiveCameraTapTarget({ closest: () => null }), false);
  assert.equal(isInteractiveCameraTapTarget(null), false);
  assert.equal(shouldStartCaptureFromCameraTap({ ...ready, target: button }), false);
  assert.equal(shouldStartCaptureFromCameraTap({ ...ready, target: { closest: () => null } }), true);
});

test('the kiosk camera screen uses the helper and keeps the shutter on takePhoto', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  assert.match(kiosk, /shouldStartCaptureFromCameraTap/);
  assert.match(kiosk, /CAMERA_TAP_GUARD_MS/);
  assert.match(kiosk, /onClick=\{takePhoto\}/);
  assert.match(kiosk, /handleCameraBackgroundTap/);
  assert.match(kiosk, /t\('kiosk.tapAnywhereToTakePhoto'\)/);
  const take = kiosk.slice(kiosk.indexOf('const takePhoto'), kiosk.indexOf('const captureFrame'));
  assert.match(take, /takePhotoInFlightRef\.current/);
});

test('tap-anywhere and camera-denied strings exist in all 8 languages', () => {
  const i18n = readFileSync(new URL('./i18n.tsx', import.meta.url), 'utf8');
  for (const key of ['kiosk.tapAnywhereToTakePhoto', 'kiosk.cameraAccessDenied']) {
    assert.equal(i18n.split(`'${key}':`).length - 1, 8, `${key} has all 8 languages`);
  }
});
