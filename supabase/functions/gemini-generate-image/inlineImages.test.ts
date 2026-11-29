import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAX_INLINE_REQUEST_BYTES,
  base64LengthForBytes,
  base64ToBytes,
  bytesToBase64,
  normalizeImageMime,
  parseBase64Image,
  planInlineImages,
} from './inlineImages.ts';

test('normalizes image MIME types the way the File API path did', () => {
  assert.equal(normalizeImageMime('image/png'), 'image/png');
  assert.equal(normalizeImageMime('image/jpeg; charset=binary'), 'image/jpeg');
  assert.equal(normalizeImageMime('image/jpg'), 'image/jpeg');
  assert.equal(normalizeImageMime('IMAGE/WEBP'), 'image/webp');
  assert.equal(normalizeImageMime('application/octet-stream'), 'image/jpeg');
  assert.equal(normalizeImageMime(''), 'image/jpeg');
  assert.equal(normalizeImageMime(null), 'image/jpeg');
});

test('parses data URLs and bare base64', () => {
  assert.deepEqual(parseBase64Image('data:image/png;base64,AAAA'), { mimeType: 'image/png', data: 'AAAA' });
  assert.deepEqual(parseBase64Image('data:image/jpeg;name=x.jpg;base64,QUJD'), { mimeType: 'image/jpeg', data: 'QUJD' });
  assert.deepEqual(parseBase64Image('QU JD\n'), { mimeType: 'image/jpeg', data: 'QUJD' });
});

test('base64 round-trips bytes, including large buffers', () => {
  const bytes = new Uint8Array(200_000);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31) % 256;
  const encoded = bytesToBase64(bytes);
  assert.equal(encoded, Buffer.from(bytes).toString('base64'));
  assert.equal(encoded.length, base64LengthForBytes(bytes.length));
  assert.deepEqual(base64ToBytes(encoded), bytes);
});

test('a normal booth photo plus a reference all goes inline', () => {
  const photo = base64LengthForBytes(400_000);
  const reference = base64LengthForBytes(900_000);
  assert.deepEqual(planInlineImages([photo, reference]), [true, true]);
});

test('File API URIs are never inlined and cost nothing', () => {
  assert.deepEqual(planInlineImages([null, 1000]), [false, true]);
});

test('over the request limit, the largest images fall back to the File API', () => {
  const limit = 100;
  assert.deepEqual(planInlineImages([30, 80, 20], limit), [true, false, true]);
  assert.deepEqual(planInlineImages([90, 80, 70], limit), [false, false, true]);
  assert.deepEqual(planInlineImages([150], limit), [false]);
});

test('the inline limit stays under Gemini’s 20 MB request cap', () => {
  assert.ok(MAX_INLINE_REQUEST_BYTES < 20 * 1024 * 1024);
});

test('the function sends inlineData, keeps the File API only as a fallback, and keeps the key server-side', () => {
  const src = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
  assert.match(src, /inlineData: \{ mimeType: image\.mimeType, data: image\.base64 \}/);
  assert.match(src, /planInlineImages\(/);
  // File API upload only happens for images the plan could not inline.
  const uploads = [...src.matchAll(/uploadBytesToGemini\(/g)].length;
  assert.equal(uploads, 2, 'one definition + one fallback call');
  assert.equal(src.includes('uploadUrlToGemini('), false);
  assert.equal(src.includes('uploadBase64ToGemini('), false);
  // The API key still comes from global_settings via the service role, and is never returned.
  assert.match(src, /global_settings\?select=gemini_api_key/);
  assert.match(src, /'x-goog-api-key': gemini_api_key/);
  assert.equal(/JSON\.stringify\(\{[^}]*gemini_api_key/.test(src), false);
  // Same response contract for every caller.
  assert.match(src, /success: true,\s+generatedImage: generatedImage/);
});
