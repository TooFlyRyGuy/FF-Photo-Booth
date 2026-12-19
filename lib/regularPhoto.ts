/**
 * Regular Photo mode: the guest's camera photo with the event overlay, no AI generation and no credits.
 *
 * Modes live in events.enabled_modes (text[], default '{photo}', no CHECK constraint). The existing
 * 'photo' value stays exactly as it is and is shown to people as "AI Photo"; Regular Photo is the new
 * value 'regular_photo'. Existing events therefore keep behaving as AI Photo with no backfill.
 */

export const AI_PHOTO_MODE = 'photo';
export const REGULAR_PHOTO_MODE = 'regular_photo';

/** Modes that run an AI generation (and so need credits and Gemini). */
export const AI_GENERATION_MODES = ['photo', 'sticker', 'card'] as const;

/** The modes an event offers; an empty or missing list means AI Photo, as before. */
export function normalizeEnabledModes(enabledModes: readonly string[] | null | undefined): string[] {
  const modes = (enabledModes || []).filter((m): m is string => typeof m === 'string' && m !== '');
  return modes.length > 0 ? [...modes] : [AI_PHOTO_MODE];
}

export const isRegularPhotoMode = (mode: string | null | undefined): boolean => mode === REGULAR_PHOTO_MODE;

export const eventOffersRegularPhoto = (enabledModes: readonly string[] | null | undefined): boolean =>
  normalizeEnabledModes(enabledModes).includes(REGULAR_PHOTO_MODE);

/** True when the guest is in the Regular Photo flow for this session. */
export function isRegularPhotoSession(
  selectedMode: string | null | undefined,
  enabledModes: readonly string[] | null | undefined
): boolean {
  if (selectedMode) return isRegularPhotoMode(selectedMode);
  const modes = normalizeEnabledModes(enabledModes);
  return modes.length === 1 && modes[0] === REGULAR_PHOTO_MODE;
}

/** True when every mode the event offers is Regular Photo (nothing on this event uses AI or credits). */
export function eventIsRegularPhotoOnly(enabledModes: readonly string[] | null | undefined): boolean {
  return normalizeEnabledModes(enabledModes).every(isRegularPhotoMode);
}

/** True when at least one offered mode runs an AI generation. 'video' is coming soon and never generates. */
export function eventOffersAiGeneration(enabledModes: readonly string[] | null | undefined): boolean {
  return normalizeEnabledModes(enabledModes).some(m => (AI_GENERATION_MODES as readonly string[]).includes(m));
}

/**
 * On an event that offers Regular Photo next to AI modes, the Tap to Start credit check must not stop
 * guests, because they may choose the free Regular Photo. The AI modes are checked when picked instead.
 */
export function deferStartCreditCheck(enabledModes: readonly string[] | null | undefined): boolean {
  return eventOffersRegularPhoto(enabledModes) && eventOffersAiGeneration(enabledModes);
}

export interface RegularPhotoRoute {
  view: 'camera';
  mode: typeof REGULAR_PHOTO_MODE;
  prompt: null;
}

/** Regular Photo skips style selection and guest questions and goes straight to the camera. */
export const regularPhotoRoute = (): RegularPhotoRoute => ({ view: 'camera', mode: REGULAR_PHOTO_MODE, prompt: null });

/** Where Back from the camera goes in Regular Photo: the mode picker when there is a choice, else the start screen. */
export function regularPhotoBackTarget(enabledModes: readonly string[] | null | undefined): 'mode-select' | 'attract' {
  return normalizeEnabledModes(enabledModes).length > 1 ? 'mode-select' : 'attract';
}

/** The event overlay for a Regular Photo (no prompt, so no per-prompt override). Null = no overlay. */
export function regularPhotoOverlayUrl(event: { overlayImageUrl?: string | null } | null | undefined): string | null {
  const url = event?.overlayImageUrl;
  return typeof url === 'string' && url.trim() !== '' ? url : null;
}

export interface RecordPromptCandidate {
  id?: string | null;
  mode?: string | null;
}

/**
 * generated_images.prompt_id is NOT NULL and save_generated_image only accepts a prompt assigned to the
 * event, and printing reads the generated_images row. A Regular Photo has no style, so its record is
 * filed under a prompt assigned to the event: an AI Photo style first, otherwise the first assigned
 * prompt. Null when the event has no prompts (then SMS, email and print wait until the staged SQL
 * allows a record without a prompt; download, QR and WhatsApp still work).
 */
export function recordPromptIdForRegularPhoto(prompts: readonly RecordPromptCandidate[] | null | undefined): string | null {
  const list = (prompts || []).filter(p => p && typeof p.id === 'string' && p.id !== '');
  const photo = list.find(p => !p.mode || p.mode === AI_PHOTO_MODE);
  return (photo || list[0])?.id ?? null;
}

/** File name part used for gallery uploads of Regular Photos. */
export const REGULAR_PHOTO_FILE_LABEL = 'Photo';
