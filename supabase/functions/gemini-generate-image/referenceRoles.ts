/**
 * Per-reference-image roles for gemini-generate-image.
 *
 * Each entry of prompts.reference_images is { url, strength } and may now also carry:
 *   role?:      one of REFERENCE_ROLE_KEYS (missing / "style" / unknown = today's behaviour)
 *   roleLabel?: short free-text label, used by role "custom"
 *   roleNote?:  optional free-text instruction, appended for any non-style role
 *
 * A reference with no role (or role "style") gets EXACTLY the text the function wrote before,
 * and when no reference has a non-style role the closing line is exactly the old one too.
 *
 * This file is kept identical in the AI booth and Prompt Studio (see referenceRoles.test.ts).
 * Pure TypeScript, no Deno or DOM APIs, so node --test can run it.
 */

export interface ReferenceRoleInput {
  url?: string;
  strength?: number;
  role?: string | null;
  roleLabel?: string | null;
  roleNote?: string | null;
}

export type ReferenceRoleKey =
  | "style"
  | "atmosphere"
  | "palette"
  | "character"
  | "logo"
  | "product"
  | "background"
  | "pose"
  | "texture"
  | "typography"
  | "frame"
  | "artstyle"
  | "exact"
  | "custom";

export interface ReferenceRoleInfo {
  key: ReferenceRoleKey;
  /** Dropdown label. */
  label: string;
  /** Short help shown under the dropdown. */
  hint: string;
}

export const REFERENCE_ROLES: ReferenceRoleInfo[] = [
  { key: "style", label: "Style (default)", hint: "Today's behaviour: colors, lighting and atmosphere only." },
  { key: "atmosphere", label: "Atmosphere / lighting", hint: "Lighting, mood, weather and color grade." },
  { key: "palette", label: "Color palette", hint: "Colors only." },
  { key: "character", label: "Character / costume", hint: "Outfit and look of a character; never its face." },
  { key: "logo", label: "Logo / brand mark (exact)", hint: "Reproduce the logo exactly." },
  { key: "product", label: "Product / object (exact)", hint: "Reproduce the object exactly." },
  { key: "background", label: "Background / scene", hint: "Setting, location and background elements." },
  { key: "pose", label: "Pose / composition", hint: "Pose, framing and camera angle." },
  { key: "texture", label: "Texture / material", hint: "Surface texture and materials." },
  { key: "typography", label: "Typography / lettering (exact)", hint: "Letterforms and text styling." },
  { key: "frame", label: "Frame / border / layout", hint: "Border, frame and layout design." },
  { key: "artstyle", label: "Art style / medium", hint: "Rendering technique or medium, not subject matter." },
  { key: "exact", label: "Exact copy (general)", hint: "Reproduce the content exactly as the prompt describes." },
  { key: "custom", label: "Custom…", hint: "Your own label and instruction." },
];

const ROLE_KEYS = new Set<string>(REFERENCE_ROLES.map((r) => r.key));

/** Normalizes a stored role. Missing, empty, "style" and unknown values all mean "style" (today's text). */
export function normalizeReferenceRole(role: unknown): ReferenceRoleKey {
  if (typeof role !== "string") return "style";
  const key = role.trim().toLowerCase();
  return ROLE_KEYS.has(key) ? (key as ReferenceRoleKey) : "style";
}

export function hasCustomReferenceRole(ref: ReferenceRoleInput | null | undefined): boolean {
  return !!ref && normalizeReferenceRole(ref.role) !== "style";
}

export function anyCustomReferenceRole(refs: ReadonlyArray<ReferenceRoleInput> | null | undefined): boolean {
  return Array.isArray(refs) && refs.some((r) => hasCustomReferenceRole(r));
}

const clean = (value: unknown, max: number): string => {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
};

/** Today's per-reference sentence in the AI booth, unchanged. */
export function boothStyleReferenceText(imageNum: number, strength: number): string {
  // Neutral default (Dec 16 2026): the prompt text decides how each reference is used.
  const k = imageNum - 1;
  return ` Image ${imageNum} (sent after the source) is REFERENCE IMAGE ${k}. Use it exactly as the prompt text describes for REFERENCE IMAGE ${k}. (Reference strength: ${strength}%.)`;
}

