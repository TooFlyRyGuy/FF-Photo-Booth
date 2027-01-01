import { Event, Prompt, UserProfile, UserCredits, GlobalSettings, UserEventPass, UserSubscriptionType, EventTimeValidation, ConcurrentEventLimit, DeviceUsageEntry, DeviceLimitCheckResult, EventAccessCode, AccessCodeRedemptionResult, PromptTranslation, KioskTextOverride } from '../types';
import { supabase, supabasePublic } from '../lib/supabase';
import { withTimeout } from '../lib/withTimeout';
import { eventPhotoEmailImageUrl } from '../lib/smugmugImage';
import { addHours } from './timezoneService';
import { buildEventPromptRows, promptOverlayFieldsFromRow } from '../lib/overlayResolve';
import { eventPrintColumns, isMissingPrintSchema, readEventPrintSettings } from '../lib/printStation';
import { GUEST_REGENERATE_COLUMNS, guestRegenerateColumns, readGuestRegenerateSettings } from '../lib/guestRegenerate';
import { ALLOW_PHOTO_UPLOAD_COLUMN, allowPhotoUploadColumn, readAllowPhotoUpload } from '../lib/allowPhotoUpload';
import { GUEST_THEME_COLUMN, guestThemeColumnPayload, readGuestThemeFromRow } from '../lib/guestTheme';
import { EVENT_IMAGE_COLUMNS, EVENT_IMAGE_FIELDS, EVENT_IMAGE_KEYS, EventImageValues, changedEventImageKeys, generateEventId, isInlineImage, pickEventImages } from '../lib/eventAssets';
import { hostInlineEventImage } from './eventAssets';
import {
  firstRpcRow,
  isMissingFunctionError,
  isPermissionDeniedError,
  withOpenedPasscode,
  withoutColumn,
} from '../lib/kioskPasscodeLookup';
import { ensureSmugMugGalleryForEvent } from '../lib/smugmugAutoGallery';
import { smsMessageForNewEvent } from '../lib/smsMessage';
import {
  aggregateDocumentedChartData,
  aggregateDocumentedEventAnalytics,
  filterImageIdsForDocumentedStats,
} from '../lib/eventAnalytics';

let cachedUserId: string | null = null;
let cacheTimestamp: number | null = null;
const CACHE_TTL = 60000;

let cachedPrompts: Prompt[] | null = null;
let promptsCacheTimestamp: number | null = null;
const PROMPTS_CACHE_TTL = 300000;

let cachedEvents: Event[] | null = null;
let eventsCacheTimestamp: number | null = null;
const EVENTS_CACHE_TTL = 120000;

let cachedGlobalSettings: GlobalSettings | null = null;
let globalSettingsCacheTimestamp: number | null = null;
const GLOBAL_SETTINGS_CACHE_TTL = 60000;

const AUTH_LOOKUP_TIMEOUT_MS = 10000;

type SessionUser = {
  id: string;
  email?: string;
  user_metadata?: { full_name?: string };
};

let sessionUserLookup: Promise<SessionUser | null> | null = null;
let cachedSessionUser: SessionUser | null = null;
let sessionCacheGeneration = 0;

/**
 * Reads the signed-in user from the local session. Dashboard startup used to call
 * `getUser()` many times; each call hits `/auth/v1/user` and takes the auth lock.
 * RLS still enforces access from the JWT on every query, so the session user id
 * is enough for these client reads.
 */
const getSessionUser = async (): Promise<SessionUser | null> => {
  if (cachedSessionUser && cacheTimestamp && Date.now() - cacheTimestamp < CACHE_TTL) {
    return cachedSessionUser;
  }

  if (!sessionUserLookup) {
    const generation = sessionCacheGeneration;
    sessionUserLookup = (async () => {
      try {
        const { data: { session }, error } = await withTimeout(
          supabase.auth.getSession(),
          AUTH_LOOKUP_TIMEOUT_MS,
          'Session lookup timed out',
        );

        if (generation !== sessionCacheGeneration) {
          return session?.user ?? null;
        }

        if (error) {
          console.error('Error fetching session:', error);
          return null;
        }

        const user = session?.user ?? null;
        if (user) {
          cachedSessionUser = user;
          cachedUserId = user.id;
          cacheTimestamp = Date.now();
          return user;
        }

        return null;
      } catch (error) {
        console.error('Failed to fetch session user:', error);
        return null;
      } finally {
        if (generation === sessionCacheGeneration) {
          sessionUserLookup = null;
        }
      }
    })();
  }

  return sessionUserLookup;
};

const getUserId = async (): Promise<string | null> => {
  if (cachedUserId && cacheTimestamp && Date.now() - cacheTimestamp < CACHE_TTL) {
    return cachedUserId;
  }

  const user = await getSessionUser();
  return user?.id ?? null;
};

export const clearUserCache = () => {
  sessionCacheGeneration += 1;
  cachedUserId = null;
  cachedSessionUser = null;
  cacheTimestamp = null;
  sessionUserLookup = null;
};

export const clearPromptsCache = () => {
  cachedPrompts = null;
  promptsCacheTimestamp = null;
};

export const clearEventsCache = () => {
  cachedEvents = null;
  eventsCacheTimestamp = null;
};

/**
 * Every events column the app reads for one event (the editor and the kiosk), written out instead of
 * select('*') so a load never drags along columns the app does not use (display_*, idle_*, ...).
 * The three image columns are listed separately: since they now hold Storage URLs they are small,
 * but the admin events list leaves them out because it never shows them.
 */
const EVENT_SETTINGS_COLUMNS = [
  'id', 'name', 'event_date', 'city', 'is_active', 'passcode', 'user_id', 'aspect_ratio',
  'primary_color', 'secondary_color', 'accent_color', 'hide_logo', 'hide_event_name', 'logo_position', 'logo_size',
  'start_datetime', 'end_datetime', 'sms_message', 'smugmug_gallery_key', 'smugmug_gallery_url',
  'upload_originals_to_gallery', 'limit_photos_per_device', 'max_photos_per_device', 'qr_access_enabled',
  'gallery_enabled', 'show_account_promo', 'hide_skip_start_over', 'sms_enabled', 'whatsapp_enabled',
  'email_enabled', 'email_subject', 'email_body', 'download_enabled', 'qr_sharing_enabled', 'kiosk_language',
  'kiosk_languages', 'hide_language_selector', 'default_kiosk_language', 'fullscreen_enabled', 'kiosk_passcode',
  'disclaimer_enabled', 'disclaimer_text', 'timezone', 'image_resolution', 'gemini_model', 'private_sharing_mode',
  'skip_clean_version', 'photo_retention_days', 'sharing_screen_timeout', 'enabled_modes', 'analytics_reset_at',
  'credit_limit', 'credits_used', 'unlimited_credits',
  'print_enabled', 'print_paper_size', 'print_cut', 'print_delivery', 'print_max_copies', 'print_event_limit',
  'card_sheet_media',
  ALLOW_PHOTO_UPLOAD_COLUMN,
  ...GUEST_REGENERATE_COLUMNS,
  GUEST_THEME_COLUMN,
];
const EVENT_IMAGE_COLUMN_LIST = Object.values(EVENT_IMAGE_COLUMNS);
const EVENT_FULL_COLUMNS = [...EVENT_SETTINGS_COLUMNS, ...EVENT_IMAGE_COLUMN_LIST].join(', ');
// Same list without passcode. Used only if anon is refused the passcode column (Section C2):
// anon can no longer read events.passcode, and select('*') would be refused for the same reason.
const EVENT_FULL_COLUMNS_WITHOUT_PASSCODE = withoutColumn(EVENT_FULL_COLUMNS, 'passcode');

const isMissingColumnError = (error: { code?: string; message?: string } | null | undefined): boolean =>
  Boolean(error) && (error!.code === '42703' || error!.code === 'PGRST204' || /column .* does not exist/i.test(error!.message || ''));

/**
 * Image values as last loaded from the database, per event id. saveEvent compares against this so it
 * only writes the image columns that actually changed (an unchanged 4 MB overlay is not sent again).
 * Not present (event never loaded in this session) means "write everything", the old behavior.
 */
const loadedEventImages = new Map<string, EventImageValues>();

export const clearGlobalSettingsCache = () => {
  cachedGlobalSettings = null;
  globalSettingsCacheTimestamp = null;
};

const base64ToBlob = (base64: string): Blob => {
  const parts = base64.split(';base64,');
  const contentType = parts[0].split(':')[1];
  const raw = window.atob(parts[1]);
  const rawLength = raw.length;
  const uInt8Array = new Uint8Array(rawLength);

  for (let i = 0; i < rawLength; ++i) {
    uInt8Array[i] = raw.charCodeAt(i);
  }

  return new Blob([uInt8Array], { type: contentType });
};

const uploadImageToStorage = async (
  base64Image: string,
  folder: 'preview' | 'reference',
  promptId?: string
): Promise<string> => {
  if (!base64Image || !base64Image.startsWith('data:image')) {
    throw new Error('Invalid image data');
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = base64Image;
  });

  const canvas = document.createElement('canvas');

  let targetWidth = img.width;
  let targetHeight = img.height;

  if (folder === 'preview') {
    const maxWidth = 800;
    if (img.width > maxWidth) {
      targetWidth = maxWidth;
      targetHeight = (img.height * maxWidth) / img.width;
    }
  } else if (folder === 'reference') {
    const maxWidth = 1920;
    if (img.width > maxWidth) {
      targetWidth = maxWidth;
      targetHeight = (img.height * maxWidth) / img.width;
    }
  }

  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to get canvas context');
  }

  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
  const imageToUpload = canvas.toDataURL('image/jpeg', 0.85);

  const blob = base64ToBlob(imageToUpload);
  const timestamp = Date.now();
  const randomId = Math.random().toString(36).substring(7);
  const fileName = promptId
    ? `${folder}/${promptId}_${timestamp}.jpg`
    : `${folder}/${timestamp}_${randomId}.jpg`;

  const { data, error } = await supabase.storage
    .from('prompt-images')
    .upload(fileName, blob, {
      contentType: 'image/jpeg',
      upsert: false,
    });

  if (error) {
    console.error('Failed to upload image to storage:', error);
    throw new Error(`Failed to upload image: ${error.message}`);
  }

  const { data: { publicUrl } } = supabase.storage
    .from('prompt-images')
    .getPublicUrl(data.path);

  console.log(`✅ Uploaded image to storage: ${publicUrl}`);
  return publicUrl;
};

const deleteImageFromStorage = async (imageUrl: string): Promise<void> => {
  if (!imageUrl || !imageUrl.includes('prompt-images')) {
    return;
  }

  try {
    const urlParts = imageUrl.split('/prompt-images/');
    if (urlParts.length !== 2) return;

    const filePath = urlParts[1];

    const { error } = await supabase.storage
      .from('prompt-images')
      .remove([filePath]);

    if (error) {
      console.error('Failed to delete image from storage:', error);
    } else {
      console.log(`✅ Deleted image from storage: ${filePath}`);
    }
  } catch (error) {
    console.error('Error deleting image from storage:', error);
  }
};

