import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  DEFAULT_FLASH_MODE,
  HARDWARE_FLASH_SETTLE_MS,
  LOW_LIGHT_LUMINANCE_THRESHOLD,
  LUMINANCE_SAMPLE_SIZE,
  SCREEN_FLASH_FADE_MS,
  SCREEN_FLASH_PULSE_MS,
  averageLuminanceFromRgba,
  decideFlashStrategy,
  disableHardwareFlash,
  enableHardwareFlash,
  isLowLight,
  nextFlashMode,
  readTrackFlashCapabilities,
  shouldFireFlash,
} from './kioskFlash.ts';

function rgbaFill(r: number, g: number, b: number, pixels = 4): Uint8ClampedArray {
  const data = new Uint8ClampedArray(pixels * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return data;
}

test('flash defaults to Auto and cycles Auto → On → Off', () => {
  assert.equal(DEFAULT_FLASH_MODE, 'auto');
  assert.equal(nextFlashMode('auto'), 'on');
  assert.equal(nextFlashMode('on'), 'off');
  assert.equal(nextFlashMode('off'), 'auto');
});

test('luminance sampling uses a tiny 32×32 frame and a 250–350ms screen pulse', () => {
  assert.equal(LUMINANCE_SAMPLE_SIZE, 32);
  assert.ok(SCREEN_FLASH_PULSE_MS >= 250 && SCREEN_FLASH_PULSE_MS <= 350);
  assert.ok(SCREEN_FLASH_FADE_MS > 0);
  assert.ok(HARDWARE_FLASH_SETTLE_MS > 0);
});

test('average luminance follows Rec. 709 and treats black as dark', () => {
  assert.equal(averageLuminanceFromRgba(rgbaFill(0, 0, 0)), 0);
  assert.ok(Math.abs(averageLuminanceFromRgba(rgbaFill(255, 255, 255)) - 255) < 0.001);
  const red = averageLuminanceFromRgba(rgbaFill(255, 0, 0));
  const green = averageLuminanceFromRgba(rgbaFill(0, 255, 0));
  const blue = averageLuminanceFromRgba(rgbaFill(0, 0, 255));
  assert.ok(green > red && red > blue);
  assert.equal(averageLuminanceFromRgba([]), 0);
});

test('low-light detection uses the configured threshold', () => {
  assert.equal(LOW_LIGHT_LUMINANCE_THRESHOLD, 55);
  assert.equal(isLowLight(0), true);
  assert.equal(isLowLight(54.9), true);
  assert.equal(isLowLight(55), false);
  assert.equal(isLowLight(180), false);
  assert.equal(isLowLight(Number.NaN), false);
});

test('flash mode decision: Off never fires, On always fires, Auto fires only in low light', () => {
  assert.equal(shouldFireFlash({ mode: 'off', luminance: 0 }), false);
  assert.equal(shouldFireFlash({ mode: 'off', luminance: 200 }), false);
  assert.equal(shouldFireFlash({ mode: 'on', luminance: 200 }), true);
  assert.equal(shouldFireFlash({ mode: 'on', luminance: null }), true);
  assert.equal(shouldFireFlash({ mode: 'auto', luminance: 20 }), true);
  assert.equal(shouldFireFlash({ mode: 'auto', luminance: 90 }), false);
  assert.equal(shouldFireFlash({ mode: 'auto', luminance: null }), false);
});

test('hardware torch is preferred, then fill light, then the solid-white screen flash', () => {
  assert.equal(decideFlashStrategy({ shouldFire: false, torchSupported: true }), 'none');
  assert.equal(decideFlashStrategy({ shouldFire: true, torchSupported: true }), 'torch');
  assert.equal(
    decideFlashStrategy({ shouldFire: true, torchSupported: false, fillLightSupported: true }),
    'fillLight',
  );
  assert.equal(decideFlashStrategy({ shouldFire: true, torchSupported: false }), 'screen');
});

test('track capabilities report torch and fillLightMode flash support', () => {
  assert.deepEqual(readTrackFlashCapabilities(null), { torch: false, fillLight: false });
  assert.deepEqual(
    readTrackFlashCapabilities({ getCapabilities: () => ({ torch: true }) }),
    { torch: true, fillLight: false },
  );
  assert.deepEqual(
    readTrackFlashCapabilities({ getCapabilities: () => ({ fillLightMode: ['off', 'flash'] }) }),
    { torch: false, fillLight: true },
  );
  assert.deepEqual(
    readTrackFlashCapabilities({ getCapabilities: () => ({ torch: false, fillLightMode: ['off'] }) }),
    { torch: false, fillLight: false },
  );
});

test('hardware flash enables torch when supported and falls back when constraints fail', async () => {
  const applied: unknown[] = [];
  const torchTrack = {
    getCapabilities: () => ({ torch: true }),
    applyConstraints: async (constraints: unknown) => {
      applied.push(constraints);
    },
  };
  assert.equal(await enableHardwareFlash(torchTrack), 'torch');
  assert.deepEqual(applied[0], { advanced: [{ torch: true }] });

  const failingTorch = {
    getCapabilities: () => ({ torch: true, fillLightMode: ['flash'] }),
    applyConstraints: async (constraints: MediaTrackConstraints) => {
      const advanced = constraints.advanced?.[0] as { torch?: boolean } | undefined;
      if (advanced?.torch) throw new Error('torch failed');
    },
  };
  assert.equal(await enableHardwareFlash(failingTorch), 'fillLight');

  const noHardware = {
    getCapabilities: () => ({}),
    applyConstraints: async () => {
      throw new Error('should not apply');
    },
  };
  assert.equal(await enableHardwareFlash(noHardware), null);
  assert.equal(await enableHardwareFlash(null), null);
});

test('hardware flash turns off in cleanup even if applyConstraints throws', async () => {
  const applied: unknown[] = [];
  await disableHardwareFlash(
    {
      applyConstraints: async (constraints: unknown) => {
        applied.push(constraints);
      },
    },
    'torch',
  );
  assert.deepEqual(applied[0], { advanced: [{ torch: false }] });

  await disableHardwareFlash(
    {
      applyConstraints: async () => {
        throw new Error('already stopped');
      },
    },
    'fillLight',
  );
  await disableHardwareFlash(null, 'torch');
});

test('the kiosk capture path uses flash helpers, a white overlay, and a finally torch shutdown', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  assert.match(kiosk, /DEFAULT_FLASH_MODE/);
  assert.match(kiosk, /shouldFireFlash/);
  assert.match(kiosk, /sampleVideoLuminance/);
  assert.match(kiosk, /enableHardwareFlash/);
  assert.match(kiosk, /disableHardwareFlash/);
  assert.match(kiosk, /decideFlashStrategy/);
  const capture = kiosk.slice(kiosk.indexOf('const captureFrame'), kiosk.indexOf('const ingestUploadedPhoto'));
  assert.match(capture, /finally/);
  assert.match(capture, /disableHardwareFlash/);
  assert.match(kiosk, /fixed inset-0/);
  assert.match(kiosk, /z-\[9999\]/);
  assert.match(kiosk, /#FFFFFF/);
  assert.match(kiosk, /nextFlashMode/);
});
