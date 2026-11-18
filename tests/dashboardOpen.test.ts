import { describe, expect, it, vi } from 'vitest';
import {
  OPEN_MESSAGES,
  SWITCH_FAILED,
  SWITCH_REJECTED,
  openFromExtension,
  safeDestination,
  switchFromExtension,
  type OpenDeps,
  type SwitchDeps,
} from '../src/extension';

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

  it('already signed in as the same account: nothing redeemed, the page stays as it is', async () => {
    for (const answer of [{ pending: true, same: true }, { pending: true, code: CODE, userId: 'user-1' }]) {
      const { d, calls } = deps({ answer });
      expect(await openFromExtension(d, 'user-1')).toEqual({ status: 'none' });
      expect(calls.redeem).toEqual([]);
      expect(calls.signOut).toBe(0);
    }
  });

  it('signed in as ANOTHER account: switches to the extension’s account, leaving the old one only after the code proved good', async () => {
    const order: string[] = [];
    const { d } = deps({
      answer: { pending: true, code: CODE, userId: 'user-1' },
      redeem: () => (order.push('redeem'), Promise.resolve({ tokenHash: 'th', userId: 'user-1' })),
      signOut: () => (order.push('signOut'), Promise.resolve()),
      verify: () => (order.push('verify'), Promise.resolve({ userId: 'user-1', error: false })),
    });
    const onSwitch = vi.fn(() => order.push('switch'));
    expect(await openFromExtension(d, 'user-other', onSwitch)).toEqual({ status: 'signed-in', destination: '/overview' });
    expect(order).toEqual(['redeem', 'switch', 'signOut', 'verify']);
  });

  it('signed in as another account and the code is used or expired: stays signed in, no message', async () => {
    const used = deps({ redeem: () => Promise.resolve({ error: 'invalid_code' }) });
    const r = await openFromExtension(used.d, 'user-other');
    expect(r.status).toBe('error');
    expect(used.calls.signOut).toBe(0);
    for (const answer of [{ pending: true, signedIn: false }, { pending: true, error: 'failed' }, null]) {
      const { d, calls } = deps({ answer });
      expect(await openFromExtension(d, 'user-other')).toEqual({ status: 'none' });
      expect(calls.signOut).toBe(0);
    }
  });
});

describe('Continue as / Switch to (the extension’s account)', () => {
  function sw(over: Partial<SwitchDeps> = {}) {
    const calls: string[] = [];
    const d: SwitchDeps = {
      askSwitch: over.askSwitch ?? (() => Promise.resolve({ code: CODE, userId: 'user-1' })),
      askLegacy: over.askLegacy ?? (() => (calls.push('legacy'), Promise.resolve({ tokenHash: 'legacy-th' }))),
      redeem: over.redeem ?? ((c) => (calls.push(`redeem:${c.length}`), Promise.resolve({ tokenHash: 'th', userId: 'user-1' }))),
      verify: over.verify ?? ((t) => (calls.push(`verify:${t}`), Promise.resolve({ userId: 'user-1', error: false }))),
      signOut: over.signOut ?? (() => (calls.push('signOut'), Promise.resolve())),
    };
    return { d, calls };
  }

  it('0.5.5+: the single-use code, redeemed here; the old account left only after it proved good', async () => {
    const { d, calls } = sw();
    expect(await switchFromExtension(d)).toBeNull();
    expect(calls).toEqual(['redeem:43', 'signOut', 'verify:th']);
  });

  it('an expired or used code: nothing signed out, a message', async () => {
    const { d, calls } = sw({ redeem: () => Promise.resolve({ error: 'invalid_code' }) });
    expect(await switchFromExtension(d)).toEqual({ error: SWITCH_REJECTED, reason: 'invalid_code' });
    expect(calls).not.toContain('signOut');
  });

  it('a code for another account is refused before anything changes', async () => {
    const { d, calls } = sw({ redeem: () => Promise.resolve({ tokenHash: 'th', userId: 'user-2' }) });
    expect(await switchFromExtension(d)).toEqual({ error: SWITCH_REJECTED, reason: 'redeem_failed' });
    expect(calls).toEqual([]);
  });

  it('extension signed out: says so, no older path tried', async () => {
    const { d, calls } = sw({ askSwitch: () => Promise.resolve({ signedIn: false }) });
    expect(await switchFromExtension(d)).toEqual({ error: SWITCH_FAILED, reason: 'extension_signed_out' });
    expect(calls).toEqual([]);
  });

  it('an older extension (no answer to trace:switch) still works through trace:handoff', async () => {
    const { d, calls } = sw({ askSwitch: () => Promise.resolve(null) });
    expect(await switchFromExtension(d)).toBeNull();
    expect(calls).toEqual(['legacy', 'signOut', 'verify:legacy-th']);
    const none = sw({ askSwitch: () => Promise.resolve(null), askLegacy: () => Promise.resolve(null) });
    expect(await switchFromExtension(none.d)).toEqual({ error: SWITCH_FAILED, reason: 'no_answer' });
  });
});