export const getUserProfile = async (): Promise<UserProfile> => {
  try {
    const user = await getSessionUser();

    if (!user) {
      throw new Error('User not authenticated');
    }

    const { data: profileData, error } = await supabase
      .from('user_profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();

    if (error) {
      console.error('Profile fetch error:', error);
      throw new Error(`Failed to fetch user profile: ${error.message}`);
    }

    let profile = profileData;

    if (!profile) {
      const { data: newProfile, error: insertError } = await supabase
        .from('user_profiles')
        .insert({
          id: user.id,
          email: user.email || '',
          full_name: user.user_metadata?.full_name || '',
          role: 'user',
          subscription_status: 'inactive',
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        })
        .select()
        .maybeSingle();

      if (insertError) {
        throw new Error(`Failed to create user profile: ${insertError.message}`);
      }

      if (!newProfile) {
        throw new Error('User profile could not be created');
      }

      profile = newProfile;
    }

    return {
      id: profile.id,
      email: profile.email,
      fullName: profile.full_name,
      role: profile.role || 'user',
      subscriptionStatus: profile.subscription_status,
      subscriptionTierId: profile.subscription_tier_id,
      stripeCustomerId: profile.stripe_customer_id,
      stripeSubscriptionId: profile.stripe_subscription_id,
      subscriptionStartDate: profile.subscription_start_date,
      subscriptionEndDate: profile.subscription_end_date,
      timezone: profile.timezone || 'UTC',
      onboardingCompleted: profile.onboarding_completed || false,
      createdAt: profile.created_at,
      updatedAt: profile.updated_at,
    };
  } catch (error) {
    console.error('getUserProfile failed:', error);
    throw error;
  }
};

export const completeOnboarding = async (): Promise<void> => {
  const user = await getSessionUser();
  if (!user) throw new Error('User not authenticated');

  const { error } = await supabase
    .from('user_profiles')
    .update({ onboarding_completed: true, updated_at: new Date().toISOString() })
    .eq('id', user.id);

  if (error) {
    console.error('Failed to complete onboarding:', error);
    throw error;
  }
};

export const getUserCredits = async (): Promise<UserCredits> => {
  const user = await getSessionUser();

  if (!user) {
    throw new Error('User not authenticated');
  }

  let { data: creditsData, error } = await supabase
    .from('user_credits')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to fetch user credits: ${error.message}`);
  }

  if (!creditsData) {
    const { data: newCredits, error: insertError } = await supabase
      .from('user_credits')
      .insert({
        user_id: user.id,
        images_limit: 10,
        images_used: 0,
        sms_limit: 5,
        sms_used: 0,
        events_limit: 1,
        reset_date: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).toISOString()
      })
      .select()
      .single();

    if (insertError) {
      throw new Error(`Failed to create user credits: ${insertError.message}`);
    }

    creditsData = newCredits;
  }

  const subscription_credits = creditsData.subscription_credits || 0;
  const purchased_credits = creditsData.purchased_credits || 0;
  const event_credits = creditsData.event_credits || 0;
  const image_credits = subscription_credits + purchased_credits;
  const total_credits = image_credits + event_credits;

  return {
    id: creditsData.id,
    userId: creditsData.user_id,
    images_limit: creditsData.images_limit,
    images_used: creditsData.images_used,
    sms_limit: creditsData.sms_limit,
    sms_used: creditsData.sms_used,
    events_limit: creditsData.events_limit,
    reset_date: creditsData.reset_date,
    subscription_credits,
    purchased_credits,
    event_credits,
    image_credits,
    total_credits,
    createdAt: creditsData.created_at,
    updatedAt: creditsData.updated_at,
  };
};

export const getUserSettings = async (): Promise<UserSettings> => {
  const user = await getSessionUser();

  if (!user) {
    throw new Error('User not authenticated');
  }

  let { data, error } = await supabase
    .from('user_settings')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle();

  if (error) {
    console.error('Failed to fetch user settings:', error);
    return {};
  }

  if (!data) {
    const { data: newSettings, error: insertError } = await supabase
      .from('user_settings')
      .insert({
        user_id: user.id,
        dropbox_enabled: false
      })
      .select()
      .maybeSingle();

    if (insertError) {
      console.error('Failed to create user settings:', insertError);
      return {};
    }

    data = newSettings;
  }

  if (!data) {
    return {};
  }

  return {
    dropboxAppKey: data.dropbox_app_key,
    dropboxAppSecret: data.dropbox_app_secret,
    dropboxAccessToken: data.dropbox_access_token,
    dropboxRefreshToken: data.dropbox_refresh_token,
    dropboxTokenExpiresAt: data.dropbox_token_expires_at,
    dropboxEnabled: data.dropbox_enabled || false,
    accountLanguage: data.account_language || 'en-US',
  };
};

export const getUserSettingsByUserId = async (
  userId: string | null | undefined,
  options: { publicClient?: boolean } = {},
): Promise<UserSettings> => {
  if (!userId) {
    return {};
  }

  const client = options.publicClient ? supabasePublic : supabase;
  const { data, error } = await client
    .from('user_settings')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    console.error('Failed to fetch user settings:', error);
    return {};
  }

  if (!data) {
    return {};
  }

  return {
    dropboxAppKey: data.dropbox_app_key,
    dropboxAppSecret: data.dropbox_app_secret,
    dropboxAccessToken: data.dropbox_access_token,
    dropboxRefreshToken: data.dropbox_refresh_token,
    dropboxTokenExpiresAt: data.dropbox_token_expires_at,
    dropboxEnabled: data.dropbox_enabled || false,
    accountLanguage: data.account_language || 'en-US',
  };
};

export const updateUserSettings = async (settings: Partial<UserSettings>): Promise<void> => {
  const user = await getSessionUser();

  if (!user) {
    throw new Error('User not authenticated');
  }

  const updateData: any = { user_id: user.id };
  if (settings.dropboxAppKey !== undefined) updateData.dropbox_app_key = settings.dropboxAppKey;
  if (settings.dropboxAppSecret !== undefined) updateData.dropbox_app_secret = settings.dropboxAppSecret;
  if (settings.dropboxAccessToken !== undefined) updateData.dropbox_access_token = settings.dropboxAccessToken;
  if (settings.dropboxRefreshToken !== undefined) updateData.dropbox_refresh_token = settings.dropboxRefreshToken;
  if (settings.dropboxTokenExpiresAt !== undefined) updateData.dropbox_token_expires_at = settings.dropboxTokenExpiresAt;
  if (settings.dropboxEnabled !== undefined) updateData.dropbox_enabled = settings.dropboxEnabled;
  if (settings.accountLanguage !== undefined) updateData.account_language = settings.accountLanguage;

  const { error } = await supabase
    .from('user_settings')
    .upsert(updateData, { onConflict: 'user_id' });

  if (error) {
    throw new Error(`Failed to update user settings: ${error.message}`);
  }

  console.log('User settings updated successfully');
};

export const getGlobalSettings = async (
  skipCache: boolean = false,
  options: { publicClient?: boolean } = {},
): Promise<GlobalSettings> => {
  if (!skipCache && cachedGlobalSettings && globalSettingsCacheTimestamp &&
      Date.now() - globalSettingsCacheTimestamp < GLOBAL_SETTINGS_CACHE_TTL) {
    console.log('📦 Using cached global settings');
    return cachedGlobalSettings;
  }

  console.log('🔍 Fetching global settings from database...');

  const client = options.publicClient ? supabasePublic : supabase;

  // Try to fetch from global_settings table first (admin access)
  let { data, error } = options.publicClient
    ? { data: null, error: null }
    : await client
      .from('global_settings')
      .select('*')
      .limit(1)
      .maybeSingle();

  // If no data returned (RLS denied access silently) or error, try public view
  if (!data || error) {
    if (error) {
      console.log('🔓 Error accessing global_settings, trying public view...', error.code);
    } else {
      console.log('🔓 No data from global_settings (likely RLS), trying public view...');
    }

    const publicResult = await client
      .from('public_global_settings')
      .select('*')
      .limit(1)
      .maybeSingle();

    data = publicResult.data;
    error = publicResult.error;
  }

  if (error) {
    console.error('❌ Failed to fetch global settings:', error);
    console.error('Error details:', {
      message: error.message,
      code: error.code,
      details: error.details,
      hint: error.hint
    });
    return {};
  }

  if (!data) {
    console.warn('⚠️ No global settings found in database');
    return {};
  }

  console.log('✅ Global settings fetched successfully:', {
    geminiEnabled: data.gemini_enabled,
    geminiKeySet: !!data.gemini_api_key,
    twilioEnabled: data.twilio_enabled,
    twilioTokenSet: !!data.twilio_auth_token,
  });

  const settings: GlobalSettings = {
    dropboxAppKey: data.dropbox_app_key,
    dropboxAppSecret: data.dropbox_app_secret,
    twilioAccountSid: data.twilio_account_sid,
    // Never expose the actual token to the browser — only a boolean sentinel
    twilioTokenSet: !!data.twilio_auth_token,
    twilioPhoneNumber: data.twilio_phone_number,
    twilioEnabled: data.twilio_enabled || false,
    // Never expose the actual API key to the browser — only a boolean sentinel
    geminiKeySet: !!data.gemini_api_key,
    geminiEnabled: data.gemini_enabled || false,
    geminiModel: data.gemini_model || 'gemini-3.1-flash-image',
    geminiResolution: data.gemini_resolution || '1K',
    smugmugUserNickname: data.smugmug_user_nickname,
    smugmugConnectionStatus: data.smugmug_connection_status,
    smugmugUsername: data.smugmug_username,
    libraryWebhookUrl: data.library_webhook_url,
    smtpHost: data.smtp_host,
    smtpPort: data.smtp_port,
    smtpUsername: data.smtp_username,
    smtpPasswordSet: !!data.smtp_password,
    smtpFromEmail: data.smtp_from_email,
    smtpFromName: data.smtp_from_name,
    smtpEnabled: data.smtp_enabled || false,
  };

  cachedGlobalSettings = settings;
  globalSettingsCacheTimestamp = Date.now();

  return settings;
};

export const updateGlobalSettings = async (settings: Partial<GlobalSettings>): Promise<void> => {
  const user = await getSessionUser();

  if (!user) {
    throw new Error('User not authenticated');
  }

  const updateData: any = {};
  if (settings.dropboxAppKey !== undefined) updateData.dropbox_app_key = settings.dropboxAppKey;
  if (settings.dropboxAppSecret !== undefined) updateData.dropbox_app_secret = settings.dropboxAppSecret;
  if (settings.twilioAccountSid !== undefined) updateData.twilio_account_sid = settings.twilioAccountSid;
  if (settings.twilioAuthToken !== undefined) updateData.twilio_auth_token = settings.twilioAuthToken;
  if (settings.twilioPhoneNumber !== undefined) updateData.twilio_phone_number = settings.twilioPhoneNumber;
  if (settings.twilioEnabled !== undefined) updateData.twilio_enabled = settings.twilioEnabled;
  if (settings.geminiApiKey !== undefined) updateData.gemini_api_key = settings.geminiApiKey;
  if (settings.geminiEnabled !== undefined) updateData.gemini_enabled = settings.geminiEnabled;
  if (settings.geminiModel !== undefined) updateData.gemini_model = settings.geminiModel;
  if (settings.geminiResolution !== undefined) updateData.gemini_resolution = settings.geminiResolution;
  if (settings.smugmugOauthToken !== undefined) updateData.smugmug_oauth_token = settings.smugmugOauthToken;
  if (settings.smugmugOauthTokenSecret !== undefined) updateData.smugmug_oauth_token_secret = settings.smugmugOauthTokenSecret;
  if (settings.smugmugUserNickname !== undefined) updateData.smugmug_user_nickname = settings.smugmugUserNickname;
  if (settings.smugmugConnectionStatus !== undefined) updateData.smugmug_connection_status = settings.smugmugConnectionStatus;
  if (settings.smugmugUsername !== undefined) updateData.smugmug_username = settings.smugmugUsername;
  if (settings.libraryWebhookUrl !== undefined) updateData.library_webhook_url = settings.libraryWebhookUrl;
  if (settings.smtpHost !== undefined) updateData.smtp_host = settings.smtpHost || null;
  if (settings.smtpPort !== undefined) updateData.smtp_port = settings.smtpPort || null;
  if (settings.smtpUsername !== undefined) updateData.smtp_username = settings.smtpUsername || null;
  if (settings.smtpPassword !== undefined) updateData.smtp_password = settings.smtpPassword || null;
  if (settings.smtpFromEmail !== undefined) updateData.smtp_from_email = settings.smtpFromEmail || null;
  if (settings.smtpFromName !== undefined) updateData.smtp_from_name = settings.smtpFromName || null;
  if (settings.smtpEnabled !== undefined) updateData.smtp_enabled = settings.smtpEnabled;

  const { data: existingSettings } = await supabase
    .from('global_settings')
    .select('id')
    .limit(1)
    .maybeSingle();

  if (existingSettings) {
    const { error } = await supabase
      .from('global_settings')
      .update(updateData)
      .eq('id', existingSettings.id);

    if (error) {
      throw new Error(`Failed to update global settings: ${error.message}`);
    }
  } else {
    const { error } = await supabase
      .from('global_settings')
      .insert(updateData);

    if (error) {
      throw new Error(`Failed to create global settings: ${error.message}`);
    }
  }

  clearGlobalSettingsCache();
};

export const getEvents = async (skipCache: boolean = false, includePrompts: boolean = false): Promise<Event[]> => {
  const userId = await getUserId();

  if (!userId) {
    return [];
  }

  if (!skipCache && cachedEvents && eventsCacheTimestamp &&
      Date.now() - eventsCacheTimestamp < EVENTS_CACHE_TTL) {
    return cachedEvents;
  }

  let profile: UserProfile | null = null;
  try {
    profile = await getUserProfile();
  } catch (e) {
    console.error('Failed to load profile for event filtering:', e);
  }
  const isAdmin = profile?.role?.toLowerCase() === 'admin';

  let accessibleEventIds: Set<string> | null = null;
  if (!isAdmin) {
    const { data: accessData } = await supabase
      .from('event_access')
      .select('event_id')
      .eq('user_id', userId);
    accessibleEventIds = new Set((accessData || []).map(a => a.event_id));
  }

  let { data: eventsData, error }: { data: any[] | null; error: any } = await supabase
    .from('events')
    .select('id, name, event_date, city, is_active, passcode, user_id, aspect_ratio, primary_color, secondary_color, accent_color, hide_logo, hide_event_name, logo_position, logo_size, start_datetime, end_datetime, sms_message, smugmug_gallery_key, smugmug_gallery_url, upload_originals_to_gallery, limit_photos_per_device, max_photos_per_device, qr_access_enabled, gallery_enabled, show_account_promo, hide_skip_start_over, sms_enabled, whatsapp_enabled, email_enabled, email_subject, email_body, download_enabled, qr_sharing_enabled, kiosk_language, kiosk_languages, hide_language_selector, default_kiosk_language, fullscreen_enabled, kiosk_passcode, timezone, disclaimer_enabled, disclaimer_text, private_sharing_mode, skip_clean_version, photo_retention_days, gemini_model, sharing_screen_timeout, enabled_modes, credit_limit, credits_used, guest_theme')
    .order('event_date', { ascending: false });
  if (error && isMissingColumnError(error) && /guest_theme/i.test(error.message || '')) {
    // Older database without the guest_theme column: load the list without it.
    ({ data: eventsData, error } = await supabase
      .from('events')
      .select('id, name, event_date, city, is_active, passcode, user_id, aspect_ratio, primary_color, secondary_color, accent_color, hide_logo, hide_event_name, logo_position, logo_size, start_datetime, end_datetime, sms_message, smugmug_gallery_key, smugmug_gallery_url, upload_originals_to_gallery, limit_photos_per_device, max_photos_per_device, qr_access_enabled, gallery_enabled, show_account_promo, hide_skip_start_over, sms_enabled, whatsapp_enabled, email_enabled, email_subject, email_body, download_enabled, qr_sharing_enabled, kiosk_language, kiosk_languages, hide_language_selector, default_kiosk_language, fullscreen_enabled, kiosk_passcode, timezone, disclaimer_enabled, disclaimer_text, private_sharing_mode, skip_clean_version, photo_retention_days, gemini_model, sharing_screen_timeout, enabled_modes, credit_limit, credits_used')
      .order('event_date', { ascending: false }));
  }

  if (error) {
    console.error('Failed to fetch events:', error);
    throw new Error(`Failed to fetch events: ${error.message}`);
  }

  const filteredEventsData = isAdmin
    ? (eventsData || [])
    : (eventsData || []).filter(e => e.user_id === userId || (accessibleEventIds && accessibleEventIds.has(e.id)));

  const events: Event[] = [];

  for (const event of filteredEventsData) {
    let prompts: Prompt[] = [];

    if (includePrompts) {
      const { data: eventPromptsData } = await supabase
        .from('event_prompts')
        .select('prompt_id, display_order, overlay_mode, overlay_url')
        .eq('event_id', event.id)
        .order('display_order', { ascending: true });

      if (eventPromptsData && eventPromptsData.length > 0) {
        const promptIds = eventPromptsData.map(ep => ep.prompt_id);

        const { data: promptsData } = await supabase
          .from('prompts')
          .select('*')
          .in('id', promptIds)
          .eq('is_active', true);

        if (promptsData) {
          const promptsMap = new Map(promptsData.map(p => [p.id, p]));
          prompts = eventPromptsData
            .map(ep => ({ ep, p: promptsMap.get(ep.prompt_id) }))
            .filter((x): x is { ep: any; p: any } => x.p !== undefined)
            .map(({ ep, p }) => ({
              id: p.id,
              name: p.name,
              description: p.description || '',
              previewImage: p.preview_image_url,
              referenceImage: p.reference_image_url,
              referenceImages: (p as any).reference_images || undefined,
              referenceStrength: (p as any).reference_strength ?? undefined,
              promptText: p.prompt_text,
              category: p.category,
              customFields: (p as any).custom_fields || undefined,
              geminiModel: (p as any).gemini_model || null,
              mode: (p as any).mode || 'photo',
              subcategory: (p as any).subcategory || '',
              ...promptOverlayFieldsFromRow(ep),
            }));
        }
      }
    }

    const now = new Date();
    let isActive = event.is_active;

    if (event.end_datetime) {
      const endTime = new Date(event.end_datetime);
      if (now > endTime) {
        isActive = false;
      }
    }

    if (event.start_datetime) {
      const startTime = new Date(event.start_datetime);
      if (now < startTime) {
        isActive = false;
      }
    }

    events.push({
      id: event.id,
      name: event.name,
      date: event.event_date,
      city: event.city,
      isActive,
      passcode: event.passcode,
      prompts,
      userId: event.user_id,
      aspectRatio: event.aspect_ratio,
      primaryColor: event.primary_color,
      secondaryColor: event.secondary_color,
      accentColor: event.accent_color,
      hideLogo: event.hide_logo,
      hideEventName: event.hide_event_name,
      logoPosition: event.logo_position || 'top-left',
      logoSize: event.logo_size || 'medium',
      startDatetime: event.start_datetime,
      endDatetime: event.end_datetime,
      smsMessage: event.sms_message,
      smugmugGalleryKey: event.smugmug_gallery_key,
      smugmugGalleryUrl: event.smugmug_gallery_url,
      uploadOriginalsToGallery: event.upload_originals_to_gallery,
      limitPhotosPerDevice: event.limit_photos_per_device || false,
      maxPhotosPerDevice: event.max_photos_per_device || 0,
      qrAccessEnabled: event.qr_access_enabled || false,
      galleryEnabled: event.gallery_enabled || false,
      showAccountPromo: event.show_account_promo !== false,
      hideSkipStartOver: event.hide_skip_start_over || false,
      smsEnabled: event.sms_enabled !== false,
      whatsappEnabled: event.whatsapp_enabled || false,
      emailEnabled: event.email_enabled || false,
      emailSubject: event.email_subject,
      emailBody: event.email_body,
      downloadEnabled: event.download_enabled !== false,
      qrSharingEnabled: event.qr_sharing_enabled !== false,
      kioskLanguage: event.kiosk_language || 'en-US',
      kioskLanguages: event.kiosk_languages || [],
      hideLanguageSelector: event.hide_language_selector || false,
      defaultKioskLanguage: event.default_kiosk_language || null,
      fullscreenEnabled: event.fullscreen_enabled || false,
      kioskPasscode: event.kiosk_passcode || null,
      disclaimerEnabled: event.disclaimer_enabled || false,
      disclaimerText: event.disclaimer_text || null,
      timezone: event.timezone || 'UTC',
      imageResolution: event.image_resolution || null,
      geminiModel: event.gemini_model || null,
      privateSharingMode: event.private_sharing_mode || false,
      skipCleanVersion: event.skip_clean_version || false,
      photoRetentionDays: event.photo_retention_days ?? 30,
      sharingScreenTimeout: event.sharing_screen_timeout ?? 30,
      enabledModes: (event as any).enabled_modes || ['photo'],
      creditLimit: (event as any).credit_limit ?? null,
      creditsUsed: (event as any).credits_used ?? 0,
      unlimitedCredits: (event as any).unlimited_credits === true,
      guestTheme: readGuestThemeFromRow(event as any),
    });
  }

  cachedEvents = events;
  eventsCacheTimestamp = Date.now();

  return events;
};

const mapEventDataToEvent = (eventData: any, prompts: Prompt[] = []): Event => {
  loadedEventImages.set(eventData.id, {
    backgroundImageUrl: eventData.background_image_url ?? null,
    logoUrl: eventData.logo_url ?? null,
    overlayImageUrl: eventData.overlay_image_url ?? null,
  });
  const now = new Date();
  let isActive = eventData.is_active;

  if (eventData.end_datetime) {
    const endTime = new Date(eventData.end_datetime);
    if (now > endTime) {
      isActive = false;
    }
  }

  if (eventData.start_datetime) {
    const startTime = new Date(eventData.start_datetime);
    if (now < startTime) {
      isActive = false;
    }
  }

  return {
    id: eventData.id,
    name: eventData.name,
    date: eventData.event_date,
    city: eventData.city,
    isActive,
    passcode: eventData.passcode,
    prompts,
    userId: eventData.user_id,
    aspectRatio: eventData.aspect_ratio,
    backgroundImageUrl: eventData.background_image_url,
    logoUrl: eventData.logo_url,
    overlayImageUrl: eventData.overlay_image_url,
    primaryColor: eventData.primary_color,
    secondaryColor: eventData.secondary_color,
    accentColor: eventData.accent_color,
    hideLogo: eventData.hide_logo,
    hideEventName: eventData.hide_event_name,
    logoPosition: eventData.logo_position || 'top-left',
    logoSize: eventData.logo_size || 'medium',
    startDatetime: eventData.start_datetime,
    endDatetime: eventData.end_datetime,
    smsMessage: eventData.sms_message,
    smugmugGalleryKey: eventData.smugmug_gallery_key,
    smugmugGalleryUrl: eventData.smugmug_gallery_url,
    uploadOriginalsToGallery: eventData.upload_originals_to_gallery,
    limitPhotosPerDevice: eventData.limit_photos_per_device || false,
    maxPhotosPerDevice: eventData.max_photos_per_device || 0,
    qrAccessEnabled: eventData.qr_access_enabled || false,
    galleryEnabled: eventData.gallery_enabled || false,
    showAccountPromo: eventData.show_account_promo !== false,
    hideSkipStartOver: eventData.hide_skip_start_over || false,
    allowPhotoUpload: readAllowPhotoUpload(eventData),
    smsEnabled: eventData.sms_enabled !== false,
    whatsappEnabled: eventData.whatsapp_enabled || false,
    emailEnabled: eventData.email_enabled || false,
    emailSubject: eventData.email_subject,
    emailBody: eventData.email_body,
    downloadEnabled: eventData.download_enabled !== false,
    qrSharingEnabled: eventData.qr_sharing_enabled !== false,
    kioskLanguage: eventData.kiosk_language || 'en-US',
    kioskLanguages: eventData.kiosk_languages || [],
    hideLanguageSelector: eventData.hide_language_selector || false,
    defaultKioskLanguage: eventData.default_kiosk_language || null,
    fullscreenEnabled: eventData.fullscreen_enabled || false,
    kioskPasscode: eventData.kiosk_passcode || null,
    disclaimerEnabled: eventData.disclaimer_enabled || false,
    disclaimerText: eventData.disclaimer_text || null,
    timezone: eventData.timezone || 'UTC',
    imageResolution: eventData.image_resolution || null,
    geminiModel: eventData.gemini_model || null,
    privateSharingMode: eventData.private_sharing_mode || false,
    skipCleanVersion: eventData.skip_clean_version || false,
    photoRetentionDays: eventData.photo_retention_days ?? 30,
    sharingScreenTimeout: eventData.sharing_screen_timeout ?? 30,
    enabledModes: eventData.enabled_modes || ['photo'],
    analyticsResetAt: eventData.analytics_reset_at ?? null,
    creditLimit: eventData.credit_limit ?? null,
    creditsUsed: eventData.credits_used ?? 0,
    unlimitedCredits: eventData.unlimited_credits === true,
    ...readEventPrintSettings(eventData),
    ...readGuestRegenerateSettings(eventData),
    guestTheme: readGuestThemeFromRow(eventData),
  };
};

const loadEventPrompts = async (
  eventId: string,
  client: typeof supabase = supabase,
): Promise<Prompt[]> => {
  const { data: eventPromptsData } = await client
    .from('event_prompts')
    .select('prompt_id, display_order, overlay_mode, overlay_url')
    .eq('event_id', eventId)
    .order('display_order', { ascending: true });

  if (!eventPromptsData || eventPromptsData.length === 0) {
    return [];
  }

  const promptIds = eventPromptsData.map(ep => ep.prompt_id);

  const { data: promptsData } = await client
    .from('prompts')
    .select('*')
    .in('id', promptIds)
    .eq('is_active', true);

  if (!promptsData) {
    return [];
  }

  const promptsMap = new Map(promptsData.map(p => [p.id, p]));
  return eventPromptsData
    .map(ep => ({ ep, p: promptsMap.get(ep.prompt_id) }))
    .filter((x): x is { ep: any; p: any } => x.p !== undefined)
    .map(({ ep, p }) => ({
      id: p.id,
      name: p.name,
      description: p.description || '',
      previewImage: p.preview_image_url,
      referenceImage: p.reference_image_url,
      referenceImages: (p as any).reference_images || undefined,
      referenceStrength: (p as any).reference_strength ?? undefined,
      promptText: p.prompt_text,
      category: p.category,
      customFields: (p as any).custom_fields || undefined,
      geminiModel: (p as any).gemini_model || null,
      mode: (p as any).mode || 'photo',
      subcategory: (p as any).subcategory || '',
      ...promptOverlayFieldsFromRow(ep),
    }));
};

/**
 * One event row with the explicit column list. If the database is missing one of the listed columns
 * (an older install), fall back to select('*') so loading never breaks.
 */
const selectEventRow = async (
  value: string,
  column: 'id' | 'passcode',
  onlyActive = false,
  client: typeof supabase = supabase,
  anonSafe = false,
): Promise<{ data: any; error: any }> => {
  const run = async (columns: string): Promise<{ data: any; error: any }> => {
    let query = client.from('events').select(columns).eq(column, value);
    if (onlyActive) query = query.eq('is_active', true);
    return (await query.maybeSingle()) as { data: any; error: any };
  };
  const first = await run(EVENT_FULL_COLUMNS);
  if (isMissingColumnError(first.error)) {
    console.warn('Event column list out of date for this database, falling back to select(*):', first.error?.message);
    const star = await run('*');
    // select('*') includes passcode. If anon is refused that column, retry without it.
    if (anonSafe && isPermissionDeniedError(star.error)) return run(EVENT_FULL_COLUMNS_WITHOUT_PASSCODE);
    return star;
  }
  if (anonSafe && isPermissionDeniedError(first.error)) {
    console.warn('Event passcode column not readable, retrying without it');
    return run(EVENT_FULL_COLUMNS_WITHOUT_PASSCODE);
  }
  return first;
};

/** Just the logo of one event, for the QR print sheet (the events list no longer carries logos). */
export const getEventLogoUrl = async (eventId: string): Promise<string | null> => {
  const { data } = await supabase.from('events').select('logo_url').eq('id', eventId).maybeSingle();
  return (data?.logo_url as string | null | undefined) || null;
};

export const getEventById = async (eventId: string): Promise<Event> => {
  const [eventResult, prompts] = await Promise.all([
    selectEventRow(eventId, 'id'),
    loadEventPrompts(eventId),
  ]);

  const { data: eventData, error } = eventResult;

  if (error) {
    throw new Error(`Failed to fetch event: ${error.message}`);
  }

  if (!eventData) {
    throw new Error('Event not found');
  }

  return mapEventDataToEvent(eventData, prompts);
};

export const getPrompts = async (skipCache: boolean = false): Promise<Prompt[]> => {
  if (!skipCache && cachedPrompts && promptsCacheTimestamp &&
      Date.now() - promptsCacheTimestamp < PROMPTS_CACHE_TTL) {
    return cachedPrompts;
  }

  const userId = await getUserId();

  let query = supabase
    .from('prompts')
    .select('*')
    .eq('is_active', true);

  if (userId) {
    query = query.or(`user_id.is.null,user_id.eq.${userId}`);
  } else {
    query = query.is('user_id', null);
  }

  const { data: promptsData, error } = await query.order('category').order('name');

  if (error) {
    console.error('Failed to fetch prompts:', error);
    throw new Error(`Failed to fetch prompts: ${error.message}`);
  }

  const prompts: Prompt[] = (promptsData || []).map(p => ({
    id: p.id,
    name: p.name,
    description: p.description || '',
    previewImage: p.preview_image_url,
    referenceImage: p.reference_image_url,
    referenceImages: (p as any).reference_images || undefined,
    referenceStrength: (p as any).reference_strength ?? undefined,
    promptText: p.prompt_text,
    category: p.category,
    customFields: (p as any).custom_fields || undefined,
    geminiModel: (p as any).gemini_model || null,
    mode: (p as any).mode || 'photo',
    subcategory: (p as any).subcategory || '',
  }));

  cachedPrompts = prompts;
  promptsCacheTimestamp = Date.now();

  return prompts;
};

export const getPromptById = async (promptId: string): Promise<Prompt> => {
  const { data: promptData, error } = await supabase
    .from('prompts')
    .select('*')
    .eq('id', promptId)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to fetch prompt: ${error.message}`);
  }

  if (!promptData) {
    throw new Error('Prompt not found');
  }

  return {
    id: promptData.id,
    name: promptData.name,
    description: promptData.description || '',
    previewImage: promptData.preview_image_url,
    referenceImage: promptData.reference_image_url,
    referenceImages: (promptData as any).reference_images || undefined,
    referenceStrength: (promptData as any).reference_strength ?? undefined,
    promptText: promptData.prompt_text,
    category: promptData.category,
    customFields: (promptData as any).custom_fields || undefined,
    geminiModel: (promptData as any).gemini_model || null,
    mode: (promptData as any).mode || 'photo',
    subcategory: (promptData as any).subcategory || '',
  };
};

