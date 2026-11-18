import { MISSING_FUNCTION, supabase } from './supabase';

/**
 * Subscription discovery (migration 20261119120000): monthly and yearly counts and spending, the
 * yearly plans users forget, and the one-time summary after the first full scan. Everything comes
 * from get_discovery_summary(): the server counts only verified, running subscriptions, converts at
 * the stored rates (a currency with no rate is left out of every sum and counted), and on Free sends
 * only the first upcoming yearly renewal in full: the others arrive as a count and a total, so this
 * page can't reveal them.
 */

export type RenewalBasis = 'stated' | 'estimated' | 'user';

export type YearlyRow = {
  id: string;
  name: string;
  logoUrl: string | null;
  /** As charged, a year's price. */
  price: number;
  currency: string;
  /** In the summary's currency; null when no rate. */
  converted: number | null;
  lastPayment: string | null;
  nextRenewal: string | null;
  basis: RenewalBasis | null;
  daysUntil: number | null;
  status: string;
};

export type Discovery = {
  tier: 'free' | 'paid';
  /** The currency every amount below is in (the profile's). */
  currency: string;
  today: string;
  /** A first full scan has finished on a connected inbox. */
  ready: boolean;
  /** Show the one-time summary now (ready, and not shown on any device before). */
  showMoment: boolean;
  monthly: { count: number; amount: number; unconverted: number };
  yearly: { count: number; amount: number; monthlyEquivalent: number; unconverted: number };
  other: { count: number; monthlyAmount: number };
  total: { count: number; monthly: number; annual: number; unconverted: number };
  upcomingYearly: { windowDays: number; count: number; amount: number };
  renewingSoon: { windowDays: number; count: number };
  needsReview: number;
  forgottenYearly: {
    rows: YearlyRow[];
    totalCount: number;
    /** Free: yearly plans the server keeps back (never their names, prices or dates). */
    hiddenCount: number;
    /** Their yearly total; null when any has no rate. */
    hiddenAmount: number | null;
  };
};

const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const numOrNull = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const int = (v: unknown): number => Math.max(0, Math.trunc(Number(v) || 0));
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const basisOf = (v: unknown): RenewalBasis | null => (v === 'stated' || v === 'estimated' || v === 'user' ? v : null);

export function toDiscovery(raw: unknown): Discovery | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const m = obj(r.monthly);
  const y = obj(r.yearly);
  const o = obj(r.other);
  const t = obj(r.total);
  const uy = obj(r.upcoming_yearly);
  const soon = obj(r.renewing_soon);
  const fy = obj(r.forgotten_yearly);
  const rows = (Array.isArray(fy.rows) ? fy.rows : [])
    .map((row): YearlyRow | null => {
      const x = obj(row);
      const id = str(x.id);
      const currency = str(x.currency);
      if (!id || !currency || numOrNull(x.price) == null) return null;
      return {
        id,
        name: str(x.name) ?? 'Unknown provider',
        logoUrl: str(x.logo_url),
        price: num(x.price),
        currency,
        converted: numOrNull(x.converted),
        lastPayment: str(x.last_payment)?.slice(0, 10) ?? null,
        nextRenewal: str(x.next_renewal)?.slice(0, 10) ?? null,
        basis: basisOf(x.basis),
        daysUntil: x.days_until == null ? null : Math.trunc(Number(x.days_until)),
        status: str(x.status) ?? 'active',
      };
    })
    .filter((row): row is YearlyRow => row !== null);
  return {
    tier: r.tier === 'paid' ? 'paid' : 'free',
    currency: str(r.currency) ?? 'USD',
    today: str(r.today) ?? '',
    ready: r.ready === true,
    showMoment: r.show_moment === true,
    monthly: { count: int(m.count), amount: num(m.amount), unconverted: int(m.unconverted) },
    yearly: { count: int(y.count), amount: num(y.amount), monthlyEquivalent: num(y.monthly_equivalent), unconverted: int(y.unconverted) },
    other: { count: int(o.count), monthlyAmount: num(o.monthly_amount) },
    total: { count: int(t.count), monthly: num(t.monthly), annual: num(t.annual), unconverted: int(t.unconverted) },
    upcomingYearly: { windowDays: int(uy.window_days) || 60, count: int(uy.count), amount: num(uy.amount) },
    renewingSoon: { windowDays: int(soon.window_days) || 30, count: int(soon.count) },
    needsReview: int(r.needs_review),
    forgottenYearly: {
      rows,
      totalCount: int(fy.total_count),
      hiddenCount: int(fy.hidden_count),
      hiddenAmount: numOrNull(fy.hidden_amount),
    },
  };
}

/** The summary; null before the migration is live (the page then shows none of it). */
export async function fetchDiscovery(): Promise<Discovery | null> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase.rpc('get_discovery_summary');
  if (error) {
    if (error.code !== MISSING_FUNCTION) console.error('[trace] discovery not loaded', error.code);
    return null;
  }
  return toDiscovery(data);
}

/** The one-time summary was shown: recorded on the account, so no device shows it again. */
export async function markDiscoverySeen(): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.rpc('mark_discovery_seen');
  if (error) console.warn('[trace] discovery seen not saved', error.code);
}

// Shown at most once per tab even before the server's answer comes back, and other popups (the
// daily Pro prompt) wait while it is pending or open.
let momentDone = false;

export function momentPending(d: Discovery | null | undefined): boolean {
  return !!d?.showMoment && !momentDone;
}

export function finishMoment(): void {
  momentDone = true;
}

/** The paid features the moment may name: only ones that work today and that Pro includes. */
export const MOMENT_FEATURES: { key: string; label: string }[] = [
  { key: 'renewal_alerts', label: 'Reminders 7, 3 and 1 day before every renewal, yearly ones included' },
  { key: 'price_hike_alerts', label: 'Alerts when a price goes up' },
  { key: 'savings_history', label: 'Your complete savings history' },
  { key: 'unlimited_inboxes', label: 'Every Gmail inbox, not just one' },
];

export function momentFeatures(paidFeatures: string[]): string[] {
  return MOMENT_FEATURES.filter((f) => paidFeatures.includes(f.key)).map((f) => f.label);
}
