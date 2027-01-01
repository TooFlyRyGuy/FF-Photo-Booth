/**
 * Which copies of a kiosk photo get uploaded to the event-photos bucket.
 *
 * "Save only the final photo" (private sharing + skip_clean_version) skips the
 * pre-overlay (clean) copy. The final copy is uploaded when it differs from the
 * clean copy (overlay or card frame applied) OR when the clean copy was skipped,
 * so the final photo is always stored exactly once and gets a real https URL for
 * the gallery record, sharing, printing and the branded share link.
 */
export interface PhotoArchiveUploadPlan {
  /** Upload the clean (pre-overlay) copy. */
  uploadClean: boolean;
  /** Upload the final (overlaid / framed) copy. */
  uploadFinal: boolean;
  /** The final copy is the same image as the clean copy, so one stored object serves both. */
  finalSharesCleanObject: boolean;
}

export function photoArchiveUploadPlan(opts: {
  shouldSkipClean: boolean;
  compositeDiffers: boolean;
}): PhotoArchiveUploadPlan {
  return {
    uploadClean: !opts.shouldSkipClean,
    uploadFinal: opts.compositeDiffers || opts.shouldSkipClean,
    finalSharesCleanObject: !opts.compositeDiffers,
  };
}

/**
 * Anon can insert event_photos but cannot update them. If a framed/overlay copy
 * is expected, wait until that object is stored before inserting the row.
 * Otherwise a retry reuses a row whose overlay_storage_path is still null, and
 * the share link serves the clean photo.
 */
export function eventPhotoInsertReady(opts: {
  uploadFinal: boolean;
  overlayPath: string | null | undefined;
  overlayUrl: string | null | undefined;
}): boolean {
  if (!opts.uploadFinal) return true;
  return !!opts.overlayPath && !!opts.overlayUrl && opts.overlayUrl.startsWith('https://');
}
