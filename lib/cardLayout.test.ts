import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CARD_BLEED, CARD_CANVAS_H, CARD_CANVAS_W, CARD_H, CARD_SAFE_RECT, CARD_W, CUT_SAFE, CUT_Y, EDGE_SAFE,
  DEFAULT_CARD_BACK_PROMPT, DEFAULT_CARD_LAYOUT, DEFAULT_CARD_PROMPT_TEXT, PAPER_H, PAPER_W, PAPER_X, PAPER_Y,
  SHEET_H, SHEET_W,
  appendedSafeArea, safeAreaNote, stripOldSafePlaceholders,
  artFitInTrim,
  buildCardPrompt, cardCreditCost, cardCropInfo, cardPointToSheet, cardValuesFromAnswers,
  clampFieldAnswer, coverCrop, creditMultiplierForModes, cutEdgeForSide, defaultCardFields, getCardLayout, halfClip,
  halfRect, isCardLayoutField, normalizeCardLayout, sanitizeCardText, setCardLayout, sheetTransform, withoutCardLayout,
} from './cardLayout.ts';
import { PRINT_FLOOR_PERCENT } from './cardSafeArea.ts';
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

test('artFitInTrim puts the whole 2:3 AI image inside the trim, undistorted and centred (nothing cropped, nothing in the bleed)', () => {
  for (const [w, h] of [[848, 1264], [1696, 2528], [1024, 1536]]) {
    const f = artFitInTrim(w, h);
    near(f.w / f.h, w / h);
    assert.ok(f.x >= CARD_BLEED - 1e-9 && f.y >= CARD_BLEED - 1e-9, 'inside trim top/left');
    assert.ok(f.x + f.w <= CARD_CANVAS_W - CARD_BLEED + 1e-9 && f.y + f.h <= CARD_CANVAS_H - CARD_BLEED + 1e-9, 'inside trim bottom/right');
    near(f.x - CARD_BLEED, CARD_CANVAS_W - CARD_BLEED - (f.x + f.w)); // centred
    near(f.h, CARD_H); // 2:3 is narrower than the trim, so it fits by height
    assert.ok(f.w < CARD_W && CARD_W - f.w < 60, 'small side slack ' + (CARD_W - f.w));
  }
  // art wider than the trim fits by width and leaves top/bottom slack instead
  const wide = artFitInTrim(1500, 1500);
  near(wide.w, CARD_W);
  assert.ok(wide.h < CARD_H);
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
  const d = DEFAULT_CARD_LAYOUT.frontMargins;
  // sides (the long edges, one of them is the cut line): no crop in x
  const sidePx = (d.left / 100) * CARD_CANVAS_W - CARD_BLEED;
  assert.ok(sidePx >= CUT_SAFE, 'side margin ' + sidePx);
  // top and bottom (outer paper edges): the crop removes some of the margin
  const topPx = (d.top / 100 - cropTopBottomFraction / 2) * CARD_CANVAS_H - CARD_BLEED;
  assert.ok(topPx >= EDGE_SAFE, 'top margin ' + topPx);
  // the smallest margins auto-detection will ever produce also clear the print edges
  const floor = PRINT_FLOOR_PERCENT;
  assert.ok((floor.left / 100) * CARD_CANVAS_W - CARD_BLEED >= CUT_SAFE, 'floor left');
  assert.ok((floor.right / 100) * CARD_CANVAS_W - CARD_BLEED >= CUT_SAFE, 'floor right');
  assert.ok((floor.top / 100 - cropTopBottomFraction / 2) * CARD_CANVAS_H - CARD_BLEED >= EDGE_SAFE, 'floor top');
  assert.ok((floor.bottom / 100 - cropTopBottomFraction / 2) * CARD_CANVAS_H - CARD_BLEED >= EDGE_SAFE, 'floor bottom');
});

test('there is no app-drawn text left in the layout: no slots, no text positions', () => {
  const layout = normalizeCardLayout({ slots: [{ side: 'front', text: 'x', x: 1, y: 1, w: 5, h: 5 }], backPrompt: 'back' });
  assert.equal('slots' in layout, false);
  assert.equal(layout.backPrompt, 'back');
  assert.equal(layout.version, 2);
});

