import { supabase } from './supabase';
import type { IconName } from './shared/components/Icon';
import type { Route } from './route';

/**
 * Premium feature alerts (migration 20261119090000): small, dismissible notes for Free users, each
 * about one Pro feature that is built and live. The server keeps one schedule per account for the
 * Web App and the extension and decides whether one is due (claim_premium_alert): a random 6–12
 * hours apart, at most 2 a day, the same feature at most once in 7 days, 2 hours away from the daily
 * Pro popup, never for Pro, never when turned off. This file only decides when it is polite to ask.
 */

/** The approved library. Keys match public.premium_alert_features. No figures, urgency or countdowns. */
export type AlertFeature =
  | 'renewal_reminders'
  | 'trial_alerts'
  | 'full_monitoring'
  | 'price_increase_alerts'
  | 'savings_history'
  | 'unlimited_inboxes'
  | 'csv_export'
  | 'duplicate_alerts';

export type AlertCopy = { icon: IconName; title: string; body: string };

export const ALERT_COPY: Record<AlertFeature, AlertCopy> = {
  renewal_reminders: {
    icon: 'calendar',
    title: 'Reminders 7, 3 and 1 day before',
    body: 'Pro reminds you a week, three days and a day before every renewal, so none catches you out.',
  },
  trial_alerts: {
    icon: 'sparkle',
    title: 'Know before a trial turns paid',
    body: 'Pro alerts you before each free trial ends, while there’s still time to cancel.',
  },
  full_monitoring: {
    icon: 'check',
    title: 'See every upcoming charge',
    body: 'Pro shows every upcoming charge and trial with its date, not just the next one.',
  },
  price_increase_alerts: {
    icon: 'trendUp',
    title: 'Catch price increases',
    body: 'Pro alerts you when an email shows a subscription now costs more than before.',
  },
  savings_history: {
    icon: 'piggy',
    title: 'Keep your full savings history',
    body: 'Pro keeps every cancellation your providers confirmed and what each one saves you.',
  },
  unlimited_inboxes: {
    icon: 'mail',
    title: 'Connect every Gmail inbox',
    body: 'Pro reads every Gmail account you connect, all in one dashboard.',
  },
  csv_export: {
    icon: 'arrowRight',
    title: 'Export to a spreadsheet',
    body: 'Pro exports every subscription in your account as a CSV file.',
  },
  duplicate_alerts: {
    icon: 'alert',
    title: 'Spot duplicate subscriptions',
    body: 'Pro alerts you when you’re paying for the same service twice.',
  },
};

export function isAlertFeature(value: unknown): value is AlertFeature {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ALERT_COPY, value);
}

/**
 * The page's context for the server. 'general' lets the server pick any feature; a page context only
 * ever gets a matching one. null: never ask on this page (Plans: the user is already looking at Pro).
 */
export type AlertContext =
  | 'general'
  | 'upcoming'
  | 'trials'
  | 'subscription'
  | 'subscriptions'
  | 'payments'
  | 'savings'
  | 'accounts'
  | 'settings';

export function contextFor(route: Route): AlertContext | null {
  switch (route.page) {
    case 'overview':
    case 'alerts':
      return 'general';
    case 'upcoming':
    case 'trials':
    case 'subscription':
    case 'subscriptions':
    case 'payments':
    case 'savings':
    case 'accounts':
    case 'settings':
      return route.page;
    case 'plans':
    case 'reset-password':
      return null;
  }
}

/** Where Upgrade goes: the Plans page, which explains this feature with the real prices. */
export function alertPlansHref(feature: AlertFeature): string {
  return `/plans?source=alert_${feature}`;
}

/** The feature an alert's Upgrade link was about (Plans shows its explanation). */
export function alertFeatureOf(search: string): AlertFeature | null {
  const source = new URLSearchParams(search).get('source');
  const feature = source?.startsWith('alert_') ? source.slice('alert_'.length) : null;
  return isAlertFeature(feature) ? feature : null;
}

/* ---------- When it is polite to ask ---------- */

/** No alert in a tab's first minutes, or in the first minutes after signing in. */
export const SETTLE_AFTER_OPEN_MS = 3 * 60_000;
export const SETTLE_AFTER_SIGN_IN_MS = 3 * 60_000;
/** The user did something (pointer, key, scroll) this recently: they are using Trace now. */
export const ACTIVE_WITHIN_MS = 2 * 60_000;
/** Wait this long on a page with nothing happening before asking. */
export const PAGE_SETTLE_MS = 20_000;
/** A tab asks the server at most this often for the same page context, and this often overall. */
export const ASK_SAME_CONTEXT_MS = 15 * 60_000;
export const ASK_ANY_MS = 5 * 60_000;

