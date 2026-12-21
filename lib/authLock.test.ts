import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { AUTH_LOCK_TIMEOUT_MS, createTimeoutLock } from './authLock.ts';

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

test('returns the async fn value when lock abort rejects before fn resolves', async () => {
  const abortingLocks = {
    request: (_name: string, opts: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
      const abort = () => {
        const error = new Error('The operation was aborted');
        error.name = 'AbortError';
        reject(error);
      };
      if (opts?.signal?.aborted) {
        abort();
        return;
      }
      opts?.signal?.addEventListener('abort', abort, { once: true });
    }),
  } as unknown as LockManager;

  let calls = 0;
  const lock = createTimeoutLock(20, abortingLocks);
  const value = await lock('lock:auth', -1, async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 60));
    return 'resolved-after-abort';
  });

  assert.equal(value, 'resolved-after-abort');
  assert.notEqual(value, undefined);
  assert.equal(calls, 1);
});

test('session lookup timeouts sit above the lock fallback wait', () => {
  const appSrc = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const backendSrc = readFileSync(new URL('../services/backendService.ts', import.meta.url), 'utf8');
  const startupMatch = appSrc.match(/const AUTH_STARTUP_TIMEOUT_MS = (\d+)/);
  const lookupMatch = backendSrc.match(/const AUTH_LOOKUP_TIMEOUT_MS = (\d+)/);

  assert.equal(AUTH_LOCK_TIMEOUT_MS, 3000);
  assert.ok(startupMatch, 'AUTH_STARTUP_TIMEOUT_MS is missing');
  assert.ok(lookupMatch, 'AUTH_LOOKUP_TIMEOUT_MS is missing');

  const startupTimeoutMs = Number(startupMatch[1]);
  const lookupTimeoutMs = Number(lookupMatch[1]);
  assert.equal(startupTimeoutMs, 12000);
  assert.equal(lookupTimeoutMs, 10000);
  assert.ok(lookupTimeoutMs > AUTH_LOCK_TIMEOUT_MS, 'lookup timeout must outlast one lock wait');
  assert.ok(startupTimeoutMs > 2 * AUTH_LOCK_TIMEOUT_MS, 'startup timeout must outlast initialize + getSession lock waits');
});
