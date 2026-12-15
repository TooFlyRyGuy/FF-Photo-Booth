// Trading card mode: pure layout math and prompt helpers for a 2.5x3.5 in trading card (front + back) printed on a DNP 5x7 sheet.
// No DOM and no app imports (other than types), so it runs under node --test.
//
// The AI draws ALL the text and art for both sides (two separate generations: front and back).
// The app only crops, frames (overlay PNGs) and lays the two cards out on the print sheet.
//
// Sheet geometry (DNP 5x7 print area at 300 dpi, the size FF-Print-Station prints as-is):
//   sheet 1548 x 2138 px, paper 1500 x 2100 px centred in it (24 px / 19 px overscan),
//   the printer's 2-up cut is the middle of the paper: y = 1069.
// Each half is a 3.5x5 piece lying landscape (1500 x 1050 px of paper) and holds ONE complete trading card:
//   the FRONT on the left and the BACK on the right, each an upright portrait 2.5x3.5 card (750 x 1050 px trim).
//   Staff cut each piece down the middle (x = 774) with a paper trimmer and slide front and back back to back into a
//   penny sleeve. The bottom half is a second copy of the same card, so one 5x7 print gives two cards.
// Nothing is rotated on the sheet. FF-Print-Station splits the sheet at y = 1069 and turns each half a quarter turn
// onto a portrait 3.5x5 page (see TradingCards.cs); that does not depend on what is inside the halves.

import type { PromptCustomField } from '../types.ts';
import { substitutePromptVariables } from './promptVariables.ts';
import {
  DEFAULT_SAFE_MARGIN_PERCENT, MAX_SAFE_MARGIN_PERCENT, MIN_SAFE_MARGIN_PERCENT,
  clampMarginPercent, defaultSideMargins, hasSideMargins, normalizeSideMargins,
  type MarginSource, type SideMargins,
} from './cardSafeArea.ts';

export {
  DEFAULT_SAFE_MARGIN_PERCENT, MAX_SAFE_MARGIN_PERCENT, MIN_SAFE_MARGIN_PERCENT,
  type MarginSource, type SideMargins,
};

/** Card trim size at 300 dpi (2.5 x 3.5 in, a standard trading card). */
export const CARD_W = 750;
export const CARD_H = 1050;
/** Extra art drawn around the trim so overscan and cutter drift never show white. */
export const CARD_BLEED = 24;
/** The card canvas (trim + bleed on every side). Overlay / template PNGs are drawn to this size. */
export const CARD_CANVAS_W = CARD_W + CARD_BLEED * 2; // 798
export const CARD_CANVAS_H = CARD_H + CARD_BLEED * 2; // 1098

export const SHEET_W = 1548;
export const SHEET_H = 2138;
export const PAPER_W = 1500;
export const PAPER_H = 2100;
export const PAPER_X = Math.round((SHEET_W - PAPER_W) / 2); // 24
export const PAPER_Y = Math.round((SHEET_H - PAPER_H) / 2); // 19
/** The printer's 3.5x5 cut: the middle of the paper. */
export const CUT_Y = PAPER_Y + PAPER_H / 2; // 1069
/** The hand cut (paper trimmer) between the front and the back of each piece: the middle of the sheet. */
export const CENTER_X = PAPER_X + CARD_W; // 774
/** One sheet prints the same card twice: top half and bottom half. */
export const CARD_COPIES_PER_SHEET = 2;

/**
 * Keep content this far (px, trim space) from every card edge. 0.125 in covers the paper edge and the hand-trim
 * drift on the cut side (a hand cut is good to about a millimetre, 12 px).
 */
export const CARD_SAFE_INSET = 38;
/** The guide area for the print-sheet preview (green box). Same for front and back. */
export const CARD_SAFE_RECT = { x: CARD_SAFE_INSET, y: CARD_SAFE_INSET, w: CARD_W - CARD_SAFE_INSET * 2, h: CARD_H - CARD_SAFE_INSET * 2 };

