// @vitest-environment jsdom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ACTIVE_WITHIN_MS,
  ALERT_COPY,
  ASK_ANY_MS,
  ASK_SAME_CONTEXT_MS,
  SETTLE_AFTER_OPEN_MS,
  SETTLE_AFTER_SIGN_IN_MS,
  alertFeatureOf,
  alertPlansHref,
  askedRecently,
  canAskAlert,
  contextFor,
  markAsked,
  popupOnScreen,
  type AlertGate,
} from '../src/featureAlerts';
import { FeatureAlertCard } from '../src/FeatureAlert';
import type { Route } from '../src/route';

const NOW = 10 * 60 * 60_000;
const settled: AlertGate = {
  tier: 'free',
  enabled: true,
  context: 'general',
  path: '/overview',
  busy: false,
  scanning: false,
  hasInbox: true,
  otherPopup: false,
  hidden: false,
  now: NOW,
  openedAt: NOW - SETTLE_AFTER_OPEN_MS,
  signedInAt: NOW - 24 * 60 * 60_000,
  lastInputAt: NOW - 1000,
};

describe('feature alerts: when the Web App may ask the server', () => {
  it('a settled Free user, alerts on, using Trace now', () => {
    expect(canAskAlert(settled)).toBe(true);
  });

  it('never for Pro, or before the plan or the setting is known', () => {
    expect(canAskAlert({ ...settled, tier: 'paid' })).toBe(false);
    expect(canAskAlert({ ...settled, tier: null })).toBe(false);
    expect(canAskAlert({ ...settled, enabled: null })).toBe(false);
  });

  it('never when the user turned them off', () => {
    expect(canAskAlert({ ...settled, enabled: false })).toBe(false);
  });

  it('not right after signing in or opening Trace', () => {
    expect(canAskAlert({ ...settled, signedInAt: NOW - SETTLE_AFTER_SIGN_IN_MS + 1000 })).toBe(false);
    expect(canAskAlert({ ...settled, openedAt: NOW - 1000 })).toBe(false);
    expect(canAskAlert({ ...settled, signedInAt: null })).toBe(true);
  });

  it('not during Gmail authorization, scanning, sign-in or another popup (checkout, cancellation, review)', () => {
    expect(canAskAlert({ ...settled, path: '/gmail-connected' })).toBe(false);
    expect(canAskAlert({ ...settled, scanning: true })).toBe(false);
    expect(canAskAlert({ ...settled, busy: true })).toBe(false);
    expect(canAskAlert({ ...settled, otherPopup: true })).toBe(false);
    expect(canAskAlert({ ...settled, hasInbox: false })).toBe(false);
  });

  it('only while the tab is visible and the user is active', () => {
    expect(canAskAlert({ ...settled, hidden: true })).toBe(false);
    expect(canAskAlert({ ...settled, lastInputAt: NOW - ACTIVE_WITHIN_MS - 1 })).toBe(false);
  });

  it('never on Plans (the user is already looking at Pro)', () => {
    expect(contextFor({ page: 'plans' })).toBeNull();
    expect(canAskAlert({ ...settled, context: contextFor({ page: 'plans' }) })).toBe(false);
  });
});

describe('feature alerts: page context', () => {
  const cases: [Route, string | null][] = [
    [{ page: 'overview' }, 'general'],
    [{ page: 'alerts' }, 'general'],
    [{ page: 'upcoming' }, 'upcoming'],
    [{ page: 'trials' }, 'trials'],
    [{ page: 'subscription', id: 'x' }, 'subscription'],
    [{ page: 'subscriptions' }, 'subscriptions'],
    [{ page: 'payments' }, 'payments'],
    [{ page: 'savings' }, 'savings'],
    [{ page: 'accounts' }, 'accounts'],
    [{ page: 'settings' }, 'settings'],
    [{ page: 'reset-password' }, null],
  ];
  it.each(cases)('%o -> %s', (route, context) => {
    expect(contextFor(route)).toBe(context);
  });

  it('every page context matches at least one feature on the server, and every feature has copy', () => {
    // As seeded in migration 20261119090000 (public.premium_alert_features).
    const server: Record<string, string[]> = {
      renewal_reminders: ['upcoming'],
      trial_alerts: ['trials'],
      full_monitoring: ['upcoming', 'trials', 'subscriptions'],
      price_increase_alerts: ['subscription', 'payments'],
      savings_history: ['savings'],
      unlimited_inboxes: ['accounts', 'settings'],
      csv_export: ['subscriptions', 'savings'],
      duplicate_alerts: ['subscriptions'],
    };
    expect(Object.keys(server).sort()).toEqual(Object.keys(ALERT_COPY).sort());
    for (const route of cases.map((c) => c[0])) {
      const context = contextFor(route);
      if (context && context !== 'general') {
        expect(Object.values(server).some((contexts) => contexts.includes(context)), context).toBe(true);
      }
    }
  });
});

