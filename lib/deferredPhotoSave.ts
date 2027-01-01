/**
 * Deferred save for unapproved AI photos when Guest Regenerate is on.
 *
 * When allowGuestRegenerate is off, photos still upload and save as soon as
 * generation finishes. When it is on, the sharing screen shows the in-memory
 * photo and the full save pipeline runs at most once: on the first keep
 * trigger (Approve & Send, SMS, email, print, download, Show QR Code, or
 * walk-away timeout), or when the guest regenerates and leaves that try.
 */

import { retryAsync } from './retry.ts';

export type DeferredSaveStatus = 'none' | 'pending' | 'committing' | 'committed' | 'discarded';

export type CommitTrigger =
  | 'approveAndSend'
  | 'sms'
  | 'email'
  | 'print'
  | 'download'
  | 'qr'
  | 'timeout'
  | 'whatsapp';

export const COMMIT_TRIGGERS: readonly CommitTrigger[] = [
  'approveAndSend',
  'sms',
  'email',
  'print',
  'download',
  'qr',
  'timeout',
  'whatsapp',
];

/** Hold the photo in memory until the guest keeps it, only when Guest Regenerate is enabled. */
export function shouldDeferPhotoSave(allowGuestRegenerate: boolean | null | undefined): boolean {
  return allowGuestRegenerate === true;
}

/** Existing kiosk behavior: upload and save as soon as generation finishes. */
export function shouldSavePhotoImmediately(allowGuestRegenerate: boolean | null | undefined): boolean {
  return !shouldDeferPhotoSave(allowGuestRegenerate);
}

export function isCommitTrigger(value: string | null | undefined): value is CommitTrigger {
  return COMMIT_TRIGGERS.includes(value as CommitTrigger);
}

export interface SavedPhotoIds {
  shareUrl: string;
  generatedImageId: string;
  photoRecordId: string | null;
}

export interface DeferredPhotoSession {
  allowGuestRegenerate: boolean;
  status: DeferredSaveStatus;
  /** Increments for every finished generation, including regenerations. */
  generation: number;
  /** How many times the full save pipeline actually ran. */
  saveCount: number;
  discardedGenerations: number[];
  savedGenerations: number[];
  creditSettleCount: number;
  savedGeneration: number | null;
  shareUrl: string | null;
  generatedImageId: string | null;
  photoRecordId: string | null;
  qrRevealed: boolean;
  lastPhotoGeneration: number | null;
  dispatched: CommitTrigger[];
  heldPhone: string | null;
  heldEmail: string | null;
  autoPrintEnabled: boolean;
  autoPrinted: boolean;
  printed: boolean;
}

export function createDeferredPhotoSession(input: {
  allowGuestRegenerate?: boolean | null;
  autoPrintEnabled?: boolean;
} = {}): DeferredPhotoSession {
  return {
    allowGuestRegenerate: input.allowGuestRegenerate === true,
    status: 'none',
    generation: 0,
    saveCount: 0,
    discardedGenerations: [],
    savedGenerations: [],
    creditSettleCount: 0,
    savedGeneration: null,
    shareUrl: null,
    generatedImageId: null,
    photoRecordId: null,
    qrRevealed: false,
    lastPhotoGeneration: null,
    dispatched: [],
    heldPhone: null,
    heldEmail: null,
    autoPrintEnabled: input.autoPrintEnabled === true,
    autoPrinted: false,
    printed: false,
  };
}

function cloneSession(session: DeferredPhotoSession): DeferredPhotoSession {
  return {
    ...session,
    discardedGenerations: [...session.discardedGenerations],
    savedGenerations: [...session.savedGenerations],
    dispatched: [...session.dispatched],
  };
}

function fakeSavedIds(generation: number): SavedPhotoIds {
  return {
    shareUrl: `https://photo.funframephoto.com/code${generation}/photo-${generation}.jpg`,
    generatedImageId: `img-${generation}`,
    photoRecordId: `photo-${generation}`,
  };
}

function applySave(session: DeferredPhotoSession): DeferredPhotoSession {
  const next = cloneSession(session);
  const ids = fakeSavedIds(next.generation);
  next.saveCount += 1;
  if (!next.savedGenerations.includes(next.generation)) {
    next.savedGenerations.push(next.generation);
    next.creditSettleCount += 1;
  }
  next.status = 'committed';
  next.savedGeneration = next.generation;
  next.shareUrl = ids.shareUrl;
  next.generatedImageId = ids.generatedImageId;
  next.photoRecordId = ids.photoRecordId;
  next.lastPhotoGeneration = next.generation;
  return next;
}

