import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  abandonedRegenerateRecordId,
  clearAbandonedRegeneratePhoto,
  createJoinablePhotoSave,
  createMemoryAbandonedSaveStore,
  loadAbandonedRegeneratePhoto,
  loadAbandonedRegeneratePhotos,
  persistAbandonedRegeneratePhoto,
  resolveAbandonedPersistId,
  resolveAbandonedPersistImage,
  retryAbandonedPhotoSave,
  retryAbandonedUsageSettlement,
  savePersistedAbandonedPhoto,
  shouldApplyAbandonedSaveAfterFailedRegenerate,
  shouldChargeAbandonedCredit,
  shouldDiscardPendingOnStartOver,
  shouldKeepAbandonedPhotoUntilSaved,
  creditConsumeSucceeded,
  unlimitedUsageLogSucceeded,
  settleGenerationCredit,
  createMemoryDurableFlagStore,
  markAbandonedPhotoKeepOnReload,
  cleanupUnkeptAbandonedPhotos,
  persistAbandonedPhotoDurably,
  abandonedUsageStillPending,
  shouldClearAbandonedPhotoAfterUsageRetry,
  abandonedPhotoShouldKeepOnReload,
  writeAbandonedPhotoBackup,
  readAbandonedPhotoBackup,
  type AbandonedRegenerateRecord,
  type ResumeAbandonedSaveDeps,
} from './abandonedRegenerateSave.ts';

const noSleep = async () => {};

let sampleRecordSeq = 0;
function sampleRecord(overrides: Partial<AbandonedRegenerateRecord> = {}): AbandonedRegenerateRecord {
  sampleRecordSeq += 1;
  return {
    id: abandonedRegenerateRecordId('event-1', `photo-${sampleRecordSeq}`),
    eventId: 'event-1',
    eventName: 'Holiday',
    promptId: 'prompt-1',
    promptName: 'Studio',
    finalImage: 'data:image/jpeg;base64,abc',
    capturedImage: 'data:image/jpeg;base64,orig',
    reservationId: 'res-1',
    creditCost: 1,
    userId: 'user-1',
    unlimitedCredits: false,
    smugmugGalleryKey: 'gal-1',
    dropboxEnabled: true,
    retentionDays: 30,
    saved: false,
    createdAt: 1,
    progress: {},
    ...overrides,
  };
}

function countingDeps(store = createMemoryAbandonedSaveStore(new Map())): {
  deps: ResumeAbandonedSaveDeps;
  counts: { uploads: number; inserts: number; images: number; credits: number; originals: number; dropbox: number };
} {
  const counts = { uploads: 0, inserts: 0, images: 0, credits: 0, originals: 0, dropbox: 0 };
  const deps: ResumeAbandonedSaveDeps = {
    uploadGeneratedPhoto: async () => {
      counts.uploads += 1;
      return { url: 'https://cdn.example/photo.jpg', path: 'event-1/photo.jpg' };
    },
    uploadOriginalPhoto: async () => {
      counts.originals += 1;
      return { url: 'https://cdn.example/orig.jpg', path: 'event-1/originals/orig.jpg' };
    },
    findEventPhotoByStoragePath: async () => null,
    saveEventPhotoRecord: async () => {
      counts.inserts += 1;
      return 'photo-1';
    },
    saveGeneratedImage: async () => {
      counts.images += 1;
      return 'img-1';
    },
    uploadToSmugMug: async () => {},
    uploadToDropbox: async () => {
      counts.dropbox += 1;
    },
    consumeCredit: async () => {
      counts.credits += 1;
      return { success: true };
    },
    finishReservation: async () => {},
    persistProgress: (record) => persistAbandonedRegeneratePhoto(record, store),
  };
  return { deps, counts };
}

