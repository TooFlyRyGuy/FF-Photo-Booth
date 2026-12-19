import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ORIGINAL_PHOTO_JPEG_QUALITY,
  ORIGINAL_PHOTO_MAX_DIMENSION,
  originalPhotoFileName,
  originalPhotoStoragePath,
  regularPhotoOriginalArchive,
} from './originalPhotoArchive.ts';

const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
const storage = readFileSync(new URL('../services/storageService.ts', import.meta.url), 'utf8');
const cleanup = readFileSync(new URL('../supabase/functions/storage-cleanup/index.ts', import.meta.url), 'utf8');
const between = (src: string, start: string, end: string) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i + start.length);
  return src.slice(i, j < 0 ? undefined : j);
};

test('original camera photos use JPEG ~0.92 at a kiosk-sized max dimension', () => {
  assert.equal(ORIGINAL_PHOTO_JPEG_QUALITY, 0.92);
  assert.equal(ORIGINAL_PHOTO_MAX_DIMENSION, 1920);
  assert.match(storage, /ORIGINAL_PHOTO_JPEG_QUALITY/);
  assert.match(storage, /ORIGINAL_PHOTO_MAX_DIMENSION/);
  const originalUpload = storage.slice(storage.indexOf('export async function uploadOriginalPhoto'));
  const originalUploadBody = originalUpload.slice(0, originalUpload.indexOf('export async function deleteImageFromStorage'));
  assert.match(originalUploadBody, /from\('event-photos'\)/);
  assert.equal(originalUploadBody.includes('temp-booth-images'), false);
});

test('original storage path is <event_id>/originals/<timestamp>-<random>.jpg', () => {
  assert.equal(originalPhotoFileName(1700000000000, 'abc123'), '1700000000000-abc123.jpg');
  assert.equal(
    originalPhotoStoragePath('event-1', '1700000000000-abc123.jpg'),
    'event-1/originals/1700000000000-abc123.jpg'
  );
  assert.match(storage, /originalPhotoStoragePath\(/);
});

test('AI Photo, Sticker, and Trading Card archive the captured blob and never fail the main save', () => {
  const gen = between(kiosk, 'const handleGenerate', '// --- REGULAR PHOTO');
  const saveBody = between(gen, 'const savePhotoInBackground', 'const startGalleryUploads');
  assert.match(saveBody, /uploadOriginalPhoto\(/);
  assert.match(saveBody, /capturedImageBlob/);
  assert.match(saveBody, /console\.warn\('Original photo archive upload failed:/);
  assert.match(saveBody, /console\.warn\('Original photo could not be archived:/);
  assert.match(saveBody, /originalStoragePath: originalPath \|\| null/);
  assert.match(saveBody, /originalPublicUrl: originalUrl \|\| null/);
  assert.equal(saveBody.includes('uploadGeneratedPhoto(compressedOriginal, event.id)'), false);
  const originalAt = saveBody.indexOf('uploadOriginalPhoto(');
  const recordAt = saveBody.indexOf('saveEventPhotoRecord(');
  assert.ok(originalAt > 0 && recordAt > originalAt, 'original archive is attempted before the event_photos insert');
});

test('Regular Photo reuses the clean camera file unless skip-clean made the original distinct', () => {
  assert.deepEqual(
    regularPhotoOriginalArchive({
      shouldSkipClean: false,
      cleanPath: 'evt/photo.jpg',
      cleanUrl: 'https://cdn.example/evt/photo.jpg',
    }),
    { reuse: true, path: 'evt/photo.jpg', url: 'https://cdn.example/evt/photo.jpg' }
  );
  assert.deepEqual(
    regularPhotoOriginalArchive({
      shouldSkipClean: true,
      cleanPath: 'evt/photo.jpg',
      cleanUrl: 'https://cdn.example/evt/photo.jpg',
    }),
    { reuse: false }
  );
  assert.deepEqual(
    regularPhotoOriginalArchive({ shouldSkipClean: false, cleanPath: '', cleanUrl: 'data:image/jpeg;base64,xx' }),
    { reuse: false }
  );

  const regular = between(kiosk, 'const saveRegularPhotoInBackground', 'void saveRegularPhotoInBackground()');
  assert.match(regular, /regularPhotoOriginalArchive\(/);
  assert.match(regular, /uploadOriginalPhoto\(/);
  assert.match(regular, /originalStoragePath: originalPath \|\| null/);
  assert.equal(regular.includes('uploadGeneratedPhoto(compressedOriginal, event.id)'), false);
});

test('storage-cleanup deletes original_storage_path from event-photos when it is a distinct object', () => {
  assert.match(cleanup, /original_storage_path/);
  assert.match(cleanup, /record\.original_storage_path !== record\.storage_path/);
  assert.match(cleanup, /\/storage\/v1\/object\/event-photos/);
});
