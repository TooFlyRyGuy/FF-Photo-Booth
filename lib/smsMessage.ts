/**
 * Default guest SMS / WhatsApp message template.
 *
 * `{image_url}` must stay at the end so the photo link is always included.
 * The Supabase Edge Functions `twilio-send-sms` and `send-whatsapp` keep their own copy of this
 * string (they are deployed separately), so update those fallbacks too when this changes.
 */
export const DEFAULT_SMS_MESSAGE =
  "Thanks for having fun with Fun Frame Photo at {event_name}! Here's your photo: {image_url}";

/** Previous column / form default. Kept so new events can drop it instead of saving it again. */
export const LEGACY_DEFAULT_SMS_MESSAGE =
  "Here's your AI-generated photo from {event_name}! {image_url}";

const LEGACY_DEFAULT_SMS_WITH_NAME =
  /^Here's your AI-generated photo from .+! \{image_url\}$/;

/** The event's own template, or the default when it is missing/blank. */
export function smsMessageOrDefault(value: string | null | undefined): string {
  return value && value.trim() ? value : DEFAULT_SMS_MESSAGE;
}

/**
 * True when the value is blank or is the current/legacy default, including the legacy
 * default with `{event_name}` already replaced by an event name.
 */
export function isDefaultSmsMessage(value: string | null | undefined): boolean {
  if (!value || !value.trim()) return true;
  const trimmed = value.trim();
  return (
    trimmed === DEFAULT_SMS_MESSAGE ||
    trimmed === LEGACY_DEFAULT_SMS_MESSAGE ||
    LEGACY_DEFAULT_SMS_WITH_NAME.test(trimmed)
  );
}

/**
 * Value to store on a newly created or duplicated event.
 * Null lets `twilio-send-sms` apply {@link DEFAULT_SMS_MESSAGE} with placeholders intact.
 * Custom templates are kept as written.
 */
export function smsMessageForNewEvent(value: string | null | undefined): string | null {
  if (isDefaultSmsMessage(value)) return null;
  return value!.trim();
}
