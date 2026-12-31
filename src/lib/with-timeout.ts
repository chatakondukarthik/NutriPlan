/**
 * Give async boot work a deadline without leaking a late rejection.
 *
 * A stalled fetch, storage request or file handle read must not leave the
 * file gate checking forever. `withTimeout` rejects with a `TimeoutError` when
 * the deadline passes, and still attaches handlers to the original promise so
 * a later failure is observed rather than reported as unhandled.
 */

export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TimeoutError";
  }
}

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
