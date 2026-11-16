import type { BillingInterval, Money } from '../types';

/** Average weeks in a month (52 weeks / 12 months). */
export const WEEKS_PER_MONTH = 52 / 12;

/** Monthly equivalent of a price billed every `interval`. */
export function monthlyAmount(amount: number, interval: BillingInterval): number {
  switch (interval) {
    case 'week':
      return amount * WEEKS_PER_MONTH;
    case 'month':
      return amount;
    case 'quarter':
      return amount / 3;
    case 'year':
      return amount / 12;
  }
}

/**
 * An amount in its own currency. With no currency (or one Intl doesn't know) it is shown as a
 * plain number: never with a guessed symbol.
 */
export function formatMoney({ amount, currency }: Money): string {
  if (currency) {
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
    } catch {
      // Unknown code: fall through to the plain number.
    }
  }
  return new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}

/**
 * Units of each currency per US dollar, from the backend's exchange_rates (never hardcoded), with
 * the day the source published them, when Trace last saved them and where they came from.
 */
export type Rates = {
  perUsd: Record<string, number>;
  rateDate: string | null;
  fetchedAt?: string | null;
  source?: string | null;
};

/**
 * The amount in `to`, or null when it can't be converted honestly: no currency, no rate for
 * either side. The original amount is never changed, only shown converted.
 */
export function convert(money: Money, to: string, rates: Rates | null): Money | null {
  if (!money.currency) return null;
  if (money.currency === to) return money;
  const from = rates?.perUsd[money.currency];
  const target = rates?.perUsd[to];
  if (!from || !target) return null;
  return { amount: (money.amount / from) * target, currency: to };
}

const intervalLabels: Record<BillingInterval, { short: string; long: string }> = {
  week: { short: '/wk', long: 'a week' },
  month: { short: '/mo', long: 'a month' },
  quarter: { short: '/qtr', long: 'every 3 months' },
  year: { short: '/yr', long: 'a year' },
};

export function intervalShort(interval: BillingInterval): string {
  return intervalLabels[interval].short;
}

export function intervalLong(interval: BillingInterval): string {
  return intervalLabels[interval].long;
}
