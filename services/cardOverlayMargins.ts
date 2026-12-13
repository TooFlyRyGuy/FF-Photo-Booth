// Reads an overlay PNG's transparency to work out the safe-area margins (see lib/cardSafeArea.ts).
import { detectSafeMargins, type DetectedSafeMargins } from '../lib/cardSafeArea.ts';
import { browserCardEnv, type CardCanvasEnv, type CardImage } from './cardComposer.ts';

/** Pixels are measured on a copy no wider than this: plenty for percent margins and much cheaper than 1098 x 1548. */
const MAX_ANALYSIS_WIDTH = 400;

/**
 * Fetch the overlay fresh (no cached copy that was loaded without CORS permission, which would taint the canvas)
 * and decode it. Returns null when fetching is not possible, so the caller can fall back to an <img> load.
 */
async function loadFresh(src: string): Promise<CardImage | null> {
  if (typeof fetch !== 'function' || typeof createImageBitmap !== 'function') return null;
  let response: Response;
  try {
    response = await fetch(src, { mode: 'cors', cache: 'reload', credentials: 'omit' });
  } catch {
    return null; // network or CORS error: let the <img> path try and report
  }
  if (!response.ok) throw new Error('The overlay could not be downloaded (HTTP ' + response.status + ').');
  const bitmap = await createImageBitmap(await response.blob());
  return bitmap as unknown as CardImage;
}

/**
 * Load the overlay and measure how far its artwork reaches in from each edge. Throws if the image cannot be
 * loaded or read (for example a CORS-blocked URL); callers keep the current margins in that case.
 */
export async function detectOverlayMargins(src: string, env: CardCanvasEnv = browserCardEnv): Promise<DetectedSafeMargins> {
  const fresh = src.startsWith('data:') || src.startsWith('blob:') ? null : await loadFresh(src);
  const img = fresh ?? await env.loadImage(src);
  const scale = Math.min(1, MAX_ANALYSIS_WIDTH / img.width);
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));
  const canvas = env.createCanvas(width, height);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
  if (!ctx) throw new Error('Canvas is not available');
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, width, height).data;
  } catch {
    throw new Error('The browser blocked reading this overlay (cross-origin image). Set the margins by hand.');
  }
  return detectSafeMargins(data, width, height);
}
