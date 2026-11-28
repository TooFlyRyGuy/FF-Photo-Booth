/**
 * Event-setting images (kiosk background, kiosk logo, photo overlay) live in the public
 * `event-assets` Storage bucket instead of inline base64 in the events table.
 *
 * Everything here is pure (no Supabase, no DOM) so it can be unit tested. The uploader is injected,
 * and any failure leaves the original value alone, so a missing bucket falls back to the old inline
 * behavior instead of breaking a save.
 */

export const EVENT_ASSETS_BUCKET = 'event-assets';

/** Path prefix for an asset. `video` is for future video start screens (no UI uses it yet). */
export type EventAssetField = 'background' | 'logo' | 'overlay' | 'video';

/** Event property -> short name used in the Storage path. */
export const EVENT_IMAGE_FIELDS = {
  backgroundImageUrl: 'background',
  logoUrl: 'logo',
  overlayImageUrl: 'overlay',
} as const;

export type EventImageKey = keyof typeof EVENT_IMAGE_FIELDS;
export const EVENT_IMAGE_KEYS = Object.keys(EVENT_IMAGE_FIELDS) as EventImageKey[];

/** Event property -> events table column. */
export const EVENT_IMAGE_COLUMNS: Record<EventImageKey, string> = {
  backgroundImageUrl: 'background_image_url',
  logoUrl: 'logo_url',
  overlayImageUrl: 'overlay_image_url',
};

export type EventImageValues = Partial<Record<EventImageKey, string | null>>;

export interface SniffedImageType {
  mime: string;
  ext: string;
}

/** True for an inline `data:` URL (legacy storage, or a fresh pick that is not uploaded yet). */
export const isInlineImage = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith('data:');

const ascii = (bytes: Uint8Array, start: number, text: string): boolean => {
  if (bytes.length < start + text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[start + i] !== text.charCodeAt(i)) return false;
  }
  return true;
};

/**
 * Real image type from the file's first bytes. Many stored data URLs lie (`data:image/png` that is
 * really a JPEG), so the header on the data URL is never trusted. Returns null for anything the
 * bucket does not accept (for example SVG).
 */
export const sniffImageType = (bytes: Uint8Array): SniffedImageType | null => {
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(bytes, 1, 'PNG') && bytes[4] === 0x0d && bytes[5] === 0x0a) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  if (ascii(bytes, 0, 'GIF87a') || ascii(bytes, 0, 'GIF89a')) {
    return { mime: 'image/gif', ext: 'gif' };
  }
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  if (ascii(bytes, 4, 'ftyp') && (ascii(bytes, 8, 'avif') || ascii(bytes, 8, 'avis'))) {
    return { mime: 'image/avif', ext: 'avif' };
  }
  return null;
};

/**
 * Real image OR video type from the first bytes, for generic asset uploads. Images as in sniffImageType;
 * video: MP4 (ISO base media `ftyp` with an mp4-family brand), QuickTime .mov (`ftyp` brand `qt  `) and
 * WebM (EBML header). Returns null for anything else.
 */
export const sniffAssetType = (bytes: Uint8Array): SniffedImageType | null => {
  const image = sniffImageType(bytes);
  if (image) return image;
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { mime: 'video/webm', ext: 'webm' };
  }
  if (ascii(bytes, 4, 'ftyp') && bytes.length >= 12) {
    if (ascii(bytes, 8, 'qt  ')) return { mime: 'video/quicktime', ext: 'mov' };
    // Any other ftyp brand that is not an image brand (avif/heic are handled above or rejected) is MP4 family.
    if (!ascii(bytes, 8, 'heic') && !ascii(bytes, 8, 'heix') && !ascii(bytes, 8, 'mif1') && !ascii(bytes, 8, 'msf1')) {
      return { mime: 'video/mp4', ext: 'mp4' };
    }
  }
  return null;
};

/** Decode the bytes of a base64 data URL. Returns null for anything else (including non-base64 data URLs). */
export const dataUrlToBytes = (dataUrl: string): Uint8Array | null => {
  const comma = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:') || comma < 0) return null;
  if (!/;base64$/i.test(dataUrl.slice(0, comma))) return null;
  try {
    const binary = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
};

/** First 12 hex characters of the SHA-256 of the bytes. Same bytes always give the same name. */
export const sha256Hex12 = async (bytes: Uint8Array): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 12);
};

/** `{event_id}/{field}-{sha256_12}.{ext}`. The hash makes the file immutable, so it can be cached for a year. */
export const buildEventAssetPath = (eventId: string, field: EventAssetField, hash12: string, ext: string): string =>
  `${eventId}/${field}-${hash12}.${ext}`;

export type EventAssetUploader = (path: string, bytes: Uint8Array, mime: string) => Promise<string>;

export interface HostEventImageResult {
  /** The URL to store, or the original value if it could not be hosted. */
  value: string;
  hosted: boolean;
  /** Why it was left alone: not an inline image, not a type the bucket accepts, or the upload failed. */
  reason?: 'not-inline' | 'unsupported' | 'upload-failed';
}

/**
 * Turn an inline base64 image into a Storage URL. Anything that is already a URL (or empty) is returned
 * untouched. If the bytes are not an accepted image type, or the upload throws (bucket missing, offline,
 * no permission), the original value is returned so the save still works exactly as it does today.
 */
export const hostEventImage = async (args: {
  value: string | null | undefined;
  eventId: string;
  field: EventAssetField;
  upload: EventAssetUploader;
  onError?: (error: unknown) => void;
}): Promise<HostEventImageResult> => {
  const { value, eventId, field, upload, onError } = args;
  if (!isInlineImage(value)) return { value: value ?? '', hosted: false, reason: 'not-inline' };

  const bytes = dataUrlToBytes(value);
  const type = bytes ? sniffImageType(bytes) : null;
  if (!bytes || !type) return { value, hosted: false, reason: 'unsupported' };

  try {
    const hash = await sha256Hex12(bytes);
    const url = await upload(buildEventAssetPath(eventId, field, hash, type.ext), bytes, type.mime);
    if (!url) throw new Error('Upload returned no URL');
    return { value: url, hosted: true };
  } catch (error) {
    onError?.(error);
    return { value, hosted: false, reason: 'upload-failed' };
  }
};

const norm = (v: string | null | undefined): string => v ?? '';

/**
 * Which image columns need to be written on save.
 * - No snapshot (event not loaded in this session): write every image the event carries, as before.
 * - Otherwise: only the columns whose value differs from what was loaded. An unchanged inline image that
 *   could not be hosted equals the snapshot, so it is skipped and never re-uploaded to the database.
 * Undefined values are never written (same as the old payload, where undefined keys were dropped).
 */
export const changedEventImageKeys = (
  current: EventImageValues,
  snapshot: EventImageValues | undefined,
): EventImageKey[] =>
  EVENT_IMAGE_KEYS.filter((key) => {
    const value = current[key];
    if (value === undefined) return false;
    if (!snapshot) return true;
    return norm(value) !== norm(snapshot[key]);
  });

/** Pull just the image values off an event or a database row shape. */
export const pickEventImages = (source: EventImageValues): EventImageValues => ({
  backgroundImageUrl: source.backgroundImageUrl,
  logoUrl: source.logoUrl,
  overlayImageUrl: source.overlayImageUrl,
});

/** A new event's id, made on the client so its images can be uploaded under it before the row exists. */
export const generateEventId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
