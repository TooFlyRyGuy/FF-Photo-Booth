import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  PRINT_STATION_DOWNLOAD_URL,
  PRINT_STATION_GUIDE_PATH,
  PRINT_STATION_VERSION,
  isPrintStationGuidePath,
} from '../src/config/printStation.ts';

test('print station guide path matches /print-station with or without a trailing slash', () => {
  assert.equal(PRINT_STATION_GUIDE_PATH, '/print-station');
  assert.equal(isPrintStationGuidePath('/print-station'), true);
  assert.equal(isPrintStationGuidePath('/print-station/'), true);
  assert.equal(isPrintStationGuidePath('/'), false);
  assert.equal(isPrintStationGuidePath('/admin/print-station'), false);
});

test('shared download constant points at the 1.0.6 Windows installer', () => {
  assert.equal(PRINT_STATION_VERSION, '1.0.6');
  assert.equal(
    PRINT_STATION_DOWNLOAD_URL,
    'https://qzktj05kqwcjw8th.public.blob.vercel-storage.com/print-station/FFPrintStation-Setup.exe',
  );
});

test('App opens the public print station guide without waiting on a login check', () => {
  const src = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const initStart = src.indexOf('const initializeAuth');
  const kioskBranch = src.indexOf('if (kioskPasscode)', initStart);
  const guideBranch = src.indexOf('if (isPrintStationGuide)', initStart);
  const sessionCheck = src.indexOf('const session = await readSession();', guideBranch);
  const normalFlow = src.indexOf('No kiosk mode - normal flow', initStart);
  const guideBlock = src.slice(guideBranch, sessionCheck);

  assert.ok(initStart >= 0, 'initializeAuth is missing');
  assert.ok(kioskBranch >= 0, 'kiosk branch is missing');
  assert.ok(guideBranch >= 0, 'print station guide branch is missing');
  assert.ok(sessionCheck >= 0, 'session check is missing');
  assert.ok(normalFlow >= 0, 'normal signed-in flow is missing');
  assert.ok(kioskBranch < guideBranch, 'kiosk links must load before the print station guide');
  assert.ok(guideBranch < sessionCheck, 'print station guide must load before the signed-in session check');
  assert.ok(guideBranch < normalFlow, 'print station guide must load before the signed-in session check');
  assert.equal(guideBlock.includes('await readSession()'), false, 'print station guide must not wait on readSession()');
  assert.match(src, /if \(isLibraryMode \|\| isPrintStationGuide\)/);
});

test('setup guide uses the Print Station app label Dry run (PDF)', () => {
  const guide = readFileSync(new URL('../components/PrintStationGuide.tsx', import.meta.url), 'utf8');
  assert.match(guide, /Dry run \(PDF\)/);
  assert.equal(guide.includes('"Dry run"'), false);
  assert.equal((guide.match(/Dry run \(PDF\)/g) || []).length >= 2, true);
});
