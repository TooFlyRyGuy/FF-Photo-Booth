/**
 * Keep and finish the previous Guest Regenerate photo when the guest leaves it.
 *
 * The save starts as soon as Regenerate is tapped, progress is checkpointed so
 * a retry or reload continues from what already landed, and concurrent callers
 * join the same in-flight save instead of starting the pipeline again.
 */

import { retryAsync } from './retry.ts';
import type { SavedPhotoIds } from './deferredPhotoSave.ts';

export const ABANDONED_REGENERATE_SAVE_ATTEMPTS = 3;
export const ABANDONED_REGENERATE_DB = 'ff-kiosk-abandoned-regenerate';
export const ABANDONED_REGENERATE_STORE = 'photos';

export interface AbandonedSaveProgress {
  storagePath?: string | null;
  publicUrl?: string | null;
  originalStoragePath?: string | null;
  originalPublicUrl?: string | null;
  photoRecordId?: string | null;
  generatedImageId?: string | null;
  shareUrl?: string | null;
  smugmugUploaded?: boolean;
  dropboxGeneratedUploaded?: boolean;
  dropboxOriginalUploaded?: boolean;
  creditConsumed?: boolean;
  creditConsumeStarted?: boolean;
  reservationFinished?: boolean;
  saveCompleted?: boolean;
}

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
  dropboxEnabled?: boolean;
  retentionDays: number;
  saved: boolean;
  createdAt: number;
  progress: AbandonedSaveProgress;
}

export interface AbandonedSaveStore {
  put(record: AbandonedRegenerateRecord): Promise<void>;
  get(id: string): Promise<AbandonedRegenerateRecord | null>;
  delete(id: string): Promise<void>;
  listByEvent(eventId: string): Promise<AbandonedRegenerateRecord[]>;
}

const memoryRecords = new Map<string, AbandonedRegenerateRecord>();

function cloneRecord(record: AbandonedRegenerateRecord): AbandonedRegenerateRecord {
  return {
    ...record,
    progress: { ...(record.progress || {}) },
  };
}

