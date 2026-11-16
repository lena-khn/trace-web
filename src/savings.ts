import { MISSING_FUNCTION, supabase } from './supabase';
import { convert, monthlyAmount, type Rates } from './shared/lib/money';
import type { BillingInterval } from './shared/types';

/**
 * Paid features "Complete savings history" and "CSV export" (migration 20261116130000). The server
 * checks the plan on every call: a Free user's call is refused with 'paid_feature', whatever this
 * page shows.
 */

/** One cancellation the provider proved (its email, or a confirmed cancellation). */
export type SavedRow = {
  subscriptionId: string;
  name: string;
  plan: string | null;
  provenAt: string;
  provenBy: 'cancellation_email' | 'confirmed_cancellation';
  /** The subscription's own amount, as the emails stated it. */
  price: number | null;
  currency: string | null;
  period: string | null;
  /** False when the amount, currency or period isn't confirmed: listed, but no figure is counted. */
  counted: boolean;
  /** Per month, in the display currency; null when not counted. */
  monthlySaving: number | null;
  displayCurrency: string;
};

export type Locked<T> =
  | { kind: 'ok'; value: T }
  /** The plan doesn't include it (the server refused). */
  | { kind: 'paid' }
  /** This database doesn't have the feature yet. */
  | { kind: 'unavailable' }
  | { kind: 'error' };

type Err = { code?: string; message?: string } | null;

function lockedError(error: Err): Locked<never> {
  if (error?.message?.includes('paid_feature')) return { kind: 'paid' };
  if (error?.code === MISSING_FUNCTION) return { kind: 'unavailable' };
  console.error('[trace] paid feature failed', error?.code ?? 'unknown');
  return { kind: 'error' };
}

type HistoryRow = {
  subscription_id: string;
  name: string;
  plan: string | null;
  proven_at: string;
  proven_by: string;
  price: number | string | null;
  currency: string | null;
  period: string | null;
  counted: boolean;
  monthly_saving: number | string | null;
  display_currency: string;
};

const num = (v: number | string | null): number | null => (v == null ? null : Number(v));

export function toSavedRow(r: HistoryRow): SavedRow {
  return {
    subscriptionId: r.subscription_id,
    name: r.name,
    plan: r.plan,
    provenAt: r.proven_at,
    provenBy: r.proven_by === 'confirmed_cancellation' ? 'confirmed_cancellation' : 'cancellation_email',
    price: num(r.price),
    currency: r.currency,
    period: r.period,
    counted: r.counted === true,
    monthlySaving: r.counted ? num(r.monthly_saving) : null,
    displayCurrency: r.display_currency,
  };
}

export async function fetchSavingsHistory(): Promise<Locked<SavedRow[]>> {
  if (!supabase) return { kind: 'error' };
  const { data, error } = await supabase.rpc('get_savings_history');
  if (error) return lockedError(error);
  return { kind: 'ok', value: ((data ?? []) as HistoryRow[]).map(toSavedRow) };
}

/** The export's columns, in order, with their CSV headings. */
const COLUMNS: [string, string][] = [
  ['name', 'Name'],
  ['plan', 'Plan'],
  ['status', 'Status'],
  ['verification', 'Verification'],
  ['counted_in_total', 'Counted in total'],
  ['price', 'Price'],
  ['currency', 'Currency'],
  ['amount_as_written', 'Amount as written'],
  ['billing_period', 'Billing period'],
  ['next_renewal', 'Next renewal'],
  ['auto_renewal', 'Auto-renewal'],
  ['source', 'Source'],
  ['inbox', 'Gmail account'],
  ['added_at', 'Added'],
];

/**
 * One CSV cell (RFC 4180). Text a spreadsheet would run as a formula (=, +, -, @, tab, return at
 * the start) gets a leading apostrophe, so a merchant name from an email can't become a formula.
 */
export function csvCell(value: unknown): string {
  if (value == null) return '';
  let text = typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const PERIODS: Record<string, BillingInterval> = {
  weekly: 'week',
  monthly: 'month',
  quarterly: 'quarter',
  yearly: 'year',
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The display-currency columns for one row: the price and its monthly equivalent in `display`, and
 * how it was converted. The billed price and currency stay in their own columns, unchanged. A row
 * with no confirmed currency or no rate gets empty display amounts and says why: never a guess.
 */
export function displayColumns(
  row: Record<string, unknown>,
  display: string,
  rates: Rates | null,
): Record<string, unknown> {
  const price = row.price == null || row.price === '' ? null : Number(row.price);
  const currency = typeof row.currency === 'string' && row.currency ? row.currency : null;
  const interval = typeof row.billing_period === 'string' ? PERIODS[row.billing_period] : undefined;
  const base = { display_currency: display, rates_date: rates?.rateDate ?? '' };
  if (price == null || !Number.isFinite(price)) return { ...base, conversion: 'No amount' };
  if (!currency) return { ...base, conversion: 'Currency not confirmed: not converted' };
  const converted = convert({ amount: price, currency }, display, rates);
  if (!converted) return { ...base, conversion: `No ${currency} to ${display} rate: not converted` };
  return {
    ...base,
    price_display: round2(converted.amount),
    monthly_display: interval ? round2(monthlyAmount(converted.amount, interval)) : null,
    conversion: currency === display ? 'Same currency' : 'Converted at the latest rate',
  };
}

/** Column headings name the display currency ("Price (EUR)"), so the file says which it is. */
export function exportColumns(display: string): [string, string][] {
  return [
    ...COLUMNS.slice(0, 5),
    ['price', 'Billed price'],
    ['currency', 'Billed currency'],
    ['price_display', `Price (${display})`],
    ['monthly_display', `Monthly (${display})`],
    ['display_currency', 'Display currency'],
    ['conversion', 'Conversion'],
    ['rates_date', 'Exchange rates date'],
    ...COLUMNS.slice(7),
  ];
}

/** The export in the display currency: each row as billed, plus its price converted into `display`. */
export function exportCsv(rows: Record<string, unknown>[], display: string, rates: Rates | null): string {
  return toCsv(
    rows.map((row) => ({ ...row, ...displayColumns(row, display, rates) })),
    exportColumns(display),
  );
}

export function toCsv(rows: Record<string, unknown>[], columns: [string, string][] = COLUMNS): string {
  const lines = [columns.map(([, heading]) => csvCell(heading)).join(',')];
  for (const row of rows) lines.push(columns.map(([key]) => csvCell(row[key])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

export async function fetchExportCsv(display: string, rates: Rates | null): Promise<Locked<string>> {
  if (!supabase) return { kind: 'error' };
  const { data, error } = await supabase.rpc('get_subscriptions_export');
  if (error) return lockedError(error);
  return { kind: 'ok', value: exportCsv((data ?? []) as Record<string, unknown>[], display, rates) };
}

/** Saves the text as a file in the browser (nothing is uploaded anywhere). */
export function downloadFile(name: string, text: string) {
  // A byte-order mark so Excel reads accented names and currency symbols as UTF-8.
  const blob = new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
