import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOverlayCache, isRemoteImageUrl } from './overlayCache.ts';

const make = (fetchBlob: (url: string) => Promise<Blob>, extra: { attempts?: number } = {}) => {
  const revoked: string[] = [];
  let n = 0;
  const cache = createOverlayCache({
    fetchBlob,
    createObjectUrl: () => `blob:mem-${++n}`,
    revokeObjectUrl: (u) => revoked.push(u),
    sleep: async () => {},
    ...extra,
  });
  return { cache, revoked };
};

test('isRemoteImageUrl only accepts http(s)', () => {
  assert.equal(isRemoteImageUrl('https://x/a.png'), true);
  assert.equal(isRemoteImageUrl('http://x/a.png'), true);
  assert.equal(isRemoteImageUrl('data:image/png;base64,AAAA'), false);
  assert.equal(isRemoteImageUrl(''), false);
  assert.equal(isRemoteImageUrl(null), false);
});

test('preload fetches each remote overlay once and resolve returns the in-memory URL', async () => {
  const fetched: string[] = [];
  const { cache } = make(async (u) => { fetched.push(u); return new Blob(['x']); });
  await cache.preload(['https://x/a.png', 'https://x/a.png', 'https://x/b.png', 'data:image/png;base64,AAAA', null, undefined]);
  await cache.preload(['https://x/a.png']);
  assert.deepEqual(fetched.sort(), ['https://x/a.png', 'https://x/b.png']);
  assert.match(cache.resolve('https://x/a.png'), /^blob:mem-/);
  assert.equal(cache.resolve('https://x/never.png'), 'https://x/never.png');
  assert.equal(cache.resolve('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
});

test('a failed fetch is retried and then succeeds', async () => {
  let calls = 0;
  const { cache } = make(async () => { calls += 1; if (calls < 3) throw new Error('offline'); return new Blob(['x']); });
  const out = await cache.ensure('https://x/ov.png');
  assert.equal(calls, 3);
  assert.match(out, /^blob:mem-/);
});

test('after all attempts fail, ensure falls back to the original URL and preload never rejects', async () => {
  let calls = 0;
  const { cache } = make(async () => { calls += 1; throw new Error('offline'); });
  await cache.preload(['https://x/ov.png']);
  assert.equal(calls, 3);
  assert.equal(await cache.ensure('https://x/ov.png'), 'https://x/ov.png');
  assert.equal(calls, 6);
});

test('ensure returns inline images untouched and does not fetch', async () => {
  let calls = 0;
  const { cache } = make(async () => { calls += 1; return new Blob(['x']); });
  assert.equal(await cache.ensure('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
  assert.equal(calls, 0);
});

test('concurrent requests for the same overlay share one fetch', async () => {
  let calls = 0;
  const { cache } = make(async () => { calls += 1; return new Blob(['x']); });
  const [a, b] = await Promise.all([cache.ensure('https://x/ov.png'), cache.ensure('https://x/ov.png')]);
  assert.equal(calls, 1);
  assert.equal(a, b);
});

test('dispose revokes every object URL and clears the cache', async () => {
  const { cache, revoked } = make(async () => new Blob(['x']));
  await cache.preload(['https://x/a.png', 'https://x/b.png']);
  cache.dispose();
  assert.equal(revoked.length, 2);
  assert.equal(cache.resolve('https://x/a.png'), 'https://x/a.png');
});
