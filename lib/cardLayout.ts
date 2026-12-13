// Trading card mode: pure layout math for a 3.5x5 card printed two-up on a DNP 5x7 sheet.
// No DOM and no app imports (other than types), so it runs under \`node --test\`.
//
// Sheet geometry (DNP 5x7 print area at 300 dpi, the size FF-Print-Station prints as-is):
//   sheet 1548 x 2138 px, paper 1500 x 2100 px centred in it (24 px / 19 px overscan),
//   the printer's 2-up cut is the middle of the paper: y = 1069.
// Each half is 1500 x 1050 px = a 3.5x5 card turned 90 degrees. The front goes on the top half,
// the back on the bottom half, both rotated 90 degrees clockwise so the cut pieces turn upright
// the same way.

import type { PromptCustomField } from '../types.ts';
import { substitutePromptVariables } from './promptVariables.ts';

/** Card trim size at 300 dpi (3.5 x 5 in). Text-slot coordinates use this space. */
export const CARD_W = 1050;
export const CARD_H = 1500;
/** Extra art drawn around the trim so overscan and cutter drift never show white. */
export const CARD_BLEED = 24;
/** The card canvas (trim + bleed on every side). Overlay / template PNGs are drawn to this size. */
export const CARD_CANVAS_W = CARD_W + CARD_BLEED * 2; // 1098
export const CARD_CANVAS_H = CARD_H + CARD_BLEED * 2; // 1548

export const SHEET_W = 1548;
export const SHEET_H = 2138;
export const PAPER_W = 1500;
export const PAPER_H = 2100;
export const PAPER_X = Math.round((SHEET_W - PAPER_W) / 2); // 24
export const PAPER_Y = Math.round((SHEET_H - PAPER_H) / 2); // 19
/** The printer's 3.5x5 cut: the middle of the paper. */
export const CUT_Y = PAPER_Y + PAPER_H / 2; // 1069

/** Keep text this far (px, trim space) from the long edges (one of them is the cut line). 0.25 in. */
export const CUT_SAFE = 75;
/** Keep text this far from the short edges (outer paper edges). 0.125 in. */
export const EDGE_SAFE = 38;
/** The area every text slot must stay inside, in trim coordinates. Same for front and back. */
export const CARD_SAFE_RECT = { x: CUT_SAFE, y: EDGE_SAFE, w: CARD_W - CUT_SAFE * 2, h: CARD_H - EDGE_SAFE * 2 };

/** The booth's image function has no 7:10 ratio, so the front art is generated at 2:3 and cover-cropped. */
export const CARD_AI_ASPECT = '2:3' as const;
export const CARD_MODE = 'card';
export const CARD_PRINT_PAPER_SIZE = '5x7';
export const CARD_LAYOUT_FIELD_TYPE = 'card_layout';
export const CARD_LAYOUT_FIELD_ID = '__card_layout__';

export const CARD_FONT_STACK = '"Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';

export type CardSide = 'front' | 'back';
export type CardAlign = 'left' | 'center' | 'right';

export interface CardTextSlot {
  id: string;
  side: CardSide;
  /** Text with {placeholders} from the prompt's fields, e.g. "{team} • {position}". */
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  align?: CardAlign;
  /** Vertical placement inside the box. Default 'middle'; use 'top' for paragraphs. */
  valign?: 'top' | 'middle' | 'bottom';
  color?: string;
  /** Optional outline colour (helps text over busy art). */
  strokeColor?: string;
  fontFamily?: string;
  fontWeight?: number;
  maxFontSize?: number;
  minFontSize?: number;
  maxLines?: number;
  uppercase?: boolean;
  italic?: boolean;
}

export interface CardLayoutConfig {
  version: 1;
  /** Front frame PNG (transparent window), drawn over the AI art. Empty = built-in placeholder frame. */
  frontOverlayUrl?: string | null;
  /** Back template PNG, drawn under the back text. Empty = built-in placeholder back. */
  backTemplateUrl?: string | null;
  /** Colours for the built-in placeholder frame and back. */
  primaryColor: string;
  accentColor: string;
  borderColor: string;
  backColor: string;
  slots: CardTextSlot[];
}

