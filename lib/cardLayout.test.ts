import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CARD_BLEED, CARD_CANVAS_H, CARD_CANVAS_W, CARD_COPIES_PER_SHEET, CARD_H, CARD_SAFE_INSET, CARD_SAFE_RECT, CARD_W, CENTER_X, CUT_Y,
  CARD_SHEET_4X6_FOLD_Y, CARD_SHEET_4X6_H, CARD_SHEET_4X6_ROTATION, CARD_SHEET_4X6_STRIP_W, CARD_SHEET_4X6_W,
  DEFAULT_CARD_BACK_PROMPT, DEFAULT_CARD_LAYOUT, DEFAULT_CARD_PROMPT_TEXT, PAPER_H, PAPER_W, PAPER_X, PAPER_Y,
  SHEET_H, SHEET_W,
  appendedSafeArea, card4x6CanvasOrigin, safeAreaNote, stripOldSafePlaceholders,
  artFitInTrim,
  buildCardPrompt, cardCreditCost, cardCanvasOrigin, cardCropInfo, cardPointToSheet, cardSlotRect, cardValuesFromAnswers,
  clampFieldAnswer, coverCrop, creditMultiplierForModes, cutEdgeForSide, defaultCardFields, getCardLayout,
  isCardLayoutField, normalizeCardLayout, pieceRect, sanitizeCardText, setCardLayout, slotClip, withoutCardLayout,
} from './cardLayout.ts';
import { PRINT_FLOOR_PERCENT } from './cardSafeArea.ts';
import { isGuestVisibleField, substitutePromptVariables } from './promptVariables.ts';
import { promptNeedsGuestInput } from './kioskPromptFlow.ts';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, a + ' != ' + b);

test('sheet geometry matches the DNP 5x7 print area and puts the printer cut in the middle of the paper', () => {
  assert.equal(SHEET_W, 1548);
  assert.equal(SHEET_H, 2138);
  assert.equal(PAPER_X, 24);
  assert.equal(PAPER_Y, 19);
  assert.equal(PAPER_W, 1500);
  assert.equal(PAPER_H, 2100);
  assert.equal(CUT_Y, 1069);
  assert.equal(CUT_Y - PAPER_Y, PAPER_Y + PAPER_H - CUT_Y); // equal halves
  assert.deepEqual(pieceRect(0), { x: 24, y: 19, w: 1500, h: 1050 });
  assert.deepEqual(pieceRect(1), { x: 24, y: 1069, w: 1500, h: 1050 });
});

test('a card is a real 2.5 x 3.5 in trading card at 300 dpi, with 24 px bleed on the canvas', () => {
  assert.equal(CARD_W, 2.5 * 300);
  assert.equal(CARD_H, 3.5 * 300);
  assert.equal(CARD_BLEED, 24);
  assert.equal(CARD_CANVAS_W, 798);
  assert.equal(CARD_CANVAS_H, 1098);
  assert.equal(CARD_W * 2, PAPER_W); // front + back fill the 3.5x5 piece exactly
  assert.equal(CARD_H, PAPER_H / 2); // and one card is as tall as the piece
  assert.equal(CARD_COPIES_PER_SHEET, 2);
  assert.equal(CENTER_X, SHEET_W / 2); // the hand cut is the middle of the sheet
});

test('each 3.5x5 piece holds one card: front on the left, back on the right, upright; the bottom piece repeats the top', () => {
  assert.deepEqual(cardSlotRect(0, 'front'), { x: 24, y: 19, w: 750, h: 1050 });
  assert.deepEqual(cardSlotRect(0, 'back'), { x: 774, y: 19, w: 750, h: 1050 });
  assert.deepEqual(cardSlotRect(1, 'front'), { x: 24, y: 1069, w: 750, h: 1050 });
  assert.deepEqual(cardSlotRect(1, 'back'), { x: 774, y: 1069, w: 750, h: 1050 });
  for (const side of ['front', 'back'] as const) {
    // the same card in the same place, one piece lower
    const top = cardSlotRect(0, side), bottom = cardSlotRect(1, side);
    assert.equal(bottom.x, top.x);
    assert.equal(bottom.y - top.y, CUT_Y - PAPER_Y);
    assert.deepEqual(cardPointToSheet(0, side, 0, 0), { x: top.x, y: top.y });
    assert.deepEqual(cardPointToSheet(1, side, CARD_W, CARD_H), { x: bottom.x + CARD_W, y: bottom.y + CARD_H });
  }
  // cards touch on the hand-trim line and the piece boundary is the printer cut
  assert.equal(cardSlotRect(0, 'front').x + CARD_W, CENTER_X);
  assert.equal(cardSlotRect(0, 'back').x, CENTER_X);
  assert.equal(cutEdgeForSide('front'), 'right');
  assert.equal(cutEdgeForSide('back'), 'left');
  assert.equal(cardSlotRect(0, 'front').y + CARD_H, CUT_Y);
  assert.equal(cardSlotRect(1, 'front').y, CUT_Y);
  assert.equal(cardSlotRect(1, 'back').y + CARD_H, PAPER_Y + PAPER_H);
});