/** Today's closing line in the AI booth, unchanged. */
export const BOOTH_STYLE_CLOSING =
  ` Never copy facial features, face shape, skin tone, or identity from any reference image; the guest's face comes only from the source photo.`;

/** Closing line when at least one reference has a non-style role. The face/identity ban stays. */
export const ROLE_AWARE_CLOSING =
  ` Under no circumstances should the output contain any facial features, face shape, skin tone, hairstyle, or identity from the reference image(s), unless the prompt explicitly asks for it. Use each reference image only for the purpose stated for it.`;

const FACE_BAN = "Never copy any face, facial features, skin tone, hairstyle, or identity from it; the face comes only from Image 1.";

/**
 * Role instruction body, shared by both apps. n = the image number in the request
 * (Image 1 is the source photo, so the first reference is Image 2). k = the reference number
 * as prompt authors write it ("REFERENCE IMAGE 1" is the first reference).
 */
export function referenceRoleInstruction(ref: ReferenceRoleInput, n: number, k: number): string {
  const role = normalizeReferenceRole(ref.role);
  const note = clean(ref.roleNote, 600);
  let body: string;
  switch (role) {
    case "atmosphere":
      body = `ATMOSPHERE / LIGHTING REFERENCE. Use Image ${n} only for its lighting, mood, weather, time of day, and overall color grade. Do not copy its subjects, objects, or composition unless the prompt asks for them.`;
      break;
    case "palette":
      body = `COLOR PALETTE REFERENCE. Use Image ${n} only as the color palette: match its colors and their balance. Do not copy its subjects, objects, composition, or lighting unless the prompt asks for them.`;
      break;
    case "character":
      body = `CHARACTER / COSTUME REFERENCE. Use Image ${n} for the character's costume, outfit, colors, materials, accessories, props, and overall look, as the prompt describes, and dress the person from Image 1 in it. It is NOT a face reference: never copy the face, facial features, hair, skin tone, body type, or identity of any person or character shown in it.`;
      break;
    case "logo":
      body = `LOGO / BRAND MARK REFERENCE. Reproduce the logo or brand mark shown in Image ${n} exactly wherever the prompt places it: same shapes, geometry, proportions, spacing, and details. Treat it as a locked graphic asset, not as something to redraw, restyle, simplify, or replace with a generic symbol.`;
      break;
    case "product":
      body = `PRODUCT / OBJECT REFERENCE. Reproduce the product or object shown in Image ${n} exactly as the prompt describes: same shape, proportions, colors, materials, and details. Do not redesign or substitute it.`;
      break;
    case "background":
      body = `BACKGROUND / SCENE REFERENCE. Use Image ${n} for the setting, location, and background elements, as the prompt describes. Do not copy any people or faces from it.`;
      break;
    case "pose":
      body = `POSE / COMPOSITION REFERENCE. Use Image ${n} only for the pose, body position, framing, and camera angle, as the prompt describes. Do not copy its faces, identity, clothing, or background unless the prompt asks for them.`;
      break;
    case "texture":
      body = `TEXTURE / MATERIAL REFERENCE. Use Image ${n} only for its surface textures and materials (for example paper, fabric, metal, foil, or grain). Do not copy its subjects or composition.`;
      break;
    case "typography":
      body = `TYPOGRAPHY / LETTERING REFERENCE. Use Image ${n} for the letterforms, font style, and text treatment, as the prompt describes. Use the exact wording given in the prompt; do not copy words from Image ${n} unless the prompt says so.`;
      break;
    case "frame":
      body = `FRAME / BORDER / LAYOUT REFERENCE. Use Image ${n} for the frame, border, and layout design, as the prompt describes. Do not copy any faces from it.`;
      break;
    case "artstyle":
      body = `ART STYLE / MEDIUM REFERENCE. Use Image ${n} for its rendering technique, medium, and artistic style (for example illustration, painting, 3D, or film look), as the prompt describes. Do not copy its subjects, faces, or composition unless the prompt asks for them.`;
      break;
    case "exact":
      body = `EXACT REFERENCE. Reproduce the content of Image ${n} exactly as the prompt describes, keeping its shapes, proportions, colors, and details. Do not restyle, simplify, or reinterpret it.`;
      break;
    case "custom": {
      const label = clean(ref.roleLabel, 80);
      body = label
        ? `CUSTOM REFERENCE (${label}). Use Image ${n} as the prompt describes for this purpose.`
        : `CUSTOM REFERENCE. Use Image ${n} as the prompt describes.`;
      break;
    }
    default:
      body = "";
  }
  if (role !== "character") body += ` ${FACE_BAN}`;
  if (note) body += ` Note: ${note.replace(/[.!?]$/, "")}.`;
  return body;
}

