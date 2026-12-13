import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PRINT_FLOOR_PERCENT, clampMarginPercent, defaultSideMargins, detectSafeMargins, hasSideMargins,
  measureOverlayIntrusion, normalizeSideMargins,
} from './cardSafeArea.ts';

type Box = { x0: number; y0: number; x1: number; y1: number }; // percent of width/height, half-open

/** RGBA pixels: opaque inside any of the `fill` boxes, then transparent inside any of the `hole` boxes. */
function makeImage(w: number, h: number, fill: Box[], hole: Box[] = [], fullOpaque = false) {
  const data = new Uint8ClampedArray(w * h * 4);
  const inBox = (b: Box, x: number, y: number) => x >= (b.x0 / 100) * w && x < (b.x1 / 100) * w && y >= (b.y0 / 100) * h && y < (b.y1 / 100) * h;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const solid = (fullOpaque || fill.some(b => inBox(b, x, y))) && !hole.some(b => inBox(b, x, y));
      const i = (y * w + x) * 4;
      data[i] = 20; data[i + 1] = 40; data[i + 2] = 90; data[i + 3] = solid ? 255 : 0;
    }
  }
  return data;
}
const near = (a: number, b: number, tol = 1.2) => assert.ok(Math.abs(a - b) <= tol, a + ' vs ' + b);
const W = 220, H = 310; // about 1/4 of the 798 x 1098 overlay (the 2.5x3.5 card)

test('a top band is measured from the top edge only', () => {
  const m = measureOverlayIntrusion(makeImage(W, H, [{ x0: 0, y0: 0, x1: 100, y1: 18 }]), W, H);
  near(m.top, 18);
  assert.equal(m.bottom, 0); assert.equal(m.left, 0); assert.equal(m.right, 0);
  assert.equal(m.empty, false); assert.equal(m.opaque, false);
});

test('a bottom band (a nameplate) is measured from the bottom edge only', () => {
  const m = measureOverlayIntrusion(makeImage(W, H, [{ x0: 0, y0: 75, x1: 100, y1: 100 }]), W, H);
  near(m.bottom, 25);
  assert.equal(m.top, 0); assert.equal(m.left, 0); assert.equal(m.right, 0);
  const d = detectSafeMargins(makeImage(W, H, [{ x0: 0, y0: 75, x1: 100, y1: 100 }]), W, H);
  assert.equal(d.status, 'detected');
  assert.equal(d.margins.bottom, 27); // 25% + 2% padding
  assert.deepEqual([d.margins.top, d.margins.left, d.margins.right], [PRINT_FLOOR_PERCENT.top, PRINT_FLOOR_PERCENT.left, PRINT_FLOOR_PERCENT.right]);
});

test('a full frame with a transparent window is measured on every side, to the window', () => {
  const frame = makeImage(W, H, [{ x0: 0, y0: 0, x1: 100, y1: 100 }], [{ x0: 12, y0: 8, x1: 90, y1: 80 }]);
  const m = measureOverlayIntrusion(frame, W, H);
  near(m.left, 12); near(m.top, 8); near(m.right, 10); near(m.bottom, 20);
  const d = detectSafeMargins(frame, W, H);
  assert.deepEqual(d.margins, { top: 10, right: 12, bottom: 22, left: 14 }); // measured + 2%, none under the print floor
  assert.equal(d.status, 'detected');
});

test('a fully transparent overlay has nothing to measure and falls back to the 10% default', () => {
  const clear = makeImage(W, H, []);
  const m = measureOverlayIntrusion(clear, W, H);
  assert.equal(m.empty, true);
  const d = detectSafeMargins(clear, W, H);
  assert.equal(d.status, 'empty');
  assert.deepEqual(d.margins, defaultSideMargins());
});

test('a fully opaque image has no window, so it also falls back to the default', () => {
  const d = detectSafeMargins(makeImage(W, H, [], [], true), W, H);
  assert.equal(d.status, 'opaque');
  assert.deepEqual(d.margins, defaultSideMargins());
});

test('thin borders are lifted to the print floor; huge bands are capped', () => {
  const thin = detectSafeMargins(makeImage(W, H, [{ x0: 0, y0: 0, x1: 100, y1: 100 }], [{ x0: 1, y0: 1, x1: 99, y1: 99 }]), W, H);
  assert.deepEqual(thin.margins, PRINT_FLOOR_PERCENT);
  const huge = detectSafeMargins(makeImage(W, H, [{ x0: 0, y0: 0, x1: 100, y1: 70 }]), W, H);
  assert.equal(huge.margins.top, 40);
});

test('lettering cut out of a band, small gaps and rounded corners do not shorten the measurement', () => {
  const band = makeImage(W, H, [{ x0: 0, y0: 78, x1: 100, y1: 100 }], [
    { x0: 20, y0: 84, x1: 80, y1: 90 }, // text knocked out of the band
    { x0: 0, y0: 100, x1: 3, y1: 100 },
  ]);
  near(measureOverlayIntrusion(band, W, H).bottom, 22);
  // corner ornaments are artwork too: each edge is measured to the deepest ornament on it
  const corners = makeImage(W, H, [{ x0: 0, y0: 0, x1: 12, y1: 8 }, { x0: 88, y0: 92, x1: 100, y1: 100 }]);
  const c = measureOverlayIntrusion(corners, W, H);
  // the ornaments sit inside the top/bottom artwork, so top and bottom cover them; the sides stay clear
  near(c.top, 8); near(c.bottom, 8); assert.equal(c.left, 0); assert.equal(c.right, 0);
});

