import type {
  AccountStatus,
  BillingInterval,
  GmailAccount,
  SpendingSummary,
  Subscription,
  Verification,
  AutoRenewalStatus,
} from '../types';
import { convert, type Rates } from '../lib/money';
import { localToday } from '../lib/date';
import { MISSING_FUNCTION, supabase } from './supabase';

// Reads the same tables and functions as the app (src/lib in the repository root), under the
// same row-level security. Nothing here writes.

type AccountRow = {
  id: string;
  email: string;
  status: AccountStatus;
  last_synced_at: string | null;
  disconnected_at?: string | null;
  job_status?: string | null;
  label?: string | null;
  emails_processed?: number | null;
  pending_emails?: number | null;
  full_scan_completed_at?: string | null;
  backfill_completed_at?: string | null;
};

export function toAccount(row: AccountRow): GmailAccount {
  return {
    id: row.id,
    email: row.email,
    status: row.status,
    scanning: row.job_status === 'queued' || row.job_status === 'running',
    lastSyncedAt: row.last_synced_at,
    label: row.label ?? null,
    emailsProcessed: row.emails_processed ?? null,
    pendingEmails: row.pending_emails ?? null,
    firstScanDone: row.full_scan_completed_at != null,
    olderScanDone: row.backfill_completed_at != null,
  };
}

/**
 * The one Gmail inbox this extension shows: the one the user chose for it, else their first linked
 * inbox that isn't held by the plan (get_extension_inbox, migration 20261116090000). Null: none.
 */
export async function fetchExtensionInbox(): Promise<string | null> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase.rpc('get_extension_inbox');
  if (error) throw new Error(`extension inbox: ${error.code ?? ''} ${error.message}`);
  const row = ((data ?? []) as { account_id: string }[])[0];
  return row?.account_id ?? null;
}

export type ExtensionScope = {
  /** The inbox shown (zero or one). */
  accounts: GmailAccount[];
  /**
   * What totals and lists are limited to: that inbox, or null when it is the user's only inbox (then
   * subscriptions they added by hand count too, exactly as in the app).
   */
  inbox: string | null;
  /** The user's other linked inboxes, shown only in the Web App. */
  otherInboxes: number;
};

/** The extension holds one Gmail account per Trace login, whatever the plan. */
export function extensionScope(all: GmailAccount[], chosen: string | null): ExtensionScope {
  const shown = all.filter((a) => a.id === chosen);
  const otherInboxes = all.length - shown.length;
  return { accounts: shown, inbox: shown.length > 0 && otherInboxes > 0 ? chosen : null, otherInboxes };
}

/** Connected inboxes, oldest first. Disconnected ones are left out, as in the app. */
export async function fetchAccounts(): Promise<GmailAccount[]> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase.rpc('get_email_accounts');
  let rows: AccountRow[];
  if (!error) {
    rows = (data ?? []) as AccountRow[];
  } else if (error.code === MISSING_FUNCTION) {
    const list = await supabase
      .from('gmail_accounts')
      .select('id, email, status, last_synced_at')
      .order('connected_at', { ascending: true });
    if (list.error) throw new Error('accounts');
    rows = list.data as AccountRow[];
  } else {
    throw new Error(`accounts: ${error.code ?? ''} ${error.message}`);
  }
  return rows.filter((r) => r.status !== 'disconnected' && !r.disconnected_at).map(toAccount);
}

type TotalsRow = {
  currency: string | null;
  spending: number | string;
  upcoming: number | string;
  unconverted_count: number;
  unverified_count?: number;
};

export function toSummary(row: TotalsRow | undefined): SpendingSummary | null {
  if (!row?.currency) return null;
  return {
    monthly: { amount: Number(row.spending), currency: row.currency },
    upcoming30: { amount: Number(row.upcoming), currency: row.currency },
    unconvertedCount: row.unconverted_count,
    unverifiedCount: row.unverified_count ?? null,
  };
}

/**
 * The app's Home total per month: every connected inbox and hand-added subscriptions, or only what
 * one inbox found (each subscription counted once, as in the app's inbox filter). Pass the connected
 * inboxes' ids so subscriptions found only by a disconnected inbox are left out; without them the
 * total covers every inbox the account ever had.
 */
