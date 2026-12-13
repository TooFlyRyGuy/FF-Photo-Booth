import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CARD_BLEED, CARD_CANVAS_H, CARD_CANVAS_W, CARD_H, CARD_SAFE_RECT, CARD_W, CUT_SAFE, CUT_Y, EDGE_SAFE,
  DEFAULT_CARD_BACK_PROMPT, DEFAULT_CARD_LAYOUT, DEFAULT_CARD_PROMPT_TEXT, PAPER_H, PAPER_W, PAPER_X, PAPER_Y,
  SHEET_H, SHEET_W,
  buildCardPrompt, cardCreditCost, cardCropInfo, cardPointToSheet, cardPromptVariables, cardValuesFromAnswers,
  clampFieldAnswer, coverCrop, creditMultiplierForModes, cutEdgeForSide, defaultCardFields, getCardLayout, halfClip,
  halfRect, isCardLayoutField, normalizeCardLayout, sanitizeCardText, setCardLayout, sheetTransform, withoutCardLayout,
} from './cardLayout.ts';
import { isGuestVisibleField, substitutePromptVariables } from './promptVariables.ts';
import { promptNeedsGuestInput } from './kioskPromptFlow.ts';

const applyTransform = (t: { translateX: number; translateY: number; rotation: number }, cx: number, cy: number) => {
  const cos = Math.cos(t.rotation);
  const sin = Math.sin(t.rotation);
  return { x: t.translateX + cx * cos - cy * sin, y: t.translateY + cx * sin + cy * cos };
};
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, a + ' != ' + b);

test('sheet geometry matches the DNP 5x7 print area and puts the cut in the middle of the paper', () => {
  assert.equal(SHEET_W, 1548);
  assert.equal(SHEET_H, 2138);
  assert.equal(PAPER_X, 24);
  assert.equal(PAPER_Y, 19);
  assert.equal(CUT_Y, 1069);
  assert.equal(CUT_Y - PAPER_Y, PAPER_Y + PAPER_H - CUT_Y); // equal halves
  assert.deepEqual(halfRect('front'), { x: 24, y: 19, w: CARD_H, h: CARD_W });
  assert.deepEqual(halfRect('back'), { x: 24, y: 1069, w: CARD_H, h: CARD_W });
  assert.equal(PAPER_W, CARD_H);
  assert.equal(CARD_CANVAS_W, CARD_W + 2 * CARD_BLEED);
  assert.equal(CARD_CANVAS_H, CARD_H + 2 * CARD_BLEED);
});

test('both cards rotate 90 degrees clockwise the same way: card top faces the right side of the sheet', () => {
  for (const side of ['front', 'back'] as const) {
    const half = halfRect(side);
    assert.deepEqual(cardPointToSheet(side, 0, 0), { x: half.x + half.w, y: half.y });
    assert.deepEqual(cardPointToSheet(side, 0, CARD_H), { x: half.x, y: half.y });
    assert.deepEqual(cardPointToSheet(side, CARD_W, CARD_H), { x: half.x, y: half.y + half.h });
  }
});

test('sheetTransform (canvas maths, bleed included) agrees with cardPointToSheet', () => {
  for (const side of ['front', 'back'] as const) {
    const t = sheetTransform(side);
    near(t.rotation, Math.PI / 2);
    for (const [x, y] of [[0, 0], [CARD_W, 0], [0, CARD_H], [CARD_W, CARD_H], [300, 700]]) {
      const viaCanvas = applyTransform(t, x + CARD_BLEED, y + CARD_BLEED);
      const expected = cardPointToSheet(side, x, y);
      near(viaCanvas.x, expected.x);
      near(viaCanvas.y, expected.y);
    }
    const a = applyTransform(t, 0, 0);
    const b = applyTransform(t, CARD_CANVAS_W, CARD_CANVAS_H);
    near(Math.min(a.x, b.x), 0);
    near(Math.max(a.x, b.x), SHEET_W);
    const clip = halfClip(side);
    assert.ok(Math.min(a.y, b.y) <= clip.y);
    assert.ok(Math.max(a.y, b.y) >= clip.y + clip.h);
  }
});

test('the front card right edge and the back card left edge sit on the cut line', () => {
  assert.equal(cutEdgeForSide('front'), 'right');
  assert.equal(cutEdgeForSide('back'), 'left');
  assert.equal(cardPointToSheet('front', CARD_W, 500).y, CUT_Y);
  assert.equal(cardPointToSheet('back', 0, 500).y, CUT_Y);
  assert.equal(halfClip('front').y + halfClip('front').h, CUT_Y);
  assert.equal(halfClip('back').y, CUT_Y);
  assert.equal(halfClip('back').y + halfClip('back').h, SHEET_H);
});

test('guide safe rect keeps 0.25in from the cut line and 0.125in from the paper edges', () => {
  assert.equal(CUT_SAFE, 75);
  assert.equal(EDGE_SAFE, 38);
  assert.deepEqual(CARD_SAFE_RECT, { x: 75, y: 38, w: 900, h: 1424 });
  for (const side of ['front', 'back'] as const) {
    for (const x of [CARD_SAFE_RECT.x, CARD_SAFE_RECT.x + CARD_SAFE_RECT.w]) {
      const p = cardPointToSheet(side, x, 200);
      assert.ok(Math.abs(p.y - CUT_Y) >= CUT_SAFE, side + ' ' + x);
    }
  }
});

