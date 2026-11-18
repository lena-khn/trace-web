import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { finishMoment, momentFeatures, momentPending, toDiscovery } from '../src/discovery';
import { DiscoveryFigures, ForgottenYearly } from '../src/DiscoveryView';
import { sourceOf } from '../src/freemium';
import { toSubscription } from '../src/shared/api/data';

/** A get_discovery_summary answer (migration 20261119120000), Free, as the server shapes it. */
const FREE = {
  tier: 'free', currency: 'USD', today: '2026-11-19', ready: true, seen_at: null, show_moment: true,
  monthly: { count: 7, amount: 86, unconverted: 0 },
  yearly: { count: 3, amount: 420, monthly_equivalent: 35, unconverted: 0 },
  other: { count: 0, monthly_amount: 0 },
  total: { count: 10, monthly: 121, annual: 1452, unconverted: 0 },
  upcoming_yearly: { window_days: 60, count: 1, amount: 79 },
  renewing_soon: { window_days: 30, count: 4 },
  needs_review: 2,
  forgotten_yearly: {
    rows: [{ id: 'y1', name: 'Pixelgrove', logo_url: null, price: 79, currency: 'USD', converted: 79, last_payment: '2025-12-04',
      next_renewal: '2026-12-04', basis: 'estimated', days_until: 15, status: 'active' }],
    total_count: 3, hidden_count: 2, hidden_amount: 341,
  },
};

describe('discovery summary (get_discovery_summary)', () => {
  it('reads every figure as the server sends it', () => {
    const d = toDiscovery(FREE)!;
    expect(d.monthly).toEqual({ count: 7, amount: 86, unconverted: 0 });
    expect(d.yearly).toEqual({ count: 3, amount: 420, monthlyEquivalent: 35, unconverted: 0 });
    expect(d.total.annual).toBe(1452);
    expect(d.forgottenYearly.rows[0]).toMatchObject({ name: 'Pixelgrove', basis: 'estimated', daysUntil: 15, lastPayment: '2025-12-04' });
    expect([d.forgottenYearly.hiddenCount, d.forgottenYearly.hiddenAmount]).toEqual([2, 341]);
    expect(d.showMoment).toBe(true);
  });

  it('nothing is unlocked or shown by a bad answer', () => {
    expect(toDiscovery(null)).toBeNull();
    const d = toDiscovery({ tier: 'premium', show_moment: 'yes', forgotten_yearly: { rows: [{ id: 'x' }] } })!;
    expect(d.tier).toBe('free');
    expect(d.showMoment).toBe(false);
    expect(d.forgottenYearly.rows).toEqual([]); // no price or currency: not a row
  });

  it('the moment opens once per tab; a saved copy never asks again', () => {
    const d = toDiscovery(FREE)!;
    expect(momentPending(d)).toBe(true);
    expect(momentPending({ ...d, showMoment: false })).toBe(false);
    finishMoment();
    expect(momentPending(d)).toBe(false);
  });

  it('Pro features named in the moment are only the ones the plan includes', () => {
    expect(momentFeatures(['renewal_alerts', 'csv_export', 'unlimited_inboxes'])).toEqual([
      'Reminders 7, 3 and 1 day before every renewal, yearly ones included',
      'Every Gmail inbox, not just one',
    ]);
    expect(momentFeatures([])).toEqual([]);
  });

  it('new upgrade sources are recorded', () => {
    expect(sourceOf('?source=discovery')).toBe('discovery');
    expect(sourceOf('?source=yearly_renewals')).toBe('yearly_renewals');
  });
});

describe('the page', () => {
  const d = toDiscovery(FREE)!;

  it('Free: the first yearly renewal in full, marked as an estimate; the rest only as a count and total', () => {
    const html = renderToStaticMarkup(createElement(ForgottenYearly, { d, display: 'USD', rates: null }));
    expect(html).toContain('Pixelgrove');
    expect(html).toContain('Estimated');
    expect(html).toContain('2 more yearly plans');
    expect(html).toContain('$341.00 a year');
    expect(html).toContain('/plans?source=yearly_renewals');
  });

  it('figures: counts, monthly and yearly spending, a year in total', () => {
    const html = renderToStaticMarkup(createElement(DiscoveryFigures, { d, display: 'USD', rates: null }));
    for (const text of ['Monthly plans', '$86.00 a month', '$420.00 a year', '$35.00/mo', '$1,452.00', '$79.00 in the next 60 days'])
      expect(html).toContain(text);
  });

  it('another display currency with no rate shows no number rather than a wrong one', () => {
    const html = renderToStaticMarkup(createElement(DiscoveryFigures, { d, display: 'EUR', rates: null }));
    expect(html).not.toContain('$86.00');
    expect(html).toContain('—');
  });
});

describe('estimated renewal dates', () => {
  const row = {
    id: 's', account_email: 'a@gmail.com', name: 'Pixelgrove', plan: null, price: 79, currency: 'USD', period: 'yearly' as const,
    status: 'active' as const, next_renewal: '2026-12-04', source: 'scan' as const,
  };
  it('carry their basis; an older backend reads as no basis', () => {
    expect(toSubscription({ ...row, next_renewal_basis: 'estimated' }).renewalBasis).toBe('estimated');
    expect(toSubscription(row).renewalBasis).toBeNull();
    expect(toSubscription({ ...row, next_renewal: null, next_renewal_basis: 'estimated' }).renewalBasis).toBeNull();
  });
});
