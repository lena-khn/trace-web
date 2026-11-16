import { supabase } from './shared/api/supabase';
import { convert, formatMoney, type Rates } from './shared/lib/money';
import type { Money } from './shared/types';

// One-click cancellation in the Web App (docs/one-click-cancel-spec.md §3, §7 in the trace repo).
// The Web App asks get_cancel_plan with client 'web'. It never runs a cancellation script: a
// browser page can't drive another site, so the in-app automated method is phone-only and the
// backend never offers it here. Every action is the user's own: open the official page, send a
// prefilled draft themselves, or follow the official steps. Nothing here marks anything cancelled.
// Only the provider's confirmation email does that (the existing watch), and only then does the
// page say "You saved".

export type PlanMethod =
  | 'in_app_automated'
  | 'store_deeplink'
  | 'web_cancel_url'
  | 'email_cancel'
  | 'in_app_only'
  | 'phone_chat'
  | 'help_article'
  | 'billing_guide'
  | 'search';

export type PlanOption = {
  method: PlanMethod;
  url: string | null;
  urlIsDirect: boolean;
  official: boolean;
  email: string | null;
  steps: string[];
};

export type CancelPlan = {
  subscriptionId: string;
  guideKey: string | null;
  name: string;
  billedVia: 'direct' | 'apple' | 'google' | 'paypal' | 'processor' | 'unknown';
  /**
   * The Chrome extension can click through to the final button (a signed, live script for Chrome).
   * Only ever true when the plan was asked for an installed extension.
   */
  best: PlanOption & { retentionOfferExpected: boolean | null; assisted: boolean };
  fallbacks: PlanOption[];
  notes: string[];
  verifiedAt: string | null;
  automationPaused: boolean;
  annualSaving: Money | null;
};

/** The attempt's state, from the operation's status (cancel_attempt_state in the migration). */
export type AttemptState = 'none' | 'started' | 'opened' | 'awaiting_confirmation' | 'confirmed' | 'failed' | 'abandoned';

export type Attempt = {
  id: string;
  state: AttemptState;
  /** Set only on a provider-confirmed attempt: the yearly amount no longer charged. */
  saving: Money | null;
  failure: string | null;
};

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const METHODS: PlanMethod[] = [
  'in_app_automated',
  'store_deeplink',
  'web_cancel_url',
  'email_cancel',
  'in_app_only',
  'phone_chat',
  'help_article',
  'billing_guide',
  'search',
];

/** Only https and mailto targets are ever opened; anything else is dropped. */
export function safeUrl(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  return /^https:\/\//i.test(s) || /^mailto:/i.test(s) ? s : null;
}

function toOption(o: Row): PlanOption | null {
  const method = METHODS.find((m) => m === o.method);
  if (!method) return null;
  return {
    method,
    url: safeUrl(o.url),
    urlIsDirect: o.url_is_direct === true,
    // A search is never official, whatever the row says.
    official: method !== 'search' && o.official === true,
    email: str(o.email),
    steps: strings(o.steps),
  };
}

function toMoney(v: unknown): Money | null {
  const m = (v ?? null) as Row | null;
  if (!m) return null;
  const amount = typeof m.amount === 'number' ? m.amount : typeof m.amount === 'string' ? Number(m.amount) : NaN;
  const currency = str(m.currency);
  if (!Number.isFinite(amount) || amount <= 0 || !currency || !/^[A-Z]{3}$/.test(currency)) return null;
  return { amount, currency };
}

export function toCancelPlan(data: Row | null): CancelPlan | null {
  if (!data) return null;
  const best = toOption((data.best ?? {}) as Row);
  if (!best) return null;
  const billed = str(data.billed_via);
  return {
    subscriptionId: String(data.subscription_id ?? ''),
    guideKey: str(data.guide_key),
    name: str(data.name) ?? 'this subscription',
    billedVia: (['direct', 'apple', 'google', 'paypal', 'processor'] as const).find((b) => b === billed) ?? 'unknown',
    best: {
      ...best,
      retentionOfferExpected: typeof (data.best as Row).retention_offer_expected === 'boolean' ? ((data.best as Row).retention_offer_expected as boolean) : null,
      // Automatic cancel is only for a directly billed subscription on the merchant's own page.
      assisted: (data.best as Row).assisted === true && best.method === 'web_cancel_url' && !!best.url,
    },
    fallbacks: (Array.isArray(data.fallbacks) ? (data.fallbacks as Row[]) : [])
      .map(toOption)
      .filter((o): o is PlanOption => !!o),
    notes: strings(data.notes),
    verifiedAt: str(data.verified_at),
    automationPaused: data.automation_paused === true,
    annualSaving: toMoney(data.annual_saving),
  };
}