/**
 * AI booth: the sentence for reference index i (0-based) which is Image i+2.
 * No role / "style" -> byte-identical to today's text.
 */
export function boothReferenceText(ref: ReferenceRoleInput, i: number): string {
  const imageNum = i + 2;
  if (!hasCustomReferenceRole(ref)) {
    return boothStyleReferenceText(imageNum, ref.strength ?? 30);
  }
  const strength = ref.strength ?? 30;
  return ` Image ${imageNum} (sent after the source) is REFERENCE IMAGE ${i + 1}. ${referenceRoleInstruction(ref, imageNum, i + 1)} (Reference strength setting: ${strength}%.)`;
}

/** AI booth: closing line after all references. All style -> byte-identical to today. */
export function boothReferenceClosing(refs: ReadonlyArray<ReferenceRoleInput> | null | undefined): string {
  return anyCustomReferenceRole(refs) ? ROLE_AWARE_CLOSING : BOOTH_STYLE_CLOSING;
}

/**
 * Prompt Studio (gemini-generate and batch-process) writes one block that describes all
 * references together. These are the two lines of that block that limit references to style.
 */
export function studioReferenceLines(refs: ReadonlyArray<ReferenceRoleInput>): { usageLine: string; banLine: string; styleOnlyTail: string } | null {
  if (!anyCustomReferenceRole(refs)) return null;
  const lines = refs.map((ref, i) => {
    const n = i + 2;
    if (!hasCustomReferenceRole(ref)) {
      return `- Image ${n} (REFERENCE IMAGE ${i + 1}) is a STYLE REFERENCE. Use it ONLY for lighting, color grading, mood, composition, texture, and artistic direction.`;
    }
    return `- Image ${n} (REFERENCE IMAGE ${i + 1}) is a ${referenceRoleInstruction(ref, n, i + 1)}`;
  });
  return {
    usageLine: `- The reference images (sent AFTER the source photo) are used as follows:\n${lines.join("\n")}`,
    banLine: `- UNDER NO CIRCUMSTANCES should the output contain any facial features, face shape, skin tone, hairstyle, expression, or identity from the reference image(s), unless the prompt explicitly asks for it. Use each reference image only for the purpose stated for it.`,
    styleOnlyTail: "influenced by the reference image(s) as stated above",
  };
}

/** Short description of one reference's role, for the prompt assistant. */
export function describeReferenceRole(ref: ReferenceRoleInput, k: number): string {
  const role = normalizeReferenceRole(ref.role);
  const info = REFERENCE_ROLES.find((r) => r.key === role);
  const label = clean(ref.roleLabel, 80);
  const note = clean(ref.roleNote, 600);
  let text = `REFERENCE IMAGE ${k}: ${role === "style" ? "Style (default: colors, lighting, atmosphere)" : info?.label ?? role}`;
  if (role === "custom" && label) text += ` - ${label}`;
  if (role !== "style" && note) text += ` (note: ${note})`;
  return text;
}

/**
 * Prompt assistant: extra user-message block listing each reference's role.
 * Returns "" when there are no references or none has a non-style role, so the
 * assistant request is unchanged for existing prompts.
 */
export function buildReferenceRolesAssistantBlock(refs: unknown): string {
  if (!Array.isArray(refs) || refs.length === 0) return "";
  const list = refs.filter((r) => r && typeof r === "object") as ReferenceRoleInput[];
  if (!anyCustomReferenceRole(list)) return "";
  return [
    "REFERENCE IMAGE ROLES (set on this prompt's reference images; the image model is told each reference's purpose):",
    ...list.map((r, i) => `- ${describeReferenceRole(r, i + 1)}`),
    "Keep every mention and label of REFERENCE IMAGE 1, 2, ... exactly as numbered, and keep the prompt's instructions for each reference consistent with its role above. Do not renumber, swap, merge, or drop references, and do not describe a logo, costume, or other exact reference as only a style, color, or atmosphere reference.",
  ].join("\n");
}
