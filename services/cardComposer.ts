// Trading card mode: frames the two AI images (front and back) as 2.5x3.5 in cards, builds the printable 5x7 sheet
// (each 3.5x5 half holds front | back, and the bottom half repeats the top) and the guest preview. The AI draws all the text, so nothing is drawn here except placeholder frames and guides.
// All maths lives in lib/cardLayout.ts. The canvas is injected so the same code renders in the browser
// (kiosk, admin preview) and in Node (sample sheet script).

import {
  CARD_BLEED, CARD_CANVAS_H, CARD_CANVAS_W, CARD_COPY_INDEXES, CARD_PREVIEW_GAP, CARD_PREVIEW_H, CARD_PREVIEW_MARGIN, CARD_PREVIEW_W, CARD_H, CARD_SAFE_RECT, CARD_W, CENTER_X, CUT_Y, PAPER_H, PAPER_W,
  PAPER_X, PAPER_Y, SHEET_H, SHEET_W,
  CARD_SHEET_4X6_FOLD_Y, CARD_SHEET_4X6_H, CARD_SHEET_4X6_ROTATION, CARD_SHEET_4X6_STRIP_W, CARD_SHEET_4X6_W,
  card4x6CanvasOrigin, cardCanvasOrigin, cardSlotRect, slotClip,
  artFitInTrim,
  type CardLayoutConfig, type CardSheetMedia, type CardSide,
} from '../lib/cardLayout.ts';

export interface CardCanvas {
  width: number;
  height: number;
  getContext(type: '2d'): CanvasRenderingContext2D | null;
}
export type CardImage = CanvasImageSource & { width: number; height: number };

export interface CardCanvasEnv {
  createCanvas(width: number, height: number): CardCanvas;
  loadImage(src: string): Promise<CardImage>;
}

/** An AI image: a data/https URL, or an already-loaded image or canvas. */
export type CardArt = string | CardImage | CardCanvas;

export interface TradingCardInput {
  layout: CardLayoutConfig;
  /** AI front and back art. Optional so the admin can preview without them. */
  frontArt?: CardArt | null;
  backArt?: CardArt | null;
  /** Front frame override (e.g. the event's per-prompt overlay). Falls back to layout.frontOverlayUrl. */
  frontOverlayUrl?: string | null;
  /** Draw cut line and safe-area guides (admin preview / test sheet only, never on a guest print). */
  guides?: boolean;
  /**
   * Draw the built-in placeholder frame when no overlay is uploaded. Off by default, so guest cards show the AI art
   * edge to edge (the AI draws its own card border). Only the admin preview / sample sheet turns it on.
   */
  placeholderFrame?: boolean;
  /** Print sheet media: '5x7' (default, two cards per sheet, printer cuts) or '4x6' (one card, trim and fold). */
  media?: CardSheetMedia;
}

export interface TradingCardCanvases {
  front: CardCanvas;
  back: CardCanvas;
  sheet: CardCanvas;
  preview: CardCanvas;
}

const ctx2d = (canvas: CardCanvas): CanvasRenderingContext2D => {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  return ctx;
};

// Trim coordinates -> card canvas coordinates.
const B = CARD_BLEED;

/** Built-in placeholder frame for the admin preview / sample sheet only (never on guest cards). No text. */
function drawPlaceholderFrame(ctx: CanvasRenderingContext2D, layout: CardLayoutConfig, side: CardSide) {
  const border = 30;
  ctx.fillStyle = side === 'front' ? layout.borderColor : layout.primaryColor;
  ctx.fillRect(0, 0, CARD_CANVAS_W, B + border);
  ctx.fillRect(0, CARD_CANVAS_H - B - border, CARD_CANVAS_W, B + border);
  ctx.fillRect(0, 0, B + border, CARD_CANVAS_H);
  ctx.fillRect(CARD_CANVAS_W - B - border, 0, B + border, CARD_CANVAS_H);
  ctx.strokeStyle = layout.accentColor;
  ctx.lineWidth = 8;
  ctx.strokeRect(B + border + 4, B + border + 4, CARD_W - 2 * border - 8, CARD_H - 2 * border - 8);
}

