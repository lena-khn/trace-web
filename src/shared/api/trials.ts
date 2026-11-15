import type { AutoRenewalStatus, BillingInterval, Money } from '../types';
import { localToday } from '../lib/date';
import { supabase } from './supabase';

// Free trials, with the same rule as the app (src/lib/trials.ts trialState, src/hooks/useTrials.ts):
// a scan result with trial evidence whose class is trial, confirmed or likely (never "possible"),
// active only while its stated end date hasn't passed and nothing converted, cancelled or ended it.
// No end date: not shown as active (no countdown is ever invented).

export type TrialStatus = 'active' | 'ending_soon' | 'converted' | 'cancelled' | 'expired' | 'unknown';
export type TrialEvent = { event: string; at: string };

export type Trial = {
  id: string;
  name: string;
  plan: string | null;
  account: string | null;
  /** The inbox(es) it was found in, for the inbox filter. */
  accountIds: string[];
  endDate: string | null;
  startDate: string | null;
  daysLeft: number | null;
  status: TrialStatus;
  autoRenewal: AutoRenewalStatus;
  /** The price after the trial, only as a trial email states it (amount and currency). */
  afterTrial: { price: Money; interval: BillingInterval | null } | null;
};

const TRIAL_EVENTS = new Set(['trial_started', 'trial_ending', 'trial_extended', 'trial_converted']);
// A renewal reminder says a charge is coming, not that one happened.
const CONVERSION_EVENTS = new Set(['trial_converted', 'payment_succeeded']);
const ENDING_SOON_DAYS = 3;

/** YYYY-MM-DD of a moment in the browser's time zone. */
function dayOf(iso: string): string {
  return localToday(new Date(iso));
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The app's trialState, unchanged. */
export function trialState(
  endDate: string | null,
  events: TrialEvent[],
  today: string = localToday(),
): { status: TrialStatus; daysLeft: number | null; startDate: string | null } {
  const sorted = [...events].sort((a, b) => a.at.localeCompare(b.at));
  const started = sorted.find((e) => e.event === 'trial_started');
  const firstTrial = sorted.find((e) => TRIAL_EVENTS.has(e.event));
  const startDate = started ? dayOf(started.at) : null;
  const since = (started ?? firstTrial)?.at ?? null;
  const after = (e: TrialEvent) => since == null || e.at >= since;
  const converted = sorted.find(
    (e) => e.event === 'trial_converted' || (CONVERSION_EVENTS.has(e.event) && since != null && e.at > since),
  );
  const cancelled = sorted.find((e) => e.event === 'cancellation_confirmed' && after(e));
  const daysLeft = endDate ? daysBetween(today, endDate) : null;

  if (converted && (!cancelled || converted.at > cancelled.at)) return { status: 'converted', daysLeft, startDate };
  if (cancelled) return { status: 'cancelled', daysLeft, startDate };
  if (sorted.some((e) => e.event === 'subscription_expired' && after(e))) return { status: 'expired', daysLeft, startDate };
  if (daysLeft == null) return { status: 'unknown', daysLeft, startDate };
  if (daysLeft < 0) return { status: 'expired', daysLeft, startDate };
  return { status: daysLeft <= ENDING_SOON_DAYS ? 'ending_soon' : 'active', daysLeft, startDate };
}

// Currency statuses that mean the email states the currency (scan/currency.ts STATED_STATUSES).
// "ambiguous" (Rs: PKR, INR, NPR…) and "region_resolved" (a guess from the domain) are not shown.
const STATED_CURRENCY = new Set(['explicit_code', 'symbol_resolved', 'document_resolved', 'context_resolved']);
const INTERVALS: Record<string, BillingInterval> = { P1W: 'week', P1M: 'month', P3M: 'quarter', P1Y: 'year' };

type EvidenceFacts = {
  amount?: { value?: string | number | null; currency?: string | null; currencyStatus?: string | null } | null;
  interval?: string | null;
} | null;

/**
 * What the trial costs once it ends, from the most recent trial email that states an amount above
 * zero with its currency. Nothing is taken from receipts or other emails, and nothing is guessed.
 */
export function afterTrialPrice(evidence: { event: string; event_at: string; facts?: EvidenceFacts }[]): Trial['afterTrial'] {
  const stated = evidence
    .filter((e) => e.event === 'trial_started' || e.event === 'trial_ending' || e.event === 'trial_extended')
    .sort((a, b) => b.event_at.localeCompare(a.event_at))
    .find((e) => {
      const a = e.facts?.amount;
      const value = Number(a?.value);
      return !!a?.currency && STATED_CURRENCY.has(a.currencyStatus ?? '') && Number.isFinite(value) && value > 0;
    });
  if (!stated) return null;
  const a = stated.facts!.amount!;
  return { price: { amount: Number(a.value), currency: a.currency! }, interval: INTERVALS[stated.facts?.interval ?? ''] ?? null };
}

type Row = {
  id: string;
  name: string;
  plan_name: string | null;
  source_account_id?: string | null;
  trial_end_date: string | null;
  auto_renewal_status: AutoRenewalStatus | null;
  gmail_accounts: { email: string } | null;
  subscription_evidence: { event: string; event_at: string; facts?: EvidenceFacts }[];
};

export function toTrial(row: Row, today: string = localToday()): Trial | null {
  const events = row.subscription_evidence.map((e) => ({ event: e.event, at: e.event_at }));
  if (!events.some((e) => TRIAL_EVENTS.has(e.event))) return null;
  const state = trialState(row.trial_end_date, events, today);
  return {
    id: row.id,
    name: row.name,
    plan: row.plan_name,
    account: row.gmail_accounts?.email ?? null,
    accountIds: row.source_account_id ? [row.source_account_id] : [],
    endDate: row.trial_end_date,
    startDate: state.startDate,
    daysLeft: state.daysLeft,
    status: state.status,
    autoRenewal: row.auto_renewal_status ?? 'unknown',
    afterTrial: afterTrialPrice(row.subscription_evidence),
  };
}

/**
 * Trials running now, nearest end first. The same trial read from two inboxes (same name and end
 * date) is shown once.
 */
export function activeTrials(trials: Trial[]): Trial[] {
  const seen = new Map<string, Trial>();
  const out: Trial[] = [];
  for (const t of trials
    .filter((x) => x.status === 'active' || x.status === 'ending_soon')
    .sort((a, b) => (a.endDate ?? '').localeCompare(b.endDate ?? ''))) {
    const key = `${t.name.trim().toLowerCase()}|${t.endDate}`;
    const first = seen.get(key);
    if (first) {
      // Shown once, under every inbox it came from.
      first.accountIds = [...new Set([...first.accountIds, ...t.accountIds])];
      continue;
    }
    const copy = { ...t, accountIds: [...t.accountIds] };
    seen.set(key, copy);
    out.push(copy);
  }
  return out;
}

export async function fetchActiveTrials(): Promise<Trial[]> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase
    .from('detected_subscriptions')
    .select('id, name, plan_name, source_account_id, trial_end_date, auto_renewal_status, gmail_accounts(email), subscription_evidence(event, event_at, facts)')
    .in('evidence_class', ['trial', 'confirmed', 'likely'])
    .returns<Row[]>();
  if (error) throw new Error(`trials: ${error.code ?? ''} ${error.message}`);
  const today = localToday();
  return activeTrials((data ?? []).map((row) => toTrial(row, today)).filter((t): t is Trial => t !== null));
}
