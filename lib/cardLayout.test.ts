import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CARD_BLEED, CARD_CANVAS_H, CARD_CANVAS_W, CARD_H, CARD_SAFE_RECT, CARD_W, CUT_SAFE, CUT_Y, EDGE_SAFE,
  DEFAULT_CARD_LAYOUT, PAPER_H, PAPER_W, PAPER_X, PAPER_Y, SAMPLE_CARD_VALUES, SHEET_H, SHEET_W,
  cardPointToSheet, cardValuesFromAnswers, clampFieldAnswer, coverCrop, cutEdgeForSide, defaultCardFields,
  fitTextToBox, getCardLayout, halfClip, halfRect, isCardLayoutField, normalizeCardLayout, renderSlotText,
  safeZoneIssues, sanitizeCardText, setCardLayout, sheetTransform, slotPlaceholders, withoutCardLayout,
} from './cardLayout.ts';
import { isGuestVisibleField } from './promptVariables.ts';
import { promptNeedsGuestInput } from './kioskPromptFlow.ts';

// Fake monospace measurer: every character is 0.5em wide.
const mono = (text: string, size: number) => Array.from(text).length * size * 0.5;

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
  // each half is exactly a 3.5x5 card turned sideways
  assert.deepEqual(halfRect('front'), { x: 24, y: 19, w: CARD_H, h: CARD_W });
  assert.deepEqual(halfRect('back'), { x: 24, y: 1069, w: CARD_H, h: CARD_W });
  assert.equal(PAPER_W, CARD_H);
  assert.equal(CARD_CANVAS_W, CARD_W + 2 * CARD_BLEED);
  assert.equal(CARD_CANVAS_H, CARD_H + 2 * CARD_BLEED);
});