test('Regenerate tap keeps the previous photo so a close or reload can still save it', async () => {
  const store = createMemoryAbandonedSaveStore(new Map());
  await persistAbandonedRegeneratePhoto(sampleRecord(), store);
  const loaded = await loadAbandonedRegeneratePhoto('event-1', store);
  assert.ok(loaded);
  assert.equal(loaded.finalImage, 'data:image/jpeg;base64,abc');
  assert.equal(loaded.saved, false);
  await clearAbandonedRegeneratePhoto(loaded.id, store);
  assert.equal(await loadAbandonedRegeneratePhoto('event-1', store), null);
});

test('a later abandoned photo does not overwrite an earlier unsaved one', async () => {
  const store = createMemoryAbandonedSaveStore(new Map());
  await persistAbandonedRegeneratePhoto(sampleRecord({ id: abandonedRegenerateRecordId('event-1', 'first') }), store);
  await persistAbandonedRegeneratePhoto(sampleRecord({
    id: abandonedRegenerateRecordId('event-1', 'second'),
    finalImage: 'data:image/jpeg;base64,second',
  }), store);
  const loaded = await loadAbandonedRegeneratePhotos('event-1', store);
  assert.equal(loaded.length, 2);
  await clearAbandonedRegeneratePhoto(abandonedRegenerateRecordId('event-1', 'second'), store);
  const remaining = await loadAbandonedRegeneratePhotos('event-1', store);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, abandonedRegenerateRecordId('event-1', 'first'));
});

test('two regenerates through the kiosk persist path keep each previous photo separately', async () => {
  const store = createMemoryAbandonedSaveStore(new Map());
  const firstPending: { persistId?: string | null; abandonedImage?: string | null } = {
    abandonedImage: 'data:image/jpeg;base64,first',
  };
  firstPending.persistId = resolveAbandonedPersistId({
    eventId: 'event-1',
    pendingPersistId: firstPending.persistId,
  });
  await persistAbandonedRegeneratePhoto(sampleRecord({
    id: firstPending.persistId,
    finalImage: resolveAbandonedPersistImage({
      pendingImage: firstPending.abandonedImage,
      currentFinalImage: 'data:image/jpeg;base64,first',
    }) || '',
  }), store);

  const secondPending: { persistId?: string | null; abandonedImage?: string | null } = {
    abandonedImage: 'data:image/jpeg;base64,second',
  };
  secondPending.persistId = resolveAbandonedPersistId({
    eventId: 'event-1',
    pendingPersistId: secondPending.persistId,
  });
  assert.notEqual(secondPending.persistId, firstPending.persistId);
  await persistAbandonedRegeneratePhoto(sampleRecord({
    id: secondPending.persistId,
    finalImage: resolveAbandonedPersistImage({
      pendingImage: secondPending.abandonedImage,
      currentFinalImage: 'data:image/jpeg;base64,second',
    }) || '',
  }), store);

  const loaded = await loadAbandonedRegeneratePhotos('event-1', store);
  assert.equal(loaded.length, 2);
  assert.equal(loaded.find((record) => record.id === firstPending.persistId)?.finalImage, 'data:image/jpeg;base64,first');
  assert.equal(loaded.find((record) => record.id === secondPending.persistId)?.finalImage, 'data:image/jpeg;base64,second');

  await clearAbandonedRegeneratePhoto(firstPending.persistId, store);
  const remaining = await loadAbandonedRegeneratePhotos('event-1', store);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, secondPending.persistId);
  assert.equal(remaining[0].finalImage, 'data:image/jpeg;base64,second');
});

test('a charged credit is not charged again if the success checkpoint was missed', () => {
  assert.equal(shouldChargeAbandonedCredit({}), true);
  assert.equal(shouldChargeAbandonedCredit({ creditConsumeStarted: true }), true);
  assert.equal(shouldChargeAbandonedCredit({ creditConsumed: true }), false);
  assert.equal(creditConsumeSucceeded({ success: true }), true);
  assert.equal(creditConsumeSucceeded({ success: false }), false);
  assert.equal(creditConsumeSucceeded({}), false);
  assert.equal(creditConsumeSucceeded(undefined), false);
});

