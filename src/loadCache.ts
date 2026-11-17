import type { TraceUser } from './shared/types';
import { supabaseUrl } from './shared/lib/config';

/**
 * The last dashboard this browser loaded for a Trace account, kept in localStorage (where the Trace
 * session already lives) so the next visit shows it at once instead of a blank page while the fresh
 * numbers load. It is only ever a copy of what the backend sent this account: replaced by the fresh
 * load, never shown to another account (the key holds the user id), and removed on sign-out.
 */
const PREFIX = 'trace.web.dashboard.';
/** Bumped when the dashboard's shape changes: an older copy is then ignored, never half-shown. */
const VERSION = 1;
/** Older than this, a copy is not shown: better a short wait than week-old numbers. */
export const CACHE_MAX_AGE_MS = 7 * 24 * 3_600_000;

type Stored<T> = { v: number; data: T };

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** A stored copy that is safe to show: this version, the right shape, and recent enough. */
export function usableCopy<T extends { at: string; accounts: unknown; subscriptions: unknown }>(
  raw: string | null,
  now = Date.now(),
): T | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Stored<T>>;
    const d = parsed?.data;
    if (parsed?.v !== VERSION || !d || typeof d.at !== 'string') return null;
    if (!Array.isArray(d.accounts) || !Array.isArray(d.subscriptions)) return null;
    const age = now - Date.parse(d.at);
    if (!Number.isFinite(age) || age < 0 || age > CACHE_MAX_AGE_MS) return null;
    return d;
  } catch {
    return null;
  }
}

export function readDashboardCopy<T extends { at: string; accounts: unknown; subscriptions: unknown }>(
  userId: string,
): T | null {
  return usableCopy<T>(storage()?.getItem(PREFIX + userId) ?? null);
}

/** Saved after a load of every inbox (a one-inbox view is never the copy shown at start). */
export function writeDashboardCopy(userId: string, data: unknown): void {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(PREFIX + userId, JSON.stringify({ v: VERSION, data } satisfies Stored<unknown>));
  } catch {
    // Storage full or blocked: the next visit loads as before.
  }
}

/** Sign-out (or a session that ended): no copy of any account's dashboard stays in this browser. */
export function clearDashboardCopies(): void {
  const s = storage();
  if (!s) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    for (const k of keys) s.removeItem(k);
  } catch {
    // Nothing to clear.
  }
}

/** supabase-js's storage key for this project: sb-<project ref>-auth-token. */
export function sessionStorageKey(url: string): string | null {
  try {
    return `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;
  } catch {
    return null;
  }
}

/**
 * Who this browser was signed in as, read straight from the saved session without waiting for
 * supabase-js (which may first renew an expired token over the network). Only used to show that
 * account's saved copy early; the real session check still decides signed in or out. Null on a
 * sign-in return (?code=), where a different account may be arriving.
 */
export function savedSessionUser(href: string): { id: string; user: TraceUser } | null {
  try {
    if (new URL(href).searchParams.has('code')) return null;
    const key = sessionStorageKey(supabaseUrl);
    const raw = key ? storage()?.getItem(key) : null;
    if (!raw) return null;
    const saved = JSON.parse(raw) as {
      refresh_token?: unknown;
      user?: { id?: unknown; email?: unknown; user_metadata?: { full_name?: unknown; name?: unknown } };
    };
    const u = saved?.user;
    if (typeof saved?.refresh_token !== 'string' || typeof u?.id !== 'string') return null;
    const meta = u.user_metadata ?? {};
    const name =
      typeof meta.full_name === 'string' ? meta.full_name : typeof meta.name === 'string' ? meta.name : null;
    return {
      id: u.id,
      user: { email: typeof u.email === 'string' ? u.email : '', name: name?.split(' ')[0] ?? null },
    };
  } catch {
    return null;
  }
}