export function createMemoryAbandonedSaveStore(
  records: Map<string, AbandonedRegenerateRecord> = memoryRecords,
): AbandonedSaveStore {
  return {
    async put(record) {
      records.set(record.id, cloneRecord(record));
    },
    async get(id) {
      const record = records.get(id);
      return record ? cloneRecord(record) : null;
    },
    async delete(id) {
      records.delete(id);
    },
    async listByEvent(eventId) {
      return [...records.values()].filter((record) => record.eventId === eventId).map(cloneRecord);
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
        await idbRequest(tx.objectStore(ABANDONED_REGENERATE_STORE).put(cloneRecord(record)));
      } finally {
        db.close();
      }
    },
    async get(id) {
      const db = await openAbandonedDb();
      try {
        const tx = db.transaction(ABANDONED_REGENERATE_STORE, 'readonly');
        const record = await idbRequest(tx.objectStore(ABANDONED_REGENERATE_STORE).get(id));
        return record ? cloneRecord(record as AbandonedRegenerateRecord) : null;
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
    async listByEvent(eventId) {
      const db = await openAbandonedDb();
      try {
        const tx = db.transaction(ABANDONED_REGENERATE_STORE, 'readonly');
        const records = await idbRequest(tx.objectStore(ABANDONED_REGENERATE_STORE).getAll());
        return ((records || []) as AbandonedRegenerateRecord[])
          .filter((record) => record.eventId === eventId)
          .map(cloneRecord);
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

export function abandonedRegenerateRecordId(eventId: string, uniquePart?: string): string {
  const suffix = uniquePart || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `abandoned-regenerate:${eventId}:${suffix}`;
}

/** A newly abandoned photo must not reuse another photo's stored record id. */
export function resolveAbandonedPersistId(input: {
  eventId: string;
  pendingPersistId?: string | null;
  checkpointPersistId?: string | null;
}): string {
  return input.pendingPersistId || input.checkpointPersistId || abandonedRegenerateRecordId(input.eventId);
}

export function resolveAbandonedPersistImage(input: {
  pendingImage?: string | null;
  currentFinalImage?: string | null;
}): string | null {
  return input.pendingImage || input.currentFinalImage || null;
}

export function creditConsumeSucceeded(result: unknown): boolean {
  if (result === true) return true;
  if (result && typeof result === 'object' && 'success' in result) {
    return (result as { success?: unknown }).success === true;
  }
  return false;
}

export function shouldChargeAbandonedCredit(progress: AbandonedSaveProgress | null | undefined): boolean {
  // Skip only a charge that already succeeded. A started-but-unfinished charge
  // may never have landed, so a retry or reload must be allowed to charge.
  return progress?.creditConsumed !== true;
}

export function stableAbandonedPhotoFileName(recordId: string, kind: 'final' | 'original' = 'final'): string {
  const safe = recordId.replace(/[^a-zA-Z0-9._-]+/g, '-');
  return kind === 'original' ? `${safe}-original.jpg` : `${safe}-final.jpg`;
}

export function savedIdsFromProgress(progress: AbandonedSaveProgress | null | undefined): SavedPhotoIds | null {
  if (!progress?.shareUrl || !progress.generatedImageId) return null;
  return {
    shareUrl: progress.shareUrl,
    generatedImageId: progress.generatedImageId,
    photoRecordId: progress.photoRecordId ?? null,
  };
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
  await store.put({
    ...cloneRecord(record),
    saved: record.progress?.saveCompleted === true,
  });
}

export async function loadAbandonedRegeneratePhotos(
  eventId: string,
  store: AbandonedSaveStore = getAbandonedSaveStore(),
): Promise<AbandonedRegenerateRecord[]> {
  const records = await store.listByEvent(eventId);
  return records.filter((record) => !record.saved && record.progress?.saveCompleted !== true);
}

export async function loadAbandonedRegeneratePhoto(
  eventId: string,
  store: AbandonedSaveStore = getAbandonedSaveStore(),
): Promise<AbandonedRegenerateRecord | null> {
  const records = await loadAbandonedRegeneratePhotos(eventId, store);
  return records[0] ?? null;
}

export async function loadAbandonedRegeneratePhotoById(
  recordId: string,
  store: AbandonedSaveStore = getAbandonedSaveStore(),
): Promise<AbandonedRegenerateRecord | null> {
  return store.get(recordId);
}

export async function clearAbandonedRegeneratePhoto(
  recordId: string,
  store: AbandonedSaveStore = getAbandonedSaveStore(),
): Promise<void> {
  await store.delete(recordId);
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

export interface JoinablePhotoSave {
  run: () => Promise<SavedPhotoIds | null>;
  inFlight: () => Promise<SavedPhotoIds | null> | null;
  savedIds: () => SavedPhotoIds | null;
}

/** Concurrent callers share one pipeline run and reuse the successful result. */
export function createJoinablePhotoSave(
  run: () => Promise<SavedPhotoIds | null>,
): JoinablePhotoSave {
  let inFlight: Promise<SavedPhotoIds | null> | null = null;
  let savedIds: SavedPhotoIds | null = null;
  return {
    savedIds: () => savedIds,
    inFlight: () => inFlight,
    run: async () => {
      if (savedIds) return savedIds;
      if (inFlight) return inFlight;
      inFlight = (async () => {
        const result = await run();
        if (result?.shareUrl && result.generatedImageId) savedIds = result;
        return result;
      })().finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
  };
}

export interface ResumeAbandonedSaveDeps {
  uploadGeneratedPhoto: (
    image: string,
    eventId: string,
    fileName?: string,
    options?: { upsert?: boolean },
  ) => Promise<{ url: string; path: string; error?: string }>;
  uploadOriginalPhoto?: (
    image: string,
    eventId: string,
    fileName?: string,
    options?: { upsert?: boolean },
  ) => Promise<{ url: string; path: string; error?: string }>;
  findEventPhotoByStoragePath?: (eventId: string, storagePath: string) => Promise<string | null>;
  saveEventPhotoRecord: (
    eventId: string,
    promptId: string,
    storagePath: string,
    publicUrl: string,
    retentionDays: number,
    archive?: {
      originalStoragePath: string | null;
      originalPublicUrl: string | null;
    },
  ) => Promise<string | null>;
  saveGeneratedImage: (eventId: string, promptId: string, generatedImageUrl: string | null) => Promise<string>;
  uploadToSmugMug?: (galleryKey: string, image: string, fileName: string, photoId: string | null) => Promise<unknown>;
  uploadToDropbox?: (input: {
    userId: string;
    eventId: string;
    eventName: string;
    imageBase64: string;
    imageType: 'original' | 'generated';
    promptName: string;
  }) => Promise<unknown>;
  consumeCredit?: (userId: string, amount: number) => Promise<unknown>;
  finishReservation?: (reservationId: string, success: boolean) => Promise<unknown>;
  logUnlimitedUsage?: (eventId: string, amount: number) => Promise<unknown>;
  persistProgress?: (record: AbandonedRegenerateRecord) => Promise<void>;
}

async function checkpoint(
  record: AbandonedRegenerateRecord,
  deps: ResumeAbandonedSaveDeps,
): Promise<void> {
  if (deps.persistProgress) await deps.persistProgress(record);
}

/** Rebuild a gallery/SmugMug save after reload, continuing from checkpointed progress. */
export async function savePersistedAbandonedPhoto(
  record: AbandonedRegenerateRecord,
  deps: ResumeAbandonedSaveDeps,
): Promise<SavedPhotoIds | null> {
  const progress = record.progress || {};
  record.progress = progress;

  const alreadySaved = savedIdsFromProgress(progress);
  if (progress.saveCompleted && alreadySaved) return alreadySaved;

  if (!progress.publicUrl || !progress.storagePath) {
    const uploaded = await deps.uploadGeneratedPhoto(
      record.finalImage,
      record.eventId,
      stableAbandonedPhotoFileName(record.id, 'final'),
      { upsert: true },
    );
    if (uploaded.error || !uploaded.url || !uploaded.path) return null;
    progress.storagePath = uploaded.path;
    progress.publicUrl = uploaded.url;
    progress.shareUrl = uploaded.url;
    await checkpoint(record, deps);
  }

  if (record.capturedImage && deps.uploadOriginalPhoto && !progress.originalPublicUrl) {
    try {
      const original = await deps.uploadOriginalPhoto(
        record.capturedImage,
        record.eventId,
        stableAbandonedPhotoFileName(record.id, 'original'),
        { upsert: true },
      );
      if (!original.error && original.url && original.path) {
        progress.originalStoragePath = original.path;
        progress.originalPublicUrl = original.url;
        await checkpoint(record, deps);
      }
    } catch {
      // Original archive is best effort and must not block the AI photo save.
    }
  }

  if (!progress.photoRecordId) {
    const existingId = progress.storagePath && deps.findEventPhotoByStoragePath
      ? await deps.findEventPhotoByStoragePath(record.eventId, progress.storagePath)
      : null;
    const photoRecordId = existingId || await deps.saveEventPhotoRecord(
      record.eventId,
      record.promptId,
      progress.storagePath || '',
      progress.publicUrl || '',
      record.retentionDays,
      {
        originalStoragePath: progress.originalStoragePath ?? null,
        originalPublicUrl: progress.originalPublicUrl ?? null,
      },
    );
    if (!photoRecordId) return null;
    progress.photoRecordId = photoRecordId;
    await checkpoint(record, deps);
  }

  if (!progress.generatedImageId) {
    let imageId: string;
    try {
      imageId = await deps.saveGeneratedImage(record.eventId, record.promptId, progress.publicUrl || null);
    } catch {
      return null;
    }
    if (!imageId) return null;
    progress.generatedImageId = imageId;
    progress.shareUrl = progress.shareUrl || progress.publicUrl || null;
    await checkpoint(record, deps);
  }

  if (record.smugmugGalleryKey && deps.uploadToSmugMug && !progress.smugmugUploaded) {
    try {
      await deps.uploadToSmugMug(
        record.smugmugGalleryKey,
        record.finalImage,
        `${record.eventName}-${record.promptName}-generated.jpg`,
        progress.photoRecordId || null,
      );
      progress.smugmugUploaded = true;
      await checkpoint(record, deps);
    } catch {
      // Gallery row is already saved; SmugMug can fail without dropping the photo.
    }
  }

  if (record.dropboxEnabled && record.userId && deps.uploadToDropbox) {
    if (!progress.dropboxGeneratedUploaded) {
      try {
        await deps.uploadToDropbox({
          userId: record.userId,
          eventId: record.eventId,
          eventName: record.eventName,
          imageBase64: record.finalImage,
          imageType: 'generated',
          promptName: record.promptName,
        });
        progress.dropboxGeneratedUploaded = true;
        await checkpoint(record, deps);
      } catch {
        // Dropbox is best effort.
      }
    }
    if (record.capturedImage && !progress.dropboxOriginalUploaded) {
      try {
        await deps.uploadToDropbox({
          userId: record.userId,
          eventId: record.eventId,
          eventName: record.eventName,
          imageBase64: record.capturedImage,
          imageType: 'original',
          promptName: record.promptName,
        });
        progress.dropboxOriginalUploaded = true;
        await checkpoint(record, deps);
      } catch {
        // Dropbox is best effort.
      }
    }
  }

  if (shouldChargeAbandonedCredit(progress)) {
    progress.creditConsumeStarted = true;
    await checkpoint(record, deps);
    if (record.unlimitedCredits) {
      await deps.logUnlimitedUsage?.(record.eventId, record.creditCost);
      progress.creditConsumed = true;
    } else if (record.userId && deps.consumeCredit) {
      try {
        const consumed = await deps.consumeCredit(record.userId, record.creditCost);
        if (creditConsumeSucceeded(consumed)) progress.creditConsumed = true;
        else progress.creditConsumeStarted = false;
      } catch (err) {
        progress.creditConsumeStarted = false;
        await checkpoint(record, deps);
        throw err;
      }
    } else {
      progress.creditConsumed = true;
    }
    await checkpoint(record, deps);
  }

  if (record.reservationId && deps.finishReservation && !progress.reservationFinished) {
    await deps.finishReservation(record.reservationId, true);
    progress.reservationFinished = true;
    await checkpoint(record, deps);
  }

  const saved = savedIdsFromProgress(progress);
  if (!saved) return null;
  progress.saveCompleted = true;
  record.saved = true;
  await checkpoint(record, deps);
  return saved;
}
