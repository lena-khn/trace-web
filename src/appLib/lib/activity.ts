/**
 * Subscription Activity (Stats tab): the one place that turns scan results (subscription_evidence,
 * one row per email) into activity feed events. Free of React Native imports so Deno tests it
 * (supabase/tests/activity.test.ts). Reads extracted facts only, never email content.
 */

/** The activity feed's event types. */
export const ACTIVITY_EVENTS = [
  'trial_started',
  'trial_ending',
  'payment_successful',
  'subscription_renewed',
  'price_changed',
  'payment_failed',
  'upgraded',
  'downgraded',
  'cancellation_scheduled',
  'cancellation_completed',
  'unexpected_charge',
] as const;

export type ActivityEvent = (typeof ACTIVITY_EVENTS)[number];

export type ActivityTab = 'all' | 'paid' | 'cancel' | 'pending';

/** One evidence row as the get_activity database function returns it (facts only, no email text). */
export type EvidenceRow = {
  id: string;
  /** The Home subscription it belongs to. */
  subscriptionId: string;
  name: string;
  logoUrl: string | null;
  /** The subscription's own price, used when the email itself states no amount. */
  subscriptionPrice: number | null;
  subscriptionCurrency: string | null;
  /** The scan engine's event (EventType in supabase/functions/_shared/scan/lexicon/concepts.ts). */
  event: string;
  eventAt: string;
  amount: { value: string; currency: string | null } | null;
  nextRenewalDate: string | null;
  confidence: number;
};

export type ActivityItem = {
  /** Evidence ids merged into this card (several emails about the same event). */
  ids: string[];
  subscriptionId: string;
  name: string;
  logoUrl: string | null;
  event: ActivityEvent;
  /** A renewal or charge that hasn't happened yet. */
  upcoming: boolean;
  amount: number;
  currency: string;
  date: Date;
};

/**
 * Scan engine events → feed events. Events not listed (refunds, pauses, one-time purchases,
 * marketing, unknown, ...) are left out of the feed. Plan changes and charges are resolved below,
 * against the subscription's history.
 */
const EVENT_MAP: Record<string, ActivityEvent | 'plan_change' | 'charge'> = {
  trial_started: 'trial_started',
  trial_ending: 'trial_ending',
  trial_converted: 'charge',
  subscription_confirmation: 'charge',
  payment_succeeded: 'charge',
  renewal_notice: 'subscription_renewed',
  price_changed: 'price_changed',
  payment_failed: 'payment_failed',
  payment_declined: 'payment_failed',
  payment_retry: 'payment_failed',
  plan_changed: 'plan_change',
  cancellation_requested: 'cancellation_scheduled',
  cancellation_confirmed: 'cancellation_completed',
  subscription_expired: 'cancellation_completed',
};

/** Not shown in the feed (marketing, one-off purchases, refunds, events outside the list). */
export const NOT_IN_FEED = 'not_in_feed';

/**
 * One email's feed event label, for labelling and evaluation. Charges count as payment_successful
 * and plan changes as plan_change: unexpected_charge, upgraded and downgraded depend on the
 * subscription's earlier charges, not on the email alone.
 */
export function feedEventOf(event: string): ActivityEvent | 'plan_change' | typeof NOT_IN_FEED {
  const mapped = EVENT_MAP[event];
  if (!mapped) {
    return NOT_IN_FEED;
  }
  return mapped === 'charge' ? 'payment_successful' : mapped;
}

/** Below this the scan wasn't sure enough the email is about this event. */
export const MIN_CONFIDENCE = 0.5;

function dayKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

/** Amount and currency from the email, else the subscription's own price; null when neither. */
function amountOf(row: EvidenceRow): { amount: number; currency: string } | null {
  const value = row.amount ? Number(row.amount.value) : NaN;
  if (row.amount && Number.isFinite(value) && row.amount.currency) {
    return { amount: value, currency: row.amount.currency };
  }
  if (row.subscriptionPrice != null && row.subscriptionCurrency) {
    return { amount: row.subscriptionPrice, currency: row.subscriptionCurrency };
  }
  return null;
}

/**
 * Builds the feed: maps each evidence row to an event, leaves out unknown and low-confidence rows
 * (no subscription, amount, currency or date, or the scan wasn't sure), works out upgrades,
 * downgrades and unexpected charges from each subscription's history, merges several emails about
 * the same event on the same day into one card, and sorts newest first.
 */
