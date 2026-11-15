import { supabase } from './supabase';

/**
 * Alerts: the same notifications the phone app lists (public.notifications, written by the server's
 * notify function: renewal and trial reminders, payment problems, price changes, cancellations,
 * refunds…). Read and updated under row-level security (the user's own rows; only read, opened and
 * dismissed can change). Same rules as the app's src/lib/notifications.ts, which can't be imported
 * here because it loads the phone's Supabase client.
 */

export type AlertCategory =
  | 'renewals'
  | 'trials'
  | 'charges'
  | 'payment_problems'
  | 'cancellations'
  | 'trace_billing'
  | 'payments'
  | 'price_changes'
  | 'auto_renewal'
  | 'new_subscriptions'
  | 'weekly_summary'
  | 'monthly_summary';

export type AlertPriority = 'critical' | 'high' | 'normal' | 'low';

export type Alert = {
  id: string;
  kind: string;
  category: AlertCategory;
  title: string;
  body: string;
  subscriptionId: string | null;
  eventDate: string | null;
  read: boolean;
  createdAt: string;
  priority: AlertPriority;
  /** Weak evidence: shown for review, never pushed. */
  needsReview: boolean;
  /** The subscription as it is now, when the alert is about one that still exists. */
  current: { status: string; nextRenewal: string | null } | null;
};

/** The app's notification filters, same groups. */
export const ALERT_FILTERS = {
  renewals: { label: 'Renewals', categories: ['renewals', 'trace_billing'] },
  trials: { label: 'Trials', categories: ['trials'] },
  payments: { label: 'Payments', categories: ['payments', 'payment_problems', 'charges'] },
  priceChanges: { label: 'Price changes', categories: ['price_changes'] },
  updates: { label: 'Subscription updates', categories: ['cancellations', 'auto_renewal', 'new_subscriptions'] },
} as const satisfies Record<string, { label: string; categories: readonly AlertCategory[] }>;

export type AlertFilter = 'all' | 'unread' | keyof typeof ALERT_FILTERS;

export function filterAlerts(items: Alert[], filter: AlertFilter): Alert[] {
  if (filter === 'all') return items;
  if (filter === 'unread') return items.filter((a) => !a.read);
  const categories: readonly AlertCategory[] = ALERT_FILTERS[filter].categories;
  return items.filter((a) => categories.includes(a.category));
}

const ABOUT_ENDING =
  /^(cancellation_|subscription_expired|trial_cancelled|trial_expired|auto_renew_off|access_ending)/;

/**
 * A line under an alert that no longer matches its subscription (the app's staleNote): a reminder for
 * one cancelled since, or whose renewal date moved. The alert itself is never rewritten.
 */
export function staleNote(item: Pick<Alert, 'kind' | 'eventDate' | 'current'>, formatDay: (iso: string) => string): string | null {
  const current = item.current;
  if (!current) return null;
  if (current.status === 'cancelled' && !ABOUT_ENDING.test(item.kind))
    return 'This subscription has since been cancelled.';
  if (item.kind === 'renewal_reminder' && item.eventDate) {
    if (current.nextRenewal == null) return 'Its renewal date is no longer known.';
    if (current.nextRenewal !== item.eventDate) return `Its renewal date is now ${formatDay(current.nextRenewal)}.`;
  }
  return null;
}

type Row = {
  id: string;
  kind: string;
  category: string;
  title: string;
  body: string;
  subscription_id: string | null;
  event_date: string | null;
  data: Record<string, unknown> | null;
  read_at: string | null;
  created_at: string;
  priority: string | null;
  subscriptions?: unknown;
};

export function toAlert(row: Row): Alert {
  const joined = (Array.isArray(row.subscriptions) ? row.subscriptions[0] : row.subscriptions) as
    | { status?: unknown; next_renewal?: unknown }
    | null
    | undefined;
  return {
    id: row.id,
    kind: row.kind,
    category: row.category as AlertCategory,
    title: row.title,
    body: row.body,
    subscriptionId: row.subscription_id ?? null,
    eventDate: row.event_date ?? null,
    read: row.read_at != null,
    createdAt: row.created_at,
    priority: (row.priority as AlertPriority | null) ?? 'normal',
    needsReview: row.data?.needsReview === true,
    current:
      joined && typeof joined.status === 'string'
        ? { status: joined.status, nextRenewal: typeof joined.next_renewal === 'string' ? joined.next_renewal : null }
        : null,
  };
}

/**
 * The newest alerts, as the app lists them: not outdated reminders, not ones a later status of the
 * same payment or cancellation replaced, not dismissed ones.
 */
export async function fetchAlerts(limit = 200): Promise<Alert[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('notifications')
    .select(
      'id, kind, category, title, body, subscription_id, event_date, data, read_at, created_at, priority, subscriptions(status, next_renewal)',
    )
    .neq('push_status', 'outdated')
    .is('superseded_by', null)
    .is('dismissed_at', null)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(`alerts: ${error.code ?? ''} ${error.message}`);
  return ((data ?? []) as Row[]).map(toAlert);
}

async function stamp(column: 'read_at' | 'opened_at' | 'dismissed_at', ids: string[] | 'all'): Promise<void> {
  if (!supabase || (ids !== 'all' && ids.length === 0)) return;
  let query = supabase.from('notifications').update({ [column]: new Date().toISOString() }).is(column, null);
  if (ids !== 'all') query = query.in('id', ids);
  const { error } = await query;
  if (error) throw new Error(`alerts ${column}: ${error.code ?? ''}`);
}

export const markAlertsRead = (ids: string[] | 'all') => stamp('read_at', ids);
/** Opened (followed to its subscription) also counts as read. */
export const markAlertsOpened = async (ids: string[]) => {
  await stamp('opened_at', ids);
  await stamp('read_at', ids);
};
/** Removed from the list; kept on the server so it is never sent again. */
export const dismissAlerts = (ids: string[]) => stamp('dismissed_at', ids);