export const DEFAULT_CARD_LAYOUT: CardLayoutConfig = {
  version: 1,
  frontOverlayUrl: null,
  backTemplateUrl: null,
  primaryColor: '#0b2545',
  accentColor: '#c1121f',
  borderColor: '#ffffff',
  backColor: '#f4ecd8',
  slots: [
    { id: 'front-name', side: 'front', text: '{player_name}', x: 95, y: 1258, w: 860, h: 104, align: 'center', color: '#ffffff', fontWeight: 900, maxFontSize: 96, minFontSize: 40, maxLines: 1, uppercase: true },
    { id: 'front-sub', side: 'front', text: '{team} • {position}', x: 95, y: 1366, w: 860, h: 58, align: 'center', color: '#f1d27a', fontWeight: 700, maxFontSize: 46, minFontSize: 22, maxLines: 1, uppercase: true },
    { id: 'front-number', side: 'front', text: '#{jersey_number}', x: 815, y: 70, w: 150, h: 110, align: 'center', color: '#ffffff', strokeColor: '#0b2545', fontWeight: 900, maxFontSize: 84, minFontSize: 40, maxLines: 1 },
    { id: 'back-name', side: 'back', text: '{player_name}', x: 95, y: 96, w: 860, h: 112, align: 'center', color: '#ffffff', fontWeight: 900, maxFontSize: 92, minFontSize: 40, maxLines: 1, uppercase: true },
    { id: 'back-meta', side: 'back', text: '#{jersey_number} • {position}', x: 95, y: 214, w: 860, h: 56, align: 'center', color: '#f1d27a', fontWeight: 700, maxFontSize: 46, minFontSize: 24, maxLines: 1, uppercase: true },
    { id: 'back-team', side: 'back', text: '{team}', x: 95, y: 272, w: 860, h: 52, align: 'center', color: '#ffffff', fontWeight: 600, maxFontSize: 42, minFontSize: 22, maxLines: 1, uppercase: true },
    { id: 'back-heading', side: 'back', text: 'Scouting Report', x: 120, y: 420, w: 810, h: 56, align: 'left', color: '#c1121f', fontWeight: 900, maxFontSize: 46, minFontSize: 30, maxLines: 1, uppercase: true },
    { id: 'back-blurb', side: 'back', text: '{blurb}', x: 120, y: 490, w: 810, h: 560, align: 'left', valign: 'top', color: '#1b1b1b', fontWeight: 500, maxFontSize: 54, minFontSize: 28, maxLines: 9 },
    { id: 'back-footer', side: 'back', text: 'Official AI Trading Card', x: 95, y: 1360, w: 860, h: 50, align: 'center', color: '#0b2545', fontWeight: 700, maxFontSize: 36, minFontSize: 22, maxLines: 1, uppercase: true },
  ],
};

export const DEFAULT_CARD_POSITIONS = [
  'Pitcher', 'Catcher', 'First Base', 'Second Base', 'Third Base', 'Shortstop',
  'Left Field', 'Center Field', 'Right Field', 'Designated Hitter',
];

/** Starter fields for a new card prompt: name, team, position, number (all with max lengths) and an AI back blurb. */
export const defaultCardFields = (): PromptCustomField[] => [
  { id: 'card-player-name', label: 'Your name', placeholder: 'player_name', type: 'text', required: true, maxLength: 20 },
  { id: 'card-team', label: 'Team name', placeholder: 'team', type: 'text', required: true, maxLength: 18 },
  { id: 'card-position', label: 'Position', placeholder: 'position', type: 'select', required: true, options: [...DEFAULT_CARD_POSITIONS] },
  { id: 'card-number', label: 'Jersey number', placeholder: 'jersey_number', type: 'number', required: true, maxLength: 2 },
  {
    id: 'card-blurb', label: 'Back of card blurb (AI)', placeholder: 'blurb', type: 'text', maxLength: 180,
    aiGenerated: true,
    aiPrompt: 'Write a fun, family-friendly two-sentence baseball card scouting report about {player_name}, the {position} for the {team}, wearing number {jersey_number}. No hashtags, no emojis, no quotation marks, under 170 characters.',
  },
  cardLayoutField(DEFAULT_CARD_LAYOUT),
];

