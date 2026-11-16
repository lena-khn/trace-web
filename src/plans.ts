import type { IconName } from './shared/components/Icon';
import { supabase } from './supabase';

/**
 * The Web App's plans, from the server (plan_prices and plan_limits, migration 20261116090000):
 * prices and what each tier includes are never written into the page. The server enforces them.
 */

export type PlanPrice = {
  id: string;
  period: 'monthly' | 'yearly';
  amountMinor: number;
  currency: string;
  /** Paddle's price id once the Paddle catalog exists; null until then (no Buy now). */
  providerPriceId?: string | null;
};
export type PlanCatalog = {
  /** The Web App's prices (Google Play keeps its own and is not shown here). */
  web: PlanPrice[];
  /** Inboxes per tier; null: unlimited. */
  maxInboxes: { free: number | null; paid: number | null };
  /** Paid features, as the server lists them. */
  paidFeatures: string[];
};

export async function fetchPlanCatalog(): Promise<PlanCatalog | null> {
  if (!supabase) return null;
  const [prices, limits] = await Promise.all([
    supabase.from('plan_prices').select('id, channel, period, amount_minor, currency, provider_price_id'),
    supabase.from('plan_limits').select('tier, max_inboxes, features'),
  ]);
  if (prices.error || limits.error) return null;
  const rows = (limits.data ?? []) as { tier: string; max_inboxes: number | null; features: string[] }[];
  const free = rows.find((r) => r.tier === 'free');
  const paid = rows.find((r) => r.tier === 'paid');
  return {
    web: ((prices.data ?? []) as {
      id: string;
      channel: string;
      period: string;
      amount_minor: number;
      currency: string;
      provider_price_id: string | null;
    }[])
      .filter((p) => p.channel === 'web')
      .map((p): PlanPrice => ({
        id: p.id,
        period: p.period === 'yearly' ? 'yearly' : 'monthly',
        amountMinor: p.amount_minor,
        currency: p.currency,
        providerPriceId: p.provider_price_id,
      })),
    maxInboxes: { free: free?.max_inboxes ?? null, paid: paid?.max_inboxes ?? null },
    paidFeatures: paid?.features ?? [],
  };
}

export type Feature = { label: string; icon: IconName; status: 'live' | 'soon'; note?: string };
export type FeatureGroup = { title: string; items: Feature[] };

/**
 * Each paid feature in words, its group on the Plans page, and whether it works today. Nothing is
 * advertised as working before it works: "soon" shows as Coming.
 */
export const PAID_FEATURES: Record<string, Feature & { group: string }> = {
  renewal_alerts: { label: 'Renewal alerts', icon: 'calendar', status: 'live', group: 'Alerts' },
  trial_alerts: { label: 'Trial-ending alerts', icon: 'sparkle', status: 'live', group: 'Alerts' },
  price_hike_alerts: { label: 'Price increase alerts', icon: 'trendUp', status: 'live', group: 'Alerts' },
  savings_history: { label: 'Complete savings history', icon: 'piggy', status: 'live', group: 'Savings and export' },
  csv_export: { label: 'CSV export', icon: 'arrowRight', status: 'live', group: 'Savings and export' },
  full_cancellation_automation: {
    label: 'Cancellation automation',
    icon: 'close',
    status: 'soon',
    group: 'Cancelling',
    note: 'Only for merchants with a tested workflow; none is ready yet.',
  },
  priority_scripts: { label: 'First access to new cancellation workflows', icon: 'sync', status: 'soon', group: 'Cancelling' },
};

/** Paid's features in their groups, in the server's order. `unlimited_inboxes` is the headline. */
export function paidGroups(features: string[]): FeatureGroup[] {
  const groups: FeatureGroup[] = [];
  for (const key of features) {
    const f = PAID_FEATURES[key];
    if (!f) continue;
    let group = groups.find((g) => g.title === f.group);
    if (!group) groups.push((group = { title: f.group, items: [] }));
    group.items.push(f);
  }
  // What works today first; what is coming last.
  const order = ['Alerts', 'Savings and export', 'Cancelling'];
  return groups.sort((a, b) => order.indexOf(a.title) - order.indexOf(b.title));
}

/** What Free includes, grouped (the brief's Free plan). */
export const FREE_GROUPS: FeatureGroup[] = [
  {
    title: 'Tracking',
    items: [
      { label: 'Your full subscription list', icon: 'check', status: 'live' },
      { label: 'Monthly and yearly spending', icon: 'wallet', status: 'live' },
      { label: 'Upcoming charges and free trials', icon: 'calendar', status: 'live' },
      { label: 'Payments and bank charges', icon: 'tag', status: 'live' },
    ],
  },
  {
    title: 'Help',
    items: [
      { label: 'Alerts for failed payments and cancellations', icon: 'bell', status: 'live' },
      { label: 'Help cancelling: the merchant’s official page', icon: 'arrowRight', status: 'live' },
    ],
  },
];

/** "$10" / "$96" from minor units. */
export function priceText(p: Pick<PlanPrice, 'amountMinor' | 'currency'>): string {
  const amount = p.amountMinor / 100;
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: p.currency,
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  }).format(amount);
}

/** The yearly price's saving against twelve monthly payments, in whole percent; null when none. */
export function yearlySaving(monthly: PlanPrice | undefined, yearly: PlanPrice | undefined): number | null {
  if (!monthly || !yearly || monthly.currency !== yearly.currency) return null;
  const full = monthly.amountMinor * 12;
  const saving = Math.round(((full - yearly.amountMinor) / full) * 100);
  return saving > 0 ? saving : null;
}

/** The headline for an inbox limit: "1" / "Gmail inbox", or "Unlimited" / "Gmail inboxes". */
export function inboxHeadline(max: number | null): { big: string; small: string } {
  if (max == null) return { big: 'Unlimited', small: 'Gmail inboxes' };
  return { big: String(max), small: max === 1 ? 'Gmail inbox' : 'Gmail inboxes' };
}
