import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The profile read: a fake client that returns whatever row the test sets.
const profile = vi.hoisted(() => ({ row: null as unknown, error: null as unknown }));
vi.mock('../src/supabase', () => ({
  MISSING_FUNCTION: 'PGRST202',
  supabase: {
    from: () => ({
      select: () => ({
        limit: () => ({ maybeSingle: async () => ({ data: profile.row, error: profile.error }) }),
      }),
    }),
  },
}));

import {
  CORE_CURRENCIES,
  DEFAULT_CURRENCY,
  currencyOptions,
  fetchDisplayCurrency,
  rateBetween,
  rateText,
  ratesInUse,
  ratesNeedRefresh,
  savingsIn,
  searchCurrencies,
  showMoney,
  spendingIn,
  sumIn,
} from '../src/currency';
import { exportCsv } from '../src/savings';
import { afterTrialText } from '../src/shared/components/TrialRow';
import { amountLines } from '../src/shared/components/ui';
import type { Rates } from '../src/shared/lib/money';
import type { Subscription } from '../src/shared/types';

const rates: Rates = {
  perUsd: { USD: 1, EUR: 0.9, PKR: 280, GBP: 0.8 },
  rateDate: '2026-11-16',
  fetchedAt: '2026-11-17T06:00:00Z',
  source: 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json',
};

describe('default and saved currency', () => {
  beforeEach(() => {
    profile.row = null;
    profile.error = null;
  });

  it('is USD for a new user, wherever they are', async () => {
    expect(DEFAULT_CURRENCY).toBe('USD');
    // A profile that hasn't been written yet: USD, never a local currency.
    expect(await fetchDisplayCurrency()).toBe('USD');
    profile.row = { currency: 'USD' };
    expect(await fetchDisplayCurrency()).toBe('USD');
  });

  it('restores the saved choice from the profile (any device, after signing in again)', async () => {
    profile.row = { currency: 'EUR' };
    expect(await fetchDisplayCurrency()).toBe('EUR');
    profile.row = { currency: 'garbage' };
    expect(await fetchDisplayCurrency()).toBe('USD');
  });
});

describe('currency list', () => {
  it('offers at least 50 currencies, each with a name, code and symbol', () => {
    expect(CORE_CURRENCIES.length).toBeGreaterThanOrEqual(50);
    const offline = currencyOptions(null);
    expect(offline.length).toBeGreaterThanOrEqual(50);
    for (const o of offline) {
      expect(o.code).toMatch(/^[A-Z]{3}$/);
      expect(o.name.length).toBeGreaterThan(0);
      expect(o.symbol.length).toBeGreaterThan(0);
    }
    expect(offline.find((o) => o.code === 'EUR')).toMatchObject({ name: 'Euro', symbol: '€' });
    // Every code the rate feed covers is offered too, and marked as convertible.
    const live = currencyOptions({ ...rates, perUsd: { ...rates.perUsd, CHF: 0.88, XYZ: 3 } });
    expect(live.find((o) => o.code === 'CHF')?.hasRate).toBe(true);
    expect(live.find((o) => o.code === 'JPY')?.hasRate).toBe(false);
    expect(live.some((o) => o.code === 'XYZ')).toBe(false);
    expect(new Set(live.map((o) => o.code)).size).toBe(live.length);
  });

  it('searches by code, name or symbol', () => {
    const all = currencyOptions(rates);
    expect(searchCurrencies(all, 'eur').map((o) => o.code)).toContain('EUR');
    expect(searchCurrencies(all, 'Euro').map((o) => o.code)).toEqual(['EUR']);
    expect(searchCurrencies(all, '€').map((o) => o.code)).toEqual(['EUR']);
    expect(searchCurrencies(all, 'pakistani').map((o) => o.code)).toEqual(['PKR']);
    expect(searchCurrencies(all, '  ')).toHaveLength(all.length);
    expect(searchCurrencies(all, 'zzzz')).toHaveLength(0);
  });
});

