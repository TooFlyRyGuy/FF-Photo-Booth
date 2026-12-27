/**
 * Keep and finish the previous Guest Regenerate photo when the guest leaves it.
 *
 * The save starts as soon as Regenerate is tapped, the photo is kept in
 * IndexedDB so a close or reload can still save it, Start Over during
 * regeneration does not discard it, and a failed save is retried.
 */

import { retryAsync } from './retry.ts';
import type { SavedPhotoIds } from './deferredPhotoSave.ts';

export const ABANDONED_REGENERATE_SAVE_ATTEMPTS = 3;
export const ABANDONED_REGENERATE_DB = 'ff-kiosk-abandoned-regenerate';
export const ABANDONED_REGENERATE_STORE = 'photos';

export interface AbandonedRegenerateRecord {
  id: string;
  eventId: string;
  eventName: string;
  promptId: string;
  promptName: string;
  finalImage: string;
  capturedImage: string | null;
  reservationId: string | null;
  creditCost: number;
  userId: string | null;
  unlimitedCredits: boolean;
  smugmugGalleryKey: string | null;
  retentionDays: number;
  saved: boolean;
  createdAt: number;
}

export interface AbandonedSaveStore {
  put(record: AbandonedRegenerateRecord): Promise<void>;
  get(id: string): Promise<AbandonedRegenerateRecord | null>;
  delete(id: string): Promise<void>;
}

const memoryRecords = new Map<string, AbandonedRegenerateRecord>();

export function createMemoryAbandonedSaveStore(
  records: Map<string, AbandonedRegenerateRecord> = memoryRecords,
): AbandonedSaveStore {
  return {
    async put(record) {
      records.set(record.id, { ...record });
    },
    async get(id) {
      const record = records.get(id);
      return record ? { ...record } : null;
    },
    async delete(id) {
      records.delete(id);
    },
  };
}

function openAbandonedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(ABANDONED_REGENERATE_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ABANDONED_REGENERATE_STORE)) {
        db.createObjectStore(ABANDONED_REGENERATE_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open abandoned-photo store'));
  });
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Abandoned-photo store request failed'));
  });
}

export function createIndexedDbAbandonedSaveStore(): AbandonedSaveStore {
  return {
    async put(record) {
      const db = await openAbandonedDb();
      try {
        const tx = db.transaction(ABANDONED_REGENERATE_STORE, 'readwrite');
        await idbRequest(tx.objectStore(ABANDONED_REGENERATE_STORE).put(record));
      } finally {
        db.close();
      }
    },
    async get(id) {
      const db = await openAbandonedDb();
      try {
        const tx = db.transaction(ABANDONED_REGENERATE_STORE, 'readonly');
        const record = await idbRequest(tx.objectStore(ABANDONED_REGENERATE_STORE).get(id));
        return (record as AbandonedRegenerateRecord | undefined) ?? null;
      } finally {
        db.close();
      }
    },
    async delete(id) {
      const db = await openAbandonedDb();
      try {
        const tx = db.transaction(ABANDONED_REGENERATE_STORE, 'readwrite');
        await idbRequest(tx.objectStore(ABANDONED_REGENERATE_STORE).delete(id));
      } finally {
        db.close();
      }
    },
  };
}

export function getAbandonedSaveStore(): AbandonedSaveStore {
  if (typeof indexedDB === 'undefined') return createMemoryAbandonedSaveStore();
  return createIndexedDbAbandonedSaveStore();
}

export function abandonedRegenerateRecordId(eventId: string): string {
  return `abandoned-regenerate:${eventId}`;
}

/** Start Over discards an unsaved photo only when regeneration is not running. */
export function shouldDiscardPendingOnStartOver(input: {
  regenerateInFlight?: boolean;
}): boolean {
  return input.regenerateInFlight !== true;
}

/** Keep the previous photo until its save succeeds, including after a failed attempt. */
export function shouldKeepAbandonedPhotoUntilSaved(input: {
  saved?: boolean;
}): boolean {
  return input.saved !== true;
}

export function shouldApplyAbandonedSaveAfterFailedRegenerate(input: {
  restoredPreviousPhoto: boolean;
  regenerateInFlight: boolean;
}): boolean {
  return input.restoredPreviousPhoto && !input.regenerateInFlight;
}

