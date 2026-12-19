/**
 * Guest Regenerate: lets a guest ask for a new AI version of the same photo and style from the
 * sharing screen, up to a per-event limit set by the event owner/admin.
 *
 * Backed by three per-event columns (see the staged SQL, not yet applied):
 *   allow_guest_regenerate        boolean default false
 *   max_guest_regenerations       integer default 2 (1-10)
 *   hide_regenerate_after_share   boolean default true
 * Until those columns exist, reads fall back to the defaults and saves skip them.
 */

export const DEFAULT_MAX_GUEST_REGENERATIONS = 2;
export const MIN_GUEST_REGENERATIONS = 1;
export const MAX_GUEST_REGENERATIONS = 10;

export const GUEST_REGENERATE_COLUMNS = [
  'allow_guest_regenerate',
  'max_guest_regenerations',
  'hide_regenerate_after_share',
] as const;

export interface GuestRegenerateSettings {
  allowGuestRegenerate: boolean;
  maxGuestRegenerations: number;
  hideRegenerateAfterShare: boolean;
}

/** Clamp the per-guest limit to a whole number from 1 to 10; anything unusable becomes the default (2). */
export function clampMaxGuestRegenerations(value: unknown): number {
  if (value === null || value === undefined || value === '') return DEFAULT_MAX_GUEST_REGENERATIONS;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_MAX_GUEST_REGENERATIONS;
  const whole = Math.floor(n);
  if (whole < MIN_GUEST_REGENERATIONS) return MIN_GUEST_REGENERATIONS;
  if (whole > MAX_GUEST_REGENERATIONS) return MAX_GUEST_REGENERATIONS;
  return whole;
}

/** Read the settings from an events row (snake_case) or an Event object (camelCase). Missing = defaults. */
export function readGuestRegenerateSettings(source: Record<string, unknown> | null | undefined): GuestRegenerateSettings {
  const s = source || {};
  const pick = (snake: string, camel: string) => (s[snake] !== undefined ? s[snake] : s[camel]);
  return {
    allowGuestRegenerate: pick('allow_guest_regenerate', 'allowGuestRegenerate') === true,
    maxGuestRegenerations: clampMaxGuestRegenerations(pick('max_guest_regenerations', 'maxGuestRegenerations')),
    hideRegenerateAfterShare: pick('hide_regenerate_after_share', 'hideRegenerateAfterShare') !== false,
  };
}

/** The three columns to write when saving an event. */
export function guestRegenerateColumns(settings: Partial<GuestRegenerateSettings> | null | undefined): Record<string, boolean | number> {
  const s = readGuestRegenerateSettings((settings || {}) as Record<string, unknown>);
  return {
    allow_guest_regenerate: s.allowGuestRegenerate,
    max_guest_regenerations: s.maxGuestRegenerations,
    hide_regenerate_after_share: s.hideRegenerateAfterShare,
  };
}

/** How the guest has taken (or started taking) the photo, for "hide after share". */
export interface GuestShareState {
  smsSent?: boolean;
  emailSent?: boolean;
  whatsappSent?: boolean;
  smsQueued?: boolean;
  emailQueued?: boolean;
  downloaded?: boolean;
  printStarted?: boolean;
  qrOpened?: boolean;
}

/** True once the guest has shared, downloaded, printed, or opened the QR code for this photo. */
export function guestHasSharedPhoto(state: GuestShareState): boolean {
  return Boolean(
    state.smsSent || state.emailSent || state.whatsappSent ||
    state.smsQueued || state.emailQueued ||
    state.downloaded || state.printStarted || state.qrOpened
  );
}

export function regenerationsLeft(settings: Partial<GuestRegenerateSettings>, regenerationsUsed: number): number {
  const max = clampMaxGuestRegenerations(settings.maxGuestRegenerations);
  const used = Number.isFinite(regenerationsUsed) && regenerationsUsed > 0 ? Math.floor(regenerationsUsed) : 0;
  return Math.max(0, max - used);
}

export interface RegenerateVisibilityInput {
  settings: Partial<GuestRegenerateSettings> | null | undefined;
  view: string;
  regenerationsUsed: number;
  /** The captured camera photo is still in memory (not true for a restored "last photo"). */
  hasSourceImage: boolean;
  hasSelectedPrompt: boolean;
  shared: boolean;
}

/**
 * Show the Regenerate button only on the sharing ("result") screen, for an AI generation whose
 * source photo and prompt are still available, when the event allows it, regenerations remain,
 * and (if the event hides it after sharing) the guest has not shared yet.
 */
export function canShowGuestRegenerate(input: RegenerateVisibilityInput): boolean {
  const s = readGuestRegenerateSettings((input.settings || {}) as Record<string, unknown>);
  if (!s.allowGuestRegenerate) return false;
  if (input.view !== 'result') return false;
  if (!input.hasSourceImage || !input.hasSelectedPrompt) return false;
  if (regenerationsLeft(s, input.regenerationsUsed) <= 0) return false;
  if (s.hideRegenerateAfterShare && input.shared) return false;
  return true;
}
