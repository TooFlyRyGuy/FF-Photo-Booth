import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTimeoutLock } from './authLock.ts';

const hungLocks = {
  request: () => new Promise(() => {}),
} as unknown as LockManager;

test('runs the operation when the Web Locks API is missing', async () => {
  const lock = createTimeoutLock(20, undefined);
  const value = await lock('auth', -1, async () => 'ran');
  assert.equal(value, 'ran');
});

test('does not hang forever when another holder never releases the lock', async () => {
  const lock = createTimeoutLock(25, hungLocks);
  const started = Date.now();
  const value = await lock('lock:auth', -1, async () => 'recovered');
  assert.equal(value, 'recovered');
  assert.ok(Date.now() - started < 500, 'lock wait should time out quickly in tests');
});

test('runs the operation once even if the lock is acquired after the timeout fallback', async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const delayedLocks = {
    request: async (_name: string, _opts: unknown, callback: () => Promise<unknown>) => {
      await held;
      return callback();
    },
  } as unknown as LockManager;

  let calls = 0;
  const lock = createTimeoutLock(20, delayedLocks);
  const value = await lock('lock:auth', -1, async () => {
    calls += 1;
    return 'once';
  });
  assert.equal(value, 'once');
  release();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(calls, 1);
});
