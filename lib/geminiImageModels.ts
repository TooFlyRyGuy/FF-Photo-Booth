/**
 * Gemini image model ids an admin can store on an account, event, or prompt.
 *
 * "latest" is stored as that literal. gemini-generate-image resolves it to
 * Nano Banana 2.1 (gemini-nano-banana-2.1). Do not retarget it here.
 */
export const NANO_BANANA_3_MODEL_ID = 'gemini-nano-banana-3';
export const NANO_BANANA_3_LABEL = 'Nano Banana 3';

export const KNOWN_GEMINI_IMAGE_MODEL_IDS = [
  'latest',
  NANO_BANANA_3_MODEL_ID,
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-image',
  'gemini-3-pro-image',
  'gemini-2.5-flash-image',
] as const;

export function isKnownGeminiImageModel(model: string | null | undefined): boolean {
  if (!model) return false;
  return (KNOWN_GEMINI_IMAGE_MODEL_IDS as readonly string[]).includes(model);
}
