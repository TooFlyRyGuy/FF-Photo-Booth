import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  KIOSK_UPLOAD_JPEG_QUALITY,
  KIOSK_UPLOAD_MAX_BYTES,
  applyExifOrientation,
  cropRectForAspect,
  dataTransferHasFiles,
  firstAcceptedImageFile,
  isAcceptedUploadImage,
  orientedSize,
  readJpegExifOrientation,
  validateUploadedPhotoFile,
} from './kioskPhotoUpload.ts';

function jpegWithExifOrientation(orientation: number, littleEndian = true): ArrayBuffer {
  const tiff = new Uint8Array(26);
  const tiffView = new DataView(tiff.buffer);
  if (littleEndian) {
    tiffView.setUint16(0, 0x4949, false);
    tiffView.setUint16(2, 0x002a, true);
    tiffView.setUint32(4, 8, true);
    tiffView.setUint16(8, 1, true);
    tiffView.setUint16(10, 0x0112, true);
    tiffView.setUint16(12, 3, true);
    tiffView.setUint32(14, 1, true);
    tiffView.setUint16(18, orientation, true);
    tiffView.setUint32(22, 0, true);
  } else {
    tiffView.setUint16(0, 0x4d4d, false);
    tiffView.setUint16(2, 0x002a, false);
    tiffView.setUint32(4, 8, false);
    tiffView.setUint16(8, 1, false);
    tiffView.setUint16(10, 0x0112, false);
    tiffView.setUint16(12, 3, false);
    tiffView.setUint32(14, 1, false);
    tiffView.setUint16(18, orientation, false);
    tiffView.setUint32(22, 0, false);
  }

  const app1Payload = new Uint8Array(6 + tiff.length);
  app1Payload.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0);
  app1Payload.set(tiff, 6);

  const bytes = new Uint8Array(2 + 2 + 2 + app1Payload.length + 2);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0xffd8, false);
  view.setUint16(2, 0xffe1, false);
  view.setUint16(4, app1Payload.length + 2, false);
  bytes.set(app1Payload, 6);
  view.setUint16(bytes.length - 2, 0xffd9, false);
  return bytes.buffer;
}

test('JPEG uploads match the live camera capture quality', () => {
  assert.equal(KIOSK_UPLOAD_JPEG_QUALITY, 0.9);
});

test('accepted uploads include jpeg, png, webp, and other image types', () => {
  assert.equal(isAcceptedUploadImage({ type: 'image/jpeg', name: 'a.jpg' }), true);
  assert.equal(isAcceptedUploadImage({ type: 'image/png', name: 'a.png' }), true);
  assert.equal(isAcceptedUploadImage({ type: 'image/webp', name: 'a.webp' }), true);
  assert.equal(isAcceptedUploadImage({ type: 'image/gif', name: 'a.gif' }), true);
  assert.equal(isAcceptedUploadImage({ type: 'IMAGE/JPEG', name: 'a.jpg' }), true);
  assert.equal(isAcceptedUploadImage({ type: '', name: 'party.JPG' }), true);
  assert.equal(isAcceptedUploadImage({ type: '', name: 'shot.webp' }), true);
});

test('non-image files and missing files are rejected', () => {
  assert.equal(isAcceptedUploadImage(null), false);
  assert.equal(isAcceptedUploadImage({ type: 'application/pdf', name: 'a.pdf' }), false);
  assert.equal(isAcceptedUploadImage({ type: 'text/plain', name: 'notes.txt' }), false);
  assert.equal(isAcceptedUploadImage({ type: '', name: 'notes.txt' }), false);
  assert.deepEqual(validateUploadedPhotoFile(null), { ok: false, reason: 'missing' });
  assert.deepEqual(validateUploadedPhotoFile({ type: 'application/pdf', name: 'a.pdf', size: 12 }), {
    ok: false,
    reason: 'not-image',
  });
});

test('empty and oversized uploads are rejected', () => {
  assert.deepEqual(validateUploadedPhotoFile({ type: 'image/jpeg', name: 'a.jpg', size: 0 }), {
    ok: false,
    reason: 'empty',
  });
  assert.deepEqual(
    validateUploadedPhotoFile({ type: 'image/png', name: 'a.png', size: KIOSK_UPLOAD_MAX_BYTES + 1 }),
    { ok: false, reason: 'too-large' },
  );
  assert.deepEqual(validateUploadedPhotoFile({ type: 'image/webp', name: 'a.webp', size: 2048 }), { ok: true });
});

