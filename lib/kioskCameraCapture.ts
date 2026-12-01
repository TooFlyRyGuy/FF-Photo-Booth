// Rules for starting a capture from a tap on the kiosk camera screen.

/** Ignore background taps for this long after the camera screen appears. */
export const CAMERA_TAP_GUARD_MS = 1000;

/** Clicks on these elements must run their own handlers, not start a capture. */
export const CAMERA_CAPTURE_IGNORE_SELECTOR =
  'button, a, input, select, textarea, label, [role="button"], [data-no-capture]';

export function isInteractiveCameraTapTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { closest?: (selector: string) => unknown };
  if (typeof el.closest !== 'function') return false;
  return el.closest(CAMERA_CAPTURE_IGNORE_SELECTOR) != null;
}

/**
 * Whether a tap/click on the camera screen should start the same countdown
 * as the shutter button. The shutter itself calls takePhoto directly.
 */
export function shouldStartCaptureFromCameraTap(input: {
  view: string;
  countdownActive: boolean;
  cameraReady: boolean;
  cameraError: boolean;
  msSinceViewEntered: number;
  target: unknown;
  guardMs?: number;
}): boolean {
  if (input.view !== 'camera') return false;
  if (input.countdownActive) return false;
  if (input.cameraError) return false;
  if (!input.cameraReady) return false;
  const guard = input.guardMs ?? CAMERA_TAP_GUARD_MS;
  if (input.msSinceViewEntered < guard) return false;
  if (isInteractiveCameraTapTarget(input.target)) return false;
  return true;
}