function discardPending(session: DeferredPhotoSession): DeferredPhotoSession {
  const next = cloneSession(session);
  if (next.status === 'pending' || next.status === 'committing') {
    next.discardedGenerations.push(next.generation);
    next.creditSettleCount += 1;
  }
  next.status = next.generation > 0 ? 'discarded' : 'none';
  next.shareUrl = null;
  next.generatedImageId = null;
  next.photoRecordId = null;
  next.qrRevealed = false;
  return next;
}

/**
 * Generation (and overlay/card compositing) finished. Immediate-save events
 * persist at once. Deferred events keep the photo pending in memory.
 */
export function onGenerationReady(session: DeferredPhotoSession): DeferredPhotoSession {
  const next = cloneSession(session);
  if (next.status === 'pending') {
    next.discardedGenerations.push(next.generation);
    next.creditSettleCount += 1;
  }
  next.generation += 1;
  next.qrRevealed = false;
  next.shareUrl = null;
  next.generatedImageId = null;
  next.photoRecordId = null;
  if (shouldSavePhotoImmediately(next.allowGuestRegenerate)) {
    return applySave(next);
  }
  next.status = 'pending';
  next.savedGeneration = null;
  return next;
}

/**
 * Guest asked for a new try. Save the previous unsaved photo once so it still
 * reaches the event gallery. A photo already saved by Download or share is left
 * alone. A keep-save already running is left to finish.
 */
export function onRegenerateRequested(session: DeferredPhotoSession): DeferredPhotoSession {
  if (session.status === 'committed') return cloneSession(session);
  if (session.status === 'pending' && shouldDeferPhotoSave(session.allowGuestRegenerate)) {
    return applySave(session);
  }
  return cloneSession(session);
}

/** True when Regenerate should run the previous try's save pipeline. */
export function shouldSaveAbandonedRegeneratePhoto(input: {
  allowGuestRegenerate?: boolean | null;
  hasPendingSave: boolean;
  committing?: boolean;
  saved?: boolean;
}): boolean {
  if (!shouldDeferPhotoSave(input.allowGuestRegenerate)) return false;
  if (!input.hasPendingSave) return false;
  if (input.committing || input.saved) return false;
  return true;
}

/**
 * A save that finishes after Regenerate belongs to the photo the guest left.
 * It must not replace the new try's pending save or write the old photo's IDs.
 */
export function shouldApplyAbandonedRegenerateSaveToCurrentPhoto(input: {
  epochAtAbandonedSave: number;
  currentEpoch: number;
}): boolean {
  return shouldApplyDeferredCommitResult({
    epochAtCommit: input.epochAtAbandonedSave,
    currentEpoch: input.currentEpoch,
  });
}

/**
 * Skip / Start Over drops any unsaved pending photo so nothing is written.
 * During regeneration the previous photo is being saved, so Start Over must
 * not discard it.
 */
export function onSkipOrStartOver(
  session: DeferredPhotoSession,
  opts: { regenerateInFlight?: boolean } = {},
): DeferredPhotoSession {
  if (opts.regenerateInFlight) {
    if (session.status === 'pending' && shouldDeferPhotoSave(session.allowGuestRegenerate)) {
      return applySave(session);
    }
    return cloneSession(session);
  }
  if (session.status === 'pending') return discardPending(session);
  const next = cloneSession(session);
  next.qrRevealed = false;
  return next;
}

export function shouldCommitBeforeDispatch(input: {
  allowGuestRegenerate?: boolean | null;
  status: DeferredSaveStatus;
  trigger: CommitTrigger;
}): boolean {
  if (!shouldDeferPhotoSave(input.allowGuestRegenerate)) return false;
  if (!isCommitTrigger(input.trigger)) return false;
  return input.status === 'pending' || input.status === 'committing';
}

export function beginCommit(session: DeferredPhotoSession, trigger: CommitTrigger): {
  session: DeferredPhotoSession;
  shouldRunSave: boolean;
  alreadySaved: boolean;
} {
  const next = cloneSession(session);
  if (next.status === 'committed') {
    return { session: next, shouldRunSave: false, alreadySaved: true };
  }
  if (next.status === 'committing') {
    return { session: next, shouldRunSave: false, alreadySaved: false };
  }
  if (next.status !== 'pending' || !shouldDeferPhotoSave(next.allowGuestRegenerate)) {
    return { session: next, shouldRunSave: false, alreadySaved: next.status === 'committed' };
  }
  if (!isCommitTrigger(trigger)) {
    return { session: next, shouldRunSave: false, alreadySaved: false };
  }
  next.status = 'committing';
  return { session: next, shouldRunSave: true, alreadySaved: false };
}

