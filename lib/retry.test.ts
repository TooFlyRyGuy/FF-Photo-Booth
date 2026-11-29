import test from 'node:test';
import assert from 'node:assert/strict';
import { retryAsync, retryDelayMs } from './retry.ts';

const noSleep = async () => {};

test('returns the first good value without retrying', async () => {
  let calls = 0;
  const value = await retryAsync(async () => { calls += 1; return 'ok'; }, { sleep: noSleep });
  assert.equal(value, 'ok');
  assert.equal(calls, 1);
});

test('retries a thrown step and succeeds on a later attempt', async () => {
  let calls = 0;
  const value = await retryAsync(async () => {
    calls += 1;
    if (calls < 3) throw new Error('blip');
    return 'saved';
  }, { attempts: 3, sleep: noSleep });
  assert.equal(value, 'saved');
  assert.equal(calls, 3);
});

test('treats an { error } result as a failure when isSuccess says so', async () => {
  let calls = 0;
  const value = await retryAsync(async () => {
    calls += 1;
    return calls === 1 ? { url: '', error: 'timeout' } : { url: 'https://x/y.jpg' };
  }, { isSuccess: (r) => !('error' in r), sleep: noSleep });
  assert.deepEqual(value, { url: 'https://x/y.jpg' });
  assert.equal(calls, 2);
});

test('returns the last bad value after all attempts so the caller can fall back', async () => {
  let calls = 0;
  const value = await retryAsync(async () => { calls += 1; return null; }, { attempts: 3, isSuccess: (v) => v !== null, sleep: noSleep });
  assert.equal(value, null);
  assert.equal(calls, 3);
});

test('rethrows the last error after all attempts', async () => {
  let calls = 0;
  await assert.rejects(
    retryAsync(async () => { calls += 1; throw new Error(`fail ${calls}`); }, { attempts: 2, sleep: noSleep }),
    /fail 2/,
  );
  assert.equal(calls, 2);
});

test('backs off between attempts and caps the delay', async () => {
  const waits: number[] = [];
  await retryAsync(async () => null, { attempts: 4, isSuccess: () => false, sleep: async (ms) => { waits.push(ms); } });
  assert.deepEqual(waits, [400, 800, 1600]);
  assert.equal(retryDelayMs(10), 3000);
});