test('default prompts use the guest fields, and the back asks for a small headshot', () => {
  for (const name of ['player_name', 'team', 'position', 'jersey_number']) {
    assert.ok(DEFAULT_CARD_PROMPT_TEXT.includes('{' + name + '}'), 'front ' + name);
    assert.ok(DEFAULT_CARD_BACK_PROMPT.includes('{' + name + '}'), 'back ' + name);
  }
  // defaults carry no margin placeholders: the margins are appended at generation time
  for (const p of [DEFAULT_CARD_PROMPT_TEXT, DEFAULT_CARD_BACK_PROMPT]) assert.equal(/safe|bottom_band/.test(p), false, p);
  assert.match(DEFAULT_CARD_BACK_PROMPT, /small round headshot/);
  assert.match(DEFAULT_CARD_BACK_PROMPT, /Image 1/);
  // both prompts tell the model what to do with the style reference image(s)
  assert.match(DEFAULT_CARD_BACK_PROMPT, /reference images are supplied, use them as the style guide/);
  assert.match(DEFAULT_CARD_PROMPT_TEXT, /reference images are supplied, follow them/);
});

test('buildCardPrompt fills guest values into BOTH prompts and injects the per-side safe area', () => {
  const values = { player_name: 'Jordan Rivera', team: 'Comets', position: 'Shortstop', jersey_number: '7' };
  const layout = { ...DEFAULT_CARD_LAYOUT, frontMargins: { top: 8, right: 11, bottom: 27, left: 12 }, backMargins: { top: 15, right: 10, bottom: 9, left: 10 } };
  const front = buildCardPrompt(DEFAULT_CARD_PROMPT_TEXT, values, layout, 'front');
  const back = buildCardPrompt(layout.backPrompt, values, layout, 'back');
  for (const prompt of [front, back]) {
    assert.ok(prompt.includes('Jordan Rivera'));
    assert.ok(prompt.includes('Shortstop'));
    assert.equal(/\{[a-z_]+\}/.test(prompt), false, prompt);
  }
  assert.match(front, /at least 8% of the image height down from the top edge, 27% of the image height up from the bottom edge, 12% of the image width in from the left edge and 11% of the image width in from the right edge/);
  assert.match(back, /at least 15% of the image height down from the top edge, 9% of the image height up from the bottom edge, 10% of the image width in from the left edge and 10% of the image width in from the right edge/);
  assert.equal(front.match(/SAFE AREA/g)?.length, 1);
  assert.equal(back.match(/SAFE AREA/g)?.length, 1);
  assert.ok(front.endsWith('\n\n' + safeAreaNote(layout.frontMargins)));
  assert.ok(back.endsWith('\n\n' + safeAreaNote(layout.backMargins)));
  assert.doesNotMatch(front, /15% of the image height down/);
  assert.ok(back.includes('#7'));
  assert.ok(front.includes('"Jordan Rivera"'));
});

test('the safe-area paragraph is appended once at the end, with each side\'s own margins, and margins are clamped', () => {
  const layout = { frontMargins: { top: 12, right: 9, bottom: 20, left: 8 }, backMargins: { top: 1, right: 99, bottom: 10, left: 10 } };
  const front = buildCardPrompt('A card for {player_name}.', { player_name: 'Sam' }, layout, 'front');
  assert.equal(front, 'A card for Sam.\n\n' + safeAreaNote(layout.frontMargins));
  const back = buildCardPrompt('Back card.', {}, layout, 'back');
  assert.ok(back.startsWith('Back card.\n\nSAFE AREA:'));
  assert.match(back, /at least 4% of the image height down from the top edge/); // clamped from 1
  assert.match(back, /40% of the image width in from the right edge/); // clamped from 99
  assert.equal(appendedSafeArea(layout, 'back'), safeAreaNote(layout.backMargins));
  assert.equal(buildCardPrompt('', {}, layout, 'front'), safeAreaNote(layout.frontMargins));
});

