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
  /** False while the photo is only the current deferred try. True once Regenerate keeps it. */
  keepOnReload?: boolean;
  /** True when Start Over discarded the photo. Reload may retry a failed usage log, not a gallery save. */
  discarded?: boolean;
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
    keepOnReload: record.keepOnReload,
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

/** The unlimited usage log succeeds only with an explicit true or a returned usage id. */
export function unlimitedUsageLogSucceeded(result: unknown): boolean {
  if (result === true) return true;
  return typeof result === 'string' && result.trim().length > 0;
}

export function shouldChargeAbandonedCredit(progress: AbandonedSaveProgress | null | undefined): boolean {
  // Skip only a charge that already succeeded. A started-but-unfinished charge
  // may never have landed, so a retry or reload must be allowed to charge.
  return progress?.creditConsumed !== true;
}

export const ABANDONED_CREDIT_RECEIPT_PREFIX = 'ff-abandoned-credit:';
export const ABANDONED_KEEP_ON_RELOAD_PREFIX = 'ff-abandoned-keep:';

export interface AbandonedDurableFlagStore {
  mark(id: string): void;
  has(id: string): boolean;
  clear(id: string): void;
}

export function createMemoryDurableFlagStore(
  flags: Set<string> = new Set(),
): AbandonedDurableFlagStore {
  return {
    mark(id) {
      flags.add(id);
    },
    has(id) {
      return flags.has(id);
    },
    clear(id) {
      flags.delete(id);
    },
  };
}

function createLocalStorageFlagStore(prefix: string): AbandonedDurableFlagStore {
  return {
    mark(id) {
      try {
        localStorage.setItem(`${prefix}${id}`, '1');
      } catch {
        // Quota or private mode: IndexedDB checkpoint is the fallback.
      }
    },
    has(id) {
      try {
        return localStorage.getItem(`${prefix}${id}`) === '1';
      } catch {
        return false;
      }
    },
    clear(id) {
      try {
        localStorage.removeItem(`${prefix}${id}`);
      } catch {
        // Ignore storage access errors.
      }
    },
  };
}

const memoryCreditReceipts = new Set<string>();
const memoryKeepOnReloadFlags = new Set<string>();

export function getAbandonedCreditReceiptStore(): AbandonedDurableFlagStore {
  if (typeof localStorage === 'undefined') return createMemoryDurableFlagStore(memoryCreditReceipts);
  return createLocalStorageFlagStore(ABANDONED_CREDIT_RECEIPT_PREFIX);
}

export function getAbandonedKeepOnReloadStore(): AbandonedDurableFlagStore {
  if (typeof localStorage === 'undefined') return createMemoryDurableFlagStore(memoryKeepOnReloadFlags);
  return createLocalStorageFlagStore(ABANDONED_KEEP_ON_RELOAD_PREFIX);
}

export function markAbandonedCreditConsumed(
  recordId: string,
  store: AbandonedDurableFlagStore = getAbandonedCreditReceiptStore(),
): void {
  if (recordId) store.mark(recordId);
}

export function abandonedCreditWasConsumed(
  recordId: string | null | undefined,
  store: AbandonedDurableFlagStore = getAbandonedCreditReceiptStore(),
): boolean {
  return !!recordId && store.has(recordId);
}

export function clearAbandonedCreditReceipt(
  recordId: string,
  store: AbandonedDurableFlagStore = getAbandonedCreditReceiptStore(),
): void {
  store.clear(recordId);
}

export function markAbandonedPhotoKeepOnReload(
  recordId: string,
  store: AbandonedDurableFlagStore = getAbandonedKeepOnReloadStore(),
): void {
  if (recordId) store.mark(recordId);
}

export function abandonedPhotoShouldKeepOnReload(
  record: Pick<AbandonedRegenerateRecord, 'id' | 'keepOnReload' | 'saved' | 'progress' | 'discarded'>,
  store: AbandonedDurableFlagStore = getAbandonedKeepOnReloadStore(),
): boolean {
  if (record.discarded) return false;
  if (record.saved || record.progress?.saveCompleted === true) return false;
  if (record.keepOnReload === false && !store.has(record.id)) return false;
  return true;
}

export function abandonedUsageStillPending(
  record: Pick<AbandonedRegenerateRecord, 'id' | 'progress' | 'unlimitedCredits'>,
  creditStore: AbandonedDurableFlagStore = getAbandonedCreditReceiptStore(),
): boolean {
  if (record.progress?.creditConsumed) return false;
  if (abandonedCreditWasConsumed(record.id, creditStore)) return false;
  return true;
}