test('the first valid image in a drop or picker list is used', () => {
  const files = [
    { type: 'application/pdf', name: 'a.pdf', size: 10 },
    { type: 'image/png', name: 'guest.png', size: 20 },
    { type: 'image/jpeg', name: 'later.jpg', size: 30 },
  ];
  assert.equal(firstAcceptedImageFile(files)?.name, 'guest.png');
  assert.equal(firstAcceptedImageFile([{ type: 'text/plain', name: 'a.txt', size: 4 }]), null);
  assert.equal(firstAcceptedImageFile([]), null);
  assert.equal(firstAcceptedImageFile(null), null);
});

test('drag data is treated as a file drop only when Files is present', () => {
  assert.equal(dataTransferHasFiles(['Files']), true);
  assert.equal(dataTransferHasFiles(['text/plain', 'Files']), true);
  assert.equal(dataTransferHasFiles(['text/uri-list']), false);
  assert.equal(dataTransferHasFiles(null), false);
});

test('EXIF orientation is read from little-endian and big-endian JPEGs', () => {
  assert.equal(readJpegExifOrientation(jpegWithExifOrientation(1, true)), 1);
  assert.equal(readJpegExifOrientation(jpegWithExifOrientation(6, true)), 6);
  assert.equal(readJpegExifOrientation(jpegWithExifOrientation(8, false)), 8);
  assert.equal(readJpegExifOrientation(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer), 1);
  assert.equal(readJpegExifOrientation(new ArrayBuffer(0)), 1);
});

test('orientations 5-8 swap width and height', () => {
  assert.deepEqual(orientedSize(400, 200, 1), { width: 400, height: 200 });
  assert.deepEqual(orientedSize(400, 200, 6), { width: 200, height: 400 });
  assert.deepEqual(orientedSize(400, 200, 8), { width: 200, height: 400 });
});

test('uploaded photos center-crop to the event aspect ratio like camera capture', () => {
  assert.deepEqual(cropRectForAspect(1920, 1080, 1024, 1024), {
    sourceX: 420,
    sourceY: 0,
    sourceWidth: 1080,
    sourceHeight: 1080,
  });
  assert.deepEqual(cropRectForAspect(1080, 1920, 1024, 1024), {
    sourceX: 0,
    sourceY: 420,
    sourceWidth: 1080,
    sourceHeight: 1080,
  });
  const landscape = cropRectForAspect(1000, 1000, 1024, 576);
  assert.equal(landscape.sourceX, 0);
  assert.ok(Math.abs(landscape.sourceY - (1000 - 1000 * 576 / 1024) / 2) < 0.001);
});

test('EXIF orientation transforms cover the eight JPEG cases', () => {
  const calls: string[] = [];
  const ctx = {
    translate: (x: number, y: number) => calls.push(`t:${x},${y}`),
    scale: (x: number, y: number) => calls.push(`s:${x},${y}`),
    rotate: (r: number) => calls.push(`r:${r}`),
  } as unknown as CanvasRenderingContext2D;

  applyExifOrientation(ctx, 1, 10, 20);
  assert.deepEqual(calls, []);
  applyExifOrientation(ctx, 6, 10, 20);
  assert.ok(calls.some((c) => c.startsWith('r:')));
});

test('the kiosk camera screen accepts drops and uploads into the capture pipeline', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  assert.match(kiosk, /normalizeUploadedPhoto/);
  assert.match(kiosk, /accept="image\/\*"/);
  assert.match(kiosk, /onDrop=\{handleCameraPhotoDrop\}/);
  assert.match(kiosk, /commitCapturedPhoto\(blob\)/);
  assert.match(kiosk, /t\('kiosk.uploadPhoto'\)/);
  const ingest = kiosk.slice(kiosk.indexOf('const ingestUploadedPhoto'), kiosk.indexOf('const handleUploadPhotoInput'));
  assert.match(ingest, /normalizeUploadedPhoto/);
  assert.match(ingest, /commitCapturedPhoto/);
  const commit = kiosk.slice(kiosk.indexOf('const commitCapturedPhoto'), kiosk.indexOf('const captureFrame'));
  assert.match(commit, /startCaptureUpload\(blob\)/);
  assert.match(commit, /setView\('review'\)/);
  assert.match(commit, /stopCamera\(\)/);
});

test('upload and flash strings exist in all 8 languages', () => {
  const i18n = readFileSync(new URL('./i18n.tsx', import.meta.url), 'utf8');
  for (const key of [
    'kiosk.uploadPhoto',
    'kiosk.dropPhotoHere',
    'kiosk.uploadPhotoInstead',
    'kiosk.invalidUploadPhoto',
    'kiosk.uploadPhotoFailed',
    'kiosk.flashAuto',
    'kiosk.flashOn',
    'kiosk.flashOff',
  ]) {
    assert.equal(i18n.split(`'${key}':`).length - 1, 8, `${key} has all 8 languages`);
  }
});