test('artwork floating away from the edge is not treated as a frame', () => {
  const m = measureOverlayIntrusion(makeImage(W, H, [{ x0: 0, y0: 30, x1: 100, y1: 40 }]), W, H);
  assert.equal(m.top, 0);
  assert.equal(m.bottom, 0);
});

test('the result does not depend on the pixel size of the overlay', () => {
  const box = [{ x0: 0, y0: 0, x1: 100, y1: 100 }];
  const hole = [{ x0: 9, y0: 6, x1: 91, y1: 84 }];
  const small = detectSafeMargins(makeImage(110, 155, box, hole), 110, 155).margins;
  const big = detectSafeMargins(makeImage(549, 774, box, hole), 549, 774).margins;
  // pixel rounding can move a side by 1%, no more
  for (const edge of ['top', 'right', 'bottom', 'left'] as const) near(small[edge], big[edge], 1);
});

test('a small flag in the top margin (30% wide, 0-12% tall, centred) sets the top margin to the flag bottom + padding', () => {
  const flag = makeImage(W, H, [{ x0: 35, y0: 0, x1: 65, y1: 12 }]);
  const d = detectSafeMargins(flag, W, H);
  assert.equal(d.status, 'detected');
  near(d.margins.top, 14, 1);
  assert.deepEqual([d.margins.right, d.margins.bottom, d.margins.left], [PRINT_FLOOR_PERCENT.right, PRINT_FLOOR_PERCENT.bottom, PRINT_FLOOR_PERCENT.left]);
});

test('small or off-centre flags and logos near an edge are measured; specks of noise are ignored', () => {
  const small = detectSafeMargins(makeImage(W, H, [{ x0: 5, y0: 1, x1: 20, y1: 11 }]), W, H);
  near(small.margins.top, 13, 1);
  assert.equal(small.margins.left, PRINT_FLOOR_PERCENT.left); // it sits within the top artwork, which the top margin covers
  const right = detectSafeMargins(makeImage(W, H, [{ x0: 80, y0: 2, x1: 97, y1: 10 }]), W, H);
  near(right.margins.top, 12, 1);
  assert.equal(right.margins.right, PRINT_FLOOR_PERCENT.right);
  // a logo on the left edge, halfway down, sets the left margin
  const leftLogo = detectSafeMargins(makeImage(W, H, [{ x0: 0, y0: 45, x1: 16, y1: 55 }]), W, H);
  near(leftLogo.margins.left, 18, 1);
  assert.equal(leftLogo.margins.top, PRINT_FLOOR_PERCENT.top);
  const inset = detectSafeMargins(makeImage(W, H, [{ x0: 40, y0: 4, x1: 60, y1: 14 }]), W, H);
  near(inset.margins.top, 16, 1);
  const bottomLogo = detectSafeMargins(makeImage(W, H, [{ x0: 42, y0: 86, x1: 58, y1: 97 }]), W, H);
  near(bottomLogo.margins.bottom, 16, 1);
  // a couple of stray pixels do not count as artwork
  const noise = makeImage(W, H, [{ x0: 50, y0: 15, x1: 50.5, y1: 15.5 }]);
  const n = detectSafeMargins(noise, W, H);
  assert.deepEqual([n.margins.top, n.margins.bottom], [PRINT_FLOOR_PERCENT.top, PRINT_FLOOR_PERCENT.bottom]);
  // faint anti-aliased art (alpha 64) still counts
  const faint = makeImage(W, H, [{ x0: 35, y0: 0, x1: 65, y1: 12 }]);
  for (let i = 3; i < faint.length; i += 4) if (faint[i] > 0) faint[i] = 64;
  near(detectSafeMargins(faint, W, H).margins.top, 14, 1);
});

test('bad input does not throw', () => {
  assert.equal(measureOverlayIntrusion(new Uint8ClampedArray(0), 0, 0).empty, true);
  assert.equal(measureOverlayIntrusion(new Uint8ClampedArray(8), 100, 100).empty, true);
});

test('side margins are clamped to 4-40 whole percents and old values fall back', () => {
  assert.equal(clampMarginPercent(1), 4);
  assert.equal(clampMarginPercent(99), 40);
  assert.equal(clampMarginPercent(12.6), 13);
  assert.equal(clampMarginPercent('x'), 10);
  assert.deepEqual(normalizeSideMargins({ top: 'a', right: 2, bottom: 50, left: 15 }), { top: 10, right: 4, bottom: 40, left: 15 });
  assert.equal(hasSideMargins({ top: 1, right: 2, bottom: 3, left: 4 }), true);
  assert.equal(hasSideMargins({ top: 1 }), false);
  assert.equal(hasSideMargins(null), false);
});