/** After a usage retry, keep a regenerated photo whose gallery save has not landed. */
export function shouldClearAbandonedPhotoAfterUsageRetry(
  record: Pick<AbandonedRegenerateRecord, 'id' | 'keepOnReload' | 'saved' | 'progress' | 'discarded'>,
  keepStore: AbandonedDurableFlagStore = getAbandonedKeepOnReloadStore(),
): boolean {
  if (abandonedPhotoShouldKeepOnReload(record, keepStore)) return false;
  return true;
}

export function applyAbandonedCreditReceipt(
  record: AbandonedRegenerateRecord,
  store: AbandonedDurableFlagStore = getAbandonedCreditReceiptStore(),
): AbandonedRegenerateRecord {
  if (abandonedCreditWasConsumed(record.id, store)) {
    record.progress = record.progress || {};
    record.progress.creditConsumed = true;
  }
  return record;
}

/** Charge a successful generation once. A receipt written at success survives a crash before IndexedDB. */
export async function settleGenerationCredit(input: {
  chargeId: string;
  userId?: string | null;
  amount: number;
  unlimitedCredits?: boolean;
  eventId?: string;
  progress?: AbandonedSaveProgress | null;
  consumeCredit?: (userId: string, amount: number, imageId?: string) => Promise<unknown>;
  logUnlimitedUsage?: (eventId: string, amount: number, imageId?: string) => Promise<unknown>;
  receipts?: AbandonedDurableFlagStore;
}): Promise<{ creditConsumed: boolean; creditConsumeStarted: boolean }> {
  const receipts = input.receipts || getAbandonedCreditReceiptStore();
  const progress = input.progress || {};
  if (progress.creditConsumed || abandonedCreditWasConsumed(input.chargeId, receipts)) {
    return { creditConsumed: true, creditConsumeStarted: true };
  }
  progress.creditConsumeStarted = true;
  try {
    if (input.unlimitedCredits) {
      if (input.eventId && input.logUnlimitedUsage) {
        const logged = await input.logUnlimitedUsage(input.eventId, input.amount, input.chargeId);
        if (!unlimitedUsageLogSucceeded(logged)) return { creditConsumed: false, creditConsumeStarted: false };
      }
      markAbandonedCreditConsumed(input.chargeId, receipts);
      return { creditConsumed: true, creditConsumeStarted: true };
    }
    if (input.userId && input.consumeCredit) {
      const consumed = await input.consumeCredit(input.userId, input.amount, input.chargeId);
      if (creditConsumeSucceeded(consumed)) {
        markAbandonedCreditConsumed(input.chargeId, receipts);
        return { creditConsumed: true, creditConsumeStarted: true };
      }
      return { creditConsumed: false, creditConsumeStarted: false };
    }
    markAbandonedCreditConsumed(input.chargeId, receipts);
    return { creditConsumed: true, creditConsumeStarted: true };
  } catch (err) {
    return Promise.reject(err);
  }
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

const ABANDONED_PHOTO_BACKUP_PREFIX = 'ff-abandoned-photo:';

function backupKey(recordId: string): string {
  return `${ABANDONED_PHOTO_BACKUP_PREFIX}${recordId}`;
}

export function writeAbandonedPhotoBackup(record: AbandonedRegenerateRecord): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(backupKey(record.id), JSON.stringify(cloneRecord(record)));
    return true;
  } catch {
    return false;
  }
}

export function readAbandonedPhotoBackup(recordId: string): AbandonedRegenerateRecord | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(backupKey(recordId));
    if (!raw) return null;
    return cloneRecord(JSON.parse(raw) as AbandonedRegenerateRecord);
  } catch {
    return null;
  }
}

export function clearAbandonedPhotoBackup(recordId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(backupKey(recordId));
  } catch {
    // Ignore storage access errors.
  }
}

/** Persist the photo copy, retrying IndexedDB and falling back to localStorage. */
async function recordForDurableWrite(
  record: AbandonedRegenerateRecord,
  store: AbandonedSaveStore,
  keepStore: AbandonedDurableFlagStore = getAbandonedKeepOnReloadStore(),
): Promise<AbandonedRegenerateRecord> {
  const existing = (await store.get(record.id)) || readAbandonedPhotoBackup(record.id);
  const keepOnReload = record.keepOnReload === true
    || existing?.keepOnReload === true
    || keepStore.has(record.id);
  return {
    ...cloneRecord(record),
    keepOnReload,
    discarded: record.discarded === true || existing?.discarded === true,
    progress: { ...(existing?.progress || {}), ...(record.progress || {}) },
    createdAt: existing?.createdAt ?? record.createdAt,
  };
}

