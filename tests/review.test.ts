import { describe, expect, it } from 'vitest';
import { currencyDigits, toExpected } from '../src/review';

describe('review corrections (review_subscription p_expected)', () => {
  it('sends the amount in minor units of the chosen currency', () => {
    expect(toExpected({ action: 'confirm', amount: { value: 1559.42, currency: 'PKR' } })).toEqual({
      amount_minor: 155942,
      currency: 'PKR',
    });
    expect(currencyDigits('JPY')).toBe(0);
    expect(toExpected({ action: 'confirm', amount: { value: 1200, currency: 'JPY' } })).toEqual({ amount_minor: 1200, currency: 'JPY' });
    expect(toExpected({ action: 'confirm', amount: { value: 3.55, currency: 'USD' } }).amount_minor).toBe(355);
  });

  it('sends only what the user filled in', () => {
    expect(toExpected({ action: 'confirm' })).toEqual({});
    expect(toExpected({ action: 'confirm', interval: 'year' })).toEqual({ interval: 'P1Y' });
    expect(toExpected({ action: 'confirm', nextRenewal: '2026-12-01' })).toEqual({ next_renewal: '2026-12-01' });
  });

  it('refuses a currency that is not an ISO code, a negative amount or a bad date', () => {
    expect(() => toExpected({ action: 'confirm', amount: { value: 3, currency: 'Rs' } })).toThrow();
    expect(() => toExpected({ action: 'confirm', amount: { value: -1, currency: 'USD' } })).toThrow();
    expect(() => toExpected({ action: 'confirm', nextRenewal: '1 Dec' })).toThrow();
  });
});