export function finishCommit(session: DeferredPhotoSession): DeferredPhotoSession {
  if (session.status === 'committed') return cloneSession(session);
  if (session.status !== 'committing' && session.status !== 'pending') return cloneSession(session);
  return applySave(session);
}

export function failCommit(session: DeferredPhotoSession): DeferredPhotoSession {
  const next = cloneSession(session);
  if (next.status === 'committing') next.status = 'pending';
  return next;
}

/** QR area: hide a broken code until the guest approves; then show the real branded QR. */
export function qrAreaMode(session: DeferredPhotoSession): 'hidden' | 'showQrButton' | 'qr' {
  if (session.status === 'committed' && session.shareUrl) return 'qr';
  if (shouldDeferPhotoSave(session.allowGuestRegenerate) && (session.status === 'pending' || session.status === 'committing')) {
    return 'showQrButton';
  }
  return 'hidden';
}

export function canShareLastPhoto(session: DeferredPhotoSession): boolean {
  return session.lastPhotoGeneration !== null
    && session.savedGeneration === session.lastPhotoGeneration
    && !!session.shareUrl
    && !!session.generatedImageId;
}

/** Auto-print must wait until a deferred photo is committed. Immediate-save events keep today's behavior. */
export function shouldAutoPrintUnapprovedTry(input: {
  allowGuestRegenerate?: boolean | null;
  autoPrintEnabled?: boolean;
  status: DeferredSaveStatus;
}): boolean {
  if (!input.autoPrintEnabled) return false;
  if (!shouldDeferPhotoSave(input.allowGuestRegenerate)) return true;
  return input.status === 'committed';
}

export function sharingActionsReady(input: {
  allowGuestRegenerate?: boolean | null;
  status: DeferredSaveStatus;
  shareUrl?: string | null;
  generatedImageId?: string | null;
}): boolean {
  if (input.shareUrl && input.generatedImageId) return true;
  return shouldDeferPhotoSave(input.allowGuestRegenerate) && (input.status === 'pending' || input.status === 'committing' || input.status === 'committed');
}

export function countdownMayTickWithoutShareUrl(input: {
  allowGuestRegenerate?: boolean | null;
  status: DeferredSaveStatus;
}): boolean {
  return shouldDeferPhotoSave(input.allowGuestRegenerate) && (input.status === 'pending' || input.status === 'committing' || input.status === 'committed');
}

export function shouldHideRegenerateAfterCommit(input: {
  allowGuestRegenerate?: boolean | null;
  status: DeferredSaveStatus;
  shared: boolean;
}): boolean {
  if (input.shared) return true;
  return shouldDeferPhotoSave(input.allowGuestRegenerate) && input.status === 'committed';
}

/** A keep-save is running. Regenerating now would discard that try while its save still finishes. */
export function canRegenerateDuringDeferredSave(status: DeferredSaveStatus): boolean {
  return status !== 'committing';
}

/** Apply a finished deferred save only if this is still the same guest photo. */
export function shouldApplyDeferredCommitResult(input: {
  epochAtCommit: number;
  currentEpoch: number;
}): boolean {
  return input.epochAtCommit === input.currentEpoch;
}

function dispatch(session: DeferredPhotoSession, trigger: CommitTrigger): DeferredPhotoSession {
  const next = cloneSession(session);
  if (!next.dispatched.includes(trigger)) next.dispatched.push(trigger);
  if (trigger === 'print') next.printed = true;
  if (trigger === 'qr') next.qrRevealed = true;
  return next;
}

/**
 * Commit if needed, then record the guest action. A second share/print reuses
 * the saved ids and does not run the save pipeline again.
 */
export function commitThenDispatch(session: DeferredPhotoSession, trigger: CommitTrigger): DeferredPhotoSession {
  let next = cloneSession(session);
  if (shouldSavePhotoImmediately(next.allowGuestRegenerate)) {
    if (next.status !== 'committed') return next;
    return dispatch(next, trigger);
  }
  if (next.status === 'pending') {
    const started = beginCommit(next, trigger);
    next = started.shouldRunSave ? finishCommit(started.session) : started.session;
  } else if (next.status === 'committing') {
    next = finishCommit(next);
  }
  if (next.status !== 'committed') return next;
  next = dispatch(next, trigger);
  if (next.autoPrintEnabled && !next.autoPrinted && trigger !== 'print') {
    next.autoPrinted = true;
    next.printed = true;
  }
  return next;
}

export function onShowQrCode(session: DeferredPhotoSession): DeferredPhotoSession {
  return commitThenDispatch(session, 'qr');
}

