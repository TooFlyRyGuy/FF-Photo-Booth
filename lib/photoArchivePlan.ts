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