test('a successful reload charge is not repeated on retry', async () => {
  const store = createMemoryAbandonedSaveStore(new Map());
  const record = sampleRecord();
  const { deps, counts } = countingDeps(store);
  let reservationAttempts = 0;
  deps.finishReservation = async () => {
    reservationAttempts += 1;
    if (reservationAttempts === 1) throw new Error('reservation finish failed');
  };
  await assert.rejects(() => savePersistedAbandonedPhoto(record, deps));
  assert.equal(counts.credits, 1);
  assert.equal(record.progress.creditConsumed, true);
  const saved = await savePersistedAbandonedPhoto(record, deps);
  assert.equal(saved?.generatedImageId, 'img-1');
  assert.equal(counts.credits, 1);
  assert.equal(counts.uploads, 1);
  assert.equal(counts.inserts, 1);
});

test('reload recovery returns the credit charge result so a later retry does not charge again', async () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  const resumeStart = kiosk.indexOf('If the kiosk reloads while a previous Guest Regenerate photo is still unsaved');
  const resumeBody = kiosk.slice(resumeStart, kiosk.indexOf('Could not resume the previous Guest Regenerate photo save', resumeStart));
  assert.match(resumeBody, /consumeCredit:\s*\(userId,\s*amount,\s*imageId\)\s*=>\s*consumeCredit\(userId,\s*amount,\s*imageId\)/);
  assert.equal(resumeBody.includes('await consumeCredit(userId, amount);'), false);

  const store = createMemoryAbandonedSaveStore(new Map());
  const record = sampleRecord();
  const { deps, counts } = countingDeps(store);
  const reloadConsumeCredit = async (userId: string, amount: number) => {
    counts.credits += 1;
    return { success: true, consumed_from: 'event', userId, amount };
  };
  deps.consumeCredit = reloadConsumeCredit;
  let reservationAttempts = 0;
  deps.finishReservation = async () => {
    reservationAttempts += 1;
    if (reservationAttempts === 1) throw new Error('reservation finish failed');
  };
  await assert.rejects(() => savePersistedAbandonedPhoto(record, deps));
  assert.equal(counts.credits, 1);
  assert.equal(record.progress.creditConsumed, true);
  const saved = await savePersistedAbandonedPhoto(record, deps);
  assert.equal(saved?.generatedImageId, 'img-1');
  assert.equal(counts.credits, 1);
});

test('a thrown or unfinished credit charge is retried instead of skipped forever', async () => {
  const store = createMemoryAbandonedSaveStore(new Map());
  const record = sampleRecord({ progress: { creditConsumeStarted: true } });
  const { deps, counts } = countingDeps(store);
  const saved = await savePersistedAbandonedPhoto(record, deps);
  assert.equal(saved?.generatedImageId, 'img-1');
  assert.equal(counts.credits, 1);
  assert.equal(record.progress.creditConsumed, true);

  const throwRecord = sampleRecord({ id: abandonedRegenerateRecordId('event-1', 'photo-throw') });
  const throwDeps = countingDeps(store);
  let attempts = 0;
  throwDeps.deps.consumeCredit = async () => {
    attempts += 1;
    throwDeps.counts.credits += 1;
    if (attempts === 1) throw new Error('charge failed');
    return { success: true };
  };
  await assert.rejects(() => savePersistedAbandonedPhoto(throwRecord, throwDeps.deps));
  assert.equal(throwRecord.progress.creditConsumeStarted, false);
  assert.equal(throwRecord.progress.creditConsumed, undefined);
  const retried = await savePersistedAbandonedPhoto(throwRecord, throwDeps.deps);
  assert.equal(retried?.generatedImageId, 'img-1');
  assert.equal(throwDeps.counts.credits, 2);
  assert.equal(throwRecord.progress.creditConsumed, true);
});

test('Start Over during regeneration does not discard the previous photo', () => {
  assert.equal(shouldDiscardPendingOnStartOver({ regenerateInFlight: true }), false);
  assert.equal(shouldDiscardPendingOnStartOver({ regenerateInFlight: false }), true);
  assert.equal(shouldDiscardPendingOnStartOver({}), true);
});