/**
 * Create or update an event. Image handling:
 * - Event images are hosted in the `event-assets` bucket. A picked image is normally already a URL by
 *   the time it gets here; any leftover inline base64 is uploaded now. If that upload fails (for example
 *   the bucket does not exist yet) the image stays inline, as it always did.
 * - On update, only the image columns that changed are written, so unchanged images are not re-sent.
 * - Nothing is re-read afterwards. The returned event is the one passed in (plus the new id / hosted URLs).
 * `options.newEventId` lets the editor upload images under the id a new event will get.
 */
/** Remove the Guest Regenerate columns from a save payload. Returns true if any were present. */
/** Remove the guest_theme column from a save payload if not yet in the database. */
const dropGuestThemeColumn = (eventData: Record<string, any>): boolean => {
  if (GUEST_THEME_COLUMN in eventData) {
    delete eventData[GUEST_THEME_COLUMN];
    console.warn('guest_theme column is not in the database yet; saving the event without it.');
    return true;
  }
  return false;
};

const dropAllowPhotoUploadColumn = (eventData: Record<string, any>): boolean => {
  if (ALLOW_PHOTO_UPLOAD_COLUMN in eventData) {
    delete eventData[ALLOW_PHOTO_UPLOAD_COLUMN];
    console.warn('allow_photo_upload column is not in the database yet; saving the event without it.');
    return true;
  }
  return false;
};

const dropGuestRegenerateColumns = (eventData: Record<string, any>): boolean => {
  let dropped = false;
  for (const column of GUEST_REGENERATE_COLUMNS) {
    if (column in eventData) {
      delete eventData[column];
      dropped = true;
    }
  }
  if (dropped) console.warn('Guest Regenerate columns are not in the database yet; saving the event without them.');
  return dropped;
};

