/**
 * The display currency: one currency for every amount the Web App shows.
 *
 * - Saved on the Trace profile (profiles.currency), the same field the phone app and the extension
 *   read, so it follows the user to every device. A new user is USD (the column default; the server
 *   never sets it from the region since 20261117140000).
 * - Stored subscription amounts and currencies never change: amounts are converted only to be shown.
 * - Rates are the backend's exchange_rates (units per US dollar, from the free fawazahmed0
 *   currency-api, refreshed by the exchange-rates function). A missing rate is never invented: the
 *   amount is shown as billed, says conversion is unavailable, and is left out of any total.
 * - Conversion policy: every amount, past or upcoming (savings history and past charges included), is
 *   converted at the latest saved rate, not the rate on the day it was charged. Trace keeps only the
 *   latest rates, so a historical rate is never available to use.
 * - Changing the currency saves the profile and reloads Trace's own data. It never reads Gmail again.
 */
import { convert, formatMoney, type Rates } from './shared/lib/money';
import type { Savings } from './shared/api/data';
import type { SpendingSummary } from './shared/types';
import { supabase } from './supabase';

export const DEFAULT_CURRENCY = 'USD';

/**
 * Always offered, whether or not rates have loaded (60 widely used ISO 4217 currencies). Every other
 * currency the rate feed covers is offered too.
 */
export const CORE_CURRENCIES = [
  'USD', 'EUR', 'GBP', 'JPY', 'CNY', 'INR', 'PKR', 'CAD', 'AUD', 'NZD',
  'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'RON', 'BGN', 'TRY',
  'RUB', 'UAH', 'ILS', 'AED', 'SAR', 'QAR', 'KWD', 'BHD', 'OMR', 'JOD',
  'EGP', 'MAD', 'NGN', 'KES', 'GHS', 'ZAR', 'BRL', 'MXN', 'ARS', 'CLP',
  'COP', 'PEN', 'UYU', 'SGD', 'HKD', 'TWD', 'KRW', 'THB', 'MYR', 'IDR',
  'PHP', 'VND', 'BDT', 'LKR', 'NPR', 'KZT', 'ISK', 'GEL', 'AZN', 'UZS',
] as const;

export type CurrencyOption = {
  code: string;
  name: string;
  symbol: string;
  /** False when Trace has no exchange rate for it right now: amounts can't be converted into it. */
  hasRate: boolean;
};

const names = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'currency', fallback: 'none' });
  } catch {
    return null;
  }
})();

/** "Euro" for EUR; null for a code Intl doesn't know (never offered then). */
export function currencyName(code: string): string | null {
  try {
    return names?.of(code) ?? null;
  } catch {
    return null;
  }
}

/**
 * "€" for EUR, "A$" for AUD (not a bare "$" that reads as US dollars), "Rs" for PKR; the code itself
 * when the currency has no symbol of its own.
 */
export function currencySymbol(code: string): string {
  const symbol = (display: 'symbol' | 'narrowSymbol') => {
    try {
      return (
        new Intl.NumberFormat('en', { style: 'currency', currency: code, currencyDisplay: display })
          .formatToParts(0)
          .find((p) => p.type === 'currency')?.value ?? code
      );
    } catch {
      return code;
    }
  };
  const full = symbol('symbol');
  return full === code ? symbol('narrowSymbol') : full;
}

/** Every currency on offer, by name: the core list plus each one the rate feed covers. */
export function currencyOptions(rates: Rates | null): CurrencyOption[] {
  const codes = new Set<string>(CORE_CURRENCIES);
  for (const code of Object.keys(rates?.perUsd ?? {})) if (/^[A-Z]{3}$/.test(code)) codes.add(code);
  const options: CurrencyOption[] = [];
  for (const code of codes) {
    const name = currencyName(code);
    if (!name) continue;
    options.push({
      code,
      name,
      symbol: currencySymbol(code),
      hasRate: code === DEFAULT_CURRENCY || !!rates?.perUsd[code],
    });
  }
  return options.sort((a, b) => a.name.localeCompare(b.name));
}

