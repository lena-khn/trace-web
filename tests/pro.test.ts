// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DAILY_POINTS,
  PRO_COPY,
  askedThisSession,
  canAskDaily,
  markAskedThisSession,
  rememberReturn,
  takeReturn,
  type DailyContext,
} from '../src/pro';

const settled: DailyContext = {
  tier: 'free',
  page: 'overview',
  path: '/',
  busy: false,
  scanning: false,
  hasInbox: true,
  otherPopup: false,
  hidden: false,
};

describe('daily Pro popup: when it may be asked for', () => {
  it('a settled Free user on an ordinary page', () => {
    expect(canAskDaily(settled)).toBe(true);
  });

  it('never for Pro, or before the plan is known', () => {
    expect(canAskDaily({ ...settled, tier: 'paid' })).toBe(false);
    expect(canAskDaily({ ...settled, tier: null })).toBe(false);
  });

  it('never during Gmail authorization, scanning, checkout or another action', () => {
    expect(canAskDaily({ ...settled, path: '/gmail-connected' })).toBe(false);
    expect(canAskDaily({ ...settled, scanning: true })).toBe(false);
    expect(canAskDaily({ ...settled, busy: true })).toBe(false);
    expect(canAskDaily({ ...settled, otherPopup: true })).toBe(false);
    expect(canAskDaily({ ...settled, page: 'plans' })).toBe(false);
    expect(canAskDaily({ ...settled, page: 'reset-password' })).toBe(false);
  });

  it('not before an inbox is connected, nor in a background tab', () => {
    expect(canAskDaily({ ...settled, hasInbox: false })).toBe(false);
    expect(canAskDaily({ ...settled, hidden: true })).toBe(false);
  });
});

describe('once per tab', () => {
  beforeEach(() => sessionStorage.clear());

  it('remembers that this tab already asked, per account', () => {
    expect(askedThisSession('a@example.com')).toBe(false);
    markAskedThisSession('a@example.com');
    expect(askedThisSession('a@example.com')).toBe(true);
    expect(askedThisSession('b@example.com')).toBe(false);
  });
});

describe('back to the previous screen after paying on Plans', () => {
  beforeEach(() => sessionStorage.clear());

  it('returns once to the page the popup was opened from', () => {
    rememberReturn('#/savings');
    expect(takeReturn()).toBe('#/savings');
    expect(takeReturn()).toBeNull();
  });

  it('ignores Plans itself and anything that is not an in-app page', () => {
    rememberReturn('#/plans');
    expect(takeReturn()).toBeNull();
    rememberReturn('javascript:alert(1)');
    expect(takeReturn()).toBeNull();
    rememberReturn('#/x"><script>');
    expect(takeReturn()).toBeNull();
  });
});

describe('popup copy', () => {
  it('says features that are not built yet are coming, never that they work', () => {
    for (const key of ['full_cancellation_automation', 'priority_scripts'] as const) {
      expect(PRO_COPY[key].status).toBe('soon');
      expect(PRO_COPY[key].body).toMatch(/not ready|None is ready/i);
    }
  });

  it('the daily popup lists only working features', () => {
    expect(DAILY_POINTS.some((p) => /cancel/i.test(p.text))).toBe(false);
  });
});
