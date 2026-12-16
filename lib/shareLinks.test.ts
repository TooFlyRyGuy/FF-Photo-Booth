import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildBrandedShareUrl, normalizeShareBaseUrl, shouldUseBrandedShareLink, SHARE_CODE_PATTERN } from './shareLinks.ts';

test('builds a short branded link from a valid code', () => {
  assert.equal(buildBrandedShareUrl('a1b2c3d4e5', 'https://photos.funframephoto.com'), 'https://photos.funframephoto.com/a1b2c3d4e5');
});

test('trailing slashes on the base are ignored', () => {
  assert.equal(buildBrandedShareUrl('a1b2c3d4e5', 'https://photos.funframephoto.com//'), 'https://photos.funframephoto.com/a1b2c3d4e5');
});

test('missing or malformed codes return null so the raw link is kept', () => {
  for (const bad of [null, undefined, '', 'short', 'A1B2C3D4E5', 'a1b2c3d4e5f', '../../etc', 'g1b2c3d4e5']) {
    assert.equal(buildBrandedShareUrl(bad as string | null | undefined), null);
  }
});

test('non-https or garbage base URLs fall back to the default host', () => {
  assert.equal(normalizeShareBaseUrl('http://example.com'), 'https://photos.funframephoto.com');
  assert.equal(normalizeShareBaseUrl('javascript:alert(1)'), 'https://photos.funframephoto.com');
  assert.equal(normalizeShareBaseUrl(undefined), 'https://photos.funframephoto.com');
  assert.equal(normalizeShareBaseUrl('https://share.example.com/'), 'https://share.example.com');
});

test('only private sharing events use branded links', () => {
  assert.equal(shouldUseBrandedShareLink({ privateSharingMode: true }), true);
  assert.equal(shouldUseBrandedShareLink({ privateSharingMode: false }), false);
  assert.equal(shouldUseBrandedShareLink({}), false);
});

test('code pattern matches the database default (10 lowercase hex chars)', () => {
  assert.ok(SHARE_CODE_PATTERN.test('0123456789'));
  assert.ok(!SHARE_CODE_PATTERN.test('0123456789a'));
});
