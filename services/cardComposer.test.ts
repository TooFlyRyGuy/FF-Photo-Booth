// Pixel checks for the card composer. Needs a canvas in Node (@napi-rs/canvas), which the app does not depend on,
// so this file is NOT part of `npm test`. Run it from a folder that has @napi-rs/canvas installed, e.g.:
//   cd /workspace/trading-card-plan/render-tools && node --experimental-strip-types --test ../FF-Photo-Booth/services/cardComposer.test.ts
// (Node resolves the package from the current folder.)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
const { createCanvas } = createRequire(process.cwd() + '/package.json')('@napi-rs/canvas');
import {
  CARD_BLEED, CARD_CANVAS_H, CARD_CANVAS_W, CARD_H, CARD_PREVIEW_GAP, CARD_PREVIEW_H, CARD_PREVIEW_MARGIN, CARD_PREVIEW_W, CARD_W, CENTER_X, CUT_Y,
  DEFAULT_CARD_LAYOUT, SHEET_H, SHEET_W, artFitInTrim, cardSlotRect,
} from '../lib/cardLayout.ts';
import { buildTradingCard, type CardCanvasEnv } from './cardComposer.ts';

const env = { createCanvas: (w: number, h: number) => createCanvas(w, h), loadImage: async () => { throw new Error('unused'); } } as unknown as CardCanvasEnv;

/** 2:3 art with a magenta border right at its edges and lime corner squares. */
function borderedArt() {
  const w = 848, h = 1264;
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#2b6cb0';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#ff00ff';
  ctx.fillRect(0, 0, w, 14); ctx.fillRect(0, h - 14, w, 14); ctx.fillRect(0, 0, 14, h); ctx.fillRect(w - 14, 0, 14, h);
  return c;
}
const px = (canvas: { getContext(t: '2d'): any }, x: number, y: number) => Array.from(canvas.getContext('2d').getImageData(Math.round(x), Math.round(y), 1, 1).data as Uint8ClampedArray).slice(0, 3);
const isMagenta = (p: number[]) => p[0] > 220 && p[1] < 40 && p[2] > 220;
const isWhite = (p: number[]) => p[0] > 245 && p[1] > 245 && p[2] > 245;

test('guest cards without an overlay: no placeholder frame, and the whole AI border stays inside the trim', async () => {
  const art = borderedArt();
  const cards = await buildTradingCard(env, { layout: DEFAULT_CARD_LAYOUT, frontArt: art, backArt: art });
  const fit = artFitInTrim(art.width, art.height);
  for (const side of [cards.front, cards.back]) {
    // the art's own border is visible at the top and bottom of the trim and at the left/right of the fitted art
    assert.ok(isMagenta(px(side, CARD_CANVAS_W / 2, CARD_BLEED + 2)), 'top border');
    assert.ok(isMagenta(px(side, CARD_CANVAS_W / 2, CARD_BLEED + CARD_H - 3)), 'bottom border');
    assert.ok(isMagenta(px(side, fit.x + 2, CARD_CANVAS_H / 2)), 'left border');
    assert.ok(isMagenta(px(side, fit.x + fit.w - 3, CARD_CANVAS_H / 2)), 'right border');
    // the side slack and the bleed continue the border colour: no white placeholder frame anywhere
    for (const [x, y] of [[2, 2], [CARD_CANVAS_W - 3, 2], [2, CARD_CANVAS_H - 3], [CARD_CANVAS_W - 3, CARD_CANVAS_H - 3], [CARD_BLEED + 3, CARD_CANVAS_H / 2], [CARD_CANVAS_W - CARD_BLEED - 4, CARD_CANVAS_H / 2]]) {
      assert.equal(isWhite(px(side, x, y)), false, 'white at ' + x + ',' + y);
    }
    assert.ok(isMagenta(px(side, CARD_BLEED + 3, CARD_CANVAS_H / 2)), 'side slack continues the border');
  }
  // the guest preview: white only in the margin around the cards, the card corners show the art border
  assert.ok(isWhite(px(cards.preview, 5, 5)));
  assert.ok(isMagenta(px(cards.preview, 50 + 3, 50 + 3)), 'preview front corner');
});

test('the placeholder frame is only drawn when asked for and there is no art (admin preview)', async () => {
  const withFrame = await buildTradingCard(env, { layout: DEFAULT_CARD_LAYOUT, placeholderFrame: true });
  assert.ok(isWhite(px(withFrame.front, CARD_BLEED + 3, CARD_CANVAS_H / 2)), 'placeholder border colour');
  const without = await buildTradingCard(env, { layout: DEFAULT_CARD_LAYOUT });
  assert.equal(isWhite(px(without.front, CARD_BLEED + 3, CARD_CANVAS_H / 2)), false);
  // even when asked for, real art is never covered by the placeholder
  const art = borderedArt();
  const real = await buildTradingCard(env, { layout: DEFAULT_CARD_LAYOUT, frontArt: art, backArt: art, placeholderFrame: true });
  assert.ok(isMagenta(px(real.front, CARD_BLEED + 3, CARD_CANVAS_H / 2)));
});