export async function persistAbandonedPhotoDurably(
  record: AbandonedRegenerateRecord,
  store: AbandonedSaveStore = getAbandonedSaveStore(),
): Promise<boolean> {
  try {
    await retryAsync(async () => {
      const toWrite = await recordForDurableWrite(record, store);
      await persistAbandonedRegeneratePhoto(toWrite, store);
    }, { attempts: 3, baseDelayMs: 150 });
    clearAbandonedPhotoBackup(record.id);
    return true;
  } catch (err) {
    console.warn('Could not keep the deferred photo in IndexedDB:', err);
    const latest = await recordForDurableWrite(record, store);
    return writeAbandonedPhotoBackup(latest);
  }
}

/** Retry a failed account charge or unlimited usage log without saving the gallery photo again. */
export async function retryAbandonedUsageSettlement(
  record: AbandonedRegenerateRecord,
  deps: {
    consumeCredit?: (userId: string, amount: number, imageId?: string) => Promise<unknown>;
    logUnlimitedUsage?: (eventId: string, amount: number, imageId?: string) => Promise<unknown>;
    persistProgress?: (record: AbandonedRegenerateRecord) => Promise<void>;
    creditReceipts?: AbandonedDurableFlagStore;
  } = {},
): Promise<boolean> {
  const receipts = deps.creditReceipts || getAbandonedCreditReceiptStore();
  applyAbandonedCreditReceipt(record, receipts);
  if (!abandonedUsageStillPending(record, receipts)) return true;
  const settled = await settleGenerationCredit({
    chargeId: record.id,
    userId: record.userId,
    amount: record.creditCost,
    unlimitedCredits: record.unlimitedCredits,
    eventId: record.eventId,
    progress: record.progress,
    consumeCredit: deps.consumeCredit,
    logUnlimitedUsage: deps.logUnlimitedUsage,
    receipts,
  });
  record.progress = {
    ...(record.progress || {}),
    creditConsumed: settled.creditConsumed,
    creditConsumeStarted: settled.creditConsumeStarted,
  };
  if (deps.persistProgress) await deps.persistProgress(record);
  return settled.creditConsumed;
}

export async function cleanupUnkeptAbandonedPhotos(
  eventId: string,
  options: {
    retainIds?: Iterable<string>;
    store?: AbandonedSaveStore;
    keepStore?: AbandonedDurableFlagStore;
    creditStore?: AbandonedDurableFlagStore;
  } = {},
): Promise<string[]> {
  const store = options.store || getAbandonedSaveStore();
  const keepStore = options.keepStore || getAbandonedKeepOnReloadStore();
  const creditStore = options.creditStore || getAbandonedCreditReceiptStore();
  const retain = new Set(options.retainIds || []);
  const removed: string[] = [];
  for (const record of await store.listByEvent(eventId)) {
    if (retain.has(record.id)) continue;
    if (abandonedPhotoShouldKeepOnReload(record, keepStore)) continue;
    if (abandonedUsageStillPending(record, creditStore)) continue;
    await store.delete(record.id);
    keepStore.clear(record.id);
    creditStore.clear(record.id);
    clearAbandonedPhotoBackup(record.id);
    removed.push(record.id);
  }
  if (typeof localStorage !== 'undefined') {
    const backupIds: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key?.startsWith(ABANDONED_PHOTO_BACKUP_PREFIX)) {
        backupIds.push(key.slice(ABANDONED_PHOTO_BACKUP_PREFIX.length));
      }
    }
    for (const id of backupIds) {
      if (retain.has(id) || removed.includes(id)) continue;
      const backup = readAbandonedPhotoBackup(id);
      if (!backup || backup.eventId !== eventId) continue;
      if (abandonedPhotoShouldKeepOnReload(backup, keepStore)) continue;
      if (abandonedUsageStillPending(backup, creditStore)) continue;
      await store.delete(id);
      keepStore.clear(id);
      creditStore.clear(id);
      clearAbandonedPhotoBackup(id);
      removed.push(id);
    }
  }
  return removed;
}

