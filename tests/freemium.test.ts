import { describe, expect, it } from 'vitest';
import { moreText, plansHref, sourceOf, toTrialsGate, toUpcomingGate } from '../src/freemium';
import { atRisk } from '../src/FreemiumGate';

describe('upcoming gate (get_upcoming_charges)', () => {
  it('reads the server summary; a missing total stays missing', () => {
    const g = toUpcomingGate({
      tier: 'free', currency: 'USD', window_days: 30, rows: [{ id: 'x' }],
      hidden_count: 3, hidden_total: null, total_count: 4, total_amount: null, week_count: 2, week_amount: 25.48,
    })!;
    expect(g).toMatchObject({ tier: 'free', hiddenCount: 3, hiddenTotal: null, totalCount: 4, weekCount: 2, weekAmount: 25.48 });
  });

  it('treats anything but "paid" as Free (the server decides; nothing is unlocked by a bad answer)', () => {
    expect(toUpcomingGate({ tier: 'premium', hidden_count: 1 })!.tier).toBe('free');
    expect(toUpcomingGate(null)).toBeNull();
  });
});

describe('trials gate (get_trials_gate)', () => {
  it('keeps the rows for the trial rules and the counts for the summary', () => {
    const r = toTrialsGate({ tier: 'free', currency: 'EUR', rows: [{ id: 't1' }], hidden_count: 2, hidden_total: 20, hidden_unpriced: 1, ending_this_week: 2, active_count: 3 })!;
    expect(r.rows).toHaveLength(1);
    expect(r.gate).toMatchObject({ hiddenCount: 2, hiddenTotal: 20, hiddenUnpriced: 1, endingThisWeek: 2, activeCount: 3, currency: 'EUR' });
  });
});

describe('copy and links', () => {
  it('says how many more, in the window the server used', () => {
    expect(moreText(1, 'charge', 'charges', 30)).toBe('1 more charge in the next 30 days');
    expect(moreText(3, 'trial', 'trials', 30)).toBe('3 more trials in the next 30 days');
  });

  it('every upgrade goes to the one Plans page, with its source', () => {
    expect(plansHref('upcoming_charges')).toBe('/plans?source=upcoming_charges');
    expect(sourceOf('?source=free_trials')).toBe('free_trials');
    expect(sourceOf('?source=<script>')).toBeNull();
  });

  it('an amount at risk only when it is real: none for zero, unknown or no rate', () => {
    expect(atRisk(42.1, 'USD', 'USD', null)).toBe('$42.10');
    expect(atRisk(null, 'USD', 'USD', null)).toBeNull();
    expect(atRisk(0, 'USD', 'USD', null)).toBeNull();
    // The server total is in another currency and there is no rate: nothing is invented.
    expect(atRisk(10, 'GBP', 'USD', null)).toBeNull();
  });
});
