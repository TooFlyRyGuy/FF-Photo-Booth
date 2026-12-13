// Trading card mode: draws the card front, back, the printable 5x7 sheet and a guest preview on a canvas.
// All maths lives in lib/cardLayout.ts. The canvas is injected so the same code renders in the browser
// (kiosk, admin preview) and in Node (sample sheet script).

import {
  CARD_BLEED, CARD_CANVAS_H, CARD_FONT_STACK, CARD_CANVAS_W, CARD_H, CARD_SAFE_RECT, CARD_W, CUT_Y, PAPER_H, PAPER_W, PAPER_X, PAPER_Y,
  SHEET_H, SHEET_W, coverCrop, fitTextToBox, halfClip, renderSlotText, sheetTransform,
  type CardLayoutConfig, type CardSide, type CardTextSlot,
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

export interface TradingCardInput {
  layout: CardLayoutConfig;
  values: Record<string, string>;
  /** The AI front art (data URL or https URL). Optional so the admin can preview without it. */
  frontArt?: string | null;
  /** Front frame override (e.g. the event's per-prompt overlay). Falls back to layout.frontOverlayUrl. */
  frontOverlayUrl?: string | null;
  /** Draw cut line and safe-area guides (admin preview / test sheet only, never on a guest print). */
  guides?: boolean;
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

const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
};

// Trim coordinates -> card canvas coordinates.
const B = CARD_BLEED;

/** Built-in placeholder frame (used until a front overlay PNG is uploaded). Matches the default slots. */
function drawPlaceholderFront(ctx: CanvasRenderingContext2D, layout: CardLayoutConfig) {
  const border = 30;
  // outer border band, bleed included
  ctx.fillStyle = layout.borderColor;
  ctx.fillRect(0, 0, CARD_CANVAS_W, B + border);
  ctx.fillRect(0, CARD_CANVAS_H - B - border, CARD_CANVAS_W, B + border);
  ctx.fillRect(0, 0, B + border, CARD_CANVAS_H);
  ctx.fillRect(CARD_CANVAS_W - B - border, 0, B + border, CARD_CANVAS_H);
  // thin accent line inside the border
  ctx.strokeStyle = layout.accentColor;
  ctx.lineWidth = 8;
  ctx.strokeRect(B + border + 4, B + border + 4, CARD_W - 2 * border - 8, CARD_H - 2 * border - 8);
  // nameplate
  ctx.fillStyle = layout.primaryColor;
  roundRect(ctx, B + 80, B + 1240, CARD_W - 160, 200, 26);
  ctx.fill();
  ctx.fillStyle = layout.accentColor;
  ctx.fillRect(B + 80 + 26, B + 1240, CARD_W - 160 - 52, 10);
  // number badge
  ctx.fillStyle = layout.accentColor;
  ctx.beginPath();
  ctx.arc(B + 890, B + 125, 72, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = layout.borderColor;
  ctx.lineWidth = 8;
  ctx.stroke();
}

/** Built-in placeholder back (used until a back template PNG is uploaded). Matches the default slots. */
function drawPlaceholderBack(ctx: CanvasRenderingContext2D, layout: CardLayoutConfig) {
  ctx.fillStyle = layout.backColor;
  ctx.fillRect(0, 0, CARD_CANVAS_W, CARD_CANVAS_H);
  const border = 30;
  ctx.strokeStyle = layout.primaryColor;
  ctx.lineWidth = border;
  ctx.strokeRect(B + border / 2, B + border / 2, CARD_W - border, CARD_H - border);
  // header band
  ctx.fillStyle = layout.primaryColor;
  roundRect(ctx, B + 70, B + 70, CARD_W - 140, 280, 24);
  ctx.fill();
  ctx.fillStyle = layout.accentColor;
  ctx.fillRect(B + 70, B + 330, CARD_W - 140, 20);
  // report box
  ctx.strokeStyle = layout.primaryColor;
  ctx.lineWidth = 6;
  roundRect(ctx, B + 95, B + 400, CARD_W - 190, 690, 20);
  ctx.stroke();
  // stitched baseball seam decoration
  ctx.strokeStyle = layout.accentColor;
  ctx.lineWidth = 6;
  ctx.setLineDash([18, 14]);
  ctx.beginPath();
  ctx.moveTo(B + 120, B + 1170);
  ctx.quadraticCurveTo(B + CARD_W / 2, B + 1110, B + CARD_W - 120, B + 1170);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(B + 120, B + 1290);
  ctx.quadraticCurveTo(B + CARD_W / 2, B + 1350, B + CARD_W - 120, B + 1290);
  ctx.stroke();
  ctx.setLineDash([]);
}

export function fontFor(slot: CardTextSlot, size: number): string {
  return `${slot.italic ? 'italic ' : ''}${slot.fontWeight ?? 700} ${size}px ${slot.fontFamily || CARD_FONT_STACK}`;
}

/** Draw one text slot (trim coordinates) on a card canvas. Returns the fit result for testing/preview. */
export function drawTextSlot(ctx: CanvasRenderingContext2D, slot: CardTextSlot, values: Record<string, string>) {
  let text = renderSlotText(slot.text, values);
  if (slot.uppercase) text = text.toLocaleUpperCase();
  if (!text) return null;
  const fit = fitTextToBox({
    text,
    width: slot.w,
    height: slot.h,
    maxFontSize: slot.maxFontSize ?? 48,
    minFontSize: slot.minFontSize ?? 20,
    maxLines: slot.maxLines ?? 1,
    measure: (t, size) => { ctx.font = fontFor(slot, size); return ctx.measureText(t).width; },
  });
  ctx.save();
  ctx.font = fontFor(slot, fit.fontSize);
  ctx.textBaseline = 'middle';
  ctx.textAlign = slot.align ?? 'center';
  ctx.fillStyle = slot.color ?? '#000';
  const totalH = fit.lines.length * fit.lineHeightPx;
  const slack = slot.h - totalH;
  const top = B + slot.y + (slot.valign === 'top' ? 0 : slot.valign === 'bottom' ? slack : slack / 2);
  const x = B + (slot.align === 'left' ? slot.x : slot.align === 'right' ? slot.x + slot.w : slot.x + slot.w / 2);
  fit.lines.forEach((line, i) => {
    const y = top + fit.lineHeightPx * (i + 0.5);
    if (slot.strokeColor) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(4, fit.fontSize / 8);
      ctx.strokeStyle = slot.strokeColor;
      ctx.strokeText(line, x, y);
    }
    ctx.fillText(line, x, y);
  });
  ctx.restore();
  return fit;
}

async function tryLoad(env: CardCanvasEnv, src: string | null | undefined): Promise<CardImage | null> {
  if (!src) return null;
  try {
    return await env.loadImage(src);
  } catch (err) {
    console.warn('Trading card image failed to load, using the placeholder instead:', src.slice(0, 80), err);
    return null;
  }
}

/** One side of the card on a CARD_CANVAS_W x CARD_CANVAS_H canvas (trim + bleed). */
export async function drawCardSide(env: CardCanvasEnv, side: CardSide, input: TradingCardInput): Promise<CardCanvas> {
  const canvas = env.createCanvas(CARD_CANVAS_W, CARD_CANVAS_H);
  const ctx = ctx2d(canvas);
  const { layout } = input;
  if (side === 'front') {
    ctx.fillStyle = layout.primaryColor;
    ctx.fillRect(0, 0, CARD_CANVAS_W, CARD_CANVAS_H);
    const art = await tryLoad(env, input.frontArt);
    if (art) {
      const c = coverCrop(art.width, art.height, CARD_CANVAS_W, CARD_CANVAS_H);
      ctx.drawImage(art, c.sx, c.sy, c.sw, c.sh, 0, 0, CARD_CANVAS_W, CARD_CANVAS_H);
    }
    const overlay = await tryLoad(env, input.frontOverlayUrl || layout.frontOverlayUrl);
    if (overlay) ctx.drawImage(overlay, 0, 0, CARD_CANVAS_W, CARD_CANVAS_H);
    else drawPlaceholderFront(ctx, layout);
  } else {
    const template = await tryLoad(env, layout.backTemplateUrl);
    if (template) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, CARD_CANVAS_W, CARD_CANVAS_H);
      ctx.drawImage(template, 0, 0, CARD_CANVAS_W, CARD_CANVAS_H);
    } else {
      drawPlaceholderBack(ctx, layout);
    }
  }
  for (const slot of layout.slots) if (slot.side === side) drawTextSlot(ctx, slot, input.values);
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

