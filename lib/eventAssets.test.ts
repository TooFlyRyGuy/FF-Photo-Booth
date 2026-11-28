import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildEventAssetPath,
  changedEventImageKeys,
  dataUrlToBytes,
  hostEventImage,
  isInlineImage,
  sha256Hex12,
  sniffAssetType,
  sniffImageType,
} from './eventAssets.ts';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const WEBP = Uint8Array.from([...'RIFF'].map((c) => c.charCodeAt(0)).concat([1, 2, 3, 4], [...'WEBPVP8 '].map((c) => c.charCodeAt(0))));
const AVIF = Uint8Array.from([0, 0, 0, 0x1c, ...[...'ftypavif'].map((c) => c.charCodeAt(0)), 0, 0, 0, 0]);
const GIF = Uint8Array.from([...'GIF89a'].map((c) => c.charCodeAt(0)).concat([1, 0]));

const toDataUrl = (bytes: Uint8Array, mime: string) =>
  `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;

test('sniffImageType reads the real type from the bytes', () => {
  assert.deepEqual(sniffImageType(PNG), { mime: 'image/png', ext: 'png' });
  assert.deepEqual(sniffImageType(JPG), { mime: 'image/jpeg', ext: 'jpg' });
  assert.deepEqual(sniffImageType(WEBP), { mime: 'image/webp', ext: 'webp' });
  assert.deepEqual(sniffImageType(AVIF), { mime: 'image/avif', ext: 'avif' });
  assert.deepEqual(sniffImageType(GIF), { mime: 'image/gif', ext: 'gif' });
});

test('sniffImageType rejects non-images and SVG', () => {
  assert.equal(sniffImageType(new Uint8Array([])), null);
  assert.equal(sniffImageType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
  assert.equal(sniffImageType(new TextEncoder().encode('hello world')), null);
});

test('a data URL labelled png that is really a JPEG is detected as JPEG', () => {
  const bytes = dataUrlToBytes(toDataUrl(JPG, 'image/png'));
  assert.ok(bytes);
  assert.deepEqual(sniffImageType(bytes), { mime: 'image/jpeg', ext: 'jpg' });
});

test('dataUrlToBytes decodes base64 and ignores everything else', () => {
  assert.deepEqual(Array.from(dataUrlToBytes(toDataUrl(PNG, 'image/png'))!), Array.from(PNG));
  assert.equal(dataUrlToBytes('https://example.com/a.png'), null);
  assert.equal(dataUrlToBytes('data:image/svg+xml;utf8,<svg/>'), null);
  assert.equal(dataUrlToBytes('data:image/png;base64,@@@not-base64@@@'), null);
});

test('isInlineImage', () => {
  assert.equal(isInlineImage('data:image/png;base64,AAAA'), true);
  assert.equal(isInlineImage('https://x.supabase.co/storage/v1/object/public/event-assets/a.png'), false);
  assert.equal(isInlineImage(''), false);
  assert.equal(isInlineImage(null), false);
  assert.equal(isInlineImage(undefined), false);
});

test('sha256Hex12 is stable and 12 hex chars; different bytes differ', async () => {
  const a = await sha256Hex12(PNG);
  assert.match(a, /^[0-9a-f]{12}$/);
  assert.equal(a, await sha256Hex12(Uint8Array.from(PNG)));
  assert.notEqual(a, await sha256Hex12(JPG));
});

test('buildEventAssetPath is {event_id}/{field}-{hash}.{ext}', () => {
  assert.equal(
    buildEventAssetPath('4c1e0000-0000-4000-8000-000000000001', 'overlay', '9f3a7c21b0de', 'png'),
    '4c1e0000-0000-4000-8000-000000000001/overlay-9f3a7c21b0de.png',
  );
});

test('hostEventImage uploads an inline image and returns the URL', async () => {
  const calls: Array<{ path: string; mime: string; size: number }> = [];
  const result = await hostEventImage({
    value: toDataUrl(JPG, 'image/png'),
    eventId: 'evt-1',
    field: 'background',
    upload: async (path, bytes, mime) => {
      calls.push({ path, mime, size: bytes.length });
      return `https://cdn.test/${path}`;
    },
  });
  assert.equal(result.hosted, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].mime, 'image/jpeg');
  assert.equal(calls[0].size, JPG.length);
  assert.match(calls[0].path, /^evt-1\/background-[0-9a-f]{12}\.jpg$/);
  assert.equal(result.value, `https://cdn.test/${calls[0].path}`);
});

test('hostEventImage leaves URLs and empty values alone without uploading', async () => {
  let called = false;
  const upload = async () => { called = true; return 'x'; };
  const url = 'https://funframephoto.com/assets/hosted_images/snow_assets/bg.jpg';
  assert.deepEqual(await hostEventImage({ value: url, eventId: 'e', field: 'logo', upload }), { value: url, hosted: false, reason: 'not-inline' });
  assert.deepEqual(await hostEventImage({ value: '', eventId: 'e', field: 'logo', upload }), { value: '', hosted: false, reason: 'not-inline' });
  assert.deepEqual(await hostEventImage({ value: null, eventId: 'e', field: 'logo', upload }), { value: '', hosted: false, reason: 'not-inline' });
  assert.equal(called, false);
});

