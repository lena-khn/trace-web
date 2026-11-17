import { supabase } from './supabase';

/**
 * Load diagnostics: how long the page took to show something, the saved copy and the fresh data, how
 * many parts failed, and page exceptions. Only timings, counts, step names and error kinds are sent
 * (log_analytics_event keeps a fixed list of keys): never an email, an amount, a merchant, a token
 * or an error message.
 */

export type LoadEvent = 'dashboard_loaded' | 'dashboard_error';

/** Milliseconds since the page started loading. */
export function sinceStart(): number {
  return Math.round(typeof performance !== 'undefined' ? performance.now() : 0);
}

/** A short id that ties a load's console lines and its analytics event together. */
export function requestId(): string {
  const id = typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : String(Math.random()).slice(2);
  return id.replace(/-/g, '').slice(0, 12);
}

/** "TypeError", "timeout", "accounts": a kind of error, never its text (which can hold an address). */
export function errorKind(caught: unknown): string {
  if (caught instanceof Error) {
    if (caught.name === 'TimeoutError') return 'timeout';
    const head = (caught.message.split(':')[0] ?? '').trim();
    if (head && !head.includes('@') && /^[a-z_ ]{1,32}$/i.test(head) && caught.name === 'Error')
      return head.toLowerCase().replace(/\s+/g, '_');
    return caught.name.slice(0, 32) || 'error';
  }
  return 'unknown';
}

export function trackLoad(name: LoadEvent, metadata: Record<string, string | number | boolean>): void {
  if (!supabase) return;
  const id = typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : null;
  if (!id) return;
  void supabase
    .rpc('log_analytics_event', {
      p_id: id,
      p_name: name,
      p_platform: 'web',
      p_app_version: null,
      p_occurred_at: new Date().toISOString(),
      p_metadata: metadata,
    })
    .then(
      () => undefined,
      () => undefined,
    );
}

let watching = false;
/** Page exceptions and unhandled promise rejections: logged and counted by kind, at most 5 a page. */
export function watchPageErrors(): void {
  if (watching || typeof window === 'undefined') return;
  watching = true;
  let sent = 0;
  const report = (step: string, caught: unknown) => {
    const kind = errorKind(caught);
    console.error(`[trace] ${step}`, kind);
    if (sent++ < 5) trackLoad('dashboard_error', { step, error_code: kind });
  };
  window.addEventListener('error', (e) => report('exception', e.error));
  window.addEventListener('unhandledrejection', (e) => report('unhandled_rejection', e.reason));
}
