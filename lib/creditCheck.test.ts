import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideCreditCheck, connectionRetryDelayMs, NO_CREDITS_RECHECK_MS } from './creditCheck.ts';

test('an RPC error is a connection error, not "no credits"', () => {
  assert.deepEqual(decideCreditCheck({ data: null, error: { message: 'TypeError: Failed to fetch' } }), { status: 'error', remaining: 0 });
});

test('a thrown exception or timeout is a connection error', () => {
  assert.equal(decideCreditCheck({ thrown: new Error('timeout') }).status, 'error');
});

test('an error wins even if stale data is present', () => {
  assert.equal(decideCreditCheck({ data: { image_credits: 500 }, error: { message: 'boom' } }).status, 'error');
});

test('null data with no error means the owner has no credits row: no-credits', () => {
  assert.deepEqual(decideCreditCheck({ data: null, error: null }), { status: 'no-credits', remaining: 0 });
  assert.equal(decideCreditCheck({}).status, 'no-credits');
});

test('a successful zero balance is no-credits', () => {
  assert.deepEqual(decideCreditCheck({ data: { image_credits: 0 }, error: null }), { status: 'no-credits', remaining: 0 });
});

test('a negative or missing balance field is no-credits', () => {
  assert.equal(decideCreditCheck({ data: { image_credits: -3 } }).status, 'no-credits');
  assert.equal(decideCreditCheck({ data: { image_credits: null } }).status, 'no-credits');
});

test('a positive balance is ok', () => {
  assert.deepEqual(decideCreditCheck({ data: { image_credits: 29998441 }, error: null }), { status: 'ok', remaining: 29998441 });
});

test('balance below the per-photo cost (2K = 2, 4K = 4) is no-credits; equal is ok', () => {
  assert.equal(decideCreditCheck({ data: { image_credits: 3 } }, 'image', 4).status, 'no-credits');
  assert.equal(decideCreditCheck({ data: { image_credits: 4 } }, 'image', 4).status, 'ok');
});

test('event type reads event_credits', () => {
  assert.equal(decideCreditCheck({ data: { image_credits: 0, event_credits: 2 } }, 'event').status, 'ok');
  assert.equal(decideCreditCheck({ data: { image_credits: 9, event_credits: 0 } }, 'event').status, 'no-credits');
});

test('retry backoff is 2s, 4s, 8s, 16s, then capped at 30s', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 20].map(connectionRetryDelayMs), [2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  assert.equal(connectionRetryDelayMs(0), 2000);
  assert.equal(NO_CREDITS_RECHECK_MS, 30000);
});

test('event credit_limit semantics are unchanged: NULL limit never blocks, a reached limit does', async () => {
  const { eventLimitBlocks } = await import('./eventCredits.ts');
  assert.equal(eventLimitBlocks(null, 999, 1), false);
  assert.equal(eventLimitBlocks(10, 10, 1), true);
  assert.equal(eventLimitBlocks(10, 9, 1), false);
});
