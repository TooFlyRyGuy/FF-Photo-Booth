/**
 * Default guest SMS / WhatsApp message template.
 *
 * `{image_url}` must stay at the end so the photo link is always included.
 * The Supabase Edge Functions `twilio-send-sms` and `send-whatsapp` keep their own copy of this
 * string (they are deployed separately), so update those fallbacks too when this changes.
 */
export const DEFAULT_SMS_MESSAGE =
  "Thanks for having fun with Fun Frame Photo at {event_name}! Here's your photo: {image_url}";

/** The event's own template, or the default when it is missing/blank. */
export function smsMessageOrDefault(value: string | null | undefined): string {
  return value && value.trim() ? value : DEFAULT_SMS_MESSAGE;
}
