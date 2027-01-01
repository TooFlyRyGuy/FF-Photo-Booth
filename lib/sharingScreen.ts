// Sharing screen rules. Pure logic so it can be tested without a browser.

export const DEFAULT_SHARING_TIMEOUT_SECONDS = 30;
export const MIN_SHARING_TIMEOUT_SECONDS = 5;
export const MAX_SHARING_TIMEOUT_SECONDS = 120;

/**
 * Seconds before the sharing or Sent screen auto-resets. 0 (or any value
 * below 1) means "no timeout": the screen stays until a guest taps Start
 * Over. A missing value keeps the old 30 second default. No schema change:
 * the existing events.sharing_screen_timeout integer column already stores 0.
 */
export function sharingTimeoutSeconds(value: number | null | undefined): number {
  if (value === null || value === undefined || Number.isNaN(value)) return DEFAULT_SHARING_TIMEOUT_SECONDS;
  if (value < 1) return 0;
  return Math.floor(value);
}

export function hasSharingTimeout(value: number | null | undefined): boolean {
  return sharingTimeoutSeconds(value) > 0;
}

/** The countdown applies to the sharing screen and the Sent screen. */
export function isSharingCountdownView(view: string): boolean {
  return view === 'result' || view === 'delivery';
}

/** Whether the "Starting over in N seconds" label should show. */
export function showSharingCountdown(input: {
  view: string;
  sharingScreenTimeout?: number | null;
}): boolean {
  return isSharingCountdownView(input.view) && hasSharingTimeout(input.sharingScreenTimeout);
}

/**
 * Whether the auto-reset timer should tick. The countdown can still be shown
 * on the sharing screen while the share link is being prepared, but ticking
 * is paused until shareUrl is ready so a short timeout cannot expire during
 * "Preparing link…".
 */
export function sharingCountdownShouldTick(input: {
  view: string;
  sharingScreenTimeout?: number | null;
  shareUrl?: string | null;
  /** Pause while a guest is typing in an email/phone field. */
  inputFocused?: boolean;
  /** Pause while a share sheet (email, SMS, QR, etc.) is open. */
  sheetOpen?: boolean;
  /** The guest downloaded the photo from this sharing screen. */
  downloaded?: boolean;
  /** A phone number or email is typed on the sharing screen and not sent yet. */
  contactTyped?: boolean;
  /** Pause while Guest Regenerate is creating a new photo. */
  regenerateInFlight?: boolean;
  /**
   * Guest Regenerate deferred save: the photo is on screen from memory and
   * has no share link yet. The walk-away timer still needs to run so timeout
   * can save the kept photo.
   */
  deferredPending?: boolean;
  /** A text queued on the sharing screen and not sent yet. */
  smsQueued?: boolean;
  /** An email queued on the sharing screen and not sent yet. */
  emailQueued?: boolean;
  smsSending?: boolean;
  emailSending?: boolean;
  /** A print tap waiting for the saved photo record. */
  printQueued?: boolean;
  /**
   * Guest Regenerate held this SMS or email for Approve & Send. The walk-away
   * countdown still runs so timeout can save the photo and send once.
   */
  heldForApproval?: boolean;
}): boolean {
  if (!showSharingCountdown(input)) return false;
  // An ordinary queue waiting on the background save holds the countdown.
  // A Guest Regenerate message held for approval does not: timeout has to send it.
  if (sharingSendHoldActive(input)) return false;
  // Normally wait for the share link, but a guest who already downloaded the photo
  // can still be counted down even if the link never arrives (for example the save failed).
  // A deferred unapproved photo also has no link yet; timeout still has to save it.
  if (!input.shareUrl && !input.downloaded && !input.deferredPending) return false;
  if (input.inputFocused || input.sheetOpen) return false;
  if (input.regenerateInFlight) return false;
  // A phone or email typed on the sharing screen but not sent yet: keep the screen for the guest.
  if (input.view === 'result' && input.contactTyped) return false;
  return true;
}

/** True while a queued text, email, or print still has to go out. */
export function sharingSendHoldActive(input: {
  smsQueued?: boolean;
  emailQueued?: boolean;
  smsSending?: boolean;
  emailSending?: boolean;
  printQueued?: boolean;
  /** Held Guest Regenerate queues do not pause the walk-away countdown. */
  heldForApproval?: boolean;
}): boolean {
  if (input.smsSending || input.emailSending || input.printQueued) return true;
  if (input.heldForApproval) return false;
  return !!(input.smsQueued || input.emailQueued);
}

/** Seconds the Thank You screen stays visible before returning to start. */
export const THANK_YOU_HOLD_SECONDS = 5;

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

// ---------------------------------------------------------------------------
// Event palette for the sharing buttons
// ---------------------------------------------------------------------------

/** Today's sharing button green, used when an event has no usable palette. */
export const SHARE_BUTTON_FALLBACK_BG = '#15803d';

const DARK_TEXT = '#0f172a';
const LIGHT_TEXT = '#ffffff';

function parseHex(input: string | null | undefined): [number, number, number] | null {
  if (!input) return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(input.trim());
  if (!m) return null;
  let hex = m[1];
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

/** WCAG relative luminance, 0 (black) to 1 (white). Returns null for an invalid colour. */
export function relativeLuminance(hex: string | null | undefined): number | null {
  const rgb = parseHex(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(l1: number, l2: number): number {
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

/** White or near-black, whichever reads better on the given background. */
export function readableTextColor(bg: string): string {
  const l = relativeLuminance(bg);
  if (l === null) return LIGHT_TEXT;
  return contrastRatio(l, relativeLuminance(DARK_TEXT)!) > contrastRatio(l, 1) ? DARK_TEXT : LIGHT_TEXT;
}

/**
 * Filled button colours for the sharing screen, taken from the event's palette
 * (the same primaryColor / accentColor / secondaryColor the kiosk already uses).
 * Order: primary, accent, secondary. A colour is skipped when it is missing, not a
 * hex value, or so close to white that a filled button would vanish on the white page.
 * With no usable colour, the previous green is used.
 */
export function pickShareButtonColors(event: {
  primaryColor?: string | null;
  accentColor?: string | null;
  secondaryColor?: string | null;
}): { bg: string; fg: string; fromPalette: boolean } {
  for (const candidate of [event.primaryColor, event.accentColor, event.secondaryColor]) {
    const lum = relativeLuminance(candidate);
    if (lum === null || lum > 0.8) continue;
    const bg = candidate!.trim().startsWith('#') ? candidate!.trim() : `#${candidate!.trim()}`;
    return { bg, fg: readableTextColor(bg), fromPalette: true };
  }
  return { bg: SHARE_BUTTON_FALLBACK_BG, fg: LIGHT_TEXT, fromPalette: false };
}
