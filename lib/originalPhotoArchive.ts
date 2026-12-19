/**
 * Permanent archive of the guest's original camera photo.
 *
 * AI Photo, Sticker, and Trading Card store that file in the event-photos bucket at
 * `<event_id>/originals/<timestamp>-<random>.jpg` and link it on event_photos via
 * original_storage_path / original_public_url. Regular Photo already saves the camera
 * photo as the main gallery file, so it reuses that object unless skip-clean left only
 * the overlay as the main photo.
 */

export const ORIGINAL_PHOTO_JPEG_QUALITY = 0.92;
export const ORIGINAL_PHOTO_MAX_DIMENSION = 1920;

export function originalPhotoFileName(
  timestamp: number = Date.now(),
  random: string = Math.random().toString(36).substring(2, 8)
): string {
  return `${timestamp}-${random}.jpg`;
}

export function originalPhotoStoragePath(eventId: string, fileName: string): string {
  return `${eventId}/originals/${fileName}`;
}

export interface RegularPhotoOriginalReuse {
  reuse: true;
  path: string;
  url: string;
}

export interface RegularPhotoOriginalUpload {
  reuse: false;
}

/**
 * Regular Photo public_url is the clean camera photo unless private skip-clean stored
 * only the overlay. Reuse that clean object when it landed in event-photos.
 */
export function regularPhotoOriginalArchive(opts: {
  shouldSkipClean: boolean;
  cleanPath: string;
  cleanUrl: string;
}): RegularPhotoOriginalReuse | RegularPhotoOriginalUpload {
  if (
    !opts.shouldSkipClean &&
    opts.cleanPath &&
    typeof opts.cleanUrl === 'string' &&
    opts.cleanUrl.startsWith('https')
  ) {
    return { reuse: true, path: opts.cleanPath, url: opts.cleanUrl };
  }
  return { reuse: false };
}