export const saveEvent = async (
  event: Event,
  options: { newEventId?: string; writeUnlimitedCredits?: boolean } = {}
): Promise<Event & { smugmugGalleryWarning?: string | null }> => {
  const userId = await getUserId();

  if (!userId) {
    throw new Error('User not authenticated');
  }

  const isUpdate = Boolean(event.id);

  const userProfile = await getUserProfile();
  const isAdmin = userProfile?.role?.toLowerCase() === 'admin';

  let eventSource: 'subscription' | 'event_pass' | 'admin' = 'subscription';
  if (isAdmin) {
    eventSource = 'admin';
  } else if (event.passId) {
    eventSource = 'event_pass';
  }

  const eventData: Record<string, any> = {
    name: event.name,
    city: event.city,
    event_date: event.date,
    passcode: event.passcode,
    is_active: event.isActive,
    aspect_ratio: event.aspectRatio || 'square',
    primary_color: event.primaryColor,
    secondary_color: event.secondaryColor,
    accent_color: event.accentColor,
    hide_logo: event.hideLogo || false,
    hide_event_name: event.hideEventName || false,
    logo_position: event.logoPosition || 'top-left',
    logo_size: event.logoSize || 'medium',
    start_datetime: event.startDatetime,
    end_datetime: event.endDatetime,
    sms_message: event.smsMessage,
    // Gallery links are only written when the editor has them. An empty value (e.g. a stale editor,
    // or an event duplicated with blank gallery fields) must not wipe a gallery already on the row.
    ...(event.smugmugGalleryKey ? { smugmug_gallery_key: event.smugmugGalleryKey } : {}),
    ...(event.smugmugGalleryUrl ? { smugmug_gallery_url: event.smugmugGalleryUrl } : {}),
    upload_originals_to_gallery: event.uploadOriginalsToGallery || false,
    limit_photos_per_device: event.limitPhotosPerDevice || false,
    max_photos_per_device: event.maxPhotosPerDevice || 0,
    qr_access_enabled: event.qrAccessEnabled || false,
    gallery_enabled: event.galleryEnabled || false,
    show_account_promo: event.showAccountPromo !== false,
    hide_skip_start_over: event.hideSkipStartOver || false,
    // Kiosk photo upload (skipped automatically if the column is not in the database yet).
    ...allowPhotoUploadColumn(event),
    sms_enabled: event.smsEnabled !== false,
    whatsapp_enabled: event.whatsappEnabled || false,
    email_enabled: event.emailEnabled || false,
    email_subject: event.emailSubject || null,
    email_body: event.emailBody || null,
    download_enabled: event.downloadEnabled !== false,
    qr_sharing_enabled: event.qrSharingEnabled !== false,
    kiosk_language: event.kioskLanguage || 'en-US',
    kiosk_languages: event.kioskLanguages && event.kioskLanguages.length > 0 ? event.kioskLanguages : null,
    hide_language_selector: event.hideLanguageSelector || false,
    default_kiosk_language: event.defaultKioskLanguage || null,
    fullscreen_enabled: event.fullscreenEnabled || false,
    kiosk_passcode: event.kioskPasscode || null,
    timezone: event.timezone || 'UTC',
    image_resolution: event.imageResolution || null,
    gemini_model: event.geminiModel || null,
    disclaimer_enabled: event.disclaimerEnabled || false,
    disclaimer_text: event.disclaimerText || null,
    private_sharing_mode: event.privateSharingMode || false,
    skip_clean_version: event.skipCleanVersion || false,
    photo_retention_days: event.photoRetentionDays ?? 30,
    sharing_screen_timeout: event.sharingScreenTimeout ?? 30,
    enabled_modes: event.enabledModes || ['photo'],
    event_source: isUpdate ? undefined : eventSource,
    credit_limit: event.creditLimit ?? null,
    // Guest Regenerate settings (skipped automatically if the columns are not in the database yet).
    ...guestRegenerateColumns(event),
    // Brandable guest experience theme (skipped automatically if guest_theme column is not in the DB yet).
    ...guestThemeColumnPayload(event),
  };

  // Only platform admins may write this flag. Omit it otherwise so a non-admin
  // save cannot flip it, and so we can retry without it if the column is not in the DB yet.
  if (options.writeUnlimitedCredits) {
    eventData.unlimited_credits = event.unlimitedCredits === true;
  }

  const printColumns = eventPrintColumns(readEventPrintSettings(event));

  // Images: host any leftover inline base64, then keep only the columns that changed.
  const newEventId = isUpdate ? '' : (options.newEventId || generateEventId());
  const assetEventId = isUpdate ? event.id : newEventId;
  const currentImages = pickEventImages(event);
  const hostedImages: EventImageValues = {};
  await Promise.all(EVENT_IMAGE_KEYS.map(async (key) => {
    const value = currentImages[key];
    hostedImages[key] = isInlineImage(value)
      ? (await hostInlineEventImage(value, assetEventId, EVENT_IMAGE_FIELDS[key])).value
      : value;
  }));
  const imageKeysToWrite = changedEventImageKeys(hostedImages, isUpdate ? loadedEventImages.get(event.id) : undefined);
  for (const key of imageKeysToWrite) {
    eventData[EVENT_IMAGE_COLUMNS[key]] = hostedImages[key];
  }

  let eventId = event.id;

  if (isUpdate) {
    let { error } = await supabase
      .from('events')
      .update(eventData)
      .eq('id', event.id);

    if (error && isMissingColumnError(error) && 'unlimited_credits' in eventData && /unlimited_credits/i.test(error.message || '')) {
      console.warn('unlimited_credits column is not in the database yet; saving without it:', error.message);
      delete eventData.unlimited_credits;
      ({ error } = await supabase.from('events').update(eventData).eq('id', event.id));
    }

    if (error && isMissingColumnError(error) && GUEST_THEME_COLUMN in eventData && /guest_theme/i.test(error.message || '') && dropGuestThemeColumn(eventData)) {
      ({ error } = await supabase.from('events').update(eventData).eq('id', event.id));
    }

    if (error && isMissingColumnError(error) && ALLOW_PHOTO_UPLOAD_COLUMN in eventData && /allow_photo_upload/i.test(error.message || '') && dropAllowPhotoUploadColumn(eventData)) {
      ({ error } = await supabase.from('events').update(eventData).eq('id', event.id));
    }

    if (error && isMissingColumnError(error) && dropGuestRegenerateColumns(eventData)) {
      ({ error } = await supabase.from('events').update(eventData).eq('id', event.id));
    }

    if (error && isMissingColumnError(error) && dropAllowPhotoUploadColumn(eventData)) {
      ({ error } = await supabase.from('events').update(eventData).eq('id', event.id));
    }

    if (error && isMissingColumnError(error) && dropGuestThemeColumn(eventData)) {
      ({ error } = await supabase.from('events').update(eventData).eq('id', event.id));
    }

    if (error) {
      throw new Error(`Failed to update event: ${error.message}`);
    }
  } else {
    // New events leave sms_message null when the template is blank or still a default,
    // so twilio-send-sms applies the current fallback. Custom text is stored as written.
    // Explicit null also avoids the old Postgres column default on insert.
    eventData.sms_message = smsMessageForNewEvent(event.smsMessage);
    eventData.id = newEventId;
    eventData.user_id = userId;
    eventData.created_by = userId;

    let { data: newEvent, error } = await supabase
      .from('events')
      .insert([eventData])
      .select('id')
      .single();

    if (error && isMissingColumnError(error) && 'unlimited_credits' in eventData && /unlimited_credits/i.test(error.message || '')) {
      console.warn('unlimited_credits column is not in the database yet; saving without it:', error.message);
      delete eventData.unlimited_credits;
      ({ data: newEvent, error } = await supabase
        .from('events')
        .insert([eventData])
        .select('id')
        .single());
    }

    if (error && isMissingColumnError(error) && GUEST_THEME_COLUMN in eventData && /guest_theme/i.test(error.message || '') && dropGuestThemeColumn(eventData)) {
      ({ data: newEvent, error } = await supabase
        .from('events')
        .insert([eventData])
        .select('id')
        .single());
    }

    if (error && isMissingColumnError(error) && ALLOW_PHOTO_UPLOAD_COLUMN in eventData && /allow_photo_upload/i.test(error.message || '') && dropAllowPhotoUploadColumn(eventData)) {
      ({ data: newEvent, error } = await supabase
        .from('events')
        .insert([eventData])
        .select('id')
        .single());
    }

    if (error && isMissingColumnError(error) && dropGuestRegenerateColumns(eventData)) {
      ({ data: newEvent, error } = await supabase
        .from('events')
        .insert([eventData])
        .select('id')
        .single());
    }

    if (error && isMissingColumnError(error) && dropAllowPhotoUploadColumn(eventData)) {
      ({ data: newEvent, error } = await supabase
        .from('events')
        .insert([eventData])
        .select('id')
        .single());
    }

    if (error && isMissingColumnError(error) && dropGuestThemeColumn(eventData)) {
      ({ data: newEvent, error } = await supabase
        .from('events')
        .insert([eventData])
        .select('id')
        .single());
    }

    if (error) {
      throw new Error(`Failed to create event: ${error.message}`);
    }

    eventId = newEvent.id;

    // SmugMug gallery is created/linked after the prompts are saved (see ensureSmugMugGalleryForEvent below).

    try {
      const userSettings = await getUserSettingsByUserId(userId);
      if (userSettings.dropboxEnabled && userSettings.dropboxAccessToken) {
        const { createDropboxFolder } = await import('./dropboxService');
        await createDropboxFolder({
          userId,
          eventId,
          eventName: event.name,
        });
        console.log('Dropbox folder created for event:', event.name);
      }
    } catch (dropboxError) {
      console.error('Failed to create Dropbox folder:', dropboxError);
    }
  }

  if (event.prompts && event.prompts.length > 0) {
    const { error: deleteError } = await supabase
      .from('event_prompts')
      .delete()
      .eq('event_id', eventId);

    if (deleteError) {
      console.error('Error removing old event prompts:', deleteError);
    }

    // Carry each prompt's overlay choice through the delete + re-insert so saves don't wipe it.
    const eventPrompts = buildEventPromptRows(eventId, event.prompts);

    const { error: insertError } = await supabase
      .from('event_prompts')
      .insert(eventPrompts);

    if (insertError) {
      throw new Error(`Failed to link prompts to event: ${insertError.message}`);
    }
  }

  const { error: printError } = await supabase
    .from('events')
    .update(printColumns)
    .eq('id', eventId);

  if (printError) {
    if (!(isMissingPrintSchema(printError) && !printColumns.print_enabled)) {
      const message = isMissingPrintSchema(printError)
        ? 'Printing could not be saved because the print columns are not in the database yet. Apply the print station migration, then save the event again.'
        : `Failed to save print settings: ${printError.message}`;
      throw new Error(message);
    }
  }

  loadedEventImages.set(eventId, {
    ...(loadedEventImages.get(eventId) ?? {}),
    ...Object.fromEntries(imageKeysToWrite.map((key) => [key, hostedImages[key] ?? null])),
  });

  // Make sure the event has a SmugMug gallery (new events, and existing events that never got one,
  // e.g. rows added outside the editor). Never blocks the save; failures come back as a warning.
  const gallery = await ensureSmugMugGalleryForEvent(
    {
      eventId,
      eventName: event.name,
      city: event.city,
      formGalleryKey: event.smugmugGalleryKey,
      formGalleryUrl: event.smugmugGalleryUrl,
    },
    {
      readStoredGallery: async (id) => {
        const { data, error } = await supabase
          .from('events')
          .select('smugmug_gallery_key, smugmug_gallery_url')
          .eq('id', id)
          .maybeSingle();
        if (error || !data) return null;
        return { key: data.smugmug_gallery_key ?? null, url: data.smugmug_gallery_url ?? null };
      },
      isSmugMugConnected: async () => {
        const globalSettings = await getGlobalSettings(true);
        return globalSettings.smugmugConnectionStatus === 'connected';
      },
      createGallery: async (galleryName) => {
        const { createSmugMugGallery } = await import('./smugmugService');
        const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
        return createSmugMugGallery(galleryName, 'public', anonKey);
      },
      linkGallery: async (id, galleryKey, galleryUrl) => {
        // Only fill an empty key, so a gallery linked meanwhile is never overwritten.
        const { data, error } = await supabase
          .from('events')
          .update({ smugmug_gallery_key: galleryKey, smugmug_gallery_url: galleryUrl })
          .eq('id', id)
          .or('smugmug_gallery_key.is.null,smugmug_gallery_key.eq.')
          .select('id');
        if (error) {
          console.error('Failed to update event with SmugMug gallery info:', error);
          throw new Error('the new gallery could not be linked to the event: ' + error.message);
        }
        return Array.isArray(data) && data.length > 0;
      },
    }
  );
  if (gallery.warning) {
    console.error('SmugMug gallery not created for event:', eventId, gallery.warning);
  }

  clearEventsCache();
  return {
    ...event,
    ...(hostedImages as Partial<Event>),
    id: eventId,
    userId: isUpdate ? event.userId : userId,
    smugmugGalleryKey: gallery.galleryKey ?? event.smugmugGalleryKey,
    smugmugGalleryUrl: gallery.galleryUrl ?? event.smugmugGalleryUrl,
    smugmugGalleryWarning: gallery.warning,
  };
};

export const resetEventCreditsUsed = async (eventId: string): Promise<void> => {
  const { error } = await supabase
    .from('events')
    .update({ credits_used: 0 })
    .eq('id', eventId);

  if (error) {
    throw new Error(`Failed to reset event credits: ${error.message}`);
  }

  clearEventsCache();
};

/**
 * Upload a per-prompt overlay PNG for an event to the existing public prompt-images bucket
 * (authenticated users may upload there). Falls back to an inline data URL, like the event overlay,
 * if the upload fails. Returns the URL to store in event_prompts.overlay_url.
 */
export const uploadEventPromptOverlay = async (
  file: File,
  promptId: string,
  eventId?: string
): Promise<string> => {
  const readAsDataUrl = () =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });

  try {
    const userId = await getUserId();
    if (!userId) throw new Error('User not authenticated');
    const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
    const filePath = `${userId}/event-overlays/${eventId || 'new'}_${promptId}_${Date.now()}.${ext}`;
    const { error } = await supabase.storage
      .from('prompt-images')
      .upload(filePath, file, { cacheControl: '3600', upsert: false, contentType: file.type || 'image/png' });
    if (error) throw error;
    const { data } = supabase.storage.from('prompt-images').getPublicUrl(filePath);
    if (!data?.publicUrl) throw new Error('No public URL returned');
    return data.publicUrl;
  } catch (err) {
    console.error('Prompt overlay upload failed, storing inline instead:', err);
    return readAsDataUrl();
  }
};

