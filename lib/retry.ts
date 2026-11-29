/**
 * Retries an async step a few times with a short backoff. Used for the kiosk's background saves,
 * which run after the guest already sees the photo, so a Wi-Fi blip should not lose the record.
 *
 * A step "fails" when it throws or when `isSuccess` says the value is not good enough
 * (for helpers that return `{ error }` or `null` instead of throwing). After the last attempt the
 * last value is returned, or the last error is rethrown, so callers keep their own fallbacks.
 */
export interface RetryOptions<T> {
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  isSuccess?: (value: T) => boolean;
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (attempt: number, reason: unknown) => void;
}

export function retryDelayMs(attempt: number, baseDelayMs = 400, maxDelayMs = 3000): number {
  return Math.min(baseDelayMs * Math.pow(2, Math.max(0, attempt - 1)), maxDelayMs);
}

export async function retryAsync<T>(step: () => Promise<T>, options: RetryOptions<T> = {}): Promise<T> {
  const attempts = Math.max(1, Math.floor(options.attempts ?? 3));
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const isSuccess = options.isSuccess ?? (() => true);

  let lastValue: T | undefined;
  let lastError: unknown;
  let threw = false;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const value = await step();
      if (isSuccess(value)) return value;
      lastValue = value;
      threw = false;
      lastError = undefined;
    } catch (error) {
      lastError = error;
      threw = true;
    }
    if (attempt < attempts) {
      options.onRetry?.(attempt, threw ? lastError : lastValue);
      await sleep(retryDelayMs(attempt, options.baseDelayMs, options.maxDelayMs));
    }
  }

  if (threw) throw lastError;
  return lastValue as T;
}
