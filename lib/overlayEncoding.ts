/**
 * How a composited overlay photo is encoded.
 *
 * Regular event overlays sit on an opaque AI photo, so a high-quality JPEG looks the same to guests,
 * encodes much faster on a kiosk than a lossless PNG, and is a fraction of the size to upload and print.
 * Anything that needs an alpha channel (stickers) stays PNG.
 */
export const OVERLAY_JPEG_QUALITY = 0.92;

export interface OverlayOutputSpec {
  type: 'image/png' | 'image/jpeg';
  quality: number;
  /** JPEG has no alpha, so paint white first instead of letting transparent pixels turn black. */
  fillBackground: string | null;
}

export function overlayOutputSpec(preserveTransparency: boolean = false): OverlayOutputSpec {
  return preserveTransparency
    ? { type: 'image/png', quality: 1.0, fillBackground: null }
    : { type: 'image/jpeg', quality: OVERLAY_JPEG_QUALITY, fillBackground: '#ffffff' };
}