async function loadArt(env: CardCanvasEnv, art: CardArt | null | undefined): Promise<CardImage | null> {
  if (!art) return null;
  if (typeof art !== 'string') return art as unknown as CardImage;
  try {
    return await env.loadImage(art);
  } catch (err) {
    console.warn('Trading card art failed to load:', art.slice(0, 80), err);
    return null;
  }
}

async function loadOverlay(env: CardCanvasEnv, src: string | null | undefined): Promise<CardImage | null> {
  if (!src) return null;
  try {
    return await env.loadImage(src);
  } catch (err) {
    console.warn('Trading card overlay failed to load, drawing the art without it:', src.slice(0, 80), err);
    return null;
  }
}

/**
 * Draw the AI image so that ALL of it lands inside the trim (the part that is kept after cutting), undistorted:
 * scaled to fit the trim, centred, with the leftover strips and the bleed filled by stretching the art's own
 * edge pixels outward (so an edge border just continues). Nothing of the AI image (including a border it drew at its edges) is cropped or hidden in the bleed.
 */
export function drawArtFitted(env: CardCanvasEnv, ctx: CanvasRenderingContext2D, art: CardImage) {
  const fit = artFitInTrim(art.width, art.height);
  // The art alone on its own canvas, so the mirrored strips can be copied from it.
  const layer = env.createCanvas(CARD_CANVAS_W, CARD_CANVAS_H);
  const lctx = ctx2d(layer);
  lctx.drawImage(art, fit.x, fit.y, fit.w, fit.h);
  // Copy exact edge pixels: smoothing would blend them with the empty (transparent) canvas beside the art.
  lctx.imageSmoothingEnabled = false;
  // Whole pixels, rounded inward, so every strip boundary is a clean pixel edge.
  const L = Math.ceil(fit.x), T = Math.ceil(fit.y), R = Math.floor(fit.x + fit.w), Bt = Math.floor(fit.y + fit.h);
  // Fill a strip by stretching the single row/column of art pixels next to it (the art's outer edge colour),
  // so a border the AI drew at its edge simply continues outward instead of being mirrored into a double border.
  const stretch = (sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number) => {
    if (dw <= 0.01 || dh <= 0.01) return;
    lctx.drawImage(layer as unknown as CanvasImageSource, sx, sy, sw, sh, dx, dy, dw, dh);
  };
  const px = 1;
  // Left/right strips beside the art, then any top/bottom strip (only for art wider than the trim).
  const leftGap = L - B, rightGap = CARD_CANVAS_W - B - R;
  // Cover the rounded-off slivers between the art and the strips.
  if (fit.x < L) stretch(L, T, px, Bt - T, fit.x, T, L - fit.x, Bt - T);
  if (fit.x + fit.w > R) stretch(R - px, T, px, Bt - T, R, T, fit.x + fit.w - R, Bt - T);
  stretch(L, T, px, Bt - T, B, T, leftGap, Bt - T);
  stretch(R - px, T, px, Bt - T, R, T, rightGap, Bt - T);
  const topGap = T - B, bottomGap = CARD_CANVAS_H - B - Bt;
  stretch(B, T, CARD_W, px, B, B, CARD_W, topGap);
  stretch(B, Bt - px, CARD_W, px, B, Bt, CARD_W, bottomGap);
  // Bleed: continue the trim's outer pixels outward (top/bottom across the trim width, then left/right full height, corners included).
  stretch(B, B, CARD_W, px, B, 0, CARD_W, B);
  stretch(B, CARD_CANVAS_H - B - px, CARD_W, px, B, CARD_CANVAS_H - B, CARD_W, B);
  stretch(B, 0, px, CARD_CANVAS_H, 0, 0, B, CARD_CANVAS_H);
  stretch(CARD_CANVAS_W - B - px, 0, px, CARD_CANVAS_H, CARD_CANVAS_W - B, 0, B, CARD_CANVAS_H);
  ctx.drawImage(layer as unknown as CanvasImageSource, 0, 0);
}