test('coverCrop centres a 2:3 AI image into the 7:10 card without distortion', () => {
  const c = coverCrop(1696, 2528, CARD_CANVAS_W, CARD_CANVAS_H);
  near(c.sw / c.sh, CARD_CANVAS_W / CARD_CANVAS_H);
  near(c.sx, 0);
  assert.ok(c.sy > 0);
  near(c.sy * 2 + c.sh, 2528);
  assert.deepEqual(coverCrop(2000, 1000, 1000, 1000), { sx: 500, sy: 0, sw: 1000, sh: 1000 });
});

test('the default safe margin keeps AI content clear of the trim, the cut line and the paper edges after the 2:3 to 7:10 crop', () => {
  const { cropTopBottomFraction } = cardCropInfo(848, 1264);
  assert.ok(Math.abs(cropTopBottomFraction - 0.054) < 0.005, String(cropTopBottomFraction)); // about 2.7% off each of top and bottom
  const m = DEFAULT_CARD_LAYOUT.safeMarginPercent / 100;
  // sides (the long edges, one of them is the cut line): no crop in x
  const sidePx = m * CARD_CANVAS_W - CARD_BLEED;
  assert.ok(sidePx >= CUT_SAFE, 'side margin ' + sidePx);
  // top and bottom (outer paper edges): the crop removes some of the margin
  const topPx = (m - cropTopBottomFraction / 2) * CARD_CANVAS_H - CARD_BLEED;
  assert.ok(topPx >= EDGE_SAFE, 'top margin ' + topPx);
});

test('there is no app-drawn text left in the layout: no slots, no text positions', () => {
  const layout = normalizeCardLayout({ slots: [{ side: 'front', text: 'x', x: 1, y: 1, w: 5, h: 5 }], backPrompt: 'back' });
  assert.equal('slots' in layout, false);
  assert.equal(layout.backPrompt, 'back');
  assert.equal(layout.version, 2);
});

test('default prompts use the guest fields, a safe area, and the back asks for a small headshot', () => {
  for (const name of ['player_name', 'team', 'position', 'jersey_number']) {
    assert.ok(DEFAULT_CARD_PROMPT_TEXT.includes('{' + name + '}'), 'front ' + name);
    assert.ok(DEFAULT_CARD_BACK_PROMPT.includes('{' + name + '}'), 'back ' + name);
  }
  assert.match(DEFAULT_CARD_PROMPT_TEXT, /\{safe_margin\}/);
  assert.match(DEFAULT_CARD_BACK_PROMPT, /\{safe_margin\}/);
  assert.match(DEFAULT_CARD_PROMPT_TEXT, /\{bottom_band_note\}/);
  assert.match(DEFAULT_CARD_BACK_PROMPT, /small round headshot/);
  assert.match(DEFAULT_CARD_BACK_PROMPT, /Image 1/);
});

test('buildCardPrompt fills guest values into BOTH prompts and injects the safe-area margin', () => {
  const values = { player_name: 'Jordan Rivera', team: 'Comets', position: 'Shortstop', jersey_number: '7' };
  const front = buildCardPrompt(DEFAULT_CARD_PROMPT_TEXT, values, DEFAULT_CARD_LAYOUT, 'front');
  const back = buildCardPrompt(DEFAULT_CARD_LAYOUT.backPrompt, values, DEFAULT_CARD_LAYOUT, 'back');
  for (const prompt of [front, back]) {
    assert.ok(prompt.includes('Jordan Rivera'));
    assert.ok(prompt.includes('Shortstop'));
    assert.ok(prompt.includes('10% of the image width and height'));
    assert.equal(/\{[a-z_]+\}/.test(prompt), false, prompt);
  }
  assert.ok(back.includes('#7'));
  assert.ok(front.includes('"Jordan Rivera"'));
});

test('safe margin is editable and clamped; a prompt without {safe_margin} still gets a safe-area sentence', () => {
  assert.equal(cardPromptVariables({ safeMarginPercent: 12, frontBottomBandPercent: 0 }, 'front').safe_margin, '12%');
  assert.equal(cardPromptVariables({ safeMarginPercent: 1, frontBottomBandPercent: 0 }, 'front').safe_margin, '4%');
  assert.equal(cardPromptVariables({ safeMarginPercent: 99, frontBottomBandPercent: 0 }, 'front').safe_margin, '20%');
  const custom = buildCardPrompt('A card for {player_name}.', { player_name: 'Sam' }, { safeMarginPercent: 10, frontBottomBandPercent: 0 }, 'back');
  assert.match(custom, /^A card for Sam\. SAFE AREA: .* 10% of the image width and height away from every edge\.$/);
  // not duplicated when the prompt already mentions it
  const own = buildCardPrompt('Keep {safe_margin} clear.', {}, { safeMarginPercent: 10, frontBottomBandPercent: 0 }, 'front');
  assert.equal(own, 'Keep 10% clear.');
});

