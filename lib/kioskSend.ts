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

/** Sharing-screen SMS SEND is disabled until the link is ready, the number is long enough, and SMS is not sending. */
export function guestSmsShareSendDisabled(input: {
  phone: string;
  smsSending: boolean;
  sendLinkReady: boolean;
}): boolean {
  return input.smsSending || input.phone.length < 10 || !input.sendLinkReady;
}

/** Sharing-screen email SEND is disabled until the link is ready, the address is valid, and email is not sending. */
export function guestEmailShareSendDisabled(input: {
  email: string;
  emailSending: boolean;
  sendLinkReady: boolean;
}): boolean {
  return input.emailSending || !isValidGuestEmail(input.email) || !input.sendLinkReady;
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
