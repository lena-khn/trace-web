/** How long a start-up step may take before the panel offers "Try again" instead of waiting. */
export const LOAD_TIMEOUT_MS = 15_000;

export class TimeoutError extends Error {
  constructor(step: string) {
    super(`${step} timed out`);
    this.name = 'TimeoutError';
  }
}

/** The promise's result, or a TimeoutError after `ms`. The promise itself keeps running. */
export function withTimeout<T>(promise: Promise<T>, ms: number, step: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(step)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}