describe('conversion for display', () => {
  it('converts mixed original currencies into the selected one; the billed amount stays', () => {
    const usd = showMoney({ amount: 10, currency: 'USD' }, 'EUR', rates);
    expect(usd.state).toBe('converted');
    expect(usd.main).toBe('≈ €9.00');
    expect(usd.original).toBe('$10.00');
    const pkr = showMoney({ amount: 2800, currency: 'PKR' }, 'EUR', rates);
    expect(pkr.main).toBe('≈ €9.00');
    expect(showMoney({ amount: 5, currency: 'EUR' }, 'EUR', rates)).toEqual({ main: '€5.00', original: null, state: 'same' });
  });

  it('never invents a rate: shows the billed amount and says conversion is unavailable', () => {
    const jpy = showMoney({ amount: 1000, currency: 'JPY' }, 'EUR', rates);
    expect(jpy.state).toBe('unavailable');
    expect(jpy.main).toBe('¥1,000');
    expect(jpy.original).toBe('Conversion to EUR unavailable');
    const unknown = showMoney({ amount: 1650, currency: null }, 'EUR', rates, 'Rs 1,650');
    expect(unknown).toEqual({ main: 'Rs 1,650', original: 'Currency not confirmed', state: 'unconfirmed' });
    // A subscription row (tables, cards) says the same.
    const sub = { price: { amount: 1000, currency: 'JPY' }, amountText: null } as Subscription;
    expect(amountLines(sub, 'EUR', rates).original).toBe('Conversion to EUR unavailable');
  });

  it('totals add only what converts and count the rest as left out (incomplete)', () => {
    const total = sumIn(
      [
        { amount: 10, currency: 'USD' },
        { amount: 9, currency: 'EUR' },
        { amount: 2800, currency: 'PKR' },
        { amount: 1000, currency: 'JPY' },
        { amount: 5, currency: null },
      ],
      'EUR',
      rates,
    );
    expect(total?.amount).toBeCloseTo(27);
    expect(total?.left).toBe(2);
    expect(total?.approx).toBe(true);
    expect(sumIn([{ amount: 1, currency: 'JPY' }], 'EUR', rates)).toBeNull();
  });

  it('switching USD → EUR converts the server totals at once, or shows none when a rate is missing', () => {
    const spending = {
      monthly: { amount: 100, currency: 'USD' },
      yearly: { amount: 1200, currency: 'USD' },
      upcoming30: { amount: 50, currency: 'USD' },
      unconvertedCount: 0,
      unverifiedCount: 0,
    };
    const eur = spendingIn(spending, 'EUR', rates)!;
    expect(eur.monthly).toEqual({ amount: 90, currency: 'EUR' });
    expect(eur.yearly).toEqual({ amount: 1080, currency: 'EUR' });
    expect(eur.upcoming30).toEqual({ amount: 45, currency: 'EUR' });
    expect(spendingIn(spending, 'USD', rates)).toBe(spending);
    expect(spendingIn(spending, 'JPY', rates)).toBeNull();

    const savings = {
      currency: 'USD',
      savedThisMonth: 10,
      savedThisMonthCount: 1,
      savingPerMonth: 20,
      provenCount: 2,
      potentialPerMonth: 30,
      potentialCount: 1,
    };
    expect(savingsIn(savings, 'EUR', rates)).toMatchObject({ currency: 'EUR', savedThisMonth: 9, savingPerMonth: 18, potentialPerMonth: 27 });
    expect(savingsIn(savings, 'JPY', rates)).toBeNull();
  });

  it('converts the after-trial price too', () => {
    expect(afterTrialText({ price: { amount: 10, currency: 'USD' }, interval: 'month' }, 'EUR', rates)).toBe(
      'After the trial: ≈ €9.00/mo ($10.00)',
    );
    expect(afterTrialText({ price: { amount: 10, currency: 'JPY' }, interval: null }, 'EUR', rates)).toBe(
      'After the trial: ¥10 (conversion to EUR unavailable)',
    );
  });

  it('refreshes rates saved more than a day ago, or never saved', () => {
    const now = Date.parse('2026-11-17T12:00:00Z');
    expect(ratesNeedRefresh(rates, now)).toBe(false);
    expect(ratesNeedRefresh({ ...rates, fetchedAt: '2026-11-14T20:07:40Z' }, now)).toBe(true);
    // The backend refreshes hourly and the source is daily: a day-old save is still current.
    expect(ratesNeedRefresh({ ...rates, fetchedAt: '2026-11-16T12:30:00Z' }, now)).toBe(false);
    expect(ratesNeedRefresh(null, now)).toBe(true);
  });
});

