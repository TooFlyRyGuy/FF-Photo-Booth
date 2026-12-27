import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  abandonedRegenerateRecordId,
  clearAbandonedRegeneratePhoto,
  createMemoryAbandonedSaveStore,
  loadAbandonedRegeneratePhoto,
  persistAbandonedRegeneratePhoto,
  retryAbandonedPhotoSave,
  savePersistedAbandonedPhoto,
  shouldApplyAbandonedSaveAfterFailedRegenerate,
  shouldDiscardPendingOnStartOver,
  shouldKeepAbandonedPhotoUntilSaved,
  type AbandonedRegenerateRecord,
} from './abandonedRegenerateSave.ts';

const noSleep = async () => {};

function sampleRecord(overrides: Partial<AbandonedRegenerateRecord> = {}): AbandonedRegenerateRecord {
  return {
    id: abandonedRegenerateRecordId('event-1'),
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
    retentionDays: 30,
    saved: false,
    createdAt: 1,
    ...overrides,
  };
}

test('Regenerate tap keeps the previous photo so a close or reload can still save it', async () => {
  const store = createMemoryAbandonedSaveStore(new Map());
  await persistAbandonedRegeneratePhoto(sampleRecord(), store);
  const loaded = await loadAbandonedRegeneratePhoto('event-1', store);
  assert.ok(loaded);
  assert.equal(loaded.finalImage, 'data:image/jpeg;base64,abc');
  assert.equal(loaded.saved, false);
  await clearAbandonedRegeneratePhoto('event-1', store);
  assert.equal(await loadAbandonedRegeneratePhoto('event-1', store), null);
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
  const uploads: string[] = [];
  const smugmug: string[] = [];
  let credits = 0;
  let reservationSuccess: boolean | null = null;
  const saved = await savePersistedAbandonedPhoto(sampleRecord(), {
    uploadGeneratedPhoto: async (image) => {
      uploads.push(image);
      return { url: 'https://cdn.example/photo.jpg', path: 'event-1/photo.jpg' };
    },
    saveEventPhotoRecord: async () => 'photo-1',
    saveGeneratedImage: async () => 'img-1',
    uploadToSmugMug: async (_gallery, _image, _name, photoId) => {
      smugmug.push(photoId || '');
    },
    consumeCredit: async () => {
      credits += 1;
    },
    finishReservation: async (_id, success) => {
      reservationSuccess = success;
    },
  });
  assert.deepEqual(uploads, ['data:image/jpeg;base64,abc']);
  assert.deepEqual(smugmug, ['photo-1']);
  assert.equal(credits, 1);
  assert.equal(reservationSuccess, true);
  assert.equal(saved?.generatedImageId, 'img-1');
  assert.equal(saved?.photoRecordId, 'photo-1');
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
