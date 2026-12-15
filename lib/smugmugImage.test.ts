import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { eventPhotoEmailImageUrl, SAMPLE_EMAIL_IMAGE_URL } from './smugmugImage.ts';

test('a test email uses the latest event photo, or the sample image when there is none', () => {
  assert.equal(eventPhotoEmailImageUrl(null), SAMPLE_EMAIL_IMAGE_URL);
  assert.equal(eventPhotoEmailImageUrl({}), SAMPLE_EMAIL_IMAGE_URL);
  const directWithToken = 'https://photos.smugmug.com/photos/i-AbC123/0/KdW88d9g5NpWSPh6m2cgCs5WRg4/X2/i-AbC123-X2.jpg';
  assert.equal(
    eventPhotoEmailImageUrl({
      smugmug_url: directWithToken,
      public_url: 'https://abc.supabase.co/storage/v1/object/public/event-photos/photo.jpg',
    }),
    directWithToken,
  );
  const storage = 'https://abc.supabase.co/storage/v1/object/public/event-photos/photo.jpg';
  assert.equal(eventPhotoEmailImageUrl({ public_url: storage, smugmug_url: '  ' }), storage);
});

test('the kiosk delivers the share link exactly as stored on every channel', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');

  const smsCalls = [...kiosk.matchAll(/sendSms\([^)]*\)/g)].map((match) => match[0]);
  assert.ok(smsCalls.length >= 2);
  for (const call of smsCalls) {
    assert.equal(call.includes('shareUrl') || call.includes('pageUrl'), true, call);
    assert.equal(call.includes('smugmugDirectImageUrl'), false, call);
  }

  const emailCalls = [...kiosk.matchAll(/sendEmail\([^)]*\)/g)].map((match) => match[0]);
  assert.ok(emailCalls.length >= 2);
  for (const call of emailCalls) {
    assert.equal(call.includes('smugmugDirectImageUrl'), false, call);
  }

  assert.match(kiosk, /value=\{shareUrl \|\| ''\}/);
});

test('the edge function resolves the direct image URL from the SmugMug API', () => {
  const fn = readFileSync(new URL('../supabase/functions/smugmug-api/index.ts', import.meta.url), 'utf8');
  assert.match(fn, /resolveDirectImageUrl/);
  assert.match(fn, /LargestImage/);
  assert.match(fn, /X2LargeImage/);
  assert.match(fn, /Falling back to page URL/);
});
