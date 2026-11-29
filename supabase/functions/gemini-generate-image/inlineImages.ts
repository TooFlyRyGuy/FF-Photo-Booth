// Helpers for sending booth images to Gemini inline (base64 in the generateContent request),
// the way Prompt Studio's gemini-generate does, instead of uploading each one to the Gemini File API
// first. Pure functions only (no Deno APIs), so they can be unit-tested from Node.

/**
 * Gemini rejects a generateContent request over 20 MB in total. Stay well under it so the prompt text,
 * JSON and safety settings always fit. Images that would push the request past this go through the
 * File API instead (the old path, kept as a fallback).
 */
export const MAX_INLINE_REQUEST_BYTES = 18 * 1024 * 1024;

const SUPPORTED_INLINE_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/heic',
  'image/heif',
]);

/** Same rule as before for the File API: anything that isn't a known image type is sent as JPEG. */
export function normalizeImageMime(raw: string | null | undefined): string {
  const mime = String(raw || '').split(';')[0].trim().toLowerCase();
  if (mime === 'image/jpg') return 'image/jpeg';
  return SUPPORTED_INLINE_MIME.has(mime) ? mime : 'image/jpeg';
}

/** Splits a data URL (or bare base64) into its MIME type and base64 payload. */
export function parseBase64Image(input: string, fallbackMime = 'image/jpeg'): { mimeType: string; data: string } {
  const match = /^data:([^;,]+)(?:;[^,]*)?;base64,/i.exec(input);
  if (match) {
    return { mimeType: normalizeImageMime(match[1]), data: input.slice(match[0].length).replace(/\s+/g, '') };
  }
  return { mimeType: normalizeImageMime(fallbackMime), data: input.replace(/\s+/g, '') };
}

/** Length of the base64 text for `byteLength` raw bytes. */
export function base64LengthForBytes(byteLength: number): number {
  return Math.ceil(Math.max(0, byteLength) / 3) * 4;
}

/** Base64-encodes bytes in chunks, so large images don't overflow the call stack. */
export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
  }
  return btoa(binary);
}

/** Decodes base64 text into bytes (used only when an image has to fall back to the File API). */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Decides which images go inline. `inlineSizes` is each image's base64 length, or null for images
 * that are already File API URIs (they cost nothing inline). Everything goes inline when it fits
 * under the limit; otherwise the largest images move to the File API until the rest fit.
 */
export function planInlineImages(
  inlineSizes: Array<number | null>,
  limit: number = MAX_INLINE_REQUEST_BYTES,
): boolean[] {
  const inline = inlineSizes.map((size) => size !== null);
  let total = inlineSizes.reduce<number>((sum, size) => sum + (size ?? 0), 0);
  if (total <= limit) return inline;

  const bySizeDesc = inlineSizes
    .map((size, index) => ({ size: size ?? 0, index }))
    .filter((item) => inlineSizes[item.index] !== null)
    .sort((a, b) => b.size - a.size);
  for (const item of bySizeDesc) {
    if (total <= limit) break;
    inline[item.index] = false;
    total -= item.size;
  }
  return inline;
}
