import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runSingleFlight } from './asyncAction.ts';

const deferred = () => {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

test('a second click while the first is running is ignored', async () => {
  const state = { inFlight: false };
  const gate = deferred();
  let calls = 0;
  const first = runSingleFlight(state, async () => { calls += 1; await gate.promise; });
  const second = await runSingleFlight(state, async () => { calls += 1; });
  assert.equal(second, false);
  assert.equal(calls, 1);
  gate.resolve();
  assert.equal(await first, true);
  assert.equal(state.inFlight, false);
  assert.equal(await runSingleFlight(state, async () => { calls += 1; }), true);
  assert.equal(calls, 2);
});

test('pending starts immediately and ends after success', async () => {
  const state = { inFlight: false };
  const events: string[] = [];
  const gate = deferred();
  const run = runSingleFlight(state, () => gate.promise, { onStart: () => events.push('start'), onEnd: () => events.push('end') });
  assert.deepEqual(events, ['start']);
  gate.resolve();
  await run;
  assert.deepEqual(events, ['start', 'end']);
});

test('after an error the button is available again and the error is reported, not thrown', async () => {
  const state = { inFlight: false };
  const seen: unknown[] = [];
  const events: string[] = [];
  await runSingleFlight(state, async () => { throw new Error('boom'); }, {
    onEnd: () => events.push('end'),
    onError: (e) => seen.push((e as Error).message),
  });
  assert.deepEqual(seen, ['boom']);
  assert.deepEqual(events, ['end']);
  assert.equal(state.inFlight, false);
  assert.equal(await runSingleFlight(state, async () => {}), true);
});

test('Edit Event, Save Event and Launch Kiosk use the loading button', () => {
  const admin = readFileSync(new URL('../components/AdminDashboard.tsx', import.meta.url), 'utf8');
  assert.match(admin, /import LoadingButton from '\.\/LoadingButton'/);
  assert.equal((admin.match(/onClick=\{\(\) => handleEditEvent\(event\)\}/g) || []).length, 2);
  for (const handler of ['handleEditEvent(event)', 'handleLaunchKiosk(event)']) {
    const re = new RegExp(`<LoadingButton[^>]*?onClick=\\{\\(\\) => ${handler.replace(/[()]/g, '\\$&')}\\}`, 'g');
    assert.equal((admin.match(re) || []).length, 2, handler);
  }
  assert.match(admin, /<LoadingButton[^>]*?onClick=\{handleSaveEvent\}[^>]*?loadingText="Saving…"/s);
  assert.match(admin, /loadingText="Launching…"/);
  assert.match(admin, /loadingText="Loading…"/);
});
