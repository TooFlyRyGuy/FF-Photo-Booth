import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ALLOW_PHOTO_UPLOAD_COLUMN,
  allowPhotoUploadColumn,
  isPhotoUploadAllowed,
  readAllowPhotoUpload,
} from './allowPhotoUpload.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('allowPhotoUpload mapping', () => {
  it('defaults to allowed when the value is missing, null, or undefined', () => {
    assert.equal(isPhotoUploadAllowed(undefined), true);
    assert.equal(isPhotoUploadAllowed(null), true);
    assert.equal(isPhotoUploadAllowed({}), true);
    assert.equal(readAllowPhotoUpload({}), true);
    assert.equal(readAllowPhotoUpload(null), true);
    assert.equal(readAllowPhotoUpload({ id: 'x', hide_event_name: true }), true);
    assert.equal(readAllowPhotoUpload({ allow_photo_upload: null }), true);
    assert.equal(readAllowPhotoUpload({ allowPhotoUpload: undefined }), true);
  });

  it('reads snake_case rows and camelCase events', () => {
    assert.equal(readAllowPhotoUpload({ allow_photo_upload: true }), true);
    assert.equal(readAllowPhotoUpload({ allow_photo_upload: false }), false);
    assert.equal(readAllowPhotoUpload({ allowPhotoUpload: true }), true);
    assert.equal(readAllowPhotoUpload({ allowPhotoUpload: false }), false);
  });

  it('writes allow_photo_upload true unless the event turned upload off', () => {
    assert.deepEqual(allowPhotoUploadColumn(undefined), { allow_photo_upload: true });
    assert.deepEqual(allowPhotoUploadColumn({}), { allow_photo_upload: true });
    assert.deepEqual(allowPhotoUploadColumn({ allowPhotoUpload: true }), { allow_photo_upload: true });
    assert.deepEqual(allowPhotoUploadColumn({ allowPhotoUpload: false }), { allow_photo_upload: false });
  });
});

describe('kiosk capture upload gating', () => {
  it('upload UI and drag-drop stay enabled when allowPhotoUpload is true or unset', () => {
    assert.equal(isPhotoUploadAllowed({ allowPhotoUpload: true }), true);
    assert.equal(isPhotoUploadAllowed({}), true);
    const kiosk = read('../components/KioskMode.tsx');
    assert.match(kiosk, /const photoUploadAllowed = isPhotoUploadAllowed\(event\)/);
    assert.match(kiosk, /\{photoUploadAllowed && \(/);
    assert.match(kiosk, /t\('kiosk.uploadPhoto'\)/);
    assert.match(kiosk, /onDrop=\{handleCameraPhotoDrop\}/);
    const drop = kiosk.slice(kiosk.indexOf('const handleCameraPhotoDrop'), kiosk.indexOf('const beginSending'));
    assert.match(drop, /if \(!photoUploadAllowed\) return;/);
    const ingest = kiosk.slice(kiosk.indexOf('const ingestUploadedPhoto'), kiosk.indexOf('const handleUploadPhotoInput'));
    assert.match(ingest, /if \(!photoUploadAllowed\) return;/);
  });

  it('hides the Upload Photo button, including the camera-unavailable fallback, and ignores drag-drop when false', () => {
    assert.equal(isPhotoUploadAllowed({ allowPhotoUpload: false }), false);
    const kiosk = read('../components/KioskMode.tsx');
    const camera = kiosk.slice(kiosk.indexOf("// 4. CAMERA & CAPTURE"), kiosk.indexOf("// 5. PROCESSING"));
    assert.match(camera, /\{photoUploadAllowed && \(/);
    assert.match(camera, /t\('kiosk.uploadPhotoInstead'\)/);
    assert.match(camera, /\{cameraError && !countdown && \(/);
    assert.match(camera, /\{photoUploadAllowed && \(\s*<p className="text-white\/90/);
    assert.match(camera, /\{dropActive && photoUploadAllowed && \(/);
    const dragEnter = kiosk.slice(kiosk.indexOf('const handleCameraDragEnter'), kiosk.indexOf('const handleCameraDragOver'));
    assert.match(dragEnter, /if \(!photoUploadAllowed\) return;/);
  });
});

describe('Event Settings allow photo upload toggle', () => {
  it('admin checkbox sits with the other kiosk/capture toggles and defaults on', () => {
    const admin = read('../components/AdminDashboard.tsx');
    assert.match(admin, /Allow uploading a photo from device/);
    assert.match(admin, /Lets guests drag and drop or pick a pre-taken photo on the kiosk capture screen\./);
    assert.match(admin, /checked=\{editingEvent\.allowPhotoUpload !== false\}/);
    assert.match(admin, /allowPhotoUpload: e\.target\.checked/);
    assert.match(admin, /allowPhotoUpload: true/);
    const modes = admin.indexOf('Enabled modes');
    const toggle = admin.indexOf('Allow uploading a photo from device');
    const kioskDisplay = admin.indexOf('Kiosk Display');
    assert.ok(modes >= 0 && toggle > modes && kioskDisplay > toggle);
  });

  it('backend maps allow_photo_upload and skips the column when the database does not have it yet', () => {
    const backend = read('../services/backendService.ts');
    const settings = backend.slice(backend.indexOf('const EVENT_SETTINGS_COLUMNS = ['), backend.indexOf('const EVENT_IMAGE_COLUMN_LIST'));
    assert.match(settings, /ALLOW_PHOTO_UPLOAD_COLUMN/);
    assert.match(backend, /allowPhotoUpload: readAllowPhotoUpload\(/);
    assert.match(backend, /\.\.\.allowPhotoUploadColumn\(event\)/);
    assert.match(backend, /dropAllowPhotoUploadColumn/);
    assert.equal(ALLOW_PHOTO_UPLOAD_COLUMN, 'allow_photo_upload');
    const types = read('../types.ts');
    assert.match(types, /allowPhotoUpload\?: boolean/);
  });
});