/** The finished DNP 5x7 sheet (1548 x 2138): front on the top half, back on the bottom, both turned 90 degrees. */
export function composeCardSheet(env: CardCanvasEnv, front: CardCanvas, back: CardCanvas, guides = false): CardCanvas {
  const sheet = env.createCanvas(SHEET_W, SHEET_H);
  const ctx = ctx2d(sheet);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, SHEET_W, SHEET_H);
  for (const [side, card] of [['front', front], ['back', back]] as const) {
    const clip = halfClip(side);
    const t = sheetTransform(side);
    ctx.save();
    ctx.beginPath();
    ctx.rect(clip.x, clip.y, clip.w, clip.h);
    ctx.clip();
    ctx.translate(t.translateX, t.translateY);
    ctx.rotate(t.rotation);
    ctx.drawImage(card as unknown as CanvasImageSource, 0, 0);
    ctx.restore();
  }
  if (guides) {
    ctx.save();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,90,255,0.9)';
    ctx.strokeRect(PAPER_X, PAPER_Y, PAPER_W, PAPER_H);
    ctx.strokeStyle = 'rgba(230,0,0,0.95)';
    ctx.beginPath();
    ctx.moveTo(0, CUT_Y);
    ctx.lineTo(SHEET_W, CUT_Y);
    ctx.stroke();
    ctx.restore();
  }
  return sheet;
}

