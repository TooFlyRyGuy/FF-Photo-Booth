// Stay on the processing screen while a guest is entering a phone or email.

/** If the guest abandons a typed or focused field, proceed after this long. */
export const QUEUE_HOLD_IDLE_MS = 60_000;

/**
 * Whether generation finishing (or a later check) should keep the kiosk on
 * the processing screen instead of opening the share screen.
 *
 * Hold when a contact field is focused, or when there is unsent typed text.
 * Release when the guest queues/sends, clears the fields, or has been idle
 * for idleMs. Guests who never started typing are not held.
 */
export function shouldHoldProcessingForQueueInput(input: {
  phoneTyped: string;
  emailTyped: string;
  inputFocused: boolean;
  smsQueued: boolean;
  emailQueued: boolean;
  msSinceLastInputActivity: number;
  idleMs?: number;
}): boolean {
  const idleMs = input.idleMs ?? QUEUE_HOLD_IDLE_MS;
  if (input.msSinceLastInputActivity >= idleMs) return false;

  if (input.inputFocused) return true;

  const pendingPhone = input.phoneTyped.trim().length > 0 && !input.smsQueued;
  const pendingEmail = input.emailTyped.trim().length > 0 && !input.emailQueued;
  return pendingPhone || pendingEmail;
}
