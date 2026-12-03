import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  pickCreditWarningLevel,
  nextCreditWarningToSend,
  interpretTotalCredits,
  fetchTotalCreditsResult,
  sendLowCreditWarningIfNeeded,
  creditWarningStorageKey,
  createMemoryCreditWarningStorage,
  TOTAL_CREDITS_TIMEOUT_MS,
  type CreditWarningLevel,
  type CreditWarningPayload,
} from './creditWarnings.ts';

test('pickCreditWarningLevel: only the most severe level, none above 100', () => {
  assert.equal(pickCreditWarningLevel(0), 'critical');
  assert.equal(pickCreditWarningLevel(5), 'critical');
  assert.equal(pickCreditWarningLevel(10), 'critical');
  assert.equal(pickCreditWarningLevel(11), 'low');
  assert.equal(pickCreditWarningLevel(50), 'low');
  assert.equal(pickCreditWarningLevel(51), 'warning');
  assert.equal(pickCreditWarningLevel(100), 'warning');
  assert.equal(pickCreditWarningLevel(101), null);
  assert.equal(pickCreditWarningLevel(29998441), null);
});

test('pickCreditWarningLevel: invalid remaining is none, not critical', () => {
  assert.equal(pickCreditWarningLevel(Number.NaN), null);
  assert.equal(pickCreditWarningLevel(Number.POSITIVE_INFINITY), null);
  assert.equal(pickCreditWarningLevel(undefined as unknown as number), null);
});

test('only critical is chosen when remaining is <= 10 (not also low or warning)', () => {
  const storage = createMemoryCreditWarningStorage();
  const level = nextCreditWarningToSend(5, 'user-1', storage);
  assert.equal(level, 'critical');
  assert.equal(storage.getItem(creditWarningStorageKey('critical', 'user-1')), '1');
  // Milder levels are marked so they are not sent as a follow-up.
  assert.equal(storage.getItem(creditWarningStorageKey('low', 'user-1')), '1');
  assert.equal(storage.getItem(creditWarningStorageKey('warning', 'user-1')), '1');
  assert.equal(nextCreditWarningToSend(5, 'user-1', storage), null);
  assert.equal(nextCreditWarningToSend(30, 'user-1', storage), null);
  assert.equal(nextCreditWarningToSend(80, 'user-1', storage), null);
});

test('the same level is not sent again on this device', () => {
  const storage = createMemoryCreditWarningStorage();
  assert.equal(nextCreditWarningToSend(80, 'user-1', storage), 'warning');
  assert.equal(nextCreditWarningToSend(80, 'user-1', storage), null);
  assert.equal(nextCreditWarningToSend(60, 'user-1', storage), null);
});

test('escalating to a more severe level still sends', () => {
  const storage = createMemoryCreditWarningStorage();
  assert.equal(nextCreditWarningToSend(80, 'user-1', storage), 'warning');
  assert.equal(nextCreditWarningToSend(30, 'user-1', storage), 'low');
  assert.equal(nextCreditWarningToSend(8, 'user-1', storage), 'critical');
  assert.equal(nextCreditWarningToSend(8, 'user-1', storage), null);
});

test('recovering above 100 clears dedupe so a later drop can warn again', () => {
  const storage = createMemoryCreditWarningStorage();
  assert.equal(nextCreditWarningToSend(5, 'user-1', storage), 'critical');
  assert.equal(nextCreditWarningToSend(200, 'user-1', storage), null);
  assert.equal(storage.getItem(creditWarningStorageKey('critical', 'user-1')), null);
  assert.equal(storage.getItem(creditWarningStorageKey('low', 'user-1')), null);
  assert.equal(storage.getItem(creditWarningStorageKey('warning', 'user-1')), null);
  assert.equal(nextCreditWarningToSend(80, 'user-1', storage), 'warning');
});

