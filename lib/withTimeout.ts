/**
 * Rejects if `promise` does not settle within `ms`. Used so startup and dashboard
 * loads cannot sit forever on a hung auth lock or network call.
 */
export class TimeoutError extends Error {
  readonly timedOut = true;

  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  const timeoutMs = Math.max(1, Math.floor(ms));
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new TimeoutError(message));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