/**
 * One side of the card on a CARD_CANVAS_W x CARD_CANVAS_H canvas (trim + bleed): the whole AI image fitted inside
 * the trim with its edge pixels stretched into the rest, and the overlay PNG on top when one is uploaded. Without an
 * overlay nothing is drawn over the art, unless placeholderFrame is set (admin preview / sample sheet only).
 */
export async function drawCardSide(env: CardCanvasEnv, side: CardSide, input: TradingCardInput): Promise<CardCanvas> {
  const canvas = env.createCanvas(CARD_CANVAS_W, CARD_CANVAS_H);
  const ctx = ctx2d(canvas);
  const { layout } = input;
  ctx.fillStyle = side === 'front' ? layout.primaryColor : '#f4ecd8';
  ctx.fillRect(0, 0, CARD_CANVAS_W, CARD_CANVAS_H);
  const art = await loadArt(env, side === 'front' ? input.frontArt : input.backArt);
  if (art && art.width > 0 && art.height > 0) drawArtFitted(env, ctx, art);
  const overlaySrc = side === 'front' ? (input.frontOverlayUrl || layout.frontOverlayUrl) : layout.backTemplateUrl;
  const overlay = await loadOverlay(env, overlaySrc);
  if (overlay) ctx.drawImage(overlay, 0, 0, CARD_CANVAS_W, CARD_CANVAS_H);
  else if (input.placeholderFrame === true && !art) drawPlaceholderFrame(ctx, layout, side);
  if (input.guides) drawCardGuides(ctx);
  return canvas;
}

/** Trim line and safe area on a card canvas (preview only). */
export function drawCardGuides(ctx: CanvasRenderingContext2D) {
  ctx.save();
  ctx.lineWidth = 3;
  ctx.setLineDash([12, 8]);
  ctx.strokeStyle = 'rgba(0,90,255,0.9)';
  ctx.strokeRect(B, B, CARD_W, CARD_H);
  ctx.strokeStyle = 'rgba(0,170,0,0.9)';
  ctx.strokeRect(B + CARD_SAFE_RECT.x, B + CARD_SAFE_RECT.y, CARD_SAFE_RECT.w, CARD_SAFE_RECT.h);
  ctx.restore();
}

/**
 * The finished DNP 5x7 sheet (1548 x 2138). Each 3.5x5 half holds one complete card, front on the left and back on
 * the right, both upright (nothing is rotated). The bottom half is a second copy of the same card.
 */
export function composeCardSheet(env: CardCanvasEnv, front: CardCanvas, back: CardCanvas, guides = false): CardCanvas {
  const sheet = env.createCanvas(SHEET_W, SHEET_H);
  const ctx = ctx2d(sheet);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, SHEET_W, SHEET_H);
  for (const copy of CARD_COPY_INDEXES) {
    for (const [side, card] of [['front', front], ['back', back]] as const) {
      const clip = slotClip(copy, side);
      const origin = cardCanvasOrigin(copy, side);
      ctx.save();
      ctx.beginPath();
      ctx.rect(clip.x, clip.y, clip.w, clip.h);
      ctx.clip();
      ctx.drawImage(card as unknown as CanvasImageSource, origin.x, origin.y);
      ctx.restore();
    }
  }
  if (guides) {
    ctx.save();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,90,255,0.9)';
    ctx.strokeRect(PAPER_X, PAPER_Y, PAPER_W, PAPER_H);
    for (const copy of CARD_COPY_INDEXES) {
      for (const side of ['front', 'back'] as const) {
        const slot = cardSlotRect(copy, side);
        ctx.strokeStyle = 'rgba(0,90,255,0.9)';
        ctx.setLineDash([]);
        ctx.strokeRect(slot.x, slot.y, slot.w, slot.h);
        ctx.strokeStyle = 'rgba(0,170,0,0.9)';
        ctx.setLineDash([12, 8]);
        ctx.strokeRect(slot.x + CARD_SAFE_RECT.x, slot.y + CARD_SAFE_RECT.y, CARD_SAFE_RECT.w, CARD_SAFE_RECT.h);
      }
    }
    ctx.setLineDash([]);
    // Red: the printer's cut. Orange: where staff cut by hand with the trimmer.
    ctx.strokeStyle = 'rgba(230,0,0,0.95)';
    ctx.beginPath();
    ctx.moveTo(0, CUT_Y);
    ctx.lineTo(SHEET_W, CUT_Y);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,140,0,0.95)';
    for (const [y0, y1] of [[0, CUT_Y], [CUT_Y, SHEET_H]]) {
      ctx.beginPath();
      ctx.moveTo(CENTER_X, y0);
      ctx.lineTo(CENTER_X, y1);
      ctx.stroke();
    }
    ctx.restore();
  }
  return sheet;
}

