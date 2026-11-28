import React, { useState, useRef, useEffect, useCallback } from 'react';
import { RefreshCw, Smartphone, Send, Download, Check, ArrowRight, SwitchCamera, Maximize, Minimize, Images, MessageCircle, Mail, Lock, X, Printer } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Event, Prompt, GeneratedImage, UserSettings, GlobalSettings, PromptCustomField } from '../types';
import { generateBoothImage, substitutePromptVariables, resolveCustomFields } from '../services/geminiService';
import { sendSms, sendEmail, saveGeneratedImage, saveEventPhotoRecord, updateEventPhotoSmugmugUrl, updateEventPhotoOverlayUrl, getUserSettingsByUserId, getGlobalSettings, checkDeviceLimit, incrementDeviceUsage, getPromptTranslationsBatch, getKioskTextOverrides, saveDisclaimerAcknowledgment } from '../services/backendService';
import { uploadImageToDropbox } from '../services/dropboxService';
import { uploadToSmugMug } from '../services/smugmugService';
import { resolveOverlayForPrompt } from '../lib/overlayResolve';
import { applyOverlayToImage, convertImageUrlToBase64, keyOutStickerBackground, limitPngDataUrl } from '../services/imageUtils';
import { checkCreditAvailability, consumeCredit, getTotalCredits, getEventCreditStatus, reserveEventCredits, finishEventCreditReservation } from '../services/creditService';
import { eventLimitBlocks, hasEventCreditLimit, creditCostForResolution } from '../lib/eventCredits';
import { uploadImageWithRetry, uploadGeneratedPhoto } from '../services/storageService';
import { compressForUpload } from '../services/imageCompression';
import { LanguageCode, SUPPORTED_LANGUAGES, translateText } from '../lib/i18n';
import { routeAfterGuestContinues, routeAfterModeSelected, routeBackFromPromptStep } from '../lib/kioskPromptFlow';
import { cutForPaperSize, printEnqueueDecision, readEventPrintSettings, shouldAutoPrint, showGuestPrintButton } from '../lib/printStation';
import { smugmugDirectImageUrl } from '../lib/smugmugImage';
import { isValidGuestEmail, queuedSendChannels } from '../lib/kioskSend';
import { enqueuePrintJob, resolvePrintableImageUrl } from '../services/printStationService';
import { getTimezoneAbbreviation } from '../services/timezoneService';

interface KioskProps {
  event: Event;
  onExit: () => void;
  onLoaded?: () => void;
}

type KioskState = 'attract' | 'mode-select' | 'disclaimer' | 'prompt-select' | 'prompt-customize' | 'camera' | 'review' | 'processing' | 'result' | 'delivery' | 'thank-you' | 'no-credits' | 'device-limit-reached' | 'event-limit-reached';

function maskPhoneNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 4) return phone;
  return `${'•'.repeat(Math.max(digits.length - 4, 3))}${digits.slice(-4)}`;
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
  const [promptTranslationsMap, setPromptTranslationsMap] = useState<Record<string, { name: string; description: string }>>({});
  const [kioskTextOverrides, setKioskTextOverrides] = useState<Record<string, string>>({});
  const [view, setView] = useState<KioskState>('attract');
  const [selectedPrompt, setSelectedPrompt] = useState<Prompt | null>(null);
  const [selectedMode, setSelectedMode] = useState<string | null>(null);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [capturedImageBlob, setCapturedImageBlob] = useState<Blob | null>(null);
  const [capturedImageStorageUrl, setCapturedImageStorageUrl] = useState<string | null>(null);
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
  const [deliveryCountdown, setDeliveryCountdown] = useState<number>(event.sharingScreenTimeout ?? 30);
  const [uploadProgress, setUploadProgress] = useState<string>('');
  const [deviceLimitRemaining, setDeviceLimitRemaining] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showPasscodePrompt, setShowPasscodePrompt] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [passcodeError, setPasscodeError] = useState(false);
  const [passcodeAction, setPasscodeAction] = useState<'exit' | 'fullscreen'>('exit');

  const hasPasscode = !!(event.kioskPasscode && event.kioskPasscode.trim().length > 0);
  const fullscreenEnabled = event.fullscreenEnabled === true;
  const intentionalExitRef = useRef(false);
  const [smsQueued, setSmsQueued] = useState(false);
  const [emailQueued, setEmailQueued] = useState(false);
  const [smsSent, setSmsSent] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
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

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const kioskContainerRef = useRef<HTMLDivElement>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [isCheckingCredits, setIsCheckingCredits] = useState(false);
  const [guestAnswers, setGuestAnswers] = useState<Record<string, string>>({});
  const [customizeErrors, setCustomizeErrors] = useState<Record<string, boolean>>({});

  const requestFullscreen = useCallback(async () => {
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

  const getBrandingColors = () => ({
    primary: event.primaryColor || '#6366f1',
    secondary: event.secondaryColor || '#8b5cf6',
    accent: event.accentColor || '#ec4899',
    background: event.backgroundColor || '#f8fafc',
  });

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

  const applyPromptRoute = (route: ReturnType<typeof routeAfterGuestContinues<Prompt>>) => {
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

      const creditCost = creditCostForResolution(event.imageResolution || globalSettings?.geminiResolution);

      let eventStatus: { creditLimit: number | null; creditsUsed: number; remaining: number | null } | null = null;
      if (hasEventCreditLimit(event.creditLimit)) {
        try {
          eventStatus = await getEventCreditStatus(event.id);
        } catch (err) {
          console.error('Event credit status check failed, allowing through:', err);
        }
        if (eventStatus && eventLimitBlocks(eventStatus.creditLimit, eventStatus.creditsUsed, creditCost)) {
          setView('event-limit-reached');
          return;
        }
      }

      const creditCheck = await checkCreditAvailability(event.userId, 'image');

      if (!creditCheck.available || (creditCheck.remaining !== undefined && creditCheck.remaining < creditCost)) {
        setView('no-credits');
      } else if (event.disclaimerEnabled && event.disclaimerText) {
        setView('disclaimer');
      } else {
        proceedToPrompts();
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
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 1280, height: 720, facingMode: facingMode }
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch (err) {
      console.error("Camera Error", err);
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
    setCountdown(3);
    let count = 3;
    const interval = setInterval(() => {
      count--;
      setCountdown(count);
      if (count === 0) {
        clearInterval(interval);
        setCountdown(null);
        captureFrame();
      }
    }, 1000);
  };

  const captureFrame = () => {
    if (videoRef.current && canvasRef.current) {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');

      if (ctx) {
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

        if (facingMode === 'user') {
          ctx.translate(canvas.width, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(
          video,
          sourceX, sourceY, sourceWidth, sourceHeight,
          0, 0, canvas.width, canvas.height
        );

        canvas.toBlob(
          (blob) => {
            if (blob) {
              const dataUrl = URL.createObjectURL(blob);
              setCapturedImage(dataUrl);
              setCapturedImageBlob(blob);
              setView('review');
              stopCamera();
            }
          },
          'image/jpeg',
          0.9
        );
      }
    }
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
  const clearSendFlags = () => {
    deliveryEpochRef.current += 1;
    autoSendStartedRef.current.clear();
    smsInFlightRef.current = false;
    emailInFlightRef.current = false;
    setSmsSending(false);
    setEmailSending(false);
    setSmsQueued(false);
    setEmailQueued(false);
    setSmsSent(false);
    setEmailSent(false);
    setSmsSentTo('');
    setEmailSentTo('');
    setShareUrl(null);
    setGeneratedImageId(null);
  };

  // --- GENERATION LOGIC ---
  const handleGenerate = async () => {
    if (!capturedImage || !selectedPrompt) return;

    if (!globalSettings || !userSettings) {
      setErrorMsg('Configuration not loaded. Please try again.');
      return;
    }

    setView('processing');
    setErrorMsg('');
    clearSendFlags();
    const sendEpoch = deliveryEpochRef.current;

    // Event credit limit: each generation (retakes included) reserves its own credits right before
    // generating; success keeps them, any failure gives them back to the event.
    const creditCost = creditCostForResolution(event.imageResolution || globalSettings.geminiResolution);
    let eventCreditReservationId: string | null = null;

    try {
      console.log('🎯 Event userId being checked:', event.userId);

      if (!event.userId) {
        setErrorMsg('Event owner not found. Please contact the administrator.');
        setView('camera');
        return;
      }

      if (!globalSettings?.geminiEnabled) {
        console.error('❌ Gemini check failed:', {
          globalSettings,
          geminiEnabled: globalSettings?.geminiEnabled,
          hasGlobalSettings: !!globalSettings
        });
        setErrorMsg('Gemini AI is not configured. Please contact the administrator.');
        setView('camera');
        return;
      }

      // 1. Upload captured image to Supabase Storage
      setUploadProgress('Uploading image...');
      console.log('📤 Uploading captured image to storage...');

      let uploadedImageUrl = capturedImageStorageUrl;

      if (!uploadedImageUrl) {
        if (!capturedImageBlob) {
          throw new Error('No image blob available for upload');
        }

        const uploadResult = await uploadImageWithRetry(capturedImageBlob, 'booth-captures');

        if (uploadResult.error) {
          throw new Error(`Failed to upload image: ${uploadResult.error}`);
        }

        uploadedImageUrl = uploadResult.url;
        setCapturedImageStorageUrl(uploadedImageUrl);
        console.log('✅ Image uploaded to storage:', uploadedImageUrl);
      }

      // 2. Generate with Gemini using URL
      setUploadProgress('Generating AI image...');
      console.log('🎨 Starting Gemini image generation...', {
        geminiEnabled: globalSettings.geminiEnabled,
        eventId: event.id,
        eventModel: event.geminiModel || null,
        resolution: event.imageResolution || globalSettings.geminiResolution,
      });

      let referenceImageUrl = selectedPrompt.referenceImage;
      let referenceImages = selectedPrompt.referenceImages;

      let finalPromptText = selectedPrompt.promptText;
      if (selectedPrompt.customFields && selectedPrompt.customFields.length > 0) {
        setUploadProgress('Personalizing your prompt...');
        const resolved = await resolveCustomFields(selectedPrompt.customFields, guestAnswers);
        finalPromptText = substitutePromptVariables(selectedPrompt.promptText, resolved);
      }

      if (hasEventCreditLimit(event.creditLimit)) {
        eventCreditReservationId = await reserveEventCredits(event.id, creditCost);
        if (!eventCreditReservationId) {
          setUploadProgress('');
          setSmsQueued(false);
          setEmailQueued(false);
          setView('event-limit-reached');
          return;
        }
      }

      let genImage = await generateBoothImage(
        uploadedImageUrl,
        finalPromptText,
        referenceImageUrl,
        event.aspectRatio,
        selectedPrompt.geminiModel || event.geminiModel || undefined,
        event.imageResolution || globalSettings.geminiResolution,
        referenceImages,
        event.id,
        isStickerMode
      );

      if (isStickerMode) {
        setUploadProgress('Cutting out your sticker...');
        try {
          genImage = await keyOutStickerBackground(genImage);
          genImage = await limitPngDataUrl(genImage);
        } catch (keyErr) {
          console.error('Sticker background removal failed:', keyErr);
        }
      }

      const isPrivateMode = event.privateSharingMode === true;
      const shouldSkipClean = isPrivateMode && event.skipCleanVersion === true;
      const retentionDays = event.photoRetentionDays ?? 30;

      let bucketUrl = genImage;
      let bucketPath = '';
      let photoRecordId: string | null = null;

      if (!shouldSkipClean) {
        setUploadProgress('Saving your photo...');
        const bucketResult = await uploadGeneratedPhoto(genImage, event.id);
        if (bucketResult.error) {
          console.error('Bucket upload failed, falling back to base64:', bucketResult.error);
        } else {
          bucketUrl = bucketResult.url;
          bucketPath = bucketResult.path;
          console.log('✅ Uploaded clean AI image (no overlay) to event-photos bucket:', bucketUrl);
        }
        setGeneratedImageUrl(bucketUrl);
        if (!isPrivateMode && !event.smugmugGalleryKey && deliveryEpochRef.current === sendEpoch) {
          setShareUrl(bucketUrl);
        }
        photoRecordId = await saveEventPhotoRecord(
          event.id,
          selectedPrompt.id,
          bucketPath,
          bucketUrl,
          null,
          null,
          null,
          retentionDays
        );
        setBucketPhotoId(photoRecordId);
      }

      // Apply overlay: the prompt's own overlay (custom), none, or the event overlay (default).
      // Sticker mode never gets an overlay — stickers must remain transparent.
      const promptOverlayUrl = resolveOverlayForPrompt(event, selectedPrompt, isStickerMode);
      let compositedHttpsUrl: string | null = null;
      if (promptOverlayUrl) {
        try {
          setUploadProgress('Applying finishing touches...');
          genImage = await applyOverlayToImage(genImage, promptOverlayUrl);
        } catch (overlayErr) {
          console.error('Failed to apply overlay:', overlayErr);
        }
      }

      // In private sharing mode, upload the overlaid version to storage and use it for sharing
      if (isPrivateMode) {
        setUploadProgress('Saving your photo...');
        const overlayResult = await uploadGeneratedPhoto(genImage, event.id);
        let overlayUrl = genImage;
        let overlayPath = '';
        if (overlayResult.error) {
          console.error('Overlay bucket upload failed, falling back to base64:', overlayResult.error);
        } else {
          overlayUrl = overlayResult.url;
          overlayPath = overlayResult.path;
          compositedHttpsUrl = overlayResult.url;
          console.log('✅ Uploaded overlaid image to event-photos bucket:', overlayUrl);
        }
        setGeneratedImageUrl(overlayUrl);
        if (deliveryEpochRef.current === sendEpoch) {
          setShareUrl(overlayUrl);
        }

        if (shouldSkipClean || !photoRecordId) {
          photoRecordId = await saveEventPhotoRecord(
            event.id,
            selectedPrompt.id,
            shouldSkipClean ? overlayPath : bucketPath,
            shouldSkipClean ? overlayUrl : bucketUrl,
            null,
            overlayPath || null,
            overlayUrl || null,
            retentionDays
          );
          setBucketPhotoId(photoRecordId);
        } else if (photoRecordId) {
          await updateEventPhotoOverlayUrl(photoRecordId, overlayPath, overlayUrl);
        }
      }

      setFinalImage(genImage);

      const printSettings = readEventPrintSettings(event);
      let printableUrl: string | null = null;
      if (printSettings.printEnabled) {
        try {
          printableUrl = await resolvePrintableImageUrl({
            printEnabled: true,
            overlayApplied: !!promptOverlayUrl,
            compositedImage: genImage,
            existingHttpsUrl: compositedHttpsUrl,
            cleanHttpsUrl: bucketUrl,
            eventId: event.id,
          });
        } catch (printPrepErr) {
          console.error('Could not prepare the photo for printing:', printPrepErr);
        }
      }

      // Save analytics record. The print URL is the composited photo the guest is looking at.
      // Events with printing off still store a null URL, same as before.
      const imageId = await saveGeneratedImage(
        event.id,
        selectedPrompt.id,
        null,
        printSettings.printEnabled ? printableUrl : null,
        null,
        'completed'
      );

      const consumed = await consumeCredit(event.userId, creditCost);
      if (!consumed) {
        console.error('Failed to consume credit, but image was generated');
      }

      if (eventCreditReservationId) {
        const reservationId = eventCreditReservationId;
        eventCreditReservationId = null;
        await finishEventCreditReservation(reservationId, true).catch(() => false);
      }

      try {
        const remaining = await getTotalCredits(event.userId);
        const thresholds = [
          { level: 'critical' as const, max: 10, key: `ffp_credit_warned_critical_${event.userId}` },
          { level: 'low' as const, max: 50, key: `ffp_credit_warned_low_${event.userId}` },
          { level: 'warning' as const, max: 100, key: `ffp_credit_warned_warning_${event.userId}` },
        ];
        for (const t of thresholds) {
          if (remaining <= t.max) {
            const alreadyWarned = localStorage.getItem(t.key);
            if (!alreadyWarned) {
              localStorage.setItem(t.key, '1');
              const apiUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/low-credit-warning`;
              fetch(apiUrl, {
                method: 'POST',
                headers: {
                  'Authorization': `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  userId: event.userId,
                  eventName: event.name,
                  remainingCredits: remaining,
                  warningLevel: t.level,
                }),
              }).catch(err => console.error(`Credit warning (${t.level}) failed:`, err));
            }
          } else {
            localStorage.removeItem(t.key);
          }
        }
      } catch (err) {
        console.error('Failed to check credits for warning:', err);
      }

      if (event.limitPhotosPerDevice) {
        try {
          const incResult = await incrementDeviceUsage(event.id);
          setDeviceLimitRemaining(incResult.remaining);
        } catch (err) {
          console.error('Failed to increment device usage:', err);
        }
      }

      setGeneratedImageId(imageId);
      setFinalImage(genImage);
      setUploadProgress('');
      copiesSentRef.current = 0;
      setCopiesSent(0);
      setPrintCopies(1);
      setPrintFeedback(shouldAutoPrint(printSettings) && printableUrl ? 'sending' : 'idle');
      setPrintFeedbackText('');

      setView('result');
      if (shouldAutoPrint(printSettings) && imageId && printableUrl) {
        void handlePrintRef.current(1, imageId);
      } else if (shouldAutoPrint(printSettings) && imageId && !printableUrl) {
        setPrintFeedback('error');
        setPrintFeedbackText(t('kiosk.printNotReady'));
      }

      // Background uploads (SmugMug, Dropbox) - do not block the user
      const backgroundPromises: Promise<any>[] = [];
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

      if (event.smugmugGalleryKey) {
        const genExt = isStickerMode ? 'png' : 'jpg';
        const fileName = `${event.name}-${selectedPrompt.name}-generated-${timestamp}.${genExt}`;
        backgroundPromises.push(
          (async () => {
            const compressedImage = await compressForUpload(genImage, 1920, 0.85, isStickerMode);
            return uploadToSmugMug(
              event.smugmugGalleryKey,
              compressedImage,
              fileName,
              import.meta.env.VITE_SUPABASE_ANON_KEY
            );
          })()
            .then((result) => {
              console.log('✅ Uploaded generated to SmugMug:', result.imageUrl);
              if (!isPrivateMode && deliveryEpochRef.current === sendEpoch) {
                setShareUrl(result.imageUrl);
              }
              if (photoRecordId) {
                updateEventPhotoSmugmugUrl(photoRecordId, result.imageUrl);
              }
            })
            .catch((smugmugErr) => {
              console.error('SmugMug upload failed for generated:', smugmugErr);
              if (!isPrivateMode && deliveryEpochRef.current === sendEpoch) {
                setShareUrl(bucketUrl);
              }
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
            imageBase64: genImage,
            imageType: 'generated',
            promptName: selectedPrompt.name,
            ...(isStickerMode && genImage.startsWith('data:image/png') ? { fileExtension: 'png' as const } : {}),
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
    } catch (err: any) {
      if (eventCreditReservationId) {
        const reservationId = eventCreditReservationId;
        eventCreditReservationId = null;
        await finishEventCreditReservation(reservationId, false).catch(() => false);
      }
      setErrorMsg(err.message || "AI Generation Failed");
      setSmsQueued(false);
      setEmailQueued(false);
      setView('review');
    }
  };

  // --- SMS LOGIC ---
  const handleSendSms = async () => {
    if (phoneNumber.length < 10 || !shareUrl || !generatedImageId) return;
    if (smsInFlightRef.current) return;

    const phone = phoneNumber;
    const imageId = generatedImageId;
    const epochAtSend = deliveryEpochRef.current;
    autoSendStartedRef.current.add(`${imageId}:sms:${phone}`);
    smsInFlightRef.current = true;
    setSmsQueued(false);
    beginSending('sms');
    setErrorMsg('');
    try {
      const ok = await sendSms(phone, shareUrl, imageId, event.id);
      if (deliveryEpochRef.current !== epochAtSend) return;
      if (!ok) {
        autoSendStartedRef.current.delete(`${imageId}:sms:${phone}`);
        setErrorMsg(t('kiosk.smsFailed'));
        return;
      }
      setSmsSent(true);
      setSmsSentTo(phone);
      setDeliveryCountdown(event.sharingScreenTimeout ?? 30);
      setView('delivery');
    } catch (error) {
      console.error('SMS send failed:', error);
      if (deliveryEpochRef.current !== epochAtSend) return;
      autoSendStartedRef.current.delete(`${imageId}:sms:${phone}`);
      setErrorMsg(t('kiosk.smsFailed'));
    } finally {
      smsInFlightRef.current = false;
      if (deliveryEpochRef.current === epochAtSend) endSending('sms');
    }
  };

  const handleSendWhatsApp = () => {
    if (!shareUrl) return;

    const template = event.smsMessage || "Here's your AI-generated photo from {event_name}! {image_url}";
    const message = template
      .replace(/\{event_name\}/g, event.name)
      .replace(/\{image_url\}/g, shareUrl);
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
    setDeliveryCountdown(event.sharingScreenTimeout ?? 30);
    setView('delivery');
  };

  const handleSendEmail = async () => {
    if (!isValidGuestEmail(emailAddress) || !shareUrl || !generatedImageId) return;
    if (emailInFlightRef.current) return;

    const email = emailAddress.trim();
    const imageId = generatedImageId;
    const epochAtSend = deliveryEpochRef.current;
    autoSendStartedRef.current.add(`${imageId}:email:${email}`);
    emailInFlightRef.current = true;
    setEmailQueued(false);
    beginSending('email');
    setErrorMsg('');
    try {
      const ok = await sendEmail(emailAddress.trim(), smugmugDirectImageUrl(shareUrl), generatedImageId, event.id);
      if (deliveryEpochRef.current !== epochAtSend) return;
      if (!ok) {
        autoSendStartedRef.current.delete(`${imageId}:email:${email}`);
        setErrorMsg(t('kiosk.emailFailed'));
        return;
      }
      setEmailSent(true);
      setEmailSentTo(email);
      setDeliveryCountdown(event.sharingScreenTimeout ?? 30);
      setView('delivery');
    } catch (error) {
      console.error('Email send failed:', error);
      if (deliveryEpochRef.current !== epochAtSend) return;
      autoSendStartedRef.current.delete(`${imageId}:email:${email}`);
      setErrorMsg(t('kiosk.emailFailed'));
    } finally {
      emailInFlightRef.current = false;
      if (deliveryEpochRef.current === epochAtSend) endSending('email');
    }
  };

  const resetKiosk = () => {
    setView('attract');
    if (capturedImage && capturedImage.startsWith('blob:')) {
      URL.revokeObjectURL(capturedImage);
    }
    setCapturedImage(null);
    setCapturedImageStorageUrl(null);
    setFinalImage(null);
    setGeneratedImageUrl(null);
    setShareUrl(null);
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
    stopCamera();
  };

  const handleDownload = async () => {
    const downloadUrl = finalImage || generatedImageUrl;
    if (!downloadUrl) return;

    const ext = isStickerMode ? 'png' : 'jpg';
    const filename = `${event.name.replace(/\s+/g, '_')}_${selectedPrompt?.name.replace(/\s+/g, '_')}_${Date.now()}.${ext}`;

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
          return;
        }
      } catch (error) {
        console.error('Web Share failed:', error);
      }
    }

    if (isMobile) {
      window.open(downloadUrl, '_blank');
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
      } catch (error) {
        console.error('Download failed:', error);
        window.open(downloadUrl, '_blank');
      }
    }
  };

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
        const [userSettingsData, globalSettingsData] = await Promise.all([
          getUserSettingsByUserId(event.userId),
          getGlobalSettings()
        ]);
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
      if (fullscreenEnabled && !isNowFullscreen && !showPasscodePrompt) {
        if (intentionalExitRef.current) {
          intentionalExitRef.current = false;
          return;
        }
        requestFullscreen();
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
    if (fullscreenEnabled) {
      requestFullscreen();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Start camera when entering camera view or when facingMode changes
  useEffect(() => {
    if (view === 'camera') startCamera();
  }, [view, facingMode, startCamera]);

  // Handle delivery countdown
  useEffect(() => {
    if (view === 'delivery') {
      const interval = setInterval(() => {
        setDeliveryCountdown((prev) => {
          if (prev <= 1) {
            clearInterval(interval);
            if (event.hideSkipStartOver === true) {
              setView('thank-you');
            } else {
              resetKiosk();
            }
            return event.sharingScreenTimeout ?? 30;
          }
          return prev - 1;
        });
      }, 1000);

      return () => clearInterval(interval);
    }
  }, [view, event.sharingScreenTimeout, event.hideSkipStartOver]);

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
        const batch = await getPromptTranslationsBatch(promptIds);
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
        const overrides = await getKioskTextOverrides(event.id);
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

  // Once the share link and image record exist, send every channel queued during processing.
  useEffect(() => {
    if (!shareUrl || !generatedImageId) return;
    if (view !== 'processing' && view !== 'result') return;

    const imageId = generatedImageId;
    const pageUrl = shareUrl;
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
      if (!autoSendStartedRef.current.has(key)) {
        autoSendStartedRef.current.add(key);
        jobs.push({
          channel: 'sms',
          destination: phone,
          run: () => sendSms(phone, pageUrl, imageId, event.id),
        });
      }
    }

    if (wanted.includes('email') && !emailInFlightRef.current) {
      const email = emailAddress.trim();
      const key = `${imageId}:email:${email}`;
      if (!autoSendStartedRef.current.has(key)) {
        autoSendStartedRef.current.add(key);
        jobs.push({
          channel: 'email',
          destination: email,
          run: () => sendEmail(email, smugmugDirectImageUrl(pageUrl), imageId, event.id),
        });
      }
    }

    if (jobs.length === 0) return;

    if (jobs.some((job) => job.channel === 'sms')) {
      smsInFlightRef.current = true;
      setSmsQueued(false);
    }
    if (jobs.some((job) => job.channel === 'email')) {
      emailInFlightRef.current = true;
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
      if (jobs.some((job) => job.channel === 'sms')) smsInFlightRef.current = false;
      if (jobs.some((job) => job.channel === 'email')) emailInFlightRef.current = false;
      if (deliveryEpochRef.current !== epochAtSend) return;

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
        } else {
          autoSendStartedRef.current.delete(`${imageId}:email:${destination}`);
          failures.push(t('kiosk.emailFailed'));
        }
      }

      if (failures.length > 0) setErrorMsg(failures.join(' '));
      else if (anySuccess) setErrorMsg('');

      if (anySuccess) {
        setDeliveryCountdown(event.sharingScreenTimeout ?? 30);
        setView('delivery');
      } else {
        setView((current) => (current === 'processing' ? 'result' : current));
      }
    });
  }, [smsQueued, emailQueued, shareUrl, generatedImageId, phoneNumber, emailAddress, view, event.id, event.smsEnabled, event.emailEnabled, event.sharingScreenTimeout, t]);

  const handlePrint = async (copies: number, imageId?: string) => {
    const settings = readEventPrintSettings(event);
    if (!settings.printEnabled) return;
    const id = imageId || generatedImageId;
    if (!id) {
      setPrintFeedback('error');
      setPrintFeedbackText(t('kiosk.printNotReady'));
      return;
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
    const guestBlocked = copiesSent >= settings.printMaxCopies;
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
        {showButton && !guestBlocked && (
          <>
            {settings.printMaxCopies > 1 && (
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setPrintCopies((n) => Math.max(1, n - 1))}
                  className="h-11 w-11 rounded-full border-2 border-slate-300 text-slate-900 font-bold"
                  aria-label={t('kiosk.printFewer')}
                >
                  −
                </button>
                <span className="text-sm md:text-base font-bold text-slate-800">
                  {t('kiosk.printCopies', { count: printCopies })}
                </span>
                <button
                  type="button"
                  onClick={() => setPrintCopies((n) => Math.min(settings.printMaxCopies, n + 1))}
                  className="h-11 w-11 rounded-full border-2 border-slate-300 text-slate-900 font-bold"
                  aria-label={t('kiosk.printMore')}
                >
                  +
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => { void handlePrint(settings.printMaxCopies > 1 ? printCopies : 1); }}
              disabled={printFeedback === 'sending' || !generatedImageId}
              className="w-full bg-slate-900 text-white font-bold text-sm md:text-lg lg:text-xl py-3 md:py-4 lg:py-5 rounded-xl hover:bg-slate-800 transition-colors flex items-center justify-center gap-2 md:gap-3 disabled:opacity-50 min-h-[44px]"
            >
              <Printer size={18} className="md:w-6 md:h-6" />
              {printFeedback === 'sending' ? t('kiosk.printing') : t('kiosk.print')}
            </button>
          </>
        )}
        {!showButton && printFeedback === 'error' && (
          <button
            type="button"
            onClick={() => { void handlePrint(1); }}
            disabled={printFeedback === 'sending'}
            className="w-full bg-slate-900 text-white font-bold text-sm md:text-lg py-3 md:py-4 rounded-xl hover:bg-slate-800 transition-colors flex items-center justify-center gap-2 min-h-[44px] disabled:opacity-50"
          >
            <Printer size={18} className="md:w-6 md:h-6" /> {t('kiosk.printAgain')}
          </button>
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
        <div className="absolute bottom-4 left-4 md:bottom-10 md:left-10 z-50">
          <button onClick={handleExitKiosk} className="text-slate-400 hover:text-slate-900 text-xs md:text-sm p-2 md:p-4">{t('kiosk.exitKiosk')}</button>
        </div>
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
        <div className="absolute bottom-4 left-4 md:bottom-10 md:left-10 z-50">
          <button onClick={handleExitKiosk} className="text-slate-400 hover:text-slate-900 text-xs md:text-sm p-2 md:p-4">{t('kiosk.exitKiosk')}</button>
        </div>
      </div>
    );
  }

  // 1. ATTRACT SCREEN
  if (view === 'attract') {
    const colors = getBrandingColors();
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
        <div className="absolute bottom-4 left-4 md:bottom-10 md:left-10 z-50 flex flex-col items-start gap-2">
          {eventLanguages.length > 1 && !event.hideLanguageSelector && (
            <div onClick={(e) => e.stopPropagation()}>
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
           <button onClick={(e) => { e.stopPropagation(); handleExitKiosk(); }} className="text-slate-400 hover:text-slate-900 text-xs md:text-sm p-2 md:p-4">{t('kiosk.exitKiosk')}</button>
        </div>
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
          </div>
        </div>

        <div className="absolute bottom-4 left-4 md:bottom-10 md:left-10 z-50">
          <button onClick={(e) => { e.stopPropagation(); handleExitKiosk(); }} className="text-slate-400 hover:text-slate-900 text-xs md:text-sm p-2 md:p-4">
            {t('kiosk.exitKiosk')}
          </button>
        </div>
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

        <div className="absolute bottom-4 left-4 md:bottom-10 md:left-10 z-50">
          <button onClick={(e) => { e.stopPropagation(); handleExitKiosk(); }} className="text-slate-400 hover:text-slate-900 text-xs md:text-sm p-2 md:p-4">
            {t('kiosk.exitKiosk')}
          </button>
        </div>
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
        </div>

        <div className="absolute bottom-4 left-4 md:bottom-10 md:left-10 z-50">
          <button onClick={(e) => { e.stopPropagation(); handleExitKiosk(); }} className="text-slate-400 hover:text-slate-900 text-xs md:text-sm p-2 md:p-4">
            {t('kiosk.exitKiosk')}
          </button>
        </div>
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
      { key: 'photo', label: 'Photo', icon: '\u{1F4F7}', desc: 'AI-enhanced photos', enabled: enabledModes.includes('photo') },
      { key: 'sticker', label: 'Sticker', icon: '\u{1F389}', desc: 'Die-cut stickers with transparent background', enabled: enabledModes.includes('sticker') },
      { key: 'video', label: 'Video', icon: '\u{1F3AC}', desc: 'Coming soon', enabled: false },
    ];

    const handleModeSelect = (modeKey: string) => {
      applyPromptRoute(routeAfterModeSelected({
        prompts: event.prompts,
        mode: modeKey,
      }));
    };

    return (
      <div className="h-[100dvh] w-full bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 flex flex-col p-4 md:p-8 overflow-hidden">
        <h2 className="text-2xl md:text-4xl font-display text-slate-900 mb-4 md:mb-6 text-center flex-shrink-0">Choose Your Mode</h2>

        <div className="flex-1 overflow-y-auto overflow-x-hidden min-h-0 pb-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 md:gap-8 w-full max-w-4xl mx-auto justify-items-center">
            {modeCards.map(card => (
              <button
                key={card.key}
                onClick={() => card.enabled && handleModeSelect(card.key)}
                disabled={!card.enabled}
                className={`relative group rounded-2xl overflow-hidden border-2 transition-all transform w-full max-w-[300px] aspect-square flex flex-col items-center justify-center gap-3 p-6 ${
                  card.enabled
                    ? 'border-slate-300 hover:scale-105 active:scale-95 cursor-pointer'
                    : 'border-slate-200 cursor-not-allowed opacity-60'
                }`}
                style={{ borderColor: card.enabled ? '#cbd5e1' : '#e2e8f0' }}
                onMouseEnter={(e) => { if (card.enabled) e.currentTarget.style.borderColor = colors.accent; }}
                onMouseLeave={(e) => { if (card.enabled) e.currentTarget.style.borderColor = '#cbd5e1'; }}
              >
                <span className="text-5xl md:text-6xl">{card.icon}</span>
                <h3 className="text-xl md:text-2xl font-bold text-slate-900">{card.label}</h3>
                <p className="text-sm md:text-base text-slate-600 text-center">{card.desc}</p>
                {!card.enabled && (
                  <span className="absolute top-3 right-3 bg-slate-200 text-slate-600 text-xs font-semibold px-2 py-1 rounded-full">Soon</span>
                )}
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
                  if (prompt.customFields && prompt.customFields.some(f => !f.aiGenerated)) {
                    setGuestAnswers({});
                    setCustomizeErrors({});
                    setView('prompt-customize');
                  } else {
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
    const visibleFields = (selectedPrompt.customFields || []).filter(f => !f.aiGenerated);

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
                <label className="block text-sm md:text-base font-semibold text-slate-700 mb-1.5">
                  {field.label}{field.required && <span className="text-red-500 ml-0.5">*</span>}
                </label>
                {field.type === 'text' && (
                  <input
                    type="text"
                    value={guestAnswers[field.placeholder] || ''}
                    onChange={e => {
                      setGuestAnswers({ ...guestAnswers, [field.placeholder]: e.target.value });
                      if (customizeErrors[field.placeholder]) {
                        setCustomizeErrors({ ...customizeErrors, [field.placeholder]: false });
                      }
                    }}
                    className={`w-full px-4 py-3 border-2 rounded-lg text-base focus:outline-none focus:border-green-700 ${customizeErrors[field.placeholder] ? 'border-red-400 bg-red-50' : 'border-slate-300'}`}
                  />
                )}
                {field.type === 'textarea' && (
                  <textarea
                    value={guestAnswers[field.placeholder] || ''}
                    onChange={e => {
                      setGuestAnswers({ ...guestAnswers, [field.placeholder]: e.target.value });
                      if (customizeErrors[field.placeholder]) {
                        setCustomizeErrors({ ...customizeErrors, [field.placeholder]: false });
                      }
                    }}
                    rows={3}
                    className={`w-full px-4 py-3 border-2 rounded-lg text-base focus:outline-none focus:border-green-700 ${customizeErrors[field.placeholder] ? 'border-red-400 bg-red-50' : 'border-slate-300'}`}
                  />
                )}
                {field.type === 'number' && (
                  <input
                    type="number"
                    value={guestAnswers[field.placeholder] || ''}
                    onChange={e => {
                      setGuestAnswers({ ...guestAnswers, [field.placeholder]: e.target.value });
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
                      setGuestAnswers({ ...guestAnswers, [field.placeholder]: e.target.value });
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
                        setGuestAnswers({ ...guestAnswers, [field.placeholder]: e.target.value });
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
        </div>

        <div className="flex-shrink-0 flex justify-center gap-4 pt-2">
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
      <div className="h-[100dvh] w-full bg-black relative flex flex-col items-center justify-center overflow-hidden">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          className={`absolute inset-0 h-full w-full object-cover ${facingMode === 'user' ? 'transform -scale-x-100' : ''}`}
        />
        <canvas ref={canvasRef} className="hidden" />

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

        {countdown && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/40 z-50">
            <span className="text-[200px] font-bold text-white animate-ping">{countdown}</span>
          </div>
        )}

        <div className="fixed top-4 right-4 z-40">
          <button
            onClick={toggleCamera}
            disabled={!!countdown}
            className="bg-white/90 backdrop-blur text-slate-900 p-3 md:p-4 rounded-full hover:bg-white border-2 border-slate-300 active:scale-95 transition-all min-h-[44px] min-w-[44px] flex items-center justify-center"
            title={facingMode === 'user' ? t('kiosk.switchCamera') : t('kiosk.switchToFront')}
          >
            <SwitchCamera className="w-5 h-5 md:w-6 md:h-6" />
          </button>
        </div>

        <div className="fixed bottom-20 md:bottom-24 left-0 right-0 z-40 flex justify-center gap-4 md:gap-8 items-center px-4">
           <button
             onClick={() => {
               stopCamera();
               setView(routeBackFromPromptStep({
                 prompts: event.prompts,
                 mode: selectedMode || enabledModes[0] || 'photo',
                 enabledModes,
                 from: 'camera',
               }));
             }}
             className="bg-white/90 backdrop-blur text-slate-900 px-4 py-3 md:p-4 rounded-full hover:bg-white border-2 border-slate-300 text-sm md:text-base min-h-[44px] font-semibold"
           >
             {t('kiosk.back')}
           </button>
           <button
             onClick={takePhoto}
             disabled={!!countdown}
             className="h-16 w-16 md:h-24 md:w-24 rounded-full border-4 md:border-8 active:scale-95 transition-transform"
             style={{
               backgroundColor: 'white',
               borderColor: colors.primary,
               boxShadow: `0 0 30px ${colors.primary}80`,
             }}
           />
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
          <div
            className="absolute inset-0 rounded-full border-4 animate-spin"
            style={{
              borderTopColor: colors.primary,
              borderRightColor: 'transparent',
              borderBottomColor: colors.accent,
              borderLeftColor: 'transparent',
            }}
          />
          <div className="absolute inset-2 rounded-full overflow-hidden">
            <img
              src={capturedImage || ''}
              className="w-full h-full object-cover opacity-50 grayscale"
              alt="original"
            />
          </div>
        </div>
        <h2 className="text-2xl md:text-4xl font-display animate-pulse text-center" style={{ color: colors.secondary }}>{t('kiosk.creatingMagic')}</h2>
        <p className="text-sm md:text-base text-slate-600 text-center">
          {uploadProgress || t('kiosk.applyingStyle', { style: getPromptDisplayName(selectedPrompt!) })}
        </p>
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
                    value={phoneNumber}
                    onChange={(e) => { setPhoneNumber(e.target.value); setSmsQueued(false); }}
                    placeholder="(555) 123-4567"
                    aria-label={t('kiosk.sms')}
                    className="min-w-0 flex-1 bg-white border-2 border-slate-300 rounded-xl px-4 py-3 text-base text-slate-900 focus:outline-none placeholder-slate-400 font-mono min-h-[44px]"
                    style={{ borderColor: phoneNumber ? colors.accent : undefined }}
                    onFocus={(e) => e.currentTarget.style.borderColor = colors.accent}
                    onBlur={(e) => {
                      if (!phoneNumber) e.currentTarget.style.borderColor = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => { setSmsQueued(true); }}
                    disabled={smsQueued || smsSending || phoneNumber.length < 10}
                    aria-label={t('kiosk.sendSms')}
                    className="shrink-0 bg-slate-900 text-white font-bold text-sm px-4 py-3 rounded-xl hover:bg-slate-800 active:bg-slate-800 transition-colors flex items-center justify-center gap-2 disabled:opacity-50 min-h-[44px]"
                  >
                    <Send size={16} /> {t('kiosk.send')}
                  </button>
                </div>
                {smsQueued && (
                  <p className="text-sm font-semibold text-green-700">{t('kiosk.queuedSend')}</p>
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
                    onChange={(e) => { setEmailAddress(e.target.value); setEmailQueued(false); }}
                    placeholder="your@email.com"
                    aria-label={t('kiosk.email')}
                    aria-invalid={emailInvalid}
                    className="min-w-0 flex-1 bg-white border-2 border-slate-300 rounded-xl px-4 py-3 text-base text-slate-900 focus:outline-none placeholder-slate-400 min-h-[44px]"
                    style={{ borderColor: emailInvalid ? '#dc2626' : emailAddress ? colors.accent : undefined }}
                    onFocus={(e) => e.currentTarget.style.borderColor = colors.accent}
                    onBlur={(e) => {
                      if (!emailAddress) e.currentTarget.style.borderColor = '';
                      else if (emailInvalid) e.currentTarget.style.borderColor = '#dc2626';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => { setEmailQueued(true); }}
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
                  <p className="text-sm font-semibold text-green-700">{t('kiosk.queuedSend')}</p>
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
                  <button onClick={() => { setCapturedImage(null); setErrorMsg(''); clearSendFlags(); setView('camera'); }} className="flex items-center justify-center gap-1 md:gap-2 flex-1 px-3 md:px-8 py-3 md:py-4 rounded-full bg-white border-2 border-slate-300 text-slate-900 hover:bg-slate-50 active:bg-slate-50 font-bold text-sm md:text-lg min-h-[44px]">
                    <RefreshCw size={18} className="md:w-6 md:h-6" /> {t('kiosk.retake')}
                  </button>
                  <button
                    onClick={handleGenerate}
                    className="flex items-center justify-center gap-1 md:gap-2 flex-1 px-3 md:px-8 py-3 md:py-4 rounded-full text-white font-bold text-sm md:text-lg shadow-lg transition-all min-h-[44px]"
                    style={{
                      backgroundColor: colors.primary,
                      boxShadow: `0 10px 25px ${colors.primary}50`,
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.opacity = '0.9'}
                    onMouseLeave={(e) => e.currentTarget.style.opacity = '1'}
                  >
                    {t('kiosk.generateAI')} <ArrowRight size={18} className="md:w-6 md:h-6" />
                  </button>
              </div>
          </div>
      )
  }

  // 7. RESULT, DELIVERY & THANK-YOU
  if (view === 'result' || view === 'delivery' || view === 'thank-you') {
    const colors = getBrandingColors();
    return (
      <div className="h-[100dvh] w-full min-h-0 bg-gradient-to-br from-slate-100 via-slate-50 to-slate-100 flex flex-col lg:flex-row overflow-hidden">
        {/* Image Side */}
        <div
          className={`lg:w-3/5 h-[35vh] lg:h-full p-2 md:p-6 lg:p-8 flex items-center justify-center relative flex-shrink-0 ${isStickerMode ? '' : 'bg-white'}`}
          style={isStickerMode ? {
            backgroundColor: '#ffffff',
            backgroundImage: 'linear-gradient(45deg, #d4d4d8 25%, transparent 25%), linear-gradient(-45deg, #d4d4d8 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #d4d4d8 75%), linear-gradient(-45deg, transparent 75%, #d4d4d8 75%)',
            backgroundSize: '24px 24px',
            backgroundPosition: '0 0, 0 12px, 12px -12px, -12px 0',
          } : undefined}
        >
          <img
            src={finalImage || ''}
            className="max-h-full max-w-full rounded-lg md:rounded-xl shadow-2xl border-2 border-slate-300 touch-auto select-auto"
            alt="Final AI"
            style={{ WebkitUserSelect: 'auto', userSelect: 'auto', WebkitTouchCallout: 'default' }}
            onContextMenu={(e) => e.stopPropagation()}
          />
          <div className="absolute top-2 left-2 md:top-4 md:left-4 bg-slate-900/80 backdrop-blur-sm text-white text-xs px-2 py-1 rounded-md pointer-events-none lg:hidden">
            {t('kiosk.longPressToSave')}
          </div>
        </div>

        {/* Input Side */}
        <div className="lg:w-2/5 flex-1 min-h-0 lg:h-full bg-white p-3 md:p-6 lg:p-8 flex flex-col justify-start space-y-3 md:space-y-5 lg:space-y-5 relative overflow-y-auto overscroll-contain border-l-2 border-slate-300">

           {view === 'thank-you' ? (
             <div className="text-center space-y-2 md:space-y-4 pb-2 flex flex-col justify-center min-h-full">
                <div
                  className="h-12 w-12 md:h-24 md:w-24 rounded-full flex items-center justify-center mx-auto mb-3 md:mb-6 shadow-lg"
                  style={{
                    backgroundColor: colors.primary,
                    boxShadow: `0 10px 30px ${colors.primary}50`,
                  }}
                >
                    <Check size={24} className="md:w-12 md:h-12 text-white" />
                </div>
                <h2 className="text-2xl md:text-5xl text-slate-900 font-bold">{t('kiosk.thankYouExcl')}</h2>
                <p className="text-base md:text-xl text-slate-600">{t('kiosk.enjoyedExperience')}</p>

                {event.galleryEnabled && !event.privateSharingMode && event.smugmugGalleryUrl && (
                  <button
                    onClick={() => window.open(event.smugmugGalleryUrl!, '_blank', 'noopener,noreferrer')}
                    className="w-full bg-slate-100 hover:bg-slate-200 text-slate-900 font-bold text-sm md:text-lg py-3 md:py-4 rounded-xl transition-colors flex items-center justify-center gap-2 min-h-[44px] border-2 border-slate-300 mt-4"
                  >
                    <Images size={18} className="md:w-6 md:h-6" /> {t('kiosk.viewEventGallery')}
                  </button>
                )}
             </div>
           ) : view === 'delivery' ? (
             <div className="text-center space-y-2 md:space-y-4 pb-2">
                <div
                  className="h-12 w-12 md:h-24 md:w-24 rounded-full flex items-center justify-center mx-auto mb-3 md:mb-6 shadow-lg"
                  style={{
                    backgroundColor: colors.primary,
                    boxShadow: `0 10px 30px ${colors.primary}50`,
                  }}
                >
                    <Check size={24} className="md:w-12 md:h-12 text-white" />
                </div>
                <h2 className="text-xl md:text-4xl text-slate-900 font-bold">{t('kiosk.sent')}</h2>
                <p className="text-sm md:text-base text-slate-600">{t('kiosk.checkYourPhone')}</p>
                {errorMsg && (
                  <div className="w-full p-2 md:p-3 bg-red-100 border-2 border-red-300 rounded-lg text-red-800 text-center text-xs md:text-sm">
                    {errorMsg}
                  </div>
                )}

                <div className="pt-2 md:pt-4 space-y-2 md:space-y-3">
                  <button
                    onClick={() => setView('result')}
                    className="w-full bg-slate-900 text-white font-bold text-sm md:text-lg py-3 md:py-4 rounded-xl hover:bg-slate-800 transition-colors flex items-center justify-center gap-2 min-h-[44px]"
                  >
                    <RefreshCw size={18} className="md:w-6 md:h-6" /> {t('kiosk.sendToAnother')}
                  </button>

                  {event.downloadEnabled !== false && (
                  <button
                    onClick={handleDownload}
                    className="w-full text-white font-bold text-sm md:text-lg py-3 md:py-4 rounded-xl transition-all flex items-center justify-center gap-2 min-h-[44px]"
                    style={{
                      backgroundColor: colors.primary,
                      boxShadow: `0 10px 25px ${colors.primary}50`,
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.opacity = '0.9'}
                    onMouseLeave={(e) => e.currentTarget.style.opacity = '1'}
                  >
                    <Download size={18} className="md:w-6 md:h-6" /> {t('kiosk.downloadPhoto')}
                  </button>
                  )}

                  {renderPrintControls()}
                </div>

                {shareUrl && shareUrl.length < 500 && event.qrSharingEnabled !== false && (
                  (() => {
                    const otherMethodsEnabled = event.downloadEnabled !== false || event.smsEnabled !== false || event.whatsappEnabled || event.emailEnabled;
                    const qrIsPrimary = !otherMethodsEnabled;
                    return (
                      <div className={`border-t border-slate-300 ${qrIsPrimary ? 'pt-3 md:pt-5' : 'pt-2 md:pt-4'}`}>
                          <div className={`bg-slate-50 rounded-xl border-2 border-slate-300 ${
                            qrIsPrimary
                              ? 'flex flex-col items-center text-center p-4 md:p-8 gap-3 md:gap-4'
                              : 'flex items-center gap-2 md:gap-4 p-2 md:p-4'
                          }`}>
                              <div className={`bg-white rounded-lg flex-shrink-0 border border-slate-300 ${
                                qrIsPrimary ? 'p-3 md:p-4' : 'p-1 md:p-2'
                              }`}>
                                  <QRCodeSVG
                                    value={shareUrl}
                                    size={qrIsPrimary ? 180 : 50}
                                    level="M"
                                    includeMargin={false}
                                    className={qrIsPrimary ? '' : 'md:w-20 md:h-20'}
                                  />
                              </div>
                              <div className={qrIsPrimary ? 'text-center' : ''}>
                                  <p className={`text-slate-900 font-bold ${qrIsPrimary ? 'text-lg md:text-2xl' : 'text-xs md:text-base'}`}>{t('kiosk.scanForInstantAccess')}</p>
                                  <p className={`text-slate-600 ${qrIsPrimary ? 'text-sm md:text-base mt-1' : 'text-xs'}`}>{t('kiosk.noPhoneRequired')}</p>
                              </div>
                          </div>
                      </div>
                    );
                  })()
                )}

                {event.galleryEnabled && !event.privateSharingMode && event.smugmugGalleryUrl && (
                  <button
                    onClick={() => window.open(event.smugmugGalleryUrl!, '_blank', 'noopener,noreferrer')}
                    className="w-full bg-slate-100 hover:bg-slate-200 text-slate-900 font-bold text-sm md:text-lg py-3 md:py-4 rounded-xl transition-colors flex items-center justify-center gap-2 min-h-[44px] border-2 border-slate-300"
                  >
                    <Images size={18} className="md:w-6 md:h-6" /> {t('kiosk.viewEventGallery')}
                  </button>
                )}

                <p className="text-xs md:text-sm text-slate-500 mt-2 md:mt-4">{t('kiosk.startingOverIn', { seconds: deliveryCountdown })}</p>
                {event.hideSkipStartOver !== true && (
                  <button onClick={resetKiosk} className="text-xs md:text-sm text-slate-600 hover:text-slate-900 py-2">
                    {t('kiosk.startOverNow')}
                  </button>
                )}

                {event.showAccountPromo !== false && (
                  <div className="mt-3 pt-3 md:mt-4 md:pt-4 border-t border-slate-300">
                    <p className="text-xs md:text-sm text-slate-600 mb-3">{t('kiosk.wantToCreate')}</p>
                    <a
                      href="/"
                      className="inline-block bg-slate-900 hover:bg-slate-800 text-white text-xs md:text-sm font-bold px-4 py-2 rounded-lg transition-all"
                    >
                      {t('kiosk.getYourOwnAccount')}
                    </a>
                  </div>
                )}
             </div>
           ) : (
             <>
                <div>
                    <h2 className="text-xl md:text-3xl lg:text-4xl text-slate-900 font-display font-bold mb-1 md:mb-2">{t('kiosk.getYourPhoto')}</h2>
                    <p className="text-xs md:text-base text-slate-600">
                      {!shareUrl ? t('kiosk.downloadNow') : event.downloadEnabled !== false ? t('kiosk.downloadNowOrSent') : t('kiosk.getItSent')}
                    </p>
                </div>

                {errorMsg && (
                  <div className="w-full p-2 md:p-3 bg-red-100 border-2 border-red-300 rounded-lg text-red-800 text-center text-xs md:text-sm">
                    {errorMsg}
                  </div>
                )}

                {event.downloadEnabled !== false && (
                <button
                    onClick={handleDownload}
                    className="w-full text-white font-bold text-sm md:text-lg lg:text-xl py-3 md:py-4 lg:py-5 rounded-xl transition-all flex items-center justify-center gap-2 md:gap-3 min-h-[44px]"
                    style={{
                      backgroundColor: colors.primary,
                      boxShadow: `0 10px 25px ${colors.primary}50`,
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.opacity = '0.9'}
                    onMouseLeave={(e) => e.currentTarget.style.opacity = '1'}
                >
                    <Download size={18} className="md:w-6 md:h-6" /> {t('kiosk.downloadNowBtn')}
                </button>
                )}

                {renderPrintControls()}

                {shareUrl && (event.smsEnabled !== false || event.whatsappEnabled || event.emailEnabled) && (
                  <div className="relative py-1">
                    <div className="absolute inset-0 flex items-center">
                        <div className="w-full border-t border-slate-300"></div>
                    </div>
                    <div className="relative flex justify-center text-xs">
                        <span className="px-2 md:px-4 bg-white text-slate-500">{t('kiosk.orGetItSent')}</span>
                    </div>
                  </div>
                )}

                {shareUrl && event.smsEnabled !== false && (
                  <div className="space-y-1.5 md:space-y-4">
                    <label className="text-xs font-bold text-slate-600 uppercase tracking-wider flex items-center gap-2">
                      <Smartphone size={14} /> {t('kiosk.sms')}
                    </label>
                    <input
                        type="tel"
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value)}
                        placeholder="(555) 123-4567"
                        className="w-full bg-white border-2 border-slate-300 rounded-xl px-3 md:px-6 py-2.5 md:py-4 text-base md:text-xl lg:text-2xl text-slate-900 focus:outline-none placeholder-slate-400 font-mono min-h-[44px]"
                        style={{
                          borderColor: phoneNumber ? colors.accent : undefined,
                        }}
                        onFocus={(e) => e.currentTarget.style.borderColor = colors.accent}
                        onBlur={(e) => {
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
                        disabled={smsSending || phoneNumber.length < 10 || !shareUrl}
                        className="w-full bg-slate-900 text-white font-bold text-sm md:text-lg lg:text-xl py-3 md:py-4 lg:py-5 rounded-xl hover:bg-slate-800 active:bg-slate-800 transition-colors flex items-center justify-center gap-2 md:gap-3 disabled:opacity-50 min-h-[44px]"
                    >
                        {!shareUrl ? t('kiosk.preparingLink') : smsSending ? t('kiosk.sending') : <><Send size={18} className="md:w-6 md:h-6" /> {t('kiosk.sendSms')}</>}
                    </button>
                  </div>
                )}

                {shareUrl && event.whatsappEnabled && (
                  <div className="space-y-1.5 md:space-y-4">
                    <button
                        type="button"
                        onClick={handleSendWhatsApp}
                        disabled={!shareUrl}
                        className="w-full bg-green-600 text-white font-bold text-sm md:text-lg lg:text-xl py-3 md:py-4 lg:py-5 rounded-xl hover:bg-green-700 active:bg-green-700 transition-colors flex items-center justify-center gap-2 md:gap-3 disabled:opacity-50 min-h-[44px]"
                    >
                        {!shareUrl ? t('kiosk.preparingLink') : <><MessageCircle size={18} className="md:w-6 md:h-6" /> {t('kiosk.sendViaWhatsApp')}</>}
                    </button>
                    <p className="text-xs text-slate-500 text-center px-2">
                      {t('kiosk.whatsappConsent')}
                    </p>
                  </div>
                )}

                {shareUrl && event.emailEnabled && (
                  <div className="space-y-1.5 md:space-y-4">
                    <label className="text-xs font-bold text-slate-600 uppercase tracking-wider flex items-center gap-2">
                      <Mail size={14} /> {t('kiosk.email')}
                    </label>
                    <input
                        type="email"
                        value={emailAddress}
                        onChange={(e) => setEmailAddress(e.target.value)}
                        placeholder="your@email.com"
                        className="w-full bg-white border-2 border-slate-300 rounded-xl px-3 md:px-6 py-2.5 md:py-4 text-base md:text-xl lg:text-2xl text-slate-900 focus:outline-none placeholder-slate-400 min-h-[44px]"
                        style={{
                          borderColor: emailAddress ? colors.accent : undefined,
                        }}
                        onFocus={(e) => e.currentTarget.style.borderColor = colors.accent}
                        onBlur={(e) => {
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
                        disabled={emailSending || !isValidGuestEmail(emailAddress) || !shareUrl}
                        className="w-full bg-blue-600 text-white font-bold text-sm md:text-lg lg:text-xl py-3 md:py-4 lg:py-5 rounded-xl hover:bg-blue-700 active:bg-blue-700 transition-colors flex items-center justify-center gap-2 md:gap-3 disabled:opacity-50 min-h-[44px]"
                    >
                        {!shareUrl ? t('kiosk.preparingLink') : emailSending ? t('kiosk.sending') : <><Mail size={18} className="md:w-6 md:h-6" /> {t('kiosk.sendViaEmail')}</>}
                    </button>
                  </div>
                )}

                {shareUrl && shareUrl.length < 500 && event.qrSharingEnabled !== false && (
                  (() => {
                    const otherMethodsEnabled = event.downloadEnabled !== false || event.smsEnabled !== false || event.whatsappEnabled || event.emailEnabled;
                    const qrIsPrimary = !otherMethodsEnabled;
                    return (
                      <div className={`border-t border-slate-300 ${qrIsPrimary ? 'pt-3 md:pt-5' : 'pt-2 md:pt-4'}`}>
                          <div className={`bg-slate-50 rounded-xl border-2 border-slate-300 ${
                            qrIsPrimary
                              ? 'flex flex-col items-center text-center p-4 md:p-8 gap-3 md:gap-4'
                              : 'flex items-center gap-2 md:gap-4 p-2 md:p-4'
                          }`}>
                              <div className={`bg-white rounded-lg flex-shrink-0 border border-slate-300 ${
                                qrIsPrimary ? 'p-3 md:p-4' : 'p-1 md:p-2'
                              }`}>
                                  <QRCodeSVG
                                    value={shareUrl}
                                    size={qrIsPrimary ? 180 : 50}
                                    level="M"
                                    includeMargin={false}
                                    className={qrIsPrimary ? '' : 'md:w-20 md:h-20'}
                                  />
                              </div>
                              <div className={qrIsPrimary ? 'text-center' : ''}>
                                  <p className={`text-slate-900 font-bold ${qrIsPrimary ? 'text-lg md:text-2xl' : 'text-xs md:text-base'}`}>{t('kiosk.scanForInstantAccess')}</p>
                                  <p className={`text-slate-600 ${qrIsPrimary ? 'text-sm md:text-base mt-1' : 'text-xs'}`}>{t('kiosk.noPhoneRequired')}</p>
                              </div>
                          </div>
                      </div>
                    );
                  })()
                )}

                {event.galleryEnabled && !event.privateSharingMode && event.smugmugGalleryUrl && (
                  <button
                    onClick={() => window.open(event.smugmugGalleryUrl!, '_blank', 'noopener,noreferrer')}
                    className="w-full bg-slate-100 hover:bg-slate-200 text-slate-900 font-bold text-sm md:text-lg py-3 md:py-4 rounded-xl transition-colors flex items-center justify-center gap-2 min-h-[44px] border-2 border-slate-300"
                  >
                    <Images size={18} className="md:w-6 md:h-6" /> {t('kiosk.viewEventGallery')}
                  </button>
                )}

                {event.hideSkipStartOver !== true && (
                  <button onClick={resetKiosk} className="text-center text-xs md:text-base text-slate-600 hover:text-slate-900 active:text-slate-900 py-2">
                      {t('kiosk.skipStartOver')}
                  </button>
                )}

                {event.showAccountPromo !== false && (
                  <div className="mt-3 pt-3 md:mt-4 md:pt-4 border-t border-slate-300">
                    <p className="text-xs md:text-sm text-slate-600 mb-3">{t('kiosk.wantToCreate')}</p>
                    <a
                      href="/"
                      className="inline-block bg-slate-900 hover:bg-slate-800 text-white text-xs md:text-sm font-bold px-4 py-2 rounded-lg transition-all"
                    >
                      {t('kiosk.getYourOwnAccount')}
                    </a>
                  </div>
                )}
             </>
           )}
        </div>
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