export type AlertGate = {
  tier: 'free' | 'paid' | null;
  /** The user's setting (null: not loaded yet, so don't ask). */
  enabled: boolean | null;
  context: AlertContext | null;
  /** /gmail-connected: Gmail authorization finishing. */
  path: string;
  /** Sign-in, Gmail connect or disconnect, a report: something in progress. */
  busy: boolean;
  scanning: boolean;
  hasInbox: boolean;
  /** A dialog (Pro popup, review, cancellation, More), a Paddle checkout or a notice is open. */
  otherPopup: boolean;
  hidden: boolean;
  now: number;
  openedAt: number;
  /** When this account last signed in (null: unknown, treated as long ago). */
  signedInAt: number | null;
  lastInputAt: number;
};

/** Every rule the browser can check. The server checks the schedule, the plan and the setting again. */
export function canAskAlert(g: AlertGate): boolean {
  return (
    g.tier === 'free' &&
    g.enabled === true &&
    g.context != null &&
    !g.path.startsWith('/gmail-connected') &&
    !g.busy &&
    !g.scanning &&
    g.hasInbox &&
    !g.otherPopup &&
    !g.hidden &&
    g.now - g.openedAt >= SETTLE_AFTER_OPEN_MS &&
    (g.signedInAt == null || g.now - g.signedInAt >= SETTLE_AFTER_SIGN_IN_MS) &&
    g.now - g.lastInputAt <= ACTIVE_WITHIN_MS
  );
}

/** A dialog, a Paddle checkout frame or the floating notice is on screen. */
export function popupOnScreen(doc: Document = document): boolean {
  return (
    doc.querySelector('[role="dialog"], [aria-modal="true"], .paddle-frame, iframe[name^="paddle"], .web__notice .notice') !=
    null
  );
}

const ASKED_KEY = 'trace.featureAlert.asked';

type Asked = { user: string; any: number; byContext: Partial<Record<AlertContext, number>> };

function readAsked(user: string): Asked {
  try {
    const raw = JSON.parse(sessionStorage.getItem(ASKED_KEY) ?? 'null') as Asked | null;
    if (raw && raw.user === user && typeof raw.any === 'number') return raw;
  } catch {
    // Unreadable: start again.
  }
  return { user, any: 0, byContext: {} };
}

/** This tab asked the server recently (for this page or any page), so it doesn't ask again yet. */
export function askedRecently(user: string, context: AlertContext, now: number): boolean {
  const asked = readAsked(user);
  return now - asked.any < ASK_ANY_MS || now - (asked.byContext[context] ?? 0) < ASK_SAME_CONTEXT_MS;
}

export function markAsked(user: string, context: AlertContext, now: number): void {
  const asked = readAsked(user);
  asked.any = now;
  asked.byContext[context] = now;
  try {
    sessionStorage.setItem(ASKED_KEY, JSON.stringify(asked));
  } catch {
    // Private mode: the server's schedule still stops a second alert.
  }
}

/* ---------- Server calls (never throw) ---------- */

export type ClaimedAlert = { id: string; feature: AlertFeature };

function timezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** Asks the server whether an alert is due here. null: not now (or the server couldn't be reached). */
export async function claimAlert(context: AlertContext): Promise<ClaimedAlert | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('claim_premium_alert', {
    p_context: context,
    p_surface: 'web',
    p_timezone: timezone(),
  });
  if (error || !data) return null;
  const raw = data as { id?: unknown; feature?: unknown };
  return typeof raw.id === 'string' && isAlertFeature(raw.feature) ? { id: raw.id, feature: raw.feature } : null;
}

/** Closed (dismissed) or Upgrade clicked: recorded on the server with the analytics event. */
export function recordAlert(id: string, action: 'dismissed' | 'clicked'): void {
  if (!supabase) return;
  void supabase.rpc('record_premium_alert', { p_id: id, p_action: action }).then(
    () => undefined,
    () => undefined,
  );
}

/** The user's on/off setting (shared with the extension). null: couldn't be read. */
export async function fetchAlertsEnabled(): Promise<boolean | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('get_premium_alert_settings');
  if (error || !data) return null;
  const enabled = (data as { enabled?: unknown }).enabled;
  return typeof enabled === 'boolean' ? enabled : null;
}

export async function saveAlertsEnabled(enabled: boolean): Promise<boolean> {
  if (!supabase) return false;
  const { error } = await supabase.rpc('set_premium_alert_settings', { p_enabled: enabled });
  return !error;
}

/** When the signed-in account last signed in (ms), from the saved session; null when unknown. */
export async function signedInAt(): Promise<number | null> {
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    const at = data.session?.user?.last_sign_in_at;
    const ms = at ? Date.parse(at) : NaN;
    return Number.isFinite(ms) ? ms : null;
  } catch {
    return null;
  }
}