export async function fetchSpending(
  inboxId: string | null = null,
  connectedIds?: string[],
): Promise<SpendingSummary | null> {
  if (!supabase) throw new Error('not_configured');
  const scope = inboxId
    ? { p_account_ids: [inboxId], p_manual: false }
    : connectedIds
      ? { p_account_ids: connectedIds, p_manual: true }
      : { p_account_ids: null, p_manual: null };
  const [monthly, yearly] = await Promise.all([
    supabase.rpc('get_totals_for', { p_period: 'monthly', ...scope }),
    supabase.rpc('get_totals_for', { p_period: 'yearly', ...scope }),
  ]);
  if (monthly.error) {
    if (monthly.error.code === MISSING_FUNCTION) return null;
    throw new Error(`totals: ${monthly.error.code ?? ''} ${monthly.error.message}`);
  }
  const summary = toSummary(((monthly.data ?? []) as TotalsRow[])[0]);
  const year = yearly.error ? undefined : ((yearly.data ?? []) as TotalsRow[])[0];
  return summary && year?.currency
    ? { ...summary, yearly: { amount: Number(year.spending), currency: year.currency } }
    : summary;
}

type SubscriptionRow = {
  id: string;
  account_email: string | null;
  name: string;
  plan: string | null;
  // Scan rows may lack price (20261107090000), currency (20261106200000) or period (20261107220000).
  price: number | string | null;
  currency: string | null;
  amount_text?: string | null;
  period: 'weekly' | 'monthly' | 'quarterly' | 'yearly' | null;
  status: 'active' | 'pending' | 'past_due' | 'paused' | 'cancelling' | 'cancelled' | 'unknown';
  next_renewal: string | null;
  /** 20261119120000; absent on an older backend. */
  next_renewal_basis?: 'stated' | 'estimated' | 'user' | null;
  source: 'scan' | 'manual';
  cancel_expected_by?: string | null;
  confidence_level?: 'high' | 'medium' | 'low' | null;
  user_confirmed?: boolean | null;
  /** 20261114130000; absent on an older backend. */
  verification_state?: 'verified' | 'needs_review' | 'status_unknown' | null;
  verification_reasons?: string[] | null;
  verification_basis?: 'automatic' | 'user_confirmed' | 'user_added' | null;
  auto_renewal_status?: AutoRenewalStatus | null;
  auto_renewal_last_verified_at?: string | null;
};

/** The backend's verification state, or the older rule when the backend doesn't have it yet. */
export function verificationOf(row: SubscriptionRow): Verification {
  if (row.verification_state) {
    return {
      state: row.verification_state,
      reasons: row.verification_reasons ?? [],
      byUser:
        row.verification_basis === 'user_confirmed' || row.verification_basis === 'user_added',
    };
  }
  if (row.status === 'unknown')
    return { state: 'status_unknown', reasons: ['status_unknown'], byUser: false };
  const trusted =
    row.source === 'manual' || row.user_confirmed === true || row.confidence_level === 'high';
  return {
    state: trusted ? 'verified' : 'needs_review',
    reasons: [],
    byUser: row.source === 'manual' || row.user_confirmed === true,
  };
}

const intervals: Record<NonNullable<SubscriptionRow['period']>, BillingInterval> = {
  weekly: 'week',
  monthly: 'month',
  quarterly: 'quarter',
  yearly: 'year',
};

/**
 * Not a subscription the user still has (the app's hasAccess, src/lib/subscriptions.ts): only
 * active, past due (a failing renewal is still theirs while the provider retries) and cancelling
 * with access not yet ended count. Cancelled, paused, pending and unknown-status rows are left out.
 */
export function isInactive(row: SubscriptionRow, today: string): boolean {
  if (row.status === 'active' || row.status === 'past_due') return false;
  if (row.status !== 'cancelling') return true;
  return !!row.cancel_expected_by && row.cancel_expected_by < today;
}