test('a failed previous-photo save is retried and the photo is kept until it saves', async () => {
  let calls = 0;
  const saved = await retryAbandonedPhotoSave(async () => {
    calls += 1;
    if (calls === 1) return null;
    return { shareUrl: 'https://photo.example/1', generatedImageId: 'img-1', photoRecordId: 'p-1' };
  }, { attempts: 3, sleep: noSleep });
  assert.equal(calls, 2);
  assert.equal(saved?.generatedImageId, 'img-1');
  assert.equal(shouldKeepAbandonedPhotoUntilSaved({ saved: false }), true);
  assert.equal(shouldKeepAbandonedPhotoUntilSaved({ saved: true }), false);
});

test('reload recovery saves the persisted previous photo to the gallery and SmugMug once', async () => {
  const store = createMemoryAbandonedSaveStore(new Map());
  const { deps, counts } = countingDeps(store);
  const saved = await savePersistedAbandonedPhoto(sampleRecord(), deps);
  assert.equal(counts.uploads, 1);
  assert.equal(counts.inserts, 1);
  assert.equal(counts.credits, 1);
  assert.equal(counts.originals, 1);
  assert.equal(counts.dropbox, 2);
  assert.equal(saved?.generatedImageId, 'img-1');
  assert.equal(saved?.photoRecordId, 'photo-1');
});

test('a reload racing the in-session save continues from checkpoints and does not charge twice', async () => {
  const store = createMemoryAbandonedSaveStore(new Map());
  const record = sampleRecord({
    progress: {
      storagePath: 'event-1/photo.jpg',
      publicUrl: 'https://cdn.example/photo.jpg',
      photoRecordId: 'photo-1',
      generatedImageId: 'img-1',
      shareUrl: 'https://cdn.example/photo.jpg',
      creditConsumed: true,
      reservationFinished: true,
    },
  });
  await persistAbandonedRegeneratePhoto(record, store);
  const { deps, counts } = countingDeps(store);
  const saved = await savePersistedAbandonedPhoto(record, deps);
  assert.equal(counts.uploads, 0);
  assert.equal(counts.inserts, 0);
  assert.equal(counts.images, 0);
  assert.equal(counts.credits, 0);
  assert.equal(saved?.generatedImageId, 'img-1');
  assert.equal(saved?.photoRecordId, 'photo-1');
});

test('a retry after a partial save does not upload or insert the gallery row again', async () => {
  const store = createMemoryAbandonedSaveStore(new Map());
  const record = sampleRecord();
  const { deps, counts } = countingDeps(store);
  let imageAttempts = 0;
  deps.saveGeneratedImage = async () => {
    imageAttempts += 1;
    counts.images += 1;
    if (imageAttempts === 1) throw new Error('record failed');
    return 'img-1';
  };
  const first = await savePersistedAbandonedPhoto(record, deps);
  assert.equal(first, null);
  assert.equal(counts.uploads, 1);
  assert.equal(counts.inserts, 1);
  const second = await savePersistedAbandonedPhoto(record, deps);
  assert.equal(second?.generatedImageId, 'img-1');
  assert.equal(counts.uploads, 1);
  assert.equal(counts.inserts, 1);
  assert.equal(counts.images, 2);
  assert.equal(counts.credits, 1);
});