/** The booth's image function has no 7:10 ratio, so both sides are generated at 2:3 and cover-cropped. */
export const CARD_AI_ASPECT = '2:3' as const;
export const CARD_MODE = 'card';
export const CARD_PRINT_PAPER_SIZE = '5x7';
export const CARD_LAYOUT_FIELD_TYPE = 'card_layout';
export const CARD_LAYOUT_FIELD_ID = '__card_layout__';
/** A card is two AI generations (front + back), so it costs two photos' worth of credits. */
export const CARD_GENERATIONS = 2;

/** Old layouts (before per-side margins) stored one margin of 4-20% and a front bottom band of 0-30%. */
const LEGACY_MAX_MARGIN_PERCENT = 20;
const LEGACY_MAX_BOTTOM_BAND_PERCENT = 30;

export type CardSide = 'front' | 'back';

export const DEFAULT_CARD_POSITIONS = [
  'Pitcher', 'Catcher', 'First Base', 'Second Base', 'Third Base', 'Shortstop',
  'Left Field', 'Center Field', 'Right Field', 'Designated Hitter',
];

/**
 * Front prompt (the prompt's normal promptText). Variables: the prompt's guest fields. The safe-area instruction
 * is not part of the prompt: the booth appends it as a separate paragraph when the card is generated.
 */
export const DEFAULT_CARD_PROMPT_TEXT =
  'the FRONT of a professional baseball trading card. Show this person as a {position} for the {team}, wearing a {team} baseball uniform with the number {jersey_number}, in a dynamic action pose or confident portrait (waist-up) at a ballpark with stadium lights, vivid colour, sharp detail. ' +
  'Include classic card lettering on the artwork: the player name "{player_name}" in large bold letters, with "{team}" and "{position}" smaller underneath, and the jersey number {jersey_number} in a small badge. Spell every word exactly as written in quotes and make all lettering crisp and fully legible. ' +
  'If reference images are supplied, follow them for the visual style of the card art. ' +
  'Do not draw a card border or frame of your own.';

/** Back prompt, stored in the hidden card-layout entry. The booth sends the guest photo and the prompt's reference images with it. */
export const DEFAULT_CARD_BACK_PROMPT =
  'the BACK of a classic vintage baseball trading card for this same player, in a flat vertical card-back layout on cream cardboard stock with navy blue and red ink. Top: a header band with the player name "{player_name}" in bold letters, and under it "{position} • {team} • #{jersey_number}". ' +
  'Place a small round headshot of the person from Image 1 (keep their face accurate) in the top-right of the header; this small headshot is the only photograph on the card. ' +
  'Below the header: a neat stats table titled "Season Stats" with the columns AVG, HR, RBI and SB and a few plausible fun made-up rows, then a "Scouting Report" box with two short upbeat family-friendly sentences about {player_name}. At the very bottom a thin footer line: "Official AI Trading Card". ' +
  'If reference images are supplied, use them as the style guide for this card back: match their colours, paper texture, typography and overall design feel (style only, never copy a face from them). ' +
  'Spell every word exactly as written and keep all lettering crisp and legible. ' +
  'Do not draw a frame of your own.';

export interface CardLayoutConfig {
  version: 2;
  /** Front frame PNG (transparent window), drawn over the AI front art. Empty = built-in placeholder frame. */
  frontOverlayUrl?: string | null;
  /** Back template PNG (transparent window), drawn over the AI back art. Empty = built-in placeholder frame. */
  backTemplateUrl?: string | null;
  /** Prompt for the AI back image. The front prompt is the prompt's own promptText. */
  backPrompt: string;
  /** FRONT: how far in from each edge the AI must keep text and key content (percent; top/bottom of height, left/right of width). */
  frontMargins: SideMargins;
  /** BACK: same, for the back image. */
  backMargins: SideMargins;
  /** Where the front margins came from: measured from the overlay, typed in, an old layout, or the default. */
  frontMarginsSource: MarginSource;
  backMarginsSource: MarginSource;
  /** Colours for the built-in placeholder frames. */
  primaryColor: string;
  accentColor: string;
  borderColor: string;
}

export const DEFAULT_CARD_LAYOUT: CardLayoutConfig = {
  version: 2,
  frontOverlayUrl: null,
  backTemplateUrl: null,
  backPrompt: DEFAULT_CARD_BACK_PROMPT,
  frontMargins: defaultSideMargins(),
  backMargins: defaultSideMargins(),
  frontMarginsSource: 'default',
  backMarginsSource: 'default',
  primaryColor: '#0b2545',
  accentColor: '#c1121f',
  borderColor: '#ffffff',
};

