const GUEST_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidGuestEmail(value: string): boolean {
  return GUEST_EMAIL_PATTERN.test(value.trim());
}

export type SendChannel = 'sms' | 'email';

/**
 * Channels to auto-send once the photo is ready. A filled-in phone or email
 * is not enough: that channel must have been queued on its own.
 */
export function queuedSendChannels(input: {
  smsEnabled: boolean;
  emailEnabled: boolean;
  smsQueued: boolean;
  emailQueued: boolean;
  phone: string;
  email: string;
}): SendChannel[] {
  const channels: SendChannel[] = [];
  if (input.smsEnabled && input.smsQueued && input.phone.length >= 10) channels.push('sms');
  if (input.emailEnabled && input.emailQueued && isValidGuestEmail(input.email)) channels.push('email');
  return channels;
}

export function sentDeliveryMessageKey(input: {
  smsSent: boolean;
  emailSent: boolean;
  whatsappSent?: boolean;
}): string {
  const whatsappSent = !!input.whatsappSent;
  if (input.smsSent && input.emailSent) return 'kiosk.sentViaTextAndEmail';
  if (whatsappSent && input.emailSent) return 'kiosk.sentViaWhatsAppAndEmail';
  if (input.emailSent) return 'kiosk.sentViaEmail';
  if (input.smsSent) return 'kiosk.sentViaText';
  return 'kiosk.checkYourPhone';
}

/** Processing-screen SMS SEND is disabled until a 10-digit number is typed and nothing is queued or sending. */
export function guestSmsQueueSendDisabled(input: {
  phone: string;
  smsQueued: boolean;
  smsSending: boolean;
}): boolean {
  return input.smsQueued || input.smsSending || input.phone.length < 10;
}

/** Processing-screen email SEND is disabled until the address is valid and nothing is queued or sending. */
export function guestEmailQueueSendDisabled(input: {
  email: string;
  emailQueued: boolean;
  emailSending: boolean;
}): boolean {
  return input.emailQueued || input.emailSending || !isValidGuestEmail(input.email);
}

/** Sharing-screen SMS SEND is enabled as soon as the number is long enough and SMS is not already queued or sending. */
export function guestSmsShareSendDisabled(input: {
  phone: string;
  smsSending: boolean;
  smsQueued?: boolean;
}): boolean {
  return input.smsSending || !!input.smsQueued || input.phone.length < 10;
}

/** Sharing-screen email SEND is enabled as soon as the address is valid and email is not already queued or sending. */
export function guestEmailShareSendDisabled(input: {
  email: string;
  emailSending: boolean;
  emailQueued?: boolean;
}): boolean {
  return input.emailSending || !!input.emailQueued || !isValidGuestEmail(input.email);
}

/** A guest link the QR code and share messages may use. Base64 and other non-https values are never shared. */
export function isShareableHttpsUrl(url: string | null | undefined): url is string {
  return !!url && url.startsWith('https://') && url.length < 500;
}

/** SMS and email need both a real https link and the saved image record. */
export function shareSendReady(shareUrl: string | null | undefined, generatedImageId: string | null | undefined): boolean {
  return isShareableHttpsUrl(shareUrl) && !!generatedImageId;
}

/** Queue the tap when the photo is on screen but the save has not produced a link and record yet. */
export function shouldQueueShareSendUntilReady(input: {
  shareUrl?: string | null;
  generatedImageId?: string | null;
}): boolean {
  return !shareSendReady(input.shareUrl, input.generatedImageId);
}

/**
 * Claim one send for this photo, channel, and destination. A second claim with
 * the same key is refused so a tap and the queued-send effect cannot both fire.
 */
export function claimShareSend(started: Set<string>, key: string): boolean {
  if (started.has(key)) return false;
  started.add(key);
  return true;
}

/** Retry is offered only after a save failed and no save is already running. */
export function canRetryPhotoSave(input: { saveFailed: boolean; saveInFlight: boolean }): boolean {
  return input.saveFailed && !input.saveInFlight;
}

/** Start Over, a new capture, or the next guest bumps the epoch. A finished await must not act on the new session. */
export function shareSessionStillCurrent(epochAtAction: number, currentEpoch: number): boolean {
  return epochAtAction === currentEpoch;
}