export function toSubscription(row: SubscriptionRow): Subscription {
  return {
    id: row.id,
    provider: row.name || 'Unknown provider',
    // Some scan rows repeat the provider as the plan ("X X"); that adds nothing.
    plan:
      row.plan && row.plan.trim().toLowerCase() !== (row.name ?? '').trim().toLowerCase()
        ? row.plan
        : null,
    price: row.price == null ? null : { amount: Number(row.price), currency: row.currency ?? null },
    amountText: row.amount_text ?? null,
    interval: row.period ? (intervals[row.period] ?? null) : null,
    nextRenewal: row.next_renewal,
    renewalBasis: row.next_renewal ? (row.next_renewal_basis ?? null) : null,
    account: row.account_email ?? '',
    manual: row.source === 'manual',
    lifecycle: row.status,
    verification: verificationOf(row),
    autoRenewal: {
      status: row.auto_renewal_status ?? 'unknown',
      verifiedAt: row.auto_renewal_last_verified_at ?? null,
    },
  };
}

/**
 * Upcoming renewals first (soonest first). A date already past is not an upcoming renewal: those
 * come next (most recent first), then rows with no date, by name.
 */
export function bySoonest(today: string) {
  const rank = (s: Subscription) => (!s.nextRenewal ? 2 : s.nextRenewal >= today ? 0 : 1);
  return (a: Subscription, b: Subscription): number => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (ra === 0) return a.nextRenewal!.localeCompare(b.nextRenewal!);
    if (ra === 1) return b.nextRenewal!.localeCompare(a.nextRenewal!);
    return a.provider.localeCompare(b.provider);
  };
}

/** Exchange rates (units per US dollar), the day they were published, when saved, and the source. */
export async function fetchRates(): Promise<Rates | null> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase
    .from('exchange_rates')
    .select('currency, per_usd, rate_date, fetched_at, source');
  if (error) {
    // Without fresh rates the last saved ones are used (their date is shown); with none, every amount
    // stays in its own currency. Nothing is guessed.
    console.error('[trace] rates not loaded', error.code);
    return await cachedRates();
  }
  const rows = (data ?? []) as {
    currency: string;
    per_usd: number | string;
    rate_date: string;
    fetched_at?: string | null;
    source?: string | null;
  }[];
  const perUsd: Record<string, number> = {};
  let rateDate: string | null = null;
  let fetchedAt: string | null = null;
  let source: string | null = null;
  for (const r of rows) {
    perUsd[r.currency] = Number(r.per_usd);
    if (!rateDate || r.rate_date > rateDate) rateDate = r.rate_date;
    if (r.fetched_at && (!fetchedAt || r.fetched_at > fetchedAt)) {
      fetchedAt = r.fetched_at;
      source = r.source ?? null;
    }
  }
  const rates = { perUsd, rateDate, fetchedAt, source };
  await saveRates(rates);
  return rates;
}

const RATES_KEY = 'trace.rates';

/**
 * The exchange rates saved by the last successful load (this device only): the extension's storage,
 * or this browser's localStorage on the Web App.
 */
export async function cachedRates(): Promise<Rates | null> {
  try {
    let saved: Rates | undefined;
    if (typeof chrome !== 'undefined' && chrome.storage?.local)
      saved = (await chrome.storage.local.get(RATES_KEY))[RATES_KEY] as Rates | undefined;
    else if (typeof localStorage !== 'undefined') {
      const text = localStorage.getItem(RATES_KEY);
      saved = text ? (JSON.parse(text) as Rates) : undefined;
    }
    return saved?.perUsd && Object.keys(saved.perUsd).length > 0 ? saved : null;
  } catch {
    return null;
  }
}

async function saveRates(rates: Rates) {
  try {
    if (Object.keys(rates.perUsd).length === 0) return;
    if (typeof chrome !== 'undefined' && chrome.storage?.local)
      await chrome.storage.local.set({ [RATES_KEY]: rates });
    else if (typeof localStorage !== 'undefined') localStorage.setItem(RATES_KEY, JSON.stringify(rates));
  } catch {
    // Not saved: the next load fetches them again.
  }
}

/** Rates older than this many days get a quiet "rates from <date>" note. */
export const RATES_STALE_DAYS = 2;

