import type { CardLayoutConfig, CardSheetMedia } from './lib/cardLayout';
import type { GuestTheme } from './lib/guestTheme';
export enum UserRole {
  USER = 'user',
  ADMIN = 'admin'
}

export interface UserProfile {
  id: string;
  email: string;
  fullName?: string;
  display_name?: string | null;
  profile_picture_url?: string | null;
  bio?: string | null;
  role: UserRole;
  subscriptionStatus: string;
  subscriptionTierId?: string;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  subscriptionStartDate?: string;
  subscriptionEndDate?: string;
  dropbox_app_key?: string;
  dropbox_app_secret?: string;
  dropbox_access_token?: string;
  dropbox_refresh_token?: string;
  timezone?: string;
  onboardingCompleted?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserCredits {
  id: string;
  userId: string;
  images_limit: number;
  images_used: number;
  sms_limit: number;
  sms_used: number;
  events_limit: number;
  reset_date: string;
  subscription_credits: number;
  purchased_credits: number;
  event_credits: number;
  image_credits: number;
  total_credits: number;
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionTier {
  id: string;
  name: string;
  billingPeriod: 'monthly' | 'annual';
  priceCents: number;
  creditsPerPeriod: number;
  rolloverEnabled: boolean;
  features: string[];
  isActive: boolean;
  displayOrder: number;
  stripePriceId?: string;
  stripeProductId?: string;
}

export interface AddOn {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  stripePriceId?: string;
  stripeProductId?: string;
  isActive: boolean;
  displayOrder: number;
}

export interface EventPass {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  credits: number;
  validityHours: number;
  stripePriceId?: string;
  stripeProductId?: string;
  isActive: boolean;
  displayOrder: number;
}

export interface UserEventPass {
  id: string;
  userId: string;
  tierId: string;
  tierName: string;
  durationHours: number;
  purchasedAt: string;
  activatedAt?: string;
  eventId?: string;
  expiresAt?: string;
  isActive: boolean;
}

export interface UserSubscriptionType {
  subscriptionType: 'subscription' | 'event_pass' | 'free';
  tierName: string;
  hasActiveSub: boolean;
  hasAvailablePasses: boolean;
}

export interface EventTimeValidation {
  isValid: boolean;
  errorMessage?: string;
  restrictionType: string;
}

export interface ConcurrentEventLimit {
  canCreate: boolean;
  currentCount: number;
  limitCount: number;
  errorMessage?: string;
}

export interface UserSettings {
  dropboxAppKey?: string | null;
  dropboxAppSecret?: string | null;
  dropboxAccessToken?: string | null;
  dropboxRefreshToken?: string | null;
  dropboxTokenExpiresAt?: string | null;
  dropboxEnabled?: boolean;
  accountLanguage?: string;
}

export interface PromptTranslation {
  id?: string;
  promptId: string;
  languageCode: string;
  name: string;
  description?: string;
}

export interface KioskTextOverride {
  id?: string;
  eventId: string;
  languageCode: string;
  textKey: string;
  textValue: string;
}

export interface GlobalSettings {
  dropboxAppKey?: string;
  dropboxAppSecret?: string;
  twilioAccountSid?: string;
  /** Never populated from the server — only sent when admin types a new token */
  twilioAuthToken?: string;
  twilioTokenSet?: boolean;
  twilioPhoneNumber?: string;
  twilioEnabled?: boolean;
  /** Never populated from the server — only sent when admin types a new key */
  geminiApiKey?: string;
  geminiKeySet?: boolean;
  geminiEnabled?: boolean;
  geminiModel?: string;
  geminiResolution?: '1K' | '2K' | '4K';
  /** Never populated from the server — only sent when clearing the SmugMug connection */
  smugmugOauthToken?: string;
  /** Never populated from the server — only sent when clearing the SmugMug connection */
  smugmugOauthTokenSecret?: string;
  smugmugUserNickname?: string;
  smugmugConnectionStatus?: string;
  smugmugUsername?: string;
  libraryWebhookUrl?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpUsername?: string;
  /** Never populated from the server — only sent when admin types a new password */
  smtpPassword?: string;
  smtpPasswordSet?: boolean;
  smtpFromEmail?: string;
  smtpFromName?: string;
  smtpEnabled?: boolean;
}

/** 'random' = Random Selection: hidden from guests, one of `options` is picked per generation. */
export type CustomFieldType = 'text' | 'textarea' | 'number' | 'select' | 'color' | 'checkbox' | 'random' | 'card_layout';

export interface PromptCustomField {
  id: string;
  label: string;
  placeholder: string;
  type: CustomFieldType;
  options?: string[];
  aiGenerated?: boolean;
  aiPrompt?: string;
  required?: boolean;
  trueLabel?: string;
  falseLabel?: string;
  /** Longest answer a guest may type (characters). Card text is also clamped to it. */
  maxLength?: number;
  /** Only on the hidden 'card_layout' entry of a trading card prompt. */
  cardLayout?: CardLayoutConfig;
}

export interface ReferenceImage {
  url: string;
  strength?: number;
  /** Optional per-reference role (see supabase/functions/gemini-generate-image/referenceRoles.ts). Missing = today's style-only behaviour. */
  role?: string | null;
  /** Free-text label for role "custom". */
  roleLabel?: string | null;
  /** Optional free-text instruction for any non-style role. */
  roleNote?: string | null;
}

export interface Prompt {
  id: string;
  name: string;
  description: string;
  previewImage: string;
  referenceImage?: string;
  referenceImages?: ReferenceImage[];
  referenceStrength?: number;
  promptText: string;
  category: string;
  isPublic: boolean;
  isActive?: boolean;
  userId?: string;
  tags?: string[];
  customFields?: PromptCustomField[];
  /** NULL/undefined = use event-level or account-level model */
  geminiModel?: string | null;
  mode?: 'photo' | 'sticker' | 'video' | 'card';
  subcategory?: string;
  /**
   * Event-scoped overlay override (event_prompts.overlay_mode / overlay_url).
   * Only set when the prompt was loaded through an event; never written to the shared prompts row.
   * 'event' (default) = use the event overlay, 'custom' = use eventOverlayUrl, 'none' = no overlay.
   */
  eventOverlayMode?: 'event' | 'custom' | 'none';
  eventOverlayUrl?: string | null;
}

export type AspectRatio = 'square' | '3:4' | '4:3' | '9:16' | '16:9' | '2:3' | '3:2' | '4:5';

export interface Event {
  id: string;
  name: string;
  date: string;
  city: string;
  isActive: boolean;
  passcode: string;
  prompts: Prompt[];
  userId?: string | null;
  userName?: string;
  userEmail?: string;
  createdByEmail?: string;
  aspectRatio?: AspectRatio;
  backgroundImageUrl?: string;
  logoUrl?: string;
  overlayImageUrl?: string;
  primaryColor?: string;
  secondaryColor?: string;
  accentColor?: string;
  hideLogo?: boolean;
  hideEventName?: boolean;
  logoPosition?: 'top-left' | 'center' | 'top-right';
  logoSize?: 'small' | 'medium' | 'large' | 'extra-large';
  startDatetime?: string;
  endDatetime?: string;
  smsMessage?: string;
  smugmugGalleryKey?: string;
  smugmugGalleryUrl?: string;
  uploadOriginalsToGallery?: boolean;
  passId?: string;
  passExpiresAt?: string;
  eventSource?: 'subscription' | 'event_pass' | 'admin';
  limitPhotosPerDevice?: boolean;
  maxPhotosPerDevice?: number;
  qrAccessEnabled?: boolean;
  galleryEnabled?: boolean;
  showAccountPromo?: boolean;
  hideSkipStartOver?: boolean;
  /**
   * Kiosk capture: guests may upload or drop a pre-taken photo.
   * Missing/undefined is treated as true (including before the DB column exists).
   */
  allowPhotoUpload?: boolean;
  /** Guest Regenerate: show a Regenerate button on the sharing screen (default false). */
  allowGuestRegenerate?: boolean;
  /** Guest Regenerate: max regenerations per guest photo, 1-10 (default 2). */
  maxGuestRegenerations?: number;
  /** Guest Regenerate: hide Regenerate once the guest has shared (default true). */
  hideRegenerateAfterShare?: boolean;
  smsEnabled?: boolean;
  whatsappEnabled?: boolean;
  emailEnabled?: boolean;
  emailSubject?: string;
  emailBody?: string;
  downloadEnabled?: boolean;
  qrSharingEnabled?: boolean;
  kioskLanguage?: string;
  kioskLanguages?: string[];
  hideLanguageSelector?: boolean;
  defaultKioskLanguage?: string;
  fullscreenEnabled?: boolean;
  kioskPasscode?: string;
  timezone?: string;
  imageResolution?: '1K' | '2K' | '4K' | null;
  /** NULL / omitted = use global_settings.gemini_model. 'latest' maps to Nano Banana 3 at generation time. */
  geminiModel?: string | null;
  disclaimerEnabled?: boolean;
  disclaimerText?: string;
  privateSharingMode?: boolean;
  skipCleanVersion?: boolean;
  photoRetentionDays?: number | null;
  sharingScreenTimeout?: number | null;
  enabledModes?: string[];
  /** Documentation baseline. Analytics ignore generations at or before this time. */
  analyticsResetAt?: string | null;
  creditLimit?: number | null;
  creditsUsed?: number;
  /**
   * Admin-only. When true, the kiosk skips account-balance and event-cap checks,
   * does not deduct at either level, and does not send low-credit warning emails.
   * Missing/undefined is treated as false (including before the DB column exists).
   */
  unlimitedCredits?: boolean;
  /** Guest printing. Absent or false until the print columns exist and an operator turns it on. */
  printEnabled?: boolean;
  printPaperSize?: '4x6' | '6x4' | '2x6' | '5x7' | '6x8' | '6x6' | '6x9';
  printCut?: 'none' | '2inch';
  printDelivery?: 'button' | 'auto';
  printMaxCopies?: number;
  printEventLimit?: number | null;
  /** Trading card sheet media. '5x7' (default): two cards per sheet, printer cuts. '4x6': one card per sheet, staff trim and fold. */
  cardSheetMedia?: CardSheetMedia;
  /** Optional per-event guest experience branding theme (styles kiosk screens only; separate from overlays). */
  guestTheme?: GuestTheme | null;
}

export interface EventAccessCode {
  id: string;
  eventId: string;
  token: string;
  isUsed: boolean;
  redeemedAt?: string | null;
  redeemedIp?: string | null;
  redeemedDeviceToken?: string | null;
  createdAt: string;
  batchId?: string;
}

export interface AccessCodeRedemptionResult {
  status: 'success' | 'already_used' | 'invalid' | 'disabled';
  passcode?: string;
  eventName?: string;
  message?: string;
}

export interface DeviceUsageEntry {
  id: string;
  deviceId: string;
  deviceToken: string;
  ipAddress: string | null;
  photoCount: number;
  lastInteractionAt: string;
  createdAt: string;
}

export interface DeviceLimitCheckResult {
  allowed: boolean;
  limitEnabled: boolean;
  photoCount: number;
  maxPhotos: number;
  remaining: number | null;
}

export interface GeneratedImage {
  id: string;
  url: string;
  originalUrl: string;
  promptName: string;
  createdAt: string;
  status: 'processing' | 'completed' | 'failed';
}