test('the front bottom band only applies to the front and adds to the margin', () => {
  const layout = { safeMarginPercent: 9, frontBottomBandPercent: 10 };
  assert.match(cardPromptVariables(layout, 'front').bottom_band_note, /bottom 19% of the image height/);
  assert.equal(cardPromptVariables(layout, 'back').bottom_band_note, '');
  const none = cardPromptVariables({ safeMarginPercent: 9, frontBottomBandPercent: 0 }, 'front').bottom_band_note;
  assert.equal(none, '');
  assert.match(buildCardPrompt(DEFAULT_CARD_PROMPT_TEXT, {}, layout, 'front'), /bottom 19% of the image height/);
  assert.doesNotMatch(buildCardPrompt(DEFAULT_CARD_PROMPT_TEXT, {}, layout, 'back'), /bottom 19%/);
});

test('guest answers are cleaned and clamped before they reach the prompts', () => {
  const fields = defaultCardFields();
  const values = cardValuesFromAnswers(fields, { player_name: 'A'.repeat(40), jersey_number: '123', extra: ' hi \n there ' });
  assert.equal(values.player_name.length, 20);
  assert.equal(values.jersey_number, '12');
  assert.equal(values.extra, 'hi there');
  assert.equal(sanitizeCardText('  Jo\u0000rdan \n Rivera\u200B  '), 'Jo rdan Rivera');
  assert.equal(sanitizeCardText('⚾⚾⚾⚾', 2), '⚾⚾');
  assert.equal(clampFieldAnswer({ maxLength: 2 }, '123'), '12');
  assert.equal(clampFieldAnswer({}, '123'), '123');
  // values with $ patterns go in literally
  assert.equal(substitutePromptVariables('{a}', { a: '$& $1' }), '$& $1');
});

test('a card costs two generations of credits; card-only events gate on two', () => {
  assert.equal(cardCreditCost(1), 2);
  assert.equal(cardCreditCost(2), 4);
  assert.equal(cardCreditCost(4), 8);
  assert.equal(creditMultiplierForModes(['card']), 2);
  assert.equal(creditMultiplierForModes(['photo', 'card']), 1);
  assert.equal(creditMultiplierForModes(['photo']), 1);
  assert.equal(creditMultiplierForModes(undefined), 1);
  assert.equal(creditMultiplierForModes([]), 1);
});

test('default card fields: name, team, position, number with max lengths, plus the hidden layout', () => {
  const fields = defaultCardFields();
  const byName = Object.fromEntries(fields.map(f => [f.placeholder, f]));
  assert.equal(byName.player_name.maxLength, 20);
  assert.equal(byName.team.maxLength, 18);
  assert.equal(byName.position.type, 'select');
  assert.equal(byName.jersey_number.maxLength, 2);
  assert.equal(fields.filter(isCardLayoutField).length, 1);
  assert.deepEqual(fields.filter(isGuestVisibleField).map(f => f.placeholder), ['player_name', 'team', 'position', 'jersey_number']);
  assert.equal(promptNeedsGuestInput({ id: 'p', mode: 'card', customFields: [fields[fields.length - 1]] } as never), false);
});

test('the back prompt, margin and overlays round-trip through the prompt custom fields', () => {
  const fields = defaultCardFields();
  const layout = getCardLayout(fields);
  assert.equal(layout.backPrompt, DEFAULT_CARD_BACK_PROMPT);
  assert.equal(layout.safeMarginPercent, 10);
  const changed = setCardLayout(fields, { ...layout, backPrompt: 'My back {player_name}', safeMarginPercent: 11, frontOverlayUrl: 'https://x/front.png', backTemplateUrl: 'https://x/back.png' });
  assert.equal(changed.filter(isCardLayoutField).length, 1);
  assert.equal(withoutCardLayout(changed).length, fields.length - 1);
  const back = getCardLayout(JSON.parse(JSON.stringify(changed)));
  assert.equal(back.backPrompt, 'My back {player_name}');
  assert.equal(back.safeMarginPercent, 11);
  assert.equal(back.frontOverlayUrl, 'https://x/front.png');
  assert.equal(back.backTemplateUrl, 'https://x/back.png');
  assert.equal(getCardLayout(null).backPrompt, DEFAULT_CARD_BACK_PROMPT);
  assert.equal(getCardLayout([]).backTemplateUrl, null);
});

test('layouts saved by the first card mode (text slots, no back prompt) still load', () => {
  const old = { version: 1, frontOverlayUrl: 'https://x/f.png', backTemplateUrl: null, primaryColor: '#111111', slots: [{ id: 'a', side: 'front', text: '{player_name}', x: 1, y: 1, w: 1, h: 1 }] };
  const layout = normalizeCardLayout(old);
  assert.equal(layout.frontOverlayUrl, 'https://x/f.png');
  assert.equal(layout.primaryColor, '#111111');
  assert.equal(layout.backPrompt, DEFAULT_CARD_BACK_PROMPT);
  assert.equal(layout.frontBottomBandPercent, 0);
});