describe('CSV export', () => {
  const rows = [
    { name: 'Netflix', price: 2800, currency: 'PKR', billing_period: 'monthly', counted_in_total: true },
    { name: 'Notion', price: 120, currency: 'USD', billing_period: 'yearly', counted_in_total: true },
    { name: 'Anime', price: 1000, currency: 'JPY', billing_period: 'monthly', counted_in_total: true },
    { name: 'Grok', price: 1650, currency: null, amount_as_written: 'Rs 1,650', billing_period: 'monthly' },
  ];

  it('names the display currency, converts each price, and keeps the billed amount', () => {
    const [head, netflix, notion, anime, grok] = exportCsv(rows, 'EUR', rates).split('\r\n');
    const cols = head!.split(',');
    expect(cols).toContain('Price (EUR)');
    expect(cols).toContain('Monthly (EUR)');
    expect(cols).toContain('Billed price');
    expect(cols).toContain('Billed currency');
    const at = (line: string, heading: string) => line.split(',')[cols.indexOf(heading)];
    expect(at(netflix!, 'Billed price')).toBe('2800');
    expect(at(netflix!, 'Billed currency')).toBe('PKR');
    expect(at(netflix!, 'Price (EUR)')).toBe('9');
    expect(at(netflix!, 'Display currency')).toBe('EUR');
    expect(at(netflix!, 'Exchange rates date')).toBe('2026-11-16');
    // Yearly is normalised to a month: $120/yr = $10/mo = €9/mo.
    expect(at(notion!, 'Price (EUR)')).toBe('108');
    expect(at(notion!, 'Monthly (EUR)')).toBe('9');
    // No rate, or no confirmed currency: empty, with the reason; never a guess.
    expect(at(anime!, 'Price (EUR)')).toBe('');
    expect(at(anime!, 'Conversion')).toBe('No JPY to EUR rate: not converted');
    expect(at(grok!, 'Price (EUR)')).toBe('');
    expect(at(grok!, 'Conversion')).toBe('Currency not confirmed: not converted');
  });
});

describe('changing currency', () => {
  it('saves the profile and reloads Trace data only: it never starts a Gmail scan', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../src/useDashboard.ts'), 'utf8');
    const start = source.indexOf('setCurrency: (code) =>');
    const end = source.indexOf('retry: () =>', start);
    expect(start).toBeGreaterThan(0);
    const body = source.slice(start, end);
    expect(body).toContain('setDisplayCurrency(code)');
    expect(body).not.toMatch(/scan|Gmail|gmail/);
    const module = readFileSync(resolve(import.meta.dirname, '../src/currency.ts'), 'utf8');
    expect(module).not.toMatch(/from '\.\/gmail'|scan-start|startScan/);
  });
});

describe('exchange rates shown', () => {
  it('states each rate in use, to the display currency, and never invents one', () => {
    expect(rateBetween('USD', 'EUR', rates)).toBeCloseTo(0.9);
    expect(rateBetween('PKR', 'EUR', rates)).toBeCloseTo(0.9 / 280);
    expect(rateBetween('JPY', 'EUR', rates)).toBeNull();
    expect(rateText('USD', 'EUR', rates)).toBe('1 USD = 0.9000 EUR');
    expect(rateText('EUR', 'PKR', rates)).toBe('1 EUR = 311.111 PKR');
    expect(rateText('JPY', 'EUR', rates)).toBeNull();
    expect(ratesInUse(['USD', 'PKR', 'USD', 'EUR', null, 'JPY'], 'EUR', rates)).toEqual([
      { from: 'USD', text: '1 USD = 0.9000 EUR' },
      { from: 'JPY', text: null },
      { from: 'PKR', text: '1 PKR = 0.003214 EUR' },
    ]);
  });

  it('reloads when the backend saves new rates (Realtime on exchange_rates)', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../src/useDashboard.ts'), 'utf8');
    expect(source).toMatch(/table: 'exchange_rates'/);
  });
});