/** Starter fields for a new card prompt: name, team, position and number, all with max lengths. */
export const defaultCardFields = (): PromptCustomField[] => [
  { id: 'card-player-name', label: 'Your name', placeholder: 'player_name', type: 'text', required: true, maxLength: 20 },
  { id: 'card-team', label: 'Team name', placeholder: 'team', type: 'text', required: true, maxLength: 18 },
  { id: 'card-position', label: 'Position', placeholder: 'position', type: 'select', required: true, options: [...DEFAULT_CARD_POSITIONS] },
  { id: 'card-number', label: 'Jersey number', placeholder: 'jersey_number', type: 'number', required: true, maxLength: 2 },
  cardLayoutField(DEFAULT_CARD_LAYOUT),
];

// ---------------------------------------------------------------------------
// Storing the layout on the prompt (inside prompts.custom_fields jsonb, no schema change)
// ---------------------------------------------------------------------------

type FieldLike = { type?: string | null; id?: string; placeholder?: string } & Record<string, unknown>;

export const isCardLayoutField = (field: { type?: string | null } | null | undefined): boolean =>
  field?.type === CARD_LAYOUT_FIELD_TYPE;

export function cardLayoutField(layout: CardLayoutConfig): PromptCustomField {
  return {
    id: CARD_LAYOUT_FIELD_ID,
    label: 'Trading card layout',
    placeholder: '',
    type: CARD_LAYOUT_FIELD_TYPE,
    cardLayout: layout,
  } as PromptCustomField;
}

/** The prompt's fields without the hidden layout entry (what the variable builder edits). */
export function withoutCardLayout<T extends { type?: string | null }>(fields: readonly T[] | null | undefined): T[] {
  return (fields || []).filter(field => !isCardLayoutField(field));
}

/** Replace (or add) the layout entry, keeping every other field in order. */
export function setCardLayout(fields: readonly PromptCustomField[] | null | undefined, layout: Partial<CardLayoutConfig>): PromptCustomField[] {
  return [...withoutCardLayout(fields || []), cardLayoutField(normalizeCardLayout(layout))];
}

const str = (value: unknown, fallback: string): string => (typeof value === 'string' && value.trim() !== '' ? value : fallback);
const clampNumber = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;

const MARGIN_SOURCES: readonly MarginSource[] = ['default', 'legacy', 'detected', 'manual'];

/**
 * Margins for one side of a saved layout. New layouts store four values. Old layouts stored one margin (and a
 * front bottom band), which map to the same value on every side (the front bottom adds the band).
 */
function readSideMargins(src: Record<string, unknown>, side: CardSide): { margins: SideMargins; source: MarginSource } {
  const saved = src[side === 'front' ? 'frontMargins' : 'backMargins'];
  if (hasSideMargins(saved)) {
    const raw = src[side === 'front' ? 'frontMarginsSource' : 'backMarginsSource'];
    const source = MARGIN_SOURCES.includes(raw as MarginSource) ? (raw as MarginSource) : 'manual';
    return { margins: normalizeSideMargins(saved), source };
  }
  if (typeof src.safeMarginPercent === 'number' && Number.isFinite(src.safeMarginPercent)) {
    const margin = clampNumber(src.safeMarginPercent, MIN_SAFE_MARGIN_PERCENT, LEGACY_MAX_MARGIN_PERCENT, DEFAULT_SAFE_MARGIN_PERCENT);
    const band = side === 'front' ? clampNumber(src.frontBottomBandPercent, 0, LEGACY_MAX_BOTTOM_BAND_PERCENT, 0) : 0;
    return { margins: { top: margin, right: margin, bottom: clampMarginPercent(margin + band), left: margin }, source: 'legacy' };
  }
  return { margins: defaultSideMargins(), source: 'default' };
}

/**
 * Fill in anything missing or invalid with the defaults. Layouts saved by the first version of card
 * mode (text slots, no back prompt) load fine: the slots are ignored and the default back prompt is used.
 */