export const DEFAULT_CARD_PROMPT_TEXT =
  'a classic professional baseball trading card portrait of this person as a {position} for the {team}, wearing a {team} baseball uniform with the number {jersey_number}, ballpark background with stadium lights, vivid colour, waist-up, facing the camera. Do not add any captions, names, borders or card frames. Keep the bottom fifth of the image simple so a nameplate can sit on it.';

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
export function setCardLayout(fields: readonly PromptCustomField[] | null | undefined, layout: CardLayoutConfig): PromptCustomField[] {
  return [...withoutCardLayout(fields || []), cardLayoutField(normalizeCardLayout(layout))];
}

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const str = (value: unknown, fallback: string): string => (typeof value === 'string' && value.trim() !== '' ? value : fallback);

export function normalizeSlot(raw: unknown, index = 0): CardTextSlot | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (s.side !== 'front' && s.side !== 'back') return null;
  if (typeof s.text !== 'string') return null;
  const x = isFiniteNumber(s.x) ? Math.min(Math.max(0, s.x), CARD_W - 1) : 0;
  const y = isFiniteNumber(s.y) ? Math.min(Math.max(0, s.y), CARD_H - 1) : 0;
  const w = isFiniteNumber(s.w) ? Math.min(Math.max(1, s.w), CARD_W - x) : CARD_W - x;
  const h = isFiniteNumber(s.h) ? Math.min(Math.max(1, s.h), CARD_H - y) : 60;
  const maxFontSize = isFiniteNumber(s.maxFontSize) ? Math.max(6, s.maxFontSize) : 48;
  const minFontSize = isFiniteNumber(s.minFontSize) ? Math.min(Math.max(6, s.minFontSize), maxFontSize) : Math.min(20, maxFontSize);
  const align: CardAlign = s.align === 'left' || s.align === 'right' ? s.align : 'center';
  return {
    id: str(s.id, `slot-${index + 1}`),
    side: s.side,
    text: s.text,
    x, y, w, h,
    align,
    valign: s.valign === 'top' || s.valign === 'bottom' ? s.valign : 'middle',
    color: str(s.color, '#000000'),
    strokeColor: typeof s.strokeColor === 'string' && s.strokeColor ? s.strokeColor : undefined,
    fontFamily: str(s.fontFamily, CARD_FONT_STACK),
    fontWeight: isFiniteNumber(s.fontWeight) ? s.fontWeight : 700,
    maxFontSize,
    minFontSize,
    maxLines: isFiniteNumber(s.maxLines) ? Math.max(1, Math.floor(s.maxLines)) : 1,
    uppercase: s.uppercase === true,
    italic: s.italic === true,
  };
}

/** Fill in anything missing or invalid with the defaults. */
export function normalizeCardLayout(raw: unknown): CardLayoutConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const slotsRaw = Array.isArray(src.slots) ? src.slots : null;
  const slots = slotsRaw
    ? slotsRaw.map((slot, i) => normalizeSlot(slot, i)).filter((slot): slot is CardTextSlot => !!slot)
    : DEFAULT_CARD_LAYOUT.slots.map(slot => ({ ...slot }));
  const url = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
  return {
    version: 1,
    frontOverlayUrl: url(src.frontOverlayUrl),
    backTemplateUrl: url(src.backTemplateUrl),
    primaryColor: str(src.primaryColor, DEFAULT_CARD_LAYOUT.primaryColor),
    accentColor: str(src.accentColor, DEFAULT_CARD_LAYOUT.accentColor),
    borderColor: str(src.borderColor, DEFAULT_CARD_LAYOUT.borderColor),
    backColor: str(src.backColor, DEFAULT_CARD_LAYOUT.backColor),
    slots,
  };
}

/** The prompt's card layout, or the defaults when it has none. */
export function getCardLayout(fields: readonly FieldLike[] | readonly PromptCustomField[] | null | undefined): CardLayoutConfig {
  const entry = (fields as readonly FieldLike[] | null | undefined || []).find(field => isCardLayoutField(field));
  return normalizeCardLayout(entry ? (entry as Record<string, unknown>).cardLayout : null);
}

export function isCardPrompt(prompt: { mode?: string | null } | null | undefined): boolean {
  return prompt?.mode === CARD_MODE;
}

// ---------------------------------------------------------------------------
// Guest text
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

