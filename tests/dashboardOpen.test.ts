import { describe, expect, it, vi } from 'vitest';
import { OPEN_MESSAGES, openFromExtension, safeDestination, type OpenDeps } from '../src/extension';

const CODE = 'c'.repeat(43);

function deps(over: Partial<OpenDeps> & { answer?: unknown } = {}) {
  const calls = { redeem: [] as string[], verify: [] as string[], signOut: 0 };
  const d: OpenDeps = {
    ask: () => Promise.resolve(over.answer === undefined ? { pending: true, code: CODE, userId: 'user-1' } : over.answer),
    redeem: over.redeem ?? ((code) => (calls.redeem.push(code), Promise.resolve({ tokenHash: 'th', userId: 'user-1', destination: '/overview' }))),
    verify: over.verify ?? ((t) => (calls.verify.push(t), Promise.resolve({ userId: 'user-1', error: false }))),
    signOut: over.signOut ?? (() => (calls.signOut++, Promise.resolve())),
  };
  return { d, calls };
}

describe('Open Full Dashboard on the Web App', () => {
  it('signs in as the extension’s account and lands on Overview', async () => {
    const { d, calls } = deps();
    expect(await openFromExtension(d)).toEqual({ status: 'signed-in', destination: '/overview' });
    expect(calls.redeem).toEqual([CODE]);
    expect(calls.verify).toEqual(['th']);
  });

  it('opened directly (no extension, no answer, nothing pending): the normal sign-in page, nothing redeemed', async () => {
    for (const answer of [null, {}, { pending: false }, 'x']) {
      const { d, calls } = deps({ answer });
      expect(await openFromExtension(d)).toEqual({ status: 'none' });
      expect(calls.redeem).toEqual([]);
    }
  });

  it('extension signed out, or switched account since the click: a message, nothing redeemed', async () => {
    const out = deps({ answer: { pending: true, signedIn: false } });
    expect(await openFromExtension(out.d)).toEqual({ status: 'error', message: OPEN_MESSAGES.signedOut });
    const switched = deps({ answer: { pending: true, error: 'account_changed' } });
    expect(await openFromExtension(switched.d)).toEqual({ status: 'error', message: OPEN_MESSAGES.accountChanged });
    expect(out.calls.redeem.length + switched.calls.redeem.length).toBe(0);
  });

  it('expired or already used code: says so; other failures: sign in below', async () => {
    const used = deps({ redeem: () => Promise.resolve({ error: 'invalid_code' }) });
    expect(await openFromExtension(used.d)).toEqual({ status: 'error', message: OPEN_MESSAGES.expired });
    const down = deps({ redeem: () => Promise.resolve({ error: 'failed' }) });
    expect(await openFromExtension(down.d)).toEqual({ status: 'error', message: OPEN_MESSAGES.failed });
    const bad = deps({ answer: { pending: true, error: 'failed' } });
    expect(await openFromExtension(bad.d)).toEqual({ status: 'error', message: OPEN_MESSAGES.failed });
    const verifyFails = deps({ verify: () => Promise.resolve({ userId: null, error: true }) });
    expect(await openFromExtension(verifyFails.d)).toEqual({ status: 'error', message: OPEN_MESSAGES.expired });
  });

  it('never keeps a session for another account', async () => {
    // The backend says the code was someone else's: not even verified.
    const other = deps({ redeem: () => Promise.resolve({ tokenHash: 'th', userId: 'user-2' }) });
    expect(await openFromExtension(other.d)).toEqual({ status: 'error', message: OPEN_MESSAGES.failed });
    expect(other.calls.verify).toEqual([]);
    // The session that came back is for another user: signed out again at once.
    const signOut = vi.fn(() => Promise.resolve());
    const wrong = deps({ verify: () => Promise.resolve({ userId: 'user-2', error: false }), signOut });
    expect(await openFromExtension(wrong.d)).toEqual({ status: 'error', message: OPEN_MESSAGES.failed });
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('only ever lands on Overview', () => {
    expect(safeDestination('/overview')).toBe('/overview');
    expect(safeDestination('https://evil.example')).toBe('/overview');
    expect(safeDestination('//evil.example')).toBe('/overview');
    expect(safeDestination(undefined)).toBe('/overview');
  });
});
