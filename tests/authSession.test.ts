import { describe, expect, it, vi } from 'vitest';
import {
  addressAfterAuth,
  callbackErrorCode,
  followAuth,
  isNetworkError,
  pendingAuthEvents,
  reasonCode,
  sessionOutcome,
  sessionRetryDelay,
} from '../src/authSession';
import { cleanAddress, signInError } from '../src/auth';
import { codeOutcome } from '../src/googleSignIn';

describe('session outcome', () => {
  it('a session is signed in, whatever else came with it', () => {
    expect(sessionOutcome({ data: { session: {} }, error: null })).toBe('signed-in');
  });
  it('no session and no error, or an auth error from the server, is signed out', () => {
    expect(sessionOutcome({ data: { session: null }, error: null })).toBe('signed-out');
    expect(sessionOutcome({ data: { session: null }, error: { name: 'AuthApiError', status: 400 } })).toBe('signed-out');
  });
  it('no session because the network or the server failed is unreachable, never signed out', () => {
    for (const error of [
      { name: 'AuthRetryableFetchError', status: 0 },
      { name: 'AuthRetryableFetchError' },
      { name: 'AuthUnknownError', status: 503 },
      { name: 'AuthApiError', status: 429 },
    ])
      expect(sessionOutcome({ data: { session: null }, error })).toBe('unreachable');
    expect(isNetworkError(null)).toBe(false);
  });
  it('tries again soon, then every 30 s', () => {
    expect([0, 1, 2, 3, 4, 5, 50].map(sessionRetryDelay)).toEqual([2000, 5000, 10000, 20000, 30000, 30000, 30000]);
  });
});

describe('the address after sign-in changes (protected pages)', () => {
  it('signed in on the start page: Overview', () => {
    expect(addressAfterAuth({ confirmed: true, signedIn: true }, '/')).toBe('/overview');
  });
  it('a direct link or a refresh on another page stays there', () => {
    for (const path of ['/plans', '/subscriptions', '/subscription/abc', '/settings', '/overview'])
      expect(addressAfterAuth({ confirmed: true, signedIn: true }, path)).toBeNull();
  });
  it('only a confirmed session moves the address (a saved copy alone never does)', () => {
    expect(addressAfterAuth({ confirmed: false, signedIn: true }, '/')).toBeNull();
  });
  it('signed out anywhere: back to the start page once (no loop on the start page)', () => {
    expect(addressAfterAuth({ confirmed: true, signedIn: false, signedOutEvent: true }, '/plans')).toBe('/');
    expect(addressAfterAuth({ confirmed: true, signedIn: false, signedOutEvent: true }, '/')).toBeNull();
    expect(addressAfterAuth({ confirmed: true, signedIn: false }, '/plans')).toBeNull();
  });
  it('never sends a signed-in page and a signed-out page back and forth', () => {
    let path = '/';
    const seen: string[] = [];
    for (let i = 0; i < 10; i++) {
      const next = addressAfterAuth({ confirmed: true, signedIn: true }, path);
      if (next) path = next;
      seen.push(path);
    }
    expect(new Set(seen)).toEqual(new Set(['/overview']));
  });
});

describe('the sign-in return address (callback)', () => {
  it('success: a ?code is no error, and is removed from the address keeping the page', () => {
    expect(signInError('https://tracemoney.app/?code=abc')).toBeNull();
    expect(callbackErrorCode('https://tracemoney.app/?code=abc')).toBeNull();
    expect(cleanAddress('https://tracemoney.app/?code=abc')).toBe('/');
    expect(cleanAddress('https://tracemoney.app/plans?code=abc&state=x')).toBe('/plans');
  });
  it('failure: the reason is shown and logged as a code only, never its text', () => {
    const href = 'https://tracemoney.app/?error=access_denied&error_code=bad_oauth_state&error_description=Some%20text%20a%40b.com';
    expect(signInError(href)).toBe('Some text a@b.com');
    expect(callbackErrorCode(href)).toBe('bad_oauth_state');
    expect(callbackErrorCode('https://tracemoney.app/#error=server_error')).toBe('server_error');
    expect(cleanAddress(href)).toBe('/');
  });
  it('an ordinary address is left alone', () => {
    expect(cleanAddress('https://tracemoney.app/overview')).toBeNull();
    expect(callbackErrorCode('https://tracemoney.app/overview')).toBeNull();
  });
});

describe('error logging never carries personal data', () => {
  it('keeps short codes only', () => {
    expect(reasonCode('refresh_token_not_found')).toBe('refresh_token_not_found');
    expect(reasonCode('Popup Blocked')).toBe('popup_blocked');
    expect(reasonCode('someone@example.com')).toBe('other');
    expect(reasonCode('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig')).toBe('other');
    expect(reasonCode('x'.repeat(41))).toBe('other');
    expect(reasonCode(undefined)).toBe('unknown');
  });
  it('drops waiting events that are old, malformed or could hold text', () => {
    const now = Date.parse('2026-11-19T10:00:00Z');
    const ok = { step: 'auth_google', error_code: 'popup_blocked', at: '2026-11-19T09:00:00Z' };
    const raw = JSON.stringify([
      ok,
      { step: 'auth_google', error_code: 'a@b.com', at: '2026-11-19T09:00:00Z' },
      { step: 'free text', error_code: 'x', at: '2026-11-19T09:00:00Z' },
      { step: 'auth_google', error_code: 'x', at: '2026-11-17T09:00:00Z' },
    ]);
    expect(pendingAuthEvents(raw, now)).toEqual([ok]);
    expect(pendingAuthEvents('not json', now)).toEqual([]);
    expect(pendingAuthEvents(JSON.stringify(Array(9).fill(ok)), now)).toHaveLength(5);
  });
});

describe('one auth listener per page', () => {
  function fakeClient() {
    const live = new Set<(e: string, s: null) => void>();
    return {
      live,
      auth: {
        onAuthStateChange: (cb: (e: string, s: null) => void) => {
          live.add(cb);
          return { data: { subscription: { unsubscribe: () => void live.delete(cb) } } };
        },
      },
    };
  }
  it('a second start (re-mount, React double start) replaces the first: each event handled once', () => {
    const client = fakeClient();
    const first = vi.fn();
    const second = vi.fn();
    followAuth(client, first);
    const stop = followAuth(client, second);
    expect(client.live.size).toBe(1);
    for (const cb of client.live) cb('SIGNED_IN', null);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    stop();
    expect(client.live.size).toBe(0);
  });
  it('an old stop never removes a newer listener', () => {
    const client = fakeClient();
    const stopOld = followAuth(client, vi.fn());
    followAuth(client, vi.fn());
    stopOld();
    expect(client.live.size).toBe(1);
  });
});

describe('Google’s sign-in window', () => {
  it('a code is a sign-in; closed or Cancel is cancelled; a blocked window is told apart', () => {
    expect(codeOutcome({ code: 'c' })).toEqual({ code: 'c' });
    expect(codeOutcome({ error: 'access_denied' })).toBe('cancelled');
    expect(codeOutcome(null, { type: 'popup_closed' })).toBe('cancelled');
    expect(codeOutcome(null, { type: 'popup_failed_to_open' })).toBe('blocked');
    expect(codeOutcome({ error: 'invalid_request' })).toBe('failed');
    expect(codeOutcome(null, { type: 'unknown' })).toBe('failed');
  });
});