test('old margin placeholders inside a prompt are removed so the instruction is not duplicated', () => {
  const layout = { frontMargins: { top: 8, right: 11, bottom: 27, left: 12 }, backMargins: { top: 15, right: 10, bottom: 9, left: 10 } };
  const oldFront = 'Card for {player_name}.  SAFE AREA: keep content at least {safe_margin} away. {bottom_band_note}Do not draw a frame.';
  const out = buildCardPrompt(oldFront, { player_name: 'Sam' }, layout, 'front');
  assert.equal(/\{(safe_area_note|safe_margin|safe_top|safe_right|safe_bottom|safe_left|bottom_band_note)\}/.test(out), false);
  assert.ok(out.startsWith('Card for Sam. SAFE AREA: keep content at least away. Do not draw a frame.\n\n'), out);
  assert.equal(out.match(/SAFE AREA: a card frame covers/g)?.length, 1);
  assert.ok(out.endsWith(safeAreaNote(layout.frontMargins)));
  assert.equal(stripOldSafePlaceholders('Line one {safe_area_note}\n\n\n\nLine {safe_top} two {safe_left} .'), 'Line one\n\nLine two.');
  const v2Default = 'Art. {safe_area_note} Do not draw a card border or frame of your own.';
  assert.equal(stripOldSafePlaceholders(v2Default), 'Art. Do not draw a card border or frame of your own.');
  // guest answers are never re-scanned for placeholders
  assert.ok(buildCardPrompt('Name: {player_name}', { player_name: '{safe_margin}' }, layout, 'front').startsWith('Name: {safe_margin}'));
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
  assert.deepEqual(layout.frontMargins, { top: 10, right: 10, bottom: 10, left: 10 });
  assert.equal(layout.frontMarginsSource, 'default');
  const changed = setCardLayout(fields, { ...layout, backPrompt: 'My back {player_name}', frontMargins: { top: 11, right: 12, bottom: 25, left: 13 }, frontMarginsSource: 'detected', backMargins: { top: 20, right: 10, bottom: 10, left: 10 }, backMarginsSource: 'manual', frontOverlayUrl: 'https://x/front.png', backTemplateUrl: 'https://x/back.png' });
  assert.equal(changed.filter(isCardLayoutField).length, 1);
  assert.equal(withoutCardLayout(changed).length, fields.length - 1);
  const back = getCardLayout(JSON.parse(JSON.stringify(changed)));
  assert.equal(back.backPrompt, 'My back {player_name}');
  assert.deepEqual(back.frontMargins, { top: 11, right: 12, bottom: 25, left: 13 });
  assert.equal(back.frontMarginsSource, 'detected');
  assert.deepEqual(back.backMargins, { top: 20, right: 10, bottom: 10, left: 10 });
  assert.equal(back.backMarginsSource, 'manual');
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
  assert.deepEqual(layout.frontMargins, { top: 10, right: 10, bottom: 10, left: 10 });
  assert.equal(layout.frontMarginsSource, 'default');
});

test('layouts saved with one margin and a bottom band map onto the per-side margins', () => {
  const old = { version: 2, frontOverlayUrl: 'https://x/f.png', backTemplateUrl: 'https://x/b.png', safeMarginPercent: 9, frontBottomBandPercent: 10, backPrompt: 'b' };
  const layout = normalizeCardLayout(old);
  assert.deepEqual(layout.frontMargins, { top: 9, right: 9, bottom: 19, left: 9 });
  assert.deepEqual(layout.backMargins, { top: 9, right: 9, bottom: 9, left: 9 });
  assert.equal(layout.frontMarginsSource, 'legacy');
  assert.equal(layout.backMarginsSource, 'legacy');
  // out-of-range old values are clamped like before
  assert.deepEqual(normalizeCardLayout({ safeMarginPercent: 99, frontBottomBandPercent: 99 }).frontMargins, { top: 20, right: 20, bottom: 40, left: 20 });
  // new values win over old ones; unlabelled saved margins count as set by hand
  const mixed = normalizeCardLayout({ ...old, frontMargins: { top: 6, right: 7, bottom: 8, left: 9 } });
  assert.deepEqual(mixed.frontMargins, { top: 6, right: 7, bottom: 8, left: 9 });
  assert.equal(mixed.frontMarginsSource, 'manual');
  assert.equal(mixed.backMarginsSource, 'legacy');
  // a saved layout survives a JSON round trip unchanged
  assert.deepEqual(normalizeCardLayout(JSON.parse(JSON.stringify(mixed))), mixed);
});