/** Download is a keep action: save the pending photo once, then the guest still gets the file. */
export function onDownload(session: DeferredPhotoSession): DeferredPhotoSession {
  return commitThenDispatch(session, 'download');
}

export function holdContact(session: DeferredPhotoSession, contact: { phone?: string; email?: string }): DeferredPhotoSession {
  const next = cloneSession(session);
  if (contact.phone) next.heldPhone = contact.phone;
  if (contact.email) next.heldEmail = contact.email;
  return next;
}

/**
 * Walk-away timeout: save the displayed photo even with no phone or email.
 * If a held contact exists, dispatch it once after the save.
 */
export function onWalkAwayTimeout(session: DeferredPhotoSession): DeferredPhotoSession {
  let next = cloneSession(session);
  if (shouldDeferPhotoSave(next.allowGuestRegenerate) && next.status === 'pending') {
    const started = beginCommit(next, 'timeout');
    next = started.shouldRunSave ? finishCommit(started.session) : started.session;
  }
  if (next.status !== 'committed' && shouldSavePhotoImmediately(next.allowGuestRegenerate) && next.generation > 0) {
    // Immediate-save events already persisted when generation finished.
  }
  const hasHeld = !!(next.heldPhone || next.heldEmail);
  if (next.status === 'committed' && hasHeld) {
    if (next.heldPhone) next = dispatch(next, 'sms');
    if (next.heldEmail) next = dispatch(next, 'email');
  }
  if (next.status === 'committed') {
    next = dispatch(next, 'timeout');
  }
  return next;
}

export const TIMEOUT_SAVE_ATTEMPTS = 3;

export type TimeoutSaveOutcome = {
  saved: SavedPhotoIds | null;
  smsQueued: boolean;
  emailQueued: boolean;
  timeoutSaveInFlight: boolean;
  photoSaveFailed: boolean;
  reset: boolean;
  droppedHeldSend: boolean;
  attempts: number;
  /** Start Over or the next guest changed the session while this save was running. */
  stale: boolean;
};

/**
 * Guest Regenerate walk-away save. Retries the deferred save with the usual
 * backoff. A save that still fails drops the held SMS and email and asks the
 * kiosk to finish the timeout reset, so the booth cannot stick on that guest.
 */
export async function runDeferredTimeoutSave(input: {
  save: () => Promise<SavedPhotoIds | null>;
  smsQueued: boolean;
  emailQueued: boolean;
  sleep?: (ms: number) => Promise<void>;
  epochAtTimeout?: number;
  currentEpoch?: () => number;
}): Promise<TimeoutSaveOutcome> {
  const sessionChanged = () => (
    input.epochAtTimeout !== undefined
    && input.currentEpoch !== undefined
    && input.currentEpoch() !== input.epochAtTimeout
  );
  let attempts = 0;
  let saved: SavedPhotoIds | null = null;
  try {
    saved = await retryAsync(async () => {
      attempts += 1;
      if (sessionChanged()) return null;
      return input.save();
    }, {
      attempts: TIMEOUT_SAVE_ATTEMPTS,
      isSuccess: (value) => !!(value?.shareUrl && value.generatedImageId) || sessionChanged(),
      sleep: input.sleep,
    });
  } catch {
    saved = null;
  }

  if (sessionChanged()) {
    return {
      saved: null,
      smsQueued: input.smsQueued,
      emailQueued: input.emailQueued,
      timeoutSaveInFlight: true,
      photoSaveFailed: false,
      reset: false,
      droppedHeldSend: false,
      attempts,
      stale: true,
    };
  }

  if (saved?.shareUrl && saved.generatedImageId) {
    return {
      saved,
      smsQueued: input.smsQueued,
      emailQueued: input.emailQueued,
      timeoutSaveInFlight: false,
      photoSaveFailed: false,
      reset: false,
      droppedHeldSend: false,
      attempts,
      stale: false,
    };
  }

  const droppedHeldSend = input.smsQueued || input.emailQueued;
  return {
    saved: null,
    smsQueued: false,
    emailQueued: false,
    timeoutSaveInFlight: false,
    photoSaveFailed: true,
    reset: true,
    droppedHeldSend,
    attempts,
    stale: false,
  };
}

export function savedIdsForReuse(session: DeferredPhotoSession): SavedPhotoIds | null {
  if (session.status !== 'committed' || !session.shareUrl || !session.generatedImageId) return null;
  return {
    shareUrl: session.shareUrl,
    generatedImageId: session.generatedImageId,
    photoRecordId: session.photoRecordId,
  };
}