/** A queued send or print belongs only to the session that queued it. */
export function queuedShareStillCurrent(queuedEpoch: number | null, currentEpoch: number): boolean {
  return queuedEpoch !== null && queuedEpoch === currentEpoch;
}

export type ShareQueueState = {
  epoch: number;
  smsQueued: boolean;
  emailQueued: boolean;
  printQueued: boolean;
  queuedSendEpoch: number | null;
  printQueuedEpoch: number | null;
};

/**
 * Start a new kiosk session. Guest Regenerate keeps a held SMS or email only
 * when that queue belongs to the session being left, and moves it onto the new
 * epoch. A queued print is always cleared. Start Over drops every queue.
 */
export function beginShareSession(
  state: ShareQueueState,
  opts?: { preserveQueued?: boolean },
): ShareQueueState {
  const previousEpoch = state.epoch;
  const epoch = previousEpoch + 1;
  if (opts?.preserveQueued) {
    const keepSend = (state.smsQueued || state.emailQueued)
      && queuedShareStillCurrent(state.queuedSendEpoch, previousEpoch);
    return {
      epoch,
      smsQueued: keepSend ? state.smsQueued : false,
      emailQueued: keepSend ? state.emailQueued : false,
      printQueued: false,
      queuedSendEpoch: keepSend ? epoch : null,
      printQueuedEpoch: null,
    };
  }
  return {
    epoch,
    smsQueued: false,
    emailQueued: false,
    printQueued: false,
    queuedSendEpoch: null,
    printQueuedEpoch: null,
  };
}

/** Stamp a new queue onto the session that is on screen now. */
export function queueShareOnSession(
  state: ShareQueueState,
  channel: 'sms' | 'email' | 'print',
): ShareQueueState {
  if (channel === 'print') {
    return { ...state, printQueued: true, printQueuedEpoch: state.epoch };
  }
  return {
    ...state,
    smsQueued: channel === 'sms' ? true : state.smsQueued,
    emailQueued: channel === 'email' ? true : state.emailQueued,
    queuedSendEpoch: state.epoch,
  };
}

/**
 * After an awaited save, queue only if this is still the same session.
 * Start Over during the await must not attach the old tap to the next guest.
 */
export function queueShareAfterAwait(
  state: ShareQueueState,
  epochAtAction: number,
  channel: 'sms' | 'email' | 'print',
): ShareQueueState {
  if (!shareSessionStillCurrent(epochAtAction, state.epoch)) return state;
  return queueShareOnSession(state, channel);
}

/** A queued entry fires only for the session that owns it, and only once the photo is ready. */
export function queuedShareMayFire(input: {
  queued: boolean;
  queuedEpoch: number | null;
  currentEpoch: number;
  ready: boolean;
}): boolean {
  return input.queued && input.ready && queuedShareStillCurrent(input.queuedEpoch, input.currentEpoch);
}

/**
 * Enter in a guest phone or email field should run the same SEND action as the
 * matching button, but only when that button is enabled.
 */
export function guestContactEnterShouldSend(input: {
  key: string;
  sendDisabled: boolean;
  repeat?: boolean;
  composing?: boolean;
}): boolean {
  if (input.key !== 'Enter') return false;
  if (input.repeat || input.composing) return false;
  return !input.sendDisabled;
}

/**
 * Send to Another empties the phone or email so the next person can type a
 * new destination. A queued send still reads the typed value, so that field
 * stays until the queue fires. An in-flight send already captured its
 * destination, so clearing the field does not change it.
 */
export function sendAnotherClearsContact(input: { queued: boolean }): boolean {
  return !input.queued;
}

/** After Send to Another, focus the channel that just succeeded when it is still available. */
export function sendAnotherFocusChannel(input: {
  smsSent: boolean;
  emailSent: boolean;
  smsAvailable: boolean;
  emailAvailable: boolean;
}): 'sms' | 'email' | null {
  if (input.emailSent && !input.smsSent && input.emailAvailable) return 'email';
  if (input.smsAvailable) return 'sms';
  if (input.emailAvailable) return 'email';
  return null;
}
