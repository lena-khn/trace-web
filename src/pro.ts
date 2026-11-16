import { supabase } from './supabase';
import type { IconName } from './shared/components/Icon';

/**
 * Pro upgrade prompts: the lock popup when a Free user reaches a Pro feature, and the daily Pro
 * popup (migration 20261116150000). Pro access is the server's decision (get_my_plan / has_feature);
 * nothing here grants it. The daily popup is claimed on the server, so it shows at most once per
 * local day and never within 24 hours, on every device.
 */

/** The Pro features a lock popup can be about. Keys match plan_limits.features where one exists. */
export type ProFeature =
  | 'unlimited_inboxes'
  | 'alerts'
  | 'price_hike_alerts'
  | 'savings_history'
  | 'csv_export'
  | 'full_cancellation_automation'
  | 'priority_scripts';

export type ProCopy = {
  icon: IconName;
  title: string;
  body: string;
  /** 'soon': not built yet, and the popup says so. */
  status: 'live' | 'soon';
};

export const PRO_COPY: Record<ProFeature, ProCopy> = {
  unlimited_inboxes: {
    icon: 'inbox',
    title: 'Connect every Gmail inbox',
    body: 'Free reads one Gmail inbox. Pro reads all of them, so subscriptions billed to your work or family address show up in the same list.',
    status: 'live',
  },
  alerts: {
    icon: 'bell',
    title: 'Alerts before you’re charged',
    body: 'Pro tells you before a subscription renews, before a free trial turns into a charge, and when a price goes up.',
    status: 'live',
  },
  price_hike_alerts: {
    icon: 'trendUp',
    title: 'Price increase alerts',
    body: 'Pro tells you as soon as an email shows a subscription costs more than before, so you can decide before you pay it.',
    status: 'live',
  },
  savings_history: {
    icon: 'piggy',
    title: 'Your complete savings history',
    body: 'Pro keeps every cancellation a provider confirmed, with what it saves you each month.',
    status: 'live',
  },
  csv_export: {
    icon: 'arrowRight',
    title: 'Export to CSV',
    body: 'Pro exports every subscription in your Trace account as a CSV file for your spreadsheet or budgeting app. No email text is included.',
    status: 'live',
  },
  full_cancellation_automation: {
    icon: 'close',
    title: 'Cancellation automation',
    body: 'Pro will cancel for you at merchants with a tested workflow. None is ready yet; until then Trace opens the merchant’s official cancellation page.',
    status: 'soon',
  },
  priority_scripts: {
    icon: 'sync',
    title: 'First access to new cancellation workflows',
    body: 'Pro members get each new merchant workflow first. None is ready yet.',
    status: 'soon',
  },
};

/** What the daily popup lists: only what works today. */
export const DAILY_POINTS: { icon: IconName; text: string }[] = [
  { icon: 'inbox', text: 'Every Gmail inbox in one dashboard' },
  { icon: 'bell', text: 'Renewal and trial-ending alerts' },
  { icon: 'trendUp', text: 'Price increase alerts' },
  { icon: 'piggy', text: 'Complete savings history and CSV export' },
];

export type ProEvent =
  | 'pro_prompt_shown'
  | 'pro_prompt_dismissed'
  | 'pro_upgrade_clicked'
  | 'pro_checkout_opened'
  | 'pro_checkout_closed'
  | 'pro_checkout_completed';

export type PromptKind = 'lock' | 'daily';

/** One analytics event: the feature key and the popup kind only. Never blocks or throws. */
export function trackPro(name: ProEvent, kind: PromptKind, feature?: ProFeature): void {
  if (!supabase) return;
  const id = typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : null;
  if (!id) return;
  void supabase
    .rpc('log_analytics_event', {
      p_id: id,
      p_name: name,
      p_platform: 'web',
      p_app_version: null,
      p_occurred_at: new Date().toISOString(),
      p_metadata: { kind, ...(feature ? { feature } : {}) },
    })
    .then(
      () => undefined,
      () => undefined,
    );
}

/** The browser's timezone (IANA name), for "once a day" in the user's own day. */
export function localTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * Asks the server for today's daily popup. True once per local day (and never within 24 hours);
 * false for Pro, when already shown, or when the server can't be reached.
 */
export async function claimDailyPrompt(): Promise<boolean> {
  if (!supabase) return false;
  const { data, error } = await supabase.rpc('claim_daily_pro_prompt', { p_timezone: localTimezone() });
  return !error && data === true;
}

/** Whether this tab already asked the server today (so a session asks once, not on every page). */
const SESSION_KEY = 'trace.pro.dailyAsked';

export function askedThisSession(userKey: string): boolean {
  try {
    return sessionStorage.getItem(SESSION_KEY) === userKey;
  } catch {
    return false;
  }
}

export function markAskedThisSession(userKey: string): void {
  try {
    sessionStorage.setItem(SESSION_KEY, userKey);
  } catch {
    // Private mode: the server's claim still stops a second popup.
  }
}

export type DailyContext = {
  tier: 'free' | 'paid' | null;
  /** The page shown (Plans: the user is already looking at Pro). */
  page: string;
  /** The address path: /gmail-connected is Gmail authorization finishing. */
  path: string;
  /** Something in progress: sign-in, Gmail connect, disconnect, a report. */
  busy: boolean;
  scanning: boolean;
  /** At least one inbox connected: before that, the user is still setting Trace up. */
  hasInbox: boolean;
  /** Another popup (a lock popup or a Paddle checkout) is open. */
  otherPopup: boolean;
  hidden: boolean;
};

/** Never interrupt: only a Free user, settled, with nothing in progress and nothing else open. */
export function canAskDaily(c: DailyContext): boolean {
  return (
    c.tier === 'free' &&
    c.page !== 'plans' &&
    c.page !== 'reset-password' &&
    !c.path.startsWith('/gmail-connected') &&
    !c.busy &&
    !c.scanning &&
    c.hasInbox &&
    !c.otherPopup &&
    !c.hidden
  );
}

/** Where to come back to after paying on Plans (when the popup can't open the checkout itself). */
const RETURN_KEY = 'trace.pro.returnTo';

export function rememberReturn(hash: string): void {
  if (!/^#\/[A-Za-z0-9/?=&%_-]*$/.test(hash) || hash.startsWith('#/plans')) return;
  try {
    sessionStorage.setItem(RETURN_KEY, hash);
  } catch {
    // Nothing to come back to: the user stays on Plans.
  }
}

export function takeReturn(): string | null {
  try {
    const hash = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return hash && /^#\/[A-Za-z0-9/?=&%_-]*$/.test(hash) ? hash : null;
  } catch {
    return null;
  }
}