export const savePrompt = async (prompt: Prompt): Promise<Prompt> => {
  const userId = await getUserId();

  if (!userId) {
    throw new Error('User not authenticated');
  }

  let previewImageUrl = prompt.previewImage;
  let referenceImageUrl = prompt.referenceImage;

  if (prompt.previewImage.startsWith('data:image')) {
    previewImageUrl = await uploadImageToStorage(prompt.previewImage, 'preview');
  }

  if (prompt.referenceImage && prompt.referenceImage.startsWith('data:image')) {
    referenceImageUrl = await uploadImageToStorage(prompt.referenceImage, 'reference');
  }

  const promptData = {
    name: prompt.name,
    description: prompt.description,
    category: prompt.category,
    prompt_text: prompt.promptText,
    preview_image_url: previewImageUrl || '',
    reference_image_url: referenceImageUrl,
    reference_images: prompt.referenceImages || null,
    reference_strength: prompt.referenceStrength ?? 50,
    is_active: true,
    user_id: userId,
    updated_at: new Date().toISOString(),
    custom_fields: prompt.customFields || null,
    gemini_model: prompt.geminiModel || null,
    mode: prompt.mode || 'photo',
    subcategory: prompt.subcategory || null,
  };

  const { data: newPrompt, error } = await supabase
    .from('prompts')
    .insert([promptData])
    .select()
    .single();

  if (error) {
    throw new Error(`Failed to create prompt: ${error.message}`);
  }

  clearPromptsCache();
  return getPromptById(newPrompt.id);
};

export const updatePrompt = async (promptId: string, prompt: Partial<Prompt>): Promise<Prompt> => {
  const updateData: any = {};

  if (prompt.name !== undefined) updateData.name = prompt.name;
  if (prompt.description !== undefined) updateData.description = prompt.description;
  if (prompt.category !== undefined) updateData.category = prompt.category;
  if (prompt.promptText !== undefined) updateData.prompt_text = prompt.promptText;

  if (prompt.previewImage !== undefined) {
    if (prompt.previewImage.startsWith('data:image')) {
      const existingPrompt = await getPromptById(promptId);
      if (existingPrompt.previewImage) {
        await deleteImageFromStorage(existingPrompt.previewImage);
      }
      updateData.preview_image_url = await uploadImageToStorage(prompt.previewImage, 'preview', promptId);
    } else {
      updateData.preview_image_url = prompt.previewImage || '';
    }
  }

  if (prompt.referenceImage !== undefined) {
    if (prompt.referenceImage && prompt.referenceImage.startsWith('data:image')) {
      const existingPrompt = await getPromptById(promptId);
      if (existingPrompt.referenceImage) {
        await deleteImageFromStorage(existingPrompt.referenceImage);
      }
      updateData.reference_image_url = await uploadImageToStorage(prompt.referenceImage, 'reference', promptId);
    } else {
      updateData.reference_image_url = prompt.referenceImage;
    }
  }

  if (prompt.tags !== undefined) updateData.tags = prompt.tags;
  if (prompt.isActive !== undefined) updateData.is_active = prompt.isActive;
  if (prompt.isPublic !== undefined) updateData.is_public = prompt.isPublic;
  if (prompt.customFields !== undefined) updateData.custom_fields = prompt.customFields.length > 0 ? prompt.customFields : null;
  if (prompt.geminiModel !== undefined) updateData.gemini_model = prompt.geminiModel || null;
  if (prompt.mode !== undefined) updateData.mode = prompt.mode || 'photo';
  if (prompt.subcategory !== undefined) updateData.subcategory = prompt.subcategory || null;
  if (prompt.referenceImages !== undefined) updateData.reference_images = prompt.referenceImages || null;
  if (prompt.referenceStrength !== undefined) updateData.reference_strength = prompt.referenceStrength ?? 50;
  updateData.updated_at = new Date().toISOString();

  const { error } = await supabase
    .from('prompts')
    .update(updateData)
    .eq('id', promptId);

  if (error) {
    throw new Error(`Failed to update prompt: ${error.message}`);
  }

  clearPromptsCache();
  return getPromptById(promptId);
};

export const deletePrompt = async (promptId: string): Promise<void> => {
  const prompt = await getPromptById(promptId);

  if (prompt.previewImage) {
    await deleteImageFromStorage(prompt.previewImage);
  }
  if (prompt.referenceImage) {
    await deleteImageFromStorage(prompt.referenceImage);
  }

  const { error } = await supabase
    .from('prompts')
    .delete()
    .eq('id', promptId);

  if (error) {
    throw new Error(`Failed to delete prompt: ${error.message}`);
  }

  clearPromptsCache();
};

export const sendSms = async (phoneNumber: string, imageUrl: string, imageId: string, eventId?: string): Promise<boolean> => {
  if (!eventId) {
    throw new Error('Event ID is required to send SMS');
  }

  const { data: event } = await supabase
    .from('events')
    .select('user_id')
    .eq('id', eventId)
    .maybeSingle();

  if (!event) {
    throw new Error('Event not found');
  }

  const response = await supabase.functions.invoke('twilio-send-sms', {
    body: {
      userId: event.user_id,
      phoneNumber,
      imageUrl,
      imageId,
      eventId,
    },
  });

  if (response.error) {
    console.error('Failed to send SMS:', response.error);
    return false;
  }

  return true;
};

export const sendEmail = async (emailAddress: string, imageUrl: string, imageId: string, eventId?: string): Promise<boolean> => {
  if (!eventId) {
    throw new Error('Event ID is required to send email');
  }

  const { data: event } = await supabase
    .from('events')
    .select('user_id')
    .eq('id', eventId)
    .maybeSingle();

  if (!event) {
    throw new Error('Event not found');
  }

  const response = await supabase.functions.invoke('send-email', {
    body: {
      userId: event.user_id,
      emailAddress,
      imageUrl,
      imageId,
      eventId,
    },
  });

  if (response.error) {
    console.error('Failed to send email:', response.error);
    return false;
  }

  return true;
};

const TEST_EMAIL_IMAGE_FALLBACK_ID = '00000000-0000-0000-0000-000000000000';

