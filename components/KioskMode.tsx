import React, { useState, useRef, useEffect, useCallback } from 'react';
import { smsMessageOrDefault } from '../lib/smsMessage';
import { RefreshCw, WifiOff, Smartphone, Send, Download, Check, ArrowRight, SwitchCamera, Maximize, Minimize, Images, MessageCircle, Mail, Lock, X, Printer, QrCode, Sparkles, Upload, Zap, ZapOff } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Event, Prompt, GeneratedImage, UserSettings, GlobalSettings, PromptCustomField } from '../types';
import { generateBoothImage, substitutePromptVariables, resolveCustomFields, expandCustomFieldWithAi } from '../services/geminiService';
import { sendSms, sendEmail, saveGeneratedImage, saveEventPhotoRecord, findEventPhotoByStoragePath, fetchEventPhotoShareMeta, getUserSettingsByUserId, getGlobalSettings, checkDeviceLimit, incrementDeviceUsage, getPromptTranslationsBatch, getKioskTextOverrides, saveDisclaimerAcknowledgment } from '../services/backendService';
import { uploadImageToDropbox } from '../services/dropboxService';
import { uploadToSmugMug } from '../services/smugmugService';
import { resolveOverlayForPrompt } from '../lib/overlayResolve';
import { createOverlayCache, isRemoteImageUrl, type OverlayCache } from '../lib/overlayCache';
import { applyOverlayToImage, convertImageUrlToBase64, keyOutStickerBackground, limitPngDataUrl } from '../services/imageUtils';
import { checkCreditAvailability, consumeCredit, maybeSendLowCreditWarning, getEventCreditStatus, reserveEventCredits, finishEventCreditReservation, logBypassedEventCreditUsage } from '../services/creditService';
import { eventLimitBlocks, hasEventCreditLimit, creditCostForResolution, eventHasUnlimitedCredits } from '../lib/eventCredits';
import { connectionRetryDelayMs, NO_CREDITS_RECHECK_MS } from '../lib/creditCheck';
import { uploadImageWithRetry, uploadGeneratedPhoto, uploadOriginalPhoto, type UploadImageResult } from '../services/storageService';
import { retryAsync } from '../lib/retry';
import { withTimeout } from '../lib/withTimeout';
import { buildBrandedShareUrl, shouldReplaceShareUrlWithSmugmug, shouldUseBrandedShareLink } from '../lib/shareLinks';
import { buildPrettyPhotoFilename } from '../lib/prettyPhotoFilename';
import { compressForUpload } from '../services/imageCompression';
import { LanguageCode, SUPPORTED_LANGUAGES, translateText } from '../lib/i18n';
import { promptNeedsGuestInput, routeAfterGuestContinues, routeAfterModeSelected, routeBackFromPromptStep } from '../lib/kioskPromptFlow';
import { isGuestVisibleField } from '../lib/promptVariables';
import { cutForPaperSize, printEnqueueDecision, readEventPrintSettings, shouldAutoPrint, showGuestPrintButton } from '../lib/printStation';
import { eventPhotoEmailImageUrl } from '../lib/smugmugImage';
import {
  guestContactEnterShouldSend,
  guestEmailQueueSendDisabled,
  guestEmailShareSendDisabled,
  guestSmsQueueSendDisabled,
  guestSmsShareSendDisabled,
  isShareableHttpsUrl,
  isValidGuestEmail,
  queuedSendChannels,
  sentDeliveryMessageKey,
  shareSendReady,
  shouldQueueShareSendUntilReady,
  claimShareSend,
  shareSessionStillCurrent,
  queuedShareStillCurrent,
  queuedShareMayFire,
  beginShareSession,
  queueShareOnSession,
  queueShareAfterAwait,
  sendAnotherClearsContact,
  sendAnotherFocusChannel,
  type ShareQueueState,
} from '../lib/kioskSend';
import { enqueuePrintJob, resolvePrintableImageUrl } from '../services/printStationService';
import { CARD_AI_ASPECT, buildCardPrompt, cardCreditCost, cardValuesFromAnswers, clampFieldAnswer, creditMultiplierForModes, getCardLayout, isCardPrompt } from '../lib/cardLayout';
import { renderTradingCard } from '../services/cardComposer';
import { getTimezoneAbbreviation } from '../services/timezoneService';
import { canGuestPrintMore, pickSharingLayout, pickShareButtonColors, sharingCountdownShouldTick, sharingSendHoldActive, sharingTimeoutSeconds, showSharingCountdown, showStartOverControls, THANK_YOU_HOLD_SECONDS, type SharingLayout } from '../lib/sharingScreen';
import {
  canShowApproveAndSend,
  canShowGuestRegenerate,
  guestHasSharedPhoto,
  hasHeldQueuedSend,
  regenerationsLeft,
  shouldDeferTimeoutUntilRegenerateSettles,
  shouldDispatchHeldSendOnTimeout,
  shouldHoldQueuedSendForApproval,
} from '../lib/guestRegenerate';
import {
  canRegenerateDuringDeferredSave,
  countdownMayTickWithoutShareUrl,
  sharingActionsReady,
  shouldApplyAbandonedRegenerateSaveToCurrentPhoto,
  shouldApplyDeferredCommitResult,
  shouldAutoPrintUnapprovedTry,
  shouldDeferPhotoSave,
  shouldHideRegenerateAfterCommit,
  shouldSaveAbandonedRegeneratePhoto,
  runDeferredTimeoutSave,
  type DeferredSaveStatus,
  type SavedPhotoIds,
} from '../lib/deferredPhotoSave';
import {
  abandonedCreditWasConsumed,
  abandonedRegenerateRecordId,
  abandonedUsageStillPending,
  clearAbandonedRegeneratePhoto,
  createJoinablePhotoSave,
  loadAbandonedRegeneratePhotoById,
  loadAbandonedRegeneratePhotos,
  loadAbandonedUsageRetryPhotos,
  markAbandonedCreditConsumed,
  markAbandonedPhotoKeepOnReload,
  persistAbandonedPhotoDurably,
  persistAbandonedRegeneratePhoto,
  cleanupUnkeptAbandonedPhotos,
  resolveAbandonedPersistId,
  resolveAbandonedPersistImage,
  retryAbandonedPhotoSave,
  retryAbandonedUsageSettlement,
  savePersistedAbandonedPhoto,
  settleGenerationCredit,
  shouldApplyAbandonedSaveAfterFailedRegenerate,
  shouldChargeAbandonedCredit,
  shouldDiscardPendingOnStartOver,
  shouldKeepAbandonedPhotoUntilSaved,
  shouldClearAbandonedPhotoAfterUsageRetry,
  creditConsumeSucceeded,
  stableAbandonedPhotoFileName,
  type AbandonedSaveProgress,
} from '../lib/abandonedRegenerateSave';
import {
  getFontCssFamily,
  getGuestButtonStyle,
  getGuestLogoHeightClass,
  getGuestScreenBackgroundStyle,
  getGuestThemeGoogleFontsUrl,
  guestThemeToCssVars,
  isCustomThemeActive,
  normalizeGuestTheme,
  shouldShowKioskFullscreenButton,
} from '../lib/guestTheme';
import { isStandaloneOrFullscreenDisplay, shouldRequestKioskFullscreen } from '../lib/webAppDisplay';
import {
  REGULAR_PHOTO_FILE_LABEL,
  deferStartCreditCheck,
  eventIsRegularPhotoOnly,
  isRegularPhotoMode,
  isRegularPhotoSession,
  recordPromptIdForRegularPhoto,
  REGULAR_PHOTO_MODE,
  regularPhotoBackTarget,
  regularPhotoOverlayUrl,
  regularPhotoRoute,
} from '../lib/regularPhoto';
import { regularPhotoOriginalArchive } from '../lib/originalPhotoArchive';
import { eventPhotoInsertReady, photoArchiveUploadPlan } from '../lib/photoArchivePlan';

/** Turn the captured camera blob into a data URL so it can be composited and uploaded like an AI photo. */
const blobToDataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error || new Error('Could not read the photo'));
  reader.readAsDataURL(blob);
});
import { canRestoreRecentPhoto, recentPhotoRemainingMs, snapshotRecentKioskPhoto, type RecentKioskPhoto } from '../lib/recentKioskPhotos';
import { CAMERA_TAP_GUARD_MS, shouldStartCaptureFromCameraTap } from '../lib/kioskCameraCapture';
import { QUEUE_HOLD_IDLE_MS, shouldHoldProcessingForQueueInput } from '../lib/kioskQueueHold';
import {
  dataTransferHasFiles,
  firstAcceptedImageFile,
  normalizeUploadedPhoto,
  validateUploadedPhotoFile,
} from '../lib/kioskPhotoUpload';
import { isPhotoUploadAllowed } from '../lib/allowPhotoUpload';
import {
  DEFAULT_FLASH_MODE,
  HARDWARE_FLASH_SETTLE_MS,
  LUMINANCE_SAMPLE_SIZE,
  SCREEN_FLASH_FADE_MS,
  SCREEN_FLASH_PULSE_MS,
  decideFlashStrategy,
  disableHardwareFlash,
  enableHardwareFlash,
  nextFlashMode,
  readTrackFlashCapabilities,
  sampleVideoLuminance,
  shouldFireFlash,
  waitMs,
  type FlashMode,
} from '../lib/kioskFlash';

interface KioskProps {
  event: Event;
  onExit: () => void;
  onLoaded?: () => void;
}

type KioskState = 'attract' | 'mode-select' | 'disclaimer' | 'prompt-select' | 'prompt-customize' | 'camera' | 'review' | 'processing' | 'result' | 'delivery' | 'thank-you' | 'no-credits' | 'credit-retry' | 'device-limit-reached' | 'event-limit-reached';

function maskPhoneNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 4) return phone;
  return `${'•'.repeat(Math.max(digits.length - 4, 3))}${digits.slice(-4)}`;
}

type SharingSheet = 'sms' | 'email' | 'whatsapp' | 'print' | 'qr';

function readSharingLayout(): { layout: SharingLayout; shortLandscape: boolean } {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return { layout: 'desktop', shortLandscape: false };
  }
  const mq = (query: string) => window.matchMedia(query).matches;
  let override: string | null = null;
  try {
    override = new URLSearchParams(window.location.search).get('sharingLayout');
  } catch {
    override = null;
  }
  return {
    layout: pickSharingLayout({
      coarsePointer: mq('(pointer: coarse)'),
      anyFinePointer: mq('(any-pointer: fine)'),
      canHover: mq('(hover: hover)'),
      maxTouchPoints: typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0,
      wide: mq('(min-width: 1024px)'),
      override,
    }),
    shortLandscape: mq('(orientation: landscape) and (max-height: 560px)'),
  };
}

/** Touch vs desktop sharing layout, kept current through resizes and rotation. */
function useSharingLayout() {
  const [state, setState] = useState(readSharingLayout);
  useEffect(() => {
    const update = () => setState((prev) => {
      const next = readSharingLayout();
      return prev.layout === next.layout && prev.shortLandscape === next.shortLandscape ? prev : next;
    });
    const queries = ['(pointer: coarse)', '(any-pointer: fine)', '(hover: hover)', '(min-width: 1024px)', '(orientation: landscape) and (max-height: 560px)']
      .map((q) => window.matchMedia(q));
    queries.forEach((m) => m.addEventListener?.('change', update));
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      queries.forEach((m) => m.removeEventListener?.('change', update));
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);
  return state;
}

/** Height of the on-screen keyboard, so a bottom sheet with a phone/email field stays above it. */
function useKeyboardInset(active: boolean): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!active || !vv) {
      setInset(0);
      return;
    }
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [active]);
  return inset;
}

