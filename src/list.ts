import { bySoonest, inInbox } from './shared/api/data';
import { convert, monthlyAmount, type Rates } from './shared/lib/money';
import type { WebSubscription } from './data';

/**
 * Which part of the list a row belongs to. The Overview and the Subscriptions page both count with
 * this one rule, so their numbers always agree.
 * active: verified and still running (the only rows the totals count).
 * unconfirmed: still running (or its status is unknown) but not verified: shown, labelled, never in
 *   a total, and the user can review it.
 * ended: cancelled, paused or finished, verified or not (nothing left to review). Also a running
 *   subscription the server stopped counting (20261119160000): its renewal came and went with no
 *   charge, or its payment kept failing for three weeks. A new receipt brings it back on its own.
 *   And a free trial that ended with no payment after it (20261124090000).
 */
export type Group = 'active' | 'unconfirmed' | 'ended';

/** Why the server stopped counting a subscription as running (verification reasons). */
export type StoppedReason = 'renewal_not_seen' | 'payment_failed_too_long' | 'trial_ended';

export function stoppedReason(sub: Pick<WebSubscription, 'verification'>): StoppedReason | null {
  const r = sub.verification.reasons;
  return r.includes('payment_failed_too_long')
    ? 'payment_failed_too_long'
    : r.includes('trial_ended')
      ? 'trial_ended'
      : r.includes('renewal_not_seen')
        ? 'renewal_not_seen'
        : null;
}

/** The short label for a stopped subscription, in the status column and on cards. */
export const STOPPED_LABEL: Record<StoppedReason, string> = {
  renewal_not_seen: 'Renewal not seen',
  payment_failed_too_long: 'Payments failed',
  trial_ended: 'Trial ended',
};

/** One sentence for the subscription's page. */
export const STOPPED_TEXT: Record<StoppedReason, string> = {
  renewal_not_seen:
    'Its renewal date passed with no charge in your emails, so it no longer counts as running. If a receipt arrives, it counts again.',
  payment_failed_too_long:
    'Its payments kept failing for three weeks with no success, so it no longer counts as running. If a payment goes through, it counts again.',
  trial_ended:
    'Its free trial ended and no payment followed in your emails, so it isn’t counted as running. If a receipt arrives, it counts again.',
};
export type GroupFilter = Group | 'all';
export type SortKey = 'next' | 'amount' | 'name';

export function groupOf(sub: Pick<WebSubscription, 'verification' | 'ended' | 'status'>): Group {
  // Stopped by the server for a stated reason: history, not something to review.
  if (sub.status === 'unknown' && stoppedReason(sub)) return 'ended';
  // An unknown status with no reason is not an ending: the emails don't say either way.
  if (sub.ended && sub.status !== 'unknown') return 'ended';
  return sub.verification.state === 'verified' ? 'active' : 'unconfirmed';
}


export const GROUP_LABELS: Record<GroupFilter, string> = {
  active: 'Active',
  unconfirmed: 'To review',
  ended: 'Ended',
  all: 'All',
};

export const SORT_LABELS: Record<SortKey, string> = {
  next: 'Next billing date',
  amount: 'Monthly cost',
  name: 'Name',
};

export function matchesQuery(sub: WebSubscription, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [sub.provider, sub.plan ?? '', sub.account].some((v) => v.toLowerCase().includes(q));
}

/**
 * Monthly cost in the display currency, for sorting only. Null when the amount, its currency, the
 * period or an exchange rate is missing: those rows sort last instead of being guessed.
 */
export function monthlyIn(
  sub: WebSubscription,
  display: string | null,
  rates: Rates | null,
): number | null {
  if (!sub.price?.currency || !sub.interval) return null;
  const money = display ? convert(sub.price, display, rates) : sub.price;
  return money ? monthlyAmount(money.amount, sub.interval) : null;
}

export function sortSubs(
  subs: WebSubscription[],
  by: SortKey,
  today: string,
  display: string | null,
  rates: Rates | null,
): WebSubscription[] {
  const list = [...subs];
  if (by === 'name') return list.sort((a, b) => a.provider.localeCompare(b.provider));
  if (by === 'next') return list.sort(bySoonest(today));
  return list.sort((a, b) => {
    const x = monthlyIn(a, display, rates);
    const y = monthlyIn(b, display, rates);
    if (x == null && y == null) return a.provider.localeCompare(b.provider);
    if (x == null) return 1;
    if (y == null) return -1;
    return y - x;
  });
}

export type ListQuery = {
  query: string;
  group: GroupFilter;
  inbox: string | null;
  sort: SortKey;
};

export function visibleSubs(
  subs: WebSubscription[],
  q: ListQuery,
  today: string,
  display: string | null,
  rates: Rates | null,
): WebSubscription[] {
  const shown = subs.filter(
    (s) =>
      (q.group === 'all' || groupOf(s) === q.group) &&
      inInbox(s, q.inbox) &&
      matchesQuery(s, q.query),
  );
  return sortSubs(shown, q.sort, today, display, rates);
}

export function countByGroup(subs: WebSubscription[], inbox: string | null): Record<GroupFilter, number> {
  const counts: Record<GroupFilter, number> = { active: 0, unconfirmed: 0, ended: 0, all: 0 };
  for (const s of subs) {
    if (!inInbox(s, inbox)) continue;
    counts[groupOf(s)] += 1;
    counts.all += 1;
  }
  return counts;
}

/** The rows of one group in the selected inbox: the Overview's lists, counted like countByGroup. */
export function subsIn(subs: WebSubscription[], group: Group, inbox: string | null): WebSubscription[] {
  return subs.filter((s) => inInbox(s, inbox) && groupOf(s) === group);
}