/**
 * The 4x6 card sheet (1050 x 1500, the DNP 3.5x5 area): the front|back pair rotated a quarter turn as one unit,
 * flush left, fold line between the back (top half) and the front (bottom half). The 1 in blank to trim off the
 * media edge is not part of this image. See lib/cardLayout.ts for the geometry.
 */
export function composeCard4x6Sheet(env: CardCanvasEnv, front: CardCanvas, back: CardCanvas, guides = false): CardCanvas {
  const sheet = env.createCanvas(CARD_SHEET_4X6_W, CARD_SHEET_4X6_H);
  const ctx = ctx2d(sheet);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  for (const [side, card] of [['front', front], ['back', back]] as const) {
    const origin = card4x6CanvasOrigin(side);
    ctx.save();
    ctx.translate(origin.x, origin.y);
    ctx.rotate(CARD_SHEET_4X6_ROTATION);
    ctx.drawImage(card as unknown as CanvasImageSource, 0, 0);
    ctx.restore();
  }
  if (guides) {
    ctx.save();
    ctx.lineWidth = 3;
    // Blue: each face's trim (a 3.5 x 2.5 in landscape rect on the sheet). Green: its safe area.
    for (const y0 of [0, CARD_SHEET_4X6_FOLD_Y]) {
      ctx.strokeStyle = 'rgba(0,90,255,0.9)';
      ctx.setLineDash([]);
      ctx.strokeRect(0, y0, CARD_SHEET_4X6_STRIP_W, CARD_SHEET_4X6_FOLD_Y);
      ctx.strokeStyle = 'rgba(0,170,0,0.9)';
      ctx.setLineDash([12, 8]);
      ctx.strokeRect(
        CARD_SAFE_RECT.x, y0 + CARD_SAFE_RECT.x,
        CARD_SHEET_4X6_STRIP_W - CARD_SAFE_RECT.x * 2,
        CARD_SHEET_4X6_FOLD_Y - CARD_SAFE_RECT.x * 2,
      );
    }
    ctx.setLineDash([]);
    // Orange: the fold between front and back (staff trim the printer's 1 in media blank first, then fold here).
    ctx.strokeStyle = 'rgba(255,140,0,0.95)';
    ctx.beginPath();
    ctx.moveTo(0, CARD_SHEET_4X6_FOLD_Y);
    ctx.lineTo(CARD_SHEET_4X6_STRIP_W, CARD_SHEET_4X6_FOLD_Y);
    ctx.stroke();
    ctx.restore();
  }
  return sheet;
}

/**
 * What the guest sees and shares: ONE card, front and back side by side, upright, trimmed (never the two-copy print
 * sheet). The white is only the background around the cards.
 */
export function composeCardPreview(env: CardCanvasEnv, front: CardCanvas, back: CardCanvas): CardCanvas {
  const gap = CARD_PREVIEW_GAP;
  const margin = CARD_PREVIEW_MARGIN;
  const canvas = env.createCanvas(CARD_PREVIEW_W, CARD_PREVIEW_H);
  const ctx = ctx2d(canvas);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(front as unknown as CanvasImageSource, B, B, CARD_W, CARD_H, margin, margin, CARD_W, CARD_H);
  ctx.drawImage(back as unknown as CanvasImageSource, B, B, CARD_W, CARD_H, margin + CARD_W + gap, margin, CARD_W, CARD_H);
  return canvas;
}