export function ratesAreStale(rates: Rates | null, today: string): boolean {
  if (!rates?.rateDate) return true;
  const age =
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${rates.rateDate}T00:00:00Z`)) / 86_400_000;
  return age > RATES_STALE_DAYS;
}

/**
 * The totals shown in another display currency at once, from the loaded rates, while the server
 * confirms them. The server converts each subscription with the same rates and adds them up, so
 * converting the sum gives the same figure. Null when a rate is missing: then the switch waits for
 * the server instead of showing a number that may be wrong.
 */
export function convertSummary(
  summary: SpendingSummary,
  to: string,
  rates: Rates | null,
): SpendingSummary | null {
  const one = (m: { amount: number; currency: string | null }) => {
    if (!m.currency) return null;
    const c = convert({ amount: m.amount, currency: m.currency }, to, rates);
    return c ? { amount: c.amount, currency: to } : null;
  };
  const monthly = one(summary.monthly);
  const upcoming30 = one(summary.upcoming30);
  const yearly = summary.yearly ? one(summary.yearly) : null;
  if (!monthly || !upcoming30 || (summary.yearly && !yearly)) return null;
  return { ...summary, monthly, upcoming30, yearly };
}

export function convertSavings(s: Savings, to: string, rates: Rates | null): Savings | null {
  const rate = convert({ amount: 1, currency: s.currency }, to, rates)?.amount;
  if (rate == null) return null;
  return {
    ...s,
    currency: to,
    savedThisMonth: s.savedThisMonth * rate,
    savingPerMonth: s.savingPerMonth * rate,
    potentialPerMonth: s.potentialPerMonth * rate,
  };
}

/** Subscriptions still in use, soonest renewal first. */
export async function fetchSubscriptions(): Promise<Subscription[]> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase
    .from('subscriptions')
    .select('*')
    .returns<SubscriptionRow[]>();
  if (error) throw new Error(`subscriptions: ${error.code ?? ''} ${error.message}`);
  const today = localToday();
  return data
    .filter((r) => !isInactive(r, today))
    .map(toSubscription)
    .sort(bySoonest(today));
}

/** One subscription by id, active or not (a notification can be about a cancelled one). */
export async function fetchSubscriptionById(id: string): Promise<Subscription | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('subscriptions')
    .select('*')
    .eq('id', id)
    .maybeSingle<SubscriptionRow>();
  if (error || !data) return null;
  return toSubscription(data);
}

/** Home subscription id → the inboxes that found it (the app's get_subscription_sources). */
export async function fetchSubscriptionSources(): Promise<Map<string, string[]>> {
  const sources = new Map<string, string[]>();
  if (!supabase) return sources;
  const { data, error } = await supabase.rpc('get_subscription_sources');
  if (error) {
    if (error.code === MISSING_FUNCTION) return sources;
    throw new Error(`sources: ${error.code ?? ''} ${error.message}`);
  }
  for (const row of (data ?? []) as { subscription_id: string; account_id: string }[]) {
    sources.set(row.subscription_id, [...(sources.get(row.subscription_id) ?? []), row.account_id]);
  }
  return sources;
}

/**
 * The inboxes behind each subscription: what the backend reports, else the inbox its row names
 * (matched by address, as the app's sourceKeysOf does). Hand-added ones have none.
 */
export function withSources(
  subs: Subscription[],
  sources: Map<string, string[]>,
  accounts: GmailAccount[],
): Subscription[] {
  return subs.map((s) => {
    if (s.manual) return { ...s, accountIds: [] };
    const reported = sources.get(s.id);
    if (reported && reported.length > 0) return { ...s, accountIds: [...new Set(reported)] };
    const email = s.account.trim().toLowerCase();
    const match = accounts.find((a) => a.email.trim().toLowerCase() === email);
    return { ...s, accountIds: match ? [match.id] : [] };
  });
}

/**
 * Whether a subscription is still backed by a connected inbox: hand-added ones always are; found
 * ones only while at least one inbox that found them is connected. Subscriptions from disconnected
 * inboxes stay in the database (they come back on reconnecting) but aren't shown or counted.
 */
export function fromConnectedInbox(
  sub: Pick<Subscription, 'accountIds' | 'manual'>,
  connectedIds: ReadonlySet<string>,
): boolean {
  return sub.manual || (sub.accountIds ?? []).some((id) => connectedIds.has(id));
}

/** Whether a subscription belongs to the selected inbox (null: every inbox, hand-added included). */
export function inInbox(sub: Pick<Subscription, 'accountIds'>, inboxId: string | null): boolean {
  return inboxId == null || (sub.accountIds ?? []).includes(inboxId);
}

/** Verified charges in the next `days` days (today included), soonest first: what is about to leave the account. */
export function upcomingRenewals(subs: Subscription[], today: string, days = 7): Subscription[] {
  const end = new Date(`${today}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + days);
  const last = end.toISOString().slice(0, 10);
  return subs
    .filter(
      (s) =>
        s.verification.state === 'verified' &&
        s.nextRenewal != null &&
        s.nextRenewal >= today &&
        s.nextRenewal <= last,
    )
    .sort((a, b) => a.nextRenewal!.localeCompare(b.nextRenewal!));
}

