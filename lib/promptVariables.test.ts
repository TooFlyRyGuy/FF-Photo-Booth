import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cleanOptions,
  duplicatePlaceholders,
  isGuestVisibleField,
  pickRandomOption,
  resolveRandomFields,
  substitutePromptVariables,
} from './promptVariables.ts';
import { promptNeedsGuestInput, routeAfterModeSelected } from './kioskPromptFlow.ts';

const REWARDS = ['$10', '$100', '$500', '$2,500', '$5,000', '$10,000'];
const reward = { type: 'random', placeholder: 'reward', options: REWARDS };

test('pickRandomOption maps an even sweep of rng values to every option equally', () => {
  const counts = new Map<string, number>();
  const steps = 6000;
  for (let i = 0; i < steps; i++) {
    const value = pickRandomOption(REWARDS, () => i / steps)!;
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  assert.equal(counts.size, REWARDS.length);
  for (const option of REWARDS) assert.equal(counts.get(option), steps / REWARDS.length);
});

test('pickRandomOption stays in range at the rng edges and handles no options', () => {
  assert.equal(pickRandomOption(REWARDS, () => 0), '$10');
  assert.equal(pickRandomOption(REWARDS, () => 0.999999999), '$10,000');
  assert.equal(pickRandomOption(REWARDS, () => 1), '$10,000'); // defensive clamp
  assert.equal(pickRandomOption([]), undefined);
});

test('pickRandomOption with Math.random is roughly uniform (no option dominates)', () => {
  const draws = 12000;
  const counts = new Map<string, number>();
  for (let i = 0; i < draws; i++) {
    const value = pickRandomOption(REWARDS)!;
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  const expected = draws / REWARDS.length; // 2000, sigma is about 41
  for (const option of REWARDS) {
    const n = counts.get(option) || 0;
    assert.ok(n > expected * 0.8 && n < expected * 1.2, `${option} picked ${n} times`);
  }
});

test('resolveRandomFields picks several random fields independently', () => {
  const sequence = [0, 0.5, 0.99];
  let i = 0;
  const rng = () => sequence[i++ % sequence.length];
  const { values, picks } = resolveRandomFields(
    [
      { type: 'random', placeholder: 'nickname', options: ['Lucky', 'Dead Eye', 'Trigger'] },
      { type: 'random', placeholder: 'crime', options: ['Reindeer Rustling', 'The Great Sleigh Robbery'] },
      reward,
    ],
    {},
    rng
  );
  assert.deepEqual(values, {
    nickname: 'Lucky',
    crime: 'The Great Sleigh Robbery',
    reward: '$10,000',
  });
  assert.equal(picks.length, 3);
  assert.deepEqual(picks[0], { placeholder: 'nickname', value: 'Lucky', optionCount: 3 });
});

test('retakes: every call makes a fresh pick, not a cached one', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 300; i++) {
    seen.add(resolveRandomFields([reward]).values.reward);
  }
  assert.equal(seen.size, REWARDS.length);

  const first = resolveRandomFields([reward], {}, () => 0).values.reward;
  const second = resolveRandomFields([reward], {}, () => 0.9).values.reward;
  assert.equal(first, '$10');
  assert.equal(second, '$10,000');
});

test('empty or blank options leave the placeholder untouched', () => {
  for (const options of [undefined, null, [], ['', '   ', '\t']]) {
    const { values, picks } = resolveRandomFields([{ type: 'random', placeholder: 'reward', options }]);
    assert.deepEqual(values, {});
    assert.deepEqual(picks, []);
    assert.equal(substitutePromptVariables('REWARD {reward}', values), 'REWARD {reward}');
  }
});

test('blank lines and spaces around options are ignored', () => {
  assert.deepEqual(cleanOptions([' $10 ', '', '$100', '  ']), ['$10', '$100']);
  const { values } = resolveRandomFields(
    [{ type: 'random', placeholder: 'reward', options: ['', '  $500  ', ''] }],
    {},
    () => 0.7
  );
  assert.equal(values.reward, '$500');
});

test('guest answers are never overwritten by a random field', () => {
  // A guest-entered field with the same name wins, even when the guest left it blank.
  const guestField = { type: 'text', placeholder: 'reward' };
  assert.deepEqual(resolveRandomFields([guestField, reward], { reward: 'My answer' }).values, {});
  assert.deepEqual(resolveRandomFields([guestField, reward], { reward: '' }).values, {});
  // An existing non-blank answer is also kept.
  assert.deepEqual(resolveRandomFields([reward], { reward: 'typed' }).values, {});
  // A blank leftover answer with no guest field of that name does not block the pick.
  assert.equal(typeof resolveRandomFields([reward], { reward: '   ' }, () => 0).values.reward, 'string');
});

