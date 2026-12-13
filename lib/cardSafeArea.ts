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
  /** A pixel counts as artwork when its alpha is at least this (0-255). */
  alphaThreshold?: number;
  /** A row/column counts as solid when at least this share of its sampled pixels is artwork. */
  solidShare?: number;
}

export interface OverlayIntrusion extends SideMargins {
  /** No artwork at all (fully transparent). */
  empty: boolean;
  /** Almost everything is opaque, so there is no window to measure to. */
  opaque: boolean;
}

/**
 * How far solid artwork reaches in from each edge, in percent of the image size (not padded or clamped).
 *
 * Rows are judged on the middle 40% of the columns and columns on the middle 40% of the rows, so a top or
 * bottom band is found even when it has a window or lettering cut out, and side borders are not confused
 * by the bands. Scanning goes inward from the edge: the first run of solid rows (it must start close to the
 * edge) is the frame, and gaps of up to 7% of the image inside it (lettering cut-outs, an inner keyline, anti-aliasing) do not end it.
 */
export function measureOverlayIntrusion(
  data: ArrayLike<number>, width: number, height: number, options: MeasureOptions = {},
): OverlayIntrusion {
  const alphaThreshold = options.alphaThreshold ?? 128;
  const solidShare = options.solidShare ?? 0.5;
  if (!(width > 0) || !(height > 0) || data.length < width * height * 4) {
    return { top: 0, right: 0, bottom: 0, left: 0, empty: true, opaque: false };
  }

  let opaqueCount = 0;
  for (let i = 3; i < width * height * 4; i += 4) if (data[i] >= alphaThreshold) opaqueCount += 1;
  const total = width * height;
  if (opaqueCount === 0) return { top: 0, right: 0, bottom: 0, left: 0, empty: true, opaque: false };
  if (opaqueCount / total > 0.92) return { top: 0, right: 0, bottom: 0, left: 0, empty: false, opaque: true };

  const x0 = Math.floor(width * 0.3), x1 = Math.max(x0 + 1, Math.ceil(width * 0.7));
  const y0 = Math.floor(height * 0.3), y1 = Math.max(y0 + 1, Math.ceil(height * 0.7));
  const rowShare = new Float64Array(height);
  const colShare = new Float64Array(width);
  for (let y = 0; y < height; y += 1) {
    let n = 0;
    for (let x = x0; x < x1; x += 1) if (data[(y * width + x) * 4 + 3] >= alphaThreshold) n += 1;
    rowShare[y] = n / (x1 - x0);
  }
  for (let x = 0; x < width; x += 1) {
    let n = 0;
    for (let y = y0; y < y1; y += 1) if (data[(y * width + x) * 4 + 3] >= alphaThreshold) n += 1;
    colShare[x] = n / (y1 - y0);
  }

  /** Depth (percent) of the solid run that starts at index 0 of `profile` (flip for the far edge). */
  const depth = (profile: ArrayLike<number>, flip: boolean): number => {
    const n = profile.length;
    const at = (i: number) => (flip ? profile[n - 1 - i] : profile[i]);
    const startTolerance = Math.max(2, Math.round(n * 0.03));
    const gapTolerance = Math.max(2, Math.round(n * 0.07)); // lettering knocked out of a band, or an inner keyline
    let first = -1;
    for (let i = 0; i < n; i += 1) if (at(i) >= solidShare) { first = i; break; }
    if (first < 0 || first > startTolerance) return 0;
    let last = first;
    for (let i = first; i < n; i += 1) {
      if (at(i) >= solidShare) last = i;
      else if (i - last > gapTolerance) break;
    }
    return ((last + 1) / n) * 100;
  };

  return {
    top: depth(rowShare, false),
    bottom: depth(rowShare, true),
    left: depth(colShare, false),
    right: depth(colShare, true),
    empty: false,
    opaque: false,
  };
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
