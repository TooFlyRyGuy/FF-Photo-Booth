import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  canRestoreRecentPhoto,
  makeRecentKioskPhoto,
  RECENT_PHOTO_TTL_MS,
  recentPhotoRemainingMs,
  snapshotRecentKioskPhoto,
} from './recentKioskPhotos.ts';

const base = {
  finalImage: 'data:image/jpeg;base64,abc',
  generatedImageUrl: 'https://example.com/photo.jpg',
  shareUrl: 'https://example.com/share/p',
  generatedImageId: 'img-1',
  bucketPhotoId: 'bucket-1',
};

test('a fresh snapshot with share fields can be restored', () => {
  const now = 1_000_000;
  const photo = makeRecentKioskPhoto({ ...base, capturedAt: now });
  assert.equal(canRestoreRecentPhoto(photo, now), true);
  assert.equal(canRestoreRecentPhoto(photo, now + RECENT_PHOTO_TTL_MS - 1), true);
  assert.equal(recentPhotoRemainingMs(photo, now), RECENT_PHOTO_TTL_MS);
});

test('snapshots expire after five minutes', () => {
  const now = 1_000_000;
  const photo = makeRecentKioskPhoto({ ...base, capturedAt: now });
  assert.equal(canRestoreRecentPhoto(photo, now + RECENT_PHOTO_TTL_MS), false);
  assert.equal(recentPhotoRemainingMs(photo, now + RECENT_PHOTO_TTL_MS), 0);
  assert.equal(RECENT_PHOTO_TTL_MS, 5 * 60 * 1000);
});

test('a snapshot without a share link or image id cannot be restored', () => {
  const now = 1_000_000;
  assert.equal(snapshotRecentKioskPhoto({ ...base, finalImage: null, capturedAt: now }), null);
  assert.equal(snapshotRecentKioskPhoto({ ...base, shareUrl: null, capturedAt: now }), null);
  assert.equal(snapshotRecentKioskPhoto({ ...base, generatedImageId: null, capturedAt: now }), null);
  assert.equal(canRestoreRecentPhoto(null, now), false);
});

test('a new snapshot replaces the previous photo', () => {
  const first = snapshotRecentKioskPhoto({ ...base, capturedAt: 1, generatedImageId: 'old' });
  const second = snapshotRecentKioskPhoto({ ...base, capturedAt: 2, generatedImageId: 'new', shareUrl: 'https://example.com/share/new' });
  assert.equal(first?.generatedImageId, 'old');
  assert.equal(second?.generatedImageId, 'new');
  assert.equal(second?.shareUrl, 'https://example.com/share/new');
  // Only the latest snapshot is kept by the kiosk; this helper just builds one at a time.
  assert.equal(canRestoreRecentPhoto(second, 2), true);
});

test('the kiosk keeps one in-memory last photo and restores it to the share screen without a passcode', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  assert.match(kiosk, /snapshotRecentKioskPhoto/);
  assert.match(kiosk, /canRestoreRecentPhoto/);
  assert.match(kiosk, /setView\('result'\)/);
  assert.match(kiosk, /t\('kiosk.shareLastPhoto'\)/);
  assert.match(kiosk, /const handleShareLastPhoto[\s\S]*restoreRecentPhoto\(\);/);
  assert.doesNotMatch(kiosk, /restore-last-photo/);
  assert.doesNotMatch(kiosk, /localStorage\.[gs]etItem\([^)]*recent/i);
  assert.match(kiosk, /recentPhotoRemainingMs/);
  assert.match(kiosk, /bottom-4 right-4 md:bottom-10 md:right-10/);
  assert.match(kiosk, /min-h-\[44px\]/);
});

test('share last photo and need-more-time strings exist in all 8 languages', () => {
  const i18n = readFileSync(new URL('./i18n.tsx', import.meta.url), 'utf8');
  for (const key of ['kiosk.needMoreTime', 'kiosk.shareLastPhoto']) {
    assert.equal(i18n.split(`'${key}':`).length - 1, 8, `${key} has all 8 languages`);
  }
  assert.equal(i18n.split("'kiosk.enterPasscodeToShareLast':").length - 1, 0, 'unused passcode-to-share key is removed');
});