test('Download or share after a failed regeneration joins the previous save already running', async () => {
  let pipelineRuns = 0;
  let release: (value: { shareUrl: string; generatedImageId: string; photoRecordId: string }) => void = () => {};
  const joinable = createJoinablePhotoSave(() => {
    pipelineRuns += 1;
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  const abandonedSave = joinable.run();
  const downloadOrShare = joinable.run();
  assert.equal(pipelineRuns, 1);
  release({ shareUrl: 'https://photo.example/1', generatedImageId: 'img-1', photoRecordId: 'p-1' });
  const [first, second] = await Promise.all([abandonedSave, downloadOrShare]);
  assert.equal(pipelineRuns, 1);
  assert.deepEqual(first, second);
  const third = await joinable.run();
  assert.equal(pipelineRuns, 1);
  assert.equal(third?.generatedImageId, 'img-1');
});

test('a successful generation charge is not repeated after a crash before the IndexedDB checkpoint', async () => {
  const receipts = createMemoryDurableFlagStore(new Set());
  let charges = 0;
  const seen: Array<string | undefined> = [];
  const consume = async (_userId: string, _amount: number, imageId?: string) => {
    charges += 1;
    seen.push(imageId);
    return { success: true };
  };
  const first = await settleGenerationCredit({
    chargeId: 'gen-1',
    userId: 'user-1',
    amount: 1,
    consumeCredit: consume,
    receipts,
  });
  assert.equal(first.creditConsumed, true);
  assert.equal(charges, 1);
  const reload = await settleGenerationCredit({
    chargeId: 'gen-1',
    userId: 'user-1',
    amount: 1,
    consumeCredit: consume,
    receipts,
  });
  assert.equal(reload.creditConsumed, true);
  assert.equal(charges, 1);
  assert.deepEqual(seen, ['gen-1']);
});

test('a failed generation charge stays retryable and is not treated as consumed', async () => {
  const receipts = createMemoryDurableFlagStore(new Set());
  let charges = 0;
  const consume = async () => {
    charges += 1;
    return charges === 1 ? { success: false } : { success: true };
  };
  const first = await settleGenerationCredit({
    chargeId: 'gen-fail',
    userId: 'user-1',
    amount: 1,
    consumeCredit: consume,
    receipts,
  });
  assert.equal(first.creditConsumed, false);
  const second = await settleGenerationCredit({
    chargeId: 'gen-fail',
    userId: 'user-1',
    amount: 1,
    consumeCredit: consume,
    receipts,
  });
  assert.equal(second.creditConsumed, true);
  assert.equal(charges, 2);
});

test('unlimited-credit generations log usage once', async () => {
  const receipts = createMemoryDurableFlagStore(new Set());
  let logs = 0;
  const seen: Array<string | undefined> = [];
  const logUnlimitedUsage = async (_eventId: string, _amount: number, imageId?: string) => {
    logs += 1;
    seen.push(imageId);
    return true;
  };
  await settleGenerationCredit({
    chargeId: 'gen-unlimited',
    amount: 2,
    unlimitedCredits: true,
    eventId: 'event-1',
    logUnlimitedUsage,
    receipts,
  });
  await settleGenerationCredit({
    chargeId: 'gen-unlimited',
    amount: 2,
    unlimitedCredits: true,
    eventId: 'event-1',
    logUnlimitedUsage,
    receipts,
  });
  assert.equal(logs, 1);
  assert.deepEqual(seen, ['gen-unlimited']);
});

test('a null unlimited usage log result stays pending and is not treated as done', async () => {
  assert.equal(unlimitedUsageLogSucceeded(null), false);
  assert.equal(unlimitedUsageLogSucceeded(undefined), false);
  assert.equal(unlimitedUsageLogSucceeded(false), false);
  assert.equal(unlimitedUsageLogSucceeded(''), false);
  assert.equal(unlimitedUsageLogSucceeded(true), true);
  assert.equal(unlimitedUsageLogSucceeded('11111111-1111-1111-1111-111111111111'), true);

  const receipts = createMemoryDurableFlagStore(new Set());
  let logs = 0;
  const logUnlimitedUsage = async () => {
    logs += 1;
    return logs === 1 ? null : true;
  };
  const first = await settleGenerationCredit({
    chargeId: 'gen-unlimited-null',
    amount: 1,
    unlimitedCredits: true,
    eventId: 'event-1',
    logUnlimitedUsage,
    receipts,
  });
  assert.equal(first.creditConsumed, false);
  assert.equal(receipts.has('gen-unlimited-null'), false);
  const second = await settleGenerationCredit({
    chargeId: 'gen-unlimited-null',
    amount: 1,
    unlimitedCredits: true,
    eventId: 'event-1',
    logUnlimitedUsage,
    receipts,
  });
  assert.equal(second.creditConsumed, true);
  assert.equal(logs, 2);
});

test('a failed unlimited usage log stays retryable and is not treated as done', async () => {
  const receipts = createMemoryDurableFlagStore(new Set());
  let logs = 0;
  const logUnlimitedUsage = async () => {
    logs += 1;
    return logs > 1;
  };
  const first = await settleGenerationCredit({
    chargeId: 'gen-unlimited-fail',
    amount: 1,
    unlimitedCredits: true,
    eventId: 'event-1',
    logUnlimitedUsage,
    receipts,
  });
  assert.equal(first.creditConsumed, false);
  assert.equal(receipts.has('gen-unlimited-fail'), false);
  const second = await settleGenerationCredit({
    chargeId: 'gen-unlimited-fail',
    amount: 1,
    unlimitedCredits: true,
    eventId: 'event-1',
    logUnlimitedUsage,
    receipts,
  });
  assert.equal(second.creditConsumed, true);
  assert.equal(logs, 2);
  const third = await settleGenerationCredit({
    chargeId: 'gen-unlimited-fail',
    amount: 1,
    unlimitedCredits: true,
    eventId: 'event-1',
    logUnlimitedUsage,
    receipts,
  });
  assert.equal(third.creditConsumed, true);
  assert.equal(logs, 2);
});

test('reload recovery deletes unkept photo copies and keeps regenerated ones', async () => {
  const store = createMemoryAbandonedSaveStore(new Map());
  const keep = createMemoryDurableFlagStore(new Set());
  const receipts = createMemoryDurableFlagStore(new Set());
  const unkept = sampleRecord({ keepOnReload: false });
  const kept = sampleRecord({ keepOnReload: true });
  receipts.mark(unkept.id);
  await persistAbandonedRegeneratePhoto(unkept, store);
  await persistAbandonedRegeneratePhoto(kept, store);
  const removed = await cleanupUnkeptAbandonedPhotos('event-1', { store, keepStore: keep, creditStore: receipts });
  assert.deepEqual(removed, [unkept.id]);
  assert.equal(await store.get(unkept.id), null);
  assert.equal(receipts.has(unkept.id), false);
  assert.equal((await store.get(kept.id))?.id, kept.id);
  const recovered = await loadAbandonedRegeneratePhotos('event-1', store, keep, receipts);
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].id, kept.id);
});

