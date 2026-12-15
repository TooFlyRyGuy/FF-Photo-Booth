/**
 * SmugMug direct file URLs contain a secret token segment
 * (photos.smugmug.com/photos/i-KEY/0/<token>/X2/i-KEY-X2.jpg) that only the
 * SmugMug API can supply. No client-side rewrite can produce one, so the
 * smugmug-api edge function resolves the direct URL right after upload and
 * every channel delivers the URL exactly as stored.
 */

/** Public JPEG used when an event has no photo to attach to a test email. */
export const SAMPLE_EMAIL_IMAGE_URL =
  'https://photos.smugmug.com/photos/i-L4HLXnh/0/XL/i-L4HLXnh-XL.jpg';

export function eventPhotoEmailImageUrl(
  photo: { smugmug_url?: string | null; public_url?: string | null } | null | undefined,
): string {
  const raw = photo?.smugmug_url?.trim() || photo?.public_url?.trim() || '';
  if (!raw) return SAMPLE_EMAIL_IMAGE_URL;
  return raw;
}