test('card canvases (bleed included) start one bleed outside their trim, and their clip never crosses a cut line', () => {
  for (const copy of [0, 1] as const) {
    for (const side of ['front', 'back'] as const) {
      const slot = cardSlotRect(copy, side);
      const origin = cardCanvasOrigin(copy, side);
      assert.deepEqual(origin, { x: slot.x - CARD_BLEED, y: slot.y - CARD_BLEED });
      const clip = slotClip(copy, side);
      // the whole trim is inside the clip
      assert.ok(slot.x >= clip.x && slot.x + slot.w <= clip.x + clip.w && slot.y >= clip.y && slot.y + slot.h <= clip.y + clip.h, copy + side);
      // the clip stops exactly at the hand cut and the printer cut
      if (side === 'front') assert.equal(clip.x + clip.w, CENTER_X); else assert.equal(clip.x, CENTER_X);
      if (copy === 0) assert.equal(clip.y + clip.h, CUT_Y); else assert.equal(clip.y, CUT_Y);
      // outer sides reach the sheet edge, so the bleed covers the overscan
      if (side === 'front') assert.equal(clip.x, 0); else assert.equal(clip.x + clip.w, SHEET_W);
      if (copy === 0) assert.equal(clip.y, 0); else assert.equal(clip.y + clip.h, SHEET_H);
    }
  }
  // left/right bleed exactly covers the 24 px overscan on the sheet edges
  assert.equal(cardCanvasOrigin(0, 'front').x, 0);
  assert.equal(cardCanvasOrigin(0, 'back').x + CARD_CANVAS_W, SHEET_W);
});

test('Print Assistant split (FF-Print-Station TradingCards.Split: page(x,y) = sheet(1547 - y, bandTop + x)) keeps each front|back pair together and identical on both pages', () => {
  const PAGE_W = 1088, PAGE_H = 1548, BAND_H = PAGE_W;
  const bandTop = (copy: 0 | 1) => (copy === 0 ? 0 : SHEET_H - BAND_H);
  // inverse of the page transform: where does a sheet point land on the page of its half?
  const toPage = (copy: 0 | 1, p: { x: number; y: number }) => ({ x: p.y - bandTop(copy), y: SHEET_W - 1 - p.x });
  const corners = (copy: 0 | 1, side: 'front' | 'back') => {
    const pts = [[0, 0], [CARD_W - 1, 0], [0, CARD_H - 1], [CARD_W - 1, CARD_H - 1]].map(([x, y]) => toPage(copy, cardPointToSheet(copy, side, x, y)));
    return { minX: Math.min(...pts.map(p => p.x)), maxX: Math.max(...pts.map(p => p.x)), minY: Math.min(...pts.map(p => p.y)), maxY: Math.max(...pts.map(p => p.y)) };
  };
  for (const copy of [0, 1] as const) {
    for (const side of ['front', 'back'] as const) {
      const c = corners(copy, side);
      assert.ok(c.minX >= 0 && c.maxX < PAGE_W && c.minY >= 0 && c.maxY < PAGE_H, copy + side + ' inside the page');
    }
    // the card sits on the paper: 19 px page margin each side (paper 1050 wide centred in 1088), 750 tall each
    const f = corners(copy, 'front'), b = corners(copy, 'back');
    assert.equal(f.minX, 19); assert.equal(f.maxX, 19 + CARD_H - 1);
    assert.equal(b.minX, 19); assert.equal(b.maxX, 19 + CARD_H - 1);
    assert.equal(f.maxY - f.minY + 1, CARD_W);
    assert.equal(b.maxY - b.minY + 1, CARD_W);
    // front|back stay a pair on one page: the back is the upper 750 rows, the front the lower 750, touching at the hand cut
    assert.equal(b.maxY + 1, f.minY);
  }
  // both pages are the same picture (the split does not mix up front and back between pages)
  for (const side of ['front', 'back'] as const) {
    assert.deepEqual(corners(0, side), corners(1, side));
  }
});