test('a failed unlimited log keeps the saved photo until a later retry logs it', async () => {
  const store = createMemoryAbandonedSaveStore(new Map());
  const receipts = createMemoryDurableFlagStore(new Set());
  const record = sampleRecord({ unlimitedCredits: true, keepOnReload: true });
  const { deps, counts } = countingDeps(store);
  deps.creditReceipts = receipts;
  let logs = 0;
  deps.logUnlimitedUsage = async () => {
    logs += 1;
    return logs > 1;
  };
  const first = await savePersistedAbandonedPhoto(record, deps);
  assert.equal(first?.generatedImageId, 'img-1');
  assert.equal(record.progress.saveCompleted, undefined);
  assert.equal(abandonedUsageStillPending(record, receipts), true);
  assert.equal(counts.uploads, 1);
  const second = await savePersistedAbandonedPhoto(record, deps);
  assert.equal(second?.generatedImageId, 'img-1');
  assert.equal(counts.uploads, 1);
  assert.equal(logs, 2);
  assert.equal(record.progress.creditConsumed, true);
  assert.equal(record.progress.saveCompleted, true);
});

test('reload cleanup also removes an unkept localStorage backup', async () => {
  const memory = new Map<string, string>();
  const localStorageMock = {
    get length() { return memory.size; },
    key(index: number) { return [...memory.keys()][index] ?? null; },
    getItem(key: string) { return memory.get(key) ?? null; },
    setItem(key: string, value: string) { memory.set(key, value); },
    removeItem(key: string) { memory.delete(key); },
  };
  Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock, configurable: true });
  const store = createMemoryAbandonedSaveStore(new Map());
  const keep = createMemoryDurableFlagStore(new Set());
  const receipts = createMemoryDurableFlagStore(new Set());
  const unkept = sampleRecord({ keepOnReload: false });
  receipts.mark(unkept.id);
  assert.equal(writeAbandonedPhotoBackup(unkept), true);
  const removed = await cleanupUnkeptAbandonedPhotos('event-1', { store, keepStore: keep, creditStore: receipts });
  assert.equal(removed.includes(unkept.id), true);
  assert.equal(readAbandonedPhotoBackup(unkept.id), null);
  assert.equal(receipts.has(unkept.id), false);
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