/** Matches the code, the name or the symbol, ignoring case and accents ("eur", "euro", "€"). */
export function searchCurrencies(options: CurrencyOption[], query: string): CurrencyOption[] {
  const fold = (t: string) =>
    t
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();
  const q = fold(query.trim());
  if (!q) return options;
  return options.filter(
    (o) => fold(o.code).includes(q) || fold(o.name).includes(q) || fold(o.symbol) === q,
  );
}

/** An amount ready to show: the main line in the display currency and what it was billed as. */
export type Shown = {
  main: string;
  /** The billed amount under a converted one; or why it isn't converted. */
  original: string | null;
  state: 'same' | 'converted' | 'unavailable' | 'unconfirmed';
};

/**
 * An amount in the display currency. Converted: "≈ €9.20" with the billed "$10.00" underneath. No
 * rate: the billed amount, saying conversion to the display currency is unavailable. No confirmed
 * currency: the amount as the email wrote it.
 */
export function showMoney(
  money: { amount: number; currency: string | null },
  display: string,
  rates: Rates | null,
  asWritten: string | null = null,
): Shown {
  if (!money.currency)
    return {
      main: asWritten ?? formatMoney({ amount: money.amount, currency: null }),
      original: 'Currency not confirmed',
      state: 'unconfirmed',
    };
  if (money.currency === display)
    return { main: formatMoney({ amount: money.amount, currency: display }), original: null, state: 'same' };
  const converted = convert({ amount: money.amount, currency: money.currency }, display, rates);
  if (!converted)
    return {
      main: formatMoney({ amount: money.amount, currency: money.currency }),
      original: `Conversion to ${display} unavailable`,
      state: 'unavailable',
    };
  return {
    main: `≈ ${formatMoney(converted)}`,
    original: formatMoney({ amount: money.amount, currency: money.currency }),
    state: 'converted',
  };
}

/**
 * A total in one currency. Amounts that can't be converted (no confirmed currency, or no rate) are
 * left out and counted in `left`, never added in another currency. Null when nothing converts.
 */
export function sumIn(
  items: { amount: number; currency: string | null }[],
  to: string,
  rates: Rates | null,
): { amount: number; approx: boolean; left: number } | null {
  if (items.length === 0) return null;
  let amount = 0;
  let left = 0;
  let approx = false;
  for (const i of items) {
    const c = i.currency ? convert({ amount: i.amount, currency: i.currency }, to, rates) : null;
    if (!c) left += 1;
    else {
      amount += c.amount;
      if (i.currency !== to) approx = true;
    }
  }
  return left === items.length ? null : { amount, approx, left };
}

/**
 * The server's totals (get_totals_for) in `to`. They are already in the profile currency; this only
 * matters for the moment between choosing a new currency and the server's answer, so the page never
 * shows the old currency beside the new one. Null when a rate is missing (the total then reads
 * "not available" until the server answers).
 */
export function spendingIn(
  spending: SpendingSummary | null,
  to: string,
  rates: Rates | null,
): SpendingSummary | null {
  if (!spending) return null;
  if (spending.monthly.currency === to) return spending;
  const monthly = convert(spending.monthly, to, rates);
  const upcoming30 = convert(spending.upcoming30, to, rates);
  const yearly = spending.yearly ? convert(spending.yearly, to, rates) : null;
  if (!monthly || !upcoming30 || (spending.yearly && !yearly)) return null;
  return { ...spending, monthly, upcoming30, yearly };
}

/** The server's savings summary in `to`, the same way; null when a rate is missing. */
export function savingsIn(savings: Savings | null, to: string, rates: Rates | null): Savings | null {
  if (!savings) return null;
  if (savings.currency === to) return savings;
  const from = savings.currency;
  const one = (amount: number) => convert({ amount, currency: from }, to, rates)?.amount ?? null;
  const saved = one(savings.savedThisMonth);
  const perMonth = one(savings.savingPerMonth);
  const potential = one(savings.potentialPerMonth);
  if (saved == null || perMonth == null || potential == null) return null;
  return { ...savings, currency: to, savedThisMonth: saved, savingPerMonth: perMonth, potentialPerMonth: potential };
}