/**
 * Saves the display currency on the Trace profile, the same field the app's Settings → Currency
 * writes, so the app and the extension always show totals in the same currency. Amounts stored on
 * subscriptions never change.
 */
export async function setDisplayCurrency(code: string): Promise<void> {
  if (!supabase) throw new Error('not_configured');
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new Error('signed_out');
  const { error } = await supabase
    .from('profiles')
    .update({ currency: code })
    .eq('id', data.user.id);
  if (error) throw new Error(`currency: ${error.code ?? ''} ${error.message}`);
}

/**
 * Saves a plan, price and billing period on a subscription: the same update as the app's "Change your
 * plan" (src/lib/subscriptions.ts changePlan), under row-level security (the user's own rows only).
 */
export async function savePlanEdit(
  id: string,
  change: { plan: string | null; price: number; period: string },
): Promise<void> {
  if (!supabase) throw new Error('not_configured');
  const { error } = await supabase
    .from('subscriptions')
    .update({ plan: change.plan, price: change.price, period: change.period })
    .eq('id', id);
  if (error) throw new Error(`edit: ${error.code ?? ''} ${error.message}`);
}

/** Money saved (get_savings_summary, 20261115140000). Null on a backend without it. */
export type Savings = {
  currency: string;
  savedThisMonth: number;
  savedThisMonthCount: number;
  savingPerMonth: number;
  provenCount: number;
  potentialPerMonth: number;
  potentialCount: number;
};

export async function fetchSavings(): Promise<Savings | null> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase.rpc('get_savings_summary');
  if (error) {
    if (error.code !== MISSING_FUNCTION) console.error('[trace] savings not loaded', error.code);
    return null;
  }
  const r = ((data ?? []) as Record<string, unknown>[])[0];
  if (!r?.currency) return null;
  return {
    currency: String(r.currency),
    savedThisMonth: Number(r.saved_this_month ?? 0),
    savedThisMonthCount: Number(r.saved_this_month_count ?? 0),
    savingPerMonth: Number(r.saving_per_month ?? 0),
    provenCount: Number(r.proven_count ?? 0),
    potentialPerMonth: Number(r.potential_per_month ?? 0),
    potentialCount: Number(r.potential_count ?? 0),
  };
}

/** A verified subscription whose latest charge is higher than the one before (same currency). */
export type PriceIncrease = {
  subscriptionId: string;
  name: string;
  previous: number;
  current: number;
  currency: string;
  percent: number;
  chargedOn: string;
};

export async function fetchPriceIncreases(): Promise<PriceIncrease[]> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase.rpc('get_price_increases');
  if (error) {
    if (error.code !== MISSING_FUNCTION)
      console.error('[trace] price increases not loaded', error.code);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    subscriptionId: String(r.subscription_id),
    name: String(r.name ?? ''),
    previous: Number(r.previous_amount),
    current: Number(r.current_amount),
    currency: String(r.currency),
    percent: Number(r.percent),
    chargedOn: String(r.charged_on ?? ''),
  }));
}

/**
 * First setup: makes the display currency the browser region's currency (PKR in Pakistan, GBP in the
 * UK…), the same server rule as the app (apply_region_currency): only while the user has never chosen
 * one, so a choice is never overwritten. Returns the currency now saved.
 */
export async function applyLocalCurrency(code: string | null): Promise<string | null> {
  if (!supabase || !code) return null;
  const { data, error } = await supabase.rpc('apply_region_currency', { p_currency: code });
  if (error) {
    if (error.code !== MISSING_FUNCTION)
      console.warn('[trace] local currency not applied', error.code);
    return null;
  }
  return typeof data === 'string' ? data : null;
}
