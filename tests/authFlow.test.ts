import { createClient, type AuthChangeEvent, type Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addressAfterAuth, sessionOutcome } from '../src/authSession';

/**
 * The real supabase-js client (the version this site ships) against a small fake of Supabase's auth
 * server: what the page sees at start-up, on renewal, with the network down, on sign-out and across
 * two tabs. Nothing here talks to the real backend.
 */

const URL_ = 'https://project.supabase.co';
const KEY = 'sb_publishable_test';

function b64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function jwt(sub: string, exp: number): string {
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub, exp, role: 'authenticated', aud: 'authenticated' })}.sig`;
}

type FakeUser = { id: string; email: string };

/** A fake auth server: issues sessions, rotates refresh tokens once, can go offline. */
class FakeAuth {
  offline = false;
  /** Refresh tokens the server still accepts, by token. */
  refreshTokens = new Map<string, FakeUser>();
  /** Used refresh tokens: Supabase accepts one again for 10 s (its reuse interval), as two tabs may race. */
  used = new Map<string, { user: FakeUser; at: number }>();
  calls: string[] = [];
  private n = 0;

  session(user: FakeUser, expiresIn = 3600) {
    const now = Math.floor(Date.now() / 1000);
    const refresh = `rt-${++this.n}`;
    this.refreshTokens.set(refresh, user);
    return {
      access_token: jwt(user.id, now + expiresIn),
      refresh_token: refresh,
      token_type: 'bearer',
      expires_in: expiresIn,
      expires_at: now + expiresIn,
      user: { id: user.id, email: user.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
    };
  }

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const path = `${url.pathname}${url.searchParams.get('grant_type') ? `?${url.searchParams.get('grant_type')}` : ''}`;
    this.calls.push(path);
    if (this.offline) throw new TypeError('Failed to fetch');
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, string>) : {};
    const json = (status: number, value: unknown) =>
      new Response(status === 204 ? null : JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    if (path === '/auth/v1/token?refresh_token') {
      const token = body.refresh_token ?? '';
      const reused = this.used.get(token);
      const user = this.refreshTokens.get(token) ?? (reused && Date.now() - reused.at < 10_000 ? reused.user : undefined);
      if (!user) return json(400, { code: 400, error_code: 'refresh_token_already_used', msg: 'Invalid Refresh Token' });
      this.refreshTokens.delete(token);
      if (!reused) this.used.set(token, { user, at: Date.now() });
      return json(200, this.session(user));
    }
    if (path === '/auth/v1/verify') {
      if (body.token_hash !== 'good-hash') return json(403, { code: 403, error_code: 'otp_expired', msg: 'expired' });
      return json(200, this.session({ id: 'user-ext', email: 'ext@example.com' }));
    }
    if (path === '/auth/v1/token?id_token') return json(200, this.session({ id: 'user-1', email: 'one@example.com' }));
    if (path === '/auth/v1/logout') return json(204, null);
    if (path === '/auth/v1/user') return json(200, { id: 'user-1', email: 'one@example.com' });
    return json(404, { msg: 'not found' });
  };
}

function memoryStorage(shared = new Map<string, string>()) {
  return {
    map: shared,
    getItem: (k: string) => shared.get(k) ?? null,
    setItem: (k: string, v: string) => void shared.set(k, v),
    removeItem: (k: string) => void shared.delete(k),
  };
}

function client(server: FakeAuth, storage = memoryStorage()) {
  const c = createClient(URL_, KEY, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, storage },
    global: { fetch: server.fetch },
  });
  const events: { event: AuthChangeEvent; user: string | null }[] = [];
  c.auth.onAuthStateChange((event: AuthChangeEvent, session: Session | null) =>
    events.push({ event, user: session?.user.id ?? null }),
  );
  return { c, storage, events };
}

const STORAGE_KEY = 'sb-project-auth-token';

/** A saved session whose access token expired a minute ago (a tab opened the next morning). */
function savedExpired(server: FakeAuth, storage: ReturnType<typeof memoryStorage>, user: FakeUser) {
  const s = server.session(user, -60);
  storage.setItem(STORAGE_KEY, JSON.stringify(s));
  return s;
}

/** Runs fake time forward until the promise settles (supabase-js waits between network retries). */
async function settle<T>(promise: Promise<T>): Promise<T> {
  let done = false;
  let value: T | undefined;
  let error: unknown;
  promise.then(
    (v) => ((done = true), (value = v)),
    (e: unknown) => ((done = true), (error = e)),
  );
  for (let i = 0; i < 120 && !done; i++) await vi.advanceTimersByTimeAsync(500);
  if (error) throw error;
  if (!done) throw new Error('never settled');
  return value as T;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date('2026-11-19T09:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

const ONE = { id: 'user-1', email: 'one@example.com' };

describe('session start-up and renewal (real supabase-js)', () => {
  it('a saved, still valid session: signed in, no network call', async () => {
    const server = new FakeAuth();
    const storage = memoryStorage();
    storage.setItem(STORAGE_KEY, JSON.stringify(server.session(ONE)));
    const { c } = client(server, storage);
    const r = await settle(c.auth.getSession());
    expect(sessionOutcome(r)).toBe('signed-in');
    expect(server.calls).toEqual([]);
  });

  it('an expired session is renewed on start-up: signed in, the new refresh token saved', async () => {
    const server = new FakeAuth();
    const storage = memoryStorage();
    const old = savedExpired(server, storage, ONE);
    const { c } = client(server, storage);
    const r = await settle(c.auth.getSession());
    expect(sessionOutcome(r)).toBe('signed-in');
    expect(r.data.session?.refresh_token).not.toBe(old.refresh_token);
    expect(JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}').refresh_token).toBe(r.data.session?.refresh_token);
  });

  it('ROOT CAUSE: renewal with the network down is "unreachable", never "signed out", and the session stays saved', async () => {
    const server = new FakeAuth();
    server.offline = true;
    const storage = memoryStorage();
    savedExpired(server, storage, ONE);
    const { c, events } = client(server, storage);
    const r = await settle(c.auth.getSession());
    // What the library answers: no session, plus a network error.
    expect(r.data.session).toBeNull();
    expect(r.error?.name).toBe('AuthRetryableFetchError');
    // The old page read this (and the INITIAL_SESSION event below) as signed out.
    expect(events.find((e) => e.event === 'INITIAL_SESSION')?.user ?? null).toBeNull();
    expect(sessionOutcome(r)).toBe('unreachable');
    expect(storage.getItem(STORAGE_KEY)).not.toBeNull();

    // Network back: the next check renews it.
    // supabase-js answers the same failed renewal from memory for 60 s (no request storm), so the
    // page's own re-checks (2, 5, 10, 20, then every 30 s) reach the server after that.
    const before = server.calls.length;
    server.offline = false;
    expect(sessionOutcome(await settle(c.auth.getSession()))).toBe('unreachable');
    expect(server.calls.length).toBe(before);
    vi.setSystemTime(Date.now() + 61_000);
    const again = await settle(c.auth.getSession());
    expect(sessionOutcome(again)).toBe('signed-in');
    expect(again.data.session?.user.id).toBe('user-1');
  });

  it('a session the server ended (refresh token revoked): signed out, nothing kept', async () => {
    const server = new FakeAuth();
    const storage = memoryStorage();
    const old = savedExpired(server, storage, ONE);
    server.refreshTokens.delete(old.refresh_token);
    const { c } = client(server, storage);
    const r = await settle(c.auth.getSession());
    expect(sessionOutcome(r)).toBe('signed-out');
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('no saved session: signed out at once, no network call', async () => {
    const server = new FakeAuth();
    const { c } = client(server);
    expect(sessionOutcome(await settle(c.auth.getSession()))).toBe('signed-out');
    expect(server.calls).toEqual([]);
  });
});

describe('two tabs, one saved session', () => {
  it('both renew the same expired session without signing each other out', async () => {
    const server = new FakeAuth();
    const shared = memoryStorage();
    savedExpired(server, shared, ONE);
    const tabA = client(server, memoryStorage(shared.map));
    const tabB = client(server, memoryStorage(shared.map));
    const a = await settle(tabA.c.auth.getSession());
    const b = await settle(tabB.c.auth.getSession());
    expect(sessionOutcome(a)).toBe('signed-in');
    expect(sessionOutcome(b)).toBe('signed-in');
    expect(shared.getItem(STORAGE_KEY)).not.toBeNull();
  });
});

describe('ten sign-in → refresh → reload → sign-out cycles (simulated server)', () => {
  it('every cycle ends signed in, then signed out, with one session at a time', async () => {
    const server = new FakeAuth();
    const storage = memoryStorage();
    for (let cycle = 0; cycle < 10; cycle++) {
      const tab = client(server, storage);
      // Sign in: Google's ID token (one window) on even cycles, the extension's code on odd ones.
      const signedIn =
        cycle % 2 === 0
          ? await settle(tab.c.auth.signInWithIdToken({ provider: 'google', token: 'google-id-token' }))
          : await settle(tab.c.auth.verifyOtp({ token_hash: 'good-hash', type: 'email' }));
      expect(signedIn.error).toBeNull();
      const who = signedIn.data.session?.user.id;
      expect(tab.events.some((e) => e.event === 'SIGNED_IN' && e.user === who)).toBe(true);

      // An hour later the token has expired: a refresh (a reopened tab) renews it.
      vi.setSystemTime(Date.now() + 3_700_000);
      const reloaded = client(server, storage);
      const r = await settle(reloaded.c.auth.getSession());
      expect(sessionOutcome(r)).toBe('signed-in');
      expect(r.data.session?.user.id).toBe(who);
      expect(addressAfterAuth({ confirmed: true, signedIn: true }, '/')).toBe('/overview');

      // Sign out (this browser only).
      await settle(reloaded.c.auth.signOut({ scope: 'local' }));
      expect(reloaded.events.some((e) => e.event === 'SIGNED_OUT')).toBe(true);
      expect(storage.getItem(STORAGE_KEY)).toBeNull();
      expect(addressAfterAuth({ confirmed: true, signedIn: false, signedOutEvent: true }, '/overview')).toBe('/');
      const after = await settle(client(server, storage).c.auth.getSession());
      expect(sessionOutcome(after)).toBe('signed-out');
    }
  });

  it('an expired or used extension code never signs in', async () => {
    const server = new FakeAuth();
    const tab = client(server);
    const r = await settle(tab.c.auth.verifyOtp({ token_hash: 'used-hash', type: 'email' }));
    expect(r.error).not.toBeNull();
    expect(sessionOutcome(await settle(tab.c.auth.getSession()))).toBe('signed-out');
  });
});