test('interpretTotalCredits: error, throw, null, or undefined is a failed lookup', () => {
  assert.deepEqual(interpretTotalCredits({ error: { message: 'Failed to fetch' } }), { ok: false });
  assert.deepEqual(interpretTotalCredits({ thrown: new Error('timeout') }), { ok: false });
  assert.deepEqual(interpretTotalCredits({ data: null }), { ok: false });
  assert.deepEqual(interpretTotalCredits({ data: undefined }), { ok: false });
  assert.deepEqual(interpretTotalCredits({}), { ok: false });
  assert.deepEqual(interpretTotalCredits({ data: 0, error: { message: 'boom' } }), { ok: false });
});

test('interpretTotalCredits: a numeric total, including 0, is success', () => {
  assert.deepEqual(interpretTotalCredits({ data: 0, error: null }), { ok: true, total: 0 });
  assert.deepEqual(interpretTotalCredits({ data: 5 }), { ok: true, total: 5 });
  assert.deepEqual(interpretTotalCredits({ data: 29998441, error: null }), { ok: true, total: 29998441 });
  assert.deepEqual(interpretTotalCredits({ data: '12' }), { ok: true, total: 12 });
  assert.deepEqual(interpretTotalCredits({ data: 'nope' }), { ok: false });
});

test('fetchTotalCreditsResult: a hanging RPC times out as failure and does not block', async () => {
  const started = Date.now();
  const result = await fetchTotalCreditsResult(
    'user-1',
    (_userId, _signal) => new Promise(() => { /* never resolves, ignores abort */ }),
    50
  );
  const elapsed = Date.now() - started;
  assert.deepEqual(result, { ok: false });
  assert.ok(elapsed < 1000, `timed out quickly, took ${elapsed}ms`);
});

test('fetchTotalCreditsResult: an RPC error or throw is a failed lookup', async () => {
  assert.deepEqual(
    await fetchTotalCreditsResult('user-1', async () => ({ error: { message: 'rpc failed' } })),
    { ok: false }
  );
  assert.deepEqual(
    await fetchTotalCreditsResult('user-1', async () => {
      throw new Error('network down');
    }),
    { ok: false }
  );
  assert.deepEqual(
    await fetchTotalCreditsResult('user-1', async () => ({ data: null })),
    { ok: false }
  );
});

test('fetchTotalCreditsResult: a successful total is returned', async () => {
  assert.deepEqual(
    await fetchTotalCreditsResult('user-1', async () => ({ data: 29_998_441 })),
    { ok: true, total: 29_998_441 }
  );
});

test('fetchTotalCreditsResult: a missing userId is a failed lookup', async () => {
  let called = false;
  const result = await fetchTotalCreditsResult('', async () => {
    called = true;
    return { data: 0 };
  });
  assert.deepEqual(result, { ok: false });
  assert.equal(called, false);
});

test('sendLowCreditWarningIfNeeded: no warning when the lookup failed or timed out', async () => {
  const sent: CreditWarningPayload[] = [];
  const storage = createMemoryCreditWarningStorage();

  const failed = await sendLowCreditWarningIfNeeded(
    { userId: 'user-1', eventName: "Santa's Saloon" },
    {
      getTotalCreditsResult: async () => ({ ok: false }),
      sendWarning: (payload) => { sent.push(payload); },
      storage,
    }
  );
  assert.equal(failed, null);
  assert.equal(sent.length, 0);

  const timedOut = await sendLowCreditWarningIfNeeded(
    { userId: 'user-1', eventName: "Santa's Saloon" },
    {
      getTotalCreditsResult: async () => fetchTotalCreditsResult('user-1', () => new Promise(() => {}), 20),
      sendWarning: (payload) => { sent.push(payload); },
      storage,
    }
  );
  assert.equal(timedOut, null);
  assert.equal(sent.length, 0);
});

