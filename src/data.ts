import { isInactive, toSubscription } from './shared/api/data';
import { localToday } from './shared/lib/date';
import type { Subscription } from './shared/types';
import type { FailureReason } from './appLib/lib/failedPayments';
import { MISSING_FUNCTION, supabase } from './supabase';

// Web-only reads. Everything else comes from the extension's api/ (the same queries the phone app
// makes), under the same row-level security. Nothing here writes.

type SubscriptionRow = Parameters<typeof toSubscription>[0] & {
  logo_url?: string | null;
  detected_subscription_id?: string | null;
  past_due_retrying?: boolean | null;
  last_failed_at?: string | null;
  next_retry_at?: string | null;
  failure_reason?: FailureReason | null;
  /** Free plan: the server held back this row's upcoming date (get_my_subscriptions). */
  date_hidden?: boolean | null;
};

/** A Home row, plus whether the user still has it (the app's hasAccess) and its logo. */
export type WebSubscription = Subscription & {
  ended: boolean;
  /** The saved logo, or the provider's site icon (as the phone app); null shows the letter. */
  logoUrl: string | null;
  /** The phone app's failing-payment fields (src/lib/failedPayments.ts), from the scan engine. */
  status: string;
  pastDueRetrying: boolean;
  lastFailedAt: Date | null;
  nextRetryAt: Date | null;
  failureReason: FailureReason | null;
  /** The scan result behind it (review_subscription acts on it); null for one added by hand. */
  detectedId: string | null;
  /** Free plan: its next charge date is known but only Pro shows it (never "no date found"). */
  dateHidden: boolean;
};

/** A calendar date (YYYY-MM-DD…) as local midnight, as the app's toDay. */
function toDay(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The phone app's rule (src/lib/logos.ts): the site icon of the domain the scan found. */
export function logoUrlForDomain(domain: string): string {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`;
}

/**
 * Logo per scan result id, from the merchant's domain. Store-billed results (Google Play, App
 * Store) are left out: their domain is the store's, not the app's. Never throws.
 */
async function fetchMerchantLogos(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data, error } = await supabase
    .from('detected_subscriptions')
    .select('id, merchant:merchants(domain, via)')
    .returns<{ id: string; merchant: { domain: string | null; via: string | null } | null }[]>();
  if (error || !data) return {};
  const logos: Record<string, string> = {};
  for (const row of data) {
    const domain = row.merchant?.domain?.trim();
    if (domain && !row.merchant?.via) logos[row.id] = logoUrlForDomain(domain);
  }
  return logos;
}

/**
 * Every Home row the user has, active or not: the full list. The dashboard decides what counts;
 * the totals still come from the server (get_totals_for), never from adding these up.
 */
export async function fetchAllSubscriptions(): Promise<WebSubscription[]> {
  if (!supabase) throw new Error('not_configured');
  const [rows, logos] = await Promise.all([fetchSubscriptionRows(), fetchMerchantLogos()]);
  const data = rows;
  const today = localToday();
  return data.map((row) => ({
    ...toSubscription(row),
    ended: isInactive(row, today),
    logoUrl:
      row.logo_url ??
      (row.detected_subscription_id ? (logos[row.detected_subscription_id] ?? null) : null),
    status: row.status,
    pastDueRetrying: row.past_due_retrying === true,
    lastFailedAt: toDay(row.last_failed_at),
    nextRetryAt: toDay(row.next_retry_at),
    failureReason: row.failure_reason ?? null,
    detectedId: row.detected_subscription_id ?? null,
    dateHidden: row.date_hidden === true,
  }));
}

/**
 * The Home rows through get_my_subscriptions (20261118090000: on Free, upcoming dates other than the
 * soonest stay on the server). Before that migration is live, the table as before.
 */
async function fetchSubscriptionRows(): Promise<SubscriptionRow[]> {
  if (!supabase) throw new Error('not_configured');
  const gated = await supabase.rpc('get_my_subscriptions');
  if (!gated.error) return Array.isArray(gated.data) ? (gated.data as SubscriptionRow[]) : [];
  if (gated.error.code !== MISSING_FUNCTION) throw new Error(`subscriptions: ${gated.error.code ?? ''} ${gated.error.message}`);
  const { data, error } = await supabase.from('subscriptions').select('*').returns<SubscriptionRow[]>();
  if (error) throw new Error(`subscriptions: ${error.code ?? ''} ${error.message}`);
  return data;
}

/** Whole days from `today` to an ISO date (negative when past), calendar dates only. */
export function daysUntil(iso: string, today: string): number {
  const at = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`);
  return Math.round((at(iso) - at(today)) / 86_400_000);
}

/** "today", "tomorrow", "in 5 days", "3 days ago". */
export function daysText(days: number): string {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

/** What the signed-in user's plan allows (get_my_plan, 20261116090000). The server enforces it. */
export type MyPlan = {
  tier: 'free' | 'paid';
  /** Where the plan comes from: 'test_override', 'google_play', or null on Free. */
  source: string | null;
  /** Null: unlimited. */
  maxInboxes: number | null;
  activeInboxes: number;
  /** Inboxes over the plan's limit, kept (data intact) but not read. */
  heldInboxIds: string[];
  features: string[];
};

export function toPlan(raw: unknown): MyPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    tier: r.tier === 'paid' ? 'paid' : 'free',
    source: typeof r.source === 'string' ? r.source : null,
    maxInboxes: typeof r.max_inboxes === 'number' ? r.max_inboxes : null,
    activeInboxes: Number(r.active_inboxes ?? 0),
    heldInboxIds: Array.isArray(r.held_inbox_ids) ? r.held_inbox_ids.map(String) : [],
    features: Array.isArray(r.features) ? r.features.map(String) : [],
  };
}

export async function fetchMyPlan(): Promise<MyPlan | null> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase.rpc('get_my_plan');
  if (error) {
    if (error.code !== MISSING_FUNCTION) console.error('[trace] plan not loaded', error.code);
    return null;
  }
  return toPlan(data);
}

/** "Free plan", "Pro plan", or "Pro plan · test access" (never presented as a purchase). */
export function planLabel(plan: MyPlan | null): string | null {
  if (!plan) return null;
  if (plan.tier === 'free') return 'Free plan';
  return plan.source === 'test_override' ? 'Pro plan · test access' : 'Pro plan';
}