export function normalizeCardLayout(raw: unknown): CardLayoutConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const url = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
  const front = readSideMargins(src, 'front');
  const back = readSideMargins(src, 'back');
  return {
    version: 2,
    frontOverlayUrl: url(src.frontOverlayUrl),
    backTemplateUrl: url(src.backTemplateUrl),
    backPrompt: str(src.backPrompt, DEFAULT_CARD_BACK_PROMPT),
    frontMargins: front.margins,
    backMargins: back.margins,
    frontMarginsSource: front.source,
    backMarginsSource: back.source,
    primaryColor: str(src.primaryColor, DEFAULT_CARD_LAYOUT.primaryColor),
    accentColor: str(src.accentColor, DEFAULT_CARD_LAYOUT.accentColor),
    borderColor: str(src.borderColor, DEFAULT_CARD_LAYOUT.borderColor),
  };
}

/** The prompt's card layout, or the defaults when it has none. */
export function getCardLayout(fields: readonly FieldLike[] | readonly PromptCustomField[] | null | undefined): CardLayoutConfig {
  const entry = ((fields as readonly FieldLike[] | null | undefined) || []).find(field => isCardLayoutField(field));
  return normalizeCardLayout(entry ? (entry as Record<string, unknown>).cardLayout : null);
}

export function isCardPrompt(prompt: { mode?: string | null } | null | undefined): boolean {
  return prompt?.mode === CARD_MODE;
}

// ---------------------------------------------------------------------------
// Guest values and prompts
// ---------------------------------------------------------------------------

/** Strip control characters, collapse whitespace, clamp to maxLength (by characters, not UTF-16 units). */
export function sanitizeCardText(value: unknown, maxLength?: number | null): string {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\uFEFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!maxLength || maxLength < 1) return text;
  const chars = Array.from(text);
  return chars.length > maxLength ? chars.slice(0, maxLength).join('').trimEnd() : text;
}

/** Applied as the guest types: only clamps the length (keeps spaces while typing). */
export function clampFieldAnswer(field: { maxLength?: number | null }, value: string): string {
  const max = field.maxLength;
  if (!max || max < 1) return value;
  const chars = Array.from(value);
  return chars.length > max ? chars.slice(0, max).join('') : value;
}

/** Card values: every value cleaned, and clamped to that field's maxLength. */
export function cardValuesFromAnswers(
  fields: readonly PromptCustomField[] | null | undefined,
  resolved: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(resolved || {})) out[key] = sanitizeCardText(value);
  for (const field of fields || []) {
    if (!field.placeholder || isCardLayoutField(field)) continue;
    if (field.placeholder in out) out[field.placeholder] = sanitizeCardText(out[field.placeholder], field.maxLength);
  }
  return out;
}

/** The four margins as one instruction, e.g. "keep ... at least 12% of the image height down from the top edge, ...". */
export function safeAreaNote(margins: SideMargins): string {
  const m = normalizeSideMargins(margins);
  return 'SAFE AREA: a card frame covers the edges of this image, so keep every letter, face and other important element inside the safe area: ' +
    'at least ' + m.top + '% of the image height down from the top edge, ' +
    m.bottom + '% of the image height up from the bottom edge, ' +
    m.left + '% of the image width in from the left edge and ' +
    m.right + '% of the image width in from the right edge. ' +
    'The outer strips beyond those distances are plain background only.';
}

type SideLayout = Pick<CardLayoutConfig, 'frontMargins' | 'backMargins'>;

/** Placeholders that older card prompts used for the margins. They are removed before the prompt is sent. */
const OLD_SAFE_PLACEHOLDER = /\{\s*(safe_area_note|safe_margin|safe_top|safe_right|safe_bottom|safe_left|bottom_band_note)\s*\}/g;

