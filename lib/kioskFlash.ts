/** Flash mode, low-light detection, and hardware torch helpers for kiosk capture. */

export type FlashMode = 'auto' | 'on' | 'off';
export type HardwareFlashKind = 'torch' | 'fillLight';
export type FlashStrategy = 'none' | 'torch' | 'fillLight' | 'screen';

export const DEFAULT_FLASH_MODE: FlashMode = 'auto';
export const FLASH_MODE_CYCLE: FlashMode[] = ['auto', 'on', 'off'];
export const LOW_LIGHT_LUMINANCE_THRESHOLD = 55;
export const LUMINANCE_SAMPLE_SIZE = 32;
export const SCREEN_FLASH_PULSE_MS = 300;
export const SCREEN_FLASH_FADE_MS = 180;
export const HARDWARE_FLASH_SETTLE_MS = 180;

export type FlashTrackCapabilities = {
  torch?: boolean;
  fillLightMode?: string[];
};

export type FlashTrackLike = {
  getCapabilities?: () => object | undefined;
  applyConstraints?: (constraints: MediaTrackConstraints) => Promise<void>;
};

export function nextFlashMode(mode: FlashMode): FlashMode {
  const index = FLASH_MODE_CYCLE.indexOf(mode);
  if (index < 0) return DEFAULT_FLASH_MODE;
  return FLASH_MODE_CYCLE[(index + 1) % FLASH_MODE_CYCLE.length];
}

/** Rec. 709 average luminance of an RGBA buffer, 0–255. */
export function averageLuminanceFromRgba(data: ArrayLike<number>): number {
  if (!data || data.length < 4) return 0;
  let sum = 0;
  let count = 0;
  for (let i = 0; i + 2 < data.length; i += 4) {
    sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    count += 1;
  }
  return count === 0 ? 0 : sum / count;
}

export function isLowLight(
  luminance: number,
  threshold: number = LOW_LIGHT_LUMINANCE_THRESHOLD,
): boolean {
  return Number.isFinite(luminance) && luminance < threshold;
}

export function shouldFireFlash(input: {
  mode: FlashMode;
  luminance?: number | null;
}): boolean {
  if (input.mode === 'off') return false;
  if (input.mode === 'on') return true;
  if (input.luminance == null || !Number.isFinite(input.luminance)) return false;
  return isLowLight(input.luminance);
}

export function readTrackFlashCapabilities(track: FlashTrackLike | null | undefined): {
  torch: boolean;
  fillLight: boolean;
} {
  const caps = (track?.getCapabilities?.() || {}) as FlashTrackCapabilities;
  return {
    torch: caps.torch === true,
    fillLight: Array.isArray(caps.fillLightMode) && caps.fillLightMode.includes('flash'),
  };
}

export function decideFlashStrategy(input: {
  shouldFire: boolean;
  torchSupported: boolean;
  fillLightSupported?: boolean;
}): FlashStrategy {
  if (!input.shouldFire) return 'none';
  if (input.torchSupported) return 'torch';
  if (input.fillLightSupported) return 'fillLight';
  return 'screen';
}

export async function enableHardwareFlash(
  track: FlashTrackLike | null | undefined,
): Promise<HardwareFlashKind | null> {
  if (!track?.applyConstraints) return null;
  const caps = readTrackFlashCapabilities(track);
  if (caps.torch) {
    try {
      await track.applyConstraints({ advanced: [{ torch: true } as MediaTrackConstraintSet] });
      return 'torch';
    } catch {
      // Torch was advertised but failed; try fill light, then the caller falls back to screen flash.
    }
  }
  if (caps.fillLight) {
    try {
      await track.applyConstraints({ advanced: [{ fillLightMode: 'flash' } as MediaTrackConstraintSet] });
      return 'fillLight';
    } catch {
      return null;
    }
  }
  return null;
}

export async function disableHardwareFlash(
  track: FlashTrackLike | null | undefined,
  kind: HardwareFlashKind | null,
): Promise<void> {
  if (!kind || !track?.applyConstraints) return;
  try {
    if (kind === 'torch') {
      await track.applyConstraints({ advanced: [{ torch: false } as MediaTrackConstraintSet] });
    } else {
      await track.applyConstraints({ advanced: [{ fillLightMode: 'off' } as MediaTrackConstraintSet] });
    }
  } catch {
    // Best-effort: never block capture cleanup on torch shutdown.
  }
}

export function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Sample average luminance from a live video frame using a tiny offscreen canvas. */
export function sampleVideoLuminance(
  video: { videoWidth: number; videoHeight: number } | null | undefined,
  draw: (canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) => void,
  size: number = LUMINANCE_SAMPLE_SIZE,
): number | null {
  if (!video || !video.videoWidth || !video.videoHeight) return null;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  draw(canvas, ctx);
  const pixels = ctx.getImageData(0, 0, size, size).data;
  return averageLuminanceFromRgba(pixels);
}