const KioskMode: React.FC<KioskProps> = ({ event, onExit, onLoaded }) => {
  const eventLanguages: LanguageCode[] = (event.kioskLanguages && event.kioskLanguages.length > 0
    ? event.kioskLanguages
    : [event.kioskLanguage || 'en-US']
  ).filter((l): l is LanguageCode => SUPPORTED_LANGUAGES.some(s => s.code === l));
  const initialKioskLanguage: LanguageCode = ((): LanguageCode => {
    const defaultLang = event.defaultKioskLanguage;
    if (defaultLang && eventLanguages.includes(defaultLang as LanguageCode)) {
      return defaultLang as LanguageCode;
    }
    return eventLanguages[0] || 'en-US';
  })();
  const [kioskLanguage, setKioskLanguage] = useState<LanguageCode>(initialKioskLanguage);

  // Event images are Storage URLs now. Warm the browser cache for the start screen and logo, and hold the
  // overlays in memory, so nothing about photo time depends on the network.
  const overlayCacheRef = useRef<OverlayCache | null>(null);
  if (!overlayCacheRef.current) {
    overlayCacheRef.current = createOverlayCache({
      fetchBlob: async (url) => {
        const response = await fetch(url, { mode: 'cors' });
        if (!response.ok) throw new Error(`Overlay fetch failed: ${response.status}`);
        return response.blob();
      },
      createObjectUrl: (blob) => URL.createObjectURL(blob),
      revokeObjectUrl: (url) => URL.revokeObjectURL(url),
    });
  }
  const preloadedImagesRef = useRef<HTMLImageElement[]>([]);
  useEffect(() => {
    void overlayCacheRef.current?.preload([
      event.overlayImageUrl,
      ...(event.prompts || []).map((p) => p.eventOverlayUrl),
    ]);
    preloadedImagesRef.current = [event.backgroundImageUrl, event.logoUrl]
      .filter(isRemoteImageUrl)
      .map((src) => { const img = new Image(); img.src = src; return img; });
  }, [event.id, event.overlayImageUrl, event.backgroundImageUrl, event.logoUrl, event.prompts]);
  useEffect(() => () => overlayCacheRef.current?.dispose(), []);
  const [promptTranslationsMap, setPromptTranslationsMap] = useState<Record<string, { name: string; description: string }>>({});
  const [kioskTextOverrides, setKioskTextOverrides] = useState<Record<string, string>>({});
  const [view, setView] = useState<KioskState>('attract');
  const [selectedPrompt, setSelectedPrompt] = useState<Prompt | null>(null);
  const [selectedMode, setSelectedMode] = useState<string | null>(null);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [capturedImageBlob, setCapturedImageBlob] = useState<Blob | null>(null);
  const localShareUrlRef = useRef<string | null>(null);
  // The capture starts uploading as soon as the Review screen shows, so Generate rarely waits on it.
  // Keyed by the blob: a retake makes a new blob, so an older upload is simply ignored.
  const captureUploadRef = useRef<{ blob: Blob; promise: Promise<UploadImageResult> } | null>(null);
  const [finalImage, setFinalImage] = useState<string | null>(null);
  const [generatedImageUrl, setGeneratedImageUrl] = useState<string | null>(null);
  const [generatedImageId, setGeneratedImageId] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [bucketPhotoId, setBucketPhotoId] = useState<string | null>(null);
  const [phoneNumber, setPhoneNumber] = useState('');

  const [emailAddress, setEmailAddress] = useState('');
  const [smsSending, setSmsSending] = useState(false);
  const [emailSending, setEmailSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [userSettings, setUserSettings] = useState<UserSettings | null>(null);
  const [globalSettings, setGlobalSettings] = useState<GlobalSettings | null>(null);
  const [eventTimeStatus, setEventTimeStatus] = useState<'before' | 'active' | 'after'>('active');
  const [deliveryCountdown, setDeliveryCountdown] = useState<number>(sharingTimeoutSeconds(event.sharingScreenTimeout));
  const [uploadProgress, setUploadProgress] = useState<string>('');
  const [deviceLimitRemaining, setDeviceLimitRemaining] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showPasscodePrompt, setShowPasscodePrompt] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [passcodeError, setPasscodeError] = useState(false);
  const [passcodeAction, setPasscodeAction] = useState<'exit' | 'fullscreen'>('exit');
  const [shareInputFocused, setShareInputFocused] = useState(false);
  // Set once the guest downloads the photo on the sharing screen; cleared for each new photo and on reset.
  const [photoDownloaded, setPhotoDownloaded] = useState(false);
  // Guest Regenerate: how many times this guest photo has been regenerated (reset for each new capture).
  const [regenerationsUsed, setRegenerationsUsed] = useState(0);
  const [qrOpened, setQrOpened] = useState(false);
  const regenerateRunRef = useRef(false);
  const regenerateInFlightRef = useRef(false);
  const [regenerateInFlight, setRegenerateInFlight] = useState(false);
  const [queuedSendReleased, setQueuedSendReleased] = useState(false);
  const queuedSendReleasedRef = useRef(false);
  const pendingSharingTimeoutRef = useRef(false);
  const pendingResetAfterHeldSendRef = useRef(false);
  const previousResultRef = useRef<{
    finalImage: string | null;
    generatedImageUrl: string | null;
    generatedImageId: string | null;
    shareUrl: string | null;
    bucketPhotoId: string | null;
  } | null>(null);
  const [deferredSaveStatus, setDeferredSaveStatus] = useState<DeferredSaveStatus>('none');
  const deferredSaveStatusRef = useRef<DeferredSaveStatus>('none');
  const [qrSaving, setQrSaving] = useState(false);
  const [photoSaveFailed, setPhotoSaveFailed] = useState(false);
  const [photoSaveRetrying, setPhotoSaveRetrying] = useState(false);
  const [printQueued, setPrintQueued] = useState(false);
  const printQueuedRef = useRef(false);
  const queuedSendEpochRef = useRef<number | null>(null);
  const printQueuedEpochRef = useRef<number | null>(null);
  const pendingPrintCopiesRef = useRef(1);
  const photoSaveFailedRef = useRef(false);
  const photoSaveInFlightRef = useRef(false);
  const backgroundPhotoSaveRef = useRef<{
    epoch: number;
    promise: Promise<unknown> | null;
    retry: (() => Promise<unknown>) | null;
  } | null>(null);
  const shareUrlRef = useRef<string | null>(null);
  const generatedImageIdRef = useRef<string | null>(null);
  const bucketPhotoIdRef = useRef<string | null>(null);
  const pendingSaveRef = useRef<{
    run: () => Promise<SavedPhotoIds | null>;
    reservationId: string | null;
    creditCost: number;
    committing?: boolean;
    saved?: boolean;
    savedIds?: SavedPhotoIds | null;
    persistId?: string | null;
    retryRounds?: number;
    savePromise?: Promise<SavedPhotoIds | null> | null;
    checkpoint?: { persistId: string | null; progress: AbandonedSaveProgress };
    abandonedImage?: string | null;
    abandonedCapturedImage?: string | null;
    abandonedPromptId?: string | null;
    abandonedPromptName?: string | null;
  } | null>(null);
  const previousPendingSaveRef = useRef<{
    run: () => Promise<SavedPhotoIds | null>;
    reservationId: string | null;
    creditCost: number;
    committing?: boolean;
    saved?: boolean;
    savedIds?: SavedPhotoIds | null;
    persistId?: string | null;
    retryRounds?: number;
    savePromise?: Promise<SavedPhotoIds | null> | null;
    checkpoint?: { persistId: string | null; progress: AbandonedSaveProgress };
    abandonedImage?: string | null;
    abandonedCapturedImage?: string | null;
    abandonedPromptId?: string | null;
    abandonedPromptName?: string | null;
  } | null>(null);
  const previousAbandonedEpochRef = useRef<number | null>(null);
  const abandonedPendingSaveRef = useRef<{
    run: () => Promise<SavedPhotoIds | null>;
    reservationId: string | null;
    creditCost: number;
    committing?: boolean;
    saved?: boolean;
    savedIds?: SavedPhotoIds | null;
    persistId?: string | null;
    retryRounds?: number;
    savePromise?: Promise<SavedPhotoIds | null> | null;
    checkpoint?: { persistId: string | null; progress: AbandonedSaveProgress };
    abandonedImage?: string | null;
    abandonedCapturedImage?: string | null;
    abandonedPromptId?: string | null;
    abandonedPromptName?: string | null;
  } | null>(null);
  const abandonedPendingSavesRef = useRef<Array<{
    persistId?: string | null;
    saved?: boolean;
    checkpoint?: { persistId: string | null; progress: AbandonedSaveProgress };
    abandonedImage?: string | null;
    abandonedCapturedImage?: string | null;
    abandonedPromptId?: string | null;
    abandonedPromptName?: string | null;
    reservationId: string | null;
    creditCost: number;
  }>>([]);
  const abandonedSaveResultRef = useRef<SavedPhotoIds | null>(null);
  const restoredAbandonedPhotoRef = useRef(false);
  const abandonedPersistRecordRef = useRef<{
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
  } | null>(null);
  const commitPromiseRef = useRef<Promise<SavedPhotoIds | null> | null>(null);
  const commitEpochRef = useRef<number | null>(null);
  const timeoutSaveInFlightRef = useRef(false);
  const [recentPhoto, setRecentPhoto] = useState<RecentKioskPhoto | null>(null);
  const recentPhotoRef = useRef<RecentKioskPhoto | null>(null);
  recentPhotoRef.current = recentPhoto;
  const [thankYouCountdown, setThankYouCountdown] = useState(THANK_YOU_HOLD_SECONDS);

  const hasPasscode = !!(event.kioskPasscode && event.kioskPasscode.trim().length > 0);
  const fullscreenEnabled = event.fullscreenEnabled === true;
  const photoUploadAllowed = isPhotoUploadAllowed(event);
  const intentionalExitRef = useRef(false);
  // Staff tapped Exit Full Screen: don't auto re-enter fullscreen until they tap Full Screen again.
  const manualFullscreenExitRef = useRef(false);
  const [smsQueued, setSmsQueued] = useState(false);
  const [emailQueued, setEmailQueued] = useState(false);
  const smsQueuedRef = useRef(false);
  const emailQueuedRef = useRef(false);
  const phoneNumberRef = useRef('');
  const emailAddressRef = useRef('');
  const sharePhoneInputRef = useRef<HTMLInputElement | null>(null);
  const shareEmailInputRef = useRef<HTMLInputElement | null>(null);
  const sendAnotherFocusRef = useRef<'sms' | 'email' | null>(null);
  const queueInputFocusedRef = useRef(false);
  const queueActivityAtRef = useRef(0);
  const [queueInputFocused, setQueueInputFocused] = useState(false);
  const [queueActivityAt, setQueueActivityAt] = useState(0);
  smsQueuedRef.current = smsQueued;
  emailQueuedRef.current = emailQueued;
  printQueuedRef.current = printQueued;
  photoSaveFailedRef.current = photoSaveFailed;
  queuedSendReleasedRef.current = queuedSendReleased;
  phoneNumberRef.current = phoneNumber;
  emailAddressRef.current = emailAddress;
  shareUrlRef.current = shareUrl;
  generatedImageIdRef.current = generatedImageId;
  bucketPhotoIdRef.current = bucketPhotoId;
  deferredSaveStatusRef.current = deferredSaveStatus;
  queueInputFocusedRef.current = queueInputFocused;
  const markQueueActivity = () => {
    const now = Date.now();
    queueActivityAtRef.current = now;
    setQueueActivityAt(now);
  };
  const [smsSent, setSmsSent] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [whatsappSent, setWhatsappSent] = useState(false);
  const [smsSentTo, setSmsSentTo] = useState('');
  const [emailSentTo, setEmailSentTo] = useState('');
  const deliveryEpochRef = useRef(0);
  const autoSendStartedRef = useRef<Set<string>>(new Set());
  const smsInFlightRef = useRef(false);
  const emailInFlightRef = useRef(false);
  const [printCopies, setPrintCopies] = useState(1);
  const [copiesSent, setCopiesSent] = useState(0);
  const [printFeedback, setPrintFeedback] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [printFeedbackText, setPrintFeedbackText] = useState('');
  const copiesSentRef = useRef(0);
  const handlePrintRef = useRef<(copies: number, imageId?: string) => Promise<void>>(async () => {});
  const [activeSheet, setActiveSheet] = useState<SharingSheet | null>(null);
  const sharingLayout = useSharingLayout();
  const keyboardInset = useKeyboardInset(activeSheet !== null);
  const sharingTimeout = sharingTimeoutSeconds(event.sharingScreenTimeout);
  // With no timeout, Start Over is always shown (even if the event hides it) so the kiosk can't get stuck.
  const startOverVisible = showStartOverControls(event);

  const bumpShareActivity = () => {
    if (sharingTimeout > 0) setDeliveryCountdown(sharingTimeout);
  };

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const kioskContainerRef = useRef<HTMLDivElement>(null);
  const cameraEnteredAtRef = useRef(0);
  const takePhotoInFlightRef = useRef(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [flashMode, setFlashMode] = useState<FlashMode>(DEFAULT_FLASH_MODE);
  const [screenFlashVisible, setScreenFlashVisible] = useState(false);
  const [screenFlashFading, setScreenFlashFading] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const screenFlashFadeTimerRef = useRef<number | null>(null);
  const [isCheckingCredits, setIsCheckingCredits] = useState(false);
  // Counts connection retries on the 'credit-retry' screen (drives the 2s/4s/8s... backoff).
  const [creditRetryAttempt, setCreditRetryAttempt] = useState(1);
  const [guestAnswers, setGuestAnswers] = useState<Record<string, string>>({});
  const [customizeErrors, setCustomizeErrors] = useState<Record<string, boolean>>({});
  // One field at a time can be expanded by AI; per-field flag records the last failure.
  const [aiExpandingField, setAiExpandingField] = useState<string | null>(null);
  const [aiExpandErrors, setAiExpandErrors] = useState<Record<string, boolean>>({});

  const requestFullscreen = useCallback(async () => {
    // Home Screen web apps already have no browser bars. requestFullscreen on iPadOS
    // adds the system X close button, which a kiosk cannot hide.
    if (!shouldRequestKioskFullscreen(isStandaloneOrFullscreenDisplay())) return;
    try {
      const el = kioskContainerRef.current || document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        await el.requestFullscreen();
      } else if (!document.fullscreenElement && (el as any).webkitRequestFullscreen) {
        (el as any).webkitRequestFullscreen();
      }
    } catch (err) {
      console.warn('Fullscreen request failed:', err);
    }
  }, []);

  const exitFullscreen = useCallback(() => {
    try {
      if (document.fullscreenElement) {
        document.exitFullscreen?.();
      } else if ((document as any).webkitExitFullscreen) {
        (document as any).webkitExitFullscreen();
      }
    } catch (err) {
      console.warn('Exit fullscreen failed:', err);
    }
  }, []);

  const checkEventTimeStatus = useCallback(() => {
    const now = new Date();

    if (event.startDatetime) {
      const startTime = new Date(event.startDatetime);
      if (now < startTime) {
        return 'before';
      }
    }

    if (event.endDatetime) {
      const endTime = new Date(event.endDatetime);
      if (now > endTime) {
        return 'after';
      }
    }

    return 'active';
  }, [event.startDatetime, event.endDatetime]);

  const customTheme = isCustomThemeActive(event.guestTheme) ? normalizeGuestTheme(event.guestTheme) : null;
  const customThemeVars = customTheme ? (guestThemeToCssVars(customTheme) as React.CSSProperties) : undefined;

  useEffect(() => {
    if (!customTheme) return;
    const url = getGuestThemeGoogleFontsUrl(customTheme);
    if (!url) return;
    const linkId = 'kiosk-guest-theme-fonts';
    let link = document.getElementById(linkId) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement('link');
      link.id = linkId;
      link.rel = 'stylesheet';
      document.head.appendChild(link);
    }
    if (link.href !== url) {
      link.href = url;
    }
  }, [customTheme?.headingFont, customTheme?.bodyFont]);

  const renderCustomThemeMedia = (isStartScreen: boolean) => {
    if (!customTheme) return null;
    const showMedia = isStartScreen || customTheme.flowBackgroundMode === 'match-start';
    if (!showMedia) return null;
    if (customTheme.backgroundType === 'video' && customTheme.backgroundVideoUrl) {
      return (
        <>
          <video
            src={customTheme.backgroundVideoUrl}
            poster={customTheme.backgroundVideoPosterUrl || undefined}
            autoPlay
            loop
            muted
            playsInline
            className="absolute inset-0 w-full h-full object-cover pointer-events-none"
          />
          <div
            className="absolute inset-0 pointer-events-none"
            style={{ backgroundColor: `rgba(0, 0, 0, ${customTheme.scrimOpacity})` }}
          />
        </>
      );
    }
    if (customTheme.backgroundType === 'image' && customTheme.backgroundImageUrl) {
      return (
        <>
          <img
            src={customTheme.backgroundImageUrl}
            alt=""
            className="absolute inset-0 w-full h-full object-cover pointer-events-none"
          />
          <div
            className="absolute inset-0 pointer-events-none"
            style={{ backgroundColor: `rgba(0, 0, 0, ${customTheme.scrimOpacity})` }}
          />
        </>
      );
    }
    return null;
  };

  const renderCustomThemeLogo = (isStartScreen: boolean) => {
    if (!customTheme || !customTheme.logoUrl || customTheme.logoPosition === 'hidden') return null;
    if (isStartScreen ? !customTheme.showLogoOnStart : !customTheme.showLogoOnFlow) return null;
    const posClass =
      customTheme.logoPosition === 'top-left'
        ? 'top-4 left-4 md:top-8 md:left-8'
        : 'top-4 left-1/2 -translate-x-1/2 md:top-8';
    return (
      <div className={`absolute ${posClass} z-20 pointer-events-none`}>
        <img
          src={customTheme.logoUrl}
          alt={customTheme.brandName || event.name}
          className={`${getGuestLogoHeightClass(customTheme.logoSize)} object-contain`}
        />
      </div>
    );
  };

  const getBrandingColors = () => (
    customTheme
      ? {
          primary: customTheme.primaryColor,
          secondary: customTheme.secondaryColor,
          accent: customTheme.accentColor,
          background: customTheme.backgroundColor,
        }
      : {
          primary: event.primaryColor || '#6366f1',
          secondary: event.secondaryColor || '#8b5cf6',
          accent: event.accentColor || '#ec4899',
          background: event.backgroundColor || '#f8fafc',
        }
  );

  // Filled sharing buttons use the event's own palette (primary, then accent, then secondary),
  // with an automatic white or dark label for contrast. No usable palette keeps the old green.
  const shareColors = pickShareButtonColors(event);
  const shareButtonStyle: React.CSSProperties = { backgroundColor: shareColors.bg, color: shareColors.fg };

  const getLogoPositionClass = () => {
    switch (event.logoPosition) {
      case 'center': return 'top-4 left-1/2 -translate-x-1/2 md:top-8';
      case 'top-right': return 'top-4 right-4 md:top-8 md:right-8';
      default: return 'top-4 left-4 md:top-8 md:left-8';
    }
  };

  const getLogoSizeClass = () => {
    switch (event.logoSize) {
      case 'small': return 'h-20 md:h-16';
      case 'large': return 'h-40 md:h-40';
      case 'extra-large': return 'h-56 md:h-96';
      default: return 'h-28 md:h-24';
    }
  };

  const enabledModes = (event.enabledModes && event.enabledModes.length > 0) ? event.enabledModes : ['photo'];
  const isStickerMode = selectedMode === 'sticker' || selectedPrompt?.mode === 'sticker';
  // Trading card mode: the card prompt's fields and layout drive a front + back card printed on one 5x7.
  const isCardMode = isCardPrompt(selectedPrompt);
  // Regular Photo: the camera photo plus the event overlay, no AI and no credits.
  const isRegularPhoto = isRegularPhotoSession(selectedMode, enabledModes);

  const applyPromptRoute = (route: ReturnType<typeof routeAfterGuestContinues<Prompt>>) => {
    // Regular Photo skips style selection and guest questions and goes straight to the camera.
    if (route.view !== 'mode-select' && isRegularPhotoMode(route.mode)) {
      setSelectedMode(REGULAR_PHOTO_MODE);
      setSelectedPrompt(null);
      setView('camera');
      return;
    }
    if (route.mode) setSelectedMode(route.mode);
    setSelectedPrompt(route.prompt);
    if (route.view === 'prompt-customize') {
      setGuestAnswers({});
      setCustomizeErrors({});
    }
    setView(route.view);
  };

  const proceedToPrompts = () => {
    applyPromptRoute(routeAfterGuestContinues({
      prompts: event.prompts,
      enabledModes,
    }));
  };

  const handleTapToStart = async () => {
    if (isCheckingCredits) return;
    const fromRetryScreen = view === 'credit-retry';
    if (!event.userId) {
      setErrorMsg('Event owner not found. Please contact the administrator.');
      return;
    }

    setIsCheckingCredits(true);

    try {
      if (event.limitPhotosPerDevice) {
        try {
          const deviceCheck = await checkDeviceLimit(event.id);
          if (deviceCheck.limitEnabled && !deviceCheck.allowed) {
            setView('device-limit-reached');
            return;
          }
          if (deviceCheck.limitEnabled) {
            setDeviceLimitRemaining(deviceCheck.remaining);
          }
        } catch (err) {
          console.error('Device limit check failed, allowing through:', err);
        }
      }

      const creditCost = creditCostForResolution(event.imageResolution || globalSettings?.geminiResolution) * creditMultiplierForModes(event.enabledModes);
      // Regular Photo uses no credits, so a Regular Photo only event never checks credits here.
      // With Regular Photo plus AI modes, the check moves to when the guest picks an AI mode.
      const bypassCredits = eventHasUnlimitedCredits(event) || eventIsRegularPhotoOnly(event.enabledModes) || deferStartCreditCheck(event.enabledModes);

      let eventStatus: { creditLimit: number | null; creditsUsed: number; remaining: number | null } | null = null;
      if (!bypassCredits && hasEventCreditLimit(event.creditLimit)) {
        try {
          eventStatus = await getEventCreditStatus(event.id, { publicClient: true });
        } catch (err) {
          console.error('Event credit status check failed, allowing through:', err);
        }
        if (eventStatus && eventLimitBlocks(eventStatus.creditLimit, eventStatus.creditsUsed, creditCost)) {
          setView('event-limit-reached');
          return;
        }
      }

      if (bypassCredits) {
        // Admin flagged this event: skip the owner's account balance and the event cap entirely.
        if (event.disclaimerEnabled && event.disclaimerText) {
          setView('disclaimer');
        } else {
          proceedToPrompts();
        }
      } else {
        const creditCheck = await checkCreditAvailability(event.userId, 'image', creditCost, { publicClient: true });

        if (creditCheck.status === 'error') {
          // Could not reach the balance check (Wi-Fi drop, RPC error, timeout). Never show OUT OF CREDITS for this.
          setCreditRetryAttempt((a) => (fromRetryScreen ? a + 1 : 1));
          setView('credit-retry');
        } else if (creditCheck.status === 'no-credits') {
          setView('no-credits');
        } else if (event.disclaimerEnabled && event.disclaimerText) {
          setView('disclaimer');
        } else {
          proceedToPrompts();
        }
      }
    } finally {
      setIsCheckingCredits(false);
    }
  };

  const handleDisclaimerAgree = () => {
    if (event.id && event.disclaimerText) {
      saveDisclaimerAcknowledgment(event.id, event.disclaimerText).catch(err => {
        console.error('Disclaimer acknowledgment save failed:', err);
      });
    }
    proceedToPrompts();
  };

  const getAspectRatioDimensions = (ratio: string = 'square'): { width: number; height: number } => {
    const baseSize = 1024;
    switch (ratio) {
      case 'square': return { width: baseSize, height: baseSize };
      case '3:4': return { width: baseSize * 3 / 4, height: baseSize };
      case '4:3': return { width: baseSize, height: baseSize * 3 / 4 };
      case '9:16': return { width: baseSize * 9 / 16, height: baseSize };
      case '16:9': return { width: baseSize, height: baseSize * 9 / 16 };
      case '2:3': return { width: baseSize * 2 / 3, height: baseSize };
      case '3:2': return { width: baseSize, height: baseSize * 2 / 3 };
      case '4:5': return { width: baseSize * 4 / 5, height: baseSize };
      default: return { width: baseSize, height: baseSize };
    }
  };

  // --- CAMERA LOGIC ---
  const startCamera = useCallback(async () => {
    setCameraReady(false);
    setCameraError(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 1280, height: 720, facingMode: facingMode }
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        setCameraReady(true);
      }
    } catch (err) {
      console.error("Camera Error", err);
      setCameraError(true);
      setCameraReady(false);
      setErrorMsg("Camera access denied.");
    }
  }, [facingMode]);

  const stopCamera = useCallback(() => {
    if (videoRef.current && videoRef.current.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach(track => track.stop());
    }
  }, []);

  const toggleCamera = useCallback(async () => {
    stopCamera();
    setFacingMode(prev => prev === 'user' ? 'environment' : 'user');
  }, [stopCamera]);

  const takePhoto = () => {
    if (takePhotoInFlightRef.current || uploadBusy) return;
    if (!cameraReady || cameraError) return;
    takePhotoInFlightRef.current = true;
    setCountdown(3);
    let count = 3;
    const interval = setInterval(() => {
      count--;
      setCountdown(count);
      if (count === 0) {
        clearInterval(interval);
        setCountdown(null);
        void captureFrame().finally(() => {
          takePhotoInFlightRef.current = false;
        });
      }
    }, 1000);
  };

  const handleCameraBackgroundTap = (e: React.MouseEvent) => {
    if (dropActive || uploadBusy) return;
    if (!shouldStartCaptureFromCameraTap({
      view,
      countdownActive: countdown !== null || takePhotoInFlightRef.current,
      cameraReady,
      cameraError,
      msSinceViewEntered: Date.now() - cameraEnteredAtRef.current,
      target: e.target,
      guardMs: CAMERA_TAP_GUARD_MS,
    })) return;
    takePhoto();
  };

  const commitCapturedPhoto = (blob: Blob) => {
    const dataUrl = URL.createObjectURL(blob);
    setCapturedImage(dataUrl);
    setCapturedImageBlob(blob);
    setRegenerationsUsed(0);
    setQrOpened(false);
    setUploadError('');
    startCaptureUpload(blob);
    setView('review');
    stopCamera();
  };

  const activeVideoTrack = (): MediaStreamTrack | null => {
    const stream = videoRef.current?.srcObject as MediaStream | null;
    return stream?.getVideoTracks()[0] || null;
  };

  const hideScreenFlash = () => {
    if (screenFlashFadeTimerRef.current != null) {
      window.clearTimeout(screenFlashFadeTimerRef.current);
    }
    setScreenFlashFading(true);
    screenFlashFadeTimerRef.current = window.setTimeout(() => {
      setScreenFlashVisible(false);
      setScreenFlashFading(false);
      screenFlashFadeTimerRef.current = null;
    }, SCREEN_FLASH_FADE_MS);
  };

  const captureFrame = async () => {
    if (!videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const track = activeVideoTrack();
    let luminance: number | null = null;
    if (flashMode === 'auto') {
      luminance = sampleVideoLuminance(video, (_sampleCanvas, sampleCtx) => {
        sampleCtx.drawImage(video, 0, 0, LUMINANCE_SAMPLE_SIZE, LUMINANCE_SAMPLE_SIZE);
      });
    }
    const fireFlash = shouldFireFlash({ mode: flashMode, luminance });
    const caps = readTrackFlashCapabilities(track);
    const strategy = decideFlashStrategy({
      shouldFire: fireFlash,
      torchSupported: caps.torch,
      fillLightSupported: caps.fillLight,
    });

    let hardwareKind: 'torch' | 'fillLight' | null = null;
    let usedScreenFlash = false;
    try {
      if (strategy === 'torch' || strategy === 'fillLight') {
        hardwareKind = await enableHardwareFlash(track);
        if (hardwareKind) {
          await waitMs(HARDWARE_FLASH_SETTLE_MS);
        }
      }
      if ((strategy === 'screen' || ((strategy === 'torch' || strategy === 'fillLight') && !hardwareKind)) && fireFlash) {
        usedScreenFlash = true;
        setScreenFlashFading(false);
        setScreenFlashVisible(true);
        await waitMs(SCREEN_FLASH_PULSE_MS);
      }

      const targetDimensions = getAspectRatioDimensions(event.aspectRatio);
      canvas.width = targetDimensions.width;
      canvas.height = targetDimensions.height;

      const videoAspect = video.videoWidth / video.videoHeight;
      const targetAspect = targetDimensions.width / targetDimensions.height;

      let sourceX = 0;
      let sourceY = 0;
      let sourceWidth = video.videoWidth;
      let sourceHeight = video.videoHeight;

      if (videoAspect > targetAspect) {
        sourceWidth = video.videoHeight * targetAspect;
        sourceX = (video.videoWidth - sourceWidth) / 2;
      } else {
        sourceHeight = video.videoWidth / targetAspect;
        sourceY = (video.videoHeight - sourceHeight) / 2;
      }

      ctx.save();
      if (facingMode === 'user') {
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(
        video,
        sourceX, sourceY, sourceWidth, sourceHeight,
        0, 0, canvas.width, canvas.height
      );
      ctx.restore();

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, 'image/jpeg', 0.9);
      });
      if (blob) commitCapturedPhoto(blob);
    } finally {
      await disableHardwareFlash(track, hardwareKind);
      if (usedScreenFlash) hideScreenFlash();
    }
  };

  const ingestUploadedPhoto = async (file: Blob | null | undefined) => {
    if (!photoUploadAllowed) return;
    if (!file || uploadBusy || countdown !== null || takePhotoInFlightRef.current) return;
    const validation = validateUploadedPhotoFile(file);
    if (validation.ok !== true) {
      setUploadError(t('kiosk.invalidUploadPhoto'));
      return;
    }
    setUploadBusy(true);
    setUploadError('');
    try {
      const blob = await normalizeUploadedPhoto(file, getAspectRatioDimensions(event.aspectRatio));
      commitCapturedPhoto(blob);
    } catch (err) {
      console.error('Uploaded photo could not be used:', err);
      setUploadError(t('kiosk.uploadPhotoFailed'));
    } finally {
      setUploadBusy(false);
    }
  };

  const handleUploadPhotoInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = firstAcceptedImageFile(e.target.files) || e.target.files?.[0] || null;
    e.target.value = '';
    void ingestUploadedPhoto(file);
  };

  const handleCameraDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!photoUploadAllowed) return;
    dragDepthRef.current += 1;
    if (dataTransferHasFiles(e.dataTransfer.types)) setDropActive(true);
  };

  const handleCameraDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!photoUploadAllowed) return;
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleCameraDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!photoUploadAllowed) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDropActive(false);
  };

  const handleCameraPhotoDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDropActive(false);
    if (!photoUploadAllowed) return;
    let file: File | null = null;
    const dropped = e.dataTransfer.files;
    for (let i = 0; i < dropped.length; i++) {
      const candidate = dropped.item(i);
      if (candidate && validateUploadedPhotoFile(candidate).ok === true) {
        file = candidate;
        break;
      }
    }
    if (!file) {
      setUploadError(t('kiosk.invalidUploadPhoto'));
      return;
    }
    void ingestUploadedPhoto(file);
  };

  const beginSending = (channel: 'sms' | 'email') => {
    if (channel === 'sms') setSmsSending(true);
    else setEmailSending(true);
  };

  const endSending = (channel: 'sms' | 'email') => {
    if (channel === 'sms') setSmsSending(false);
    else setEmailSending(false);
  };

  // Drops queued and sent flags. Typed phone and email stay so a retake can reuse them.
  // Guest Regenerate keeps a held queue so the guest can Approve & Send the new photo.
  const clearSendFlags = (opts?: { preserveQueued?: boolean }) => {
    deliveryEpochRef.current += 1;
    autoSendStartedRef.current.clear();
    smsInFlightRef.current = false;
    emailInFlightRef.current = false;
    setSmsSending(false);
    setEmailSending(false);
    if (!opts?.preserveQueued) {
      setQueuedSendReleased(false);
      queuedSendReleasedRef.current = false;
    }
    const nextQueue = beginShareSession({
      epoch: deliveryEpochRef.current - 1,
      smsQueued: smsQueuedRef.current,
      emailQueued: emailQueuedRef.current,
      printQueued: printQueuedRef.current,
      queuedSendEpoch: queuedSendEpochRef.current,
      printQueuedEpoch: printQueuedEpochRef.current,
    }, { preserveQueued: opts?.preserveQueued === true });
    smsQueuedRef.current = nextQueue.smsQueued;
    emailQueuedRef.current = nextQueue.emailQueued;
    printQueuedRef.current = nextQueue.printQueued;
    queuedSendEpochRef.current = nextQueue.queuedSendEpoch;
    printQueuedEpochRef.current = nextQueue.printQueuedEpoch;
    setSmsQueued(nextQueue.smsQueued);
    setEmailQueued(nextQueue.emailQueued);
    setPrintQueued(nextQueue.printQueued);
    setPrintFeedback('idle');
    setPrintFeedbackText('');
    setSmsSent(false);
    setEmailSent(false);
    setWhatsappSent(false);
    setSmsSentTo('');
    setEmailSentTo('');
    setShareUrl(null);
    setGeneratedImageId(null);
    setPhotoSaveFailed(false);
    photoSaveFailedRef.current = false;
    setPhotoSaveRetrying(false);
  };

  // --- CAPTURE UPLOAD (starts on Review) ---
  const startCaptureUpload = (blob: Blob): Promise<UploadImageResult> => {
    const promise = uploadImageWithRetry(blob, 'booth-captures');
    const entry = { blob, promise };
    captureUploadRef.current = entry;
    void promise.then((result) => {
      if (result.error) console.warn('Early capture upload failed; Generate will retry:', result.error);
    });
    return promise;
  };

  // Returns the Storage URL for this capture, reusing the upload that began on Review when it matches.
  const ensureCaptureUploaded = async (blob: Blob | null): Promise<string> => {
    if (!blob) {
      throw new Error('No image blob available for upload');
    }
    const pending = captureUploadRef.current;
    if (pending && pending.blob === blob) {
      const early = await pending.promise;
      if (!early.error && early.url) return early.url;
      if (captureUploadRef.current === pending) captureUploadRef.current = null;
    }
    const uploadResult = await startCaptureUpload(blob);
    if (uploadResult.error || !uploadResult.url) {
      if (captureUploadRef.current?.blob === blob) captureUploadRef.current = null;
      throw new Error(`Failed to upload image: ${uploadResult.error || 'no URL returned'}`);
    }
    return uploadResult.url;
  };

  const setDeferredStatus = (status: DeferredSaveStatus) => {
    deferredSaveStatusRef.current = status;
    setDeferredSaveStatus(status);
  };

  // A discarded photo already used the AI. Charge any source that did not settle
  // when the image returned, and keep the event reservation consumed.
  const settleDiscardedPendingSave = async (pending: {
    reservationId: string | null;
    creditCost: number;
    persistId?: string | null;
    checkpoint?: { persistId: string | null; progress: AbandonedSaveProgress };
  }) => {
    const chargeId = pending.persistId || pending.checkpoint?.persistId || abandonedRegenerateRecordId(event.id);
    try {
      if (!pending.checkpoint?.progress.creditConsumed && !abandonedCreditWasConsumed(chargeId)) {
        const settled = await settleGenerationCredit({
          chargeId,
          userId: event.userId,
          amount: pending.creditCost,
          unlimitedCredits: eventHasUnlimitedCredits(event),
          eventId: event.id,
          progress: pending.checkpoint?.progress,
          consumeCredit,
          logUnlimitedUsage: logBypassedEventCreditUsage,
        });
        if (!settled.creditConsumed) console.error('Failed to consume credit for a discarded generation');
      }
      if (pending.reservationId && !pending.checkpoint?.progress.reservationFinished) {
        await finishEventCreditReservation(pending.reservationId, true).catch(() => false);
      }
    } catch (err) {
      console.error('Could not settle credits for a discarded photo:', err);
      if (pending.reservationId) {
        await finishEventCreditReservation(pending.reservationId, true).catch(() => false);
      }
    }
  };

  const discardPendingPhoto = () => {
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    previousPendingSaveRef.current = null;
    previousAbandonedEpochRef.current = null;
    commitPromiseRef.current = null;
    commitEpochRef.current = null;
    if (pending && deferredSaveStatusRef.current !== 'committed' && deferredSaveStatusRef.current !== 'committing') {
      void (async () => {
        await settleDiscardedPendingSave(pending);
        if (!pending.persistId) return;
        const record = await loadAbandonedRegeneratePhotoById(pending.persistId);
        if (record) {
          record.discarded = true;
          await persistAbandonedPhotoDurably(record);
        }
        if (!abandonedUsageStillPending({
          id: pending.persistId,
          progress: pending.checkpoint?.progress || record?.progress,
          unlimitedCredits: eventHasUnlimitedCredits(event),
        })) {
          await clearAbandonedRegeneratePhoto(pending.persistId);
        }
      })();
      setDeferredStatus('discarded');
    } else if (deferredSaveStatusRef.current === 'pending') {
      setDeferredStatus('discarded');
    }
  };

  const applyAbandonedSaveToRestoredPhoto = (saved: SavedPhotoIds) => {
    if (!shouldApplyAbandonedSaveAfterFailedRegenerate({
      restoredPreviousPhoto: restoredAbandonedPhotoRef.current,
      regenerateInFlight: regenerateInFlightRef.current,
    })) {
      return;
    }
    shareUrlRef.current = saved.shareUrl;
    generatedImageIdRef.current = saved.generatedImageId;
    bucketPhotoIdRef.current = saved.photoRecordId;
    setShareUrl(saved.shareUrl);
    setGeneratedImageId(saved.generatedImageId);
    setBucketPhotoId(saved.photoRecordId);
    setDeferredStatus('committed');
    if (pendingSaveRef.current?.savedIds === saved || pendingSaveRef.current?.saved) {
      pendingSaveRef.current = null;
    }
  };

  // Regenerating leaves the previous try. Save it once through its own pipeline
  // (gallery, SmugMug, and credit settlement). Retry a failed save, keep the
  // photo until it lands, and never write its IDs onto the new try.
  const saveAbandonedPendingPhoto = async (pending: {
    run: () => Promise<SavedPhotoIds | null>;
    committing?: boolean;
    saved?: boolean;
    savedIds?: SavedPhotoIds | null;
    persistId?: string | null;
    retryRounds?: number;
    savePromise?: Promise<SavedPhotoIds | null> | null;
    checkpoint?: { persistId: string | null; progress: AbandonedSaveProgress };
  }, epochAtAbandonedSave: number) => {
    if (pending.saved && pending.savedIds) {
      abandonedSaveResultRef.current = pending.savedIds;
      applyAbandonedSaveToRestoredPhoto(pending.savedIds);
      return pending.savedIds;
    }
    if (pending.savePromise) return pending.savePromise;
    if (pending.committing) return pending.savedIds ?? null;
    pending.committing = true;
    const savePromise = (async () => {
    try {
      const saved = await retryAbandonedPhotoSave(() => pending.run(), {
        onRetry: (attempt, reason) => console.warn(`Retrying previous Guest Regenerate photo save (attempt ${attempt}):`, reason),
      });
      if (saved?.shareUrl && saved.generatedImageId) {
        pending.saved = true;
        pending.savedIds = saved;
        abandonedSaveResultRef.current = saved;
        if (abandonedPersistRecordRef.current?.id === pending.persistId) {
          abandonedPersistRecordRef.current = null;
        }
        abandonedPendingSavesRef.current = abandonedPendingSavesRef.current.filter((item) => item !== pending);
        if (pending.persistId && !abandonedUsageStillPending({
          id: pending.persistId,
          progress: pending.checkpoint?.progress,
          unlimitedCredits: eventHasUnlimitedCredits(event),
        })) {
          await clearAbandonedRegeneratePhoto(pending.persistId);
        } else if (pending.persistId) {
          pending.retryRounds = (pending.retryRounds ?? 0) + 1;
          if (pending.retryRounds < 3) {
            window.setTimeout(() => {
              void (async () => {
                if (!pending.persistId) return;
                const record = await loadAbandonedRegeneratePhotoById(pending.persistId);
                if (!record || !abandonedUsageStillPending(record)) return;
                const logged = await retryAbandonedUsageSettlement(record, {
                  consumeCredit: (userId, amount, imageId) => consumeCredit(userId, amount, imageId),
                  logUnlimitedUsage: logBypassedEventCreditUsage,
                  persistProgress: async (next) => { await persistAbandonedPhotoDurably(next); },
                });
                if (logged) await clearAbandonedRegeneratePhoto(pending.persistId);
              })();
            }, 2500);
          }
        }
        applyAbandonedSaveToRestoredPhoto(saved);
      } else {
        pending.committing = false;
        // Keep the photo after a failed attempt so a later retry or reload can still save it.
        if (shouldKeepAbandonedPhotoUntilSaved({ saved: pending.saved })) {
          abandonedPendingSaveRef.current = pending;
          pending.retryRounds = (pending.retryRounds ?? 0) + 1;
          if (pending.retryRounds < 3) {
            window.setTimeout(() => {
              if (!pending.saved && !pending.committing) {
                void saveAbandonedPendingPhoto(pending, epochAtAbandonedSave);
              }
            }, 2500);
          }
        }
      }
      // The new try already owns the sharing screen. A late result from the
      // photo the guest left must not replace the new pending save or IDs.
      if (!shouldApplyAbandonedRegenerateSaveToCurrentPhoto({
        epochAtAbandonedSave,
        currentEpoch: deliveryEpochRef.current,
      })) {
        return saved;
      }
      if (pendingSaveRef.current === pending) pendingSaveRef.current = null;
      return saved;
    } catch (err) {
      console.error('Could not save the photo left behind by Regenerate:', err);
      pending.committing = false;
      if (shouldKeepAbandonedPhotoUntilSaved({ saved: pending.saved })) {
        abandonedPendingSaveRef.current = pending;
        pending.retryRounds = (pending.retryRounds ?? 0) + 1;
        if (pending.retryRounds < 3) {
          window.setTimeout(() => {
            if (!pending.saved && !pending.committing) {
              void saveAbandonedPendingPhoto(pending, epochAtAbandonedSave);
            }
          }, 2500);
        }
      }
      return null;
    }
    })();
    pending.savePromise = savePromise;
    try {
      return await savePromise;
    } finally {
      if (pending.savePromise === savePromise) pending.savePromise = null;
    }
  };

  const persistCurrentAbandonedPhoto = async (pending: {
    reservationId: string | null;
    creditCost: number;
    persistId?: string | null;
    checkpoint?: { persistId: string | null; progress: AbandonedSaveProgress };
    abandonedImage?: string | null;
    abandonedCapturedImage?: string | null;
    abandonedPromptId?: string | null;
    abandonedPromptName?: string | null;
  } | null, options: { keepOnReload?: boolean } = {}) => {
    const keepOnReload = options.keepOnReload !== false;
    const persistId = resolveAbandonedPersistId({
      eventId: event.id,
      pendingPersistId: pending?.persistId,
      checkpointPersistId: pending?.checkpoint?.persistId,
    });
    if (pending) {
      pending.persistId = persistId;
      if (pending.checkpoint) pending.checkpoint.persistId = persistId;
    }
    const existing = pending?.persistId ? await loadAbandonedRegeneratePhotoById(persistId) : null;
    const image = resolveAbandonedPersistImage({
      pendingImage: pending?.abandonedImage,
      currentFinalImage: finalImage,
    });
    const promptId = pending?.abandonedPromptId || selectedPrompt?.id;
    const promptName = pending?.abandonedPromptName || selectedPrompt?.name;
    if (!image || !promptId || !promptName) return;
    const record = {
      id: persistId,
      eventId: event.id,
      eventName: event.name,
      promptId,
      promptName,
      finalImage: image,
      capturedImage: pending?.abandonedCapturedImage ?? capturedImage,
      reservationId: pending?.reservationId ?? null,
      creditCost: pending?.creditCost ?? 0,
      userId: event.userId ?? null,
      unlimitedCredits: eventHasUnlimitedCredits(event),
      smugmugGalleryKey: event.smugmugGalleryKey ?? null,
      dropboxEnabled: !!(userSettings?.dropboxEnabled && userSettings?.dropboxAccessToken),
      retentionDays: event.photoRetentionDays ?? 30,
      saved: false,
      createdAt: existing?.createdAt ?? Date.now(),
      progress: { ...(pending?.checkpoint?.progress || existing?.progress || {}) },
      keepOnReload: keepOnReload || existing?.keepOnReload === true,
    };
    if (keepOnReload) markAbandonedPhotoKeepOnReload(persistId);
    if (abandonedCreditWasConsumed(persistId)) record.progress.creditConsumed = true;
    abandonedPersistRecordRef.current = record;
    const kept = await persistAbandonedPhotoDurably(record);
    if (!kept) console.warn('Could not keep the previous Guest Regenerate photo for reload');
  };

  const commitPendingPhotoIfNeeded = async (): Promise<SavedPhotoIds | null> => {
    if (shareUrlRef.current && generatedImageIdRef.current) {
      return {
        shareUrl: shareUrlRef.current,
        generatedImageId: generatedImageIdRef.current,
        photoRecordId: bucketPhotoIdRef.current,
      };
    }
    if (!shouldDeferPhotoSave(event.allowGuestRegenerate)) return null;
    if (commitPromiseRef.current && commitEpochRef.current === deliveryEpochRef.current) {
      return commitPromiseRef.current;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return null;
    if (pending.saved && pending.savedIds) return pending.savedIds;
    if (pending.savePromise) return pending.savePromise;

    const epochAtCommit = deliveryEpochRef.current;
    pending.committing = true;
    setDeferredStatus('committing');
    const promise = (async () => {
      try {
        const saved = await pending.run();
        if (saved?.shareUrl && saved.generatedImageId) pending.saved = true;
        else pending.committing = false;
        // Regenerating, Start Over, or a new capture bumps the epoch. A stale save
        // must not clear the new try's pending save or write the old photo's IDs.
        if (!shouldApplyDeferredCommitResult({
          epochAtCommit,
          currentEpoch: deliveryEpochRef.current,
        })) {
          return null;
        }
        if (saved?.shareUrl && saved.generatedImageId) {
          if (pendingSaveRef.current === pending) pendingSaveRef.current = null;
          if (pending.persistId && !abandonedUsageStillPending({
            id: pending.persistId,
            progress: pending.checkpoint?.progress,
            unlimitedCredits: eventHasUnlimitedCredits(event),
          })) {
            void clearAbandonedRegeneratePhoto(pending.persistId);
          }
          shareUrlRef.current = saved.shareUrl;
          generatedImageIdRef.current = saved.generatedImageId;
          bucketPhotoIdRef.current = saved.photoRecordId;
          setDeferredStatus('committed');
          return saved;
        }
        setDeferredStatus('pending');
        return null;
      } catch (err) {
        console.error('Deferred photo save failed:', err);
        pending.committing = false;
        if (shouldApplyDeferredCommitResult({
          epochAtCommit,
          currentEpoch: deliveryEpochRef.current,
        })) {
          setDeferredStatus('pending');
        }
        return null;
      } finally {
        if (commitPromiseRef.current === promise) {
          commitPromiseRef.current = null;
          commitEpochRef.current = null;
        }
      }
    })();
    commitEpochRef.current = epochAtCommit;
    commitPromiseRef.current = promise;
    return promise;
  };

  const maybeAutoPrintAfterCommit = (saved: SavedPhotoIds | null) => {
    if (!saved?.generatedImageId) return;
    const settings = readEventPrintSettings(event);
    if (!shouldAutoPrint(settings)) return;
    if (!shouldAutoPrintUnapprovedTry({
      allowGuestRegenerate: event.allowGuestRegenerate,
      autoPrintEnabled: true,
      status: 'committed',
    })) return;
    if (copiesSentRef.current > 0) return;
    void handlePrintRef.current(1, saved.generatedImageId);
  };

  const markPhotoSaveFailed = () => {
    photoSaveFailedRef.current = true;
    setPhotoSaveFailed(true);
    setErrorMsg(t('kiosk.photoSaveFailed'));
  };

  const markPhotoSaveReady = () => {
    photoSaveFailedRef.current = false;
    setPhotoSaveFailed(false);
  };

  /** Keep the in-flight save so an early Send, QR, or Retry can join the same run. */
  const holdBackgroundPhotoSave = (epoch: number, run: () => Promise<unknown>) => {
    const wrapped = async () => {
      photoSaveInFlightRef.current = true;
      // Whole-save retries after the first attempt. Inner retryAsync already waits
      // 400ms then 800ms per step, so these stay short enough for the 30s share timeout.
      const retryDelaysMs = [1000, 2000, 4000];
      let result: unknown = null;
      try {
        for (let attempt = 0; attempt < 4; attempt += 1) {
          if (deliveryEpochRef.current !== epoch) return result;
          if (attempt > 0) {
            await new Promise<void>((resolve) => setTimeout(resolve, retryDelaysMs[attempt - 1]));
            if (deliveryEpochRef.current !== epoch) return result;
          }
          try {
            result = await run();
          } catch (saveErr) {
            console.error('Background photo save failed:', saveErr);
            result = null;
          }
          if (deliveryEpochRef.current !== epoch) return result;
          if (shareSendReady(shareUrlRef.current, generatedImageIdRef.current)) {
            markPhotoSaveReady();
            setErrorMsg((current) => (current === t('kiosk.photoSaveFailed') ? '' : current));
            return result;
          }
        }
        if (deliveryEpochRef.current === epoch) markPhotoSaveFailed();
        return result;
      } finally {
        if (deliveryEpochRef.current === epoch) {
          photoSaveInFlightRef.current = false;
          setPhotoSaveRetrying(false);
        }
      }
    };
    const promise = wrapped();
    backgroundPhotoSaveRef.current = { epoch, promise, retry: wrapped };
    return promise;
  };

  const retryPhotoSave = async () => {
    if (photoSaveInFlightRef.current) return backgroundPhotoSaveRef.current?.promise ?? null;
    const held = backgroundPhotoSaveRef.current;
    if (held?.retry && held.epoch === deliveryEpochRef.current) {
      setPhotoSaveRetrying(true);
      setErrorMsg('');
      return held.retry();
    }
    if (shouldDeferPhotoSave(event.allowGuestRegenerate)) {
      const epochAtRetry = deliveryEpochRef.current;
      setPhotoSaveRetrying(true);
      setErrorMsg('');
      try {
        const saved = await commitPendingPhotoIfNeeded();
        if (deliveryEpochRef.current !== epochAtRetry) return saved;
        if (saved?.shareUrl && saved.generatedImageId) markPhotoSaveReady();
        else markPhotoSaveFailed();
        return saved;
      } finally {
        if (deliveryEpochRef.current === epochAtRetry) setPhotoSaveRetrying(false);
      }
    }
    return null;
  };

  // --- GENERATION LOGIC ---
  // regenerate is true only when called from the Guest Regenerate button (a click event is not true).
  const handleGenerate = async (regenerate: unknown = false) => {
    const isRegenerate = regenerate === true;
    if (!capturedImage || !selectedPrompt) return;
    regenerateRunRef.current = regenerate === true;

    if (!globalSettings || !userSettings) {
      setErrorMsg('Configuration not loaded. Please try again.');
      if (isRegenerate) restoreAfterFailedRegenerate();
      return;
    }

    if (!isRegenerate) setView('processing');
    setErrorMsg('');
    clearSendFlags(isRegenerate ? { preserveQueued: true } : undefined);
    const sendEpoch = deliveryEpochRef.current;
    const isCurrentGeneration = () => deliveryEpochRef.current === sendEpoch;

    // Event credit limit: each generation (retakes included) reserves its own credits right before
    // generating; success keeps them, any failure gives them back to the event.
    // A trading card is two AI generations (front + back), charged as two photos.
    const creditCost = isCardMode
      ? cardCreditCost(creditCostForResolution(event.imageResolution || globalSettings.geminiResolution))
      : creditCostForResolution(event.imageResolution || globalSettings.geminiResolution);
    let eventCreditReservationId: string | null = null;

    try {
      console.log('🎯 Event userId being checked:', event.userId);

      if (!event.userId) {
        setErrorMsg('Event owner not found. Please contact the administrator.');
        if (isRegenerate) restoreAfterFailedRegenerate(); else setView('camera');
        return;
      }

      if (!globalSettings?.geminiEnabled) {
        console.error('❌ Gemini check failed:', {
          globalSettings,
          geminiEnabled: globalSettings?.geminiEnabled,
          hasGlobalSettings: !!globalSettings
        });
        setErrorMsg('Gemini AI is not configured. Please contact the administrator.');
        if (isRegenerate) restoreAfterFailedRegenerate(); else setView('camera');
        return;
      }

      // 1. The captured photo started uploading on the Review screen. Usually it is done by now;
      //    if not (or it failed), finish or redo it here.
      setUploadProgress(t('kiosk.uploadingImage'));
      const uploadedImageUrl = await ensureCaptureUploaded(capturedImageBlob);
      console.log('✅ Captured image is in storage:', uploadedImageUrl);

      // 2. Generate with Gemini using URL
      setUploadProgress(t('kiosk.generatingAIImage'));
      console.log('🎨 Starting Gemini image generation...', {
        geminiEnabled: globalSettings.geminiEnabled,
        eventId: event.id,
        eventModel: event.geminiModel || null,
        resolution: event.imageResolution || globalSettings.geminiResolution,
      });

      let referenceImageUrl = selectedPrompt.referenceImage;
      let referenceImages = selectedPrompt.referenceImages;

      let finalPromptText = selectedPrompt.promptText;
      // Kept for trading cards: the guest's answers fill both the front and the back prompt.
      let resolvedFieldValues: Record<string, string> = { ...guestAnswers };
      if (selectedPrompt.customFields && selectedPrompt.customFields.length > 0) {
        setUploadProgress(t('kiosk.personalizingPrompt'));
        const resolved = await resolveCustomFields(selectedPrompt.customFields, guestAnswers);
        resolvedFieldValues = resolved;
        finalPromptText = substitutePromptVariables(selectedPrompt.promptText, resolved);
      }

      if (!eventHasUnlimitedCredits(event) && hasEventCreditLimit(event.creditLimit)) {
        eventCreditReservationId = await reserveEventCredits(event.id, creditCost);
        if (!eventCreditReservationId) {
          setUploadProgress('');
          if (!isRegenerate) {
            smsQueuedRef.current = false;
            emailQueuedRef.current = false;
            setSmsQueued(false);
            setEmailQueued(false);
          }
          if (isRegenerate) {
            restoreAfterFailedRegenerate();
            setErrorMsg(t('kiosk.regenerateUnavailable'));
          } else {
            setView('event-limit-reached');
          }
          return;
        }
      }

      const cardLayout = isCardMode ? getCardLayout(selectedPrompt.customFields) : null;
      const cardValues = isCardMode ? cardValuesFromAnswers(selectedPrompt.customFields, resolvedFieldValues) : {};
      const generateWith = (promptText: string, refUrl: string | undefined, refImages: typeof referenceImages) => generateBoothImage(
        uploadedImageUrl,
        promptText,
        refUrl,
        isCardMode ? CARD_AI_ASPECT : event.aspectRatio,
        selectedPrompt.geminiModel || event.geminiModel || undefined,
        event.imageResolution || globalSettings.geminiResolution,
        refImages,
        event.id,
        isStickerMode
      );

      let genImage: string;
      let cardBackImage: string | null = null;
      if (isCardMode && cardLayout) {
        // Two separate AI generations, fired together so the wait is not doubled. Both get the guest photo and the prompt's reference images.
        // If either fails the whole card fails (Promise.all rejects) and nothing half-finished is shown or printed.
        const frontPrompt = buildCardPrompt(selectedPrompt.promptText, cardValues, cardLayout, 'front');
        const backPrompt = buildCardPrompt(cardLayout.backPrompt, cardValues, cardLayout, 'back');
        [genImage, cardBackImage] = await Promise.all([
          generateWith(frontPrompt, referenceImageUrl, referenceImages),
          generateWith(backPrompt, referenceImageUrl, referenceImages),
        ]);
      } else {
        genImage = await generateWith(finalPromptText, referenceImageUrl, referenceImages);
      }

      if (isStickerMode) {
        setUploadProgress(t('kiosk.cuttingOutSticker'));
        try {
          genImage = await keyOutStickerBackground(genImage);
          genImage = await limitPngDataUrl(genImage);
        } catch (keyErr) {
          console.error('Sticker background removal failed:', keyErr);
        }
      }

      // Trading card: frame the AI front and back (the overlay PNGs, or the built-in placeholder frames) and
      // build the guest preview (ONE card: front + back side by side) and the 1548x2138 5x7 print sheet (two copies of
      // the card). The preview is what the guest sees, what goes in the gallery and what is shared, emailed or texted.
      // The sheet (cardPrintSheet) is used ONLY for the print job upload below and must never reach a guest surface.
      let cardPrintSheet: string | null = null;
      if (isCardMode && cardLayout && cardBackImage) {
        setUploadProgress(t('kiosk.applyingFinishingTouches'));
        const card = await renderTradingCard({
          layout: cardLayout,
          frontArt: genImage,
          backArt: cardBackImage,
          frontOverlayUrl: selectedPrompt.eventOverlayMode === 'custom' ? selectedPrompt.eventOverlayUrl || null : null,
          media: readEventPrintSettings(event).cardSheetMedia,
        });
        genImage = card.previewDataUrl;
        cardPrintSheet = card.sheetDataUrl;
      }

      const isPrivateMode = event.privateSharingMode === true;
      const shouldSkipClean = isPrivateMode && event.skipCleanVersion === true;
      const retentionDays = event.photoRetentionDays ?? 30;
      // The clean AI photo (no overlay) is what goes in the event-photos gallery.
      const cleanImage = genImage;

      // 3. Apply overlay: the prompt's own overlay (custom), none, or the event overlay (default).
      // Sticker mode never gets an overlay — stickers must remain transparent.
      // Trading cards skip the regular overlay: the card renderer frames the front and back itself.
      const promptOverlayUrl = isCardMode ? null : resolveOverlayForPrompt(event, selectedPrompt, isStickerMode);
      if (promptOverlayUrl) {
        setUploadProgress(t('kiosk.applyingFinishingTouches'));
        // The overlay comes from memory (loaded at kiosk start). Try a few times before giving up so a
        // network blip can't turn into a photo without its overlay.
        let overlayApplied = false;
        for (let attempt = 1; attempt <= 3 && !overlayApplied; attempt += 1) {
          try {
            const overlaySrc = await overlayCacheRef.current!.ensure(promptOverlayUrl);
            genImage = await applyOverlayToImage(genImage, overlaySrc, { preserveTransparency: isStickerMode });
            overlayApplied = true;
          } catch (overlayErr) {
            console.error(`Failed to apply overlay (attempt ${attempt}/3):`, overlayErr);
            if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
          }
        }
        if (!overlayApplied) console.error('Overlay could not be applied after 3 attempts; continuing without it.');
      }
      const finalComposite = genImage;
      const printSettings = readEventPrintSettings(event);
      const autoPrint = shouldAutoPrint(printSettings);
      const deferPhotoSave = shouldDeferPhotoSave(event.allowGuestRegenerate);
      const saveCheckpoint = { persistId: abandonedRegenerateRecordId(event.id) as string | null, progress: {} as AbandonedSaveProgress };
      // Survives whole-save retries of this photo; a new generate() call starts empty.
      let firstCleanUpload: { url: string; path: string } | null = null;
      let firstOverlayUpload: { url: string; path: string } | null = null;
      let firstOriginalUpload: { url: string; path: string } | null = null;
      let backgroundGalleryStarted = false;
      let backgroundAutoPrintStarted = false;
      let backgroundDeviceUsageCounted = false;
      let generationReservationId: string | null = null;
      // Original camera photo: start once per photo so retries join the same upload
      // instead of colliding on the stable `<id>-original.jpg` object.
      let originalArchivePromise: Promise<{ path: string; url: string }> | null = null;

      // Every returned AI image is charged once from each credit source it draws on,
      // whether or not the photo is later saved, shared, or discarded.
      try {
        const settled = await settleGenerationCredit({
          chargeId: saveCheckpoint.persistId!,
          userId: event.userId,
          amount: creditCost,
          unlimitedCredits: eventHasUnlimitedCredits(event),
          eventId: event.id,
          progress: saveCheckpoint.progress,
          consumeCredit,
          logUnlimitedUsage: logBypassedEventCreditUsage,
        });
        saveCheckpoint.progress.creditConsumed = settled.creditConsumed;
        saveCheckpoint.progress.creditConsumeStarted = settled.creditConsumeStarted;
      } catch (creditErr) {
        console.error('Failed to consume credit, but image was generated', creditErr);
        saveCheckpoint.progress.creditConsumeStarted = false;
      }
      if (eventCreditReservationId) {
        const reservationId = eventCreditReservationId;
        eventCreditReservationId = null;
        await finishEventCreditReservation(reservationId, true).catch(() => false);
        saveCheckpoint.progress.reservationFinished = true;
        generationReservationId = reservationId;
      }
      if (deferPhotoSave && saveCheckpoint.persistId && selectedPrompt) {
        const deferredRecord = {
          id: saveCheckpoint.persistId,
          eventId: event.id,
          eventName: event.name,
          promptId: selectedPrompt.id,
          promptName: selectedPrompt.name,
          finalImage: finalComposite,
          capturedImage,
          reservationId: generationReservationId,
          creditCost,
          userId: event.userId ?? null,
          unlimitedCredits: eventHasUnlimitedCredits(event),
          smugmugGalleryKey: event.smugmugGalleryKey ?? null,
          dropboxEnabled: !!(userSettings?.dropboxEnabled && userSettings?.dropboxAccessToken),
          retentionDays: event.photoRetentionDays ?? 30,
          saved: false,
          createdAt: Date.now(),
          progress: { ...saveCheckpoint.progress },
          keepOnReload: false,
        };
        const kept = await persistAbandonedPhotoDurably(deferredRecord);
        if (!kept) {
          console.warn('Could not keep the deferred photo for reload');
          void persistAbandonedPhotoDurably({
            ...deferredRecord,
            keepOnReload: deferredRecord.keepOnReload,
          });
        }
      }

      // 4. Show the photo now. Saving it and the analytics record finish in the background
      //    unless Guest Regenerate is on: then the photo stays in memory until the guest keeps it
      //    or regenerates, which saves the try they are leaving.
      //    Sharing waits on its own: SMS/email/QR/WhatsApp need shareUrl, and SMS/email/print also need
      //    generatedImageId. Download also keeps the photo, so it commits first. Both are set below
      //    once the save lands, and anything the guest queued sends then (see the queued-send effect).
      if (isCurrentGeneration()) {
        setFinalImage(finalComposite);
        setUploadProgress('');
        copiesSentRef.current = 0;
        setCopiesSent(0);
        setPrintCopies(1);
        setPrintFeedback(autoPrint && !deferPhotoSave ? 'sending' : 'idle');
        setPrintFeedbackText('');
        setDeliveryCountdown(sharingTimeout);
        setPhotoDownloaded(false);
        setQrOpened(false);
        setQrSaving(false);
        if (regenerateRunRef.current) {
          regenerateRunRef.current = false;
          previousResultRef.current = null;
          setRegenerationsUsed((n) => n + 1);
        }
        if (isRegenerate || !shouldHoldProcessingForQueueInput({
          phoneTyped: phoneNumberRef.current,
          emailTyped: emailAddressRef.current,
          inputFocused: queueInputFocusedRef.current,
          smsQueued: smsQueuedRef.current,
          emailQueued: emailQueuedRef.current,
          msSinceLastInputActivity: Date.now() - queueActivityAtRef.current,
        })) {
          setView('result');
        }
      }

      // The reservation was already kept when the image returned. A later save
      // failure must not refund a generation that succeeded.
      const backgroundReservationId = generationReservationId;
      let reservationSettled = !!saveCheckpoint.progress.reservationFinished;
      const isCurrentPhoto = () => deliveryEpochRef.current === sendEpoch;
      const persistSaveCheckpoint = async () => {
        if (!saveCheckpoint.persistId) return;
        try {
          const record = await loadAbandonedRegeneratePhotoById(saveCheckpoint.persistId);
          if (!record) return;
          record.progress = { ...saveCheckpoint.progress };
          if (abandonedCreditWasConsumed(saveCheckpoint.persistId)) {
            record.progress.creditConsumed = true;
            saveCheckpoint.progress.creditConsumed = true;
          }
          await persistAbandonedPhotoDurably(record);
        } catch (err) {
          console.warn('Could not checkpoint the previous Guest Regenerate photo save:', err);
        }
      };

      const savePhotoInBackground = async (): Promise<SavedPhotoIds | null> => {
        let bucketUrl = saveCheckpoint.progress.publicUrl || cleanImage;
        let bucketPath = saveCheckpoint.progress.storagePath || '';
        let photoRecordId: string | null = saveCheckpoint.progress.photoRecordId ?? null;
        let compositedHttpsUrl: string | null = saveCheckpoint.progress.publicUrl ?? null;
        // The overlaid version is archived for every photo; when no overlay (or card frame)
        // was applied it is identical to the clean copy and shares its storage paths.
        const compositeDiffers = finalComposite !== cleanImage;
        // Skip-clean must still store the final photo when no overlay was applied (e.g. trading cards),
        // otherwise nothing is uploaded and the guest gets no share link.
        const archivePlan = photoArchiveUploadPlan({ shouldSkipClean, compositeDiffers });
        let overlayPath = '';
        let overlayUrl = compositeDiffers ? finalComposite : bucketUrl;
        let originalPath = '';
        let originalUrl = '';

        // Original camera photo: start immediately so it overlaps the gallery uploads.
        // Failures stay warnings — the AI photo record still saves.
        if (!originalArchivePromise) {
          originalArchivePromise = (async (): Promise<{ path: string; url: string }> => {
            try {
              if (firstOriginalUpload) return firstOriginalUpload;
              if (saveCheckpoint.progress.originalPublicUrl) {
                return {
                  path: saveCheckpoint.progress.originalStoragePath || '',
                  url: saveCheckpoint.progress.originalPublicUrl,
                };
              }
              const originalSource = capturedImageBlob || capturedImage;
              if (!originalSource) {
                console.warn('Original photo archive skipped: no captured photo');
                return { path: '', url: '' };
              }
              const originalResult = await uploadOriginalPhoto(
                originalSource,
                event.id,
                saveCheckpoint.persistId ? stableAbandonedPhotoFileName(saveCheckpoint.persistId, 'original') : undefined,
                saveCheckpoint.persistId ? { upsert: true } : undefined,
              );
              if (originalResult.error) {
                console.warn('Original photo archive upload failed:', originalResult.error);
                return { path: '', url: '' };
              }
              console.log('✅ Uploaded original camera photo to event-photos bucket:', originalResult.url);
              firstOriginalUpload = { path: originalResult.path, url: originalResult.url };
              return firstOriginalUpload;
            } catch (originalErr) {
              console.warn('Original photo could not be archived:', originalErr);
              return { path: '', url: '' };
            }
          })();
        }

        // 1. Archive the bare AI generation (no overlay).
        if (archivePlan.uploadClean) {
          if (firstCleanUpload) {
            bucketUrl = firstCleanUpload.url;
            bucketPath = firstCleanUpload.path;
            if (!compositeDiffers) {
              overlayUrl = bucketUrl;
              overlayPath = bucketPath;
            }
          } else if (saveCheckpoint.progress.publicUrl) {
            bucketUrl = saveCheckpoint.progress.publicUrl;
            bucketPath = saveCheckpoint.progress.storagePath || bucketPath;
          } else {
          const bucketResult = await retryAsync(() => uploadGeneratedPhoto(cleanImage, event.id, saveCheckpoint.persistId ? stableAbandonedPhotoFileName(saveCheckpoint.persistId, 'final') : undefined, saveCheckpoint.persistId ? { upsert: true } : undefined), {
            isSuccess: (r) => !r.error,
            onRetry: (n, why) => console.warn(`Clean photo upload failed (attempt ${n}), retrying:`, why),
          });
          if (bucketResult.error) {
            console.error('Bucket upload failed, falling back to base64:', bucketResult.error);
          } else {
            bucketUrl = bucketResult.url;
            bucketPath = bucketResult.path;
            firstCleanUpload = { url: bucketUrl, path: bucketPath };
            if (!compositeDiffers) {
              overlayUrl = bucketUrl;
              overlayPath = bucketPath;
            }
            console.log('✅ Uploaded clean AI image (no overlay) to event-photos bucket:', bucketUrl);
          }
          }
        }

        // 2. Archive the overlaid version (the guest share copy) for every photo.
        if (archivePlan.uploadFinal) {
          if (firstOverlayUpload) {
            overlayUrl = firstOverlayUpload.url;
            overlayPath = firstOverlayUpload.path;
            compositedHttpsUrl = overlayUrl;
            // No separate clean copy: this single stored object is also the main photo.
            if (archivePlan.finalSharesCleanObject) bucketUrl = overlayUrl;
            if (archivePlan.finalSharesCleanObject) bucketPath = overlayPath;
          } else if (saveCheckpoint.progress.publicUrl) {
            overlayUrl = saveCheckpoint.progress.publicUrl;
            overlayPath = saveCheckpoint.progress.storagePath || overlayPath;
            compositedHttpsUrl = overlayUrl;
            bucketUrl = overlayUrl;
            bucketPath = overlayPath;
          } else {
          const overlayFileName = saveCheckpoint.persistId
            ? (archivePlan.uploadClean
              ? stableAbandonedPhotoFileName(saveCheckpoint.persistId, 'final').replace(/-final\.jpg$/, '-overlay.jpg')
              : stableAbandonedPhotoFileName(saveCheckpoint.persistId, 'final'))
            : undefined;
          const overlayResult = await retryAsync(() => uploadGeneratedPhoto(finalComposite, event.id, overlayFileName, saveCheckpoint.persistId ? { upsert: true } : undefined), {
            isSuccess: (r) => !r.error,
            onRetry: (n, why) => console.warn(`Overlay photo upload failed (attempt ${n}), retrying:`, why),
          });
          if (overlayResult.error) {
            console.error('Overlay bucket upload failed, falling back to base64:', overlayResult.error);
          } else {
            overlayUrl = overlayResult.url;
            overlayPath = overlayResult.path;
            compositedHttpsUrl = overlayResult.url;
            firstOverlayUpload = { url: overlayUrl, path: overlayPath };
            if (archivePlan.finalSharesCleanObject) {
              // No separate clean copy: this single stored object is also the main photo.
              bucketUrl = overlayResult.url;
              bucketPath = overlayResult.path;
            }
            console.log('✅ Uploaded overlaid image to event-photos bucket:', overlayUrl);
          }
          }
        }

        if ((overlayPath || bucketPath) && (overlayUrl || bucketUrl).startsWith('https')) {
          saveCheckpoint.progress.storagePath = shouldSkipClean ? overlayPath : bucketPath;
          saveCheckpoint.progress.publicUrl = overlayUrl || bucketUrl;
          saveCheckpoint.progress.shareUrl = overlayUrl || bucketUrl;
          await persistSaveCheckpoint();
        }

        // 3. Link the guest's original camera photo (best effort; a failed original never blocks the AI save).
        const archivedOriginal = saveCheckpoint.progress.originalPublicUrl
          ? { path: saveCheckpoint.progress.originalStoragePath || '', url: saveCheckpoint.progress.originalPublicUrl }
          : await (originalArchivePromise ?? Promise.resolve({ path: '', url: '' }));
        originalPath = archivedOriginal.path;
        originalUrl = archivedOriginal.url;
        if (originalUrl) {
          saveCheckpoint.progress.originalStoragePath = originalPath;
          saveCheckpoint.progress.originalPublicUrl = originalUrl;
          await persistSaveCheckpoint();
        }

        // Anon cannot UPDATE event_photos, so do not insert until the overlay
        // object exists. A retry can then insert the row with the frame attached.
        if (!eventPhotoInsertReady({
          uploadFinal: archivePlan.uploadFinal,
          overlayPath,
          overlayUrl,
        })) {
          console.error('Overlay photo is not stored yet; skipping the event_photos insert so a retry can attach the frame');
          return null;
        }

        // 4. One record holds all three versions for the future gallery app.
        if (!photoRecordId) {
          const existingPath = shouldSkipClean ? overlayPath : bucketPath;
          if (existingPath) {
            photoRecordId = await findEventPhotoByStoragePath(event.id, existingPath);
          }
        }
        if (!photoRecordId) photoRecordId = await retryAsync(() => saveEventPhotoRecord(
          event.id,
          selectedPrompt.id,
          shouldSkipClean ? overlayPath : bucketPath,
          shouldSkipClean ? overlayUrl : bucketUrl,
          null,
          {
            overlayStoragePath: overlayPath || null,
            overlayPublicUrl: overlayUrl || null,
            originalStoragePath: originalPath || null,
            originalPublicUrl: originalUrl || null,
          },
          retentionDays
        ), { isSuccess: (id) => !!id });
        if (photoRecordId) {
          saveCheckpoint.progress.photoRecordId = photoRecordId;
          await persistSaveCheckpoint();
        }
        if (isCurrentPhoto()) {
          setBucketPhotoId(photoRecordId);
          bucketPhotoIdRef.current = photoRecordId;
        }

        // Sharing: guests always get the overlaid version. Set the locally archived overlaid
        // copy right away so sharing is instant, then swap in the branded link when the
        // share_code is available. SmugMug still uploads in the background for the gallery,
        // but it does not replace a branded guest link.
        // A base64 fallback (bucket upload failed) is never shared — guests wait for a real
        // https link instead of a photo packed into the link itself.
        const localShareUrl = overlayUrl || bucketUrl;
        const shareableLocalUrl = localShareUrl.startsWith('https') ? localShareUrl : null;
        // Every event (public and private sharing): guests get
        // photo.funframephoto.com/<code>/<prettyFilename> instead of the raw storage address.
        // Any problem (no code yet, lookup failed) keeps the normal link.
        let guestShareUrl = shareableLocalUrl;
        if (shareableLocalUrl && photoRecordId && shouldUseBrandedShareLink(event)) {
          const shareMeta = await fetchEventPhotoShareMeta(photoRecordId, { publicClient: true });
          const brandedUrl = buildBrandedShareUrl(shareMeta.shareCode, undefined, {
            eventName: event.name,
            photoSeq: shareMeta.photoSeq,
          });
          if (brandedUrl) guestShareUrl = brandedUrl;
        }
        if (isCurrentPhoto()) {
          setGeneratedImageUrl(localShareUrl);
          if (guestShareUrl) {
            setShareUrl(guestShareUrl);
            localShareUrlRef.current = guestShareUrl;
            shareUrlRef.current = guestShareUrl;
          }
        }

        let printableUrl: string | null = null;
        if (printSettings.printEnabled) {
          try {
            printableUrl = await retryAsync(() => resolvePrintableImageUrl({
              printEnabled: true,
              overlayApplied: !!promptOverlayUrl || !!cardPrintSheet,
              // Trading cards print the 1548x2138 two-up sheet, never the on-screen preview.
              compositedImage: cardPrintSheet ?? finalComposite,
              existingHttpsUrl: cardPrintSheet ? null : compositedHttpsUrl,
              cleanHttpsUrl: bucketUrl,
              eventId: event.id,
              // Named card-sheet-*: the Print Assistant splits a 5x7 sheet at the printer's cut line into two 3.5x5 halves
              // (each holds one card: front | back) on one panel. Named card-sheet-4x6-*: print as-is on the DNP 3.5x5 area.
              cardSheet: !!cardPrintSheet,
              cardSheetMedia: printSettings.cardSheetMedia,
            }), { isSuccess: (url) => !!url });
          } catch (printPrepErr) {
            console.error('Could not prepare the photo for printing:', printPrepErr);
          }
        }

        // Save analytics record. The print URL is the composited photo the guest is looking at.
        // Events with printing off still store a null URL, same as before.
        let imageId: string | null = saveCheckpoint.progress.generatedImageId ?? null;
        try {
          if (!imageId) imageId = await retryAsync(() => saveGeneratedImage(
            event.id,
            selectedPrompt.id,
            null,
            printSettings.printEnabled ? printableUrl : null,
            null,
            'completed'
          ), {
            onRetry: (n, why) => console.warn(`Saving the photo record failed (attempt ${n}), retrying:`, why),
          });
        } catch (recordErr) {
          console.error('Photo record could not be saved after retries:', recordErr);
        }

        if (!imageId) {
          // The image already came back, so the generation stays charged even if
          // the photo record cannot be saved. Sharing and printing stay unavailable.
          if (backgroundReservationId && !saveCheckpoint.progress.reservationFinished) {
            reservationSettled = true;
            await finishEventCreditReservation(backgroundReservationId, true).catch(() => false);
            saveCheckpoint.progress.reservationFinished = true;
          }
          if (isCurrentPhoto()) {
            if (deferPhotoSave) setErrorMsg(t('kiosk.photoSaveFailed'));
            if (autoPrint && !deferPhotoSave) {
              setPrintFeedback('error');
              setPrintFeedbackText(t('kiosk.printNotReady'));
            }
          }
          return null;
        }
        saveCheckpoint.progress.generatedImageId = imageId;
        await persistSaveCheckpoint();

        if (isCurrentPhoto()) {
          setGeneratedImageId(imageId);
          generatedImageIdRef.current = imageId;
          if (autoPrint && !deferPhotoSave && printableUrl) {
            if (!backgroundAutoPrintStarted) {
              backgroundAutoPrintStarted = true;
              void handlePrintRef.current(1, imageId);
            }
          } else if (autoPrint && !deferPhotoSave && !printableUrl) {
            setPrintFeedback('error');
            setPrintFeedbackText(t('kiosk.printNotReady'));
          }
        }

        // Background uploads (SmugMug, Dropbox) - same as before, they start once the photo is saved.
        // Guest Regenerate keeps the existing start-on-every-commit behavior.
        if (deferPhotoSave) {
          startGalleryUploads(photoRecordId, bucketUrl);
        } else if (!backgroundGalleryStarted) {
          backgroundGalleryStarted = true;
          startGalleryUploads(photoRecordId, bucketUrl);
        }

        if (saveCheckpoint.persistId && abandonedCreditWasConsumed(saveCheckpoint.persistId)) {
          saveCheckpoint.progress.creditConsumed = true;
        }
        if (shouldChargeAbandonedCredit(saveCheckpoint.progress) && saveCheckpoint.persistId) {
          try {
            const settled = await settleGenerationCredit({
              chargeId: saveCheckpoint.persistId,
              userId: event.userId,
              amount: creditCost,
              unlimitedCredits: eventHasUnlimitedCredits(event),
              eventId: event.id,
              progress: saveCheckpoint.progress,
              consumeCredit,
              logUnlimitedUsage: logBypassedEventCreditUsage,
            });
            saveCheckpoint.progress.creditConsumed = settled.creditConsumed;
            saveCheckpoint.progress.creditConsumeStarted = settled.creditConsumeStarted;
            if (!settled.creditConsumed) console.error('Failed to consume credit, but image was generated');
          } catch (creditErr) {
            console.error('Failed to consume credit, but image was generated', creditErr);
            saveCheckpoint.progress.creditConsumeStarted = false;
            await persistSaveCheckpoint();
            throw creditErr;
          }
          await persistSaveCheckpoint();
        }

        if (backgroundReservationId && !saveCheckpoint.progress.reservationFinished) {
          const reservationId = backgroundReservationId;
          reservationSettled = true;
          await finishEventCreditReservation(reservationId, true).catch(() => false);
          saveCheckpoint.progress.reservationFinished = true;
          await persistSaveCheckpoint();
        }

        try {
          await maybeSendLowCreditWarning({
            userId: event.userId,
            eventName: event.name,
            skip: eventHasUnlimitedCredits(event),
          });
        } catch (err) {
          console.error('Failed to check credits for warning:', err);
        }

        if (event.limitPhotosPerDevice && !backgroundDeviceUsageCounted) {
          try {
            const incResult = await incrementDeviceUsage(event.id);
            backgroundDeviceUsageCounted = true;
            if (isCurrentPhoto()) setDeviceLimitRemaining(incResult.remaining);
          } catch (err) {
            console.error('Failed to increment device usage:', err);
          }
        }

        const savedShareUrl = guestShareUrl || shareableLocalUrl || shareUrlRef.current;
        if (savedShareUrl) {
          saveCheckpoint.progress.shareUrl = savedShareUrl;
        }
        if (savedShareUrl && imageId) {
          if (!(saveCheckpoint.persistId && abandonedUsageStillPending({
            id: saveCheckpoint.persistId,
            progress: saveCheckpoint.progress,
            unlimitedCredits: eventHasUnlimitedCredits(event),
          }))) {
            saveCheckpoint.progress.saveCompleted = true;
          }
          await persistSaveCheckpoint();
          return { shareUrl: savedShareUrl, generatedImageId: imageId, photoRecordId };
        }
        return null;
      };

      const startGalleryUploads = (photoRecordId: string | null, bucketUrl: string) => {
        const backgroundPromises: Promise<any>[] = [];
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

        if (event.smugmugGalleryKey) {
          const genExt = isStickerMode ? 'png' : 'jpg';
          const fileName = `${event.name}-${selectedPrompt.name}-generated-${timestamp}.${genExt}`;
          backgroundPromises.push(
            (async () => {
              const compressedImage = await compressForUpload(finalComposite, 1920, 0.85, isStickerMode);
              return uploadToSmugMug(
                event.smugmugGalleryKey,
                compressedImage,
                fileName,
                import.meta.env.VITE_SUPABASE_ANON_KEY,
                photoRecordId
              );
            })()
              .then((result) => {
                console.log('✅ Uploaded generated to SmugMug:', result.imageUrl);
                // Keep branded guest links (and private-sharing storage copies). Only a
                // public event whose branded code could not be read may still upgrade a
                // raw storage URL to SmugMug. Never share a non-https URL.
                if (
                  isCurrentPhoto() &&
                  shouldReplaceShareUrlWithSmugmug(localShareUrlRef.current, result.imageUrl, event)
                ) {
                  setShareUrl(result.imageUrl);
                  localShareUrlRef.current = result.imageUrl;
                }
                // The smugmug-api function saves smugmug_url on the photo row (service role).
              })
              .catch((smugmugErr) => {
                console.error('SmugMug upload failed for generated:', smugmugErr);
                // Sharing keeps the locally archived overlaid copy; no clean fallback.
              })
          );
        }

        if (event.uploadOriginalsToGallery && event.smugmugGalleryKey) {
          const originalFileName = `${event.name}-${selectedPrompt.name}-original-${timestamp}.jpg`;
          backgroundPromises.push(
            (async () => {
              const compressedOriginal = await compressForUpload(capturedImage);
              return uploadToSmugMug(
                event.smugmugGalleryKey,
                compressedOriginal,
                originalFileName,
                import.meta.env.VITE_SUPABASE_ANON_KEY
              );
            })()
              .then((originalResult) => {
                console.log('✅ Uploaded original to SmugMug:', originalResult.imageUrl);
              })
              .catch((smugmugOrigErr) => {
                console.error('SmugMug upload failed for original:', smugmugOrigErr);
              })
          );
        }

        if (userSettings?.dropboxEnabled && userSettings?.dropboxAccessToken) {
          backgroundPromises.push(
            uploadImageToDropbox({
              userId: event.userId,
              eventId: event.id,
              eventName: event.name,
              imageBase64: finalComposite,
              imageType: 'generated',
              promptName: selectedPrompt.name,
              ...(isStickerMode && finalComposite.startsWith('data:image/png') ? { fileExtension: 'png' as const } : {}),
            })
              .then((dropboxUrl) => {
                console.log('✅ Uploaded generated to Dropbox:', dropboxUrl);
              })
              .catch((dropboxErr) => {
                console.error('Dropbox upload failed for generated:', dropboxErr);
              })
          );

          backgroundPromises.push(
            uploadImageToDropbox({
              userId: event.userId,
              eventId: event.id,
              eventName: event.name,
              imageBase64: capturedImage,
              imageType: 'original',
              promptName: selectedPrompt.name,
            })
              .then((dropboxOrigUrl) => {
                console.log('✅ Uploaded original to Dropbox:', dropboxOrigUrl);
              })
              .catch((dropboxErr) => {
                console.error('Dropbox upload failed for original:', dropboxErr);
              })
          );
        }

        if (backgroundPromises.length > 0) {
          console.log(`📤 ${backgroundPromises.length} background upload(s) continuing...`);
          Promise.allSettled(backgroundPromises).then((results) => {
            const succeeded = results.filter(r => r.status === 'fulfilled').length;
            const failed = results.filter(r => r.status === 'rejected').length;
            console.log(`✅ Background uploads complete: ${succeeded} succeeded, ${failed} failed`);
          });
        }
      };

      const runSavePhotoInBackground = () => savePhotoInBackground().catch(async (saveErr) => {
        // The image already returned, so keep the event reservation consumed.
        console.error('Background photo save failed:', saveErr);
        if (backgroundReservationId && !reservationSettled) {
          reservationSettled = true;
          await finishEventCreditReservation(backgroundReservationId, true).catch(() => false);
        }
        if (isCurrentPhoto()) setErrorMsg(t('kiosk.photoSaveFailed'));
        return null;
      });

      if (deferPhotoSave) {
        if (isCurrentGeneration()) {
          if (isRegenerate && (abandonedPendingSaveRef.current || previousPendingSaveRef.current)) {
            const previous = abandonedPendingSaveRef.current || previousPendingSaveRef.current;
            previousPendingSaveRef.current = null;
            // Save already started on the Regenerate tap. Only start it here if
            // that first attempt never ran. A keep-save or an already saved
            // photo must not run the pipeline again or settle the credit twice.
            if (previous && shouldSaveAbandonedRegeneratePhoto({
              allowGuestRegenerate: event.allowGuestRegenerate,
              hasPendingSave: true,
              committing: previous.committing,
              saved: previous.saved,
            })) {
              const epochAtAbandonedSave = previousAbandonedEpochRef.current ?? deliveryEpochRef.current;
              void saveAbandonedPendingPhoto(previous, epochAtAbandonedSave);
            }
          }
          pendingSaveRef.current = {
            run: createJoinablePhotoSave(runSavePhotoInBackground).run,
            reservationId: backgroundReservationId,
            creditCost,
            checkpoint: saveCheckpoint,
            persistId: saveCheckpoint.persistId || abandonedRegenerateRecordId(event.id),
            abandonedImage: finalComposite,
            abandonedCapturedImage: capturedImage,
            abandonedPromptId: selectedPrompt?.id ?? null,
            abandonedPromptName: selectedPrompt?.name ?? null,
          };
          saveCheckpoint.persistId = pendingSaveRef.current.persistId;
          // Keep a durable copy as soon as the deferred photo is shown, so a
          // later Regenerate tap does not depend on a pagehide rewrite.
          void persistCurrentAbandonedPhoto(pendingSaveRef.current, { keepOnReload: false });
          deferredSaveStatusRef.current = 'pending';
          setDeferredSaveStatus('pending');
        } else if (backgroundReservationId && !reservationSettled) {
          reservationSettled = true;
          void finishEventCreditReservation(backgroundReservationId, true).catch(() => false);
        }
      } else {
        void holdBackgroundPhotoSave(sendEpoch, () => savePhotoInBackground().catch(async (saveErr) => {
          // The image already returned, so keep the event reservation consumed.
          console.error('Background photo save failed:', saveErr);
          if (backgroundReservationId && !reservationSettled) {
            reservationSettled = true;
            await finishEventCreditReservation(backgroundReservationId, true).catch(() => false);
          }
          return null;
        }));
      }
    } catch (err: any) {
      if (eventCreditReservationId) {
        const reservationId = eventCreditReservationId;
        eventCreditReservationId = null;
        await finishEventCreditReservation(reservationId, false).catch(() => false);
      }
      if (deliveryEpochRef.current === sendEpoch) {
        setErrorMsg(err.message || "AI Generation Failed");
        if (!isRegenerate) {
          smsQueuedRef.current = false;
          emailQueuedRef.current = false;
          setSmsQueued(false);
          setEmailQueued(false);
        }
        if (isRegenerate) restoreAfterFailedRegenerate(); else setView('review');
      }
    }
  };

  // --- REGULAR PHOTO (no AI, no credits) ---
  // Takes the camera photo, adds the event overlay, shows it, then saves it the same way an AI photo is
  // saved: event-photos storage, the event_photos row, the generated_images record (for SMS, email and
  // print) and the SmugMug/Dropbox gallery uploads.
  const handleRegularPhoto = async () => {
    if (!capturedImage) return;
    setView('processing');
    setErrorMsg('');
    clearSendFlags();
    const sendEpoch = deliveryEpochRef.current;
    const isCurrentPhoto = () => deliveryEpochRef.current === sendEpoch;

    let cleanImage: string;
    try {
      cleanImage = capturedImageBlob ? await blobToDataUrl(capturedImageBlob) : await convertImageUrlToBase64(capturedImage);
    } catch (readErr) {
      console.error('Regular Photo: could not read the captured photo:', readErr);
      setErrorMsg(t('kiosk.regularPhotoFailed'));
      setView('review');
      return;
    }

    let finalComposite = cleanImage;
    const overlayUrl = regularPhotoOverlayUrl(event);
    if (overlayUrl) {
      setUploadProgress(t('kiosk.applyingFinishingTouches'));
      let overlayApplied = false;
      for (let attempt = 1; attempt <= 3 && !overlayApplied; attempt += 1) {
        try {
          const overlaySrc = await overlayCacheRef.current!.ensure(overlayUrl);
          finalComposite = await applyOverlayToImage(cleanImage, overlaySrc);
          overlayApplied = true;
        } catch (overlayErr) {
          console.error(`Regular Photo: failed to apply overlay (attempt ${attempt}/3):`, overlayErr);
          if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
        }
      }
      if (!overlayApplied) console.error('Regular Photo: overlay could not be applied after 3 attempts; continuing without it.');
    }

    const isPrivateMode = event.privateSharingMode === true;
    const shouldSkipClean = isPrivateMode && event.skipCleanVersion === true;
    const retentionDays = event.photoRetentionDays ?? 30;
    const printSettings = readEventPrintSettings(event);
    const autoPrint = shouldAutoPrint(printSettings);
    const recordPromptId = recordPromptIdForRegularPhoto(event.prompts);
    const fileLabel = REGULAR_PHOTO_FILE_LABEL;

    setFinalImage(finalComposite);
    setUploadProgress('');
    copiesSentRef.current = 0;
    setCopiesSent(0);
    setPrintCopies(1);
    setPrintFeedback(autoPrint ? 'sending' : 'idle');
    setPrintFeedbackText('');
    setDeliveryCountdown(sharingTimeout);
    setPhotoDownloaded(false);
    setQrOpened(false);
    if (!shouldHoldProcessingForQueueInput({
      phoneTyped: phoneNumberRef.current,
      emailTyped: emailAddressRef.current,
      inputFocused: queueInputFocusedRef.current,
      smsQueued: smsQueuedRef.current,
      emailQueued: emailQueuedRef.current,
      msSinceLastInputActivity: Date.now() - queueActivityAtRef.current,
    })) {
      setView('result');
    }

    // Retry reuses anything that already landed, so a second save does not upload or insert again.
    const regularSaveProgress = {
      bucketUrl: '',
      bucketPath: '',
      overlayUrl: '',
      overlayPath: '',
      originalUrl: '',
      originalPath: '',
      photoRecordId: null as string | null,
      generatedImageId: null as string | null,
      printableUrl: null as string | null,
      compositedHttpsUrl: null as string | null,
      galleryStarted: false,
      autoPrintStarted: false,
      deviceUsageCounted: false,
    };

    const saveRegularPhotoInBackground = async () => {
      let bucketUrl = regularSaveProgress.bucketUrl || cleanImage;
      let bucketPath = regularSaveProgress.bucketPath;
      let photoRecordId: string | null = regularSaveProgress.photoRecordId;
      let compositedHttpsUrl: string | null = regularSaveProgress.compositedHttpsUrl;
      const compositeDiffers = finalComposite !== cleanImage;
      // Same rule as AI photos: skip-clean still stores the final photo when no overlay was applied.
      const archivePlan = photoArchiveUploadPlan({ shouldSkipClean, compositeDiffers });
      let overlayPath = regularSaveProgress.overlayPath;
      let overlayStoredUrl = regularSaveProgress.overlayUrl || (compositeDiffers ? finalComposite : bucketUrl);
      let originalPath = regularSaveProgress.originalPath;
      let originalUrl = regularSaveProgress.originalUrl;

      if (archivePlan.uploadClean && !regularSaveProgress.bucketPath) {
        const bucketResult = await retryAsync(() => uploadGeneratedPhoto(cleanImage, event.id), {
          isSuccess: (r) => !r.error,
          onRetry: (n, why) => console.warn(`Regular photo upload failed (attempt ${n}), retrying:`, why),
        });
        if (bucketResult.error) {
          console.error('Regular Photo bucket upload failed, falling back to base64:', bucketResult.error);
        } else {
          bucketUrl = bucketResult.url;
          bucketPath = bucketResult.path;
          regularSaveProgress.bucketUrl = bucketUrl;
          regularSaveProgress.bucketPath = bucketPath;
          if (!compositeDiffers) {
            overlayStoredUrl = bucketUrl;
            overlayPath = bucketPath;
            regularSaveProgress.overlayUrl = overlayStoredUrl;
            regularSaveProgress.overlayPath = overlayPath;
          }
        }
      }

      if (archivePlan.uploadFinal && !regularSaveProgress.overlayPath) {
        const overlayResult = await retryAsync(() => uploadGeneratedPhoto(finalComposite, event.id), {
          isSuccess: (r) => !r.error,
          onRetry: (n, why) => console.warn(`Regular photo overlay upload failed (attempt ${n}), retrying:`, why),
        });
        if (overlayResult.error) {
          console.error('Regular Photo overlay upload failed, falling back to base64:', overlayResult.error);
        } else {
          overlayStoredUrl = overlayResult.url;
          overlayPath = overlayResult.path;
          compositedHttpsUrl = overlayResult.url;
          regularSaveProgress.overlayUrl = overlayStoredUrl;
          regularSaveProgress.overlayPath = overlayPath;
          regularSaveProgress.compositedHttpsUrl = compositedHttpsUrl;
          if (archivePlan.finalSharesCleanObject) {
            // No separate clean copy: this single stored object is also the main photo.
            bucketUrl = overlayResult.url;
            bucketPath = overlayResult.path;
            regularSaveProgress.bucketUrl = bucketUrl;
            regularSaveProgress.bucketPath = bucketPath;
          }
        }
      }

      const originalPlan = regularPhotoOriginalArchive({
        shouldSkipClean,
        cleanPath: bucketPath,
        cleanUrl: bucketUrl,
      });
      if (originalPlan.reuse) {
        // The clean Regular Photo file is already the camera original — do not upload it twice.
        originalPath = originalPlan.path;
        originalUrl = originalPlan.url;
        regularSaveProgress.originalPath = originalPath;
        regularSaveProgress.originalUrl = originalUrl;
      } else if (!regularSaveProgress.originalUrl) {
        try {
          const originalSource = capturedImageBlob || capturedImage;
          if (!originalSource) {
            console.warn('Regular Photo original archive skipped: no captured photo');
          } else {
            const originalResult = await uploadOriginalPhoto(originalSource, event.id);
            if (originalResult.error) {
              console.warn('Regular Photo original archive upload failed:', originalResult.error);
            } else {
              originalUrl = originalResult.url;
              originalPath = originalResult.path;
              regularSaveProgress.originalUrl = originalUrl;
              regularSaveProgress.originalPath = originalPath;
            }
          }
        } catch (originalErr) {
          console.warn('Regular Photo original could not be archived:', originalErr);
        }
      }

      if (!eventPhotoInsertReady({
        uploadFinal: archivePlan.uploadFinal,
        overlayPath,
        overlayUrl: overlayStoredUrl,
      })) {
        console.error('Regular Photo overlay is not stored yet; skipping the event_photos insert so a retry can attach the frame');
        return;
      }

      if (!photoRecordId) photoRecordId = await retryAsync(() => saveEventPhotoRecord(
        event.id,
        recordPromptId as string,
        shouldSkipClean ? overlayPath : bucketPath,
        shouldSkipClean ? overlayStoredUrl : bucketUrl,
        null,
        {
          overlayStoragePath: overlayPath || null,
          overlayPublicUrl: overlayStoredUrl || null,
          originalStoragePath: originalPath || null,
          originalPublicUrl: originalUrl || null,
        },
        retentionDays
      ), { isSuccess: (id) => !!id });
      if (photoRecordId) regularSaveProgress.photoRecordId = photoRecordId;
      if (isCurrentPhoto()) setBucketPhotoId(photoRecordId);

      const localShareUrl = overlayStoredUrl || bucketUrl;
      const shareableLocalUrl = localShareUrl.startsWith('https') ? localShareUrl : null;
      // Every event (public and private sharing): guests get
      // photo.funframephoto.com/<code>/<prettyFilename>.
      let guestShareUrl = shareableLocalUrl;
      if (shareableLocalUrl && photoRecordId && shouldUseBrandedShareLink(event)) {
        const shareMeta = await fetchEventPhotoShareMeta(photoRecordId, { publicClient: true });
        const brandedUrl = buildBrandedShareUrl(shareMeta.shareCode, undefined, {
          eventName: event.name,
          photoSeq: shareMeta.photoSeq,
        });
        if (brandedUrl) guestShareUrl = brandedUrl;
      }
      if (isCurrentPhoto()) {
        setGeneratedImageUrl(localShareUrl);
        if (guestShareUrl) {
          setShareUrl(guestShareUrl);
          localShareUrlRef.current = guestShareUrl;
          shareUrlRef.current = guestShareUrl;
        }
      }

      let printableUrl: string | null = regularSaveProgress.printableUrl;
      if (printSettings.printEnabled && !printableUrl) {
        try {
          printableUrl = await retryAsync(() => resolvePrintableImageUrl({
            printEnabled: true,
            overlayApplied: !!overlayUrl && compositeDiffers,
            compositedImage: finalComposite,
            existingHttpsUrl: compositedHttpsUrl,
            cleanHttpsUrl: bucketUrl,
            eventId: event.id,
            cardSheet: false,
            cardSheetMedia: printSettings.cardSheetMedia,
          }), { isSuccess: (url) => !!url });
        } catch (printPrepErr) {
          console.error('Regular Photo: could not prepare the photo for printing:', printPrepErr);
        }
        if (printableUrl) regularSaveProgress.printableUrl = printableUrl;
      }

      // The record SMS, email and print use. It needs a prompt assigned to the event (see lib/regularPhoto.ts).
      // With no prompt on the event, the record is saved without one, which works once the staged SQL is applied.
      let imageId: string | null = regularSaveProgress.generatedImageId;
      if (!imageId) {
        try {
          imageId = await retryAsync(() => saveGeneratedImage(
            event.id,
            recordPromptId,
            null,
            printSettings.printEnabled ? printableUrl : null,
            null,
            'completed'
          ), {
            onRetry: (n, why) => console.warn(`Saving the regular photo record failed (attempt ${n}), retrying:`, why),
          });
        } catch (recordErr) {
          console.error('Regular photo record could not be saved after retries:', recordErr);
        }
      }
      if (imageId) regularSaveProgress.generatedImageId = imageId;

      if (!imageId) {
        if (isCurrentPhoto()) {
          if (autoPrint) {
            setPrintFeedback('error');
            setPrintFeedbackText(t('kiosk.printNotReady'));
          }
        }
      } else if (isCurrentPhoto()) {
        setGeneratedImageId(imageId);
        generatedImageIdRef.current = imageId;
        if (autoPrint && printableUrl) {
          if (!regularSaveProgress.autoPrintStarted) {
            regularSaveProgress.autoPrintStarted = true;
            void handlePrintRef.current(1, imageId);
          }
        } else if (autoPrint && !printableUrl) {
          setPrintFeedback('error');
          setPrintFeedbackText(t('kiosk.printNotReady'));
        }
      }

      // Gallery uploads, same as AI photos. No credits are reserved or used.
      // A retry must not upload the same photo to the gallery again.
      const backgroundPromises: Promise<any>[] = [];
      const startGallery = !regularSaveProgress.galleryStarted;
      if (startGallery) regularSaveProgress.galleryStarted = true;
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      if (startGallery && event.smugmugGalleryKey) {
        backgroundPromises.push(
          (async () => {
            const compressedImage = await compressForUpload(finalComposite, 1920, 0.85, false);
            return uploadToSmugMug(
              (event.smugmugGalleryKey as string),
              compressedImage,
              `${event.name}-${fileLabel}-generated-${timestamp}.jpg`,
              (import.meta as unknown as { env: Record<string, string> }).env.VITE_SUPABASE_ANON_KEY,
              photoRecordId
            );
          })()
            .then((result) => {
              if (
                isCurrentPhoto() &&
                shouldReplaceShareUrlWithSmugmug(localShareUrlRef.current, result.imageUrl, event)
              ) {
                setShareUrl(result.imageUrl);
                localShareUrlRef.current = result.imageUrl;
              }
            })
            .catch((smugmugErr) => console.error('SmugMug upload failed for regular photo:', smugmugErr))
        );
      }
      if (startGallery && event.uploadOriginalsToGallery && event.smugmugGalleryKey) {
        backgroundPromises.push(
          (async () => {
            const compressedOriginal = await compressForUpload(capturedImage);
            return uploadToSmugMug(
              (event.smugmugGalleryKey as string),
              compressedOriginal,
              `${event.name}-${fileLabel}-original-${timestamp}.jpg`,
              (import.meta as unknown as { env: Record<string, string> }).env.VITE_SUPABASE_ANON_KEY
            );
          })().catch((err) => console.error('SmugMug upload failed for regular photo original:', err))
        );
      }
      if (startGallery && userSettings?.dropboxEnabled && userSettings?.dropboxAccessToken) {
        backgroundPromises.push(
          uploadImageToDropbox({
            userId: event.userId as string,
            eventId: event.id,
            eventName: event.name,
            imageBase64: finalComposite,
            imageType: 'generated',
            promptName: fileLabel,
          }).catch((err) => console.error('Dropbox upload failed for regular photo:', err))
        );
        backgroundPromises.push(
          uploadImageToDropbox({
            userId: event.userId as string,
            eventId: event.id,
            eventName: event.name,
            imageBase64: capturedImage,
            imageType: 'original',
            promptName: fileLabel,
          }).catch((err) => console.error('Dropbox upload failed for regular photo original:', err))
        );
      }
      if (backgroundPromises.length > 0) void Promise.allSettled(backgroundPromises);

      if (event.limitPhotosPerDevice && !regularSaveProgress.deviceUsageCounted) {
        try {
          const incResult = await incrementDeviceUsage(event.id);
          regularSaveProgress.deviceUsageCounted = true;
          if (isCurrentPhoto()) setDeviceLimitRemaining(incResult.remaining);
        } catch (err) {
          console.error('Failed to increment device usage:', err);
        }
      }
    };

    void holdBackgroundPhotoSave(sendEpoch, () => saveRegularPhotoInBackground().catch((saveErr) => {
      console.error('Regular Photo background save failed:', saveErr);
      return null;
    }));
  };

  // Guest Regenerate: a failed regeneration keeps the photo the guest already has and returns to it.
  const restoreAfterFailedRegenerate = () => {
    regenerateRunRef.current = false;
    const prev = previousResultRef.current;
    previousResultRef.current = null;
    restoredAbandonedPhotoRef.current = true;
    const previousPending = previousPendingSaveRef.current || abandonedPendingSaveRef.current;
    if (previousPending) {
      pendingSaveRef.current = previousPending;
      previousPendingSaveRef.current = null;
      previousAbandonedEpochRef.current = null;
      if (previousPending.saved && previousPending.savedIds) {
        setDeferredStatus('committed');
      } else if (shouldDeferPhotoSave(event.allowGuestRegenerate) && !prev?.shareUrl) {
        setDeferredStatus('pending');
      }
    }
    const savedAbandoned = abandonedSaveResultRef.current || previousPending?.savedIds || null;
    if (prev) {
      setFinalImage(prev.finalImage);
      setGeneratedImageUrl(prev.generatedImageUrl);
      setGeneratedImageId(savedAbandoned?.generatedImageId || prev.generatedImageId);
      setShareUrl(savedAbandoned?.shareUrl || prev.shareUrl);
      localShareUrlRef.current = savedAbandoned?.shareUrl || prev.shareUrl;
      shareUrlRef.current = savedAbandoned?.shareUrl || prev.shareUrl;
      generatedImageIdRef.current = savedAbandoned?.generatedImageId || prev.generatedImageId;
      setBucketPhotoId(savedAbandoned?.photoRecordId || prev.bucketPhotoId);
      bucketPhotoIdRef.current = savedAbandoned?.photoRecordId || prev.bucketPhotoId;
    }
    setUploadProgress('');
    setDeliveryCountdown(sharingTimeout);
    setRegenerateInFlight(false);
    regenerateInFlightRef.current = false;
    setView('result');
  };

  const holdQueuedForApproval = shouldHoldQueuedSendForApproval(event.allowGuestRegenerate);
  const heldQueuedSend = hasHeldQueuedSend({
    allowGuestRegenerate: event.allowGuestRegenerate,
    smsQueued,
    emailQueued,
    smsSent,
    emailSent,
    phone: phoneNumber,
    email: emailAddress,
  });
  const guestSharedPhoto = guestHasSharedPhoto({
    smsSent,
    emailSent,
    whatsappSent,
    smsQueued,
    emailQueued,
    downloaded: photoDownloaded,
    printStarted: printFeedback === 'sending' || printFeedback === 'sent' || copiesSent > 0,
    qrOpened,
    queuedHeldForApproval: holdQueuedForApproval,
  });
  const guestRegenerateVisible = canShowGuestRegenerate({
    settings: event,
    view,
    regenerationsUsed,
    hasSourceImage: !!capturedImage,
    hasSelectedPrompt: !!selectedPrompt,
    shared: guestSharedPhoto || shouldHideRegenerateAfterCommit({
      allowGuestRegenerate: event.allowGuestRegenerate,
      status: deferredSaveStatus,
      shared: guestSharedPhoto,
    }),
  });
  const guestRegenerationsLeft = regenerationsLeft(event, regenerationsUsed);
  const approveAndSendVisible = canShowApproveAndSend({
    allowGuestRegenerate: event.allowGuestRegenerate,
    view,
    smsQueued,
    emailQueued,
    smsSent,
    emailSent,
    phone: phoneNumber,
    email: emailAddress,
    regenerateInFlight,
  });

  const handleGuestRegenerate = () => {
    if (regenerateInFlightRef.current || !guestRegenerateVisible) return;
    if (!canRegenerateDuringDeferredSave(deferredSaveStatusRef.current)) return;
    regenerateInFlightRef.current = true;
    setRegenerateInFlight(true);
    previousResultRef.current = {
      finalImage,
      generatedImageUrl,
      generatedImageId,
      shareUrl,
      bucketPhotoId,
    };
    previousPendingSaveRef.current = pendingSaveRef.current;
    previousAbandonedEpochRef.current = deliveryEpochRef.current;
    abandonedPendingSaveRef.current = pendingSaveRef.current;
    abandonedSaveResultRef.current = null;
    restoredAbandonedPhotoRef.current = false;
    const previous = pendingSaveRef.current;
    if (previous) {
      previous.abandonedImage = finalImage;
      previous.abandonedCapturedImage = capturedImage;
      previous.abandonedPromptId = selectedPrompt?.id ?? null;
      previous.abandonedPromptName = selectedPrompt?.name ?? null;
      previous.persistId = resolveAbandonedPersistId({
        eventId: event.id,
        pendingPersistId: previous.persistId,
        checkpointPersistId: previous.checkpoint?.persistId,
      });
      if (previous.checkpoint) previous.checkpoint.persistId = previous.persistId;
      // Synchronous keep flag: a reload during regeneration can recover the
      // copy stored when the photo was shown, even if IndexedDB is still writing.
      markAbandonedPhotoKeepOnReload(previous.persistId);
      if (!abandonedPendingSavesRef.current.includes(previous)) {
        abandonedPendingSavesRef.current.push(previous);
      }
    }
    setActiveSheet(null);
    setDeliveryCountdown(sharingTimeout);
    void (async () => {
      if (previous && shouldSaveAbandonedRegeneratePhoto({
        allowGuestRegenerate: event.allowGuestRegenerate,
        hasPendingSave: true,
        committing: previous.committing,
        saved: previous.saved,
      })) {
        await persistCurrentAbandonedPhoto(previous, { keepOnReload: true });
        void saveAbandonedPendingPhoto(previous, deliveryEpochRef.current);
      }
      try {
        await handleGenerate(true);
      } finally {
        regenerateInFlightRef.current = false;
        setRegenerateInFlight(false);
      }
    })();
  };

  const releaseHeldQueuedSend = () => {
    if (!heldQueuedSend && !smsQueuedRef.current && !emailQueuedRef.current) return;
    queuedSendReleasedRef.current = true;
    setQueuedSendReleased(true);
  };

  const handleApproveAndSend = async () => {
    const epochAtApprove = deliveryEpochRef.current;
    const saved = await commitPendingPhotoIfNeeded();
    if (deliveryEpochRef.current !== epochAtApprove) return;
    if (shouldDeferPhotoSave(event.allowGuestRegenerate) && !saved && !(shareUrlRef.current && generatedImageIdRef.current)) {
      setErrorMsg(t('kiosk.photoSaveFailed'));
      return;
    }
    maybeAutoPrintAfterCommit(saved);
    releaseHeldQueuedSend();
  };

  // --- SMS LOGIC ---
  const readShareQueue = (): ShareQueueState => ({
    epoch: deliveryEpochRef.current,
    smsQueued: smsQueuedRef.current,
    emailQueued: emailQueuedRef.current,
    printQueued: printQueuedRef.current,
    queuedSendEpoch: queuedSendEpochRef.current,
    printQueuedEpoch: printQueuedEpochRef.current,
  });

  const writeShareQueue = (next: ShareQueueState) => {
    smsQueuedRef.current = next.smsQueued;
    emailQueuedRef.current = next.emailQueued;
    printQueuedRef.current = next.printQueued;
    queuedSendEpochRef.current = next.queuedSendEpoch;
    printQueuedEpochRef.current = next.printQueuedEpoch;
    setSmsQueued(next.smsQueued);
    setEmailQueued(next.emailQueued);
    setPrintQueued(next.printQueued);
  };

  const queueShareSend = (channel: 'sms' | 'email') => {
    writeShareQueue(queueShareOnSession(readShareQueue(), channel));
    beginSending(channel);
    setErrorMsg('');
  };

  const handleSendSms = async () => {
    if (phoneNumber.length < 10) return;
    if (smsInFlightRef.current || smsQueuedRef.current) return;
    const epochAtSend = deliveryEpochRef.current;
    const saved = await commitPendingPhotoIfNeeded();
    if (!shareSessionStillCurrent(epochAtSend, deliveryEpochRef.current)) return;
    maybeAutoPrintAfterCommit(saved);
    const pageUrl = saved?.shareUrl || shareUrlRef.current || shareUrl;
    const imageId = saved?.generatedImageId || generatedImageIdRef.current || generatedImageId;
    if (shouldQueueShareSendUntilReady({ shareUrl: pageUrl, generatedImageId: imageId }) || !pageUrl || !imageId) {
      // Save still running, or Guest Regenerate commit has not finished. The queued-send
      // effect fires once the latest https link and image id are ready.
      if (shouldDeferPhotoSave(event.allowGuestRegenerate) && !saved && !photoSaveInFlightRef.current) {
        markPhotoSaveFailed();
      }
      const next = queueShareAfterAwait(readShareQueue(), epochAtSend, 'sms');
      if (!next.smsQueued) return;
      writeShareQueue(next);
      beginSending('sms');
      setErrorMsg('');
      return;
    }

    const phone = phoneNumber;
    if (!claimShareSend(autoSendStartedRef.current, `${imageId}:sms:${phone}`)) return;
    smsInFlightRef.current = true;
    smsQueuedRef.current = false;
    setSmsQueued(false);
    beginSending('sms');
    setErrorMsg('');
    try {
      const ok = await sendSms(phone, shareUrlRef.current || pageUrl, generatedImageIdRef.current || imageId, event.id);
      if (deliveryEpochRef.current !== epochAtSend) return;
      if (!ok) {
        autoSendStartedRef.current.delete(`${imageId}:sms:${phone}`);
        setErrorMsg(t('kiosk.smsFailed'));
        return;
      }
      setSmsSent(true);
      setSmsSentTo(phone);
      setDeliveryCountdown(sharingTimeout);
      setView('delivery');
    } catch (error) {
      console.error('SMS send failed:', error);
      if (deliveryEpochRef.current !== epochAtSend) return;
      autoSendStartedRef.current.delete(`${imageId}:sms:${phone}`);
      setErrorMsg(t('kiosk.smsFailed'));
    } finally {
      if (deliveryEpochRef.current === epochAtSend) {
        smsInFlightRef.current = false;
        endSending('sms');
      }
    }
  };

  const handleSendWhatsApp = async () => {
    const epochAtSend = deliveryEpochRef.current;
    const saved = await commitPendingPhotoIfNeeded();
    if (!shareSessionStillCurrent(epochAtSend, deliveryEpochRef.current)) return;
    maybeAutoPrintAfterCommit(saved);
    const pageUrl = saved?.shareUrl || shareUrlRef.current || shareUrl;
    if (!isShareableHttpsUrl(pageUrl)) return;

    const template = smsMessageOrDefault(event.smsMessage);
    const message = template
      .replace(/\{event_name\}/g, event.name)
      .replace(/\{image_url\}/g, pageUrl);
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
    setWhatsappSent(true);
    setDeliveryCountdown(sharingTimeout);
    setView('delivery');
  };

  const handleSendEmail = async () => {
    if (!isValidGuestEmail(emailAddress)) return;
    if (emailInFlightRef.current || emailQueuedRef.current) return;
    const epochAtSend = deliveryEpochRef.current;
    const saved = await commitPendingPhotoIfNeeded();
    if (!shareSessionStillCurrent(epochAtSend, deliveryEpochRef.current)) return;
    maybeAutoPrintAfterCommit(saved);
    const pageUrl = saved?.shareUrl || shareUrlRef.current || shareUrl;
    const imageId = saved?.generatedImageId || generatedImageIdRef.current || generatedImageId;
    if (shouldQueueShareSendUntilReady({ shareUrl: pageUrl, generatedImageId: imageId }) || !pageUrl || !imageId) {
      if (shouldDeferPhotoSave(event.allowGuestRegenerate) && !saved && !photoSaveInFlightRef.current) {
        markPhotoSaveFailed();
      }
      const next = queueShareAfterAwait(readShareQueue(), epochAtSend, 'email');
      if (!next.emailQueued) return;
      writeShareQueue(next);
      beginSending('email');
      setErrorMsg('');
      return;
    }

    const email = emailAddress.trim();
    if (!claimShareSend(autoSendStartedRef.current, `${imageId}:email:${email}`)) return;
    emailInFlightRef.current = true;
    emailQueuedRef.current = false;
    setEmailQueued(false);
    beginSending('email');
    setErrorMsg('');
    try {
      const ok = await sendEmail(emailAddress.trim(), shareUrlRef.current || pageUrl, generatedImageIdRef.current || imageId, event.id);
      if (deliveryEpochRef.current !== epochAtSend) return;
      if (!ok) {
        autoSendStartedRef.current.delete(`${imageId}:email:${email}`);
        setErrorMsg(t('kiosk.emailFailed'));
        return;
      }
      setEmailSent(true);
      setEmailSentTo(email);
      setDeliveryCountdown(sharingTimeout);
      setView('delivery');
    } catch (error) {
      console.error('Email send failed:', error);
      if (deliveryEpochRef.current !== epochAtSend) return;
      autoSendStartedRef.current.delete(`${imageId}:email:${email}`);
      setErrorMsg(t('kiosk.emailFailed'));
    } finally {
      if (deliveryEpochRef.current === epochAtSend) {
        emailInFlightRef.current = false;
        endSending('email');
      }
    }
  };

  const resetKiosk = () => {
    setView('attract');
    if (capturedImage && capturedImage.startsWith('blob:')) {
      URL.revokeObjectURL(capturedImage);
    }
    setCapturedImage(null);
    captureUploadRef.current = null;
    setFinalImage(null);
    setGeneratedImageUrl(null);
    setShareUrl(null);
    localShareUrlRef.current = null;
    setBucketPhotoId(null);
    setSelectedPrompt(null);
    setSelectedMode(null);
    setPhoneNumber('');
    setEmailAddress('');
    setErrorMsg('');
    setUploadProgress('');
    setGuestAnswers({});
    setCustomizeErrors({});
    clearSendFlags();
    setPrintCopies(1);
    setCopiesSent(0);
    copiesSentRef.current = 0;
    setPrintFeedback('idle');
    setPrintFeedbackText('');
    setShareInputFocused(false);
    setPhotoDownloaded(false);
    setRegenerationsUsed(0);
    setQrOpened(false);
    previousResultRef.current = null;
    regenerateRunRef.current = false;
    regenerateInFlightRef.current = false;
    setRegenerateInFlight(false);
    setQueuedSendReleased(false);
    queuedSendReleasedRef.current = false;
    pendingSharingTimeoutRef.current = false;
    pendingResetAfterHeldSendRef.current = false;
    pendingSaveRef.current = null;
    previousPendingSaveRef.current = null;
    previousAbandonedEpochRef.current = null;
    restoredAbandonedPhotoRef.current = false;
    commitPromiseRef.current = null;
    commitEpochRef.current = null;
    timeoutSaveInFlightRef.current = false;
    deferredSaveStatusRef.current = 'none';
    setDeferredSaveStatus('none');
    setQrSaving(false);
    shareUrlRef.current = null;
    generatedImageIdRef.current = null;
    bucketPhotoIdRef.current = null;
    backgroundPhotoSaveRef.current = null;
    photoSaveInFlightRef.current = false;
    pendingPrintCopiesRef.current = 1;
    stopCamera();
  };

  const handleSkipOrStartOver = () => {
    if (!shouldDiscardPendingOnStartOver({ regenerateInFlight: regenerateInFlightRef.current })) {
      // Regeneration is running: keep and finish saving the previous photo.
      const previous = abandonedPendingSaveRef.current || previousPendingSaveRef.current || pendingSaveRef.current;
      void (async () => {
        if (previous && shouldSaveAbandonedRegeneratePhoto({
          allowGuestRegenerate: event.allowGuestRegenerate,
          hasPendingSave: true,
          committing: previous.committing,
          saved: previous.saved,
        })) {
          markAbandonedPhotoKeepOnReload(previous.persistId || '');
          await persistCurrentAbandonedPhoto(previous, { keepOnReload: true });
          void saveAbandonedPendingPhoto(previous, previousAbandonedEpochRef.current ?? deliveryEpochRef.current);
        }
        deliveryEpochRef.current += 1;
        resetKiosk();
      })();
      return;
    }
    discardPendingPhoto();
    resetKiosk();
  };

  const finishSharingScreenTimeout = () => {
    pendingSharingTimeoutRef.current = false;
    pendingResetAfterHeldSendRef.current = false;
    timeoutSaveInFlightRef.current = false;
    if (event.hideSkipStartOver === true) {
      setView('thank-you');
    } else {
      resetKiosk();
    }
  };

  const handleSharingScreenTimeout = () => {
    const heldForApproval = hasHeldQueuedSend({
      allowGuestRegenerate: event.allowGuestRegenerate,
      smsQueued: smsQueuedRef.current,
      emailQueued: emailQueuedRef.current,
      phone: phoneNumberRef.current,
      email: emailAddressRef.current,
    });
    if (sharingSendHoldActive({
      smsQueued: smsQueuedRef.current,
      emailQueued: emailQueuedRef.current,
      smsSending: smsInFlightRef.current,
      emailSending: emailInFlightRef.current,
      printQueued: printQueuedRef.current,
      heldForApproval,
    })) {
      return;
    }
    if (shouldDeferTimeoutUntilRegenerateSettles({
      timeoutFired: true,
      regenerateInFlight: regenerateInFlightRef.current,
    })) {
      pendingSharingTimeoutRef.current = true;
      return;
    }

    const continueTimeout = () => {
      const held = hasHeldQueuedSend({
        allowGuestRegenerate: event.allowGuestRegenerate,
        smsQueued: smsQueuedRef.current,
        emailQueued: emailQueuedRef.current,
        phone: phoneNumberRef.current,
        email: emailAddressRef.current,
      });
      if (shouldDispatchHeldSendOnTimeout({
        allowGuestRegenerate: event.allowGuestRegenerate,
        hasHeldQueuedSend: held,
        regenerateInFlight: regenerateInFlightRef.current,
        sendInFlight: smsInFlightRef.current || emailInFlightRef.current,
        alreadyDispatched: queuedSendReleasedRef.current,
        timeoutFired: true,
      })) {
        pendingResetAfterHeldSendRef.current = true;
        queuedSendReleasedRef.current = true;
        setQueuedSendReleased(true);
        return;
      }

      if (queuedSendReleasedRef.current && (smsInFlightRef.current || emailInFlightRef.current || held)) {
        pendingResetAfterHeldSendRef.current = true;
        return;
      }

      finishSharingScreenTimeout();
    };

    if (
      shouldDeferPhotoSave(event.allowGuestRegenerate) &&
      (deferredSaveStatusRef.current === 'pending' || deferredSaveStatusRef.current === 'committing')
    ) {
      if (timeoutSaveInFlightRef.current) return;
      timeoutSaveInFlightRef.current = true;
      const epochAtTimeout = deliveryEpochRef.current;
      void (async () => {
        try {
          const outcome = await runDeferredTimeoutSave({
            save: () => commitPendingPhotoIfNeeded(),
            smsQueued: smsQueuedRef.current,
            emailQueued: emailQueuedRef.current,
            epochAtTimeout,
            currentEpoch: () => deliveryEpochRef.current,
          });
          if (outcome.stale || deliveryEpochRef.current !== epochAtTimeout) return;
          if (outcome.saved) {
            maybeAutoPrintAfterCommit(outcome.saved);
            continueTimeout();
            return;
          }
          photoSaveFailedRef.current = true;
          setPhotoSaveFailed(true);
          smsQueuedRef.current = false;
          emailQueuedRef.current = false;
          queuedSendEpochRef.current = null;
          setSmsQueued(false);
          setEmailQueued(false);
          setSmsSending(false);
          setEmailSending(false);
          if (outcome.droppedHeldSend) {
            console.warn('Held Guest Regenerate send dropped because the timeout save failed.');
          }
          finishSharingScreenTimeout();
        } finally {
          if (deliveryEpochRef.current === epochAtTimeout) {
            timeoutSaveInFlightRef.current = false;
          }
        }
      })();
      return;
    }

    continueTimeout();
  };

  const returnToSharing = () => {
    // Keep a queued destination: the queued-send effect still reads the typed
    // phone or email. In-flight sends already captured theirs, so clearing is safe.
    if (sendAnotherClearsContact({ queued: smsQueuedRef.current })) {
      phoneNumberRef.current = '';
      setPhoneNumber('');
    }
    if (sendAnotherClearsContact({ queued: emailQueuedRef.current })) {
      emailAddressRef.current = '';
      setEmailAddress('');
    }
    setSmsSent(false);
    setEmailSent(false);
    setWhatsappSent(false);
    setSmsSentTo('');
    setEmailSentTo('');
    setErrorMsg('');
    sendAnotherFocusRef.current = sendAnotherFocusChannel({
      smsSent,
      emailSent,
      smsAvailable: event.smsEnabled !== false,
      emailAvailable: !!event.emailEnabled,
    });
    setDeliveryCountdown(sharingTimeout);
    setView('result');
  };

  const restoreRecentPhoto = () => {
    const photo = recentPhotoRef.current;
    if (!canRestoreRecentPhoto(photo)) {
      setRecentPhoto(null);
      return;
    }
    setCapturedImage(null);
    captureUploadRef.current = null;
    setFinalImage(photo.finalImage);
    setGeneratedImageUrl(photo.generatedImageUrl);
    setShareUrl(photo.shareUrl);
    localShareUrlRef.current = photo.shareUrl;
    setGeneratedImageId(photo.generatedImageId);
    setBucketPhotoId(photo.bucketPhotoId);
    setSelectedPrompt(null);
    setSelectedMode(null);
    setPhoneNumber('');
    setEmailAddress('');
    setErrorMsg('');
    setUploadProgress('');
    setGuestAnswers({});
    setCustomizeErrors({});
    deliveryEpochRef.current += 1;
    autoSendStartedRef.current.clear();
    smsInFlightRef.current = false;
    emailInFlightRef.current = false;
    setSmsSending(false);
    setEmailSending(false);
    smsQueuedRef.current = false;
    emailQueuedRef.current = false;
    setSmsQueued(false);
    setEmailQueued(false);
    setQueuedSendReleased(false);
    queuedSendReleasedRef.current = false;
    setSmsSent(false);
    setEmailSent(false);
    setWhatsappSent(false);
    setSmsSentTo('');
    setEmailSentTo('');
    setPrintCopies(1);
    setCopiesSent(0);
    copiesSentRef.current = 0;
    setPrintFeedback('idle');
    setPrintFeedbackText('');
    setActiveSheet(null);
    setShareInputFocused(false);
    setPhotoDownloaded(false);
    setRegenerationsUsed(0);
    setQrOpened(false);
    setDeferredStatus('committed');
    setQrSaving(false);
    setDeliveryCountdown(sharingTimeout);
    setView('result');
  };

  const handleShareLastPhoto = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!canRestoreRecentPhoto(recentPhotoRef.current)) {
      setRecentPhoto(null);
      return;
    }
    // Open to guests: never prompt for the kiosk passcode.
    restoreRecentPhoto();
  };

  const handleDownload = async () => {
    const downloadUrl = finalImage || generatedImageUrl;
    if (!downloadUrl) return;
    const epochAtDownload = deliveryEpochRef.current;
    const markDownloaded = () => {
      if (deliveryEpochRef.current !== epochAtDownload) return;
      setPhotoDownloaded(true);
      bumpShareActivity();
    };

    // Guest Regenerate holds the photo in memory until a keep action. Download is a keep:
    // start the same save pipeline the other commit triggers use, but do not await it
    // before the iPhone share sheet — that call still needs this tap's user gesture.
    const downloadCommit = (
      shouldDeferPhotoSave(event.allowGuestRegenerate) &&
      (deferredSaveStatusRef.current === 'pending' || deferredSaveStatusRef.current === 'committing')
    ) ? commitPendingPhotoIfNeeded() : null;
    const finishDownloadCommit = async () => {
      if (!downloadCommit) return;
      const saved = await downloadCommit;
      if (deliveryEpochRef.current !== epochAtDownload) return;
      maybeAutoPrintAfterCommit(saved);
      if (!saved && !(shareUrlRef.current && generatedImageIdRef.current)) {
        setErrorMsg(t('kiosk.photoSaveFailed'));
      }
    };

    const ext = isStickerMode ? 'png' : 'jpg';
    let seqOrCode: number | string | null = null;
    if (bucketPhotoId) {
      const meta = await fetchEventPhotoShareMeta(bucketPhotoId, { publicClient: true });
      seqOrCode = meta.photoSeq ?? meta.shareCode;
    }
    const filename = buildPrettyPhotoFilename(event.name, seqOrCode, ext);

    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

    if (isMobile && navigator.share && navigator.canShare) {
      try {
        const response = await fetch(downloadUrl);
        const blob = await response.blob();
        const fileType = isStickerMode ? 'image/png' : 'image/jpeg';
        const file = new File([blob], filename, { type: fileType });

        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: 'My AI Photo',
            text: 'Check out my AI-generated photo!',
          });
          markDownloaded();
          await finishDownloadCommit();
          return;
        }
      } catch (error) {
        console.error('Web Share failed:', error);
      }
    }

    if (isMobile) {
      window.open(downloadUrl, '_blank');
      markDownloaded();
    } else {
      try {
        const response = await fetch(downloadUrl);
        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);

        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        window.URL.revokeObjectURL(url);
        markDownloaded();
      } catch (error) {
        console.error('Download failed:', error);
        window.open(downloadUrl, '_blank');
        markDownloaded();
      }
    }
    await finishDownloadCommit();
  };

  // Connection issue on the credit check: retry in the background with backoff (2s, 4s, 8s, 16s, then 30s).
  // Success returns to Tap to Start (the guest may have walked away); a guest tap retries right away.
  useEffect(() => {
    if (view !== 'credit-retry' || isCheckingCredits || !event.userId) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const creditCost = creditCostForResolution(event.imageResolution || globalSettings?.geminiResolution) * creditMultiplierForModes(event.enabledModes);
      const check = await checkCreditAvailability(event.userId, 'image', creditCost, { publicClient: true });
      if (cancelled) return;
      if (check.status === 'error') {
        setCreditRetryAttempt((a) => a + 1);
      } else {
        setView((current) => (current === 'credit-retry' ? (check.status === 'ok' ? 'attract' : 'no-credits') : current));
      }
    }, connectionRetryDelayMs(creditRetryAttempt));
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [view, creditRetryAttempt, isCheckingCredits, event.userId, event.imageResolution, globalSettings?.geminiResolution]);

  // OUT OF CREDITS re-checks every 30s and clears itself once credits are back.
  useEffect(() => {
    if (view !== 'no-credits' || !event.userId) return;
    let cancelled = false;
    let inFlight = false;
    const interval = setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      const creditCost = creditCostForResolution(event.imageResolution || globalSettings?.geminiResolution) * creditMultiplierForModes(event.enabledModes);
      const check = await checkCreditAvailability(event.userId, 'image', creditCost, { publicClient: true });
      inFlight = false;
      if (!cancelled && check.status === 'ok') {
        setView((current) => (current === 'no-credits' ? 'attract' : current));
      }
    }, NO_CREDITS_RECHECK_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [view, event.userId, event.imageResolution, globalSettings?.geminiResolution]);

  // Check event time status on mount and periodically
  useEffect(() => {
    const updateStatus = () => {
      const status = checkEventTimeStatus();
      setEventTimeStatus(status);
    };

    updateStatus();
    const interval = setInterval(updateStatus, 60000);

    return () => clearInterval(interval);
  }, [checkEventTimeStatus]);

  // Fetch user and global settings on mount
  useEffect(() => {
    const loadSettings = async () => {
      try {
        console.log('🔄 Loading settings for event:', event.id, 'userId:', event.userId);
        const [userSettingsData, globalSettingsData] = await withTimeout(
          Promise.all([
            getUserSettingsByUserId(event.userId, { publicClient: true }),
            getGlobalSettings(false, { publicClient: true })
          ]),
          15000,
          'Kiosk configuration timed out',
        );
        console.log('⚙️ Settings loaded:', {
          geminiEnabled: globalSettingsData.geminiEnabled,
          geminiModel: globalSettingsData.geminiModel,
          geminiResolution: globalSettingsData.geminiResolution,
        });
        setUserSettings(userSettingsData);
        setGlobalSettings(globalSettingsData);
        onLoaded?.();
      } catch (err) {
        console.error('❌ Failed to load settings:', err);
        setErrorMsg('Failed to load configuration. Please contact support.');
        onLoaded?.();
      }
    };
    loadSettings();
  }, [event.userId, onLoaded]);

  // If the kiosk reloads while a previous Guest Regenerate photo is still unsaved,
  // finish that save from the kept copy.
  useEffect(() => {
    let cancelled = false;
    const resume = async () => {
      try {
        await cleanupUnkeptAbandonedPhotos(event.id);
        const records = await loadAbandonedRegeneratePhotos(event.id);
        if (cancelled) return;
        for (const record of records) {
          const saved = await retryAbandonedPhotoSave(() => savePersistedAbandonedPhoto(record, {
            uploadGeneratedPhoto,
            uploadOriginalPhoto,
            findEventPhotoByStoragePath,
            saveEventPhotoRecord: (eventId, promptId, storagePath, publicUrl, retentionDays, archive) =>
              saveEventPhotoRecord(eventId, promptId, storagePath, publicUrl, null, {
                overlayStoragePath: storagePath,
                overlayPublicUrl: publicUrl,
                originalStoragePath: archive?.originalStoragePath ?? null,
                originalPublicUrl: archive?.originalPublicUrl ?? null,
              }, retentionDays),
            saveGeneratedImage: (eventId, promptId, generatedImageUrl) =>
              saveGeneratedImage(eventId, promptId, null, generatedImageUrl, null, 'completed'),
            uploadToSmugMug: event.smugmugGalleryKey
              ? (galleryKey, image, fileName, photoId) =>
                uploadToSmugMug(galleryKey, image, fileName, import.meta.env.VITE_SUPABASE_ANON_KEY, photoId)
              : undefined,
            uploadToDropbox: record.dropboxEnabled
              ? (input) => uploadImageToDropbox(input)
              : undefined,
            consumeCredit: (userId, amount, imageId) => consumeCredit(userId, amount, imageId),
            finishReservation: finishEventCreditReservation,
            logUnlimitedUsage: logBypassedEventCreditUsage,
            persistProgress: persistAbandonedRegeneratePhoto,
          }));
          if (saved?.shareUrl && saved.generatedImageId && abandonedUsageStillPending(record)) {
            await retryAbandonedPhotoSave(() => savePersistedAbandonedPhoto(record, {
              uploadGeneratedPhoto,
              uploadOriginalPhoto,
              findEventPhotoByStoragePath,
              saveEventPhotoRecord: (eventId, promptId, storagePath, publicUrl, retentionDays, archive) =>
                saveEventPhotoRecord(eventId, promptId, storagePath, publicUrl, null, {
                  overlayStoragePath: storagePath,
                  overlayPublicUrl: publicUrl,
                  originalStoragePath: archive?.originalStoragePath ?? null,
                  originalPublicUrl: archive?.originalPublicUrl ?? null,
                }, retentionDays),
              saveGeneratedImage: (eventId, promptId, generatedImageUrl) =>
                saveGeneratedImage(eventId, promptId, null, generatedImageUrl, null, 'completed'),
              consumeCredit: (userId, amount, imageId) => consumeCredit(userId, amount, imageId),
              finishReservation: finishEventCreditReservation,
              logUnlimitedUsage: logBypassedEventCreditUsage,
              persistProgress: persistAbandonedRegeneratePhoto,
            }));
          }
          if (saved?.shareUrl && saved.generatedImageId && !abandonedUsageStillPending(record)) {
            await clearAbandonedRegeneratePhoto(record.id);
          }
        }
        const pendingUsage = await loadAbandonedUsageRetryPhotos(event.id);
        for (const record of pendingUsage) {
          if (!abandonedUsageStillPending(record)) continue;
          const logged = await retryAbandonedUsageSettlement(record, {
            consumeCredit: (userId, amount, imageId) => consumeCredit(userId, amount, imageId),
            logUnlimitedUsage: logBypassedEventCreditUsage,
            persistProgress: async (next) => { await persistAbandonedPhotoDurably(next); },
          });
          if (!logged) continue;
          if (shouldClearAbandonedPhotoAfterUsageRetry(record)) {
            await clearAbandonedRegeneratePhoto(record.id);
          }
        }
      } catch (err) {
        console.warn('Could not resume the previous Guest Regenerate photo save:', err);
      }
    };
    void resume();
    return () => {
      cancelled = true;
    };
  }, [event.id, event.smugmugGalleryKey]);

  useEffect(() => {
    const keepAbandonedPhoto = () => {
      void (async () => {
        for (const pending of abandonedPendingSavesRef.current) {
          if (!pending.saved) {
            if (pending.persistId) markAbandonedPhotoKeepOnReload(pending.persistId);
            await persistCurrentAbandonedPhoto(pending, { keepOnReload: true });
          }
        }
      })();
    };
    // Re-write the snapshot taken when Regenerate was tapped, not the new try.
    window.addEventListener('pagehide', keepAbandonedPhoto);
    window.addEventListener('beforeunload', keepAbandonedPhoto);
    return () => {
      window.removeEventListener('pagehide', keepAbandonedPhoto);
      window.removeEventListener('beforeunload', keepAbandonedPhoto);
    };
  }, [event.id, finalImage, selectedPrompt, capturedImage]);

  // Handle cleanup on unmount
  useEffect(() => {
    return () => {
      stopCamera();
      exitFullscreen();
    };
  }, [stopCamera, exitFullscreen]);

  // Track fullscreen state changes
  useEffect(() => {
    const handleChange = () => {
      const isNowFullscreen = !!document.fullscreenElement;
      setIsFullscreen(isNowFullscreen);
      if (fullscreenEnabled && !isNowFullscreen && !showPasscodePrompt && !manualFullscreenExitRef.current) {
        if (intentionalExitRef.current) {
          intentionalExitRef.current = false;
          return;
        }
        if (shouldRequestKioskFullscreen(isStandaloneOrFullscreenDisplay())) {
          requestFullscreen();
        }
      }
    };
    document.addEventListener('fullscreenchange', handleChange);
    document.addEventListener('webkitfullscreenchange', handleChange as EventListener);
    return () => {
      document.removeEventListener('fullscreenchange', handleChange);
      document.removeEventListener('webkitfullscreenchange', handleChange as EventListener);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullscreenEnabled, hasPasscode, showPasscodePrompt]);

  // Auto-enter fullscreen on mount when enabled
  useEffect(() => {
    if (fullscreenEnabled && shouldRequestKioskFullscreen(isStandaloneOrFullscreenDisplay())) {
      requestFullscreen();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Start camera when entering camera view or when facingMode changes
  useEffect(() => {
    if (view !== 'camera') return;
    cameraEnteredAtRef.current = Date.now();
    takePhotoInFlightRef.current = false;
    setDropActive(false);
    dragDepthRef.current = 0;
    setUploadError('');
    startCamera();
  }, [view, facingMode, startCamera]);

  // Handle sharing/Sent countdown (a 0 timeout means "no timeout": the screen waits for Start Over).
  // Ticking is paused until the share link is ready so the timer cannot expire during "Preparing link…".
  // It also pauses while a guest is typing or a share sheet is open, and resets on those activities.
  useEffect(() => {
    if (!sharingCountdownShouldTick({
      view,
      sharingScreenTimeout: event.sharingScreenTimeout,
      shareUrl,
      inputFocused: shareInputFocused,
      sheetOpen: activeSheet !== null,
      downloaded: photoDownloaded,
      contactTyped: !heldQueuedSend && !!(phoneNumber.trim() || emailAddress.trim()),
      regenerateInFlight,
      deferredPending: countdownMayTickWithoutShareUrl({
        allowGuestRegenerate: event.allowGuestRegenerate,
        status: deferredSaveStatus,
      }),
      smsQueued,
      emailQueued,
      smsSending,
      emailSending,
      printQueued,
      heldForApproval: heldQueuedSend,
    })) return;
    const interval = setInterval(() => {
      setDeliveryCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          handleSharingScreenTimeout();
          return sharingTimeout;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [view, shareUrl, sharingTimeout, event.sharingScreenTimeout, event.hideSkipStartOver, shareInputFocused, activeSheet, photoDownloaded, phoneNumber, emailAddress, heldQueuedSend, regenerateInFlight, deferredSaveStatus, event.allowGuestRegenerate, smsQueued, emailQueued, smsSending, emailSending, printQueued]);

  // If the sharing timeout fired during regeneration, finish it once the new photo (or the failure) settles.
  useEffect(() => {
    if (regenerateInFlight) return;
    if (!pendingSharingTimeoutRef.current) return;
    pendingSharingTimeoutRef.current = false;
    handleSharingScreenTimeout();
  }, [regenerateInFlight, view, finalImage]);

  // Opening a share sheet counts as activity and gives the guest a fresh countdown when it closes.
  useEffect(() => {
    if (activeSheet) bumpShareActivity();
  }, [activeSheet, sharingTimeout]);

  // Auto-return from Thank You so hiding Start Over cannot leave the kiosk stuck.
  useEffect(() => {
    if (view !== 'thank-you') return;
    setThankYouCountdown(THANK_YOU_HOLD_SECONDS);
    const interval = setInterval(() => {
      setThankYouCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          resetKiosk();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [view]);

  // A print tap that landed before the photo record existed goes out once the id is ready.
  useEffect(() => {
    if (!printQueued) return;
    if (!queuedShareStillCurrent(printQueuedEpochRef.current, deliveryEpochRef.current)) {
      printQueuedRef.current = false;
      printQueuedEpochRef.current = null;
      setPrintQueued(false);
      return;
    }
    const id = generatedImageIdRef.current || generatedImageId;
    if (!queuedShareMayFire({
      queued: printQueued,
      queuedEpoch: printQueuedEpochRef.current,
      currentEpoch: deliveryEpochRef.current,
      ready: !!id,
    })) return;
    if (copiesSentRef.current > 0) {
      printQueuedRef.current = false;
      printQueuedEpochRef.current = null;
      setPrintQueued(false);
      return;
    }
    void handlePrintRef.current(pendingPrintCopiesRef.current, id);
  }, [printQueued, generatedImageId]);

  // Keep one in-memory last photo, replaced whenever a new shareable photo is ready.
  useEffect(() => {
    if (view !== 'result' && view !== 'delivery') return;
    const next = snapshotRecentKioskPhoto({
      finalImage,
      generatedImageUrl,
      shareUrl,
      generatedImageId,
      bucketPhotoId,
    });
    if (next) setRecentPhoto(next);
  }, [view, finalImage, generatedImageUrl, shareUrl, generatedImageId, bucketPhotoId]);

  // Drop the snapshot when its 5-minute window ends.
  useEffect(() => {
    if (!recentPhoto) return;
    const remaining = recentPhotoRemainingMs(recentPhoto);
    if (remaining <= 0) {
      setRecentPhoto(null);
      return;
    }
    const timer = setTimeout(() => setRecentPhoto(null), remaining);
    return () => clearTimeout(timer);
  }, [recentPhoto]);

  // Close any open share sheet when the screen changes (send finished, Send to Another, reset).
  useEffect(() => {
    setActiveSheet(null);
  }, [view]);

  // After Send to Another, put the cursor in the emptied phone or email field when it is on screen.
  useEffect(() => {
    if (view !== 'result') return;
    const channel = sendAnotherFocusRef.current;
    if (!channel) return;
    sendAnotherFocusRef.current = null;
    const input = channel === 'email' ? shareEmailInputRef.current : sharePhoneInputRef.current;
    if (!input) return;
    input.focus();
    setShareInputFocused(true);
  }, [view]);

  // Preload prompt images for faster display
  useEffect(() => {
    if (event.prompts && event.prompts.length > 0) {
      event.prompts.forEach(prompt => {
        const img = new Image();
        img.src = prompt.previewImage;
      });
    }
  }, [event.prompts]);

  // Load prompt translations for the kiosk language
  useEffect(() => {
    const loadTranslations = async () => {
      if (!event.prompts || event.prompts.length === 0) return;
      try {
        const promptIds = event.prompts.map(p => p.id).filter(Boolean);
        if (promptIds.length === 0) return;
        const batch = await getPromptTranslationsBatch(promptIds, { publicClient: true });
        const map: Record<string, { name: string; description: string }> = {};
        for (const [, trans] of Object.entries(batch)) {
          for (const t of trans) {
            if (t.languageCode === kioskLanguage) {
              map[t.promptId] = { name: t.name, description: t.description || '' };
            }
          }
        }
        setPromptTranslationsMap(map);
      } catch (err) {
        console.warn('Failed to load prompt translations:', err);
      }
    };
    loadTranslations();
  }, [event.prompts, kioskLanguage]);

  // Load kiosk text overrides for the kiosk language
  useEffect(() => {
    const loadOverrides = async () => {
      if (!event.id) {
        setKioskTextOverrides({});
        return;
      }
      try {
        const overrides = await getKioskTextOverrides(event.id, { publicClient: true });
        const map: Record<string, string> = {};
        for (const o of overrides) {
          if (o.languageCode === kioskLanguage) {
            map[o.textKey] = o.textValue;
          }
        }
        setKioskTextOverrides(map);
      } catch (err) {
        console.warn('Failed to load kiosk text overrides:', err);
        setKioskTextOverrides({});
      }
    };
    loadOverrides();
  }, [event.id, kioskLanguage]);

  const t = useCallback((key: string, params?: Record<string, string | number>): string => {
    if (kioskTextOverrides[key]) {
      let value = kioskTextOverrides[key];
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          value = value.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
        }
      }
      return value;
    }
    return translateText(key, kioskLanguage, params);
  }, [kioskTextOverrides, kioskLanguage]);

  // Once the share link and image record exist, send every channel queued during processing
  // or tapped on the sharing screen before the save finished. Read the refs so a branded-link
  // swap that landed after this render is the URL that actually goes out.
  useEffect(() => {
    const pageUrl = shareUrlRef.current || shareUrl;
    const imageId = generatedImageIdRef.current || generatedImageId;
    const finishPendingTimeoutIfIdle = () => {
      if (!pendingResetAfterHeldSendRef.current) return;
      if (smsInFlightRef.current || emailInFlightRef.current) return;
      if (smsQueuedRef.current || emailQueuedRef.current) return;
      finishSharingScreenTimeout();
    };
    if ((smsQueued || emailQueued) && !queuedShareStillCurrent(queuedSendEpochRef.current, deliveryEpochRef.current)) {
      smsQueuedRef.current = false;
      emailQueuedRef.current = false;
      queuedSendEpochRef.current = null;
      setSmsQueued(false);
      setEmailQueued(false);
      setSmsSending(false);
      setEmailSending(false);
      finishPendingTimeoutIfIdle();
      return;
    }
    if (!queuedShareMayFire({
      queued: smsQueued || emailQueued,
      queuedEpoch: queuedSendEpochRef.current,
      currentEpoch: deliveryEpochRef.current,
      ready: shareSendReady(pageUrl, imageId) && !!pageUrl && !!imageId,
    })) {
      // A walk-away timeout that already saved, or a save that failed, must not
      // leave the pending reset stuck behind this early return.
      if (photoSaveFailedRef.current) finishPendingTimeoutIfIdle();
      else if (!(smsQueued || emailQueued)) finishPendingTimeoutIfIdle();
      return;
    }
    if (view !== 'processing' && view !== 'result') return;
    if (shouldHoldQueuedSendForApproval(event.allowGuestRegenerate) && !queuedSendReleased) return;

    const epochAtSend = deliveryEpochRef.current;
    const jobs: Array<{ channel: 'sms' | 'email'; destination: string; run: () => Promise<boolean> }> = [];
    const wanted = queuedSendChannels({
      smsEnabled: event.smsEnabled !== false,
      emailEnabled: !!event.emailEnabled,
      smsQueued,
      emailQueued,
      phone: phoneNumber,
      email: emailAddress,
    });

    if (wanted.includes('sms') && !smsInFlightRef.current) {
      const phone = phoneNumber;
      const key = `${imageId}:sms:${phone}`;
      if (claimShareSend(autoSendStartedRef.current, key)) {
        jobs.push({
          channel: 'sms',
          destination: phone,
          run: () => sendSms(phone, shareUrlRef.current || pageUrl, generatedImageIdRef.current || imageId, event.id),
        });
      }
    }

    if (wanted.includes('email') && !emailInFlightRef.current) {
      const email = emailAddress.trim();
      const key = `${imageId}:email:${email}`;
      if (claimShareSend(autoSendStartedRef.current, key)) {
        jobs.push({
          channel: 'email',
          destination: email,
          run: () => sendEmail(email, shareUrlRef.current || pageUrl, generatedImageIdRef.current || imageId, event.id),
        });
      }
    }

    if (jobs.length === 0) {
      if (pendingResetAfterHeldSendRef.current && !smsInFlightRef.current && !emailInFlightRef.current) {
        finishSharingScreenTimeout();
      }
      return;
    }

    if (jobs.some((job) => job.channel === 'sms')) {
      smsInFlightRef.current = true;
      smsQueuedRef.current = false;
      setSmsQueued(false);
    }
    if (jobs.some((job) => job.channel === 'email')) {
      emailInFlightRef.current = true;
      emailQueuedRef.current = false;
      setEmailQueued(false);
    }
    jobs.forEach((job) => beginSending(job.channel));

    Promise.allSettled(jobs.map(async (job) => {
      try {
        const ok = await job.run();
        return { channel: job.channel, destination: job.destination, ok: ok === true };
      } catch (error) {
        console.error(`${job.channel} send failed:`, error);
        return { channel: job.channel, destination: job.destination, ok: false };
      }
    })).then((results) => {
      if (deliveryEpochRef.current !== epochAtSend) return;
      if (jobs.some((job) => job.channel === 'sms')) smsInFlightRef.current = false;
      if (jobs.some((job) => job.channel === 'email')) emailInFlightRef.current = false;

      jobs.forEach((job) => endSending(job.channel));

      const failures: string[] = [];
      let anySuccess = false;
      for (const result of results) {
        if (result.status !== 'fulfilled') {
          failures.push(t('kiosk.smsFailed'));
          continue;
        }
        const { channel, destination, ok } = result.value;
        if (ok) {
          anySuccess = true;
          if (channel === 'sms') {
            setSmsSent(true);
            setSmsSentTo(destination);
          } else {
            setEmailSent(true);
            setEmailSentTo(destination);
          }
        } else if (channel === 'sms') {
          autoSendStartedRef.current.delete(`${imageId}:sms:${destination}`);
          failures.push(t('kiosk.smsFailed'));
          if (shouldHoldQueuedSendForApproval(event.allowGuestRegenerate)) {
            writeShareQueue(queueShareOnSession(readShareQueue(), 'sms'));
          }
        } else {
          autoSendStartedRef.current.delete(`${imageId}:email:${destination}`);
          failures.push(t('kiosk.emailFailed'));
          if (shouldHoldQueuedSendForApproval(event.allowGuestRegenerate)) {
            writeShareQueue(queueShareOnSession(readShareQueue(), 'email'));
          }
        }
      }

      if (failures.length > 0) setErrorMsg(failures.join(' '));
      else if (anySuccess) setErrorMsg('');

      if (failures.length > 0 && shouldHoldQueuedSendForApproval(event.allowGuestRegenerate) && !pendingResetAfterHeldSendRef.current) {
        queuedSendReleasedRef.current = false;
        setQueuedSendReleased(false);
      }

      if (pendingResetAfterHeldSendRef.current) {
        finishSharingScreenTimeout();
        return;
      }

      if (anySuccess) {
        setDeliveryCountdown(sharingTimeout);
        setView('delivery');
      } else {
        setView((current) => (current === 'processing' ? 'result' : current));
      }
    });
  }, [smsQueued, emailQueued, shareUrl, generatedImageId, phoneNumber, emailAddress, view, event.id, event.smsEnabled, event.emailEnabled, event.allowGuestRegenerate, queuedSendReleased, sharingTimeout, t]);

  // If generation finished while the guest was entering a phone or email, stay on
  // processing until they send, clear the field, or have been idle for 60 seconds.
  useEffect(() => {
    if (view !== 'processing' || !finalImage) return;
    const msSince = Date.now() - queueActivityAtRef.current;
    if (shouldHoldProcessingForQueueInput({
      phoneTyped: phoneNumber,
      emailTyped: emailAddress,
      inputFocused: queueInputFocused,
      smsQueued,
      emailQueued,
      msSinceLastInputActivity: msSince,
    })) {
      const remaining = QUEUE_HOLD_IDLE_MS - msSince;
      const timer = setTimeout(() => {
        setDeliveryCountdown(sharingTimeout);
        setView((current) => (current === 'processing' ? 'result' : current));
      }, Math.max(0, remaining));
      return () => clearTimeout(timer);
    }
    setDeliveryCountdown(sharingTimeout);
    setView('result');
  }, [view, finalImage, phoneNumber, emailAddress, smsQueued, emailQueued, queueInputFocused, queueActivityAt, sharingTimeout]);

  const handlePrint = async (copies: number, imageId?: string) => {
    const settings = readEventPrintSettings(event);
    if (!settings.printEnabled) return;
    const epochAtPrint = deliveryEpochRef.current;
    let id = imageId || generatedImageIdRef.current || generatedImageId;
    if (!id && shouldDeferPhotoSave(event.allowGuestRegenerate)) {
      const saved = await commitPendingPhotoIfNeeded();
      if (!shareSessionStillCurrent(epochAtPrint, deliveryEpochRef.current)) return;
      id = saved?.generatedImageId || generatedImageIdRef.current;
    }
    if (!shareSessionStillCurrent(epochAtPrint, deliveryEpochRef.current)) return;
    if (!id) {
      // Save is still running: keep the tap and print once the record exists.
      if (!photoSaveFailedRef.current) {
        pendingPrintCopiesRef.current = copies;
        const next = queueShareAfterAwait(readShareQueue(), epochAtPrint, 'print');
        if (!next.printQueued) return;
        writeShareQueue(next);
        setPrintFeedback('sending');
        setPrintFeedbackText('');
        return;
      }
      setPrintFeedback('error');
      setPrintFeedbackText(t('kiosk.printNotReady'));
      return;
    }
    if (printQueuedRef.current) {
      printQueuedRef.current = false;
      printQueuedEpochRef.current = null;
      setPrintQueued(false);
    }

    const decision = printEnqueueDecision({
      printEnabled: true,
      maxCopies: settings.printMaxCopies,
      eventLimit: settings.printEventLimit,
      requested: copies,
      imageCopiesUsed: copiesSentRef.current,
      eventCopiesUsed: 0,
    });
    if (decision.ok === false) {
      const limitMessage = decision.reason === 'guest'
        ? t('kiosk.printGuestLimit')
        : decision.reason === 'event'
          ? t('kiosk.printEventLimit')
          : t('kiosk.printNotReady');
      setPrintFeedback('error');
      setPrintFeedbackText(limitMessage);
      return;
    }

    setPrintFeedback('sending');
    setPrintFeedbackText('');
    const result = await enqueuePrintJob({
      eventId: event.id,
      eventPasscode: event.passcode,
      generatedImageId: id,
      paperSize: settings.printPaperSize,
      cut: cutForPaperSize(settings.printPaperSize),
      copies: decision.copies,
    });
    if (deliveryEpochRef.current !== epochAtPrint) return;
    if (result.ok) {
      copiesSentRef.current += decision.copies;
      setCopiesSent(copiesSentRef.current);
      setPrintFeedback('sent');
      setPrintFeedbackText(t('kiosk.sentToPrinter'));
      return;
    }
    setPrintFeedback('error');
    setPrintFeedbackText(result.message || t('kiosk.printFailed'));
  };
  handlePrintRef.current = handlePrint;

  const renderPrintControls = () => {
    const settings = readEventPrintSettings(event);
    if (!settings.printEnabled) return null;
    const showButton = showGuestPrintButton(settings);
    // Auto-print events: once the first copy is sent, guests can still print more up to the per-photo cap.
    const autoPrintDone = shouldAutoPrint(settings) && copiesSent > 0;
    const allowGuestPrint = showButton || autoPrintDone;
    const guestBlocked = !canGuestPrintMore({ printEnabled: settings.printEnabled, printMaxCopies: settings.printMaxCopies, copiesSent });
    const remaining = Math.max(1, settings.printMaxCopies - copiesSent);
    const copiesToPrint = Math.min(Math.max(1, printCopies), remaining);
    return (
      <div className="space-y-2">
        {printFeedback === 'sent' && (
          <div className="w-full p-2 md:p-3 bg-green-100 border-2 border-green-300 rounded-lg text-green-800 text-center text-xs md:text-sm font-bold">
            {printFeedbackText || t('kiosk.sentToPrinter')}
          </div>
        )}
        {printFeedback === 'error' && printFeedbackText && (
          <div className="w-full p-2 md:p-3 bg-red-100 border-2 border-red-300 rounded-lg text-red-800 text-center text-xs md:text-sm">
            {printFeedbackText}
          </div>
        )}
        {allowGuestPrint && guestBlocked && printFeedback !== 'sending' && (
          <p className="text-center text-xs md:text-sm text-slate-600">{t('kiosk.printGuestLimit')}</p>
        )}
        {allowGuestPrint && !guestBlocked && (
          <>
            {remaining > 1 && (
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setPrintCopies((n) => Math.max(1, Math.min(n, remaining) - 1))}
                  className="h-11 w-11 rounded-full border-2 border-slate-300 text-slate-900 font-bold"
                  aria-label={t('kiosk.printFewer')}
                >
                  −
                </button>
                <span className="text-sm md:text-base font-bold text-slate-800">
                  {t('kiosk.printCopies', { count: copiesToPrint })}
                </span>
                <button
                  type="button"
                  onClick={() => setPrintCopies((n) => Math.min(remaining, n + 1))}
                  className="h-11 w-11 rounded-full border-2 border-slate-300 text-slate-900 font-bold"
                  aria-label={t('kiosk.printMore')}
                >
                  +
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => { void handlePrint(copiesToPrint); }}
              disabled={printFeedback === 'sending' || printQueued}
              style={shareButtonStyle}
              className="w-full font-bold text-sm md:text-lg lg:text-xl py-3 md:py-4 lg:py-5 rounded-xl hover:brightness-110 active:brightness-90 transition-all flex items-center justify-center gap-2 md:gap-3 disabled:opacity-50 min-h-[44px]"
            >
              <Printer size={18} className="md:w-6 md:h-6" />
              {printFeedback === 'sending' ? t('kiosk.printing') : copiesSent > 0 ? t('kiosk.printMoreCopies') : t('kiosk.print')}
            </button>
          </>
        )}
        {!allowGuestPrint && printFeedback === 'error' && (
          <button
            type="button"
            onClick={() => { void handlePrint(1); }}
            disabled={printFeedback === 'sending'}
            style={shareButtonStyle}
            className="w-full font-bold text-sm md:text-lg py-3 md:py-4 rounded-xl hover:brightness-110 active:brightness-90 transition-all flex items-center justify-center gap-2 min-h-[44px] disabled:opacity-50"
          >
            <Printer size={18} className="md:w-6 md:h-6" /> {t('kiosk.printAgain')}
          </button>
        )}
        {!allowGuestPrint && printFeedback === 'sending' && (
          <p className="text-center text-xs md:text-sm text-slate-600">{t('kiosk.printing')}</p>
        )}
      </div>
    );
  };

  const getPromptDisplayName = (prompt: Prompt): string => {
    if (promptTranslationsMap[prompt.id]?.name) {
      return promptTranslationsMap[prompt.id].name;
    }
    return prompt.name;
  };

  const getPromptDisplayDescription = (prompt: Prompt): string => {
    if (promptTranslationsMap[prompt.id]?.description) {
      return promptTranslationsMap[prompt.id].description;
    }
    return prompt.description;
  };

  // --- RENDER VIEWS ---

  const renderView = (): React.ReactNode => {
  // EVENT TIME RESTRICTION SCREENS
  if (eventTimeStatus === 'before') {
    const colors = getBrandingColors();
    const startDate = event.startDatetime ? new Date(event.startDatetime) : null;

    return (
      <div className="h-[100dvh] w-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 relative flex flex-col items-center justify-center overflow-hidden">
        <div className="absolute inset-0 opacity-10">
          <div className="w-full h-full bg-gradient-to-br from-green-700 to-green-800"></div>
        </div>

        {event.logoUrl && !event.hideLogo && (
          <div className={`absolute ${getLogoPositionClass()} z-20`}>
            <img src={event.logoUrl} alt={event.name} className={`${getLogoSizeClass()} object-contain`} />
          </div>
        )}

        <div className="z-10 text-center space-y-4 md:space-y-6 px-4 max-w-2xl">
          <h1
            className="text-4xl md:text-6xl lg:text-8xl font-display font-bold"
            style={{ color: colors.secondary }}
          >
            {t('kiosk.eventNotStarted')}
          </h1>
          <p className="text-xl md:text-2xl lg:text-3xl text-slate-900 font-light">
            {t('kiosk.eventNotStartedDesc')}
          </p>
          {startDate && (
            <div className="mt-8 p-6 bg-white backdrop-blur-sm rounded-xl border-2 border-slate-300">
              <p className="text-slate-900 text-lg md:text-xl mb-2">{t('kiosk.eventStarts')}</p>
              <p className="text-2xl md:text-3xl font-bold" style={{ color: colors.primary }}>
                {new Intl.DateTimeFormat(kioskLanguage, {
                  timeZone: event.timezone || 'UTC',
                  weekday: 'long',
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                  hour12: true
                }).format(startDate)}
              </p>
              <p className="text-sm text-slate-500 mt-1">
                {getTimezoneAbbreviation(event.timezone || 'UTC', startDate)}
              </p>
            </div>
          )}
        </div>
        {renderKioskCornerControls()}
      </div>
    );
  }

  if (eventTimeStatus === 'after') {
    const colors = getBrandingColors();
    const endDate = event.endDatetime ? new Date(event.endDatetime) : null;

    return (
      <div className="h-[100dvh] w-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 relative flex flex-col items-center justify-center overflow-hidden">
        <div className="absolute inset-0 opacity-10">
          <div className="w-full h-full bg-gradient-to-br from-green-700 to-green-800"></div>
        </div>

        {event.logoUrl && !event.hideLogo && (
          <div className={`absolute ${getLogoPositionClass()} z-20`}>
            <img src={event.logoUrl} alt={event.name} className={`${getLogoSizeClass()} object-contain`} />
          </div>
        )}

        <div className="z-10 text-center space-y-4 md:space-y-6 px-4 max-w-2xl">
          <h1
            className="text-4xl md:text-6xl lg:text-8xl font-display font-bold"
            style={{ color: colors.secondary }}
          >
            {t('kiosk.eventHasEnded')}
          </h1>
          <p className="text-xl md:text-2xl lg:text-3xl text-slate-900 font-light">
            {t('kiosk.eventConcluded')}
          </p>
          {endDate && (
            <div className="mt-8 p-6 bg-white backdrop-blur-sm rounded-xl border-2 border-slate-300">
              <p className="text-slate-900 text-lg md:text-xl mb-2">{t('kiosk.eventEnded')}</p>
              <p className="text-2xl md:text-3xl font-bold" style={{ color: colors.primary }}>
                {new Intl.DateTimeFormat(kioskLanguage, {
                  timeZone: event.timezone || 'UTC',
                  weekday: 'long',
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                  hour12: true
                }).format(endDate)}
              </p>
              <p className="text-sm text-slate-500 mt-1">
                {getTimezoneAbbreviation(event.timezone || 'UTC', endDate)}
              </p>
            </div>
          )}
          <p className="text-lg text-slate-700 mt-6">
            {t('kiosk.thankYou')}
          </p>
        </div>
        {renderKioskCornerControls()}
      </div>
    );
  }

  // 1. ATTRACT SCREEN
  if (view === 'attract') {
    const colors = getBrandingColors();
    if (customTheme) {
      const customCornerControls = renderKioskCornerControls(true);
      const startBgStyle = {
        ...customThemeVars,
        ...getGuestScreenBackgroundStyle(customTheme, true),
      } as React.CSSProperties;
      const startBtnStyle = getGuestButtonStyle(customTheme) as React.CSSProperties;
      const headingFontStyle = {
        fontFamily: getFontCssFamily(customTheme.headingFont),
        color: customTheme.textColor,
      };
      const welcomeTitle = customTheme.welcomeTitle || t('kiosk.tapToStart');
      const welcomeSubtitle =
        customTheme.welcomeSubtitle || customTheme.brandName || t('kiosk.aiPhotoExperience');
      const startCtaLabel = customTheme.startButtonLabel || t('kiosk.tapToStart');

      return (
        <div
          onClick={handleTapToStart}
          className="h-[100dvh] w-full relative flex flex-col items-center justify-center cursor-pointer overflow-hidden"
          style={startBgStyle}
        >
          {renderCustomThemeMedia(true)}
          {renderCustomThemeLogo(true)}

          <div
            className={`z-10 text-center space-y-4 md:space-y-6 px-6 max-w-3xl ${
              customTheme.logoUrl && customTheme.showLogoOnStart && customTheme.logoPosition === 'top-center'
                ? 'mt-24 md:mt-36'
                : ''
            }`}
          >
            {isCheckingCredits ? (
              <>
                <div
                  className="animate-spin rounded-full h-16 w-16 md:h-24 md:w-24 border-b-4 mx-auto"
                  style={{ borderColor: customTheme.primaryColor }}
                />
                <p className="text-xl md:text-3xl font-light" style={{ color: customTheme.textColor }}>
                  {t('kiosk.checkingCredits')}
                </p>
              </>
            ) : (
              <>
                {customTheme.showTitleOnStart && (
                  <h1
                    className="text-4xl md:text-6xl lg:text-7xl font-bold leading-tight drop-shadow-sm"
                    style={headingFontStyle}
                  >
                    {welcomeTitle}
                  </h1>
                )}
                {customTheme.showSubtitleOnStart && (
                  <p
                    className="text-base md:text-xl lg:text-2xl font-light tracking-[0.18em] md:tracking-[0.28em] uppercase opacity-90"
                    style={{ color: customTheme.textColor }}
                  >
                    {welcomeSubtitle}
                  </p>
                )}
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleTapToStart();
                    }}
                    className="px-8 md:px-12 py-3.5 md:py-5 text-lg md:text-2xl font-bold tracking-wide transition-transform active:scale-95 hover:scale-[1.02]"
                    style={startBtnStyle}
                  >
                    {startCtaLabel}
                  </button>
                </div>
                {event.limitPhotosPerDevice && deviceLimitRemaining !== null && deviceLimitRemaining > 0 && (
                  <p className="text-sm md:text-lg font-medium opacity-85 mt-2" style={{ color: customTheme.textColor }}>
                    {deviceLimitRemaining} of {event.maxPhotosPerDevice}{' '}
                    {event.maxPhotosPerDevice === 1 ? t('kiosk.photoRemaining') : t('kiosk.photosRemaining')}
                  </p>
                )}
              </>
            )}
          </div>

          {customTheme.showLastPhotoButton && !isCheckingCredits && canRestoreRecentPhoto(recentPhoto) && (
            <div
              className="absolute bottom-4 right-4 md:bottom-10 md:right-10 z-50 pb-[var(--kiosk-safe-area-bottom)]"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={handleShareLastPhoto}
                className="backdrop-blur-sm border shadow-sm rounded-full text-xs md:text-sm font-medium px-4 md:px-5 py-2.5 md:py-3 min-h-[44px] inline-flex items-center transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: customTheme.surfaceColor,
                  color: customTheme.textColor,
                  borderColor: `${customTheme.textColor}33`,
                }}
              >
                {t('kiosk.shareLastPhoto')}
              </button>
            </div>
          )}

          {customTheme.showLanguagePicker && eventLanguages.length > 1 && !event.hideLanguageSelector && (
            <div
              className="absolute bottom-4 left-1/2 -translate-x-1/2 md:bottom-10 z-50 pb-[var(--kiosk-safe-area-bottom)]"
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="flex items-center gap-1.5 backdrop-blur-sm rounded-full p-1 border shadow-sm"
                style={{
                  backgroundColor: customTheme.surfaceColor,
                  borderColor: `${customTheme.textColor}33`,
                }}
              >
                {eventLanguages.map((lang) => {
                  const langOption = SUPPORTED_LANGUAGES.find((l) => l.code === lang);
                  const active = kioskLanguage === lang;
                  return (
                    <button
                      key={lang}
                      onClick={() => setKioskLanguage(lang)}
                      className="px-3 py-1.5 rounded-full text-xs font-medium transition-all"
                      style={
                        active
                          ? { backgroundColor: customTheme.primaryColor, color: customTheme.buttonTextColor }
                          : { color: customTheme.textColor }
                      }
                      title={langOption?.label}
                    >
                      {langOption?.nativeLabel || lang}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {customCornerControls}
        </div>
      );
    }
    const backgroundImage = event.backgroundImageUrl || 'https://images.unsplash.com/photo-1535189043414-47a3c49a0bed?q=80&w=2670&auto=format&fit=crop';

    return (
      <div
        onClick={handleTapToStart}
        className="h-[100dvh] w-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 relative flex flex-col items-center justify-center cursor-pointer overflow-hidden"
      >
        <div className="absolute inset-0 opacity-20">
           <img src={backgroundImage} className="w-full h-full object-cover animate-pulse-fast" alt="Background" />
        </div>

        {event.logoUrl && !event.hideLogo && event.logoPosition !== 'center' && (
          <div className={`absolute ${getLogoPositionClass()} z-20`}>
            <img src={event.logoUrl} alt={event.name} className={`${getLogoSizeClass()} object-contain`} />
          </div>
        )}

        {event.logoUrl && !event.hideLogo && event.logoPosition === 'center' && (
          <div className="absolute top-2 md:top-4 left-1/2 -translate-x-1/2 z-20">
            <img src={event.logoUrl} alt={event.name} className={`${getLogoSizeClass()} object-contain`} />
          </div>
        )}

        {!event.hideEventName && (
          <div className={`absolute top-4 md:top-8 z-20 ${event.logoPosition === 'top-left' ? 'right-4 md:right-8' : 'right-4 md:right-8'}`}>
            <h2 className="text-lg md:text-3xl font-bold text-slate-900 drop-shadow-sm">{event.name}</h2>
          </div>
        )}

        <div className={`z-10 text-center space-y-4 md:space-y-6 px-4 ${event.logoUrl && !event.hideLogo && event.logoPosition === 'center' ? 'mt-40 md:mt-60' : ''}`}>
          {isCheckingCredits ? (
            <>
              <div className="animate-spin rounded-full h-16 w-16 md:h-24 md:w-24 border-b-4 mx-auto" style={{ borderColor: colors.secondary }}></div>
              <p className="text-xl md:text-3xl text-slate-900 font-light">{t('kiosk.checkingCredits')}</p>
            </>
          ) : (
            <>
              <h1
                className="text-4xl md:text-6xl lg:text-8xl font-display font-bold animate-bounce"
                style={{ color: colors.secondary }}
              >
                {t('kiosk.tapToStart')}
              </h1>
              <p className="text-base md:text-xl lg:text-2xl text-slate-900 font-light tracking-[0.3em] md:tracking-[0.5em] uppercase">{t('kiosk.aiPhotoExperience')}</p>
              {event.limitPhotosPerDevice && deviceLimitRemaining !== null && deviceLimitRemaining > 0 && (
                <p className="text-sm md:text-lg text-slate-700 font-medium mt-2">
                  {deviceLimitRemaining} of {event.maxPhotosPerDevice} {event.maxPhotosPerDevice === 1 ? t('kiosk.photoRemaining') : t('kiosk.photosRemaining')}
                </p>
              )}
            </>
          )}
        </div>
        {!isCheckingCredits && canRestoreRecentPhoto(recentPhoto) && (
          <div
            className="absolute bottom-4 right-4 md:bottom-10 md:right-10 z-50 pb-[var(--kiosk-safe-area-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={handleShareLastPhoto}
              className="bg-white/80 backdrop-blur-sm border border-slate-200 shadow-sm rounded-full text-slate-600 hover:text-slate-900 hover:bg-white text-xs md:text-sm font-medium px-4 md:px-5 py-2.5 md:py-3 min-h-[44px] inline-flex items-center transition-colors"
            >
              {t('kiosk.shareLastPhoto')}
            </button>
          </div>
        )}
        {eventLanguages.length > 1 && !event.hideLanguageSelector && (
          <div
            className="absolute bottom-4 left-1/2 -translate-x-1/2 md:bottom-10 z-50 pb-[var(--kiosk-safe-area-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-1.5 bg-white/80 backdrop-blur-sm rounded-full p-1 border border-slate-200 shadow-sm">
              {eventLanguages.map((lang) => {
                const langOption = SUPPORTED_LANGUAGES.find(l => l.code === lang);
                return (
                  <button
                    key={lang}
                    onClick={() => setKioskLanguage(lang)}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all ${
                      kioskLanguage === lang
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title={langOption?.label}
                  >
                    {langOption?.nativeLabel || lang}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {renderKioskCornerControls(true)}
      </div>
    );
  }

  // 2a. CONNECTION ISSUE WHILE CHECKING CREDITS (auto-retries; a tap retries now)
  if (view === 'credit-retry') {
    const colors = getBrandingColors();
    return (
      <div
        className="h-[100dvh] w-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 relative flex flex-col items-center justify-center overflow-hidden px-4 cursor-pointer"
        onClick={handleTapToStart}
      >
        {event.logoUrl && !event.hideLogo && (
          <div className={`absolute ${getLogoPositionClass()} z-20`}>
            <img src={event.logoUrl} alt={event.name} className={`${getLogoSizeClass()} object-contain`} />
          </div>
        )}

        <div className="z-10 text-center space-y-4 md:space-y-6 max-w-2xl">
          {isCheckingCredits ? (
            <>
              <div className="animate-spin rounded-full h-16 w-16 md:h-24 md:w-24 border-b-4 mx-auto" style={{ borderColor: colors.secondary }}></div>
              <p className="text-xl md:text-3xl text-slate-900 font-light">{t('kiosk.checkingCredits')}</p>
            </>
          ) : (
            <>
              <WifiOff className="h-16 w-16 md:h-24 md:w-24 mx-auto text-slate-500" />
              <h1 className="text-2xl md:text-4xl lg:text-5xl font-display font-bold" style={{ color: colors.secondary }}>
                {t('kiosk.connectionRetrying')}
              </h1>
              <p className="text-base md:text-xl text-slate-700 font-light">{t('kiosk.tapToRetryNow')}</p>
            </>
          )}
        </div>

        {renderKioskCornerControls(true)}
      </div>
    );
  }

  // 2. NO CREDITS WARNING
  if (view === 'no-credits') {
    const colors = getBrandingColors();
    return (
      <div className="h-[100dvh] w-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 relative flex flex-col items-center justify-center overflow-hidden px-4">
        <div className="absolute inset-0 opacity-10">
          <div className="w-full h-full bg-gradient-to-br from-red-700 to-red-900"></div>
        </div>

        {event.logoUrl && !event.hideLogo && (
          <div className={`absolute ${getLogoPositionClass()} z-20`}>
            <img src={event.logoUrl} alt={event.name} className={`${getLogoSizeClass()} object-contain`} />
          </div>
        )}

        <div className="z-10 text-center space-y-6 md:space-y-8 max-w-2xl">
          <div
            className="h-20 w-20 md:h-32 md:w-32 rounded-full flex items-center justify-center mx-auto mb-4 md:mb-6 shadow-lg"
            style={{
              backgroundColor: '#ef4444',
              boxShadow: '0 10px 30px rgba(239, 68, 68, 0.5)',
            }}
          >
            <span className="text-4xl md:text-6xl">⚠️</span>
          </div>

          <h1
            className="text-3xl md:text-5xl lg:text-7xl font-display font-bold"
            style={{ color: colors.secondary }}
          >
            {t('kiosk.outOfCredits')}
          </h1>

          <p className="text-lg md:text-2xl text-slate-900 font-light">
            {t('kiosk.outOfCreditsDesc')}
          </p>

          <div className="mt-8 space-y-4 md:space-y-6">
            <p className="text-base md:text-lg text-slate-700 mb-6">
              {t('kiosk.upgradePrompt')}
            </p>

            <div className="space-y-3 md:space-y-4">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  window.open(`${window.location.origin}?view=subscription`, '_blank');
                }}
                className="w-full max-w-md mx-auto text-white font-bold text-base md:text-xl py-4 md:py-5 rounded-xl transition-all flex items-center justify-center gap-2 md:gap-3 shadow-lg"
                style={{
                  backgroundColor: colors.primary,
                  boxShadow: `0 10px 25px ${colors.primary}50`,
                }}
                onMouseEnter={(e) => e.currentTarget.style.opacity = '0.9'}
                onMouseLeave={(e) => e.currentTarget.style.opacity = '1'}
              >
                {t('kiosk.upgradeSubscription')}
              </button>

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  window.open(`${window.location.origin}?view=topup`, '_blank');
                }}
                className="w-full max-w-md mx-auto bg-slate-900 text-white font-bold text-base md:text-xl py-4 md:py-5 rounded-xl hover:bg-slate-800 transition-colors flex items-center justify-center gap-2 md:gap-3 shadow-lg"
              >
                {t('kiosk.purchaseCredits')}
              </button>
            </div>

            <div className="mt-8 p-4 md:p-6 bg-white/80 backdrop-blur-sm rounded-xl border-2 border-slate-300 max-w-md mx-auto">
              <p className="text-sm md:text-base text-slate-700">
                <strong>{t('kiosk.needHelp')}</strong><br />
                {t('kiosk.contactOrganizer')}
              </p>
            </div>
          {deferStartCreditCheck(event.enabledModes) && (
            <button
              type="button"
              onClick={() => { setSelectedMode(null); setSelectedPrompt(null); setView('mode-select'); }}
              className="mt-4 px-6 py-3 rounded-full bg-slate-900 text-white font-bold text-base md:text-lg min-h-[44px]"
            >
              {t('kiosk.backToModes')}
            </button>
          )}
          </div>
        </div>

        {renderKioskCornerControls(true)}
      </div>
    );
  }

  // DEVICE LIMIT REACHED SCREEN
  if (view === 'device-limit-reached') {
    const colors = getBrandingColors();
    return (
      <div className="h-[100dvh] w-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 relative flex flex-col items-center overflow-y-auto overflow-x-hidden px-4 pt-6 md:pt-8 pb-16">
        <div className="absolute inset-0 opacity-10 pointer-events-none">
          <div className="w-full h-full bg-gradient-to-br from-amber-600 to-amber-800"></div>
        </div>

        {event.logoUrl && !event.hideLogo && (
          <div className="relative z-20 flex-shrink-0 mb-6 md:mb-8">
            <img src={event.logoUrl} alt={event.name} className={`${getLogoSizeClass()} object-contain`} />
          </div>
        )}

        <div className="relative z-10 text-center space-y-4 md:space-y-6 max-w-2xl flex-1 flex flex-col justify-center">
          <h1
            className="text-2xl md:text-4xl lg:text-5xl font-display font-bold"
            style={{ color: colors.secondary }}
          >
            {t('kiosk.photoLimitReached')}
          </h1>

          <p className="text-base md:text-xl text-slate-900 font-light">
            {t('kiosk.deviceLimitDesc')}
          </p>

          <div className="mt-6 p-4 md:p-5 bg-white/80 backdrop-blur-sm rounded-xl border-2 border-slate-300 max-w-md mx-auto">
            <p className="text-sm md:text-base text-slate-700">
              <strong>{t('kiosk.limit')}</strong> {event.maxPhotosPerDevice} {event.maxPhotosPerDevice === 1 ? t('kiosk.photoPerDevice') : t('kiosk.photosPerDevice')}<br />
              {t('kiosk.askOrganizer')}
            </p>
          </div>
        </div>

        {renderKioskCornerControls(true)}
      </div>
    );
  }

  // EVENT LIMIT REACHED SCREEN
  if (view === 'event-limit-reached') {
    const colors = getBrandingColors();
    return (
      <div className="h-[100dvh] w-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 relative flex flex-col items-center overflow-y-auto overflow-x-hidden px-4 pt-6 md:pt-8 pb-16">
        <div className="absolute inset-0 opacity-10 pointer-events-none">
          <div className="w-full h-full bg-gradient-to-br from-amber-600 to-amber-800"></div>
        </div>

        {event.logoUrl && !event.hideLogo && (
          <div className="relative z-20 flex-shrink-0 mb-6 md:mb-8">
            <img src={event.logoUrl} alt={event.name} className={`${getLogoSizeClass()} object-contain`} />
          </div>
        )}

        <div className="relative z-10 text-center space-y-4 md:space-y-6 max-w-2xl flex-1 flex flex-col justify-center">
          <h1
            className="text-2xl md:text-4xl lg:text-5xl font-display font-bold"
            style={{ color: colors.secondary }}
          >
            {t('kiosk.eventLimitReached')}
          </h1>

          <p className="text-base md:text-xl text-slate-900 font-light">
            {t('kiosk.eventLimitReachedDesc')}
          </p>

          <div className="mt-6 p-4 md:p-5 bg-white/80 backdrop-blur-sm rounded-xl border-2 border-slate-300 max-w-md mx-auto">
            <p className="text-sm md:text-base text-slate-700">
              {t('kiosk.askOrganizer')}
            </p>
          </div>
          {deferStartCreditCheck(event.enabledModes) && (
            <button
              type="button"
              onClick={() => { setSelectedMode(null); setSelectedPrompt(null); setView('mode-select'); }}
              className="mt-4 px-6 py-3 rounded-full bg-slate-900 text-white font-bold text-base md:text-lg min-h-[44px]"
            >
              {t('kiosk.backToModes')}
            </button>
          )}
        </div>

        {renderKioskCornerControls(true)}
      </div>
    );
  }

  // 2b. DISCLAIMER SCREEN
  if (view === 'disclaimer') {
    const colors = getBrandingColors();
    return (
      <div className="h-[100dvh] w-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 flex flex-col p-4 md:p-8 overflow-hidden">
        <h2 className="text-2xl md:text-4xl font-display text-slate-900 mb-4 md:mb-6 text-center flex-shrink-0">Please Review Before Continuing</h2>

        <div className="flex-1 overflow-y-auto overflow-x-hidden min-h-0 pb-4">
          <div className="w-full max-w-2xl mx-auto">
            <div className="bg-white rounded-xl border-2 border-slate-300 p-6 md:p-8 shadow-lg">
              <p className="text-sm md:text-base text-slate-800 whitespace-pre-wrap leading-relaxed">
                {event.disclaimerText}
              </p>
            </div>
          </div>
        </div>

        <div className="flex-shrink-0 flex flex-col items-center gap-3 pt-2">
          <button
            onClick={handleDisclaimerAgree}
            className="px-8 py-3 bg-green-700 hover:bg-green-800 text-white rounded-full font-bold text-sm md:text-base min-h-[44px] flex items-center gap-2"
            style={{ backgroundColor: colors.primary }}
          >
            I Agree & Continue <ArrowRight size={18} />
          </button>
          <button onClick={() => setView('attract')} className="text-slate-600 hover:text-slate-900 py-2 px-4 min-h-[44px]">
            {t('kiosk.cancel')}
          </button>
        </div>
      </div>
    );
  }

  // 2c. MODE SELECT
  if (view === 'mode-select') {
    const colors = getBrandingColors();
    const modeCards = [
      { key: 'photo', label: t('kiosk.modeAiPhoto'), icon: '\u{1F4F7}', desc: t('kiosk.modeAiPhotoDesc'), enabled: enabledModes.includes('photo') },
      { key: 'regular_photo', label: t('kiosk.modeRegularPhoto'), icon: '\u{1F4F8}', desc: t('kiosk.modeRegularPhotoDesc'), enabled: enabledModes.includes('regular_photo') },
      { key: 'sticker', label: 'Sticker', icon: '\u{1F389}', desc: 'Die-cut stickers with transparent background', enabled: enabledModes.includes('sticker') },
      { key: 'card', label: 'Trading Card', icon: '\u{26BE}', desc: 'Your own AI baseball card', enabled: enabledModes.includes('card') },
      { key: 'video', label: 'Video', icon: '\u{1F3AC}', desc: 'Coming soon', enabled: false },
    // The card tile only shows on events with Trading card on, and then replaces the "coming soon" video tile.
    ].filter(card => (card.key === 'card' || card.key === 'regular_photo' ? card.enabled : !(card.key === 'video' && enabledModes.includes('card'))));

    const handleModeSelect = async (modeKey: string) => {
      if (isRegularPhotoMode(modeKey)) {
        setSelectedMode(modeKey);
        setSelectedPrompt(null);
        setView('camera');
        return;
      }
      // Mixed Regular Photo events skipped the credit check at Tap to Start; check it now for AI modes.
      if (deferStartCreditCheck(event.enabledModes) && !eventHasUnlimitedCredits(event) && event.userId) {
        if (isCheckingCredits) return;
        setIsCheckingCredits(true);
        try {
          const creditCost = creditCostForResolution(event.imageResolution || globalSettings?.geminiResolution) * creditMultiplierForModes([modeKey]);
          if (hasEventCreditLimit(event.creditLimit)) {
            try {
              const eventStatus = await getEventCreditStatus(event.id, { publicClient: true });
              if (eventStatus && eventLimitBlocks(eventStatus.creditLimit, eventStatus.creditsUsed, creditCost)) {
                setView('event-limit-reached');
                return;
              }
            } catch (err) {
              console.error('Event credit status check failed, allowing through:', err);
            }
          }
          const creditCheck = await checkCreditAvailability(event.userId, 'image', creditCost, { publicClient: true });
          if (creditCheck.status === 'no-credits') {
            setView('no-credits');
            return;
          }
        } finally {
          setIsCheckingCredits(false);
        }
      }
      applyPromptRoute(routeAfterModeSelected({
        prompts: event.prompts,
        mode: modeKey,
      }));
    };

    return (
      <div
        className={`h-[100dvh] w-full relative flex flex-col p-4 md:p-8 overflow-hidden ${
          customTheme ? '' : 'bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100'
        }`}
        style={customTheme ? ({ ...customThemeVars, ...getGuestScreenBackgroundStyle(customTheme, false) } as React.CSSProperties) : undefined}
      >
        {renderCustomThemeMedia(false)}
        {renderCustomThemeLogo(false)}
        <h2
          className={`relative z-10 text-2xl md:text-4xl font-display mb-4 md:mb-6 text-center flex-shrink-0 ${
            customTheme ? 'font-bold mt-8 md:mt-10' : 'text-slate-900'
          }`}
          style={customTheme ? { fontFamily: getFontCssFamily(customTheme.headingFont), color: customTheme.textColor } : undefined}
        >
          {customTheme?.modePickerTitle || 'Choose Your Mode'}
        </h2>

        {/* Compact cards: icon-left rows on phones, compact tiles in a grid on wider screens, sized to the screen so every mode fits without scrolling. */}
        <div className="relative z-10 flex-1 min-h-0 pb-2 flex items-center justify-center">
          <div className={`grid grid-cols-1 ${modeCards.length >= 4 ? 'sm:grid-cols-2 sm:max-w-2xl' : 'sm:grid-cols-3 sm:max-w-4xl'} auto-rows-fr gap-3 sm:gap-6 w-full mx-auto max-h-full`}>
            {modeCards.map(card => (
              <button
                key={card.key}
                onClick={() => card.enabled && handleModeSelect(card.key)}
                disabled={!card.enabled}
                className={`relative group rounded-2xl overflow-hidden border-2 transition-all transform w-full mx-auto max-w-md sm:max-w-[300px] min-h-[64px] max-h-[7.5rem] sm:max-h-[15rem] flex flex-row sm:flex-col items-center justify-start sm:justify-center text-left sm:text-center gap-4 sm:gap-2 px-5 py-2 sm:p-4 ${
                  card.enabled
                    ? 'border-slate-300 hover:scale-105 active:scale-95 cursor-pointer'
                    : 'border-slate-200 cursor-not-allowed opacity-60'
                }`}
                style={
                  customTheme
                    ? {
                        backgroundColor: customTheme.surfaceColor,
                        borderColor: card.enabled ? `${customTheme.textColor}33` : `${customTheme.textColor}1a`,
                        color: customTheme.textColor,
                      }
                    : { borderColor: card.enabled ? '#cbd5e1' : '#e2e8f0' }
                }
                onMouseEnter={(e) => { if (card.enabled) e.currentTarget.style.borderColor = colors.accent; }}
                onMouseLeave={(e) => {
                  if (card.enabled) {
                    e.currentTarget.style.borderColor = customTheme ? `${customTheme.textColor}33` : '#cbd5e1';
                  }
                }}
              >
                <span className="text-4xl sm:text-5xl flex-shrink-0 leading-none">{card.icon}</span>
                <span className="flex flex-col min-w-0 sm:items-center">
                  <h3
                    className={`text-lg sm:text-2xl font-bold leading-tight ${customTheme ? '' : 'text-slate-900'}`}
                    style={customTheme ? { fontFamily: getFontCssFamily(customTheme.headingFont), color: customTheme.textColor } : undefined}
                  >
                    {card.label}
                  </h3>
                  <p
                    className={`text-sm sm:text-base leading-snug ${customTheme ? 'opacity-80' : 'text-slate-600'}`}
                    style={customTheme ? { color: customTheme.textColor } : undefined}
                  >
                    {card.desc}
                  </p>
                </span>
                {!card.enabled && (
                  <span className="absolute top-2 right-3 bg-slate-200 text-slate-600 text-xs font-semibold px-2 py-1 rounded-full">Soon</span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="relative z-10 flex-shrink-0 text-center pt-2">
          <button
            onClick={() => setView('attract')}
            className={`py-2 px-4 min-h-[44px] ${customTheme ? 'opacity-85 hover:opacity-100' : 'text-slate-600 hover:text-slate-900'}`}
            style={customTheme ? { color: customTheme.textColor } : undefined}
          >
            {t('kiosk.cancel')}
          </button>
        </div>
      </div>
    );
  }

  // 3. PROMPT SELECT
  if (view === 'prompt-select') {
    const modePrompts = (event.prompts || []).filter(p => !p.mode || p.mode === (selectedMode || 'photo'));
    return (
      <div className="h-[100dvh] w-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 flex flex-col p-4 md:p-8 overflow-hidden">
        <h2 className="text-2xl md:text-4xl font-display text-slate-900 mb-4 md:mb-6 text-center flex-shrink-0">{t('kiosk.chooseYourStyle')}</h2>

        <div className="flex-1 overflow-y-auto overflow-x-hidden min-h-0 pb-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 md:gap-8 w-full max-w-7xl mx-auto justify-items-center">
            {modePrompts.map(prompt => (
              <button
                key={prompt.id}
                onClick={() => {
                  setSelectedPrompt(prompt);
                  setGuestAnswers({});
                  setCustomizeErrors({});
                  if (promptNeedsGuestInput(prompt)) {
                    setView('prompt-customize');
                  } else {
                    // Only random / AI-generated fields: nothing for the guest to fill in.
                    setView('camera');
                  }
                }}
                className="relative group rounded-2xl overflow-hidden border-2 border-slate-300 transition-all transform active:scale-95 hover:scale-105 aspect-square w-full max-w-[300px] sm:max-w-[280px] md:max-w-[320px] lg:max-w-[360px]"
                style={{
                  borderColor: '#cbd5e1',
                }}
                onMouseEnter={(e) => e.currentTarget.style.borderColor = getBrandingColors().accent}
                onMouseLeave={(e) => e.currentTarget.style.borderColor = '#cbd5e1'}
              >
                <img
                  src={prompt.previewImage}
                  alt={prompt.name}
                  className="w-full h-full object-cover"
                  loading="eager"
                  decoding="async"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/90 to-transparent flex flex-col justify-end p-4 md:p-6">
                  <h3 className="text-lg md:text-2xl text-white font-bold">{getPromptDisplayName(prompt)}</h3>
                  <p className="text-gray-300 text-sm md:text-base">{getPromptDisplayDescription(prompt)}</p>
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="flex-shrink-0 text-center pt-2">
          <button onClick={() => setView('attract')} className="text-slate-600 hover:text-slate-900 py-2 px-4 min-h-[44px]">{t('kiosk.cancel')}</button>
        </div>
      </div>
    );
  }

  // 3b. PROMPT CUSTOMIZE (Guest Input Form)
  if (view === 'prompt-customize' && selectedPrompt) {
    const visibleFields = (selectedPrompt.customFields || []).filter(isGuestVisibleField);

    const handleExpandWithAi = async (field: PromptCustomField) => {
      if (aiExpandingField) return;
      setAiExpandingField(field.placeholder);
      setAiExpandErrors(prev => ({ ...prev, [field.placeholder]: false }));
      try {
        const otherAnswers: Record<string, string> = {};
        (selectedPrompt.customFields || []).forEach(f => {
          if (f.placeholder && f.placeholder !== field.placeholder && guestAnswers[f.placeholder]?.trim()) {
            otherAnswers[f.label || f.placeholder] = guestAnswers[f.placeholder].trim();
          }
        });
        const expanded = await expandCustomFieldWithAi({
          fieldLabel: field.label,
          guestInput: guestAnswers[field.placeholder]?.trim() || '',
          promptTemplate: selectedPrompt.promptText,
          otherAnswers,
          authorInstructions: field.aiPrompt || '',
        });
        setGuestAnswers(prev => ({ ...prev, [field.placeholder]: clampFieldAnswer(field, expanded) }));
        setCustomizeErrors(prev => ({ ...prev, [field.placeholder]: false }));
      } catch (err) {
        console.error('Expand with AI failed:', err);
        setAiExpandErrors(prev => ({ ...prev, [field.placeholder]: true }));
      } finally {
        setAiExpandingField(null);
      }
    };

    const handleCustomizeContinue = () => {
      const errors: Record<string, boolean> = {};
      visibleFields.forEach(f => {
        if (f.required && !guestAnswers[f.placeholder]?.trim()) {
          errors[f.placeholder] = true;
        }
      });
      if (Object.keys(errors).length > 0) {
        setCustomizeErrors(errors);
        return;
      }
      setView('camera');
    };

    return (
      <div className="h-[100dvh] w-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 flex flex-col p-4 md:p-8 overflow-hidden">
        <h2 className="text-2xl md:text-4xl font-display text-slate-900 mb-4 md:mb-6 text-center flex-shrink-0">{t('kiosk.tellUsAboutYou')}</h2>

        <div className="flex-1 overflow-y-auto overflow-x-hidden min-h-0 pb-4">
          <div className="w-full max-w-2xl mx-auto space-y-4">
            {visibleFields.map(field => (
              <div key={field.id}>
                {!(field.aiGenerated && (field.type === 'text' || field.type === 'textarea')) && (
                  <label className="block text-sm md:text-base font-semibold text-slate-700 mb-1.5">
                    {field.label}{field.required && <span className="text-red-500 ml-0.5">*</span>}
                  </label>
                )}
                {field.type === 'text' && !field.aiGenerated && (
                  <input
                    type="text"
                    value={guestAnswers[field.placeholder] || ''}
                    onChange={e => {
                      setGuestAnswers({ ...guestAnswers, [field.placeholder]: clampFieldAnswer(field, e.target.value) });
                      if (customizeErrors[field.placeholder]) {
                        setCustomizeErrors({ ...customizeErrors, [field.placeholder]: false });
                      }
                      if (aiExpandErrors[field.placeholder]) {
                        setAiExpandErrors({ ...aiExpandErrors, [field.placeholder]: false });
                      }
                    }}
                    className={`w-full px-4 py-3 border-2 rounded-lg text-base focus:outline-none focus:border-green-700 ${customizeErrors[field.placeholder] ? 'border-red-400 bg-red-50' : 'border-slate-300'}`}
                  />
                )}
                {field.type === 'textarea' && !field.aiGenerated && (
                  <textarea
                    value={guestAnswers[field.placeholder] || ''}
                    onChange={e => {
                      setGuestAnswers({ ...guestAnswers, [field.placeholder]: clampFieldAnswer(field, e.target.value) });
                      if (customizeErrors[field.placeholder]) {
                        setCustomizeErrors({ ...customizeErrors, [field.placeholder]: false });
                      }
                      if (aiExpandErrors[field.placeholder]) {
                        setAiExpandErrors({ ...aiExpandErrors, [field.placeholder]: false });
                      }
                    }}
                    rows={3}
                    className={`w-full px-4 py-3 border-2 rounded-lg text-base focus:outline-none focus:border-green-700 ${customizeErrors[field.placeholder] ? 'border-red-400 bg-red-50' : 'border-slate-300'}`}
                  />
                )}
                {field.aiGenerated && (field.type === 'text' || field.type === 'textarea') && (
                  <>
                    <div className="flex items-end justify-between gap-2 mb-1.5">
                      <div className="min-w-0 flex-1">
                        <label className="block text-sm md:text-base font-semibold text-slate-700 leading-tight">
                          {field.label}{field.required && <span className="text-red-500 ml-0.5">*</span>}
                        </label>
                        <p className="text-xs text-slate-500 leading-snug mt-0.5">
                          {isCardMode ? t('kiosk.aiExpandCardHint') : t('kiosk.aiExpandHint')}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleExpandWithAi(field)}
                        disabled={aiExpandingField !== null}
                        className="shrink-0 inline-flex items-center gap-1.5 bg-amber-50 hover:bg-amber-100 border-2 border-amber-300 text-amber-950 font-semibold rounded-xl px-3 py-2 min-h-[40px] text-xs md:text-sm shadow-sm whitespace-nowrap transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        {aiExpandingField === field.placeholder ? (
                          <>
                            <div className="w-4 h-4 border-2 border-amber-300 border-t-amber-700 rounded-full animate-spin" />
                            {t('kiosk.aiExpandWorking')}
                          </>
                        ) : (
                          <>
                            <Sparkles size={15} className="text-amber-600" aria-hidden="true" />
                            {guestAnswers[field.placeholder]?.trim() ? t('kiosk.aiExpandButton') : t('kiosk.aiCreateButton')}
                          </>
                        )}
                      </button>
                    </div>
                    <textarea
                      value={guestAnswers[field.placeholder] || ''}
                      onChange={e => {
                        setGuestAnswers({ ...guestAnswers, [field.placeholder]: clampFieldAnswer(field, e.target.value) });
                        if (customizeErrors[field.placeholder]) {
                          setCustomizeErrors({ ...customizeErrors, [field.placeholder]: false });
                        }
                        if (aiExpandErrors[field.placeholder]) {
                          setAiExpandErrors({ ...aiExpandErrors, [field.placeholder]: false });
                        }
                      }}
                      rows={5}
                      placeholder={t('kiosk.aiExpandPlaceholder')}
                      className={`w-full min-h-[140px] resize-y px-4 py-3.5 border-2 rounded-xl text-base leading-relaxed placeholder:text-slate-400 focus:outline-none focus:border-green-700 ${customizeErrors[field.placeholder] ? 'border-red-400 bg-red-50' : 'border-slate-300 bg-white'}`}
                    />
                    {aiExpandErrors[field.placeholder] && (
                      <p className="text-red-500 text-xs mt-1.5">{t('kiosk.aiExpandFailed')}</p>
                    )}
                  </>
                )}
                {field.type === 'number' && (
                  <input
                    type="number"
                    value={guestAnswers[field.placeholder] || ''}
                    onChange={e => {
                      setGuestAnswers({ ...guestAnswers, [field.placeholder]: clampFieldAnswer(field, e.target.value) });
                      if (customizeErrors[field.placeholder]) {
                        setCustomizeErrors({ ...customizeErrors, [field.placeholder]: false });
                      }
                    }}
                    inputMode="numeric"
                    className={`w-full px-4 py-3 border-2 rounded-lg text-base focus:outline-none focus:border-green-700 ${customizeErrors[field.placeholder] ? 'border-red-400 bg-red-50' : 'border-slate-300'}`}
                  />
                )}
                {field.type === 'select' && (
                  <select
                    value={guestAnswers[field.placeholder] || ''}
                    onChange={e => {
                      setGuestAnswers({ ...guestAnswers, [field.placeholder]: clampFieldAnswer(field, e.target.value) });
                      if (customizeErrors[field.placeholder]) {
                        setCustomizeErrors({ ...customizeErrors, [field.placeholder]: false });
                      }
                    }}
                    className={`w-full px-4 py-3 border-2 rounded-lg text-base focus:outline-none focus:border-green-700 bg-white ${customizeErrors[field.placeholder] ? 'border-red-400 bg-red-50' : 'border-slate-300'}`}
                  >
                    <option value="">-- Select --</option>
                    {(field.options || []).filter(Boolean).map(opt => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </select>
                )}
                {field.type === 'color' && (
                  <div className="flex flex-wrap gap-2">
                    {['#ef4444','#f97316','#eab308','#22c55e','#3b82f6','#8b5cf6','#ec4899','#ffffff','#000000'].map(color => (
                      <button
                        key={color}
                        type="button"
                        onClick={() => {
                          setGuestAnswers({ ...guestAnswers, [field.placeholder]: color });
                          if (customizeErrors[field.placeholder]) {
                            setCustomizeErrors({ ...customizeErrors, [field.placeholder]: false });
                          }
                        }}
                        className={`w-10 h-10 rounded-full border-2 transition-all ${guestAnswers[field.placeholder] === color ? 'border-green-700 scale-110 ring-2 ring-green-700' : 'border-slate-300'}`}
                        style={{ backgroundColor: color }}
                      />
                    ))}
                    <input
                      type="text"
                      value={guestAnswers[field.placeholder] || ''}
                      onChange={e => {
                        setGuestAnswers({ ...guestAnswers, [field.placeholder]: clampFieldAnswer(field, e.target.value) });
                        if (customizeErrors[field.placeholder]) {
                          setCustomizeErrors({ ...customizeErrors, [field.placeholder]: false });
                        }
                      }}
                      placeholder="#hex"
                      className="w-20 px-2 py-2 border-2 border-slate-300 rounded-lg text-sm font-mono focus:outline-none focus:border-green-700"
                    />
                  </div>
                )}
                {field.type === 'checkbox' && (
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setGuestAnswers({ ...guestAnswers, [field.placeholder]: field.trueLabel || 'Yes' });
                        if (customizeErrors[field.placeholder]) {
                          setCustomizeErrors({ ...customizeErrors, [field.placeholder]: false });
                        }
                      }}
                      className={`flex-1 px-4 py-3 rounded-lg border-2 font-semibold transition-all ${guestAnswers[field.placeholder] === (field.trueLabel || 'Yes') ? 'border-green-700 bg-green-50 text-green-800' : 'border-slate-300 text-slate-700'}`}
                    >
                      {field.trueLabel || 'Yes'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setGuestAnswers({ ...guestAnswers, [field.placeholder]: field.falseLabel || 'No' });
                        if (customizeErrors[field.placeholder]) {
                          setCustomizeErrors({ ...customizeErrors, [field.placeholder]: false });
                        }
                      }}
                      className={`flex-1 px-4 py-3 rounded-lg border-2 font-semibold transition-all ${guestAnswers[field.placeholder] === (field.falseLabel || 'No') ? 'border-slate-700 bg-slate-100 text-slate-800' : 'border-slate-300 text-slate-700'}`}
                    >
                      {field.falseLabel || 'No'}
                    </button>
                  </div>
                )}
                {customizeErrors[field.placeholder] && (
                  <p className="text-red-500 text-xs mt-1">{t('kiosk.requiredField')}</p>
                )}
              </div>
            ))}
          </div>

          <div className="flex justify-center gap-4 pt-4">
            <button
              onClick={() => setView(routeBackFromPromptStep({
                prompts: event.prompts,
                mode: selectedMode || enabledModes[0] || 'photo',
                enabledModes,
                from: 'customize',
              }))}
              className="text-slate-600 hover:text-slate-900 py-2 px-4 min-h-[44px]"
            >
              {t('kiosk.back')}
            </button>
            <button
              onClick={handleCustomizeContinue}
              className="px-8 py-3 bg-green-700 hover:bg-green-800 text-white rounded-full font-bold text-sm md:text-base min-h-[44px] flex items-center gap-2"
            >
              {t('kiosk.continue')} <ArrowRight size={18} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 4. CAMERA & CAPTURE
  if (view === 'camera') {
    const colors = getBrandingColors();
    const getAspectRatioClass = () => {
      const ratio = event.aspectRatio || 'square';
      switch (ratio) {
        case 'square': return 'aspect-square';
        case '3:4': return 'aspect-[3/4]';
        case '4:3': return 'aspect-[4/3]';
        case '9:16': return 'aspect-[9/16]';
        case '16:9': return 'aspect-[16/9]';
        case '2:3': return 'aspect-[2/3]';
        case '3:2': return 'aspect-[3/2]';
        case '4:5': return 'aspect-[4/5]';
        default: return 'aspect-square';
      }
    };

    return (
      <div
        className="h-[100dvh] w-full bg-black relative flex flex-col items-center justify-center overflow-hidden"
        onClick={handleCameraBackgroundTap}
        onDragEnter={handleCameraDragEnter}
        onDragOver={handleCameraDragOver}
        onDragLeave={handleCameraDragLeave}
        onDrop={handleCameraPhotoDrop}
      >
        <video
          ref={videoRef}
          autoPlay
          playsInline
          className={`absolute inset-0 h-full w-full object-cover ${facingMode === 'user' ? 'transform -scale-x-100' : ''}`}
        />
        <canvas ref={canvasRef} className="hidden" />
        {photoUploadAllowed && (
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleUploadPhotoInput}
        />
        )}

        {screenFlashVisible && (
          <div
            className="fixed inset-0 z-[9999] pointer-events-none"
            style={{
              backgroundColor: '#FFFFFF',
              opacity: screenFlashFading ? 0 : 1,
              transition: `opacity ${SCREEN_FLASH_FADE_MS}ms ease-out`,
            }}
            aria-hidden="true"
          />
        )}

        {dropActive && photoUploadAllowed && (
          <div
            data-no-capture
            className="absolute inset-0 z-[60] flex items-center justify-center bg-black/55 border-4 border-dashed border-white"
          >
            <p className="text-white text-xl md:text-3xl font-bold drop-shadow px-6 text-center">
              {t('kiosk.dropPhotoHere')}
            </p>
          </div>
        )}

        <div className="absolute inset-0 pointer-events-none z-30 flex items-center justify-center">
          <div className="relative w-full h-full flex items-center justify-center">
            <div
              className={`relative ${getAspectRatioClass()} max-w-full max-h-full border-4 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.6)]`}
              style={{
                width: event.aspectRatio === '9:16' || event.aspectRatio === '3:4' || event.aspectRatio === '2:3' || event.aspectRatio === '4:5' ? 'auto' : '90%',
                height: event.aspectRatio === '16:9' || event.aspectRatio === '4:3' || event.aspectRatio === '3:2' ? 'auto' : '85%'
              }}
            >
              <div className="absolute -top-8 left-1/2 transform -translate-x-1/2 bg-black/60 backdrop-blur-sm px-4 py-2 rounded-full">
                <span className="text-white text-sm font-semibold">
                  {event.aspectRatio === 'square' ? '1:1 Square' :
                   event.aspectRatio === '3:4' ? '3:4 Portrait' :
                   event.aspectRatio === '4:3' ? '4:3 Landscape' :
                   event.aspectRatio === '9:16' ? '9:16 Portrait' :
                   event.aspectRatio === '16:9' ? '16:9 Landscape' :
                   event.aspectRatio === '2:3' ? '2:3 Portrait' :
                   event.aspectRatio === '3:2' ? '3:2 Landscape' :
                   event.aspectRatio === '4:5' ? '4:5 Instagram' : '1:1 Square'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {cameraError && !countdown && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/60 p-6 pointer-events-none gap-3">
            <p className="text-white text-center text-lg md:text-2xl font-semibold">{t('kiosk.cameraAccessDenied')}</p>
            {photoUploadAllowed && (
              <p className="text-white/90 text-center text-sm md:text-lg font-medium">{t('kiosk.uploadPhotoInstead')}</p>
            )}
          </div>
        )}

        {uploadError && !countdown && (
          <div className="absolute top-16 left-4 right-4 z-40 flex justify-center pointer-events-none">
            <p className="bg-red-600/90 text-white text-sm md:text-base font-semibold px-4 py-2 rounded-full text-center">
              {uploadError}
            </p>
          </div>
        )}

        {countdown && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/40 z-50">
            <span className="text-[200px] font-bold text-white animate-ping">{countdown}</span>
          </div>
        )}

        <div className="fixed top-4 left-4 z-40">
          <button
            type="button"
            onClick={() => setFlashMode((mode) => nextFlashMode(mode))}
            disabled={!!countdown || uploadBusy || !cameraReady || cameraError}
            className={`backdrop-blur px-3 py-3 md:px-4 md:py-3 rounded-full border-2 active:scale-95 transition-all min-h-[44px] flex items-center gap-2 font-semibold text-sm ${
              flashMode === 'off'
                ? 'bg-white/80 text-slate-700 border-slate-300'
                : 'bg-white text-slate-900 border-amber-300'
            }`}
            title={flashMode === 'auto' ? t('kiosk.flashAuto') : flashMode === 'on' ? t('kiosk.flashOn') : t('kiosk.flashOff')}
            aria-label={flashMode === 'auto' ? t('kiosk.flashAuto') : flashMode === 'on' ? t('kiosk.flashOn') : t('kiosk.flashOff')}
          >
            {flashMode === 'off' ? <ZapOff className="w-5 h-5" /> : <Zap className={`w-5 h-5 ${flashMode === 'on' ? 'fill-amber-400 text-amber-500' : ''}`} />}
            <span>{flashMode === 'auto' ? t('kiosk.flashAuto') : flashMode === 'on' ? t('kiosk.flashOn') : t('kiosk.flashOff')}</span>
          </button>
        </div>

        <div className="fixed top-4 right-4 z-40">
          <button
            onClick={toggleCamera}
            disabled={!!countdown || uploadBusy}
            className="bg-white/90 backdrop-blur text-slate-900 p-3 md:p-4 rounded-full hover:bg-white border-2 border-slate-300 active:scale-95 transition-all min-h-[44px] min-w-[44px] flex items-center justify-center"
            title={facingMode === 'user' ? t('kiosk.switchCamera') : t('kiosk.switchToFront')}
          >
            <SwitchCamera className="w-5 h-5 md:w-6 md:h-6" />
          </button>
        </div>

        <div className="fixed bottom-20 md:bottom-24 left-0 right-0 z-40 flex flex-col items-center gap-3 px-4">
          {cameraReady && !cameraError && !countdown && (
            <p className="text-white text-sm md:text-base font-semibold drop-shadow pointer-events-none">
              {t('kiosk.tapAnywhereToTakePhoto')}
            </p>
          )}
          <div className="flex justify-center gap-3 md:gap-8 items-center">
           <button
             onClick={() => {
               stopCamera();
               if (isRegularPhoto) {
                 setView(regularPhotoBackTarget(enabledModes));
                 return;
               }
               setView(routeBackFromPromptStep({
                 prompts: event.prompts,
                 mode: selectedMode || enabledModes[0] || 'photo',
                 enabledModes,
                 from: 'camera',
               }));
             }}
             disabled={!!countdown || uploadBusy}
             className="bg-white/90 backdrop-blur text-slate-900 px-4 py-3 md:p-4 rounded-full hover:bg-white border-2 border-slate-300 text-sm md:text-base min-h-[44px] font-semibold"
           >
             {t('kiosk.back')}
           </button>
           <button
             onClick={takePhoto}
             disabled={!!countdown || !cameraReady || cameraError || uploadBusy}
             className="h-16 w-16 md:h-24 md:w-24 rounded-full border-4 md:border-8 active:scale-95 transition-transform"
             style={{
               backgroundColor: 'white',
               borderColor: colors.primary,
               boxShadow: `0 0 30px ${colors.primary}80`,
             }}
           />
           {photoUploadAllowed && (
           <button
             type="button"
             onClick={() => fileInputRef.current?.click()}
             disabled={!!countdown || uploadBusy}
             className="bg-white/90 backdrop-blur text-slate-900 px-3 py-3 md:px-4 md:py-3 rounded-full hover:bg-white border-2 border-slate-300 text-sm md:text-base min-h-[44px] font-semibold flex items-center gap-2"
             title={t('kiosk.uploadPhoto')}
           >
             <Upload className="w-4 h-4 md:w-5 md:h-5" />
             <span>{t('kiosk.uploadPhoto')}</span>
           </button>
           )}
          </div>
        </div>
      </div>
    );
  }

  // 5. PROCESSING (AI)
  if (view === 'processing') {
    const colors = getBrandingColors();
    const smsOn = event.smsEnabled !== false;
    const emailOn = !!event.emailEnabled;
    const emailInvalid = emailAddress.trim().length > 0 && !isValidGuestEmail(emailAddress);
    return (
      <div className="h-[100dvh] w-full overflow-y-auto bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 text-slate-900">
      <div className="min-h-full flex flex-col items-center justify-center space-y-4 md:space-y-8 px-4 py-6">
        <div className="relative h-32 w-32 md:h-48 md:w-48">
          {!finalImage && (
            <div
              className="absolute inset-0 rounded-full border-4 animate-spin"
              style={{
                borderTopColor: colors.primary,
                borderRightColor: 'transparent',
                borderBottomColor: colors.accent,
                borderLeftColor: 'transparent',
              }}
            />
          )}
          <div className={`absolute inset-2 rounded-full overflow-hidden ${finalImage ? 'ring-2 ring-white shadow-lg' : ''}`}>
            <img
              src={finalImage || capturedImage || ''}
              className={`w-full h-full object-cover ${finalImage ? '' : 'opacity-50 grayscale'}`}
              alt={finalImage ? 'result' : 'original'}
            />
          </div>
        </div>
        <h2 className={`text-2xl md:text-4xl font-display text-center ${finalImage ? '' : 'animate-pulse'}`} style={{ color: colors.secondary }}>{finalImage ? t('kiosk.photoReadySendWhenDone') : t('kiosk.creatingMagic')}</h2>
        {!finalImage && (
          <p className="text-sm md:text-base text-slate-600 text-center">
            {uploadProgress || (isRegularPhoto || !selectedPrompt ? t('kiosk.finishingPhoto') : t('kiosk.applyingStyle', { style: getPromptDisplayName(selectedPrompt) }))}
          </p>
        )}
        {(smsOn || emailOn) && (
          <div className="w-full max-w-md space-y-4 rounded-2xl border-2 border-slate-300 bg-white p-4 shadow-lg">
            {smsOn && (
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-2">
                  <Smartphone size={14} />
                  {t('kiosk.sms')}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="tel"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={phoneNumber}
                    onChange={(e) => { setPhoneNumber(e.target.value); smsQueuedRef.current = false; setSmsQueued(false); markQueueActivity(); }}
                    onKeyDown={(e) => {
                      if (!guestContactEnterShouldSend({
                        key: e.key,
                        sendDisabled: guestSmsQueueSendDisabled({ phone: phoneNumber, smsQueued, smsSending }),
                        repeat: e.repeat,
                        composing: e.nativeEvent.isComposing,
                      })) return;
                      e.preventDefault();
                      writeShareQueue(queueShareOnSession(readShareQueue(), 'sms'));
                    }}
                    placeholder="(555) 123-4567"
                    aria-label={t('kiosk.sms')}
                    className="min-w-0 flex-1 bg-white border-2 border-slate-300 rounded-xl px-4 py-3 text-base text-slate-900 focus:outline-none placeholder-slate-400 font-mono min-h-[44px]"
                    style={{ borderColor: phoneNumber ? colors.accent : undefined }}
                    onFocus={(e) => { setQueueInputFocused(true); markQueueActivity(); e.currentTarget.style.borderColor = colors.accent; }}
                    onBlur={(e) => {
                      setQueueInputFocused(false);
                      if (!phoneNumber) e.currentTarget.style.borderColor = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => { writeShareQueue(queueShareOnSession(readShareQueue(), 'sms')); }}
                    disabled={smsQueued || smsSending || phoneNumber.length < 10}
                    aria-label={t('kiosk.sendSms')}
                    className="shrink-0 bg-slate-900 text-white font-bold text-sm px-4 py-3 rounded-xl hover:bg-slate-800 active:bg-slate-800 transition-colors flex items-center justify-center gap-2 disabled:opacity-50 min-h-[44px]"
                  >
                    <Send size={16} /> {t('kiosk.send')}
                  </button>
                </div>
                {smsQueued && (
                  <p className="text-sm font-semibold text-green-700">{holdQueuedForApproval ? t('kiosk.reviewThenSend') : t('kiosk.queuedSend')}</p>
                )}
              </div>
            )}
            {emailOn && (
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-2">
                  <Mail size={14} />
                  {t('kiosk.email')}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="email"
                    value={emailAddress}
                    onChange={(e) => { setEmailAddress(e.target.value); emailQueuedRef.current = false; setEmailQueued(false); markQueueActivity(); }}
                    onKeyDown={(e) => {
                      if (!guestContactEnterShouldSend({
                        key: e.key,
                        sendDisabled: guestEmailQueueSendDisabled({ email: emailAddress, emailQueued, emailSending }),
                        repeat: e.repeat,
                        composing: e.nativeEvent.isComposing,
                      })) return;
                      e.preventDefault();
                      writeShareQueue(queueShareOnSession(readShareQueue(), 'email'));
                    }}
                    placeholder="your@email.com"
                    aria-label={t('kiosk.email')}
                    aria-invalid={emailInvalid}
                    className="min-w-0 flex-1 bg-white border-2 border-slate-300 rounded-xl px-4 py-3 text-base text-slate-900 focus:outline-none placeholder-slate-400 min-h-[44px]"
                    style={{ borderColor: emailInvalid ? '#dc2626' : emailAddress ? colors.accent : undefined }}
                    onFocus={(e) => { setQueueInputFocused(true); markQueueActivity(); e.currentTarget.style.borderColor = colors.accent; }}
                    onBlur={(e) => {
                      setQueueInputFocused(false);
                      if (!emailAddress) e.currentTarget.style.borderColor = '';
                      else if (emailInvalid) e.currentTarget.style.borderColor = '#dc2626';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => { writeShareQueue(queueShareOnSession(readShareQueue(), 'email')); }}
                    disabled={emailQueued || emailSending || !isValidGuestEmail(emailAddress)}
                    aria-label={t('kiosk.sendViaEmail')}
                    className="shrink-0 bg-blue-600 text-white font-bold text-sm px-4 py-3 rounded-xl hover:bg-blue-700 active:bg-blue-700 transition-colors flex items-center justify-center gap-2 disabled:opacity-50 min-h-[44px]"
                  >
                    <Send size={16} /> {t('kiosk.send')}
                  </button>
                </div>
                {emailInvalid && (
                  <p className="text-xs font-medium text-red-600">{t('kiosk.invalidEmail')}</p>
                )}
                {emailQueued && (
                  <p className="text-sm font-semibold text-green-700">{holdQueuedForApproval ? t('kiosk.reviewThenSend') : t('kiosk.queuedSend')}</p>
                )}
              </div>
            )}
            <p className="text-xs text-slate-500 text-center">
              {t('kiosk.queueWhileCreating')}
            </p>
          </div>
        )}
      </div>
      </div>
    );
  }

  // 6. REVIEW CAPTURE (Before Sending to AI)
  if (view === 'review') {
      const colors = getBrandingColors();
      return (
          <div className="h-[100dvh] w-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 flex flex-col items-center p-3 md:p-8 overflow-hidden">
              <h2 className="text-xl md:text-3xl text-slate-900 font-display mb-2 md:mb-4 flex-shrink-0">{t('kiosk.lookGood')}</h2>
              {errorMsg && (
                <div className="w-full max-w-2xl mb-2 md:mb-4 p-2 md:p-4 bg-red-100 border-2 border-red-300 rounded-lg text-red-800 text-center text-sm md:text-base flex-shrink-0">
                  {errorMsg}
                </div>
              )}
              <div className="w-full max-w-2xl bg-white rounded-lg md:rounded-2xl overflow-hidden shadow-2xl border-2 border-slate-300 flex-1 min-h-0">
                <img src={capturedImage || ''} className="w-full h-full object-contain" alt="captured" />
              </div>
              <div className="flex gap-2 md:gap-6 mt-3 md:mt-6 w-full max-w-2xl flex-shrink-0 pb-2">
                  <button onClick={() => { captureUploadRef.current = null; setCapturedImage(null); setErrorMsg(''); clearSendFlags(); setView('camera'); }} className="flex items-center justify-center gap-1 md:gap-2 flex-1 px-3 md:px-8 py-3 md:py-4 rounded-full bg-white border-2 border-slate-300 text-slate-900 hover:bg-slate-50 active:bg-slate-50 font-bold text-sm md:text-lg min-h-[44px]">
                    <RefreshCw size={18} className="md:w-6 md:h-6" /> {t('kiosk.retake')}
                  </button>
                  <button
                    onClick={isRegularPhoto ? handleRegularPhoto : handleGenerate}
                    className="flex items-center justify-center gap-1 md:gap-2 flex-1 px-3 md:px-8 py-3 md:py-4 rounded-full text-white font-bold text-sm md:text-lg shadow-lg transition-all min-h-[44px]"
                    style={{
                      backgroundColor: colors.primary,
                      boxShadow: `0 10px 25px ${colors.primary}50`,
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.opacity = '0.9'}
                    onMouseLeave={(e) => e.currentTarget.style.opacity = '1'}
                  >
                    {isRegularPhoto ? t('kiosk.useThisPhoto') : t('kiosk.generateAI')} <ArrowRight size={18} className="md:w-6 md:h-6" />
                  </button>
              </div>
          </div>
      )
  }

  // 7. RESULT, DELIVERY & THANK-YOU
  // Touch screens (phones, tablets, the booth iPad, the native kiosk app) get the big-photo
  // layout with an icon row at every size. A mouse at 1024px+ keeps the desktop split view.
  if (view === 'result' || view === 'delivery' || view === 'thank-you') {
    const colors = getBrandingColors();
    const isTouch = sharingLayout.layout === 'touch';
    const shortLandscape = isTouch && sharingLayout.shortLandscape;
    const printSettings = readEventPrintSettings(event);
    const galleryAvailable = !!(event.galleryEnabled && !event.privateSharingMode && event.smugmugGalleryUrl);
    const openGallery = () => window.open(event.smugmugGalleryUrl!, '_blank', 'noopener,noreferrer');
    const stickerBackground: React.CSSProperties | undefined = isStickerMode ? {
      backgroundColor: '#ffffff',
      backgroundImage: 'linear-gradient(45deg, #d4d4d8 25%, transparent 25%), linear-gradient(-45deg, #d4d4d8 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #d4d4d8 75%), linear-gradient(-45deg, transparent 75%, #d4d4d8 75%)',
      backgroundSize: '24px 24px',
      backgroundPosition: '0 0, 0 12px, 12px -12px, -12px 0',
    } : undefined;

    // SMS and email also need the saved photo record, which now lands a moment after the photo shows.
    // Deferred Guest Regenerate photos enable send immediately; the tap commits first.
    const sendLinkReady = sharingActionsReady({
      allowGuestRegenerate: event.allowGuestRegenerate,
      status: deferredSaveStatus,
      shareUrl,
      generatedImageId,
    });
    const deferredUnsaved = shouldDeferPhotoSave(event.allowGuestRegenerate)
      && (deferredSaveStatus === 'pending' || deferredSaveStatus === 'committing');
    const shareLinkReady = isShareableHttpsUrl(shareUrl);
    const smsBusy = smsSending || smsQueued;
    const emailBusy = emailSending || emailQueued;
    const renderSaveRetry = () => {
      if (!photoSaveFailed || view !== 'result') return null;
      return (
        <button
          type="button"
          onClick={() => { void retryPhotoSave(); }}
          disabled={photoSaveRetrying || regenerateInFlight}
          style={shareButtonStyle}
          className="w-full font-bold text-sm md:text-lg py-3 md:py-4 rounded-xl hover:brightness-110 active:brightness-90 transition-all flex items-center justify-center gap-2 min-h-[44px] disabled:opacity-50"
        >
          {photoSaveRetrying ? t('kiosk.savingPhoto') : t('kiosk.retrySave')}
        </button>
      );
    };

    const renderSmsForm = () => (
      <div className="space-y-1.5 md:space-y-4">
        <label className="text-xs font-bold text-slate-600 uppercase tracking-wider flex items-center gap-2">
          <Smartphone size={14} /> {t('kiosk.sms')}
        </label>
        <input
            ref={sharePhoneInputRef}
            type="tel"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="tel"
            value={phoneNumber}
            onChange={(e) => { setPhoneNumber(e.target.value); bumpShareActivity(); }}
            onKeyDown={(e) => {
              if (!guestContactEnterShouldSend({
                key: e.key,
                sendDisabled: guestSmsShareSendDisabled({ phone: phoneNumber, smsSending, smsQueued }),
                repeat: e.repeat,
                composing: e.nativeEvent.isComposing,
              })) return;
              e.preventDefault();
              void handleSendSms();
            }}
            placeholder="(555) 123-4567"
            className="w-full bg-white border-2 border-slate-300 rounded-xl px-3 md:px-6 py-2.5 md:py-4 text-base md:text-xl lg:text-2xl text-slate-900 focus:outline-none placeholder-slate-400 font-mono min-h-[44px]"
            style={{
              borderColor: phoneNumber ? colors.accent : undefined,
            }}
            onFocus={(e) => { setShareInputFocused(true); bumpShareActivity(); e.currentTarget.style.borderColor = colors.accent; }}
            onBlur={(e) => {
              setShareInputFocused(false);
              if (!phoneNumber) e.currentTarget.style.borderColor = '';
            }}
        />
        {smsSent && (smsSentTo || phoneNumber) && (
          <p className="text-sm font-semibold text-green-700">
            ✓ {t('kiosk.sentTo', { value: maskPhoneNumber(smsSentTo || phoneNumber) })}
          </p>
        )}
        <button
            type="button"
            onClick={handleSendSms}
            disabled={regenerateInFlight || smsBusy || phoneNumber.length < 10}
            style={shareButtonStyle}
            className="w-full font-bold text-sm md:text-lg lg:text-xl py-3 md:py-4 lg:py-5 rounded-xl hover:brightness-110 active:brightness-90 transition-all flex items-center justify-center gap-2 md:gap-3 disabled:opacity-50 min-h-[44px]"
        >
            {smsBusy ? t('kiosk.sending') : <><Send size={18} className="md:w-6 md:h-6" /> {t('kiosk.sendSms')}</>}
        </button>
      </div>
    );

    const renderWhatsAppForm = () => (
      <div className="space-y-1.5 md:space-y-4">
        <button
            type="button"
            onClick={handleSendWhatsApp}
            disabled={regenerateInFlight || (!shareLinkReady && !deferredUnsaved)}
            className="w-full bg-green-600 text-white font-bold text-sm md:text-lg lg:text-xl py-3 md:py-4 lg:py-5 rounded-xl hover:bg-green-700 active:bg-green-700 transition-colors flex items-center justify-center gap-2 md:gap-3 disabled:opacity-50 min-h-[44px]"
        >
            {photoSaveFailed && !shareLinkReady ? (
              t('kiosk.photoSaveFailed')
            ) : !shareLinkReady && !deferredUnsaved ? (
              <>
                <span className="h-5 w-5 rounded-full border-2 border-white/40 border-t-white animate-spin" aria-hidden="true" />
                {t('kiosk.preparingLink')}
              </>
            ) : <><MessageCircle size={18} className="md:w-6 md:h-6" /> {t('kiosk.sendViaWhatsApp')}</>}
        </button>
        <p className="text-xs text-slate-500 text-center px-2">
          {t('kiosk.whatsappConsent')}
        </p>
      </div>
    );

    const renderEmailForm = () => (
      <div className="space-y-1.5 md:space-y-4">
        <label className="text-xs font-bold text-slate-600 uppercase tracking-wider flex items-center gap-2">
          <Mail size={14} /> {t('kiosk.email')}
        </label>
        <input
            ref={shareEmailInputRef}
            type="email"
            inputMode="email"
            autoComplete="email"
            value={emailAddress}
            onChange={(e) => { setEmailAddress(e.target.value); bumpShareActivity(); }}
            onKeyDown={(e) => {
              if (!guestContactEnterShouldSend({
                key: e.key,
                sendDisabled: guestEmailShareSendDisabled({ email: emailAddress, emailSending, emailQueued }),
                repeat: e.repeat,
                composing: e.nativeEvent.isComposing,
              })) return;
              e.preventDefault();
              void handleSendEmail();
            }}
            placeholder="your@email.com"
            className="w-full bg-white border-2 border-slate-300 rounded-xl px-3 md:px-6 py-2.5 md:py-4 text-base md:text-xl lg:text-2xl text-slate-900 focus:outline-none placeholder-slate-400 min-h-[44px]"
            style={{
              borderColor: emailAddress ? colors.accent : undefined,
            }}
            onFocus={(e) => { setShareInputFocused(true); bumpShareActivity(); e.currentTarget.style.borderColor = colors.accent; }}
            onBlur={(e) => {
              setShareInputFocused(false);
              if (!emailAddress) e.currentTarget.style.borderColor = '';
            }}
        />
        {emailAddress.trim().length > 0 && !isValidGuestEmail(emailAddress) && (
          <p className="text-xs font-medium text-red-600">{t('kiosk.invalidEmail')}</p>
        )}
        {emailSent && (emailSentTo || emailAddress) && (
          <p className="text-sm font-semibold text-green-700">
            ✓ {t('kiosk.sentTo', { value: emailSentTo || emailAddress.trim() })}
          </p>
        )}
        <button
            type="button"
            onClick={handleSendEmail}
            disabled={regenerateInFlight || emailBusy || !isValidGuestEmail(emailAddress)}
            style={shareButtonStyle}
            className="w-full font-bold text-sm md:text-lg lg:text-xl py-3 md:py-4 lg:py-5 rounded-xl hover:brightness-110 active:brightness-90 transition-all flex items-center justify-center gap-2 md:gap-3 disabled:opacity-50 min-h-[44px]"
        >
            {emailBusy ? t('kiosk.sending') : <><Mail size={18} className="md:w-6 md:h-6" /> {t('kiosk.sendViaEmail')}</>}
        </button>
      </div>
    );

    const qrAvailable = event.qrSharingEnabled !== false;
    const smsAvailable = event.smsEnabled !== false;
    const emailAvailable = !!event.emailEnabled;
    const whatsappAvailable = !!event.whatsappEnabled;
    const downloadAvailable = event.downloadEnabled !== false;
    const printAvailable = printSettings.printEnabled;

    const handleShowQrCode = async () => {
      if (qrSaving) return;
      const epochAtQr = deliveryEpochRef.current;
      setQrSaving(true);
      try {
        const saved = await commitPendingPhotoIfNeeded();
        if (deliveryEpochRef.current !== epochAtQr) return;
        maybeAutoPrintAfterCommit(saved);
        if (saved?.shareUrl || shareUrlRef.current) setQrOpened(true);
      } finally {
        if (deliveryEpochRef.current === epochAtQr) setQrSaving(false);
      }
    };

    const renderQrSheet = () => {
      const qrReady = isShareableHttpsUrl(shareUrl);
      if (!qrReady) {
        return (
          <div className="flex flex-col items-center text-center gap-3 md:gap-4">
            {deferredUnsaved ? (
              <button
                type="button"
                onClick={() => { void handleShowQrCode(); }}
                disabled={qrSaving || regenerateInFlight}
                style={shareButtonStyle}
                className="w-full max-w-sm font-bold text-sm md:text-lg py-3 md:py-4 rounded-xl hover:brightness-110 active:brightness-90 transition-all flex items-center justify-center gap-2 min-h-[52px] disabled:opacity-50"
              >
                {qrSaving ? (
                  <>
                    <span className="h-5 w-5 rounded-full border-2 border-white/40 border-t-white animate-spin" aria-hidden="true" />
                    {t('kiosk.savingPhoto') || 'Saving your photo...'}
                  </>
                ) : (
                  <>
                    <QrCode size={18} className="md:w-6 md:h-6" />
                    {t('kiosk.showQrCode') || 'Show QR Code'}
                  </>
                )}
              </button>
            ) : photoSaveFailed ? (
              <p className="text-slate-700 text-sm md:text-base font-semibold">{t('kiosk.photoSaveFailed')}</p>
            ) : (
              <div className="flex flex-col items-center gap-3 py-4" role="status" aria-live="polite">
                <span className="h-8 w-8 rounded-full border-2 border-slate-300 border-t-slate-900 animate-spin" aria-hidden="true" />
                <p className="text-slate-700 text-sm md:text-base font-semibold">{t('kiosk.preparingLink')}</p>
              </div>
            )}
            <p className="text-slate-600 text-sm md:text-base">{t('kiosk.noPhoneRequired')}</p>
          </div>
        );
      }
      return (
        <div className="flex flex-col items-center text-center gap-3 md:gap-4">
          <div className="bg-white rounded-2xl border-2 border-slate-300 p-4 md:p-6">
            <QRCodeSVG
              value={shareUrl || ''}
              size={320}
              level="M"
              includeMargin={false}
              className="w-[min(68vw,320px)] h-auto"
            />
          </div>
          <p className="text-slate-900 font-bold text-lg md:text-2xl">{t('kiosk.scanForInstantAccess')}</p>
          <p className="text-slate-600 text-sm md:text-base">{t('kiosk.noPhoneRequired')}</p>
        </div>
      );
    };

    type ShareIcon = {
      id: string;
      label: string;
      icon: React.ReactNode;
      onClick: () => void;
      done?: boolean;
      busy?: boolean;
      error?: boolean;
    };
    const iconClass = isTouch ? 'w-7 h-7 md:w-9 md:h-9' : 'w-6 h-6';
    const printIcon: ShareIcon = {
      id: 'print',
      label: printFeedback === 'sending' ? t('kiosk.printingShort') : printFeedback === 'sent' ? t('kiosk.printSent') : t('kiosk.print'),
      icon: <Printer className={iconClass} />,
      onClick: () => setActiveSheet('print'),
      done: printFeedback === 'sent',
      busy: printFeedback === 'sending',
      error: printFeedback === 'error',
    };
    const downloadIcon: ShareIcon = { id: 'download', label: t('kiosk.shareDownload'), icon: <Download className={iconClass} />, onClick: () => { void handleDownload(); } };
    const qrIcon: ShareIcon = { id: 'qr', label: t('kiosk.shareQr'), icon: <QrCode className={iconClass} />, onClick: () => { if (!deferredUnsaved) setQrOpened(true); setActiveSheet('qr'); } };
    const galleryIcon: ShareIcon = { id: 'gallery', label: t('kiosk.shareGallery'), icon: <Images className={iconClass} />, onClick: openGallery };
    const whatsappIcon: ShareIcon = { id: 'whatsapp', label: t('kiosk.shareWhatsApp'), icon: <MessageCircle className={iconClass} />, onClick: () => setActiveSheet('whatsapp') };
    const smsIcon: ShareIcon = { id: 'sms', label: t('kiosk.sms'), icon: <Smartphone className={iconClass} />, onClick: () => setActiveSheet('sms'), done: smsSent, busy: smsBusy };
    const emailIcon: ShareIcon = { id: 'email', label: t('kiosk.email'), icon: <Mail className={iconClass} />, onClick: () => setActiveSheet('email'), done: emailSent, busy: emailBusy };

    // Which icons show. On desktop, SMS and email stay inline as fields, so they are not icons.
    const shareIcons: ShareIcon[] = [];
    if (view === 'result') {
      if (isTouch && smsAvailable) shareIcons.push(smsIcon);
      if (isTouch && emailAvailable) shareIcons.push(emailIcon);
      if (whatsappAvailable) shareIcons.push(whatsappIcon);
    }
    if (view === 'result' || view === 'delivery') {
      if (printAvailable) shareIcons.push(printIcon);
      if (downloadAvailable) shareIcons.push(downloadIcon);
      if (qrAvailable) shareIcons.push(qrIcon);
    }
    if (galleryAvailable) shareIcons.push(galleryIcon);

    // With only one or two methods, small tiles look lost. Show them as wide buttons with the
    // icon and label side by side (same weight as Send SMS / Send via Email). Three or more stay tiles.
    const wideButtons = shareIcons.length > 0 && shareIcons.length <= 2;

    const renderShareIcon = (item: ShareIcon) => (
      <button
        key={item.id}
        type="button"
        onClick={item.onClick}
        disabled={regenerateInFlight}
        aria-label={item.label}
        style={shareButtonStyle}
        className={`relative flex items-center justify-center rounded-2xl border-2 font-bold shadow-md transition-all active:scale-95 hover:brightness-110 active:brightness-90 disabled:opacity-50 disabled:pointer-events-none ${
          wideButtons ? 'flex-row gap-2 md:gap-3 w-full min-w-0 px-3 rounded-xl ' + (isTouch ? 'min-h-[56px] md:min-h-[72px] text-base md:text-xl' : 'min-h-[44px] py-3 md:py-4 lg:py-5 text-sm md:text-lg lg:text-xl')
            : 'flex-col gap-1 ' + (shortLandscape ? 'w-full h-[72px]'
            : isTouch ? 'flex-1 min-w-[56px] max-w-[96px] h-[68px] md:max-w-[120px] md:h-[104px]'
            : 'w-[88px] h-[80px] flex-shrink-0')
        } ${item.error ? 'border-red-500' : 'border-black/10'}`}
      >
        <span>{item.icon}</span>
        <span className={wideButtons ? 'leading-tight truncate' : `leading-tight text-center px-1 ${isTouch ? 'text-[11px] md:text-sm' : 'text-xs'}`}>{item.label}</span>
        {item.done && (
          <span className="absolute -top-2 -right-2 h-6 w-6 md:h-7 md:w-7 rounded-full bg-green-600 text-white ring-2 ring-white flex items-center justify-center shadow" aria-hidden="true">
            <Check size={14} />
          </span>
        )}
        {item.busy && !item.done && (
          <span className="absolute top-1.5 right-1.5 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-white animate-pulse" aria-hidden="true" />
        )}
        {item.error && !item.done && (
          <span className="absolute top-1.5 right-1.5 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-white" aria-hidden="true" />
        )}
      </button>
    );

    const renderIconRow = () => shareIcons.length === 0 ? null : (
      <div className={shortLandscape ? '' : 'overflow-x-auto no-scrollbar -mx-1 px-1 py-2'}>
        <div
          className={wideButtons
            ? `grid gap-2 md:gap-4 py-1 ${shareIcons.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`
            : shortLandscape
            ? 'grid grid-cols-3 gap-2 py-2'
            : `flex w-full ${isTouch ? 'gap-1.5 md:gap-4' : 'gap-3 flex-wrap'}`}
          style={shortLandscape || wideButtons ? undefined : { justifyContent: 'safe center' }}
        >
          {shareIcons.map(renderShareIcon)}
        </div>
      </div>
    );

    const renderCountdown = (className: string) => showSharingCountdown({ view, sharingScreenTimeout: event.sharingScreenTimeout }) ? (
      <div className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-0 ${className}`}>
        <p>{t('kiosk.startingOverIn', { seconds: deliveryCountdown })}</p>
        <button
          type="button"
          onClick={bumpShareActivity}
          className="font-semibold text-slate-800 underline underline-offset-2 py-2 min-h-[44px]"
        >
          {t('kiosk.needMoreTime')}
        </button>
      </div>
    ) : null;
    const thankYouReturnHint = view === 'thank-you' && thankYouCountdown > 0 ? (
      <p className="text-xs md:text-sm text-slate-500">{t('kiosk.startingOverIn', { seconds: thankYouCountdown })}</p>
    ) : null;

    const sheetTitle = activeSheet === 'sms' ? t('kiosk.sms')
      : activeSheet === 'email' ? t('kiosk.email')
      : activeSheet === 'whatsapp' ? t('kiosk.shareWhatsApp')
      : activeSheet === 'print' ? t('kiosk.print')
      : activeSheet === 'qr' ? t('kiosk.shareQr')
      : '';
    const renderSheet = () => {
      if (!activeSheet) return null;
      const body = activeSheet === 'sms' ? (smsAvailable ? renderSmsForm() : null)
        : activeSheet === 'email' ? (emailAvailable ? renderEmailForm() : null)
        : activeSheet === 'whatsapp' ? (whatsappAvailable ? renderWhatsAppForm() : null)
        : activeSheet === 'print' ? renderPrintControls()
        : activeSheet === 'qr' ? (qrAvailable ? renderQrSheet() : null)
        : null;
      return (
        <div
          className={`fixed inset-0 z-[150] flex justify-center bg-slate-900/60 backdrop-blur-sm ${isTouch ? 'items-end' : 'items-center p-4'}`}
          style={isTouch ? { paddingBottom: keyboardInset } : undefined}
          onClick={() => setActiveSheet(null)}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={sheetTitle}
            onClick={(e) => e.stopPropagation()}
            className={`w-full bg-white shadow-2xl border-slate-300 overflow-y-auto overscroll-contain ${
              isTouch ? 'max-w-xl rounded-t-3xl border-t-2 px-5 md:px-8 pt-3' : 'max-w-md rounded-3xl border-2 p-6'
            }`}
            style={isTouch ? {
              maxHeight: `calc(100dvh - ${keyboardInset}px - var(--kiosk-safe-area-top) - 1rem)`,
              paddingBottom: 'calc(1.25rem + var(--kiosk-safe-area-bottom))',
              paddingLeft: 'max(1.25rem, var(--kiosk-safe-area-left))',
              paddingRight: 'max(1.25rem, var(--kiosk-safe-area-right))',
            } : { maxHeight: '90dvh' }}
          >
            {isTouch && <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-slate-300" aria-hidden="true" />}
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg md:text-2xl font-bold text-slate-900">{sheetTitle}</h3>
              <button
                type="button"
                onClick={() => setActiveSheet(null)}
                aria-label={t('kiosk.close')}
                className="h-11 w-11 rounded-full border-2 border-slate-300 flex items-center justify-center text-slate-600 hover:text-slate-900"
              >
                <X size={20} />
              </button>
            </div>
            {errorMsg && (activeSheet === 'sms' || activeSheet === 'email') && (
              <div className="mb-3 w-full p-2 md:p-3 bg-red-100 border-2 border-red-300 rounded-lg text-red-800 text-center text-xs md:text-sm">
                {errorMsg}
              </div>
            )}
            {(activeSheet === 'sms' || activeSheet === 'email' || activeSheet === 'qr' || activeSheet === 'whatsapp' || activeSheet === 'print') && renderSaveRetry()}
            {body}
            {renderCountdown('mt-4 text-center text-xs md:text-sm text-slate-500')}
          </div>
        </div>
      );
    };

    const renderPromo = (compact: boolean) => event.showAccountPromo === false ? null : compact ? (
      <div className="text-[11px] md:text-sm text-slate-600 text-center">
        <p>{t('kiosk.wantToCreate')}</p>
        <a href="/" className="mt-0.5 block font-bold underline text-slate-900">{t('kiosk.getYourOwnAccount')}</a>
      </div>
    ) : (
      <div className="mt-3 pt-3 md:mt-4 md:pt-4 border-t border-slate-300">
        <p className="text-xs md:text-sm text-slate-600 mb-3">{t('kiosk.wantToCreate')}</p>
        <a
          href="/"
          className="inline-block bg-slate-900 hover:bg-slate-800 text-white text-xs md:text-sm font-bold px-4 py-2 rounded-lg transition-all"
        >
          {t('kiosk.getYourOwnAccount')}
        </a>
      </div>
    );

    const sentViaKey = sentDeliveryMessageKey({ smsSent, emailSent, whatsappSent });

    const sentBadge = (
      <div
        className="h-12 w-12 md:h-24 md:w-24 rounded-full flex items-center justify-center mx-auto mb-3 md:mb-6 shadow-lg"
        style={{
          backgroundColor: colors.primary,
          boxShadow: `0 10px 30px ${colors.primary}50`,
        }}
      >
          <Check size={24} className="md:w-12 md:h-12 text-white" />
      </div>
    );

    const finalImageEl = (imgClass: string) => (
      <img
        src={finalImage || ''}
        className={imgClass}
        alt="Final AI"
        style={{ WebkitUserSelect: 'auto', userSelect: 'auto', WebkitTouchCallout: 'default' }}
        onContextMenu={(e) => e.stopPropagation()}
      />
    );

    const regenerateOverlay = view === 'result' && regenerateInFlight ? (
      <div
        data-testid="guest-regenerate-overlay"
        className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-slate-900/60 backdrop-blur-[2px] px-4"
        role="status"
        aria-live="polite"
      >
        <div className="h-12 w-12 md:h-16 md:w-16 rounded-full border-4 border-white/30 border-t-white animate-spin" />
        <p className="text-white font-bold text-base md:text-2xl text-center drop-shadow">
          {t('kiosk.regeneratingPhoto') || 'Regenerating your photo...'}
        </p>
      </div>
    ) : null;

    const heldSendSummary = (() => {
      const smsHeld = smsQueued && !smsSent && phoneNumber.length >= 10;
      const emailHeld = emailQueued && !emailSent && emailAddress.trim().length > 0;
      if (smsHeld && emailHeld) {
        return t('kiosk.heldSendBoth', { phone: maskPhoneNumber(phoneNumber), email: emailAddress.trim() });
      }
      if (smsHeld) return t('kiosk.heldSendSms', { value: maskPhoneNumber(phoneNumber) });
      if (emailHeld) return t('kiosk.heldSendEmail', { value: emailAddress.trim() });
      return '';
    })();

    const renderHeldSendApproval = () => {
      if (!approveAndSendVisible && !(view === 'result' && regenerateInFlight && heldQueuedSend)) return null;
      return (
        <div className="w-full max-w-md mx-auto rounded-xl border-2 border-slate-900 bg-amber-50 p-3 md:p-4 space-y-2 md:space-y-3">
          <p className="text-sm md:text-base font-bold text-slate-900 text-center">{heldSendSummary}</p>
          <p className="text-xs md:text-sm text-slate-600 text-center">{t('kiosk.reviewThenSend')}</p>
          <button
            type="button"
            onClick={() => { void handleApproveAndSend(); }}
            disabled={regenerateInFlight || smsSending || emailSending || !sendLinkReady}
            style={shareButtonStyle}
            className="w-full font-bold text-sm md:text-lg py-3 md:py-4 rounded-xl hover:brightness-110 active:brightness-90 transition-all flex items-center justify-center gap-2 disabled:opacity-50 min-h-[52px]"
          >
            {!sendLinkReady ? t('kiosk.preparingLink') : (smsSending || emailSending) ? t('kiosk.sending') : <><Send size={18} className="md:w-6 md:h-6" /> {t('kiosk.approveAndSend')}</>}
          </button>
        </div>
      );
    };

    const renderRegenerateButton = () => {
      if (view !== 'result') return null;
      if (!guestRegenerateVisible && !regenerateInFlight) return null;
      return (
        <div className="w-full max-w-md mx-auto space-y-1">
          <button
            type="button"
            onClick={handleGuestRegenerate}
            disabled={regenerateInFlight || !guestRegenerateVisible || !canRegenerateDuringDeferredSave(deferredSaveStatus)}
            className="w-full bg-white border-2 border-slate-900 text-slate-900 font-bold text-sm md:text-lg py-3 md:py-4 rounded-xl hover:bg-slate-100 active:bg-slate-100 transition-colors flex items-center justify-center gap-2 min-h-[52px] disabled:opacity-60"
          >
            {regenerateInFlight ? (
              <span className="h-5 w-5 rounded-full border-2 border-slate-400 border-t-slate-900 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles size={18} className="md:w-6 md:h-6" />
            )}
            {regenerateInFlight
              ? (t('kiosk.regeneratingPhoto') || 'Regenerating your photo...')
              : (t('kiosk.regenerate') || 'Not happy with this image? Tap to regenerate!')}
          </button>
          {!regenerateInFlight && (
            <p className="text-center text-xs md:text-sm text-slate-500">
              {t('kiosk.regenerationsLeft', { count: guestRegenerationsLeft })}
            </p>
          )}
        </div>
      );
    };

    if (isTouch) {
      // TOUCH LAYOUT: photo fills every pixel left after the header and the icon bar.
      return (
        <div
          className={`h-[100dvh] w-full min-h-0 relative flex overflow-hidden ${
            customTheme ? '' : 'bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100'
          } ${shortLandscape ? 'flex-row' : 'flex-col'}`}
          style={{
            ...(customTheme ? { ...customThemeVars, ...getGuestScreenBackgroundStyle(customTheme, false) } : {}),
            paddingTop: 'var(--kiosk-safe-area-top)',
            paddingLeft: 'var(--kiosk-safe-area-left)',
            paddingRight: 'var(--kiosk-safe-area-right)',
          }}
          onPointerDown={view === 'thank-you' ? undefined : bumpShareActivity}
          onKeyDown={view === 'thank-you' ? undefined : bumpShareActivity}
        >
          {!shortLandscape && view === 'delivery' && (
            <div className="flex-shrink-0 text-center pt-4 md:pt-8 px-4 bg-white">
              {sentBadge}
              <h2 className="text-xl md:text-4xl text-slate-900 font-bold">{t('kiosk.sent')}</h2>
              <p className="text-sm md:text-base text-slate-600 pb-2 md:pb-4">{t(sentViaKey)}</p>
            </div>
          )}
          {!shortLandscape && view === 'thank-you' && (
            <div className="flex-shrink-0 text-center pt-4 md:pt-8 px-4 bg-white">
              {sentBadge}
              <h2 className="text-2xl md:text-5xl text-slate-900 font-bold">{t('kiosk.thankYouExcl')}</h2>
              <p className="text-base md:text-xl text-slate-600 pb-2 md:pb-4">{t('kiosk.enjoyedExperience')}</p>
              {thankYouReturnHint}
            </div>
          )}
          {!shortLandscape && view === 'result' && (
            <div className="flex-shrink-0 text-center pt-3 md:pt-5 px-4">
              <h2
                className={`text-lg md:text-3xl font-display font-bold ${customTheme ? '' : 'text-slate-900'}`}
                style={customTheme ? { fontFamily: getFontCssFamily(customTheme.headingFont), color: customTheme.textColor } : undefined}
              >
                {customTheme?.sharingHeadline || t('kiosk.getYourPhoto')}
              </h2>
              <p className="text-xs md:text-base text-slate-600">
                {t('kiosk.tapToShare')}
              </p>
            </div>
          )}

          {/* Photo: as large as the viewport allows */}
          <div
            className={`flex-1 min-h-0 min-w-0 p-2 md:p-4 flex items-center justify-center relative`}
            style={stickerBackground}
          >
            {finalImageEl('max-h-full max-w-full object-contain rounded-lg md:rounded-2xl shadow-2xl border-2 border-slate-300 touch-auto select-auto')}
            {regenerateOverlay}
            <div className="absolute top-3 left-3 bg-slate-900/80 backdrop-blur-sm text-white text-xs px-2 py-1 rounded-md pointer-events-none md:hidden">
              {t('kiosk.longPressToSave')}
            </div>
          </div>

          {/* Actions: icon row + compact footer, above the home indicator */}
          <div
            className={`flex-shrink-0 bg-white border-slate-300 px-3 md:px-6 space-y-2 md:space-y-3 ${
              shortLandscape ? 'w-[300px] border-l-2 overflow-y-auto pt-3 flex flex-col justify-center' : 'border-t-2 pt-2 md:pt-4'
            }`}
            style={{ paddingBottom: 'calc(0.75rem + var(--kiosk-safe-area-bottom))' }}
          >
            {shortLandscape && view === 'delivery' && (
              <div className="text-center">
                <div className="h-12 w-12 rounded-full flex items-center justify-center mx-auto mb-2 shadow-lg" style={{ backgroundColor: colors.primary }}>
                  <Check size={24} className="text-white" />
                </div>
                <h2 className="text-xl text-slate-900 font-bold">{t('kiosk.sent')}</h2>
                <p className="text-xs text-slate-600">{t(sentViaKey)}</p>
              </div>
            )}
            {shortLandscape && view === 'thank-you' && (
              <div className="text-center space-y-1">
                <h2 className="text-xl text-slate-900 font-bold">{t('kiosk.thankYouExcl')}</h2>
                {thankYouReturnHint}
              </div>
            )}
            {shortLandscape && view === 'result' && (
              <h2
                className={`text-lg text-center font-display font-bold ${customTheme ? '' : 'text-slate-900'}`}
                style={customTheme ? { fontFamily: getFontCssFamily(customTheme.headingFont), color: customTheme.textColor } : undefined}
              >
                {customTheme?.sharingHeadline || t('kiosk.getYourPhoto')}
              </h2>
            )}

            {errorMsg && !activeSheet && (
              <div className="w-full p-2 bg-red-100 border-2 border-red-300 rounded-lg text-red-800 text-center text-xs md:text-sm">
                {errorMsg}
              </div>
            )}
            {!activeSheet && renderSaveRetry()}

            {view === 'delivery' && (
              <button
                onClick={returnToSharing}
                className="w-full max-w-md mx-auto bg-slate-900 text-white font-bold text-sm md:text-lg py-3 md:py-4 rounded-xl hover:bg-slate-800 transition-colors flex items-center justify-center gap-2 min-h-[44px]"
              >
                <RefreshCw size={18} className="md:w-6 md:h-6" /> {t('kiosk.sendToAnother')}
              </button>
            )}

            {renderHeldSendApproval()}

            {renderIconRow()}

            {renderRegenerateButton()}

            {view !== 'thank-you' && (
              <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
                {renderCountdown('text-xs md:text-sm text-slate-500')}
                {startOverVisible && (
                  <button onClick={handleSkipOrStartOver} className="text-xs md:text-base text-slate-600 hover:text-slate-900 active:text-slate-900 py-2 underline underline-offset-2">
                    {view === 'delivery' ? t('kiosk.startOverNow') : t('kiosk.skipStartOver')}
                  </button>
                )}
              </div>
            )}
            {view !== 'thank-you' && renderPromo(true)}
          </div>
          {renderSheet()}
        </div>
      );
    }

    // DESKTOP LAYOUT (mouse, 1024px+): today's split view, image sizing unchanged.
    return (
      <div
        className={`h-[100dvh] w-full min-h-0 flex flex-col lg:flex-row overflow-hidden ${
          customTheme ? '' : 'bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100'
        }`}
        style={customTheme ? ({ ...customThemeVars, ...getGuestScreenBackgroundStyle(customTheme, false) } as React.CSSProperties) : undefined}
        onPointerDown={view === 'thank-you' ? undefined : bumpShareActivity}
        onKeyDown={view === 'thank-you' ? undefined : bumpShareActivity}
      >
        {/* Image Side */}
        <div
          className={`lg:w-3/5 h-[35vh] lg:h-full p-2 md:p-6 lg:p-8 flex items-center justify-center relative flex-shrink-0 ${isStickerMode ? '' : 'bg-white'}`}
          style={stickerBackground}
        >
          {finalImageEl('max-h-full max-w-full rounded-lg md:rounded-xl shadow-2xl border-2 border-slate-300 touch-auto select-auto')}
          {regenerateOverlay}
          <div className="absolute top-2 left-2 md:top-4 md:left-4 bg-slate-900/80 backdrop-blur-sm text-white text-xs px-2 py-1 rounded-md pointer-events-none lg:hidden">
            {t('kiosk.longPressToSave')}
          </div>
        </div>

        {/* Input Side */}
        <div className="lg:w-2/5 flex-1 min-h-0 lg:h-full bg-white p-3 md:p-6 lg:p-8 flex flex-col justify-start space-y-3 md:space-y-5 lg:space-y-5 relative overflow-y-auto overscroll-contain border-l-2 border-slate-300">

           {view === 'thank-you' ? (
             <div className="text-center space-y-2 md:space-y-4 pb-2 flex flex-col justify-center min-h-full">
                {sentBadge}
                <h2 className="text-2xl md:text-5xl text-slate-900 font-bold">{t('kiosk.thankYouExcl')}</h2>
                <p className="text-base md:text-xl text-slate-600">{t('kiosk.enjoyedExperience')}</p>
                {thankYouReturnHint}

                {galleryAvailable && (
                  <button
                    onClick={openGallery}
                    className="w-full bg-slate-100 hover:bg-slate-200 text-slate-900 font-bold text-sm md:text-lg py-3 md:py-4 rounded-xl transition-colors flex items-center justify-center gap-2 min-h-[44px] border-2 border-slate-300 mt-4"
                  >
                    <Images size={18} className="md:w-6 md:h-6" /> {t('kiosk.viewEventGallery')}
                  </button>
                )}
             </div>
           ) : view === 'delivery' ? (
             <div className="text-center space-y-2 md:space-y-4 pb-2">
                {sentBadge}
                <h2 className="text-xl md:text-4xl text-slate-900 font-bold">{t('kiosk.sent')}</h2>
                <p className="text-sm md:text-base text-slate-600">{t(sentViaKey)}</p>
                {errorMsg && (
                  <div className="w-full p-2 md:p-3 bg-red-100 border-2 border-red-300 rounded-lg text-red-800 text-center text-xs md:text-sm">
                    {errorMsg}
                  </div>
                )}

                <div className="pt-2 md:pt-4 space-y-2 md:space-y-3">
                  <button
                    onClick={returnToSharing}
                    className="w-full bg-slate-900 text-white font-bold text-sm md:text-lg py-3 md:py-4 rounded-xl hover:bg-slate-800 transition-colors flex items-center justify-center gap-2 min-h-[44px]"
                  >
                    <RefreshCw size={18} className="md:w-6 md:h-6" /> {t('kiosk.sendToAnother')}
                  </button>
                </div>

                {renderIconRow()}

                {renderCountdown('text-xs md:text-sm text-slate-500 mt-2 md:mt-4')}
                {startOverVisible && (
                  <button onClick={handleSkipOrStartOver} className="text-xs md:text-sm text-slate-600 hover:text-slate-900 py-2">
                    {t('kiosk.startOverNow')}
                  </button>
                )}

                {renderPromo(false)}
             </div>
           ) : (
             <>
                <div>
                    <h2
                      className="text-xl md:text-3xl lg:text-4xl text-slate-900 font-display font-bold mb-1 md:mb-2"
                      style={customTheme ? { fontFamily: getFontCssFamily(customTheme.headingFont) } : undefined}
                    >
                      {customTheme?.sharingHeadline || t('kiosk.getYourPhoto')}
                    </h2>
                    <p className="text-xs md:text-base text-slate-600">
                      {event.downloadEnabled !== false ? t('kiosk.downloadNowOrSent') : t('kiosk.getItSent')}
                    </p>
                </div>

                {errorMsg && (
                  <div className="w-full p-2 md:p-3 bg-red-100 border-2 border-red-300 rounded-lg text-red-800 text-center text-xs md:text-sm">
                    {errorMsg}
                  </div>
                )}
                {renderSaveRetry()}

                {renderHeldSendApproval()}

                {smsAvailable && renderSmsForm()}
                {emailAvailable && renderEmailForm()}

                {shareIcons.length > 0 && (
                  <div className="space-y-2">
                    {(smsAvailable || emailAvailable) && (
                      <div className="relative py-1">
                        <div className="absolute inset-0 flex items-center">
                            <div className="w-full border-t border-slate-300"></div>
                        </div>
                        <div className="relative flex justify-center text-xs">
                            <span className="px-2 md:px-4 bg-white text-slate-500">{t('kiosk.moreWaysToShare')}</span>
                        </div>
                      </div>
                    )}
                    {renderIconRow()}
                  </div>
                )}


                {renderRegenerateButton()}

                {renderCountdown('text-xs md:text-sm text-slate-500')}
                {startOverVisible && (
                  <button onClick={handleSkipOrStartOver} className="text-center text-xs md:text-base text-slate-600 hover:text-slate-900 active:text-slate-900 py-2">
                      {t('kiosk.skipStartOver')}
                  </button>
                )}

                {renderPromo(false)}
             </>
           )}
        </div>
        {renderSheet()}
      </div>
    );
  }


  return <div>{t('kiosk.loading')}</div>;
  };

  const verifyPasscode = (): boolean => {
    return hasPasscode && passcodeInput === event.kioskPasscode;
  };

  const handlePasscodeSubmit = () => {
    if (passcodeInput === event.kioskPasscode) {
      setShowPasscodePrompt(false);
      setPasscodeInput('');
      setPasscodeError(false);
      if (passcodeAction === 'exit') {
        intentionalExitRef.current = true;
        exitFullscreen();
        onExit();
      } else if (passcodeAction === 'fullscreen') {
        // Correct passcode: leave full screen, and don't let auto-fullscreen switch it back on.
        manualFullscreenExitRef.current = true;
        exitFullscreen();
      }
    } else {
      setPasscodeError(true);
      setPasscodeInput('');
    }
  };

  const handlePasscodeCancel = () => {
    setShowPasscodePrompt(false);
    setPasscodeInput('');
    setPasscodeError(false);
  };

  const handleToggleFullscreen = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (document.fullscreenElement || (document as any).webkitFullscreenElement) {
      // Leaving full screen needs the kiosk passcode when the event has one (same prompt as Exit Kiosk).
      if (hasPasscode) {
        setPasscodeAction('fullscreen');
        setPasscodeInput('');
        setPasscodeError(false);
        setShowPasscodePrompt(true);
        return;
      }
      manualFullscreenExitRef.current = true;
      exitFullscreen();
    } else {
      manualFullscreenExitRef.current = false;
      void requestFullscreen();
    }
  };

  // Hidden while already fullscreen, while automatic fullscreen is on, or when the event hides it.
  const showFullscreenButton = shouldShowKioskFullscreenButton({
    isFullscreen: isFullscreen || (typeof document !== 'undefined' && !!(document.fullscreenElement || (document as any).webkitFullscreenElement)),
    fullscreenEnabled,
    guestTheme: event.guestTheme,
    alreadyImmersiveDisplay: isStandaloneOrFullscreenDisplay(),
  });

  // Exit Kiosk, with the Full Screen toggle next to it (when shown).
  const renderKioskCornerControls = (stopPropagation = false) => (
    <div className="absolute bottom-4 left-4 md:bottom-10 md:left-10 z-50 flex items-center gap-1 md:gap-2">
      <button onClick={stopPropagation ? (e) => { e.stopPropagation(); handleExitKiosk(); } : handleExitKiosk} className="text-slate-400 hover:text-slate-900 text-xs md:text-sm p-2 md:p-4">{t('kiosk.exitKiosk')}</button>
      {showFullscreenButton && (
      <button
        type="button"
        onClick={handleToggleFullscreen}
        className="text-slate-400 hover:text-slate-900 text-xs md:text-sm p-2 md:p-4 flex items-center gap-1"
      >
        {isFullscreen ? <Minimize size={14} /> : <Maximize size={14} />}
        {isFullscreen ? t('kiosk.exitFullScreen') : t('kiosk.fullScreen')}
      </button>
      )}
    </div>
  );

  const handleExitKiosk = () => {
    if (hasPasscode) {
      intentionalExitRef.current = true;
      setPasscodeAction('exit');
      setPasscodeInput('');
      setPasscodeError(false);
      setShowPasscodePrompt(true);
    } else {
      intentionalExitRef.current = true;
      exitFullscreen();
      onExit();
    }
  };

  return (
    <div ref={kioskContainerRef} className="kiosk-fullscreen-container">
      {renderView()}
      {showPasscodePrompt && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border-2 border-slate-300 shadow-2xl w-full max-w-sm p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="text-slate-700" size={20} />
                <h3 className="text-lg font-bold text-slate-900">{t('kiosk.enterPasscode')}</h3>
              </div>
              <button onClick={handlePasscodeCancel} className="text-slate-400 hover:text-slate-900">
                <X size={20} />
              </button>
            </div>
            <p className="text-sm text-slate-600">{t('kiosk.enterPasscodeDesc')}</p>
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              value={passcodeInput}
              onChange={(e) => { setPasscodeInput(e.target.value); setPasscodeError(false); }}
              onKeyDown={(e) => { if (e.key === 'Enter') handlePasscodeSubmit(); }}
              className={`w-full text-center text-2xl tracking-[0.5em] font-mono px-4 py-3 border-2 rounded-lg focus:outline-none ${
                passcodeError ? 'border-red-500 bg-red-50' : 'border-slate-300 focus:border-slate-700'
              }`}
              placeholder="••••"
            />
            {passcodeError && (
              <p className="text-sm text-red-600 text-center">{t('kiosk.incorrectPasscode')}</p>
            )}
            <div className="flex gap-3">
              <button
                onClick={handlePasscodeCancel}
                className="flex-1 py-3 bg-slate-200 hover:bg-slate-300 text-slate-900 rounded-lg font-medium"
              >
                {t('kiosk.cancel')}
              </button>
              <button
                onClick={handlePasscodeSubmit}
                disabled={!passcodeInput}
                className="flex-1 py-3 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg font-medium"
              >
                {t('kiosk.enterPasscode')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default KioskMode;
