/**
 * Automatic SmugMug gallery creation when an event is saved.
 *
 * Galleries used to be created only when a new event row was inserted through the editor.
 * An event added any other way (or whose gallery creation failed) never got one, and saving
 * it later did not retry, so its photos were never uploaded to SmugMug.
 *
 * Now every save (new or existing) makes sure the event has a gallery:
 *  - the gallery key is read from the database first, so an existing gallery is never duplicated;
 *  - failures never block the save; they come back as a warning the editor shows to the user.
 */

export interface StoredGallery {
  key: string | null;
  url: string | null;
}

export interface EnsureGalleryDeps {
  /** Current gallery saved on the event row (null if the row cannot be read). */
  readStoredGallery: (eventId: string) => Promise<StoredGallery | null>;
  isSmugMugConnected: () => Promise<boolean>;
  createGallery: (galleryName: string) => Promise<{ galleryId: string; galleryUrl: string }>;
  /** Save the new gallery on the event. Returns false when the row has a gallery already (no overwrite). */
  linkGallery: (eventId: string, galleryKey: string, galleryUrl: string) => Promise<boolean>;
}

export interface EnsureGalleryInput {
  eventId: string;
  eventName: string;
  city?: string | null;
  /** Gallery key the editor sent with the save, if any. */
  formGalleryKey?: string | null;
  formGalleryUrl?: string | null;
}

export interface EnsureGalleryResult {
  status: 'existing' | 'created' | 'skipped_not_connected' | 'failed';
  galleryKey: string | null;
  galleryUrl: string | null;
  warning: string | null;
}

export const galleryNameForEvent = (eventName: string, city?: string | null): string =>
  city ? `${eventName} - ${city}` : eventName;

const hasKey = (value: string | null | undefined): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export const galleryWarningText = (reason: string): string =>
  `The event was saved, but its SmugMug gallery could not be created${reason ? ` (${reason})` : ''}. ` +
  'Photos from this event will not be uploaded to SmugMug until a gallery is linked. ' +
  'Save the event again to retry, or create/link a gallery under "SmugMug Gallery" in the event settings.';

const errorMessage = (err: unknown): string => {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return '';
};

export async function ensureSmugMugGalleryForEvent(
  input: EnsureGalleryInput,
  deps: EnsureGalleryDeps
): Promise<EnsureGalleryResult> {
  let stored: StoredGallery | null = null;
  try {
    stored = await deps.readStoredGallery(input.eventId);
  } catch {
    stored = null;
  }

  // Prefer what the database says; fall back to what the editor sent.
  if (stored && hasKey(stored.key)) {
    return { status: 'existing', galleryKey: stored.key, galleryUrl: stored.url ?? input.formGalleryUrl ?? null, warning: null };
  }
  if (hasKey(input.formGalleryKey)) {
    return { status: 'existing', galleryKey: input.formGalleryKey, galleryUrl: input.formGalleryUrl ?? null, warning: null };
  }

  try {
    const connected = await deps.isSmugMugConnected();
    if (!connected) {
      return { status: 'skipped_not_connected', galleryKey: null, galleryUrl: null, warning: null };
    }

    const { galleryId, galleryUrl } = await deps.createGallery(galleryNameForEvent(input.eventName, input.city));
    if (!hasKey(galleryId)) {
      return { status: 'failed', galleryKey: null, galleryUrl: null, warning: galleryWarningText('SmugMug returned no gallery') };
    }

    const linked = await deps.linkGallery(input.eventId, galleryId, galleryUrl);
    if (!linked) {
      // Someone linked a gallery in the meantime; keep theirs.
      const again = await deps.readStoredGallery(input.eventId).catch(() => null);
      if (again && hasKey(again.key)) {
        return { status: 'existing', galleryKey: again.key, galleryUrl: again.url, warning: null };
      }
      return {
        status: 'failed',
        galleryKey: null,
        galleryUrl: null,
        warning: galleryWarningText('the new gallery could not be linked to the event'),
      };
    }

    return { status: 'created', galleryKey: galleryId, galleryUrl, warning: null };
  } catch (err) {
    return { status: 'failed', galleryKey: null, galleryUrl: null, warning: galleryWarningText(errorMessage(err)) };
  }
}