describe('feature alerts: one tab asks rarely', () => {
  beforeEach(() => sessionStorage.clear());

  it('the same page again only after 15 minutes, any page after 5', () => {
    expect(askedRecently('a@x', 'savings', NOW)).toBe(false);
    markAsked('a@x', 'savings', NOW);
    expect(askedRecently('a@x', 'savings', NOW + ASK_ANY_MS + 1)).toBe(true);
    expect(askedRecently('a@x', 'accounts', NOW + 1000)).toBe(true);
    expect(askedRecently('a@x', 'accounts', NOW + ASK_ANY_MS + 1)).toBe(false);
    expect(askedRecently('a@x', 'savings', NOW + ASK_SAME_CONTEXT_MS + 1)).toBe(false);
  });

  it('another account in the same tab starts fresh', () => {
    markAsked('a@x', 'savings', NOW);
    expect(askedRecently('b@x', 'savings', NOW)).toBe(false);
  });
});

describe('feature alerts: another popup on screen', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('a dialog, a Paddle checkout or the floating notice counts; the alert itself does not', () => {
    expect(popupOnScreen()).toBe(false);
    document.body.innerHTML = '<aside class="feature-alert" role="status"></aside>';
    expect(popupOnScreen()).toBe(false);
    document.body.innerHTML = '<div role="dialog"></div>';
    expect(popupOnScreen()).toBe(true);
    document.body.innerHTML = '<iframe class="paddle-frame"></iframe>';
    expect(popupOnScreen()).toBe(true);
    document.body.innerHTML = '<div class="web__notice"><div class="notice"></div></div>';
    expect(popupOnScreen()).toBe(true);
  });
});

describe('feature alerts: copy and Upgrade link', () => {
  it('every message has a title and one benefit sentence, no invented figures or urgency', () => {
    for (const [id, copy] of Object.entries(ALERT_COPY)) {
      expect(copy.title.length, id).toBeGreaterThan(5);
      expect(copy.body, id).toMatch(/^[^.!?]+\.$/);
      const text = `${copy.title} ${copy.body}`;
      expect(text, id).not.toMatch(/[$€£%]|today only|hurry|limited|left|ends in|now or|last chance/i);
      // The only numbers are the real reminder days (7, 3 and 1).
      for (const n of text.match(/\d+/g) ?? []) expect(['7', '3', '1'], id).toContain(n);
    }
  });

  it('never advertises cancellation automation (not live yet)', () => {
    expect(Object.keys(ALERT_COPY).join(' ')).not.toMatch(/cancel/);
  });

  it('Upgrade opens Plans for that feature, and Plans reads it back', () => {
    expect(alertPlansHref('savings_history')).toBe('/plans?source=alert_savings_history');
    expect(alertFeatureOf('?source=alert_savings_history')).toBe('savings_history');
    expect(alertFeatureOf('?source=alert_cancel_for_me')).toBeNull();
    expect(alertFeatureOf('?source=summary')).toBeNull();
  });

  it('the card has a title, one sentence, a small Pro label, an Upgrade link and a close control', () => {
    const html = renderToStaticMarkup(
      createElement(FeatureAlertCard, {
        alert: { id: 'a1', feature: 'unlimited_inboxes' },
        onClose: () => undefined,
        onUpgrade: () => undefined,
      }),
    );
    expect(html).toContain(ALERT_COPY.unlimited_inboxes.title);
    expect(html).toContain(ALERT_COPY.unlimited_inboxes.body);
    expect(html).toContain('feature-alert__badge">Pro<');
    expect(html).toContain('href="/plans?source=alert_unlimited_inboxes"');
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain('role="status"');
    expect(html).not.toContain('aria-modal');
  });
});
