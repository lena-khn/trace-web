import { buildActivity, type ActivityItem, type EvidenceRow } from './appLib/lib/activity';
import { supabase } from './supabase';

/**
 * Payments: the phone app's own rules, shared rather than copied. Charges come from get_activity
 * (one row per billing email: extracted facts only, never email text) turned into events by the app's
 * buildActivity (src/lib/activity.ts). Failing and pending payments are the app's Pending/Recurring
 * rows (src/lib/failedPayments.ts): status past_due or pending, which the scan engine decides.
 */

export type { ActivityItem };

type ActivityDbRow = {
  evidence_id: string;
  subscription_id: string;
  name: string;
  logo_url: string | null;
  subscription_price: number | string | null;
  subscription_currency: string | null;
  event: string;
  event_at: string;
  amount_value: string | null;
  amount_currency: string | null;
  next_renewal_date: string | null;
  confidence: number;
};

export function toEvidence(row: ActivityDbRow): EvidenceRow {
  return {
    id: row.evidence_id,
    subscriptionId: row.subscription_id,
    name: row.name,
    logoUrl: row.logo_url,
    subscriptionPrice: row.subscription_price == null ? null : Number(row.subscription_price),
    subscriptionCurrency: row.subscription_currency,
    event: row.event,
    eventAt: row.event_at,
    amount: row.amount_value ? { value: row.amount_value, currency: row.amount_currency } : null,
    nextRenewalDate: row.next_renewal_date,
    confidence: Number(row.confidence),
  };
}

/** The activity feed, as the app's Stats tab builds it. */
export async function fetchActivity(): Promise<ActivityItem[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('get_activity');
  if (error) throw new Error(`activity: ${error.code ?? ''} ${error.message}`);
  return buildActivity(((data ?? []) as ActivityDbRow[]).map(toEvidence));
}

/**
 * Money that left the account: successful payments, renewals that happened, and charges that differ
 * from the last one with no price notice (unexpected). Upcoming renewals are not charges yet.
 */
export function chargesOf(items: ActivityItem[]): ActivityItem[] {
  return items.filter(
    (i) =>
      !i.upcoming &&
      (i.event === 'payment_successful' || i.event === 'subscription_renewed' || i.event === 'unexpected_charge'),
  );
}

/** Why an upcoming charge is shown in red on the Overview. */
export type ChargeFlag = 'auto_renews' | 'unexpected';

/**
 * Flags for one upcoming charge, from evidence only:
 * - auto_renews: its emails state that it renews automatically (auto-renewal status "on");
 * - unexpected: its most recent charge differed from the one before with no price notice in between
 *   (the app's unexpected_charge rule, buildActivity). Nothing until the activity feed has loaded.
 */
export function chargeFlags(
  sub: { id: string; autoRenewal: { status: string } },
  activity: ActivityItem[] | null,
): ChargeFlag[] {
  const flags: ChargeFlag[] = [];
  if (sub.autoRenewal.status === 'on') flags.push('auto_renews');
  // The feed is newest first, so the first charge found is the latest one.
  const latest = activity ? chargesOf(activity).find((item) => item.subscriptionId === sub.id) : undefined;
  if (latest?.event === 'unexpected_charge') flags.push('unexpected');
  return flags;
}

/** Words for the flags, read by screen readers and shown on hover. */
export function chargeFlagText(flags: ChargeFlag[]): string {
  return flags.map((flag) => (flag === 'auto_renews' ? 'Renews automatically' : 'Last charge was unexpected')).join(' · ');
}

/** Failed payment attempts in the feed (each failure email, newest first). */
export function failuresOf(items: ActivityItem[]): ActivityItem[] {
  return items.filter((i) => i.event === 'payment_failed');
}

/** "2026-11" for grouping by month, in the local calendar. */
export function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** One charge from get_bank_charges (migration 20261116110000): the user's own payment_events. */
export type BankCharge = {
  id: string;
  kind: 'succeeded' | 'pending' | 'failed' | 'declined' | 'retry' | 'refund' | 'one_time';
  merchant: string;
  domain: string | null;
  amountRaw: string | null;
  amount: number | null;
  /** Only when the scan resolved it; null when the email was ambiguous ("Rs."). */
  currency: string | null;
  at: string;
  accountId: string | null;
  /** The Home subscription it belongs to, when the engine attached it to one. */
  subscriptionId: string | null;
};

type BankChargeRow = {
  id: string;
  kind: BankCharge['kind'];
  merchant_name: string | null;
  merchant_domain: string | null;
  amount_raw: string | null;
  amount_value: number | string | null;
  currency: string | null;
  event_at: string;
  account_id: string | null;
  home_subscription_id: string | null;
};

export function toBankCharge(r: BankChargeRow): BankCharge {
  return {
    id: r.id,
    kind: r.kind,
    merchant: r.merchant_name?.trim() || 'Unknown merchant',
    domain: r.merchant_domain,
    amountRaw: r.amount_raw,
    amount: r.amount_value == null ? null : Number(r.amount_value),
    currency: r.currency,
    at: r.event_at,
    accountId: r.account_id,
    subscriptionId: r.home_subscription_id,
  };
}

/** Null when the backend doesn't have the function yet (migration not deployed). */
export async function fetchBankCharges(): Promise<BankCharge[] | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('get_bank_charges', { p_limit: 2000 });
  if (error) {
    if (error.code !== 'PGRST202') console.error('[trace] bank charges not loaded', error.code);
    return null;
  }
  return ((data ?? []) as BankChargeRow[]).map(toBankCharge);
}

const FAILED_KINDS = new Set(['failed', 'declined', 'retry']);

/** One merchant's charges, as the Payments page lists them. */
export type MerchantCharges = {
  key: string;
  merchant: string;
  domain: string | null;
  /** Newest first. */
  events: BankCharge[];
  succeeded: BankCharge[];
  failed: BankCharge[];
  /** What happened last: charged, failing (declined/failed), pending, refunded, or a one-time purchase. */
  state: 'charging' | 'failing' | 'pending' | 'refunded' | 'one_time';
  /** Successful charges in two or more different months: it keeps charging. */
  repeats: boolean;
  /** Calendar months with a successful charge. */
  months: number;
  subscriptionId: string | null;
};

export function groupByMerchant(charges: BankCharge[]): MerchantCharges[] {
  const groups = new Map<string, BankCharge[]>();
  for (const c of charges) {
    const key = c.merchant.toLowerCase().replace(/[^a-z0-9]/g, '') || c.merchant;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups.entries()]
    .map(([key, list]) => {
      const events = [...list].sort((a, b) => b.at.localeCompare(a.at));
      const succeeded = events.filter((e) => e.kind === 'succeeded');
      const failed = events.filter((e) => FAILED_KINDS.has(e.kind));
      const latest = events[0]!;
      const state: MerchantCharges['state'] = FAILED_KINDS.has(latest.kind)
        ? 'failing'
        : latest.kind === 'pending'
          ? 'pending'
          : latest.kind === 'refund'
            ? 'refunded'
            : latest.kind === 'one_time'
              ? 'one_time'
              : 'charging';
      const months = new Set(succeeded.map((e) => e.at.slice(0, 7))).size;
      return {
        key,
        merchant: latest.merchant,
        domain: events.find((e) => e.domain)?.domain ?? null,
        events,
        succeeded,
        failed,
        state,
        repeats: months >= 2,
        months,
        subscriptionId: events.find((e) => e.subscriptionId)?.subscriptionId ?? null,
      };
    })
    .sort((a, b) => b.events[0]!.at.localeCompare(a.events[0]!.at));
}
