// Trading card mode: work out how far from each edge the AI must keep text and faces, by looking at the
// transparency of the overlay PNG (the frame that will be drawn on top of the AI art).
// Pure functions on RGBA pixel data (no DOM, no app imports), so they run under node --test.

/** Distances in percent: top/bottom of the image HEIGHT, left/right of the image WIDTH. */
export interface SideMargins { top: number; right: number; bottom: number; left: number }

export type MarginSource = 'default' | 'legacy' | 'detected' | 'manual';

export const MIN_SAFE_MARGIN_PERCENT = 4;
export const MAX_SAFE_MARGIN_PERCENT = 40;
export const DEFAULT_SAFE_MARGIN_PERCENT = 10;
/** Added on top of the measured artwork so text never touches the frame. */
export const SAFE_PADDING_PERCENT = 2;
/**
 * Detected margins never go below what the print itself needs: the 0.25 in cut margin plus the 24 px bleed on the
 * long edges (left/right of the card), and the 0.125 in paper edge plus bleed plus the 2:3 to 7:10 crop on the short edges.
 */
export const PRINT_FLOOR_PERCENT: SideMargins = { top: 7, right: 10, bottom: 7, left: 10 };

export const defaultSideMargins = (): SideMargins => ({
  top: DEFAULT_SAFE_MARGIN_PERCENT, right: DEFAULT_SAFE_MARGIN_PERCENT, bottom: DEFAULT_SAFE_MARGIN_PERCENT, left: DEFAULT_SAFE_MARGIN_PERCENT,
});

export const clampMarginPercent = (value: unknown, fallback = DEFAULT_SAFE_MARGIN_PERCENT): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(MAX_SAFE_MARGIN_PERCENT, Math.max(MIN_SAFE_MARGIN_PERCENT, Math.round(value)))
    : fallback;

/** Four clamped whole-percent margins; anything missing or invalid falls back to `fallback`. */
export function normalizeSideMargins(raw: unknown, fallback: SideMargins = defaultSideMargins()): SideMargins {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    top: clampMarginPercent(src.top, fallback.top),
    right: clampMarginPercent(src.right, fallback.right),
    bottom: clampMarginPercent(src.bottom, fallback.bottom),
    left: clampMarginPercent(src.left, fallback.left),
  };
}

export const hasSideMargins = (raw: unknown): boolean => {
  if (!raw || typeof raw !== 'object') return false;
  const src = raw as Record<string, unknown>;
  return ['top', 'right', 'bottom', 'left'].every(key => typeof src[key] === 'number' && Number.isFinite(src[key] as number));
};

export interface MeasureOptions {
  /** A pixel counts as artwork when its alpha is above this (0-255). */
  alphaThreshold?: number;
  /** A row/column needs at least this many artwork pixels to count (ignores stray noise pixels). */
  minPixels?: number;
}

export interface OverlayIntrusion extends SideMargins {
  /** No artwork at all (fully transparent). */
  empty: boolean;
  /** Almost everything is opaque, so there is no window to measure to. */
  opaque: boolean;
}

/**
 * How far artwork reaches in from each edge, in percent of the image size (not padded or clamped).
 *
 * For each edge, every row (top/bottom) or column (left/right) across the WHOLE edge is checked, so small art
 * such as a flag or logo in one part of the top margin counts. A row/column counts as artwork when it has at
 * least a few pixels with alpha above ~32. Starting at the edge, the deepest artwork row/column before a clear
 * gap of 20% of the image is the intrusion, so art that sits a little in from the edge still counts, while art in
 * the middle of the card does not.
 */
