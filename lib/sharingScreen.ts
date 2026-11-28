// Sharing screen rules. Pure logic so it can be tested without a browser.

export const DEFAULT_SHARING_TIMEOUT_SECONDS = 30;
export const MIN_SHARING_TIMEOUT_SECONDS = 5;
export const MAX_SHARING_TIMEOUT_SECONDS = 120;

/**
 * Seconds before the SENT screen auto-resets. 0 (or any value below 1) means
 * "no timeout": the screen stays until a guest taps Start Over. A missing
 * value keeps the old 30 second default. No schema change: the existing
 * events.sharing_screen_timeout integer column already stores 0.
 */
export function sharingTimeoutSeconds(value: number | null | undefined): number {
  if (value === null || value === undefined || Number.isNaN(value)) return DEFAULT_SHARING_TIMEOUT_SECONDS;
  if (value < 1) return 0;
  return Math.floor(value);
}

export function hasSharingTimeout(value: number | null | undefined): boolean {
  return sharingTimeoutSeconds(value) > 0;
}

/** Event editor input: keep "no timeout" as 0, otherwise clamp to 5..120. */
export function normalizeSharingTimeoutInput(raw: string): number {
  const n = parseInt(raw, 10);
  if (Number.isNaN(n)) return DEFAULT_SHARING_TIMEOUT_SECONDS;
  if (n <= 0) return 0;
  return Math.min(MAX_SHARING_TIMEOUT_SECONDS, Math.max(MIN_SHARING_TIMEOUT_SECONDS, n));
}

/**
 * Start Over / Skip links. With no timeout they are always shown, even when
 * the event hides them, so the kiosk can never get stuck on the sharing screen.
 */
export function showStartOverControls(input: { hideSkipStartOver?: boolean | null; sharingScreenTimeout?: number | null }): boolean {
  if (!hasSharingTimeout(input.sharingScreenTimeout)) return true;
  return input.hideSkipStartOver !== true;
}

export type SharingLayout = 'touch' | 'desktop';

/**
 * Touch screens (phones, tablets, the 12.9" booth iPad, the native kiosk app)
 * get the big-photo layout with an icon row at every size. Only a mouse or
 * trackpad at 1024px+ keeps the desktop split view.
 */
export function pickSharingLayout(input: {
  coarsePointer: boolean;
  anyFinePointer: boolean;
  canHover: boolean;
  maxTouchPoints: number;
  wide: boolean;
  override?: string | null;
}): SharingLayout {
  if (input.override === 'touch' || input.override === 'desktop') return input.override;
  if (!input.wide) return 'touch';
  if (input.coarsePointer) return 'touch';
  if (!input.canHover && input.maxTouchPoints > 0) return 'touch';
  // iPadOS reports a desktop (Mac) browser, but has touch points and no fine pointer.
  if (input.maxTouchPoints > 1 && !input.anyFinePointer) return 'touch';
  return 'desktop';
}

/** In auto-print events the first copy prints itself; guests may still print more up to the per-photo cap. */
export function canGuestPrintMore(input: { printEnabled: boolean; printMaxCopies: number; copiesSent: number }): boolean {
  if (!input.printEnabled) return false;
  return input.copiesSent < Math.max(1, input.printMaxCopies);
}