export async function loadAbandonedRegeneratePhotos(
  eventId: string,
  store: AbandonedSaveStore = getAbandonedSaveStore(),
  keepStore: AbandonedDurableFlagStore = getAbandonedKeepOnReloadStore(),
  creditStore: AbandonedDurableFlagStore = getAbandonedCreditReceiptStore(),
): Promise<AbandonedRegenerateRecord[]> {
  const records = await store.listByEvent(eventId);
  const recovered: AbandonedRegenerateRecord[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    if (!abandonedPhotoShouldKeepOnReload(record, keepStore)) continue;
    recovered.push(applyAbandonedCreditReceipt(record, creditStore));
    seen.add(record.id);
  }
  if (typeof localStorage !== 'undefined') {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key?.startsWith(ABANDONED_PHOTO_BACKUP_PREFIX)) continue;
      const backup = readAbandonedPhotoBackup(key.slice(ABANDONED_PHOTO_BACKUP_PREFIX.length));
      if (!backup || backup.eventId !== eventId || seen.has(backup.id)) continue;
      if (!abandonedPhotoShouldKeepOnReload(backup, keepStore)) continue;
      recovered.push(applyAbandonedCreditReceipt(backup, creditStore));
    }
  }
  return recovered;
}

export async function loadAbandonedUsageRetryPhotos(
  eventId: string,
  store: AbandonedSaveStore = getAbandonedSaveStore(),
  creditStore: AbandonedDurableFlagStore = getAbandonedCreditReceiptStore(),
): Promise<AbandonedRegenerateRecord[]> {
  const records = await store.listByEvent(eventId);
  const pending: AbandonedRegenerateRecord[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    if (!abandonedUsageStillPending(record, creditStore)) continue;
    pending.push(applyAbandonedCreditReceipt(record, creditStore));
    seen.add(record.id);
  }
  if (typeof localStorage !== 'undefined') {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key?.startsWith(ABANDONED_PHOTO_BACKUP_PREFIX)) continue;
      const backup = readAbandonedPhotoBackup(key.slice(ABANDONED_PHOTO_BACKUP_PREFIX.length));
      if (!backup || backup.eventId !== eventId || seen.has(backup.id)) continue;
      if (!abandonedUsageStillPending(backup, creditStore)) continue;
      pending.push(applyAbandonedCreditReceipt(backup, creditStore));
    }
  }
  return pending;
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
  return (await store.get(recordId)) || readAbandonedPhotoBackup(recordId);
}

export async function clearAbandonedRegeneratePhoto(
  recordId: string,
  store: AbandonedSaveStore = getAbandonedSaveStore(),
  keepStore: AbandonedDurableFlagStore = getAbandonedKeepOnReloadStore(),
  creditStore: AbandonedDurableFlagStore = getAbandonedCreditReceiptStore(),
): Promise<void> {
  await store.delete(recordId);
  keepStore.clear(recordId);
  creditStore.clear(recordId);
  clearAbandonedPhotoBackup(recordId);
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
  consumeCredit?: (userId: string, amount: number, imageId?: string) => Promise<unknown>;
  finishReservation?: (reservationId: string, success: boolean) => Promise<unknown>;
  logUnlimitedUsage?: (eventId: string, amount: number, imageId?: string) => Promise<unknown>;
  persistProgress?: (record: AbandonedRegenerateRecord) => Promise<void>;
  creditReceipts?: AbandonedDurableFlagStore;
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
  applyAbandonedCreditReceipt(record, deps.creditReceipts || getAbandonedCreditReceiptStore());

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
    const receipts = deps.creditReceipts || getAbandonedCreditReceiptStore();
    if (record.unlimitedCredits) {
      const logged = deps.logUnlimitedUsage
        ? await deps.logUnlimitedUsage(record.eventId, record.creditCost, record.id)
        : true;
      if (!unlimitedUsageLogSucceeded(logged)) {
        progress.creditConsumeStarted = false;
      } else {
        markAbandonedCreditConsumed(record.id, receipts);
        progress.creditConsumed = true;
      }
    } else if (record.userId && deps.consumeCredit) {
      try {
        const consumed = await deps.consumeCredit(record.userId, record.creditCost, record.id);
        if (creditConsumeSucceeded(consumed)) {
          // Synchronous receipt so a crash before the IndexedDB checkpoint
          // cannot charge this photo again on reload.
          markAbandonedCreditConsumed(record.id, receipts);
          progress.creditConsumed = true;
        } else progress.creditConsumeStarted = false;
      } catch (err) {
        progress.creditConsumeStarted = false;
        await checkpoint(record, deps);
        throw err;
      }
    } else {
      markAbandonedCreditConsumed(record.id, receipts);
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
  if (abandonedUsageStillPending(record, deps.creditReceipts || getAbandonedCreditReceiptStore())) {
    await checkpoint(record, deps);
    return saved;
  }
  progress.saveCompleted = true;
  record.saved = true;
  await checkpoint(record, deps);
  return saved;
}