/**
 * Rates saved more than this long ago are refreshed (the saved ones stay in use meanwhile). The
 * backend refreshes them every hour on its own and the source publishes once a day, so this only
 * matters if that schedule stops.
 */
export const RATES_MAX_AGE_MS = 26 * 60 * 60 * 1000;

export function ratesNeedRefresh(rates: Rates | null, now = Date.now()): boolean {
  if (!rates?.fetchedAt) return true;
  const at = Date.parse(rates.fetchedAt);
  return !Number.isFinite(at) || now - at > RATES_MAX_AGE_MS;
}

/**
 * Asks the backend to refresh exchange_rates (the exchange-rates function, the same one the phone
 * app calls). It fetches at most once every 12 hours however many people ask. True when it saved
 * new rates. No user data is sent to the rate source.
 */
export async function refreshRates(): Promise<boolean> {
  if (!supabase) return false;
  const { data, error } = await supabase.functions.invoke('exchange-rates', { method: 'POST' });
  if (error) {
    console.warn('[trace] rates not refreshed');
    return false;
  }
  return (data as { status?: string } | null)?.status === 'updated';
}

/** The saved display currency (profiles.currency); USD when the profile has none. */
export async function fetchDisplayCurrency(): Promise<string> {
  if (!supabase) throw new Error('not_configured');
  // Row level security returns only the caller's own profile.
  const { data, error } = await supabase.from('profiles').select('currency').limit(1).maybeSingle();
  if (error) throw new Error(`profile: ${error.code ?? ''} ${error.message}`);
  const code = (data as { currency?: unknown } | null)?.currency;
  return typeof code === 'string' && /^[A-Z]{3}$/.test(code) ? code : DEFAULT_CURRENCY;
}

/** Plain words for where the rates came from ("fawazahmed0 currency-api (jsDelivr)"). */
export function rateSourceName(source: string | null | undefined): string {
  if (!source) return 'Unknown source';
  if (source.includes('fawazahmed0') || source.includes('currency-api'))
    return source.includes('pages.dev')
      ? 'fawazahmed0 currency-api (Cloudflare mirror)'
      : 'fawazahmed0 currency-api (jsDelivr)';
  try {
    return new URL(source).hostname;
  } catch {
    return source;
  }
}

/** Units of `to` for one unit of `from`, or null when either rate is missing. */
export function rateBetween(from: string, to: string, rates: Rates | null): number | null {
  if (from === to) return 1;
  const a = rates?.perUsd[from];
  const b = rates?.perUsd[to];
  return a && b ? b / a : null;
}

/** "1 USD = 0.9200 EUR", "1 EUR = 311.111 PKR", or null without a rate. */
export function rateText(from: string, to: string, rates: Rates | null): string | null {
  const rate = rateBetween(from, to, rates);
  if (rate == null) return null;
  const n = new Intl.NumberFormat('en', {
    maximumSignificantDigits: rate >= 1 ? 6 : 4,
    minimumSignificantDigits: rate >= 1 ? 1 : 4,
  }).format(rate);
  return `1 ${from} = ${n} ${to}`;
}

/**
 * The rates in use: one line per currency the user is billed in (other than the display currency),
 * most used first, each "1 USD = 0.92 EUR", or null when Trace has no rate for it.
 */
export function ratesInUse(
  billed: (string | null | undefined)[],
  display: string,
  rates: Rates | null,
): { from: string; text: string | null }[] {
  const counts = new Map<string, number>();
  for (const c of billed) if (c && c !== display) counts.set(c, (counts.get(c) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([from]) => ({ from, text: rateText(from, display, rates) }));
}