test('an uploaded overlay is still drawn on top of the art', async () => {
  const overlay = createCanvas(CARD_CANVAS_W, CARD_CANVAS_H);
  const octx = overlay.getContext('2d');
  octx.fillStyle = '#00ff00';
  octx.fillRect(0, 0, CARD_CANVAS_W, 60);
  const art = borderedArt();
  const cards = await buildTradingCard(env, { layout: { ...DEFAULT_CARD_LAYOUT, frontOverlayUrl: 'overlay' }, frontArt: art, backArt: art });
  // loadImage throws for 'overlay', so nothing is drawn: art stays visible
  assert.ok(isMagenta(px(cards.front, CARD_CANVAS_W / 2, CARD_BLEED + 2)));
  const env2 = { ...env, loadImage: async () => overlay } as unknown as CardCanvasEnv;
  const withOverlay = await buildTradingCard(env2, { layout: { ...DEFAULT_CARD_LAYOUT, frontOverlayUrl: 'overlay' }, frontArt: art, backArt: art });
  const p = px(withOverlay.front, CARD_CANVAS_W / 2, 10);
  assert.ok(p[1] > 220 && p[0] < 40, 'overlay on top ' + p);
  assert.ok(isMagenta(px(withOverlay.back, CARD_CANVAS_W / 2, CARD_BLEED + 2)), 'back has no overlay');
  assert.ok(CARD_W > 0);
});

/** Solid-colour 2:3 art, so the front and the back can be told apart by one pixel. */
function solidArt(color: string) {
  const c = createCanvas(848, 1264);
  const ctx = c.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 848, 1264);
  return c;
}
const isRed = (p: number[]) => p[0] > 220 && p[1] < 40 && p[2] < 40;
const isBlue = (p: number[]) => p[0] < 40 && p[1] < 40 && p[2] > 220;

test('sheet: each 3.5x5 half holds front (left) | back (right), upright, and the bottom half repeats the top', async () => {
  const cards = await buildTradingCard(env, { layout: DEFAULT_CARD_LAYOUT, frontArt: solidArt('#ff0000'), backArt: solidArt('#0000ff') });
  assert.equal(cards.sheet.width, SHEET_W);
  assert.equal(cards.sheet.height, SHEET_H);
  for (const copy of [0, 1] as const) {
    const front = cardSlotRect(copy, 'front'), back = cardSlotRect(copy, 'back');
    // card centres and the pixels just inside the hand-cut line
    assert.ok(isRed(px(cards.sheet, front.x + CARD_W / 2, front.y + CARD_H / 2)), 'front centre ' + copy);
    assert.ok(isBlue(px(cards.sheet, back.x + CARD_W / 2, back.y + CARD_H / 2)), 'back centre ' + copy);
    assert.ok(isRed(px(cards.sheet, CENTER_X - 2, front.y + CARD_H / 2)), 'front touches the hand cut ' + copy);
    assert.ok(isBlue(px(cards.sheet, CENTER_X + 1, back.y + CARD_H / 2)), 'back touches the hand cut ' + copy);
    // outer overscan is covered by the bleed (no white strip)
    assert.ok(isRed(px(cards.sheet, 2, front.y + CARD_H / 2)), 'left overscan ' + copy);
    assert.ok(isBlue(px(cards.sheet, SHEET_W - 3, back.y + CARD_H / 2)), 'right overscan ' + copy);
  }
  // the top piece's bleed stops at the printer cut: the bottom piece starts exactly at CUT_Y
  assert.ok(isRed(px(cards.sheet, 200, CUT_Y - 1)));
  assert.ok(isRed(px(cards.sheet, 200, CUT_Y)));
  // a side of the sheet never carries the wrong card: sample the whole centre column of both cards
  for (const y of [100, 500, 1000, 1200, 1700, 2100]) {
    assert.ok(isRed(px(cards.sheet, 400, y)), 'left column ' + y);
    assert.ok(isBlue(px(cards.sheet, 1150, y)), 'right column ' + y);
  }
});

test('guest preview is ONE card (front | back), not the two-copy sheet', async () => {
  const cards = await buildTradingCard(env, { layout: DEFAULT_CARD_LAYOUT, frontArt: solidArt('#ff0000'), backArt: solidArt('#0000ff') });
  assert.equal(cards.preview.width, CARD_PREVIEW_W);
  assert.equal(cards.preview.height, CARD_PREVIEW_H);
  assert.notEqual(cards.preview.width, cards.sheet.width);
  assert.notEqual(cards.preview.height, cards.sheet.height);
  const midY = CARD_PREVIEW_MARGIN + CARD_H / 2;
  assert.ok(isRed(px(cards.preview, CARD_PREVIEW_MARGIN + CARD_W / 2, midY)), 'front on the left');
  assert.ok(isBlue(px(cards.preview, CARD_PREVIEW_MARGIN + CARD_W + CARD_PREVIEW_GAP + CARD_W / 2, midY)), 'back on the right');
  assert.ok(isWhite(px(cards.preview, CARD_PREVIEW_MARGIN + CARD_W + CARD_PREVIEW_GAP / 2, midY)), 'gap between the sides is background');
  assert.ok(isWhite(px(cards.preview, 10, 10)), 'margin is background');
  // exactly one red region and one blue region across the width: nothing repeated below or beside
  const row = (y: number) => Array.from({ length: CARD_PREVIEW_W }, (_, x) => px(cards.preview, x, y));
  const count = (cells: number[][], pred: (p: number[]) => boolean) => cells.filter(pred).length;
  assert.equal(count(row(midY), isRed), CARD_W);
  assert.equal(count(row(midY), isBlue), CARD_W);
  const col = Array.from({ length: CARD_PREVIEW_H }, (_, y) => px(cards.preview, CARD_PREVIEW_MARGIN + CARD_W / 2, y));
  assert.equal(count(col, isRed), CARD_H);
});