test('sendLowCreditWarningIfNeeded: remaining <= 10 sends exactly one critical warning', async () => {
  const sent: CreditWarningPayload[] = [];
  const storage = createMemoryCreditWarningStorage();

  const first = await sendLowCreditWarningIfNeeded(
    { userId: 'user-1', eventName: "Santa's Saloon" },
    {
      getTotalCreditsResult: async () => ({ ok: true, total: 5 }),
      sendWarning: (payload) => { sent.push(payload); },
      storage,
    }
  );
  const second = await sendLowCreditWarningIfNeeded(
    { userId: 'user-1', eventName: "Santa's Saloon" },
    {
      getTotalCreditsResult: async () => ({ ok: true, total: 5 }),
      sendWarning: (payload) => { sent.push(payload); },
      storage,
    }
  );

  assert.equal(first, 'critical');
  assert.equal(second, null);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], {
    userId: 'user-1',
    eventName: "Santa's Saloon",
    remainingCredits: 5,
    warningLevel: 'critical',
  });
});

test('sendLowCreditWarningIfNeeded: unlimited / skip does not look up or send', async () => {
  const sent: CreditWarningPayload[] = [];
  let lookedUp = false;
  const level = await sendLowCreditWarningIfNeeded(
    { userId: 'user-1', eventName: "Santa's Saloon", skip: true },
    {
      getTotalCreditsResult: async () => {
        lookedUp = true;
        return { ok: true, total: 5 };
      },
      sendWarning: (payload) => { sent.push(payload); },
      storage: createMemoryCreditWarningStorage(),
    }
  );
  assert.equal(level, null);
  assert.equal(lookedUp, false);
  assert.equal(sent.length, 0);
});

test('sendLowCreditWarningIfNeeded: a send failure does not throw', async () => {
  const level = await sendLowCreditWarningIfNeeded(
    { userId: 'user-1', eventName: "Santa's Saloon" },
    {
      getTotalCreditsResult: async () => ({ ok: true, total: 5 }),
      sendWarning: () => { throw new Error('SMTP down'); },
      storage: createMemoryCreditWarningStorage(),
    }
  );
  assert.equal(level, 'critical');
});

test('sendLowCreditWarningIfNeeded: a lookup throw does not throw to the caller', async () => {
  const sent: CreditWarningPayload[] = [];
  const level = await sendLowCreditWarningIfNeeded(
    { userId: 'user-1', eventName: "Santa's Saloon" },
    {
      getTotalCreditsResult: async () => { throw new Error('unexpected'); },
      sendWarning: (payload) => { sent.push(payload); },
      storage: createMemoryCreditWarningStorage(),
    }
  );
  assert.equal(level, null);
  assert.equal(sent.length, 0);
});

test('TOTAL_CREDITS_TIMEOUT_MS is 8 seconds', () => {
  assert.equal(TOTAL_CREDITS_TIMEOUT_MS, 8000);
});

test('warning levels used in storage keys stay warning|low|critical', () => {
  const levels: CreditWarningLevel[] = ['warning', 'low', 'critical'];
  for (const level of levels) {
    assert.equal(creditWarningStorageKey(level, 'abc'), `ffp_credit_warned_${level}_abc`);
  }
});


test('KioskMode and Prompt Library send warnings only through maybeSendLowCreditWarning', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  const library = readFileSync(new URL('../components/PromptLibrary.tsx', import.meta.url), 'utf8');
  const svc = readFileSync(new URL('../services/creditService.ts', import.meta.url), 'utf8');

  assert.ok(kiosk.includes('maybeSendLowCreditWarning'));
  assert.ok(library.includes('maybeSendLowCreditWarning'));
  assert.equal(kiosk.includes('getTotalCredits('), false);
  assert.equal(library.includes('getTotalCredits('), false);
  assert.equal(kiosk.includes('ffp_credit_warned_'), false);
  assert.equal(library.includes('ffp_credit_warned_'), false);

  // The 0-on-error helper remains for older callers, but warnings use the result variant.
  assert.ok(svc.includes('export const getTotalCreditsResult'));
  assert.ok(svc.includes('export const getTotalCredits'));
  assert.match(svc, /return result\.ok \? result\.total : 0;/);
});
