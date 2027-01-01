import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OVERLAY_JPEG_QUALITY, overlayOutputSpec } from './overlayEncoding.ts';

const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
const between = (src: string, start: string, end: string) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i + start.length);
  return src.slice(i, j < 0 ? undefined : j);
};
const gen = between(kiosk, 'const handleGenerate', '// --- SMS LOGIC ---');

test('regular overlays encode as high-quality JPEG; transparency keeps PNG', () => {
  assert.deepEqual(overlayOutputSpec(), { type: 'image/jpeg', quality: 0.92, fillBackground: '#ffffff' });
  assert.equal(OVERLAY_JPEG_QUALITY, 0.92);
  assert.deepEqual(overlayOutputSpec(true), { type: 'image/png', quality: 1.0, fillBackground: null });
  const utils = readFileSync(new URL('../services/imageUtils.ts', import.meta.url), 'utf8');
  const apply = between(utils, 'export const applyOverlayToImage', '\n};');
  assert.equal(apply.includes("toDataURL('image/png', 1.0)"), false);
  assert.match(apply, /canvas\.toDataURL\(output\.type, output\.quality\)/);
  assert.match(gen, /applyOverlayToImage\(genImage, overlaySrc, \{ preserveTransparency: isStickerMode \}\)/);
});

test('the photo shows before anything is saved', () => {
  const shown = gen.indexOf("setView('result')");
  assert.ok(shown > gen.indexOf('generateBoothImage('), 'after Gemini');
  assert.ok(shown > gen.indexOf('applyOverlayToImage('), 'after the overlay, so guests see the finished photo');
  for (const save of ['uploadGeneratedPhoto(', 'uploadOriginalPhoto(', 'saveEventPhotoRecord(', 'saveGeneratedImage(', 'maybeSendLowCreditWarning(', 'incrementDeviceUsage(', 'resolvePrintableImageUrl(']) {
    const at = gen.indexOf(save);
    assert.ok(at > shown, `${save} runs after the result screen`);
  }
  assert.match(gen, /savePhotoInBackground\(\)/);
  assert.match(gen, /holdBackgroundPhotoSave\(sendEpoch/);
  const charged = gen.indexOf('settleGenerationCredit(');
  assert.ok(charged > gen.indexOf('generateBoothImage('), 'charge after the AI image returns');
  assert.ok(charged < shown, 'charge as soon as the image returns, before the result screen');
});

test('background saves retry, and a returned image stays charged if the record fails', () => {
  const saveBody = between(gen, 'const savePhotoInBackground', 'const startGalleryUploads');
  assert.match(saveBody, /retryAsync\(\(\) => uploadGeneratedPhoto\(cleanImage, event\.id/);
  assert.match(saveBody, /retryAsync\(\(\) => uploadGeneratedPhoto\(finalComposite, event\.id/);
  assert.match(saveBody, /uploadOriginalPhoto\(/);
  assert.match(saveBody, /originalStoragePath: originalPath \|\| null/);
  assert.match(saveBody, /retryAsync\(\(\) => saveGeneratedImage\(/);
  const failed = saveBody.indexOf('if (!imageId) {');
  assert.ok(failed > 0, 'save still reports a missing record');
  assert.match(saveBody.slice(failed, saveBody.indexOf('return;', failed)), /finishEventCreditReservation\(backgroundReservationId, true\)/);
  assert.equal(saveBody.slice(failed, saveBody.indexOf('return;', failed)).includes('finishEventCreditReservation(backgroundReservationId, false)'), false);
  assert.match(saveBody, /setErrorMsg\(t\('kiosk\.photoSaveFailed'\)\)/);
});

test('all three photo versions are archived and guests share the overlaid one', () => {
  const saveBody = between(gen, 'const savePhotoInBackground', 'const startGalleryUploads');
  // The overlaid copy is uploaded for every photo, not only private-sharing events.
  assert.match(saveBody, /2\. Archive the overlaid version/);
  assert.equal(saveBody.includes('if (isPrivateMode) {'), false);
  // Sharing points at the locally archived overlaid copy, never the clean one.
  assert.match(saveBody, /const localShareUrl = overlayUrl \|\| bucketUrl;/);
  // A base64 fallback (bucket upload failed) never becomes the share link — guests wait for https.
  assert.match(saveBody, /const shareableLocalUrl = localShareUrl\.startsWith\('https'\) \? localShareUrl : null;/);
  const smugmug = between(gen, 'const startGalleryUploads', 'if (userSettings?.dropboxEnabled');
  // SmugMug still uploads, but it must not overwrite a branded guest link.
  assert.match(smugmug, /shouldReplaceShareUrlWithSmugmug\(localShareUrlRef\.current, result\.imageUrl, event\)/);
  assert.equal(smugmug.includes('setShareUrl(bucketUrl)'), false);
});

test('share state only updates for the photo still on screen', () => {
  const saveBody = between(gen, 'const savePhotoInBackground', 'holdBackgroundPhotoSave(sendEpoch');
  for (const setter of ['setShareUrl(', 'setGeneratedImageId(', 'setGeneratedImageUrl(']) {
    let from = 0;
    while (true) {
      const at = saveBody.indexOf(setter, from);
      if (at < 0) break;
      const before = saveBody.slice(Math.max(0, at - 220), at);
      assert.match(before, /isCurrentPhoto\(\)/, `${setter} is guarded`);
      from = at + setter.length;
    }
  }
});

test('auto-print waits for the saved record', () => {
  const saveBody = between(gen, 'const savePhotoInBackground', 'const startGalleryUploads');
  assert.ok(saveBody.indexOf('handlePrintRef.current(1, imageId)') > saveBody.indexOf('saveGeneratedImage('));
});

test('SMS and email buttons enable as soon as the input is valid, and queue until the save lands', () => {
  assert.match(kiosk, /disabled=\{regenerateInFlight \|\| smsBusy \|\| phoneNumber\.length < 10\}/);
  assert.match(kiosk, /disabled=\{regenerateInFlight \|\| emailBusy \|\| !isValidGuestEmail\(emailAddress\)\}/);
  assert.match(kiosk, /queueShareAfterAwait\(readShareQueue\(\), epochAtSend, 'sms'\)/);
  assert.match(kiosk, /queueShareAfterAwait\(readShareQueue\(\), epochAtSend, 'email'\)/);
  assert.equal(kiosk.includes('if (!pageUrl || !imageId) return;'), false);
});

test('the capture starts uploading on Review and a retake drops it', () => {
  const capture = between(kiosk, 'const commitCapturedPhoto', 'const captureFrame');
  assert.ok(capture.indexOf('startCaptureUpload(blob)') < capture.indexOf("setView('review')"));
  assert.match(gen, /await ensureCaptureUploaded\(capturedImageBlob\)/);
  assert.equal(gen.includes("uploadImageWithRetry(capturedImageBlob"), false);
  const ensure = between(kiosk, 'const ensureCaptureUploaded', '// --- GENERATION LOGIC ---');
  assert.match(ensure, /pending\.blob === blob/);
  assert.match(kiosk, /onClick=\{\(\) => \{ captureUploadRef\.current = null; setCapturedImage\(null\);/);
  assert.match(between(kiosk, 'const resetKiosk', 'const handleDownload'), /captureUploadRef\.current = null;/);
  assert.equal(kiosk.includes('capturedImageStorageUrl'), false);
});

test('every processing message is translated in all 8 languages and editable in the Language screen', () => {
  const keys = ['kiosk.uploadingImage', 'kiosk.personalizingPrompt', 'kiosk.generatingAIImage', 'kiosk.cuttingOutSticker', 'kiosk.applyingFinishingTouches'];
  const i18n = readFileSync(new URL('./i18n.tsx', import.meta.url), 'utf8');
  const modal = readFileSync(new URL('../components/LanguageModal.tsx', import.meta.url), 'utf8');
  const processing = between(modal, "label: 'Processing'", '],');
  for (const key of keys) {
    assert.equal(i18n.split(`'${key}':`).length - 1, 8, `${key} has all 8 languages`);
    assert.ok(processing.includes(`'${key}'`), `${key} is listed under Processing`);
    assert.ok(kiosk.includes(`setUploadProgress(t('${key}'))`), `${key} goes through t()`);
  }
  assert.ok(i18n.includes(`'kiosk.personalizingPrompt': "Personalizing your prompt..."`));
  // No hard-coded English progress text left in the kiosk.
  assert.equal(/setUploadProgress\('[^']+'\)/.test(kiosk), false);
});