/** Card values: every field's value cleaned and clamped to that field's maxLength. */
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

const SEPARATORS = '•·|,\\-–—/';

/**
 * Fill a slot's text from the values. Missing placeholders become empty, and leftover separators
 * ("• •", a trailing "•", a lone "#") are cleaned up so a blank field never leaves junk on the card.
 */
export function renderSlotText(template: string, values: Record<string, string>): string {
  let text = substitutePromptVariables(template || '', values || {});
  text = text.replace(/\{[^{}]*\}/g, '');
  text = text.replace(/#(?![\p{L}\p{N}])/gu, '');
  text = text.replace(new RegExp(`([•·|])(\\s*[${SEPARATORS}]\\s*)+`, 'g'), '$1 ');
  text = text.replace(/\s+/g, ' ');
  text = text.replace(new RegExp(`^[\\s${SEPARATORS}]+|[\\s${SEPARATORS}]+$`, 'g'), '');
  return text.trim();
}

// ---------------------------------------------------------------------------
// Text fit
// ---------------------------------------------------------------------------

export type MeasureText = (text: string, fontSize: number) => number;

export interface FitTextInput {
  text: string;
  width: number;
  height: number;
  maxFontSize: number;
  minFontSize: number;
  maxLines?: number;
  lineHeight?: number;
  measure: MeasureText;
}

export interface FitTextResult {
  fontSize: number;
  lines: string[];
  truncated: boolean;
  lineHeightPx: number;
}

const ELLIPSIS = '…';

function wrapWords(words: string[], width: number, size: number, measure: MeasureText, maxLines: number): string[] | null {
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (measure(word, size) > width) return null;
    const candidate = current ? current + ' ' + word : word;
    if (measure(candidate, size) <= width) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines) return null;
    }
  }
  if (current) lines.push(current);
  return lines.length <= maxLines ? lines : null;
}

function ellipsize(text: string, width: number, size: number, measure: MeasureText): string {
  if (measure(text, size) <= width) return text;
  const chars = Array.from(text);
  while (chars.length > 0 && measure(chars.join('').trimEnd() + ELLIPSIS, size) > width) chars.pop();
  return chars.length ? chars.join('').trimEnd() + ELLIPSIS : '';
}

/**
 * Largest font size (stepping down 2 px from maxFontSize) at which the text wraps into the box
 * within maxLines. If even minFontSize does not fit, the text is wrapped at minFontSize, words
 * longer than the box are broken, and the last line gets an ellipsis.
 */
export function fitTextToBox(input: FitTextInput): FitTextResult {
  const lineHeight = input.lineHeight ?? 1.12;
  const text = sanitizeCardText(input.text);
  const maxSize = Math.max(1, Math.floor(input.maxFontSize));
  const minSize = Math.max(1, Math.min(maxSize, Math.floor(input.minFontSize)));
  const linesFor = (size: number) => Math.max(1, Math.min(input.maxLines ?? 1, Math.floor(input.height / (size * lineHeight)) || 1));
  if (!text) return { fontSize: maxSize, lines: [], truncated: false, lineHeightPx: maxSize * lineHeight };
  const words = text.split(' ');

  for (let size = maxSize; size >= minSize; size -= 2) {
    const maxLines = linesFor(size);
    const lines = wrapWords(words, input.width, size, input.measure, maxLines);
    if (lines && lines.length * size * lineHeight <= input.height + 0.5) {
      return { fontSize: size, lines, truncated: false, lineHeightPx: size * lineHeight };
    }
  }

  // Did not fit: wrap at the minimum size, breaking long words, then ellipsize the last line.
  const size = minSize;
  const maxLines = linesFor(size);
  const pieces: string[] = [];
  for (const word of words) {
    if (input.measure(word, size) <= input.width) { pieces.push(word); continue; }
    let chunk = '';
    for (const ch of Array.from(word)) {
      if (chunk && input.measure(chunk + ch, size) > input.width) { pieces.push(chunk); chunk = ch; } else { chunk += ch; }
    }
    if (chunk) pieces.push(chunk);
  }
  const lines: string[] = [];
  let current = '';
  let overflow = false;
  for (let i = 0; i < pieces.length; i++) {
    const candidate = current ? current + ' ' + pieces[i] : pieces[i];
    if (input.measure(candidate, size) <= input.width) { current = candidate; continue; }
    lines.push(current);
    current = pieces[i];
    if (lines.length === maxLines) { overflow = true; current = [current, ...pieces.slice(i + 1)].join(' '); break; }
  }
  if (!overflow) {
    if (current) lines.push(current);
    return { fontSize: size, lines, truncated: false, lineHeightPx: size * lineHeight };
  }
  const last = lines.pop() ?? '';
  lines.push(ellipsize(last + ' ' + current, input.width, size, input.measure));
  return { fontSize: size, lines, truncated: true, lineHeightPx: size * lineHeight };
}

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

