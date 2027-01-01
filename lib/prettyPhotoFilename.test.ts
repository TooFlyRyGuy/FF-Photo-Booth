import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildPrettyPhotoFilename, sanitizeEventNameForFilename } from './prettyPhotoFilename.ts';
import { buildPrettyPhotoFilename as buildEdgePrettyPhotoFilename } from '../supabase/functions/share-link/prettyPhotoFilename.ts';

test('sanitizes the event name and zero-pads the sequence', () => {
  assert.equal(
    buildPrettyPhotoFilename('Sonoma County Alano Club Holiday', 2, 'jpg'),
    'Sonoma-County-Alano-Club-Holiday-002.jpg'
  );
  assert.equal(
    buildPrettyPhotoFilename('Sonoma County Alano Club Holiday', '2', 'jpg'),
    'Sonoma-County-Alano-Club-Holiday-002.jpg'
  );
  assert.equal(sanitizeEventNameForFilename('Sonoma County Alano Club Holiday'), 'Sonoma-County-Alano-Club-Holiday');
});

test('falls back to a short clean suffix when photo_seq is missing', () => {
  assert.equal(
    buildPrettyPhotoFilename('Sonoma County Alano Club Holiday', null, 'jpg'),
    'Sonoma-County-Alano-Club-Holiday-photo.jpg'
  );
  assert.equal(
    buildPrettyPhotoFilename('Sonoma County Alano Club Holiday', 'a1b2c3d4e5', 'jpg'),
    'Sonoma-County-Alano-Club-Holiday-a1b2c3d4e5.jpg'
  );
});

test('strips punctuation, accents, and unsafe extension characters', () => {
  assert.equal(buildPrettyPhotoFilename('  Café & Co.  ', 12, '.PNG'), 'Cafe-Co-012.png');
  assert.equal(buildPrettyPhotoFilename('', 1, 'jpg'), 'Fun-Frame-Photo-001.jpg');
  assert.equal(buildPrettyPhotoFilename('Holiday', 1, '../jpg'), 'Holiday-001.jpg');
});

test('kiosk downloads and the share sheet use the pretty filename helper', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  const dl = kiosk.slice(kiosk.indexOf('const handleDownload = async () => {'), kiosk.indexOf('\n  };', kiosk.indexOf('const handleDownload = async () => {')));
  assert.match(dl, /buildPrettyPhotoFilename\(/);
  assert.match(dl, /new File\(\[blob\], filename/);
  assert.match(dl, /link\.download = filename/);
  assert.equal(dl.includes('event.name.replace(/\\s+/g, \'_\')'), false);
});

test('share-link helper matches the kiosk helper and the function sets Content-Disposition from it', () => {
  assert.equal(
    buildEdgePrettyPhotoFilename('Sonoma County Alano Club Holiday', 2, 'jpg'),
    buildPrettyPhotoFilename('Sonoma County Alano Club Holiday', 2, 'jpg')
  );
  const shareLink = readFileSync(new URL('../supabase/functions/share-link/index.ts', import.meta.url), 'utf8');
  assert.match(shareLink, /buildPrettyPhotoFilename\(/);
  assert.match(shareLink, /photo_seq/);
  assert.match(shareLink, /events!event_photos_event_id_fkey\(name\)/);
  assert.equal(shareLink.includes('events(name)'), false);
  assert.match(shareLink, /Content-Disposition/);
  assert.match(shareLink, /dl.*=== '1' \? 'attachment' : 'inline'/);
  assert.equal(shareLink.includes('fun-frame-photo-${code}'), false);
});