test('both cards rotate 90 degrees clockwise the same way: card top faces the right side of the sheet', () => {
  for (const side of ['front', 'back'] as const) {
    const half = halfRect(side);
    assert.deepEqual(cardPointToSheet(side, 0, 0), { x: half.x + half.w, y: half.y }); // top-left -> top-right
    assert.deepEqual(cardPointToSheet(side, 0, CARD_H), { x: half.x, y: half.y }); // bottom-left -> top-left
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
    // with bleed the card canvas covers the whole sheet width and its half up to the cut line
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
  // clips meet exactly at the cut so neither side paints over the other
  assert.equal(halfClip('front').y + halfClip('front').h, CUT_Y);
  assert.equal(halfClip('back').y, CUT_Y);
  assert.equal(halfClip('back').y + halfClip('back').h, SHEET_H);
});

test('safe rect keeps 0.25in from the cut line and 0.125in from the paper edges', () => {
  assert.equal(CUT_SAFE, 75);
  assert.equal(EDGE_SAFE, 38);
  assert.deepEqual(CARD_SAFE_RECT, { x: 75, y: 38, w: 900, h: 1424 });
  // on the sheet, nothing in the safe rect gets closer than 75 px to the cut
  for (const side of ['front', 'back'] as const) {
    for (const x of [CARD_SAFE_RECT.x, CARD_SAFE_RECT.x + CARD_SAFE_RECT.w]) {
      const p = cardPointToSheet(side, x, 200);
      assert.ok(Math.abs(p.y - CUT_Y) >= CUT_SAFE, side + ' ' + x);
    }
  }
});

test('default layout keeps every text slot inside the safe area', () => {
  assert.deepEqual(safeZoneIssues(DEFAULT_CARD_LAYOUT), []);
});

test('safeZoneIssues flags slots too close to the cut line or edges', () => {
  const layout = normalizeCardLayout({
    slots: [
      { id: 'near-cut', side: 'front', text: 'x', x: 100, y: 100, w: 920, h: 50 },
      { id: 'near-top', side: 'back', text: 'x', x: 100, y: 10, w: 100, h: 50 },
      { id: 'ok', side: 'back', text: 'x', x: 100, y: 100, w: 100, h: 50 },
    ],
  });
  const issues = safeZoneIssues(layout);
  assert.deepEqual(issues.map(i => i.slotId), ['near-cut', 'near-top']);
  assert.match(issues[0].message, /right edge is 45 px/);
  assert.match(issues[1].message, /top is 28 px/);
});

test('coverCrop centres a 2:3 AI image into the 7:10 card without distortion', () => {
  const c = coverCrop(1696, 2528, CARD_CANVAS_W, CARD_CANVAS_H);
  near(c.sw / c.sh, CARD_CANVAS_W / CARD_CANVAS_H);
  near(c.sx, 0);
  assert.ok(c.sy > 0);
  near(c.sy * 2 + c.sh, 2528);
  const wide = coverCrop(2000, 1000, 1000, 1000);
  assert.deepEqual(wide, { sx: 500, sy: 0, sw: 1000, sh: 1000 });
});

test('fitTextToBox keeps the biggest size that fits on one line', () => {
  const r = fitTextToBox({ text: 'Jordan Rivera', width: 860, height: 104, maxFontSize: 96, minFontSize: 40, maxLines: 1, measure: mono });
  assert.equal(r.truncated, false);
  assert.deepEqual(r.lines, ['Jordan Rivera']);
  assert.ok(mono('Jordan Rivera', r.fontSize) <= 860);
  assert.equal(r.fontSize, 92); // 96 is too tall for 104 px at 1.12 line height
});

test('fitTextToBox shrinks long names until they fit', () => {
  const name = 'Maximiliano Fitzgerald-Montgomery';
  const r = fitTextToBox({ text: name, width: 860, height: 104, maxFontSize: 96, minFontSize: 40, maxLines: 1, measure: mono });
  assert.equal(r.truncated, false);
  assert.equal(r.lines[0], name);
  assert.ok(mono(name, r.fontSize) <= 860);
  assert.ok(r.fontSize < 96 && r.fontSize >= 40);
});

test('fitTextToBox wraps a paragraph within maxLines and the box height', () => {
  const r = fitTextToBox({ text: SAMPLE_CARD_VALUES.blurb, width: 810, height: 560, maxFontSize: 54, minFontSize: 28, maxLines: 9, measure: mono });
  assert.equal(r.truncated, false);
  assert.ok(r.lines.length > 1 && r.lines.length <= 9);
  assert.ok(r.lines.length * r.lineHeightPx <= 560.5);
  for (const line of r.lines) assert.ok(mono(line, r.fontSize) <= 810);
  assert.equal(r.lines.join(' '), sanitizeCardText(SAMPLE_CARD_VALUES.blurb));
});

test('fitTextToBox ellipsizes when even the minimum size cannot fit, and breaks giant words', () => {
  const r = fitTextToBox({ text: 'word '.repeat(80), width: 200, height: 60, maxFontSize: 40, minFontSize: 20, maxLines: 2, measure: mono });
  assert.equal(r.truncated, true);
  assert.equal(r.fontSize, 20);
  assert.ok(r.lines.length <= 2);
  assert.ok(r.lines[r.lines.length - 1].endsWith('…'));
  for (const line of r.lines) assert.ok(mono(line, 20) <= 200);
  const giant = fitTextToBox({ text: 'Supercalifragilisticexpialidocious', width: 100, height: 30, maxFontSize: 20, minFontSize: 20, maxLines: 1, measure: mono });
  assert.equal(giant.truncated, true);
  assert.ok(mono(giant.lines[0], 20) <= 100);
});

test('fitTextToBox returns no lines for empty text', () => {
  assert.deepEqual(fitTextToBox({ text: '   ', width: 100, height: 50, maxFontSize: 30, minFontSize: 10, measure: mono }).lines, []);
});

test('renderSlotText fills placeholders and cleans up after blanks', () => {
  const v = { team: 'Comets', position: 'Shortstop', jersey_number: '7' };
  assert.equal(renderSlotText('{team} • {position}', v), 'Comets • Shortstop');
  assert.equal(renderSlotText('#{jersey_number}', v), '#7');
  assert.equal(renderSlotText('#{jersey_number}', {}), '');
  assert.equal(renderSlotText('{team} • {position}', { position: 'Catcher' }), 'Catcher');
  assert.equal(renderSlotText('{team} • {position}', { team: 'Comets' }), 'Comets');
  assert.equal(renderSlotText('#{jersey_number} • {position}', { position: 'Pitcher' }), 'Pitcher');
  assert.equal(renderSlotText('{a} • {b} • {c}', { a: 'A', c: 'C' }), 'A • C');
  assert.equal(renderSlotText('Scouting Report', {}), 'Scouting Report');
  assert.equal(renderSlotText('{team}', { team: '$5 & $&' }), '$5 & $&');
});

test('sanitizeCardText strips control characters and clamps to maxLength by characters', () => {
  assert.equal(sanitizeCardText('  Jo\u0000rdan \n Rivera\u200B  '), 'Jo rdan Rivera');
  assert.equal(sanitizeCardText('ABCDEFGHIJ', 4), 'ABCD');
  assert.equal(sanitizeCardText('⚾⚾⚾⚾', 2), '⚾⚾');
  assert.equal(sanitizeCardText(null), '');
});

test('clampFieldAnswer limits what a guest can type', () => {
  assert.equal(clampFieldAnswer({ maxLength: 2 }, '123'), '12');
  assert.equal(clampFieldAnswer({}, '123'), '123');
  assert.equal(clampFieldAnswer({ maxLength: 5 }, 'ab cd'), 'ab cd');
});

test('cardValuesFromAnswers clamps each value to its field maxLength (AI blurb included)', () => {
  const fields = defaultCardFields();
  const values = cardValuesFromAnswers(fields, { player_name: 'A'.repeat(40), jersey_number: '123', blurb: 'x'.repeat(400), extra: ' hi ' });
  assert.equal(values.player_name.length, 20);
  assert.equal(values.jersey_number, '12');
  assert.equal(values.blurb.length, 180);
  assert.equal(values.extra, 'hi');
});

test('default card fields: name, team, position, number with max lengths, plus an AI blurb and the hidden layout', () => {
  const fields = defaultCardFields();
  const byName = Object.fromEntries(fields.map(f => [f.placeholder, f]));
  assert.equal(byName.player_name.maxLength, 20);
  assert.equal(byName.team.maxLength, 18);
  assert.equal(byName.position.type, 'select');
  assert.equal(byName.jersey_number.maxLength, 2);
  assert.equal(byName.blurb.aiGenerated, true);
  assert.match(byName.blurb.aiPrompt || '', /\{player_name\}/);
  assert.equal(fields.filter(isCardLayoutField).length, 1);
  // every placeholder the default layout uses is a field
  for (const name of slotPlaceholders(DEFAULT_CARD_LAYOUT)) assert.ok(byName[name], name);
});

test('the hidden layout entry is never shown to guests', () => {
  const fields = defaultCardFields();
  const visible = fields.filter(isGuestVisibleField).map(f => f.placeholder);
  assert.deepEqual(visible, ['player_name', 'team', 'position', 'jersey_number']);
  assert.equal(promptNeedsGuestInput({ id: 'p', mode: 'card', customFields: [fields[fields.length - 1]] } as never), false);
});

test('layout round-trips through custom fields and defaults fill the gaps', () => {
  const fields = defaultCardFields();
  const layout = getCardLayout(fields);
  assert.equal(layout.slots.length, DEFAULT_CARD_LAYOUT.slots.length);
  const changed = setCardLayout(fields, { ...layout, frontOverlayUrl: 'https://x/front.png', slots: layout.slots.slice(0, 2) });
  assert.equal(changed.filter(isCardLayoutField).length, 1);
  assert.equal(withoutCardLayout(changed).length, fields.length - 1);
  const back = getCardLayout(JSON.parse(JSON.stringify(changed)));
  assert.equal(back.frontOverlayUrl, 'https://x/front.png');
  assert.equal(back.slots.length, 2);
  // no layout entry -> defaults
  assert.deepEqual(getCardLayout([]).slots.map(s => s.id), DEFAULT_CARD_LAYOUT.slots.map(s => s.id));
  assert.equal(getCardLayout(null).backTemplateUrl, null);
});

test('normalizeCardLayout drops broken slots and clamps coordinates to the card', () => {
  const layout = normalizeCardLayout({
    primaryColor: '',
    slots: [
      { side: 'front', text: '{player_name}', x: -50, y: 2000, w: 5000, h: 10, maxFontSize: 30, minFontSize: 90 },
      { side: 'middle', text: 'nope' },
      'junk',
    ],
  });
  assert.equal(layout.slots.length, 1);
  const s = layout.slots[0];
  assert.equal(s.x, 0);
  assert.equal(s.y, CARD_H - 1);
  assert.equal(s.w, CARD_W);
  assert.equal(s.h, 1);
  assert.equal(s.minFontSize, 30);
  assert.equal(s.id, 'slot-1');
  assert.equal(layout.primaryColor, DEFAULT_CARD_LAYOUT.primaryColor);
});