test('hostEventImage falls back to the inline value when the upload fails (bucket missing)', async () => {
  const inline = toDataUrl(PNG, 'image/png');
  const errors: unknown[] = [];
  const result = await hostEventImage({
    value: inline,
    eventId: 'e',
    field: 'overlay',
    upload: async () => { throw new Error('Bucket not found'); },
    onError: (e) => errors.push(e),
  });
  assert.deepEqual(result, { value: inline, hosted: false, reason: 'upload-failed' });
  assert.equal(errors.length, 1);
});

test('hostEventImage keeps unsupported inline data (SVG) inline and never uploads it', async () => {
  let called = false;
  const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64');
  const result = await hostEventImage({ value: svg, eventId: 'e', field: 'logo', upload: async () => { called = true; return 'x'; } });
  assert.deepEqual(result, { value: svg, hosted: false, reason: 'unsupported' });
  assert.equal(called, false);
});

test('changedEventImageKeys: no snapshot writes every defined image', () => {
  assert.deepEqual(
    changedEventImageKeys({ backgroundImageUrl: 'a', logoUrl: '', overlayImageUrl: undefined }, undefined),
    ['backgroundImageUrl', 'logoUrl'],
  );
});

test('changedEventImageKeys: unchanged images are not sent', () => {
  const snap = { backgroundImageUrl: 'https://a/bg.png', logoUrl: null, overlayImageUrl: 'data:image/png;base64,AAAA' };
  assert.deepEqual(
    changedEventImageKeys({ backgroundImageUrl: 'https://a/bg.png', logoUrl: '', overlayImageUrl: 'data:image/png;base64,AAAA' }, snap),
    [],
  );
});

test('changedEventImageKeys: a replaced or removed image is sent', () => {
  const snap = { backgroundImageUrl: 'https://a/bg.png', logoUrl: 'https://a/logo.png', overlayImageUrl: null };
  assert.deepEqual(
    changedEventImageKeys({ backgroundImageUrl: 'https://a/bg2.png', logoUrl: '', overlayImageUrl: 'https://a/ov.png' }, snap),
    ['backgroundImageUrl', 'logoUrl', 'overlayImageUrl'],
  );
});

test('a legacy inline image that gets hosted at save time is detected as changed', async () => {
  const inline = toDataUrl(PNG, 'image/png');
  const snap = { overlayImageUrl: inline };
  const hosted = await hostEventImage({ value: inline, eventId: 'e', field: 'overlay', upload: async (p) => `https://cdn.test/${p}` });
  assert.deepEqual(changedEventImageKeys({ overlayImageUrl: hosted.value }, snap), ['overlayImageUrl']);
  const failed = await hostEventImage({ value: inline, eventId: 'e', field: 'overlay', upload: async () => { throw new Error('no bucket'); } });
  assert.deepEqual(changedEventImageKeys({ overlayImageUrl: failed.value }, snap), []);
});

const ftyp = (brand: string) => Uint8Array.from([0, 0, 0, 0x20, ...[...'ftyp'].map((c) => c.charCodeAt(0)), ...[...brand].map((c) => c.charCodeAt(0)), 0, 0, 0, 0]);

test('sniffAssetType detects mp4, mov and webm video with the right ext and mime', () => {
  assert.deepEqual(sniffAssetType(ftyp('isom')), { mime: 'video/mp4', ext: 'mp4' });
  assert.deepEqual(sniffAssetType(ftyp('mp42')), { mime: 'video/mp4', ext: 'mp4' });
  assert.deepEqual(sniffAssetType(ftyp('avc1')), { mime: 'video/mp4', ext: 'mp4' });
  assert.deepEqual(sniffAssetType(ftyp('qt  ')), { mime: 'video/quicktime', ext: 'mov' });
  assert.deepEqual(sniffAssetType(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42])), { mime: 'video/webm', ext: 'webm' });
});

test('sniffAssetType still detects images (avif is not mistaken for mp4) and rejects junk', () => {
  assert.deepEqual(sniffAssetType(PNG), { mime: 'image/png', ext: 'png' });
  assert.deepEqual(sniffAssetType(AVIF), { mime: 'image/avif', ext: 'avif' });
  assert.equal(sniffAssetType(ftyp('heic')), null);
  assert.equal(sniffAssetType(new TextEncoder().encode('not media at all')), null);
});

test('sniffImageType alone never accepts video (the inline-image path stays image only)', () => {
  assert.equal(sniffImageType(ftyp('isom')), null);
  assert.equal(sniffImageType(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42])), null);
});

test('video paths use the video field prefix', () => {
  assert.equal(buildEventAssetPath('e1', 'video', 'abc123abc123', 'mp4'), 'e1/video-abc123abc123.mp4');
});