export function measureOverlayIntrusion(
  data: ArrayLike<number>, width: number, height: number, options: MeasureOptions = {},
): OverlayIntrusion {
  const alphaThreshold = options.alphaThreshold ?? 32;
  if (!(width > 0) || !(height > 0) || data.length < width * height * 4) {
    return { top: 0, right: 0, bottom: 0, left: 0, empty: true, opaque: false };
  }
  const isArt = (i: number) => data[i * 4 + 3] > alphaThreshold;

  let opaqueCount = 0;
  for (let i = 0; i < width * height; i += 1) if (isArt(i)) opaqueCount += 1;
  const total = width * height;
  if (opaqueCount === 0) return { top: 0, right: 0, bottom: 0, left: 0, empty: true, opaque: false };
  if (opaqueCount / total > 0.92) return { top: 0, right: 0, bottom: 0, left: 0, empty: false, opaque: true };

  /**
   * Depth (as a fraction 0-1) of the edge artwork along one line of pixels running inward from an edge:
   * art may start up to 20% in from the edge, and gaps of up to 7% inside it (lettering knocked out, keylines)
   * do not end it. Returns 0 when the line has no edge artwork. `count` = pixels with enough art to count.
   */
  const lineDepth = (art: (i: number) => boolean, n: number, count: number): number => {
    const leadLimit = Math.max(2, Math.round(n * 0.2));
    const gapTolerance = Math.max(2, Math.round(n * 0.07));
    let last = -1;
    let gap = 0;
    let found = 0;
    for (let i = 0; i < n; i += 1) {
      if (art(i)) {
        found += 1;
        if (found >= count || last >= 0) { last = i; gap = 0; }
        continue;
      }
      if (last < 0) found = 0;
      gap += 1;
      if (last < 0 ? gap > leadLimit : gap > gapTolerance) break;
    }
    return last < 0 ? 0 : (last + 1) / n;
  };
  const minPixels = (n: number) => options.minPixels ?? Math.max(3, Math.round(n * 0.005));

  const maxOver = (lines: number, depthOf: (line: number) => number): number => {
    let best = 0;
    for (let l = 0; l < lines; l += 1) best = Math.max(best, depthOf(l));
    return best * 100;
  };

  const colArt = new Int32Array(width);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (isArt(y * width + x)) colArt[x] += 1;
  // Left/right: each row is a line. Rows that are (almost) fully covered across the width are horizontal bands
  // (a top/bottom band or nameplate), not side artwork, so they are not counted for the sides.
  const rowArt = new Int32Array(height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (isArt(y * width + x)) rowArt[y] += 1;
  // Only rows between the top and bottom artwork can hold side artwork: a bottom nameplate that does not span
  // the full width (or has a hole) must not be read as a deep left/right border.
  // First pass over the columns that are not side borders, to know where the top/bottom artwork ends.
  const roughColumn = (cx: number) => colArt[cx] < height * 0.85;
  const top0 = maxOver(width, cx => (roughColumn(cx) ? lineDepth(i => isArt(i * width + cx), height, minPixels(height)) : 0));
  const bottom0 = maxOver(width, cx => (roughColumn(cx) ? lineDepth(i => isArt((height - 1 - i) * width + cx), height, minPixels(height)) : 0));
  const topEnd = Math.round((top0 / 100) * height), bottomStart = height - Math.round((bottom0 / 100) * height);
  const sideRow = (y: number) => rowArt[y] < width * 0.85 && y >= topEnd && y < bottomStart;
  const left = maxOver(height, y => (sideRow(y) ? lineDepth(i => isArt(y * width + i), width, minPixels(width)) : 0));
  const right = maxOver(height, y => (sideRow(y) ? lineDepth(i => isArt(y * width + (width - 1 - i)), width, minPixels(width)) : 0));

  // Top/bottom: each column is a line running down (or up) from the edge.
  // Columns that are (almost) fully covered are side borders, not top/bottom artwork.
  const leftEnd = Math.round((left / 100) * width), rightStart = width - Math.round((right / 100) * width);
  const endColumn = (x: number) => colArt[x] < height * 0.85 && x >= leftEnd && x < rightStart;
  const top = maxOver(width, x => (endColumn(x) ? lineDepth(i => isArt(i * width + x), height, minPixels(height)) : 0));
  const bottom = maxOver(width, x => (endColumn(x) ? lineDepth(i => isArt((height - 1 - i) * width + x), height, minPixels(height)) : 0));

  return { top, right, bottom, left, empty: false, opaque: false };
}

export interface DetectedSafeMargins {
  margins: SideMargins;
  /** The raw measured artwork depth before padding and clamping. */
  intrusion: OverlayIntrusion;
  /** 'detected' = measured from the artwork; 'empty' / 'opaque' = nothing to measure, so the 10% default is used. */
  status: 'detected' | 'empty' | 'opaque';
}

/** Measured artwork depth + padding, never below the print floor, clamped to the allowed range, whole percents. */
export function detectSafeMargins(data: ArrayLike<number>, width: number, height: number, options: MeasureOptions = {}): DetectedSafeMargins {
  const intrusion = measureOverlayIntrusion(data, width, height, options);
  if (intrusion.empty) return { margins: defaultSideMargins(), intrusion, status: 'empty' };
  if (intrusion.opaque) return { margins: defaultSideMargins(), intrusion, status: 'opaque' };
  const side = (measured: number, floor: number) => clampMarginPercent(Math.max(Math.round(measured + SAFE_PADDING_PERCENT), floor));
  return {
    margins: {
      top: side(intrusion.top, PRINT_FLOOR_PERCENT.top),
      right: side(intrusion.right, PRINT_FLOOR_PERCENT.right),
      bottom: side(intrusion.bottom, PRINT_FLOOR_PERCENT.bottom),
      left: side(intrusion.left, PRINT_FLOOR_PERCENT.left),
    },
    intrusion,
    status: 'detected',
  };
}