/** What the guest sees and shares: front and back side by side, upright, trimmed. */
export function composeCardPreview(env: CardCanvasEnv, front: CardCanvas, back: CardCanvas): CardCanvas {
  const gap = 60;
  const margin = 50;
  const canvas = env.createCanvas(margin * 2 + CARD_W * 2 + gap, margin * 2 + CARD_H);
  const ctx = ctx2d(canvas);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(front as unknown as CanvasImageSource, B, B, CARD_W, CARD_H, margin, margin, CARD_W, CARD_H);
  ctx.drawImage(back as unknown as CanvasImageSource, B, B, CARD_W, CARD_H, margin + CARD_W + gap, margin, CARD_W, CARD_H);
  return canvas;
}

export async function buildTradingCard(env: CardCanvasEnv, input: TradingCardInput): Promise<TradingCardCanvases> {
  const [front, back] = await Promise.all([drawCardSide(env, 'front', input), drawCardSide(env, 'back', input)]);
  return {
    front,
    back,
    sheet: composeCardSheet(env, front, back, input.guides === true),
    preview: composeCardPreview(env, front, back),
  };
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
  /** Front + back side by side (JPEG data URL). Shown to the guest and shared. */
  previewDataUrl: string;
  /** The 1548 x 2138 sheet the print station prints on 5x7 (JPEG data URL). */
  sheetDataUrl: string;
}

const toJpeg = (canvas: CardCanvas, quality = 0.93): string => (canvas as unknown as HTMLCanvasElement).toDataURL('image/jpeg', quality);

/** Kiosk entry point: wait for fonts, draw, and return JPEG data URLs. */
export async function renderTradingCard(input: TradingCardInput): Promise<RenderedTradingCard> {
  try {
    await (document as Document & { fonts?: FontFaceSet }).fonts?.ready;
  } catch { /* fonts API missing: system fonts are fine */ }
  const cards = await buildTradingCard(browserCardEnv, input);
  return { previewDataUrl: toJpeg(cards.preview), sheetDataUrl: toJpeg(cards.sheet, 0.95) };
}