/** Latest booth photo for an admin test email, or a public sample image. */
export const getEventEmailTestSample = async (
  eventId: string,
): Promise<{ imageUrl: string; imageId: string }> => {
  const [photoResult, imageResult] = await Promise.all([
    supabase
      .from('event_photos')
      .select('smugmug_url, public_url')
      .eq('event_id', eventId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('generated_images')
      .select('id')
      .eq('event_id', eventId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (photoResult.error) {
    console.error('Failed to load latest event photo for test email:', photoResult.error);
  }
  if (imageResult.error) {
    console.error('Failed to load latest generated image for test email:', imageResult.error);
  }

  return {
    imageUrl: eventPhotoEmailImageUrl(photoResult.data),
    imageId: imageResult.data?.id || TEST_EMAIL_IMAGE_FALLBACK_ID,
  };
};

export const getEventByPasscode = async (passcode: string): Promise<Event | null> => {
  // New path: the database function get_event_by_passcode (Section C1). Exact match, active events
  // only, same row shape as the old query, and it still returns the passcode to the kiosk that
  // already knows it. Works before and after anon loses direct read access to events.passcode (C2).
  // Uses supabasePublic so guest kiosk entry still does not take the auth lock.
  let eventData: any = null;
  const rpc = await supabasePublic.rpc('get_event_by_passcode', { p_passcode: passcode });
  if (!rpc.error) {
    eventData = firstRpcRow(rpc.data);
  } else if (isMissingFunctionError(rpc.error)) {
    // Function not installed yet: the old query, as before.
    const legacy = await selectEventRow(passcode, 'passcode', true, supabasePublic, true);
    if (legacy.error) {
      console.error('Failed to fetch event by passcode:', legacy.error);
      return null;
    }
    eventData = legacy.data;
  } else {
    console.error('Failed to fetch event by passcode:', rpc.error);
    return null;
  }

  if (!eventData) {
    return null;
  }

  // enqueue_print_job needs the event passcode; the lookup matched it exactly.
  eventData = withOpenedPasscode(eventData, passcode);

  const prompts = await loadEventPrompts(eventData.id, supabasePublic);
  return mapEventDataToEvent(eventData, prompts);
};

export const saveGeneratedImage = async (
  eventId: string,
  // Null only for Regular Photos on events with no prompts (needs the staged SQL that allows it).
  promptId: string | null,
  originalImageUrl: string | null = null,
  generatedImageUrl: string | null = null,
  phoneNumber: string | null = null,
  status: 'processing' | 'completed' | 'failed' = 'processing',
  errorMessage: string | null = null
): Promise<string> => {
  const { data, error } = await supabase.rpc('save_generated_image', {
    p_event_id: eventId,
    p_prompt_id: promptId,
    p_original_image_url: originalImageUrl,
    p_generated_image_url: generatedImageUrl,
    p_phone_number: phoneNumber,
    p_status: status,
    p_error_message: errorMessage,
  });

  if (error || typeof data !== 'string') {
    console.error('Failed to save generated image:', error);
    throw new Error('The photo was generated, but its record could not be saved. Please try again.');
  }

  return data;
};

export interface ArchivePaths {
  overlayStoragePath: string | null;
  overlayPublicUrl: string | null;
  originalStoragePath: string | null;
  originalPublicUrl: string | null;
}

export const saveEventPhotoRecord = async (
  eventId: string,
  promptId: string,
  storagePath: string,
  publicUrl: string,
  smugmugUrl: string | null = null,
  archive: ArchivePaths = { overlayStoragePath: null, overlayPublicUrl: null, originalStoragePath: null, originalPublicUrl: null },
  retentionDays: number | null = 30
): Promise<string | null> => {
  const now = new Date();
  let retentionExpiresAt: string | null = null;
  if (retentionDays !== null) {
    const expires = new Date(now);
    expires.setDate(expires.getDate() + retentionDays);
    retentionExpiresAt = expires.toISOString();
  }
  // Hard one-year purge deadline: photo storage never survives past a year.
  const purgeAfter = new Date(now);
  purgeAfter.setFullYear(purgeAfter.getFullYear() + 1);

  const { data, error } = await supabase
    .from('event_photos')
    .insert({
      event_id: eventId,
      prompt_id: promptId,
      storage_path: storagePath,
      public_url: publicUrl,
      smugmug_url: smugmugUrl,
      overlay_storage_path: archive.overlayStoragePath,
      overlay_public_url: archive.overlayPublicUrl,
      original_storage_path: archive.originalStoragePath,
      original_public_url: archive.originalPublicUrl,
      retention_expires_at: retentionExpiresAt,
      purge_after: purgeAfter.toISOString(),
    })
    .select('id')
    .maybeSingle();

  if (error) {
    console.error('Failed to save event photo record:', error);
    return null;
  }

  return data?.id || null;
};

/** Reuse a gallery row that already landed for this storage object. */
export const findEventPhotoByStoragePath = async (
  eventId: string,
  storagePath: string,
): Promise<string | null> => {
  if (!eventId || !storagePath) return null;
  const { data, error } = await supabasePublic
    .from('event_photos')
    .select('id')
    .eq('event_id', eventId)
    .eq('storage_path', storagePath)
    .maybeSingle();
  if (error) {
    console.warn('Could not look up an existing event photo:', error.message);
    return null;
  }
  return data?.id || null;
};

export type EventPhotoShareMeta = {
  shareCode: string | null;
  photoSeq: number | null;
};

const readPhotoSeq = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.floor(value);
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = parseInt(value, 10);
    return n > 0 ? n : null;
  }
  return null;
};

/**
 * Share code + optional per-event sequence for a saved photo. photo_seq is omitted
 * when that column has not been added yet, so branded links still work.
 */
export const fetchEventPhotoShareMeta = async (
  photoId: string,
  options: { publicClient?: boolean } = {},
): Promise<EventPhotoShareMeta> => {
  const empty: EventPhotoShareMeta = { shareCode: null, photoSeq: null };
  const client = options.publicClient ? supabasePublic : supabase;
  try {
    const first = await client
      .from('event_photos')
      .select('share_code, photo_seq')
      .eq('id', photoId)
      .maybeSingle();

    let data = first.data as { share_code?: string | null; photo_seq?: number | string | null } | null;
    let error = first.error;
    if (error && /photo_seq/i.test(error.message || '')) {
      const fallback = await client
        .from('event_photos')
        .select('share_code')
        .eq('id', photoId)
        .maybeSingle();
      data = fallback.data as { share_code?: string | null; photo_seq?: number | string | null } | null;
      error = fallback.error;
    }
    if (error) {
      console.warn('Could not read the photo share code:', error.message);
      return empty;
    }
    const code = data?.share_code;
    return {
      shareCode: typeof code === 'string' && code ? code : null,
      photoSeq: readPhotoSeq(data?.photo_seq),
    };
  } catch (err) {
    console.warn('Could not read the photo share code:', err);
    return empty;
  }
};

/**
 * The short branded-link code for a saved photo. Returns null on any problem
 * (column not created yet, network, no row) so callers simply keep the normal link.
 */
export const fetchEventPhotoShareCode = async (photoId: string): Promise<string | null> => {
  const meta = await fetchEventPhotoShareMeta(photoId);
  return meta.shareCode;
};

export const updateEventPhotoSmugmugUrl = async (
  photoId: string,
  smugmugUrl: string
): Promise<void> => {
  const { error } = await supabase
    .from('event_photos')
    .update({ smugmug_url: smugmugUrl })
    .eq('id', photoId);

  if (error) {
    console.error('Failed to update event photo SmugMug URL:', error);
  }
};

export const updateEventPhotoOverlayUrl = async (
  photoId: string,
  overlayStoragePath: string,
  overlayPublicUrl: string
): Promise<void> => {
  const { error } = await supabase
    .from('event_photos')
    .update({
      overlay_storage_path: overlayStoragePath,
      overlay_public_url: overlayPublicUrl,
    })
    .eq('id', photoId);

  if (error) {
    console.error('Failed to update event photo overlay URL:', error);
  }
};

export const updateEventPhotoOriginalUrl = async (
  photoId: string,
  originalStoragePath: string,
  originalPublicUrl: string
): Promise<void> => {
  const { error } = await supabase
    .from('event_photos')
    .update({
      original_storage_path: originalStoragePath,
      original_public_url: originalPublicUrl,
    })
    .eq('id', photoId);

  if (error) {
    console.error('Failed to update event photo original URL:', error);
  }
};

export interface EventAnalytics {
  totalPhotos: number;
  promptStats: Array<{
    promptId: string;
    promptName: string;
    count: number;
    percentage: number;
  }>;
  analyticsResetAt: string | null;
}

const getAnalyticsResetAt = async (eventId: string): Promise<string | null> => {
  const { data, error } = await supabase
    .from('events')
    .select('analytics_reset_at')
    .eq('id', eventId)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to fetch analytics baseline: ${error.message}`);
  }

  return data?.analytics_reset_at ?? null;
};

export const clearEventDocumentationStats = async (eventId: string): Promise<string> => {
  const { data, error } = await supabase.rpc('clear_event_documentation_stats', {
    p_event_id: eventId,
  });

  if (error) {
    throw new Error(error.message || 'Failed to clear event statistics');
  }

  if (!data) {
    throw new Error('Failed to clear event statistics');
  }

  return data;
};

export const getEventAnalytics = async (eventId: string): Promise<EventAnalytics> => {
  const analyticsResetAt = await getAnalyticsResetAt(eventId);

  let query = supabase
    .from('generated_images')
    .select('created_at, prompts(id, name)')
    .eq('event_id', eventId);

  if (analyticsResetAt) {
    query = query.gt('created_at', analyticsResetAt);
  }

  const { data: images, error } = await query;

  if (error) {
    throw new Error(`Failed to fetch analytics: ${error.message}`);
  }

  return aggregateDocumentedEventAnalytics(
    (images || []).map((img) => ({
      createdAt: img.created_at,
      promptId: (img.prompts as any)?.id || 'unknown',
      promptName: (img.prompts as any)?.name || 'Unknown',
    })),
    analyticsResetAt
  );
};

export const getEventChartData = async (eventId: string): Promise<ChartDataPoint[]> => {
  const analyticsResetAt = await getAnalyticsResetAt(eventId);
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  let query = supabase
    .from('generated_images')
    .select('created_at')
    .eq('event_id', eventId);

  const baselineMs = analyticsResetAt ? Date.parse(analyticsResetAt) : NaN;
  if (analyticsResetAt && !Number.isNaN(baselineMs) && baselineMs > thirtyDaysAgo.getTime()) {
    query = query.gt('created_at', analyticsResetAt);
  } else {
    query = query.gte('created_at', thirtyDaysAgo.toISOString());
  }

  const { data: images, error } = await query;

  if (error) {
    throw new Error(`Failed to fetch chart data: ${error.message}`);
  }

  return aggregateDocumentedChartData(
    (images || []).map((img) => img.created_at),
    analyticsResetAt
  );
};

export interface EventPhoneEntry {
  phoneNumber: string;
  sentAt: string;
  status: string;
  imageId: string;
}

const SMS_BATCH_SIZE = 100;

export const getEventPhoneNumbers = async (eventId: string): Promise<EventPhoneEntry[]> => {
  const analyticsResetAt = await getAnalyticsResetAt(eventId);
  let imageQuery = supabase
    .from('generated_images')
    .select('id, created_at')
    .eq('event_id', eventId);

  if (analyticsResetAt) {
    imageQuery = imageQuery.gt('created_at', analyticsResetAt);
  }

  const { data: images, error: imgError } = await imageQuery;

  if (imgError) throw new Error(`Failed to fetch images: ${imgError.message}`);
  if (!images || images.length === 0) return [];

  const imageIds = filterImageIdsForDocumentedStats(
    images.map((image) => ({ id: image.id, createdAt: image.created_at })),
    analyticsResetAt
  );
  if (imageIds.length === 0) return [];
  const allRows: any[] = [];

  for (let i = 0; i < imageIds.length; i += SMS_BATCH_SIZE) {
    const batch = imageIds.slice(i, i + SMS_BATCH_SIZE);
    const { data, error } = await supabase
      .from('sms_logs')
      .select('phone_number, sent_at, status, image_id')
      .in('image_id', batch)
      .order('sent_at', { ascending: true });

    if (error) throw new Error(`Failed to fetch phone numbers: ${error.message}`);
    if (data) allRows.push(...data);
  }

  return allRows.map(row => ({
    phoneNumber: row.phone_number,
    sentAt: row.sent_at,
    status: row.status,
    imageId: row.image_id,
  }));
};

// --- Per-Device Photo Limit ---

const DEVICE_TOKEN_KEY = 'ffp_device_token';

export const getDeviceToken = (): string => {
  let token = localStorage.getItem(DEVICE_TOKEN_KEY);
  if (!token) {
    token = crypto.randomUUID() + '-' + Date.now().toString(36);
    localStorage.setItem(DEVICE_TOKEN_KEY, token);
  }
  return token;
};

export const checkDeviceLimit = async (eventId: string): Promise<DeviceLimitCheckResult> => {
  const deviceToken = getDeviceToken();
  const apiUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/check-device-limit`;
  const headers = {
    'Authorization': `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
  };
  const response = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ eventId, deviceToken, action: 'check' }),
  });
  if (!response.ok) {
    throw new Error(`Device limit check failed (${response.status})`);
  }
  const data = await response.json();
  if (data.error) {
    throw new Error(data.error);
  }
  return data as DeviceLimitCheckResult;
};

export const incrementDeviceUsage = async (eventId: string): Promise<DeviceLimitCheckResult> => {
  const deviceToken = getDeviceToken();
  const apiUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/check-device-limit`;
  const headers = {
    'Authorization': `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
  };
  const response = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ eventId, deviceToken, action: 'increment' }),
  });
  if (!response.ok && response.status !== 403) {
    throw new Error(`Device usage increment failed (${response.status})`);
  }
  const data = await response.json();
  if (data.error) {
    throw new Error(data.error);
  }
  return data as DeviceLimitCheckResult;
};

export const getEventDeviceUsage = async (eventId: string): Promise<DeviceUsageEntry[]> => {
  const { data, error } = await supabase
    .from('event_device_usage')
    .select('id, device_token, ip_address, photo_count, last_interaction_at, created_at')
    .eq('event_id', eventId)
    .order('last_interaction_at', { ascending: false });

  if (error) {
    throw new Error(`Failed to fetch device usage: ${error.message}`);
  }

  return (data || []).map(row => ({
    id: row.id,
    deviceId: row.id,
    deviceToken: row.device_token,
    ipAddress: row.ip_address,
    photoCount: row.photo_count,
    lastInteractionAt: row.last_interaction_at,
    createdAt: row.created_at,
  }));
};

export const resetDeviceUsage = async (deviceUsageId: string): Promise<void> => {
  const { error } = await supabase
    .from('event_device_usage')
    .delete()
    .eq('id', deviceUsageId);

  if (error) {
    throw new Error(`Failed to reset device: ${error.message}`);
  }
};

export interface DisclaimerAcknowledgment {
  id: string;
  eventId: string;
  deviceToken: string | null;
  ipAddress: string | null;
  disclaimerTextSnapshot: string;
  acknowledgedAt: string;
}

export const saveDisclaimerAcknowledgment = async (
  eventId: string,
  disclaimerText: string,
  deviceToken?: string | null
): Promise<void> => {
  const { error } = await supabase
    .from('disclaimer_acknowledgments')
    .insert({
      event_id: eventId,
      disclaimer_text_snapshot: disclaimerText,
      device_token: deviceToken || null,
    });

  if (error) {
    console.error('Failed to save disclaimer acknowledgment:', error);
  }
};

export const getDisclaimerAcknowledgments = async (eventId: string): Promise<DisclaimerAcknowledgment[]> => {
  const { data, error } = await supabase
    .from('disclaimer_acknowledgments')
    .select('id, event_id, device_token, ip_address, disclaimer_text_snapshot, acknowledged_at')
    .eq('event_id', eventId)
    .order('acknowledged_at', { ascending: false });

  if (error) {
    throw new Error(`Failed to fetch disclaimer acknowledgments: ${error.message}`);
  }

  return (data || []).map(item => ({
    id: item.id,
    eventId: item.event_id,
    deviceToken: item.device_token,
    ipAddress: item.ip_address,
    disclaimerTextSnapshot: item.disclaimer_text_snapshot,
    acknowledgedAt: item.acknowledged_at,
  }));
};

export const getDisclaimerAcknowledgmentCount = async (eventId: string): Promise<number> => {
  const { count, error } = await supabase
    .from('disclaimer_acknowledgments')
    .select('*', { count: 'exact', head: true })
    .eq('event_id', eventId);

  if (error) {
    return 0;
  }

  return count || 0;
};

export const deleteEvent = async (eventId: string): Promise<void> => {
  const { error } = await supabase
    .from('events')
    .delete()
    .eq('id', eventId);

  if (error) {
    throw new Error(`Failed to delete event: ${error.message}`);
  }

  clearEventsCache();
};

export const duplicateEvent = async (eventId: string): Promise<Event> => {
  const originalEvent = await getEventById(eventId);

  const generatePasscode = () => {
    return Math.floor(100000 + Math.random() * 900000).toString();
  };

  const newPasscode = generatePasscode();
  const today = new Date();
  const formattedDate = today.toISOString().split('T')[0];

  const duplicatedEvent: Event = {
    ...originalEvent,
    id: '',
    name: `${originalEvent.name} (Copy)`,
    passcode: newPasscode,
    date: formattedDate,
    isActive: true,
    smugmugGalleryKey: '',
    smugmugGalleryUrl: '',
    startDatetime: null,
    endDatetime: null,
    unlimitedCredits: false,
  };

  const savedEvent = await saveEvent(duplicatedEvent);
  clearEventsCache();

  try {
    const overrides = await getKioskTextOverrides(eventId);
    if (overrides.length > 0) {
      const newOverrides = overrides.map(o => ({
        event_id: savedEvent.id,
        language_code: o.languageCode,
        text_key: o.textKey,
        text_value: o.textValue,
        updated_at: new Date().toISOString(),
      }));

      const { error: overridesError } = await supabase
        .from('kiosk_text_overrides')
        .insert(newOverrides);

      if (overridesError) {
        console.error('Failed to copy kiosk text overrides:', overridesError);
      }
    }
  } catch (overridesError) {
    console.error('Failed to copy kiosk text overrides:', overridesError);
  }

  return savedEvent;
};

export const grantEventAccess = async (eventId: string, userId: string): Promise<void> => {
  const { error } = await supabase
    .from('event_access')
    .insert({
      event_id: eventId,
      user_id: userId,
      granted_by: (await getUserId())!
    });

  if (error) {
    if (error.code === '23505') {
      throw new Error('User already has access to this event');
    }
    throw new Error(`Failed to grant access: ${error.message}`);
  }

  clearEventsCache();
};

export const revokeEventAccess = async (eventId: string, userId: string): Promise<void> => {
  const { error } = await supabase
    .from('event_access')
    .delete()
    .eq('event_id', eventId)
    .eq('user_id', userId);

  if (error) {
    throw new Error(`Failed to revoke access: ${error.message}`);
  }

  clearEventsCache();
};

export const getEventAccessList = async (eventId: string): Promise<Array<{ userId: string; email: string; fullName: string | null; grantedAt: string }>> => {
  const { data, error } = await supabase
    .from('event_access')
    .select(`
      user_id,
      created_at,
      user_profiles!event_access_user_id_fkey (
        email,
        full_name
      )
    `)
    .eq('event_id', eventId);

  if (error) {
    throw new Error(`Failed to fetch event access list: ${error.message}`);
  }

  return (data || []).map(item => ({
    userId: item.user_id,
    email: item.user_profiles.email,
    fullName: item.user_profiles.full_name,
    grantedAt: item.created_at
  }));
};

export const transferEventOwnership = async (eventId: string, newOwnerId: string): Promise<void> => {
  const { error } = await supabase
    .rpc('transfer_event_ownership', {
      p_event_id: eventId,
      p_new_owner_id: newOwnerId,
    });

  if (error) {
    throw new Error(`Failed to transfer ownership: ${error.message}`);
  }

  clearEventsCache();
};

export interface DashboardStats {
  totalImages: number;
  totalSms: number;
  totalEvents: number;
  activeEvents: number;
}

export const getDashboardStats = async (): Promise<DashboardStats> => {
  const userId = await getUserId();

  if (!userId) {
    return {
      totalImages: 0,
      totalSms: 0,
      totalEvents: 0,
      activeEvents: 0,
    };
  }

  const userProfile = await getUserProfile();
  const isAdmin = userProfile.role?.toLowerCase() === 'admin';

  let allEvents: any[] = [];
  let eventIds: string[] = [];

  if (isAdmin) {
    const { data: allEventsData } = await supabase
      .from('events')
      .select('id, is_active, start_datetime, end_datetime');
    allEvents = allEventsData || [];
    eventIds = allEvents.map(e => e.id);
  } else {
    const { data: ownedEvents } = await supabase
      .from('events')
      .select('id, is_active, start_datetime, end_datetime')
      .eq('user_id', userId);

    const { data: sharedEventAccess } = await supabase
      .from('event_access')
      .select('event_id, events(id, is_active, start_datetime, end_datetime)')
      .eq('user_id', userId);

    const sharedEvents = sharedEventAccess?.map(access => access.events).filter(Boolean) || [];

    allEvents = [...(ownedEvents || []), ...sharedEvents];
    eventIds = allEvents.map(e => e.id);
  }

  let imagesCount = 0;
  let smsCount = 0;

  if (eventIds.length > 0) {
    const { count: imgCount } = await supabase
      .from('generated_images')
      .select('*', { count: 'exact', head: true })
      .in('event_id', eventIds);
    imagesCount = imgCount || 0;

    try {
      const { data: imageIds } = await supabase
        .from('generated_images')
        .select('id')
        .in('event_id', eventIds);

      if (imageIds && imageIds.length > 0) {
        const allImageIds = imageIds.map(i => i.id);
        for (let i = 0; i < allImageIds.length; i += SMS_BATCH_SIZE) {
          const batch = allImageIds.slice(i, i + SMS_BATCH_SIZE);
          const { count: batchCount } = await supabase
            .from('sms_logs')
            .select('*', { count: 'exact', head: true })
            .in('image_id', batch);
          smsCount += batchCount || 0;
        }
      }
    } catch (smsErr) {
      console.error('Failed to fetch SMS count, continuing without it:', smsErr);
    }
  }

  const totalEvents = allEvents.length;

  const now = new Date();
  const activeEvents = allEvents.filter(e => {
    if (!e.is_active) return false;

    if (e.end_datetime) {
      const endTime = new Date(e.end_datetime);
      if (now > endTime) return false;
    }

    if (e.start_datetime) {
      const startTime = new Date(e.start_datetime);
      if (now < startTime) return false;
    }

    return true;
  }).length;

  return {
    totalImages: imagesCount,
    totalSms: smsCount,
    totalEvents,
    activeEvents,
  };
};

export interface ChartDataPoint {
  date: string;
  generations: number;
}

export const getDashboardChartData = async (): Promise<ChartDataPoint[]> => {
  const userId = await getUserId();

  if (!userId) {
    return [];
  }

  const userProfile = await getUserProfile();
  const isAdmin = userProfile.role?.toLowerCase() === 'admin';

  let eventIds: string[] = [];

  if (isAdmin) {
    const { data: events } = await supabase
      .from('events')
      .select('id');
    eventIds = events?.map(e => e.id) || [];
  } else {
    const { data: events } = await supabase
      .from('events')
      .select('id')
      .eq('user_id', userId);
    eventIds = events?.map(e => e.id) || [];
  }

  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
  sevenDaysAgo.setHours(0, 0, 0, 0);

  const today = new Date();
  today.setHours(23, 59, 59, 999);

  const { data: images } = await supabase
    .from('generated_images')
    .select('created_at')
    .in('event_id', eventIds.length > 0 ? eventIds : ['00000000-0000-0000-0000-000000000000'])
    .gte('created_at', sevenDaysAgo.toISOString())
    .lte('created_at', today.toISOString());

  const dateCounts = new Map<string, number>();

  images?.forEach(img => {
    const date = new Date(img.created_at).toLocaleDateString('en-CA');
    dateCounts.set(date, (dateCounts.get(date) || 0) + 1);
  });

  const result: ChartDataPoint[] = [];
  for (let i = 6; i >= 0; i--) {
    const date = new Date();
    date.setDate(date.getDate() - i);
    const dateStr = date.toLocaleDateString('en-CA');
    const shortDate = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    result.push({
      date: shortDate,
      generations: dateCounts.get(dateStr) || 0
    });
  }

  return result;
};

export interface EventGenerationBreakdown {
  eventId: string;
  eventName: string;
  count: number;
}

export const getGenerationsByDateAndEvent = async (date: string): Promise<EventGenerationBreakdown[]> => {
  const userId = await getUserId();

  if (!userId) {
    return [];
  }

  const userProfile = await getUserProfile();
  const isAdmin = userProfile.role?.toLowerCase() === 'admin';

  let eventsData;

  if (isAdmin) {
    const { data } = await supabase
      .from('events')
      .select('id, name');
    eventsData = data;
  } else {
    const { data } = await supabase
      .from('events')
      .select('id, name')
      .eq('user_id', userId);
    eventsData = data;
  }

  const eventIds = eventsData?.map(e => e.id) || [];

  if (eventIds.length === 0) {
    return [];
  }

  const targetDate = new Date(date + ' ' + new Date().getFullYear());
  targetDate.setHours(0, 0, 0, 0);
  const endOfDay = new Date(targetDate);
  endOfDay.setHours(23, 59, 59, 999);

  const { data: images } = await supabase
    .from('generated_images')
    .select('event_id')
    .in('event_id', eventIds)
    .gte('created_at', targetDate.toISOString())
    .lte('created_at', endOfDay.toISOString());

  const eventCounts = new Map<string, number>();

  images?.forEach(img => {
    if (img.event_id) {
      eventCounts.set(img.event_id, (eventCounts.get(img.event_id) || 0) + 1);
    }
  });

  const eventsMap = new Map(eventsData?.map(e => [e.id, e.name]) || []);

  return Array.from(eventCounts.entries())
    .map(([eventId, count]) => ({
      eventId,
      eventName: eventsMap.get(eventId) || 'Unknown Event',
      count
    }))
    .sort((a, b) => b.count - a.count);
};

export const getAllUsers = async (): Promise<any[]> => {
  const { data: usersData, error } = await supabase
    .from('user_profiles')
    .select(`
      id,
      email,
      full_name,
      role,
      subscription_status,
      subscription_tier_id,
      stripe_customer_id,
      stripe_subscription_id,
      subscription_start_date,
      subscription_end_date,
      created_at,
      updated_at,
      user_credits (
        images_limit,
        images_used,
        sms_limit,
        sms_used,
        events_limit,
        reset_date
      )
    `)
    .order('created_at', { ascending: false });

  if (error) {
    throw new Error(`Failed to fetch all users: ${error.message}`);
  }

  if (!usersData || usersData.length === 0) {
    return [];
  }

  const userIds = usersData.map(u => u.id);

  const { data: eventCounts } = await supabase
    .from('events')
    .select('user_id')
    .in('user_id', userIds);

  const { data: imageCounts } = await supabase
    .from('generated_images')
    .select('user_id')
    .in('user_id', userIds);

  const eventCountMap = new Map<string, number>();
  eventCounts?.forEach(e => {
    if (e.user_id) {
      eventCountMap.set(e.user_id, (eventCountMap.get(e.user_id) || 0) + 1);
    }
  });

  const imageCountMap = new Map<string, number>();
  imageCounts?.forEach(i => {
    if (i.user_id) {
      imageCountMap.set(i.user_id, (imageCountMap.get(i.user_id) || 0) + 1);
    }
  });

  return usersData.map(user => {
    const credits = Array.isArray(user.user_credits) ? user.user_credits[0] : user.user_credits;

    return {
      id: user.id,
      email: user.email,
      full_name: user.full_name,
      role: user.role,
      subscription_status: user.subscription_status,
      subscription_tier_id: user.subscription_tier_id,
      stripe_customer_id: user.stripe_customer_id,
      stripe_subscription_id: user.stripe_subscription_id,
      subscription_start_date: user.subscription_start_date,
      subscription_end_date: user.subscription_end_date,
      created_at: user.created_at,
      updated_at: user.updated_at,
      images_limit: credits?.images_limit || 0,
      images_used: credits?.images_used || 0,
      sms_limit: credits?.sms_limit || 0,
      sms_used: credits?.sms_used || 0,
      events_limit: credits?.events_limit || 0,
      reset_date: credits?.reset_date,
      total_events: eventCountMap.get(user.id) || 0,
      total_images: imageCountMap.get(user.id) || 0,
    };
  });
};

export const getAllEvents = async (): Promise<Event[]> => {
  const { data: eventsData, error: eventsError } = await supabase
    .from('events')
    .select('id, name, event_date, city, is_active, passcode, user_id, aspect_ratio, primary_color, secondary_color, accent_color, hide_logo, hide_event_name, logo_position, logo_size, start_datetime, end_datetime, sms_message, smugmug_gallery_key, smugmug_gallery_url, upload_originals_to_gallery, limit_photos_per_device, max_photos_per_device, qr_access_enabled, gallery_enabled, show_account_promo, hide_skip_start_over, sms_enabled, whatsapp_enabled, email_enabled, email_subject, email_body, download_enabled, qr_sharing_enabled, kiosk_language, kiosk_languages, hide_language_selector, default_kiosk_language, fullscreen_enabled, kiosk_passcode, timezone, disclaimer_enabled, disclaimer_text, private_sharing_mode, skip_clean_version, photo_retention_days, gemini_model, sharing_screen_timeout, credit_limit, credits_used, guest_theme')
    .order('created_at', { ascending: false });

  if (eventsError) {
    throw new Error(`Failed to fetch all events: ${eventsError.message}`);
  }

  if (!eventsData || eventsData.length === 0) {
    return [];
  }

  const userIds = [...new Set(eventsData.map(e => e.user_id).filter(Boolean))];

  const { data: usersData, error: usersError } = await supabase
    .from('user_profiles')
    .select('id, email, full_name')
    .in('id', userIds);

  if (usersError) {
    console.error('Failed to fetch user profiles:', usersError);
  }

  const usersMap = new Map((usersData || []).map(u => [u.id, u]));

  return eventsData.map(e => {
    const userProfile = usersMap.get(e.user_id);

    const now = new Date();
    let isActive = e.is_active;

    if (e.end_datetime) {
      const endTime = new Date(e.end_datetime);
      if (now > endTime) {
        isActive = false;
      }
    }

    if (e.start_datetime) {
      const startTime = new Date(e.start_datetime);
      if (now < startTime) {
        isActive = false;
      }
    }

    return {
      id: e.id,
      name: e.name,
      date: e.event_date,
      city: e.city,
      isActive,
      passcode: e.passcode,
      prompts: [],
      userId: e.user_id,
      userName: userProfile?.full_name || 'Unknown',
      userEmail: userProfile?.email || '',
      createdByEmail: userProfile?.email || '',
      aspectRatio: e.aspect_ratio,
      primaryColor: e.primary_color,
      secondaryColor: e.secondary_color,
      accentColor: e.accent_color,
      hideLogo: e.hide_logo,
      hideEventName: e.hide_event_name,
      logoPosition: e.logo_position || 'top-left',
      logoSize: e.logo_size || 'medium',
      startDatetime: e.start_datetime,
      endDatetime: e.end_datetime,
      smsMessage: e.sms_message,
      smugmugGalleryKey: e.smugmug_gallery_key,
      smugmugGalleryUrl: e.smugmug_gallery_url,
      uploadOriginalsToGallery: e.upload_originals_to_gallery,
      limitPhotosPerDevice: e.limit_photos_per_device || false,
      maxPhotosPerDevice: e.max_photos_per_device || 0,
      qrAccessEnabled: e.qr_access_enabled || false,
      galleryEnabled: e.gallery_enabled || false,
      showAccountPromo: e.show_account_promo !== false,
      hideSkipStartOver: e.hide_skip_start_over || false,
      smsEnabled: e.sms_enabled !== false,
      whatsappEnabled: e.whatsapp_enabled || false,
      emailEnabled: e.email_enabled || false,
      emailSubject: e.email_subject,
      emailBody: e.email_body,
      downloadEnabled: e.download_enabled !== false,
      qrSharingEnabled: e.qr_sharing_enabled !== false,
      kioskLanguage: e.kiosk_language || 'en-US',
      kioskLanguages: e.kiosk_languages || [],
      hideLanguageSelector: e.hide_language_selector || false,
      defaultKioskLanguage: e.default_kiosk_language || null,
      fullscreenEnabled: e.fullscreen_enabled || false,
      kioskPasscode: e.kiosk_passcode || null,
      disclaimerEnabled: e.disclaimer_enabled || false,
      disclaimerText: e.disclaimer_text || null,
      timezone: e.timezone || 'UTC',
      imageResolution: e.image_resolution || null,
      geminiModel: e.gemini_model || null,
      privateSharingMode: e.private_sharing_mode || false,
      skipCleanVersion: e.skip_clean_version || false,
      photoRetentionDays: e.photo_retention_days ?? 30,
      sharingScreenTimeout: e.sharing_screen_timeout ?? 30,
      creditLimit: e.credit_limit ?? null,
      creditsUsed: e.credits_used ?? 0,
      unlimitedCredits: e.unlimited_credits === true,
      guestTheme: readGuestThemeFromRow(e),
    };
  });
};

export const getAllPrompts = async (): Promise<Prompt[]> => {
  const { data, error } = await supabase
    .from('prompts')
    .select(`
      id,
      name,
      description,
      category,
      prompt_text,
      preview_image_url,
      reference_image_url,
      is_active,
      usage_count,
      created_at,
      updated_at,
      tags,
      is_public,
      user_id,
      user_profiles (
        email,
        full_name
      )
    `)
    .order('created_at', { ascending: false });

  if (error) {
    throw new Error(`Failed to fetch all prompts: ${error.message}`);
  }

  return (data || []).map(p => {
    const userProfile = Array.isArray(p.user_profiles) ? p.user_profiles[0] : p.user_profiles;

    return {
      id: p.id,
      name: p.name,
      description: p.description || '',
      previewImage: p.preview_image_url,
      referenceImage: p.reference_image_url,
      promptText: p.prompt_text,
      category: p.category,
      isPublic: p.is_public || false,
      userId: p.user_id,
      tags: p.tags || [],
      userEmail: userProfile?.email,
      userName: userProfile?.full_name,
    };
  });
};

export const getAdminStats = async (): Promise<any> => {
  const [usersData, eventsData, imagesData] = await Promise.all([
    supabase.from('user_profiles').select('id, created_at, subscription_status'),
    supabase.from('events').select('id'),
    supabase.from('generated_images').select('id, created_at')
  ]);

  const totalUsers = usersData.data?.length || 0;
  const activeUsers = usersData.data?.filter(u => u.subscription_status === 'active').length || 0;
  const totalEvents = eventsData.data?.length || 0;
  const totalImages = imagesData.data?.length || 0;

  const last30Days = new Date();
  last30Days.setDate(last30Days.getDate() - 30);
  const recentImages = imagesData.data?.filter(
    img => new Date(img.created_at) > last30Days
  ).length || 0;

  return {
    totalUsers,
    activeUsers,
    totalEvents,
    totalImages,
    recentImages
  };
};

export const getRevenueStats = async (): Promise<any> => {
  const { data, error } = await supabase
    .from('stripe_orders')
    .select('*')
    .eq('status', 'completed');

  if (error) {
    console.error('Failed to fetch revenue stats:', error);
    return {
      totalRevenue: 0,
      monthlyRevenue: 0,
      orderCount: 0
    };
  }

  const totalRevenue = data?.reduce((sum, order) => sum + (order.amount_total || 0), 0) || 0;

  const currentMonth = new Date();
  currentMonth.setDate(1);
  currentMonth.setHours(0, 0, 0, 0);

  const monthlyRevenue = data?.filter(order =>
    new Date(order.created_at) >= currentMonth
  ).reduce((sum, order) => sum + (order.amount_total || 0), 0) || 0;

  return {
    totalRevenue: totalRevenue / 100,
    monthlyRevenue: monthlyRevenue / 100,
    orderCount: data?.length || 0
  };
};

export const getAvailableEventPasses = async (): Promise<UserEventPass[]> => {
  const userId = await getUserId();

  if (!userId) {
    throw new Error('User not authenticated');
  }

  const { data, error } = await supabase.rpc('get_available_passes', {
    p_user_id: userId
  });

  if (error) {
    throw new Error(`Failed to fetch available passes: ${error.message}`);
  }

  return (data || []).map((pass: any) => ({
    id: pass.id,
    userId,
    tierId: pass.tier_id,
    tierName: pass.tier_name,
    durationHours: pass.duration_hours,
    purchasedAt: pass.purchased_at,
    activatedAt: null,
    eventId: null,
    expiresAt: null,
    isActive: false,
  }));
};

export const activateEventPass = async (
  passId: string,
  eventId: string
): Promise<{ success: boolean; expiresAt?: string; message: string }> => {
  const userId = await getUserId();

  if (!userId) {
    throw new Error('User not authenticated');
  }

  const { data, error } = await supabase.rpc('activate_pass', {
    p_pass_id: passId,
    p_event_id: eventId,
    p_user_id: userId
  });

  if (error) {
    throw new Error(`Failed to activate pass: ${error.message}`);
  }

  if (!data || data.length === 0) {
    throw new Error('Failed to activate pass: No response from server');
  }

  const result = data[0];
  return {
    success: result.success,
    expiresAt: result.expires_at,
    message: result.message,
  };
};

export const getUserEventPass = async (passId: string): Promise<UserEventPass | null> => {
  const userId = await getUserId();

  if (!userId) {
    throw new Error('User not authenticated');
  }

  const { data, error } = await supabase
    .from('user_event_passes')
    .select(`
      *,
      subscription_tiers(name, event_pass_duration_hours)
    `)
    .eq('id', passId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to fetch pass: ${error.message}`);
  }

  if (!data) {
    return null;
  }

  const tierData = data.subscription_tiers as any;
  let expiresAt: string | undefined;

  if (data.activated_at && tierData?.event_pass_duration_hours) {
    const activatedDate = new Date(data.activated_at);
    const expirationDate = addHours(activatedDate, tierData.event_pass_duration_hours);
    expiresAt = expirationDate.toISOString();
  }

  return {
    id: data.id,
    userId: data.user_id,
    tierId: data.tier_id,
    tierName: tierData?.name || '',
    durationHours: tierData?.event_pass_duration_hours || 0,
    purchasedAt: data.purchased_at,
    activatedAt: data.activated_at || undefined,
    eventId: data.event_id || undefined,
    expiresAt,
    isActive: expiresAt ? new Date() < new Date(expiresAt) : false,
  };
};

export const updateUserTimezone = async (timezone: string): Promise<void> => {
  const userId = await getUserId();

  if (!userId) {
    throw new Error('User not authenticated');
  }

  const { error } = await supabase
    .from('user_profiles')
    .update({ timezone })
    .eq('id', userId);

  if (error) {
    throw new Error(`Failed to update timezone: ${error.message}`);
  }
};

export const syncSmugMugGallery = async (
  eventId: string,
  galleryKey: string,
  galleryUrl: string
): Promise<void> => {
  const userId = await getUserId();

  if (!userId) {
    throw new Error('User not authenticated');
  }

  const { error } = await supabase
    .from('events')
    .update({
      smugmug_gallery_key: galleryKey,
      smugmug_gallery_url: galleryUrl,
    })
    .eq('id', eventId)
    .eq('user_id', userId);

  if (error) {
    throw new Error(`Failed to sync SmugMug gallery: ${error.message}`);
  }
};

export const updateSmugMugGalleryUrl = async (
  eventId: string,
  galleryUrl: string
): Promise<void> => {
  const userId = await getUserId();

  if (!userId) {
    throw new Error('User not authenticated');
  }

  const { error } = await supabase
    .from('events')
    .update({ smugmug_gallery_url: galleryUrl })
    .eq('id', eventId)
    .eq('user_id', userId);

  if (error) {
    throw new Error(`Failed to update gallery URL: ${error.message}`);
  }
};

export const createSmugMugGalleryForEvent = async (
  eventId: string,
  eventName: string,
  city?: string
): Promise<{ galleryKey: string; galleryUrl: string }> => {
  const globalSettings = await getGlobalSettings();

  if (globalSettings.smugmugConnectionStatus !== 'connected') {
    throw new Error('SmugMug is not connected. Please connect SmugMug in settings first.');
  }

  const { createSmugMugGallery } = await import('./smugmugService');
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  const galleryName = city ? `${eventName} - ${city}` : eventName;

  const { galleryId, galleryUrl } = await createSmugMugGallery(
    galleryName,
    'public',
    anonKey
  );

  const { error: updateError } = await supabase
    .from('events')
    .update({
      smugmug_gallery_key: galleryId,
      smugmug_gallery_url: galleryUrl,
    })
    .eq('id', eventId);

  if (updateError) {
    throw new Error(`Gallery created but failed to link to event: ${updateError.message}`);
  }

  return {
    galleryKey: galleryId,
    galleryUrl: galleryUrl,
  };
};

export const getUserSubscriptionType = async (): Promise<UserSubscriptionType> => {
  const userId = await getUserId();

  if (!userId) {
    throw new Error('User not authenticated');
  }

  const { data, error } = await supabase.rpc('get_user_subscription_type', {
    p_user_id: userId
  });

  if (error) {
    throw new Error(`Failed to get subscription type: ${error.message}`);
  }

  if (!data || data.length === 0) {
    return {
      subscriptionType: 'free',
      tierName: 'Free',
      hasActiveSub: false,
      hasAvailablePasses: false,
    };
  }

  const result = data[0];
  return {
    subscriptionType: result.subscription_type,
    tierName: result.tier_name,
    hasActiveSub: result.has_active_sub,
    hasAvailablePasses: result.has_available_passes,
  };
};

export const getConcurrentEventLimit = async (eventId?: string): Promise<ConcurrentEventLimit> => {
  const userId = await getUserId();

  if (!userId) {
    throw new Error('User not authenticated');
  }

  const { data, error } = await supabase.rpc('can_create_concurrent_event', {
    p_user_id: userId,
    p_event_id: eventId || null,
    p_event_source: 'subscription'
  });

  if (error) {
    throw new Error(`Failed to check concurrent event limit: ${error.message}`);
  }

  if (!data || data.length === 0) {
    throw new Error('No result returned from concurrent event check');
  }

  const result = data[0];
  return {
    canCreate: result.can_create,
    currentCount: result.current_count,
    limitCount: result.limit_count,
    errorMessage: result.error_message,
  };
};

export const hasActivatedEventPass = async (eventId: string): Promise<boolean> => {
  const { data, error } = await supabase.rpc('has_activated_event_pass', {
    p_event_id: eventId
  });

  if (error) {
    console.error('Error checking if event has activated pass:', error);
    return false;
  }

  return data === true;
};

export const validateEventTimeRestrictions = async (
  startDatetime?: string,
  endDatetime?: string,
  passId?: string,
  eventId?: string
): Promise<EventTimeValidation> => {
  const userId = await getUserId();

  if (!userId) {
    throw new Error('User not authenticated');
  }

  const { data, error } = await supabase.rpc('validate_event_time_restrictions', {
    p_user_id: userId,
    p_start_datetime: startDatetime || null,
    p_end_datetime: endDatetime || null,
    p_pass_id: passId || null,
    p_event_id: eventId || null,
  });

  if (error) {
    throw new Error(`Failed to validate event restrictions: ${error.message}`);
  }

  if (!data || data.length === 0) {
    throw new Error('No validation result returned');
  }

  const result = data[0];
  return {
    isValid: result.is_valid,
    errorMessage: result.error_message,
    restrictionType: result.restriction_type,
  };
};

export const hasActiveSubscription = async (): Promise<boolean> => {
  const userId = await getUserId();

  if (!userId) {
    return false;
  }

  const { data, error } = await supabase.rpc('has_active_subscription', {
    p_user_id: userId
  });

  if (error) {
    console.error('Failed to check subscription status:', error);
    return false;
  }

  return data === true;
};

// --- One-Time-Use QR Access Codes ---

const generateSecureToken = (): string => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
};

export const generateAccessCodes = async (eventId: string, count: number): Promise<EventAccessCode[]> => {
  if (count < 1 || count > 500) {
    throw new Error('Count must be between 1 and 500');
  }

  const batchId = crypto.randomUUID();
  const codes = Array.from({ length: count }, () => ({
    event_id: eventId,
    token: generateSecureToken(),
    is_used: false,
    batch_id: batchId,
  }));

  const { data, error } = await supabase
    .from('event_access_codes')
    .insert(codes)
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    throw new Error(`Failed to generate access codes: ${error.message}`);
  }

  return (data || []).map(row => ({
    id: row.id,
    eventId: row.event_id,
    token: row.token,
    isUsed: row.is_used,
    redeemedAt: row.redeemed_at,
    redeemedIp: row.redeemed_ip,
    redeemedDeviceToken: row.redeemed_device_token,
    createdAt: row.created_at,
    batchId: row.batch_id,
  }));
};

