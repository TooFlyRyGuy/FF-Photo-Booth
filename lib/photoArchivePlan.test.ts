import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { eventPhotoInsertReady, photoArchiveUploadPlan } from './photoArchivePlan.ts';

const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');

const uploads = (shouldSkipClean: boolean, compositeDiffers: boolean) => {
  const plan = photoArchiveUploadPlan({ shouldSkipClean, compositeDiffers });
  return (plan.uploadClean ? 1 : 0) + (plan.uploadFinal ? 1 : 0);
};

test('skip clean + no separate overlay uploads the final photo once (trading cards, no-overlay prompts)', () => {
  const plan = photoArchiveUploadPlan({ shouldSkipClean: true, compositeDiffers: false });
  assert.equal(plan.uploadClean, false);
  assert.equal(plan.uploadFinal, true);
  assert.equal(plan.finalSharesCleanObject, true);
  assert.equal(uploads(true, false), 1);
});

test('skip clean + overlay skips the clean copy and uploads the final photo once', () => {
  const plan = photoArchiveUploadPlan({ shouldSkipClean: true, compositeDiffers: true });
  assert.equal(plan.uploadClean, false);
  assert.equal(plan.uploadFinal, true);
  assert.equal(plan.finalSharesCleanObject, false);
  assert.equal(uploads(true, true), 1);
});

test('keep clean + no separate overlay uploads the clean copy once and reuses it for the final copy', () => {
  const plan = photoArchiveUploadPlan({ shouldSkipClean: false, compositeDiffers: false });
  assert.equal(plan.uploadClean, true);
  assert.equal(plan.uploadFinal, false);
  assert.equal(plan.finalSharesCleanObject, true);
  assert.equal(uploads(false, false), 1);
});

test('keep clean + overlay uploads both the clean and final copies', () => {
  const plan = photoArchiveUploadPlan({ shouldSkipClean: false, compositeDiffers: true });
  assert.equal(plan.uploadClean, true);
  assert.equal(plan.uploadFinal, true);
  assert.equal(uploads(false, true), 2);
});

test('every combination uploads the final photo at least once', () => {
  for (const shouldSkipClean of [false, true]) {
    for (const compositeDiffers of [false, true]) {
      const plan = photoArchiveUploadPlan({ shouldSkipClean, compositeDiffers });
      const finalStored = plan.uploadFinal || (plan.uploadClean && plan.finalSharesCleanObject);
      assert.equal(finalStored, true, `skip=${shouldSkipClean} differs=${compositeDiffers}`);
    }
  }
});

test('a framed photo row waits until the overlay object is stored', () => {
  assert.equal(eventPhotoInsertReady({
    uploadFinal: true,
    overlayPath: '',
    overlayUrl: 'data:image/jpeg;base64,abc',
  }), false);
  assert.equal(eventPhotoInsertReady({
    uploadFinal: true,
    overlayPath: 'event-1/photo-overlay.jpg',
    overlayUrl: 'data:image/jpeg;base64,abc',
  }), false);
  assert.equal(eventPhotoInsertReady({
    uploadFinal: true,
    overlayPath: '',
    overlayUrl: 'https://cdn.example/event-1/photo-overlay.jpg',
  }), false);
  assert.equal(eventPhotoInsertReady({
    uploadFinal: true,
    overlayPath: 'event-1/photo-overlay.jpg',
    overlayUrl: 'https://cdn.example/event-1/photo-overlay.jpg',
  }), true);
  // No separate overlay copy: the clean object is the final photo.
  assert.equal(eventPhotoInsertReady({
    uploadFinal: false,
    overlayPath: '',
    overlayUrl: '',
  }), true);
});

test('a retry inserts the photo row only after the overlay upload succeeds', () => {
  const rows: Array<{ overlay_storage_path: string; overlay_public_url: string }> = [];
  const saveAttempt = (overlayOk: boolean) => {
    const overlayPath = overlayOk ? 'event-1/id-overlay.jpg' : '';
    const overlayUrl = overlayOk
      ? 'https://cdn.example/event-1/id-overlay.jpg'
      : 'data:image/jpeg;base64,xx';
    if (!eventPhotoInsertReady({ uploadFinal: true, overlayPath, overlayUrl })) return null;
    if (rows.length === 0) {
      rows.push({ overlay_storage_path: overlayPath, overlay_public_url: overlayUrl });
    }
    return rows[0];
  };

  assert.equal(saveAttempt(false), null);
  assert.equal(rows.length, 0);
  const saved = saveAttempt(true);
  assert.equal(rows.length, 1);
  assert.equal(saved?.overlay_storage_path, 'event-1/id-overlay.jpg');
  assert.equal(saved?.overlay_public_url, 'https://cdn.example/event-1/id-overlay.jpg');
});

test('AI and Regular Photo save paths both use the shared upload plan', () => {
  assert.match(kiosk, /import \{ eventPhotoInsertReady, photoArchiveUploadPlan \} from '\.\.\/lib\/photoArchivePlan';/);
  assert.equal((kiosk.match(/photoArchiveUploadPlan\(\{ shouldSkipClean, compositeDiffers \}\)/g) || []).length, 2);
  assert.equal((kiosk.match(/if \(archivePlan\.uploadClean(?: && !regularSaveProgress\.bucketPath)?\) \{/g) || []).length, 2);
  assert.equal((kiosk.match(/if \(archivePlan\.uploadFinal(?: && !regularSaveProgress\.overlayPath)?\) \{/g) || []).length, 2);
  assert.equal((kiosk.match(/if \(archivePlan\.finalSharesCleanObject\) \{/g) || []).length, 2);
  assert.equal(kiosk.includes('if (compositeDiffers) {\n'), false);
  const aiSave = kiosk.slice(kiosk.indexOf('const savePhotoInBackground'), kiosk.indexOf('const startGalleryUploads'));
  const regularSave = kiosk.slice(kiosk.indexOf('const saveRegularPhotoInBackground'), kiosk.indexOf('const restoreAfterFailedRegenerate'));
  assert.ok(aiSave.indexOf('eventPhotoInsertReady(') < aiSave.indexOf('saveEventPhotoRecord('));
  assert.ok(regularSave.indexOf('eventPhotoInsertReady(') < regularSave.indexOf('saveEventPhotoRecord('));
  assert.match(aiSave, /if \(!eventPhotoInsertReady\([\s\S]*?return null;/);
});
