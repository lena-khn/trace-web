import { describe, expect, it } from 'vitest';
import { chargeFlagText, chargeFlags, type ActivityItem } from '../src/payments';

const item = (subscriptionId: string, event: ActivityItem['event'], date: string, upcoming = false): ActivityItem => ({
  ids: [`${subscriptionId}-${date}`],
  subscriptionId,
  name: 'Service',
  logoUrl: null,
  event,
  upcoming,
  amount: 10,
  currency: 'USD',
  date: new Date(date),
});

const sub = (id: string, status = 'unknown') => ({ id, autoRenewal: { status } });

describe('Overview charge flags (red)', () => {
  it('flags a charge whose emails state it renews automatically', () => {
    expect(chargeFlags(sub('a', 'on'), null)).toEqual(['auto_renews']);
    expect(chargeFlags(sub('a', 'off'), null)).toEqual([]);
    expect(chargeFlags(sub('a', 'unknown'), [])).toEqual([]);
  });

  it('flags a charge whose latest charge was unexpected (feed is newest first)', () => {
    const feed = [item('a', 'unexpected_charge', '2026-11-10'), item('a', 'payment_successful', '2026-10-10')];
    expect(chargeFlags(sub('a'), feed)).toEqual(['unexpected']);
  });

  it('does not flag when the unexpected charge is older than the latest charge', () => {
    const feed = [item('a', 'payment_successful', '2026-11-10'), item('a', 'unexpected_charge', '2026-10-10')];
    expect(chargeFlags(sub('a'), feed)).toEqual([]);
  });

  it('ignores other subscriptions, upcoming renewals and a feed that has not loaded', () => {
    expect(chargeFlags(sub('a'), [item('b', 'unexpected_charge', '2026-11-10')])).toEqual([]);
    expect(chargeFlags(sub('a'), [item('a', 'subscription_renewed', '2026-12-01', true), item('a', 'unexpected_charge', '2026-11-01')])).toEqual([
      'unexpected',
    ]);
    expect(chargeFlags(sub('a'), null)).toEqual([]);
  });

  it('can show both reasons, in words', () => {
    const flags = chargeFlags(sub('a', 'on'), [item('a', 'unexpected_charge', '2026-11-10')]);
    expect(flags).toEqual(['auto_renews', 'unexpected']);
    expect(chargeFlagText(flags)).toBe('Renews automatically · Last charge was unexpected');
  });
});
