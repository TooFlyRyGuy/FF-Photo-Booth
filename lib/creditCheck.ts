/**
 * Kiosk credit check decisions, kept pure so they can be unit tested.
 *
 * A balance check has three outcomes:
 * - 'ok'         the RPC answered and there are enough credits
 * - 'no-credits' the RPC answered and there are not enough credits (the only case that may show OUT OF CREDITS)
 * - 'error'      we could not get an answer (network down, RPC error, timeout, exception)
 *
 * Before this, an error was read as a balance of 0, so a kiosk that lost Wi-Fi showed OUT OF CREDITS.
 */
export type CreditCheckStatus = 'ok' | 'no-credits' | 'error';

/** The parts of a get_user_credit_balance row that the decision needs. */
export interface CreditBalanceRow {
  image_credits?: number | null;
  event_credits?: number | null;
}

export interface CreditRpcOutcome {
  data?: CreditBalanceRow | null;
  /** Supabase `{ error }` (network failures land here too, e.g. "TypeError: Failed to fetch"). */
  error?: unknown;
  /** Set when the call threw or timed out instead of returning. */
  thrown?: unknown;
}

export interface CreditDecision {
  status: CreditCheckStatus;
  /** Credits of the requested type. 0 for 'error' (unknown) and for a missing row. */
  remaining: number;
}

export function decideCreditCheck(
  outcome: CreditRpcOutcome,
  type: 'image' | 'event' = 'image',
  creditCost = 1
): CreditDecision {
  if (outcome.thrown !== undefined || (outcome.error !== undefined && outcome.error !== null)) {
    return { status: 'error', remaining: 0 };
  }
  // The RPC answered. No row means this owner has no user_credits row, i.e. genuinely no credits.
  const row = outcome.data ?? null;
  const raw = row ? (type === 'image' ? row.image_credits : row.event_credits) : 0;
  const remaining = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
  const needed = Math.max(1, creditCost);
  return { status: remaining >= needed ? 'ok' : 'no-credits', remaining };
}

/** Wait before connection retry number `attempt` (1-based): 2s, 4s, 8s, 16s, then 30s. */
export function connectionRetryDelayMs(attempt: number): number {
  return Math.min(2000 * Math.pow(2, Math.max(0, attempt - 1)), 30000);
}

/** How often the OUT OF CREDITS screen re-checks the balance. */
export const NO_CREDITS_RECHECK_MS = 30000;

/** Give up on a hung balance request after this long and treat it as a connection error. */
export const CREDIT_CHECK_TIMEOUT_MS = 10000;