export const getEventAccessCodes = async (eventId: string): Promise<EventAccessCode[]> => {
  const { data, error } = await supabase
    .from('event_access_codes')
    .select('*')
    .eq('event_id', eventId)
    .order('created_at', { ascending: false });

  if (error) {
    throw new Error(`Failed to fetch access codes: ${error.message}`);
  }

  return (data || []).map(row => ({
    id: row.id,
    eventId: row.event_id,
    token: row.token,
    isUsed: row.is_used,
    redeemedAt: row.redeemed_at,
    redeemedIp: row.redeemed_ip,
    redeemedDeviceToken: row.redeemed_device_token,
    createdAt: row.created_at,
    batchId: row.batch_id,
  }));
};

export const deleteAccessCode = async (codeId: string): Promise<void> => {
  const { error } = await supabase
    .from('event_access_codes')
    .delete()
    .eq('id', codeId);

  if (error) {
    throw new Error(`Failed to delete access code: ${error.message}`);
  }
};

export const deleteAllAccessCodes = async (eventId: string): Promise<void> => {
  const { error } = await supabase
    .from('event_access_codes')
    .delete()
    .eq('event_id', eventId);

  if (error) {
    throw new Error(`Failed to delete all access codes: ${error.message}`);
  }
};

export const redeemAccessCode = async (token: string, deviceToken?: string): Promise<AccessCodeRedemptionResult> => {
  const apiUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/redeem-access-code`;
  const headers = {
    'Authorization': `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
  };
  const response = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ token, deviceToken }),
  });

  const data = await response.json();

  if (data.error) {
    throw new Error(data.error);
  }

  return data as AccessCodeRedemptionResult;
};