export async function persistAbandonedRegeneratePhoto(
  record: AbandonedRegenerateRecord,
  store: AbandonedSaveStore = getAbandonedSaveStore(),
): Promise<void> {
  await store.put({ ...record, saved: false });
}

export async function loadAbandonedRegeneratePhoto(
  eventId: string,
  store: AbandonedSaveStore = getAbandonedSaveStore(),
): Promise<AbandonedRegenerateRecord | null> {
  const record = await store.get(abandonedRegenerateRecordId(eventId));
  if (!record || record.saved) return null;
  return record;
}

export async function clearAbandonedRegeneratePhoto(
  eventId: string,
  store: AbandonedSaveStore = getAbandonedSaveStore(),
): Promise<void> {
  await store.delete(abandonedRegenerateRecordId(eventId));
}

export async function retryAbandonedPhotoSave(
  run: () => Promise<SavedPhotoIds | null>,
  options: {
    attempts?: number;
    sleep?: (ms: number) => Promise<void>;
    onRetry?: (attempt: number, reason: unknown) => void;
  } = {},
): Promise<SavedPhotoIds | null> {
  return retryAsync(run, {
    attempts: options.attempts ?? ABANDONED_REGENERATE_SAVE_ATTEMPTS,
    isSuccess: (value) => !!(value?.shareUrl && value.generatedImageId),
    sleep: options.sleep,
    onRetry: options.onRetry,
  });
}

export interface ResumeAbandonedSaveDeps {
  uploadGeneratedPhoto: (image: string, eventId: string) => Promise<{ url: string; path: string; error?: string }>;
  saveEventPhotoRecord: (
    eventId: string,
    promptId: string,
    storagePath: string,
    publicUrl: string,
    retentionDays: number,
  ) => Promise<string | null>;
  saveGeneratedImage: (eventId: string, promptId: string, generatedImageUrl: string | null) => Promise<string>;
  uploadToSmugMug?: (galleryKey: string, image: string, fileName: string, photoId: string | null) => Promise<unknown>;
  consumeCredit?: (userId: string, amount: number) => Promise<unknown>;
  finishReservation?: (reservationId: string, success: boolean) => Promise<unknown>;
  logUnlimitedUsage?: (eventId: string, amount: number) => Promise<unknown>;
}

/** Rebuild a gallery/SmugMug save after reload, when the original in-memory pipeline is gone. */
export async function savePersistedAbandonedPhoto(
  record: AbandonedRegenerateRecord,
  deps: ResumeAbandonedSaveDeps,
): Promise<SavedPhotoIds | null> {
  const uploaded = await deps.uploadGeneratedPhoto(record.finalImage, record.eventId);
  if (uploaded.error || !uploaded.url || !uploaded.path) return null;

  const photoRecordId = await deps.saveEventPhotoRecord(
    record.eventId,
    record.promptId,
    uploaded.path,
    uploaded.url,
    record.retentionDays,
  );
  if (!photoRecordId) return null;

  let imageId: string;
  try {
    imageId = await deps.saveGeneratedImage(record.eventId, record.promptId, uploaded.url);
  } catch {
    if (record.reservationId && deps.finishReservation) {
      await deps.finishReservation(record.reservationId, false);
    }
    return null;
  }
  if (!imageId) {
    if (record.reservationId && deps.finishReservation) {
      await deps.finishReservation(record.reservationId, false);
    }
    return null;
  }

  if (record.smugmugGalleryKey && deps.uploadToSmugMug) {
    try {
      await deps.uploadToSmugMug(
        record.smugmugGalleryKey,
        record.finalImage,
        `${record.eventName}-${record.promptName}-generated.jpg`,
        photoRecordId,
      );
    } catch {
      // Gallery row is already saved; SmugMug can fail without dropping the photo.
    }
  }

  if (record.unlimitedCredits) {
    await deps.logUnlimitedUsage?.(record.eventId, record.creditCost);
  } else if (record.userId && deps.consumeCredit) {
    await deps.consumeCredit(record.userId, record.creditCost);
  }
  if (record.reservationId && deps.finishReservation) {
    await deps.finishReservation(record.reservationId, true);
  }

  return {
    shareUrl: uploaded.url,
    generatedImageId: imageId,
    photoRecordId,
  };
}
