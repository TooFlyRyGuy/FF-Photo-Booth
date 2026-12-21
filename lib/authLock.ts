/**
 * Browser auth lock with a finite wait. `@supabase/auth-js` 2.87.1 asks for the
 * exclusive `navigator.locks` mutex with `acquireTimeout = -1`, so `getSession()`
 * / `getUser()` can hang forever if another frozen mobile tab never releases it.
 *
 * If the lock is not acquired in time, the operation still runs so the app can
 * recover instead of sitting on a loading screen.
 */

export const AUTH_LOCK_TIMEOUT_MS = 8000;

type LockFunc = <R>(name: string, acquireTimeout: number, fn: () => Promise<R>) => Promise<R>;

const isAbortError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: string }).name;
  return name === 'AbortError' || (error as { isAcquireTimeout?: boolean }).isAcquireTimeout === true;
};

export function createTimeoutLock(
  timeoutMs: number = AUTH_LOCK_TIMEOUT_MS,
  locks: LockManager | undefined = globalThis.navigator?.locks,
): LockFunc {
  const waitMs = Math.max(1, Math.floor(timeoutMs));

  return async <R>(name: string, acquireTimeout: number, fn: () => Promise<R>): Promise<R> => {
    const acquireMs = acquireTimeout > 0 ? acquireTimeout : waitMs;

    if (!locks?.request) {
      return fn();
    }

    let ran = false;
    let result: R;
    let runError: unknown;
    const runOnce = async (): Promise<R> => {
      if (ran) {
        if (runError) throw runError;
        return result;
      }
      ran = true;
      try {
        result = await fn();
        return result;
      } catch (error) {
        runError = error;
        throw error;
      }
    };

    let acquired = false;
    const abort = typeof AbortController === 'function' ? new AbortController() : null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const acquisition = locks.request(
      name,
      abort
        ? { mode: 'exclusive', signal: abort.signal }
        : { mode: 'exclusive' },
      async () => {
        acquired = true;
        if (timer) clearTimeout(timer);
        return runOnce();
      },
    );

    try {
      return await Promise.race([
        acquisition,
        new Promise<R>((resolve, reject) => {
          timer = setTimeout(() => {
            if (acquired) {
              acquisition.then(resolve, reject);
              return;
            }
            try {
              abort?.abort();
            } catch {
              // Ignore abort failures; the fallback below still unblocks the caller.
            }
            console.warn(`[supabase] Auth lock "${name}" timed out after ${acquireMs}ms; continuing without exclusive lock`);
            runOnce().then(resolve, reject);
          }, acquireMs);
        }),
      ]);
    } catch (error) {
      if (!acquired) {
        if (isAbortError(error)) {
          console.warn(`[supabase] Auth lock "${name}" was aborted; continuing without exclusive lock`);
        }
        return runOnce();
      }
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}
