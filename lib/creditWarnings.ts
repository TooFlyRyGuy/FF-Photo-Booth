/**
 * Low-credit warning decisions, kept pure so they can be unit tested.
 *
 * A lookup failure must never be treated as a balance of 0 (that sent false
 * "almost exhausted" emails). Only a successful remaining-credit total may
 * produce a warning, and only the single most severe level is sent.
 *
 * Thresholds (most to least severe):
 *   critical  remaining <= 10
 *   low       remaining <= 50
 *   warning   remaining <= 100
 *
 * Per-device dedupe uses the existing localStorage keys
 * `ffp_credit_warned_{level}_{userId}`. Escalating to a more severe level
 * still sends; a less severe level is not sent once a more severe one has
 * been chosen. Keys clear when the balance is back above 100.
 */

export type CreditWarningLevel = 'critical' | 'low' | 'warning';

export const CREDIT_WARNING_THRESHOLDS: Record<CreditWarningLevel, number> = {
  critical: 10,
  low: 50,
  warning: 100,
};

/** Most severe first. */
export const CREDIT_WARNING_LEVELS: CreditWarningLevel[] = ['critical', 'low', 'warning'];

/** Give up on a hung get_total_credits request after this long and treat it as a failed lookup. */
export const TOTAL_CREDITS_TIMEOUT_MS = 8000;

export type TotalCreditsResult =
  | { ok: true; total: number }
  | { ok: false };

export interface TotalCreditsOutcome {
  data?: unknown;
  /** Supabase `{ error }` (network failures land here too). */
  error?: unknown;
  /** Set when the call threw or timed out instead of returning. */
  thrown?: unknown;
}

export interface CreditWarningStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type TotalCreditsRpc = (
  userId: string,
  signal: AbortSignal
) => Promise<{ data?: unknown; error?: unknown }>;

export function creditWarningStorageKey(level: CreditWarningLevel, userId: string): string {
  return `ffp_credit_warned_${level}_${userId}`;
}

export function pickCreditWarningLevel(remaining: number): CreditWarningLevel | null {
  if (typeof remaining !== 'number' || !Number.isFinite(remaining)) return null;
  if (remaining <= CREDIT_WARNING_THRESHOLDS.critical) return 'critical';
  if (remaining <= CREDIT_WARNING_THRESHOLDS.low) return 'low';
  if (remaining <= CREDIT_WARNING_THRESHOLDS.warning) return 'warning';
  return null;
}

function moreSevereLevels(level: CreditWarningLevel): CreditWarningLevel[] {
  const i = CREDIT_WARNING_LEVELS.indexOf(level);
  return i <= 0 ? [] : CREDIT_WARNING_LEVELS.slice(0, i);
}

function lessSevereLevels(level: CreditWarningLevel): CreditWarningLevel[] {
  const i = CREDIT_WARNING_LEVELS.indexOf(level);
  return i < 0 ? [] : CREDIT_WARNING_LEVELS.slice(i + 1);
}

/**
 * Given a known remaining balance, pick at most one warning to send and
 * update the per-device dedupe keys. Does not send anything itself.
 */
export function nextCreditWarningToSend(
  remaining: number,
  userId: string,
  storage: CreditWarningStorage
): CreditWarningLevel | null {
  if (!userId) return null;

  const level = pickCreditWarningLevel(remaining);

  // Full recovery: allow the same levels to be sent again on a later drop.
  if (level === null) {
    for (const l of CREDIT_WARNING_LEVELS) {
      storage.removeItem(creditWarningStorageKey(l, userId));
    }
    return null;
  }

  if (storage.getItem(creditWarningStorageKey(level, userId))) {
    return null;
  }

  // A more severe warning was already sent and the balance has not recovered
  // above 100, so do not also send (or later send) a milder one.
  for (const severe of moreSevereLevels(level)) {
    if (storage.getItem(creditWarningStorageKey(severe, userId))) {
      return null;
    }
  }

  storage.setItem(creditWarningStorageKey(level, userId), '1');
  for (const milder of lessSevereLevels(level)) {
    storage.setItem(creditWarningStorageKey(milder, userId), '1');
  }
  return level;
}