/** Remove the old margin placeholders and tidy the spaces and blank lines they leave behind. */
export function stripOldSafePlaceholders(template: string): string {
  return (template || '')
    .replace(OLD_SAFE_PLACEHOLDER, '')
    .split('\n')
    .map(line => line.replace(/[ \t]+/g, ' ').replace(/ +([.,;:!?])/g, '$1').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The safe-area paragraph the booth appends to one side's prompt (that side's own margins). */
export function appendedSafeArea(layout: SideLayout, side: CardSide): string {
  return safeAreaNote(side === 'front' ? layout.frontMargins : layout.backMargins);
}

/**
 * Final text sent to the image model for one side: the prompt with the guest's values filled in, then ALWAYS the
 * per-side safe-area instruction as its own paragraph at the end. Old margin placeholders inside the prompt are
 * removed, so the appended paragraph is the only place the margins appear.
 */
export function buildCardPrompt(
  template: string,
  values: Record<string, string>,
  layout: SideLayout,
  side: CardSide,
): string {
  const body = substitutePromptVariables(stripOldSafePlaceholders(template), values || {})
    .split('\n')
    .map(line => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return (body ? body + '\n\n' : '') + appendedSafeArea(layout, side);
}

/** Credits for one card: two generations' worth. */
export const cardCreditCost = (perGeneration: number): number => perGeneration * CARD_GENERATIONS;

/** Credit gate before a prompt is chosen: card-only events need two photos' worth, others one. */
export const creditMultiplierForModes = (enabledModes: readonly string[] | null | undefined): number => {
  const modes = enabledModes && enabledModes.length > 0 ? enabledModes : ['photo'];
  return modes.every(mode => mode === CARD_MODE || mode === 'video') && modes.includes(CARD_MODE) ? CARD_GENERATIONS : 1;
};

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export interface Rect { x: number; y: number; w: number; h: number }

/** Source rect for a centred cover-crop of a srcW x srcH image into dstW x dstH. */
export function coverCrop(srcW: number, srcH: number, dstW: number, dstH: number): { sx: number; sy: number; sw: number; sh: number } {
  const scale = Math.max(dstW / srcW, dstH / srcH);
  const sw = dstW / scale;
  const sh = dstH / scale;
  return { sx: (srcW - sw) / 2, sy: (srcH - sh) / 2, sw, sh };
}

/**
 * Share of the 2:3 AI image's height that a cover-crop to the card canvas would remove (top and bottom together).
 * Guest cards are not cover-cropped (the whole image is fitted inside the trim, see artFitInTrim); this is only a worst-case figure.
 */
export function cardCropInfo(aiW: number, aiH: number): { cropTopBottomFraction: number } {
  const c = coverCrop(aiW, aiH, CARD_CANVAS_W, CARD_CANVAS_H);
  return { cropTopBottomFraction: 1 - c.sh / aiH };
}

/**
 * Where the whole AI image goes on the card canvas so that all of it (its own border included) is inside the
 * trim: scaled to fit the trim rectangle without distortion, centred. Leftover strips are filled by mirroring.
 */
export function artFitInTrim(srcW: number, srcH: number): Rect {
  const scale = Math.min(CARD_W / srcW, CARD_H / srcH);
  const w = srcW * scale;
  const h = srcH * scale;
  return { x: CARD_BLEED + (CARD_W - w) / 2, y: CARD_BLEED + (CARD_H - h) / 2, w, h };
}

/**
 * The guest-facing image: ONE card, front and back side by side, upright, on white. This is what the guest sees on the
 * result screen and what is saved, shared, texted and emailed. The two-copy print sheet is never shown or shared.
 */
export const CARD_PREVIEW_MARGIN = 50;
export const CARD_PREVIEW_GAP = 60;
export const CARD_PREVIEW_W = CARD_PREVIEW_MARGIN * 2 + CARD_W * 2 + CARD_PREVIEW_GAP; // 1660
export const CARD_PREVIEW_H = CARD_PREVIEW_MARGIN * 2 + CARD_H; // 1150

/** Which 3.5x5 piece of the sheet: 0 = top, 1 = bottom. Both hold the same card. */
export type CardCopy = 0 | 1;
export const CARD_COPY_INDEXES: readonly CardCopy[] = [0, 1];

/** The 3.5x5 piece the printer cuts out (lying landscape), paper pixels only. */
export function pieceRect(copy: CardCopy): Rect {
  return { x: PAPER_X, y: copy === 0 ? PAPER_Y : CUT_Y, w: PAPER_W, h: PAPER_H / 2 };
}

/** Where one card's trim (the kept part after cutting) sits on the sheet. Front = left, back = right. */
export function cardSlotRect(copy: CardCopy, side: CardSide): Rect {
  const piece = pieceRect(copy);
  return { x: piece.x + (side === 'front' ? 0 : CARD_W), y: piece.y, w: CARD_W, h: CARD_H };
}

/**
 * The part of the sheet one card may paint: its own side of the hand cut and its own side of the printer cut,
 * overscan included. The bleed past the cut lines is clipped so the neighbouring card is never painted over.
 */
export function slotClip(copy: CardCopy, side: CardSide): Rect {
  const x = side === 'front' ? 0 : CENTER_X;
  const y = copy === 0 ? 0 : CUT_Y;
  return { x, y, w: side === 'front' ? CENTER_X : SHEET_W - CENTER_X, h: copy === 0 ? CUT_Y : SHEET_H - CUT_Y };
}

/**
 * Top-left of a card canvas (CARD_CANVAS_W x CARD_CANVAS_H, bleed included) on the sheet: ctx.drawImage(card, x, y).
 * No rotation: both cards stand upright on the sheet.
 */
export function cardCanvasOrigin(copy: CardCopy, side: CardSide): { x: number; y: number } {
  const slot = cardSlotRect(copy, side);
  return { x: slot.x - CARD_BLEED, y: slot.y - CARD_BLEED };
}

/** Where a card point (trim coordinates) lands on the sheet. */
export function cardPointToSheet(copy: CardCopy, side: CardSide, x: number, y: number): { x: number; y: number } {
  const slot = cardSlotRect(copy, side);
  return { x: slot.x + x, y: slot.y + y };
}

/** Which card edge (trim coordinates) is cut by hand at the middle of the piece. */
export function cutEdgeForSide(side: CardSide): 'left' | 'right' {
  return side === 'front' ? 'right' : 'left';
}

// ---------------------------------------------------------------------------
// 4x6 card sheet: one card per sheet on the DNP driver's 3.5x5 in area of 4x6 media.
// The 1 in blank to trim off is printer media handling, NOT part of the image: the station PC's
// driver is set to 3.5x5 on 4x6 media, and the printer leaves 1 in of the 6 in length unprinted.
// ---------------------------------------------------------------------------

/** Media choice for card sheets. '5x7' (default): two cards per sheet, printer cuts. '4x6': one card, staff trim and fold. */
export type CardSheetMedia = '5x7' | '4x6';

/** 3.5 x 5 in at 300 dpi: the pair strip fills the printable width exactly, flush left. */
export const CARD_SHEET_4X6_W = PAPER_H / 2; // 1050
export const CARD_SHEET_4X6_H = 1500;
/** The fold between the back (above) and the front (below): half of the 5 in length. */
export const CARD_SHEET_4X6_FOLD_Y = CARD_SHEET_4X6_H / 2; // 750
/** The trimmed card strip spans the whole sheet width; the 1 in blank is the printer's, off the image. */
export const CARD_SHEET_4X6_STRIP_W = CARD_SHEET_4X6_W; // 1050
/** Print job paper size for a 4x6 card sheet. Cut stays 'none': staff trim the blank and fold. */
export const CARD_PRINT_PAPER_SIZE_4X6 = '4x6' as const;

/**
 * The front|back pair (the same upright strip as one 5x7 piece) rotated a quarter turn as ONE unit, flush left:
 * front ends up in the bottom half, back in the top half, fold line between them. After the blank strip is trimmed
 * off and the sheet folded (back half behind), both faces read upright when the card is turned in the hand.
 */
export const CARD_SHEET_4X6_ROTATION = -Math.PI / 2;

/** Top-left where a card canvas (CARD_CANVAS_W x CARD_CANVAS_H, bleed included) is drawn on the 4x6 sheet, pre-rotated. */
export function card4x6CanvasOrigin(side: CardSide): { x: number; y: number } {
  return {
    x: -CARD_BLEED,
    y: side === 'front'
      ? CARD_SHEET_4X6_H + CARD_BLEED
      : CARD_SHEET_4X6_H - PAPER_W / 2 + CARD_BLEED,
  };
}