/** Gmail's compose window, prefilled. The user reviews and sends it; Trace never sends mail. */
export function gmailComposeUrl(to: string, subject: string, body: string, account: string | null): string {
  const p = new URLSearchParams({ view: 'cm', fs: '1', to, su: subject, body });
  if (account) p.set('authuser', account);
  return `https://mail.google.com/mail/?${p.toString()}`;
}

export type PrimaryAction =
  | { kind: 'open'; url: string; event: 'url_opened' | 'store_opened' | 'mail_draft_opened'; label: string }
  | { kind: 'steps'; label: string };

/**
 * What the one button does on the web for a method. Every target is the official one the backend
 * returned; with no usable target the user gets the official steps, never a guess.
 */
export function primaryAction(
  option: Pick<PlanOption, 'method' | 'url' | 'email' | 'urlIsDirect'>,
  name: string,
  account: string | null,
): PrimaryAction {
  switch (option.method) {
    case 'store_deeplink':
      return option.url
        ? { kind: 'open', url: option.url, event: 'store_opened', label: 'Open your subscriptions in the store' }
        : { kind: 'steps', label: 'I’ve followed the steps' };
    case 'email_cancel':
      return option.email
        ? {
            kind: 'open',
            url: gmailComposeUrl(
              option.email,
              `Cancel my ${name} subscription`,
              `Hello,\n\nPlease cancel my ${name} subscription and confirm by email.\n\nThank you.`,
              account,
            ),
            event: 'mail_draft_opened',
            label: 'Write the cancellation email',
          }
        : { kind: 'steps', label: 'I’ve followed the steps' };
    case 'in_app_only':
    case 'phone_chat':
    case 'in_app_automated':
      return { kind: 'steps', label: 'I’ve followed the steps' };
    case 'web_cancel_url':
    case 'help_article':
    case 'billing_guide':
    case 'search':
      if (!option.url) return { kind: 'steps', label: 'I’ve followed the steps' };
      return {
        kind: 'open',
        url: option.url,
        event: 'url_opened',
        label: option.method === 'web_cancel_url' && option.urlIsDirect ? `Cancel ${name}` : `Open ${name}’s cancellation steps`,
      };
  }
}

export function billingLine(plan: Pick<CancelPlan, 'billedVia' | 'name'>): string {
  switch (plan.billedVia) {
    case 'apple':
      return 'Billed by Apple: cancel in your App Store subscriptions.';
    case 'google':
      return 'Billed by Google Play: cancel in your Google Play subscriptions.';
    case 'paypal':
      return `Paid through PayPal: cancel on ${plan.name}’s site, and you can stop the PayPal payment too.`;
    default:
      return `On ${plan.name}’s site.`;
  }
}

export function fallbackLabel(o: PlanOption, name: string): string {
  switch (o.method) {
    case 'help_article':
      return 'Official steps';
    case 'billing_guide':
      return 'How to stop the PayPal payment';
    case 'store_deeplink':
      return 'App Store or Google Play subscriptions';
    case 'email_cancel':
      return 'Cancel by email';
    case 'search':
      return `Search for ${name}’s cancel page (not official)`;
    default:
      return `${name}’s cancellation page`;
  }
}

const OPEN = ['initiated', 'action_required'];
const AWAITING = ['submitted', 'pending', 'verification_pending'];
const CONFIRMED = ['confirmed', 'access_ending'];

/**
 * The attempt state from the operation row, as the migration's cancel_attempt_state(). The saving
 * is returned only for a provider-confirmed attempt: confirmed / access_ending are set only by
 * apply_cancellation_proof (the email watch).
 */