/** The half of the paper each side prints on (sheet px). Front = top, back = bottom. */
export function halfRect(side: CardSide): Rect {
  return { x: PAPER_X, y: side === 'front' ? PAPER_Y : CUT_Y, w: PAPER_W, h: PAPER_H / 2 };
}

/** The part of the sheet a side may paint (its half, up to the cut line, overscan included). */
export function halfClip(side: CardSide): Rect {
  return side === 'front' ? { x: 0, y: 0, w: SHEET_W, h: CUT_Y } : { x: 0, y: CUT_Y, w: SHEET_W, h: SHEET_H - CUT_Y };
}

/**
 * Canvas transform that draws a card canvas (CARD_CANVAS_W x CARD_CANVAS_H, bleed included) onto its
 * half, rotated 90 degrees clockwise: ctx.translate(translateX, translateY); ctx.rotate(rotation);
 * ctx.drawImage(card, 0, 0).
 */
export function sheetTransform(side: CardSide): { translateX: number; translateY: number; rotation: number } {
  const half = halfRect(side);
  return { translateX: half.x + half.w + CARD_BLEED, translateY: half.y - CARD_BLEED, rotation: Math.PI / 2 };
}

/** Where a card point (trim coordinates) lands on the sheet. Same maths as sheetTransform. */
export function cardPointToSheet(side: CardSide, x: number, y: number): { x: number; y: number } {
  const half = halfRect(side);
  return { x: half.x + half.w - y, y: half.y + x };
}

/** Which card edge (trim coordinates) lies on the printer's cut line. */
export function cutEdgeForSide(side: CardSide): 'left' | 'right' {
  return side === 'front' ? 'right' : 'left';
}

export interface SafeZoneIssue { slotId: string; side: CardSide; message: string }

/** Slots that stick out of the safe area (too close to the cut line or the paper edge). */
export function safeZoneIssues(layout: CardLayoutConfig): SafeZoneIssue[] {
  const s = CARD_SAFE_RECT;
  const issues: SafeZoneIssue[] = [];
  for (const slot of layout.slots) {
    const problems: string[] = [];
    if (slot.x < s.x) problems.push(`left edge is ${Math.round(s.x - slot.x)} px past the safe line`);
    if (slot.x + slot.w > s.x + s.w) problems.push(`right edge is ${Math.round(slot.x + slot.w - (s.x + s.w))} px past the safe line`);
    if (slot.y < s.y) problems.push(`top is ${Math.round(s.y - slot.y)} px past the safe line`);
    if (slot.y + slot.h > s.y + s.h) problems.push(`bottom is ${Math.round(slot.y + slot.h - (s.y + s.h))} px past the safe line`);
    if (problems.length) issues.push({ slotId: slot.id, side: slot.side, message: problems.join('; ') });
  }
  return issues;
}

/** Placeholders the layout uses, e.g. ['player_name', 'team']. */
export function slotPlaceholders(layout: CardLayoutConfig): string[] {
  const names = new Set<string>();
  for (const slot of layout.slots) for (const m of slot.text.matchAll(/\{([^{}]+)\}/g)) names.add(m[1]);
  return [...names];
}

/** Sample values for the admin preview and test sheet. */
export const SAMPLE_CARD_VALUES: Record<string, string> = {
  player_name: 'Jordan Rivera',
  team: 'Petaluma Comets',
  position: 'Shortstop',
  jersey_number: '7',
  blurb: 'A human highlight reel with a glove like a vacuum. Jordan once turned a triple play during the seventh-inning stretch and still made it back for nachos.',
};
