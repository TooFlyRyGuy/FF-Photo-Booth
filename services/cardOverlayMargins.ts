// Reads an overlay PNG's transparency to work out the safe-area margins (see lib/cardSafeArea.ts).
import { detectSafeMargins, type DetectedSafeMargins } from '../lib/cardSafeArea.ts';
import { browserCardEnv, type CardCanvasEnv } from './cardComposer.ts';

/** Pixels are measured on a copy no wider than this: plenty for percent margins and much cheaper than 1098 x 1548. */
const MAX_ANALYSIS_WIDTH = 400;

/**
 * Load the overlay and measure how far its artwork reaches in from each edge. Throws if the image cannot be
 * loaded or read (for example a CORS-blocked URL); callers keep the current margins in that case.
 */
export async function detectOverlayMargins(src: string, env: CardCanvasEnv = browserCardEnv): Promise<DetectedSafeMargins> {
  const img = await env.loadImage(src);
  const scale = Math.min(1, MAX_ANALYSIS_WIDTH / img.width);
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));
  const canvas = env.createCanvas(width, height);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
  if (!ctx) throw new Error('Canvas is not available');
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  return detectSafeMargins(data, width, height);
}
