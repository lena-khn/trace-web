import { supabase } from './supabase';

/**
 * How this page reads Trace's own sign-in (the Supabase session). Small pure pieces, tested in
 * tests/authSession.test.ts, so the page never confuses "couldn't reach Trace" with "signed out".
 */

/** What a session check means for the page. */
export type SessionOutcome = 'signed-in' | 'signed-out' | 'unreachable';

type SessionCheck = {
  data: { session: unknown | null };
  error?: { name?: string; status?: number } | null;
};

/**
 * supabase-js answers getSession() with no session AND an error when renewing an expired session
 * failed on the network (AuthRetryableFetchError). The session is still saved and is renewed as soon
 * as the network is back: that is "unreachable", never "signed out". Only an answer without a
 * session and without a network error is a real sign-out (no session saved, or the server said the
 * session is over).
 */
export function sessionOutcome(check: SessionCheck): SessionOutcome {
  if (check.data.session) return 'signed-in';
  return isNetworkError(check.error) ? 'unreachable' : 'signed-out';
}

export function isNetworkError(error: { name?: string; status?: number } | null | undefined): boolean {
  if (!error) return false;
  if (error.name === 'AuthRetryableFetchError') return true;
  const status = error.status ?? -1;
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

/** After a session check that couldn't reach Trace, the next tries wait this long (then 30 s apart). */
export const SESSION_RETRY_MS = [2_000, 5_000, 10_000, 20_000, 30_000];

export function sessionRetryDelay(attempt: number): number {
  return SESSION_RETRY_MS[Math.min(attempt, SESSION_RETRY_MS.length - 1)] ?? 30_000;
}

/**
 * A reason code safe to log: lower-case letters, digits and _ only, 40 characters at most. Anything
 * that could carry an address, a token or free text becomes 'other'.
 */
export function reasonCode(value: unknown): string {
  if (typeof value !== 'string') return 'unknown';
  const code = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return /^[a-z0-9_]{1,40}$/.test(code) ? code : 'other';
}

/**
 * The error code Supabase or Google put on the return address after a failed sign-in (?error=…,
 * &error_code=…), as a reason code. Never the description (free text).
 */
export function callbackErrorCode(href: string): string | null {
  try {
    const url = new URL(href);
    const params = new URLSearchParams(url.search);
    new URLSearchParams(url.hash.replace(/^#/, '')).forEach((v, k) => params.set(k, v));
    if (params.get('code')) return null;
    const code = params.get('error_code') ?? params.get('error');
    return code ? reasonCode(code) : null;
  } catch {
    return null;
  }
}

/**
 * Records a sign-in problem for diagnosis: the step and a reason code only (log_analytics_event keeps
 * a fixed list of keys). Never a token, a code, an email or an error message. Most sign-in problems
 * happen signed out, when the backend accepts no events: those wait in this browser (5 at most, a day
 * at most) and are sent after the next sign-in.
 */
export function trackAuth(step: AuthStep, reason: unknown): void {
  const code = reasonCode(reason);
  console.warn(`[auth] ${step}`, code);
  const event: PendingAuthEvent = { step: `auth_${step}`, error_code: code, at: new Date().toISOString() };
  void sendAuthEvent(event).then((sent) => {
    if (!sent) queueAuthEvent(event);
  });
}

export type PendingAuthEvent = { step: string; error_code: string; at: string };

const QUEUE_KEY = 'trace.web.auth-events';
const QUEUE_MAX = 5;
const QUEUE_MAX_AGE_MS = 24 * 3_600_000;

function store(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The waiting events still worth sending (right shape, recent), newest last. */
export function pendingAuthEvents(raw: string | null, now = Date.now()): PendingAuthEvent[] {
  try {
    const list = JSON.parse(raw ?? '[]') as unknown;
    if (!Array.isArray(list)) return [];
    return list
      .filter(
        (e): e is PendingAuthEvent =>
          !!e &&
          typeof e.step === 'string' &&
          /^auth_[a-z_]{1,20}$/.test(e.step) &&
          typeof e.error_code === 'string' &&
          reasonCode(e.error_code) === e.error_code &&
          typeof e.at === 'string' &&
          now - Date.parse(e.at) < QUEUE_MAX_AGE_MS &&
          now - Date.parse(e.at) >= -60_000,
      )
      .slice(-QUEUE_MAX);
  } catch {
    return [];
  }
}

function queueAuthEvent(event: PendingAuthEvent): void {
  const s = store();
  if (!s) return;
  try {
    s.setItem(QUEUE_KEY, JSON.stringify([...pendingAuthEvents(s.getItem(QUEUE_KEY)), event].slice(-QUEUE_MAX)));
  } catch {
    // Storage blocked: the console line is all there is.
  }
}

async function sendAuthEvent(event: PendingAuthEvent): Promise<boolean> {
  if (!supabase || typeof crypto?.randomUUID !== 'function') return false;
  try {
    const { error } = await supabase.rpc('log_analytics_event', {
      p_id: crypto.randomUUID(),
      p_name: 'dashboard_error',
      p_platform: 'web',
      p_app_version: null,
      p_occurred_at: event.at,
      p_metadata: { step: event.step, error_code: event.error_code },
    });
    return !error;
  } catch {
    return false;
  }
}

/** Signed in: sends the sign-in problems that waited in this browser, then forgets them. */
export function flushAuthEvents(): void {
  const s = store();
  if (!s) return;
  let waiting: PendingAuthEvent[] = [];
  try {
    waiting = pendingAuthEvents(s.getItem(QUEUE_KEY));
    s.removeItem(QUEUE_KEY);
  } catch {
    return;
  }
  for (const event of waiting) void sendAuthEvent(event);
}

/**
 * Where an auth change sends the address, or null to stay: signed in (confirmed by the session check,
 * never only by a saved copy) on the start page goes to Overview; signed out anywhere but the start page
 * goes back to it, so the next sign-in lands on Overview, not on the last account's page. A page opened
 * on purpose while signed in (/plans, a subscription, a direct link after refresh) stays where it is.
 */
export function addressAfterAuth(state: { confirmed: boolean; signedIn: boolean; signedOutEvent?: boolean }, pathname: string): string | null {
  if (state.signedOutEvent) return pathname === '/' ? null : '/';
  if (state.confirmed && state.signedIn && pathname === '/') return '/overview';
  return null;
}

export type AuthStep =
  | 'session'
  | 'callback'
  | 'google'
  | 'open'
  | 'switch'
  | 'sign_out';

type AuthListenerClient<E, S> = {
  auth: {
    onAuthStateChange: (cb: (event: E, session: S) => void) => { data: { subscription: { unsubscribe: () => void } } };
  };
};

let active: { unsubscribe: () => void } | null = null;

/**
 * The page's one auth listener. Starting a new one ends the previous (a re-mount, React's development
 * double start), so each sign-in event is handled once.
 */
export function followAuth<E, S>(client: AuthListenerClient<E, S>, handler: (event: E, session: S) => void): () => void {
  active?.unsubscribe();
  const { data } = client.auth.onAuthStateChange(handler);
  const mine = data.subscription;
  active = mine;
  return () => {
    mine.unsubscribe();
    if (active === mine) active = null;
  };
}