test('a late persist retry keeps a photo that was already marked kept', async () => {
  const store = createMemoryAbandonedSaveStore(new Map());
  const stale = sampleRecord({ keepOnReload: false });
  await persistAbandonedRegeneratePhoto({ ...stale, keepOnReload: true }, store);
  await persistAbandonedPhotoDurably(stale, store);
  assert.equal((await store.get(stale.id))?.keepOnReload, true);
});

test('each persist attempt re-reads the keep flag', async () => {
  let puts = 0;
  const inner = createMemoryAbandonedSaveStore(new Map());
  const stale = sampleRecord({ keepOnReload: false });
  const store = {
    ...inner,
    async put(record: AbandonedRegenerateRecord) {
      puts += 1;
      if (puts === 1) {
        await inner.put({ ...stale, keepOnReload: true });
        throw new Error('indexeddb unavailable');
      }
      await inner.put(record);
    },
    async get(id: string) {
      return inner.get(id);
    },
  };
  assert.equal(await persistAbandonedPhotoDurably(stale, store), true);
  assert.equal((await inner.get(stale.id))?.keepOnReload, true);
});

test('a usage retry logs or charges without saving the gallery photo again', async () => {
  const receipts = createMemoryDurableFlagStore(new Set());
  const record = sampleRecord({
    unlimitedCredits: true,
    keepOnReload: false,
    progress: {
      shareUrl: 'https://cdn.example/photo.jpg',
      generatedImageId: 'img-1',
    },
  });
  let logs = 0;
  const logged = await retryAbandonedUsageSettlement(record, {
    creditReceipts: receipts,
    logUnlimitedUsage: async () => {
      logs += 1;
      return true;
    },
  });
  assert.equal(logged, true);
  assert.equal(logs, 1);
  assert.equal(record.progress.creditConsumed, true);
  const again = await retryAbandonedUsageSettlement(record, {
    creditReceipts: receipts,
    logUnlimitedUsage: async () => {
      logs += 1;
      return true;
    },
  });
  assert.equal(again, true);
  assert.equal(logs, 1);
});

test('a failed account charge stays pending so reload can retry it', () => {
  const record = sampleRecord({ unlimitedCredits: false, progress: {} });
  assert.equal(abandonedUsageStillPending(record, createMemoryDurableFlagStore(new Set())), true);
});

test('a usage retry does not delete a kept photo whose gallery save has not landed', () => {
  const keep = createMemoryDurableFlagStore(new Set());
  const kept = sampleRecord({
    keepOnReload: false,
    progress: { creditConsumed: true },
  });
  keep.mark(kept.id);
  assert.equal(abandonedPhotoShouldKeepOnReload(kept, keep), true);
  assert.equal(shouldClearAbandonedPhotoAfterUsageRetry(kept, keep), false);
  const unkept = sampleRecord({ keepOnReload: false, progress: { creditConsumed: true } });
  assert.equal(shouldClearAbandonedPhotoAfterUsageRetry(unkept, keep), true);
});

