// Pixel checks for the card composer. Needs a canvas in Node (@napi-rs/canvas), which the app does not depend on,
// so this file is NOT part of `npm test`. Run it from a folder that has @napi-rs/canvas installed, e.g.:
//   cd /workspace/trading-card-plan/render-tools && node --experimental-strip-types --test ../FF-Photo-Booth/services/cardComposer.test.ts
// (Node resolves the package from the current folder.)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
const { createCanvas } = createRequire(process.cwd() + '/package.json')('@napi-rs/canvas');
import { CARD_BLEED, CARD_CANVAS_H, CARD_CANVAS_W, CARD_H, CARD_W, DEFAULT_CARD_LAYOUT, artFitInTrim } from '../lib/cardLayout.ts';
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
