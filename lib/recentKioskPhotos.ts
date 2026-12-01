// Session-local "last photo" for the kiosk start screen. In-memory only; no DB.

export const RECENT_PHOTO_TTL_MS = 5 * 60 * 1000;

export type RecentKioskPhoto = {
  finalImage: string;
  generatedImageUrl: string | null;
  shareUrl: string;
  generatedImageId: string;
  bucketPhotoId: string | null;
  capturedAt: number;
};

export function makeRecentKioskPhoto(
  input: Omit<RecentKioskPhoto, 'capturedAt'> & { capturedAt?: number },
): RecentKioskPhoto {
  return {
    finalImage: input.finalImage,
    generatedImageUrl: input.generatedImageUrl,
    shareUrl: input.shareUrl,
    generatedImageId: input.generatedImageId,
    bucketPhotoId: input.bucketPhotoId,
    capturedAt: input.capturedAt ?? Date.now(),
  };
}

/**
 * A snapshot can be shown and restored only while it is fresh and has the
 * fields the share screen needs for email, SMS, QR, and print.
 */
export function canRestoreRecentPhoto(
  photo: RecentKioskPhoto | null | undefined,
  now: number = Date.now(),
): photo is RecentKioskPhoto {
  if (!photo) return false;
  if (!photo.finalImage || !photo.shareUrl || !photo.generatedImageId) return false;
  if (now - photo.capturedAt >= RECENT_PHOTO_TTL_MS) return false;
  return true;
}

/** Remaining ms until the snapshot expires. 0 if it is already unusable. */
export function recentPhotoRemainingMs(
  photo: RecentKioskPhoto | null | undefined,
  now: number = Date.now(),
): number {
  if (!canRestoreRecentPhoto(photo, now)) return 0;
  return Math.max(0, photo.capturedAt + RECENT_PHOTO_TTL_MS - now);
}

/**
 * Build a snapshot from the current kiosk share session. Returns null until
 * the photo and share record are ready, so a restore can always send/share.
 */
export function snapshotRecentKioskPhoto(input: {
  finalImage: string | null;
  generatedImageUrl: string | null;
  shareUrl: string | null;
  generatedImageId: string | null;
  bucketPhotoId: string | null;
  capturedAt?: number;
}): RecentKioskPhoto | null {
  if (!input.finalImage || !input.shareUrl || !input.generatedImageId) return null;
  return makeRecentKioskPhoto({
    finalImage: input.finalImage,
    generatedImageUrl: input.generatedImageUrl,
    shareUrl: input.shareUrl,
    generatedImageId: input.generatedImageId,
    bucketPhotoId: input.bucketPhotoId,
    capturedAt: input.capturedAt,
  });
}
