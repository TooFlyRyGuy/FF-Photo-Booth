import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  type EnsureGalleryDeps,
  type StoredGallery,
  ensureSmugMugGalleryForEvent,
  galleryNameForEvent,
} from './smugmugAutoGallery.ts';

/** In-memory stand-in for the events row + SmugMug, mirroring how saveEvent wires the deps. */
function makeWorld(opts: {
  stored?: StoredGallery | null;
  connected?: boolean;
  createError?: string;
  linkError?: string;
  linkWritesNothing?: boolean;
}) {
  const row: StoredGallery = { key: opts.stored?.key ?? null, url: opts.stored?.url ?? null };
  const calls = { create: [] as string[], link: 0, reads: 0, connectedChecks: 0 };
  const deps: EnsureGalleryDeps = {
    readStoredGallery: async () => {
      calls.reads++;
      return opts.stored === null ? null : { ...row };
    },
    isSmugMugConnected: async () => {
      calls.connectedChecks++;
      return opts.connected ?? true;
    },
    createGallery: async (name) => {
      calls.create.push(name);
      if (opts.createError) throw new Error(opts.createError);
      return {
        galleryId: '/api/v2/album/NEW123',
        galleryUrl: 'https://gallery.funframephoto.com/Photo-Booth-Galleries/AI-photo-booth/new123',
      };
    },
    linkGallery: async (_id, key, url) => {
      calls.link++;
      if (opts.linkError) throw new Error(opts.linkError);
      if (opts.linkWritesNothing) return false;
      if (row.key) return false;
      row.key = key;
      row.url = url;
      return true;
    },
  };
  return { row, calls, deps };
}

test('gallery name matches the existing "Name - City" format', () => {
  assert.equal(galleryNameForEvent('Homeward Bound Holiday Party', 'Novato'), 'Homeward Bound Holiday Party - Novato');
  assert.equal(galleryNameForEvent('Sonoma County Alano Club Holiday', ''), 'Sonoma County Alano Club Holiday');
  assert.equal(galleryNameForEvent('No City', null), 'No City');
});

test('new event insert creates & links gallery when SmugMug is connected', async () => {
  const w = makeWorld({ stored: { key: null, url: null } });
  const res = await ensureSmugMugGalleryForEvent(
    { eventId: 'evt-new', eventName: 'Homeward Bound Holiday Party', city: 'Novato', formGalleryKey: '', formGalleryUrl: '' },
    w.deps
  );
  assert.equal(res.status, 'created');
  assert.equal(res.warning, null);
  assert.deepEqual(w.calls.create, ['Homeward Bound Holiday Party - Novato']);
  assert.equal(w.row.key, '/api/v2/album/NEW123');
  assert.equal(res.galleryKey, '/api/v2/album/NEW123');
  assert.match(res.galleryUrl ?? '', /Photo-Booth-Galleries\/AI-photo-booth/);
});

test('existing event save with missing smugmug_gallery_key creates & links gallery', async () => {
  const w = makeWorld({ stored: { key: null, url: null } });
  const res = await ensureSmugMugGalleryForEvent(
    { eventId: '390d86d7', eventName: 'Homeward Bound Holiday Party', city: 'Novato' },
    w.deps
  );
  assert.equal(res.status, 'created');
  assert.equal(w.calls.create.length, 1);
  assert.equal(w.calls.link, 1);
  assert.equal(w.row.key, '/api/v2/album/NEW123');
});

test('existing event save with an existing smugmug_gallery_key does NOT create a duplicate gallery', async () => {
  const w = makeWorld({
    stored: { key: '/api/v2/album/8bhdZN', url: 'https://gallery.funframephoto.com/Photo-Booth-Galleries/AI-photo-booth/sonoma' },
  });
  const res = await ensureSmugMugGalleryForEvent(
    { eventId: 'evt', eventName: 'Sonoma County Alano Club Holiday', city: '' },
    w.deps
  );
  assert.equal(res.status, 'existing');
  assert.equal(res.galleryKey, '/api/v2/album/8bhdZN');
  assert.equal(w.calls.create.length, 0);
  assert.equal(w.calls.link, 0);
});

test('stale editor (blank form key) does not duplicate a gallery that is already on the row', async () => {
  const w = makeWorld({ stored: { key: '/api/v2/album/KEEP', url: 'https://gallery.funframephoto.com/x' } });
  const res = await ensureSmugMugGalleryForEvent(
    { eventId: 'evt', eventName: 'Edited', city: 'Napa', formGalleryKey: '', formGalleryUrl: '' },
    w.deps
  );
  assert.equal(res.status, 'existing');
  assert.equal(res.galleryKey, '/api/v2/album/KEEP');
  assert.equal(w.calls.create.length, 0);
});

test('saving twice creates only one gallery', async () => {
  const w = makeWorld({ stored: { key: null, url: null } });
  await ensureSmugMugGalleryForEvent({ eventId: 'evt', eventName: 'Twice', city: '' }, w.deps);
  const second = await ensureSmugMugGalleryForEvent({ eventId: 'evt', eventName: 'Twice', city: '' }, w.deps);
  assert.equal(second.status, 'existing');
  assert.equal(w.calls.create.length, 1);
});

test('gallery creation failure returns a visible warning (event save is not blocked)', async () => {
  const w = makeWorld({ stored: { key: null, url: null }, createError: 'SmugMug API error: 401 - invalid token' });
  const res = await ensureSmugMugGalleryForEvent(
    { eventId: 'evt', eventName: 'Homeward Bound Holiday Party', city: 'Novato' },
    w.deps
  );
  assert.equal(res.status, 'failed');
  assert.ok(res.warning);
  assert.match(res.warning!, /event was saved, but its SmugMug gallery could not be created/);
  assert.match(res.warning!, /401/);
  assert.equal(w.row.key, null);
});

test('failure to link the new gallery returns a warning', async () => {
  const w = makeWorld({ stored: { key: null, url: null }, linkError: 'permission denied' });
  const res = await ensureSmugMugGalleryForEvent({ eventId: 'evt', eventName: 'Link fail', city: '' }, w.deps);
  assert.equal(res.status, 'failed');
  assert.match(res.warning ?? '', /event was saved, but its SmugMug gallery could not be created/);
  assert.match(res.warning ?? '', /permission denied/);
});

test('link that writes nothing because another gallery was linked meanwhile keeps that gallery', async () => {
  let reads = 0;
  const w = makeWorld({ stored: { key: null, url: null }, linkWritesNothing: true });
  const deps: EnsureGalleryDeps = {
    ...w.deps,
    readStoredGallery: async () => (++reads === 1 ? { key: null, url: null } : { key: '/api/v2/album/OTHER', url: 'https://g/other' }),
  };
  const res = await ensureSmugMugGalleryForEvent({ eventId: 'evt', eventName: 'Race', city: '' }, deps);
  assert.equal(res.status, 'existing');
  assert.equal(res.galleryKey, '/api/v2/album/OTHER');
  assert.equal(res.warning, null);
});

test('SmugMug not connected: no gallery attempt and no warning', async () => {
  const w = makeWorld({ stored: { key: null, url: null }, connected: false });
  const res = await ensureSmugMugGalleryForEvent({ eventId: 'evt', eventName: 'Offline', city: '' }, w.deps);
  assert.equal(res.status, 'skipped_not_connected');
  assert.equal(res.warning, null);
  assert.equal(w.calls.create.length, 0);
});