test('kiosk retries the usage log itself instead of the joinable gallery save', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  const abandonedStart = kiosk.indexOf('const saveAbandonedPendingPhoto');
  const abandonedBody = kiosk.slice(abandonedStart, kiosk.indexOf('\n  };', abandonedStart));
  assert.match(abandonedBody, /retryAbandonedUsageSettlement/);
  assert.equal(abandonedBody.includes('void pending.run();'), false);
  const resumeStart = kiosk.indexOf('If the kiosk reloads while a previous Guest Regenerate photo is still unsaved');
  const resumeBody = kiosk.slice(resumeStart, kiosk.indexOf('Could not resume the previous Guest Regenerate photo save', resumeStart));
  assert.match(resumeBody, /retryAbandonedUsageSettlement/);
  assert.equal(resumeBody.includes('if (!record.discarded || !abandonedUsageStillPending(record)) continue;'), false);
  assert.match(resumeBody, /shouldClearAbandonedPhotoAfterUsageRetry/);
  assert.equal(resumeBody.includes('record.keepOnReload === false'), false);
  const firstCleanup = resumeBody.indexOf('cleanupUnkeptAbandonedPhotos(event.id)');
  const secondCleanup = resumeBody.indexOf('cleanupUnkeptAbandonedPhotos(event.id)', firstCleanup + 1);
  assert.ok(firstCleanup >= 0);
  assert.equal(secondCleanup, -1);
});

test('a failed first photo write is retried before giving up', async () => {
  let puts = 0;
  const inner = createMemoryAbandonedSaveStore(new Map());
  const store = {
    ...inner,
    async put(record: AbandonedRegenerateRecord) {
      puts += 1;
      if (puts < 3) throw new Error('indexeddb unavailable');
      await inner.put(record);
    },
  };
  const record = sampleRecord({ keepOnReload: false });
  assert.equal(await persistAbandonedPhotoDurably(record, store), true);
  assert.equal(puts, 3);
  assert.equal((await inner.get(record.id))?.finalImage, record.finalImage);
});

test('a deferred photo is kept for reload only after Regenerate marks it', async () => {
  const store = createMemoryAbandonedSaveStore(new Map());
  const keep = createMemoryDurableFlagStore(new Set());
  const pending = sampleRecord({ keepOnReload: false });
  await persistAbandonedRegeneratePhoto(pending, store);
  assert.equal((await loadAbandonedRegeneratePhotos('event-1', store, keep)).length, 0);
  markAbandonedPhotoKeepOnReload(pending.id, keep);
  const recovered = await loadAbandonedRegeneratePhotos('event-1', store, keep);
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].id, pending.id);
});

test('kiosk charges every returned image before save, including deferred regenerations', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  const gen = kiosk.slice(kiosk.indexOf('const handleGenerate'), kiosk.indexOf('// --- SMS LOGIC ---'));
  const imageBack = gen.indexOf('generateBoothImage(');
  const charged = gen.indexOf('settleGenerationCredit(');
  const shown = gen.indexOf("setView('result')");
  assert.ok(charged > imageBack && charged < shown);
  assert.match(gen, /finishEventCreditReservation\(reservationId, true\)/);
  assert.match(gen, /keepOnReload: false/);
  assert.match(gen, /persistAbandonedPhotoDurably/);
  assert.match(kiosk, /cleanupUnkeptAbandonedPhotos\(event\.id\)/);
  const discard = kiosk.slice(kiosk.indexOf('const settleDiscardedPendingSave'), kiosk.indexOf('const discardPendingPhoto'));
  assert.match(discard, /settleGenerationCredit/);
  assert.match(discard, /finishEventCreditReservation\(pending.reservationId, true\)/);
  assert.equal(discard.includes('finishEventCreditReservation(pending.reservationId, false)'), false);
});

test('a failed regenerate restore may apply the previous photo save; a new try may not', () => {
  assert.equal(shouldApplyAbandonedSaveAfterFailedRegenerate({
    restoredPreviousPhoto: true,
    regenerateInFlight: false,
  }), true);
  assert.equal(shouldApplyAbandonedSaveAfterFailedRegenerate({
    restoredPreviousPhoto: false,
    regenerateInFlight: false,
  }), false);
  assert.equal(shouldApplyAbandonedSaveAfterFailedRegenerate({
    restoredPreviousPhoto: true,
    regenerateInFlight: true,
  }), false);
});
