import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TimeoutError, withTimeout } from './withTimeout.ts';

test('returns the value when the promise settles in time', async () => {
  const value = await withTimeout(Promise.resolve('ok'), 50, 'too slow');
  assert.equal(value, 'ok');
});

test('rejects with TimeoutError when the promise never settles', async () => {
  const hung = new Promise<string>(() => {});
  await assert.rejects(
    () => withTimeout(hung, 20, 'session lookup timed out'),
    (error: unknown) => error instanceof TimeoutError && error.message === 'session lookup timed out',
  );
});

test('propagates the original rejection', async () => {
  await assert.rejects(
    () => withTimeout(Promise.reject(new Error('boom')), 50, 'too slow'),
    /boom/,
  );
});
