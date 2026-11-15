/**
 * Failing auto-renewals ("past due") on Home: the Pending/Recurring section, its rows and its total.
 * Pure: no I/O and no app imports, so it can be tested.
 *
 * A subscription is past due when the scan saw its renewal payment fail (or be declined or retried)
 * and nothing since paid, cancelled or refunded it. The scan engine decides that; the app only shows
 * it. When the payment later succeeds the status goes back to active and the row leaves the section.
 */
export type FailureReason =
  | 'insufficient_funds'
  | 'expired_card'
  | 'authentication_required'
  | 'card_declined'
  | 'action_required'
  | 'payment_failed';

/** What the failure email said, as shown on the details screen. */
export const FAILURE_REASON_TEXT: Record<FailureReason, string> = {
  card_declined: 'Card declined',
  insufficient_funds: 'Insufficient funds',
  expired_card: 'Card expired',
  authentication_required: 'Payment needs your confirmation',
  action_required: 'Billing details need updating',
  payment_failed: 'Payment failed',
};

export type FailingFields = {
  status: string;
  pastDueRetrying: boolean;
  lastFailedAt: Date | null;
  nextRetryAt: Date | null;
};

export function isFailingPayment(item: { status: string }) {
  return item.status === 'past_due';
}

/**
 * A payment that hasn't gone through yet: failing (past due) or still pending (processing, awaiting
 * confirmation). The Pending/Recurring section lists both; neither is ever counted as spending.
 */
export function isOutstandingPayment(item: { status: string }) {
  return item.status === 'past_due' || item.status === 'pending';
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A stated retry date that hasn't passed yet. */
export function upcomingRetry(
  item: Pick<FailingFields, 'nextRetryAt'>,
  now = new Date(),
): Date | null {
  return item.nextRetryAt && item.nextRetryAt.getTime() + DAY_MS > now.getTime()
    ? item.nextRetryAt
    : null;
}

/** "Retrying" when the provider will try again, otherwise "Payment failed". */
export function failingLabel(
  item: Pick<FailingFields, 'pastDueRetrying' | 'nextRetryAt'>,
  now = new Date(),
) {
  return item.pastDueRetrying || upcomingRetry(item, now) ? 'Retrying' : 'Payment failed';
}

/** "Failed Oct 24 · Retry Oct 27", or "Failed Oct 24" without a stated retry date. */
export function failureDates(
  item: Pick<FailingFields, 'lastFailedAt' | 'nextRetryAt'>,
  formatDay: (date: Date) => string,
  now = new Date(),
) {
  const parts: string[] = [];
  if (item.lastFailedAt) parts.push(`Failed ${formatDay(item.lastFailedAt)}`);
  const retry = upcomingRetry(item, now);
  if (retry) parts.push(`Retry ${formatDay(retry)}`);
  return parts.join(' · ');
}

/** Failing subscriptions, the most recent failure first. */
export function failingItems<T extends FailingFields>(items: T[]): T[] {
  return items
    .filter(isFailingPayment)
    .sort((a, b) => (b.lastFailedAt?.getTime() ?? 0) - (a.lastFailedAt?.getTime() ?? 0));
}

/** Pending/Recurring rows: failing payments first (most recent failure first), then pending ones. */
export function outstandingItems<T extends FailingFields>(items: T[]): T[] {
  return [...failingItems(items), ...items.filter((item) => item.status === 'pending')];
}

/**
 * Sum of the failing and pending amounts, always in `currency` (the Settings currency): the ones
 * that convert are added; one with an unconfirmed currency or no exchange rate is left out (its row
 * shows it in its own currency). Null when nothing outstanding converts.
 */
export function failingTotal<
  T extends { status: string; price: number | null; currency: string | null },
>(
  items: T[],
  currency: string,
  convert: (value: number, from: string) => number | null,
): { value: number; currency: string } | null {
  // Failing and pending payments alike: the amount still to be paid.
  const failing = items.filter(isOutstandingPayment);
  if (!failing.length) return null;
  // Every amount that converts, in the Settings currency. One that can't (an unconfirmed currency,
  // or no exchange rate) is left out, never added in another currency: the total is never shown in
  // a currency other than the selected one (it used to fall back to the largest original-currency
  // group, "PKR 700" with USD selected).
  const converted = failing
    .map((item) =>
      item.currency && item.price != null ? convert(item.price, item.currency) : null,
    )
    .filter((value): value is number => value != null);
  if (!converted.length) return null;
  return { value: converted.reduce((sum, value) => sum + value, 0), currency };
}