export function interpretTotalCredits(outcome: TotalCreditsOutcome): TotalCreditsResult {
  if (outcome.thrown !== undefined || (outcome.error !== undefined && outcome.error !== null)) {
    return { ok: false };
  }
  if (outcome.data === null || outcome.data === undefined) {
    return { ok: false };
  }
  const total = typeof outcome.data === 'number' ? outcome.data : Number(outcome.data);
  if (!Number.isFinite(total)) return { ok: false };
  return { ok: true, total };
}

/**
 * Run a get_total_credits RPC with an AbortController and a Promise.race
 * timeout, so a hung request is a failed lookup and does not block the kiosk.
 */
export async function fetchTotalCreditsResult(
  userId: string,
  rpc: TotalCreditsRpc,
  timeoutMs: number = TOTAL_CREDITS_TIMEOUT_MS
): Promise<TotalCreditsResult> {
  if (!userId) return { ok: false };

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<TotalCreditsResult>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ ok: false });
    }, timeoutMs);
  });

  try {
    return await Promise.race([
      (async () => {
        try {
          const { data, error } = await rpc(userId, controller.signal);
          return interpretTotalCredits({ data, error });
        } catch (thrown) {
          return interpretTotalCredits({ thrown });
        }
      })(),
      timeout,
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export const defaultCreditWarningStorage: CreditWarningStorage = {
  getItem(key) {
    try {
      if (typeof localStorage === 'undefined') return null;
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(key, value);
    } catch {
      // Private mode or disabled storage must not break the photo flow.
    }
  },
  removeItem(key) {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.removeItem(key);
    } catch {
      // same as setItem
    }
  },
};

export interface CreditWarningPayload {
  userId: string;
  eventName: string;
  remainingCredits: number;
  warningLevel: CreditWarningLevel;
}

export interface SendLowCreditWarningDeps {
  getTotalCreditsResult: (userId: string) => Promise<TotalCreditsResult>;
  sendWarning: (payload: CreditWarningPayload) => Promise<void> | void;
  storage?: CreditWarningStorage;
}

/**
 * Look up the owner's remaining credits and, if the lookup succeeded, send at
 * most one warning. A failed, timed-out, or skipped lookup sends nothing.
 * Never throws: a failure here must not break the photo flow.
 */
export async function sendLowCreditWarningIfNeeded(
  options: {
    userId: string;
    eventName: string;
    /** When true (admin "no credit check" / unlimited_credits), do not look up or send. */
    skip?: boolean;
  },
  deps: SendLowCreditWarningDeps
): Promise<CreditWarningLevel | null> {
  try {
    if (options.skip || !options.userId) return null;

    const result = await deps.getTotalCreditsResult(options.userId);
    if (!result.ok) return null;

    const storage = deps.storage ?? defaultCreditWarningStorage;
    const level = nextCreditWarningToSend(result.total, options.userId, storage);
    if (!level) return null;

    const payload: CreditWarningPayload = {
      userId: options.userId,
      eventName: options.eventName,
      remainingCredits: result.total,
      warningLevel: level,
    };
    // Fire-and-forget the email so a slow or hung edge function does not hold up the photo flow.
    try {
      void Promise.resolve(deps.sendWarning(payload)).catch((err) => {
        console.error(`Credit warning (${level}) failed:`, err);
      });
    } catch (err) {
      console.error(`Credit warning (${level}) failed:`, err);
    }
    return level;
  } catch (err) {
    console.error('Failed to check credits for warning:', err);
    return null;
  }
}

export function createMemoryCreditWarningStorage(
  initial?: Record<string, string>
): CreditWarningStorage {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}