test('repeated random names: the first definition wins', () => {
  const { values, picks } = resolveRandomFields(
    [
      { type: 'random', placeholder: 'x', options: ['first'] },
      { type: 'random', placeholder: 'x', options: ['second'] },
    ]
  );
  assert.deepEqual(values, { x: 'first' });
  assert.equal(picks.length, 1);
});

test('substitution inserts $ values literally', () => {
  const text = 'REWARD {reward} / again {reward}';
  assert.equal(substitutePromptVariables(text, { reward: '$5,000' }), 'REWARD $5,000 / again $5,000');
  for (const dollars of ['$&', '$1', '$$', '$`', "$'", '$<name>']) {
    assert.equal(substitutePromptVariables('A {v} B', { v: dollars }), `A ${dollars} B`);
  }
});

test('substitution leaves unknown placeholders and unrelated braces alone', () => {
  const text = 'Name {name}, mystery {missing}, json {"a": 1}, empty {}';
  assert.equal(
    substitutePromptVariables(text, { name: 'Ryan' }),
    'Name Ryan, mystery {missing}, json {"a": 1}, empty {}'
  );
  assert.equal(substitutePromptVariables('{name}', {}), '{name}');
});

test('substitution escapes variable names and does not re-scan inserted text', () => {
  assert.equal(substitutePromptVariables('{a.b} {axb}', { 'a.b': 'dot' }), 'dot {axb}');
  assert.equal(substitutePromptVariables('{a+}', { 'a+': 'plus' }), 'plus');
  assert.equal(substitutePromptVariables('{(x)}', { '(x)': 'paren' }), 'paren');
  // A picked value that looks like another placeholder is not expanded again.
  assert.equal(
    substitutePromptVariables('{one} {two}', { one: '{two}', two: 'TWO' }),
    '{two} TWO'
  );
  // Empty answers still replace (matches the old behaviour for blank optional fields).
  assert.equal(substitutePromptVariables('Hi {name}!', { name: '' }), 'Hi !');
});

test('end to end: guest name plus three random fields', () => {
  const fields = [
    { type: 'text', placeholder: 'name' },
    { type: 'random', placeholder: 'nickname', options: ['Lucky'] },
    { type: 'random', placeholder: 'crime', options: ['Reindeer Rustling'] },
    reward,
  ];
  const resolved = { name: 'Ryan', ...resolveRandomFields(fields, { name: 'Ryan' }, () => 0.5).values };
  assert.equal(
    substitutePromptVariables('{name} "{nickname}" FOR {crime} REWARD {reward}', resolved),
    'Ryan "Lucky" FOR Reindeer Rustling REWARD $2,500'
  );
});

test('isGuestVisibleField hides random fields only (AI fields are guest-visible)', () => {
  assert.equal(isGuestVisibleField({ type: 'text' }), true);
  assert.equal(isGuestVisibleField({ type: 'select' }), true);
  assert.equal(isGuestVisibleField({}), true);
  assert.equal(isGuestVisibleField({ type: 'random' }), false);
  assert.equal(isGuestVisibleField({ type: 'text', aiGenerated: true }), true);
  assert.equal(isGuestVisibleField({ type: 'card_layout', aiGenerated: true }), false);
  assert.equal(isGuestVisibleField(null), false);
});

test('duplicatePlaceholders finds repeated names and ignores blanks', () => {
  assert.deepEqual(
    [...duplicatePlaceholders([{ placeholder: 'a' }, { placeholder: 'b' }, { placeholder: 'a' }, { placeholder: '' }, { placeholder: '' }])],
    ['a']
  );
});

test('kiosk flow: random-only prompts skip the customize screen, mixed prompts keep it', () => {
  const randomOnly = { id: 'r', mode: 'photo', customFields: [{ type: 'random' }, { type: 'random', aiGenerated: false }] };
  const mixed = { id: 'm', mode: 'photo', customFields: [{ type: 'random' }, { type: 'text' }] };
  assert.equal(promptNeedsGuestInput(randomOnly), false);
  assert.equal(promptNeedsGuestInput(mixed), true);
  assert.equal(routeAfterModeSelected({ prompts: [randomOnly], mode: 'photo' }).view, 'camera');
  assert.equal(routeAfterModeSelected({ prompts: [mixed], mode: 'photo' }).view, 'prompt-customize');
});