export function buildActivity(rows: EvidenceRow[], now: Date = new Date()): ActivityItem[] {
  // Oldest first, so each subscription's history is known when a row is read.
  const ordered = [...rows].sort((a, b) => Date.parse(a.eventAt) - Date.parse(b.eventAt));
  const lastCharge = new Map<string, number>();
  const priceNoticeSince = new Set<string>();
  const items: ActivityItem[] = [];

  for (const row of ordered) {
    const mapped = EVENT_MAP[row.event];
    const eventAt = new Date(row.eventAt);
    const money = amountOf(row);
    if (
      !mapped ||
      !row.subscriptionId ||
      !money ||
      Number.isNaN(eventAt.getTime()) ||
      row.confidence < MIN_CONFIDENCE
    ) {
      continue;
    }

    let event: ActivityEvent;
    let upcoming = false;
    let date = eventAt;
    const previous = lastCharge.get(row.subscriptionId);

    if (mapped === 'charge') {
      // A charge that differs from the last one with no price-change notice in between.
      event =
        previous != null && previous !== money.amount && !priceNoticeSince.has(row.subscriptionId)
          ? 'unexpected_charge'
          : 'payment_successful';
      lastCharge.set(row.subscriptionId, money.amount);
      priceNoticeSince.delete(row.subscriptionId);
    } else if (mapped === 'plan_change') {
      // Direction only when both prices are known; otherwise it isn't shown.
      if (previous == null || previous === money.amount) {
        continue;
      }
      event = money.amount > previous ? 'upgraded' : 'downgraded';
    } else {
      event = mapped;
      if (event === 'price_changed') {
        priceNoticeSince.add(row.subscriptionId);
      }
      if (event === 'subscription_renewed' && row.nextRenewalDate) {
        const renews = new Date(`${row.nextRenewalDate}T00:00:00`);
        if (!Number.isNaN(renews.getTime()) && renews.getTime() > now.getTime()) {
          upcoming = true;
          date = renews;
        }
      }
    }

    items.push({
      ids: [row.id],
      subscriptionId: row.subscriptionId,
      name: row.name,
      logoUrl: row.logoUrl,
      event,
      upcoming,
      amount: money.amount,
      currency: money.currency,
      date,
    });
  }

  // Merge several emails about the same event on the same day (a receipt and a renewal notice).
  const merged = new Map<string, ActivityItem>();
  for (const item of items) {
    const sameDay = `${item.subscriptionId}|${dayKey(item.date)}`;
    const paidPair = item.event === 'payment_successful' || item.event === 'subscription_renewed';
    const key = `${sameDay}|${paidPair && !item.upcoming ? 'paid' : item.event}`;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, item);
      continue;
    }
    existing.ids.push(...item.ids);
    // The receipt (a payment) describes it better than the renewal notice.
    if (item.event === 'payment_successful') {
      existing.event = 'payment_successful';
    }
  }

  return [...merged.values()].sort(
    (a, b) => b.date.getTime() - a.date.getTime() || a.name.localeCompare(b.name),
  );
}

/** The tabs an event shows in (All always); an event can be in more than one. */
export function tabsOf(item: Pick<ActivityItem, 'event' | 'upcoming'>): ActivityTab[] {
  const tabs: ActivityTab[] = ['all'];
  if (
    item.event === 'payment_successful' ||
    (item.event === 'subscription_renewed' && !item.upcoming)
  ) {
    tabs.push('paid');
  }
  if (item.event === 'cancellation_scheduled' || item.event === 'cancellation_completed') {
    tabs.push('cancel');
  }
  if (
    item.event === 'cancellation_scheduled' ||
    item.event === 'payment_failed' ||
    item.event === 'trial_ending' ||
    item.upcoming
  ) {
    tabs.push('pending');
  }
  return tabs;
}

/** The selected tab, then the search text (by subscription name). */
export function filterActivity(items: ActivityItem[], tab: ActivityTab, search: string) {
  const query = search.trim().toLowerCase();
  return items.filter(
    (item) => tabsOf(item).includes(tab) && (!query || item.name.toLowerCase().includes(query)),
  );
}

/** Status line text for each event (the design's wording where it has one). */
export const ACTIVITY_LABELS: Record<ActivityEvent, string> = {
  trial_started: 'Trial started',
  trial_ending: 'Trial ending',
  payment_successful: 'Payment successful',
  subscription_renewed: 'Subscription renewed',
  price_changed: 'Price changed',
  payment_failed: 'Payment failed',
  upgraded: 'Upgraded',
  downgraded: 'Downgraded',
  cancellation_scheduled: 'Cancellation Scheduled',
  cancellation_completed: 'Cancellation Completed',
  unexpected_charge: 'Unexpected charge',
};

/** An upcoming renewal says so instead of "renewed". */
export function activityLabel(item: Pick<ActivityItem, 'event' | 'upcoming'>) {
  return item.upcoming ? 'Renewal upcoming' : ACTIVITY_LABELS[item.event];
}

export const EMPTY_STATES: Record<ActivityTab, string> = {
  all: 'No activity yet',
  paid: 'No paid activity yet',
  cancel: 'No cancellations yet',
  pending: 'Nothing pending',
};
