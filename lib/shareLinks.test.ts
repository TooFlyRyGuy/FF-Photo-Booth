import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  buildBrandedShareUrl,
  isBrandedShareUrl,
  normalizeShareBaseUrl,
  shouldReplaceShareUrlWithSmugmug,
  shouldUseBrandedShareLink,
  SHARE_CODE_PATTERN,
} from './shareLinks.ts';

const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');

test('builds a short branded link from a valid code', () => {
  assert.equal(buildBrandedShareUrl('a1b2c3d4e5', 'https://photo.funframephoto.com'), 'https://photo.funframephoto.com/a1b2c3d4e5');
});

test('trailing slashes on the base are ignored', () => {
  assert.equal(buildBrandedShareUrl('a1b2c3d4e5', 'https://photo.funframephoto.com//'), 'https://photo.funframephoto.com/a1b2c3d4e5');
});

test('missing or malformed codes return null so the raw link is kept', () => {
  for (const bad of [null, undefined, '', 'short', 'A1B2C3D4E5', 'a1b2c3d4e5f', '../../etc', 'g1b2c3d4e5']) {
    assert.equal(buildBrandedShareUrl(bad as string | null | undefined), null);
  }
});

test('non-https or garbage base URLs fall back to the default host', () => {
  assert.equal(normalizeShareBaseUrl('http://example.com'), 'https://photo.funframephoto.com');
  assert.equal(normalizeShareBaseUrl('javascript:alert(1)'), 'https://photo.funframephoto.com');
  assert.equal(normalizeShareBaseUrl(undefined), 'https://photo.funframephoto.com');
  assert.equal(normalizeShareBaseUrl('https://share.example.com/'), 'https://share.example.com');
});

test('public and private sharing events both use branded links', () => {
  assert.equal(shouldUseBrandedShareLink({ privateSharingMode: true }), true);
  assert.equal(shouldUseBrandedShareLink({ privateSharingMode: false }), true);
  assert.equal(shouldUseBrandedShareLink({}), true);
  assert.equal(shouldUseBrandedShareLink(null), true);
});

test('kiosk asks for a branded link on both photo save paths', () => {
  const brandedCalls = kiosk.split('shouldUseBrandedShareLink(event)').length - 1;
  assert.equal(brandedCalls, 2);
  assert.equal(kiosk.split('buildBrandedShareUrl(await fetchEventPhotoShareCode(photoRecordId))').length - 1, 2);
  assert.match(kiosk, /https:\/\/photo\.funframephoto\.com|buildBrandedShareUrl/);
});

test('isBrandedShareUrl recognizes photo.funframephoto.com guest links', () => {
  assert.equal(isBrandedShareUrl('https://photo.funframephoto.com/a1b2c3d4e5'), true);
  assert.equal(isBrandedShareUrl('https://photo.funframephoto.com/a1b2c3d4e5?dl=1'), true);
  assert.equal(isBrandedShareUrl('https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/event-photos/photo.jpg'), false);
  assert.equal(isBrandedShareUrl('https://photos.smugmug.com/photos/i-KEY/0/X2/i-KEY-X2.jpg'), false);
  assert.equal(isBrandedShareUrl(null), false);
});

test('SmugMug does not clobber a branded guest link', () => {
  const branded = 'https://photo.funframephoto.com/a1b2c3d4e5';
  const smugmug = 'https://photos.smugmug.com/photos/i-KEY/0/X2/i-KEY-X2.jpg';
  const raw = 'https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/event-photos/photo.jpg';

  assert.equal(shouldReplaceShareUrlWithSmugmug(branded, smugmug, { privateSharingMode: false }), false);
  assert.equal(shouldReplaceShareUrlWithSmugmug(branded, smugmug, { privateSharingMode: true }), false);
  assert.equal(shouldReplaceShareUrlWithSmugmug(raw, smugmug, { privateSharingMode: true }), false);
  // Fallback only: public event whose branded code could not be read may still upgrade a raw URL.
  assert.equal(shouldReplaceShareUrlWithSmugmug(raw, smugmug, { privateSharingMode: false }), true);
  assert.equal(shouldReplaceShareUrlWithSmugmug(raw, 'http://insecure.example/photo.jpg', { privateSharingMode: false }), false);
});

test('kiosk SmugMug callbacks keep branded links in place', () => {
  assert.equal((kiosk.match(/shouldReplaceShareUrlWithSmugmug\(/g) || []).length, 2);
  assert.equal(kiosk.includes('if (!isPrivateMode && isCurrentPhoto() && result.imageUrl.startsWith(\'https\'))'), false);
});

test('code pattern matches the database default (10 lowercase hex chars)', () => {
  assert.ok(SHARE_CODE_PATTERN.test('0123456789'));
  assert.ok(!SHARE_CODE_PATTERN.test('0123456789a'));
});
