/**
 * Per-event kiosk photo upload: guests can pick or drop a pre-taken photo on the capture screen.
 *
 * Backed by events.allow_photo_upload (boolean, default true). Missing, null, or undefined
 * means allowed, so existing events keep the current upload behavior until an operator turns it off.
 * Until the column exists, reads fall back to allowed and saves skip the column.
 */

export const ALLOW_PHOTO_UPLOAD_COLUMN = 'allow_photo_upload';

/** True unless the event explicitly sets allowPhotoUpload / allow_photo_upload to false. */
export function isPhotoUploadAllowed(
  source: { allowPhotoUpload?: boolean | null; allow_photo_upload?: boolean | null } | Record<string, unknown> | null | undefined,
): boolean {
  if (!source) return true;
  const row = source as Record<string, unknown>;
  const value = row.allow_photo_upload !== undefined ? row.allow_photo_upload : row.allowPhotoUpload;
  return value !== false;
}

/** Read the setting from an events row (snake_case) or an Event object (camelCase). Missing = allowed. */
export function readAllowPhotoUpload(source: Record<string, unknown> | null | undefined): boolean {
  return isPhotoUploadAllowed(source);
}

/** The column to write when saving an event. Unset stays allowed (true). */
export function allowPhotoUploadColumn(
  settings: { allowPhotoUpload?: boolean | null } | Record<string, unknown> | null | undefined,
): { allow_photo_upload: boolean } {
  return { allow_photo_upload: isPhotoUploadAllowed(settings) };
}