export async function buildTradingCard(env: CardCanvasEnv, input: TradingCardInput): Promise<TradingCardCanvases> {
  const [front, back] = await Promise.all([drawCardSide(env, 'front', input), drawCardSide(env, 'back', input)]);
  const guides = input.guides === true;
  return {
    front,
    back,
    sheet: input.media === '4x6'
      ? composeCard4x6Sheet(env, front, back, guides)
      : composeCardSheet(env, front, back, guides),
    preview: composeCardPreview(env, front, back),
  };
}

/** Wordless placeholder art for the admin preview and the sample sheet (2:3, like the AI images). */
export function drawSampleArt(env: CardCanvasEnv, side: CardSide): CardCanvas {
  const w = 848;
  const h = 1264;
  const canvas = env.createCanvas(w, h);
  const ctx = ctx2d(canvas);
  if (side === 'front') {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#1d4f91');
    sky.addColorStop(0.7, '#5aa0d8');
    sky.addColorStop(1, '#2f7d3a');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff6c9';
    for (const x of [140, 708]) { ctx.beginPath(); ctx.arc(x, 150, 46, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = '#2f7d3a';
    ctx.fillRect(0, h * 0.74, w, h * 0.26);
    ctx.fillStyle = '#f2f2f2';
    ctx.beginPath(); ctx.roundRect?.(w / 2 - 240, 520, 480, 640, 80); ctx.fill();
    ctx.fillStyle = '#e8c39e';
    ctx.beginPath(); ctx.arc(w / 2, 400, 105, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0b2545';
    ctx.beginPath(); ctx.arc(w / 2, 372, 112, Math.PI, 0); ctx.fill();
    ctx.fillRect(w / 2 - 112, 366, 250, 20);
  } else {
    ctx.fillStyle = '#f4ecd8';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#0b2545';
    ctx.fillRect(60, 60, w - 120, 190);
    ctx.fillStyle = '#c1121f';
    ctx.fillRect(60, 250, w - 120, 12);
    ctx.fillStyle = '#e8c39e';
    ctx.beginPath(); ctx.arc(w - 160, 155, 62, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#0b2545';
    ctx.lineWidth = 4;
    for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) ctx.strokeRect(70 + c * 140, 310 + r * 64, 140, 64);
    ctx.strokeRect(70, 680, w - 140, 430);
    ctx.fillStyle = 'rgba(11,37,69,0.35)';
    for (let i = 0; i < 6; i++) ctx.fillRect(100, 720 + i * 52, w - 200 - (i % 3) * 60, 20);
  }
  return canvas;
}

// ---------------------------------------------------------------------------
// Browser
// ---------------------------------------------------------------------------

export const browserCardEnv: CardCanvasEnv = {
  createCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  },
  loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to load image'));
      img.src = src;
    });
  },
};

export interface RenderedTradingCard {
  /** ONE card, front + back side by side (JPEG data URL). The only image the guest sees, saves, shares, texts or emails. */
  previewDataUrl: string;
  /** The 1548 x 2138 sheet the print station prints on 5x7: two copies of the card, each front | back (JPEG data URL). Print job only, never shown to guests. */
  sheetDataUrl: string;
}

const toJpeg = (canvas: CardCanvas, quality = 0.93): string => (canvas as unknown as HTMLCanvasElement).toDataURL('image/jpeg', quality);

/** Kiosk entry point: frame both AI images and return JPEG data URLs. Throws if either image cannot be used. */
export async function renderTradingCard(input: TradingCardInput): Promise<RenderedTradingCard> {
  if (!input.frontArt || !input.backArt) throw new Error('Both card images are required');
  const [front, back] = await Promise.all([
    loadArt(browserCardEnv, input.frontArt),
    loadArt(browserCardEnv, input.backArt),
  ]);
  if (!front || !back) throw new Error('A card image could not be loaded');
  const cards = await buildTradingCard(browserCardEnv, { ...input, frontArt: front, backArt: back });
  return { previewDataUrl: toJpeg(cards.preview), sheetDataUrl: toJpeg(cards.sheet, 0.95) };
}
