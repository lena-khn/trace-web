import type { BillingInterval } from './shared/types';
import { supabase } from './supabase';

/**
 * The user's decision on a subscription Trace couldn't verify, through the backend's
 * review_subscription (the same call as the phone app's Review). Confirming records it as the
 * user's (verification basis user_confirmed, never automatic) and the row then counts in totals;
 * the corrections the user enters replace what the emails left unclear. Nothing is guessed here.
 */
export type ReviewChoice =
  | { action: 'confirm'; amount?: { value: number; currency: string }; interval?: BillingInterval; nextRenewal?: string }
  | { action: 'not_subscription' };

const ISO_INTERVAL: Record<BillingInterval, string> = { week: 'P1W', month: 'P1M', quarter: 'P3M', year: 'P1Y' };

/**
 * Decimal places of a currency: the backend's currency_exponent table (ISO 4217), not Intl's display
 * digits (Intl shows PKR with 0 decimals; ISO, and the backend, use 2).
 */
const EXPONENT_0 = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'UYI', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);
const EXPONENT_3 = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);
export function currencyDigits(code: string): number {
  if (EXPONENT_0.has(code)) return 0;
  if (EXPONENT_3.has(code)) return 3;
  if (code === 'CLF' || code === 'UYW') return 4;
  return 2;
}

/** The p_expected corrections object for a confirm. Throws on an amount that isn't a real price. */
export function toExpected(choice: Extract<ReviewChoice, { action: 'confirm' }>): Record<string, unknown> {
  const expected: Record<string, unknown> = {};
  if (choice.amount) {
    const { value, currency } = choice.amount;
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error('currency');
    if (!Number.isFinite(value) || value < 0) throw new Error('amount');
    expected.amount_minor = Math.round(value * 10 ** currencyDigits(currency));
    expected.currency = currency;
  }
  if (choice.interval) expected.interval = ISO_INTERVAL[choice.interval];
  if (choice.nextRenewal) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(choice.nextRenewal)) throw new Error('date');
    expected.next_renewal = choice.nextRenewal;
  }
  return expected;
}

/** Null when saved, else a message for the user. */
export async function reviewSubscription(detectedId: string, choice: ReviewChoice): Promise<string | null> {
  if (!supabase) return 'Trace isn’t configured.';
  const { error } = await supabase.rpc('review_subscription', {
    p_detected_id: detectedId,
    p_action: choice.action,
    p_expected: choice.action === 'confirm' ? toExpected(choice) : {},
    p_duplicate_of: null,
    p_note: 'web',
  });
  if (!error) return null;
  console.error('[trace] review not saved', error.code);
  if (/no longer connected/.test(error.message)) return 'Reconnect the inbox that found it, then try again.';
  return 'Not saved. Check your connection and try again.';
}