test('guide safe rect keeps 0.125 in from every card edge, the hand-trim line included', () => {
  assert.equal(CARD_SAFE_INSET, 38);
  assert.deepEqual(CARD_SAFE_RECT, { x: 38, y: 38, w: 674, h: 974 });
  for (const side of ['front', 'back'] as const) {
    for (const x of [CARD_SAFE_RECT.x, CARD_SAFE_RECT.x + CARD_SAFE_RECT.w]) {
      const p = cardPointToSheet(0, side, x, 200);
      assert.ok(Math.abs(p.x - CENTER_X) >= CARD_SAFE_INSET, side + ' ' + x);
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

test('coverCrop centres a 2:3 AI image into the card canvas without distortion', () => {
  const c = coverCrop(1696, 2528, CARD_CANVAS_W, CARD_CANVAS_H);
  near(c.sw / c.sh, CARD_CANVAS_W / CARD_CANVAS_H);
  near(c.sx, 0);
  assert.ok(c.sy > 0);
  near(c.sy * 2 + c.sh, 2528);
  assert.deepEqual(coverCrop(2000, 1000, 1000, 1000), { sx: 500, sy: 0, sw: 1000, sh: 1000 });
});

test('the default and the smallest detected safe margins keep AI content at least 0.125 in inside the trim', () => {
  // The whole 2:3 AI image is fitted inside the trim (artFitInTrim), so a margin of m% of the AI image sits
  // (fit offset in trim) + m% of the fitted size from the trim edge.
  const fit = artFitInTrim(848, 1264);
  const sidePx = (pct: number) => (fit.x - CARD_BLEED) + (pct / 100) * fit.w;
  const vertPx = (pct: number) => (fit.y - CARD_BLEED) + (pct / 100) * fit.h;
  for (const m of [DEFAULT_CARD_LAYOUT.frontMargins, DEFAULT_CARD_LAYOUT.backMargins, PRINT_FLOOR_PERCENT]) {
    assert.ok(sidePx(m.left) >= CARD_SAFE_INSET, 'left ' + sidePx(m.left));
    assert.ok(sidePx(m.right) >= CARD_SAFE_INSET, 'right ' + sidePx(m.right));
    assert.ok(vertPx(m.top) >= CARD_SAFE_INSET, 'top ' + vertPx(m.top));
    assert.ok(vertPx(m.bottom) >= CARD_SAFE_INSET, 'bottom ' + vertPx(m.bottom));
  }
  assert.ok(cardCropInfo(848, 1264).cropTopBottomFraction < 0.1); // worst-case cover crop figure only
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

test('the 4x6 sheet is the DNP 3.6x5 print area: one rotated front|back strip flush left, fold in the middle', () => {
  assert.equal(CARD_SHEET_4X6_W, 3.6 * 300); // 1080 px, the driver's 3.6 in width at 300 dpi
  assert.equal(CARD_SHEET_4X6_H, 5 * 300);   // 1500 px, the 5 in length
  assert.equal(CARD_SHEET_4X6_FOLD_Y, 750);  // back above the fold, front below it
  assert.equal(CARD_SHEET_4X6_STRIP_W, PAPER_H / 2); // 1050 = the trimmed card strip; 30 px white stays on the right
  assert.equal(CARD_SHEET_4X6_ROTATION, -Math.PI / 2);
  // the bleed sits outside the sheet on the left and through the trim line at the right
  assert.deepEqual(card4x6CanvasOrigin('front'), { x: -CARD_BLEED, y: CARD_SHEET_4X6_H + CARD_BLEED });
  assert.deepEqual(card4x6CanvasOrigin('back'), { x: -CARD_BLEED, y: CARD_SHEET_4X6_H - PAPER_W / 2 + CARD_BLEED });
});

test('a 4x6 sheet places both card trims in x 0..1050, the front below the fold and the back above it', () => {
  // Placement is translate(origin) -> rotate(-90deg) -> drawImage(card, 0, 0):
  // a canvas point (x, y) lands at (y + ox, -x + oy) on the sheet.
  const toSheet = (side: 'front' | 'back', x: number, y: number) => {
    const o = card4x6CanvasOrigin(side);
    return { x: y + o.x, y: -x + o.y };
  };
  for (const side of ['front', 'back'] as const) {
    // the card trim (canvas 24..774 x 24..1074) is flush left and 1050 wide
    const tl = toSheet(side, CARD_BLEED, CARD_BLEED);
    const br = toSheet(side, CARD_BLEED + CARD_W, CARD_BLEED + CARD_H);
    assert.equal(tl.x, 0, side + ' trim starts at the left edge (nothing to trim there)');
    assert.equal(br.x, CARD_SHEET_4X6_STRIP_W, side + ' trim ends where the 1 in blank strip begins');
    assert.equal(br.x, CARD_SHEET_4X6_W - 30);
    if (side === 'front') {
      assert.equal(Math.min(tl.y, br.y), CARD_SHEET_4X6_FOLD_Y);
      assert.equal(Math.max(tl.y, br.y), CARD_SHEET_4X6_H);
    } else {
      assert.equal(Math.min(tl.y, br.y), 0);
      assert.equal(Math.max(tl.y, br.y), CARD_SHEET_4X6_FOLD_Y);
    }
    // the bleed reaches past every trim edge, so the sheet carries no unprinted card pixel
    const bleedTL = toSheet(side, 0, 0);
    const bleedBR = toSheet(side, CARD_CANVAS_W, CARD_CANVAS_H);
    assert.ok(bleedTL.x <= 0 && bleedBR.x >= CARD_SHEET_4X6_STRIP_W, side + ' horizontal bleed');
    assert.ok(Math.min(bleedTL.y, bleedBR.y) <= (side === 'front' ? CARD_SHEET_4X6_FOLD_Y : 0) && Math.max(bleedTL.y, bleedBR.y) >= (side === 'front' ? CARD_SHEET_4X6_H : CARD_SHEET_4X6_FOLD_Y), side + ' vertical bleed');
  }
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