export function toAttempt(row: Row | null): Attempt | null {
  if (!row || !row.id) return null;
  const status = str(row.cancellation_status) ?? 'not_started';
  const error = str(row.last_error_code);
  let state: AttemptState;
  if (OPEN.includes(status)) state = row.opened_at ? 'opened' : 'started';
  else if (AWAITING.includes(status)) state = 'awaiting_confirmation';
  else if (CONFIRMED.includes(status)) state = 'confirmed';
  else if (status === 'failed') state = error === 'user_stopped' || error === 'abandoned' ? 'abandoned' : 'failed';
  else state = 'none';
  const saving =
    state === 'confirmed' ? toMoney({ amount: row.annual_saving, currency: row.annual_saving_currency }) : null;
  return { id: String(row.id), state, saving, failure: state === 'failed' ? error : null };
}

/**
 * "You saved …/yr" in the display currency when it converts; else in the plan's own currency, saying
 * the conversion is unavailable (never shown as if it were the display currency).
 */
export function savingText(saving: Money, display: string | null, rates: Rates | null): string {
  const converted = display ? convert(saving, display, rates) : null;
  if (converted) return `${formatMoney(converted)}/yr`;
  const billed = `${formatMoney(saving)}/yr`;
  return display && saving.currency !== display ? `${billed} (conversion to ${display} unavailable)` : billed;
}

/* ---------- Server calls ---------- */

/** No backend support yet (function or column missing): the page keeps its earlier cancel box. */
export class PlanUnavailable extends Error {}

const MISSING = new Set(['PGRST202', '42883', '42703', 'PGRST204']);

function fail(name: string, error: { code?: string; message: string }): never {
  if (error.code && MISSING.has(error.code)) throw new PlanUnavailable(name);
  throw new Error(`${name}: ${error.code ?? ''} ${error.message}`);
}

/** `extension`: the Trace extension is installed here, so the plan may offer automatic cancel. */
export async function fetchCancelPlan(subscriptionId: string, extension = false): Promise<CancelPlan | null> {
  if (!supabase) throw new PlanUnavailable('not_configured');
  const { data, error } = await supabase.rpc('get_cancel_plan', {
    p_subscription_id: subscriptionId,
    p_client: extension ? 'chrome_ext_installed' : 'web',
  });
  if (error) fail('get_cancel_plan', error);
  return toCancelPlan(data as Row | null);
}

/** The latest attempt for this subscription, read under row-level security (own rows only). */
export async function fetchLatestAttempt(subscriptionId: string): Promise<Attempt | null> {
  if (!supabase) throw new PlanUnavailable('not_configured');
  const { data, error } = await supabase
    .from('cancellation_operations')
    .select('id, cancellation_status, last_error_code, opened_at, annual_saving, annual_saving_currency')
    .eq('subscription_id', subscriptionId)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) fail('cancellation_operations', error);
  return toAttempt(((data ?? []) as Row[])[0] ?? null);
}

export async function startAttempt(subscriptionId: string, method: PlanMethod): Promise<string> {
  if (!supabase) throw new PlanUnavailable('not_configured');
  const { data, error } = await supabase.rpc('start_cancel_attempt', {
    p_subscription_id: subscriptionId,
    p_method: method === 'billing_guide' ? 'help_article' : method,
    p_client: 'web',
  });
  if (error) fail('start_cancel_attempt', error);
  return String(data);
}

/** Events are codes only; never page text, never email content. */
export async function markAttempt(
  attemptId: string,
  event:
    | 'url_opened'
    | 'store_opened'
    | 'mail_draft_opened'
    | 'user_said_cancelled'
    | 'user_said_still_charged'
    | 'abandoned',
  detail: Record<string, string> = {},
): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.rpc('mark_cancel_attempt', { p_attempt_id: attemptId, p_event: event, p_detail: detail });
  if (error) fail('mark_cancel_attempt', error);
}

/** "I've cancelled": the user's report, never a confirmation. */
export async function finishAttempt(attemptId: string, expectedBy: string | null): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.rpc('finish_cancel_attempt', { p_attempt_id: attemptId, p_expected_by: expectedBy });
  if (error) fail('finish_cancel_attempt', error);
}