// --- Prompt Translations ---

export const getPromptTranslations = async (promptId: string): Promise<PromptTranslation[]> => {
  const { data, error } = await supabase
    .from('prompt_translations')
    .select('id, prompt_id, language_code, name, description')
    .eq('prompt_id', promptId);

  if (error) {
    console.error('Failed to fetch prompt translations:', error);
    return [];
  }

  return (data || []).map((row: any) => ({
    id: row.id,
    promptId: row.prompt_id,
    languageCode: row.language_code,
    name: row.name,
    description: row.description || '',
  }));
};

export const getPromptTranslationsBatch = async (
  promptIds: string[],
  options: { publicClient?: boolean } = {},
): Promise<Record<string, PromptTranslation[]>> => {
  if (promptIds.length === 0) return {};

  const client = options.publicClient ? supabasePublic : supabase;
  const { data, error } = await client
    .from('prompt_translations')
    .select('id, prompt_id, language_code, name, description')
    .in('prompt_id', promptIds);

  if (error) {
    console.error('Failed to fetch prompt translations batch:', error);
    return {};
  }

  const result: Record<string, PromptTranslation[]> = {};
  for (const row of data || []) {
    const pid = row.prompt_id;
    if (!result[pid]) result[pid] = [];
    result[pid].push({
      id: row.id,
      promptId: row.prompt_id,
      languageCode: row.language_code,
      name: row.name,
      description: row.description || '',
    });
  }

  return result;
};

export const savePromptTranslation = async (translation: PromptTranslation): Promise<void> => {
  const { error } = await supabase
    .from('prompt_translations')
    .upsert({
      prompt_id: translation.promptId,
      language_code: translation.languageCode,
      name: translation.name,
      description: translation.description || null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'prompt_id,language_code' });

  if (error) {
    throw new Error(`Failed to save prompt translation: ${error.message}`);
  }
};

export const savePromptTranslationsBatch = async (translations: PromptTranslation[]): Promise<void> => {
  if (translations.length === 0) return;

  const rows = translations.map(t => ({
    prompt_id: t.promptId,
    language_code: t.languageCode,
    name: t.name,
    description: t.description || null,
    updated_at: new Date().toISOString(),
  }));

  const { error } = await supabase
    .from('prompt_translations')
    .upsert(rows, { onConflict: 'prompt_id,language_code' });

  if (error) {
    throw new Error(`Failed to save prompt translations: ${error.message}`);
  }
};

export const deletePromptTranslation = async (promptId: string, languageCode: string): Promise<void> => {
  const { error } = await supabase
    .from('prompt_translations')
    .delete()
    .eq('prompt_id', promptId)
    .eq('language_code', languageCode);

  if (error) {
    throw new Error(`Failed to delete prompt translation: ${error.message}`);
  }
};

export const autoTranslatePrompts = async (
  prompts: { id: string; name: string; description: string }[],
  targetLanguage: string
): Promise<{ id: string; name: string; description: string }[]> => {
  const apiUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/translate-prompts`;
  const headers = {
    'Authorization': `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
  };

  const response = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ prompts, targetLanguage }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || `Translation failed (${response.status})`);
  }

  const data = await response.json();

  if (!data.translations || !Array.isArray(data.translations)) {
    throw new Error('Invalid translation response');
  }

  return data.translations;
};

// --- Kiosk Text Overrides ---

export const getKioskTextOverrides = async (
  eventId: string,
  options: { publicClient?: boolean } = {},
): Promise<KioskTextOverride[]> => {
  const client = options.publicClient ? supabasePublic : supabase;
  const { data, error } = await client
    .from('kiosk_text_overrides')
    .select('id, event_id, language_code, text_key, text_value')
    .eq('event_id', eventId);

  if (error) {
    console.error('Failed to fetch kiosk text overrides:', error);
    return [];
  }

  return (data || []).map(row => ({
    id: row.id,
    eventId: row.event_id,
    languageCode: row.language_code,
    textKey: row.text_key,
    textValue: row.text_value,
  }));
};

export const saveKioskTextOverrides = async (overrides: KioskTextOverride[]): Promise<void> => {
  if (overrides.length === 0) return;

  const rows = overrides.map(o => ({
    event_id: o.eventId,
    language_code: o.languageCode,
    text_key: o.textKey,
    text_value: o.textValue,
    updated_at: new Date().toISOString(),
  }));

  const { error } = await supabase
    .from('kiosk_text_overrides')
    .upsert(rows, { onConflict: 'event_id,language_code,text_key' });

  if (error) {
    throw new Error(`Failed to save kiosk text overrides: ${error.message}`);
  }
};

export const deleteSingleKioskTextOverride = async (eventId: string, languageCode: string, textKey: string): Promise<void> => {
  const { error } = await supabase
    .from('kiosk_text_overrides')
    .delete()
    .eq('event_id', eventId)
    .eq('language_code', languageCode)
    .eq('text_key', textKey);

  if (error) {
    throw new Error(`Failed to delete kiosk text override: ${error.message}`);
  }
};

export const deleteKioskTextOverrides = async (eventId: string, languageCode: string): Promise<void> => {
  const { error } = await supabase
    .from('kiosk_text_overrides')
    .delete()
    .eq('event_id', eventId)
    .eq('language_code', languageCode);

  if (error) {
    throw new Error(`Failed to delete kiosk text overrides: ${error.message}`);
  }
};

export const autoTranslateKioskText = async (
  texts: { key: string; value: string }[],
  targetLanguage: string
): Promise<{ key: string; value: string }[]> => {
  const apiUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/translate-kiosk-text`;
  const headers = {
    'Authorization': `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
  };

  const response = await fetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ texts, targetLanguage }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || `Translation failed (${response.status})`);
  }

  const data = await response.json();

  if (!data.translations || !Array.isArray(data.translations)) {
    throw new Error('Invalid translation response');
  }

  return data.translations;
};
