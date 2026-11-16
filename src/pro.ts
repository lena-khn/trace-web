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

/** A floating bubble in the popup's picture: an example of what the feature does, never user data. */
export type HeroChip = { text: string; icon?: IconName; solid?: boolean };
export type Point = { icon: IconName; text: string };

export type ProCopy = {
  icon: IconName;
  title: string;
  body: string;
  /** Three short benefits under the title. */
  points: Point[];
  /** Five example bubbles around the Trace mark (positions are fixed in the CSS). */
  chips: HeroChip[];
  /** 'soon': not built yet, and the popup says so. */
  status: 'live' | 'soon';
};

export const PRO_COPY: Record<ProFeature, ProCopy> = {
  unlimited_inboxes: {
    icon: 'inbox',
    title: 'Every Gmail inbox, one dashboard',
    body: 'Free reads one Gmail inbox. Pro reads all of them.',
    points: [
      { icon: 'mail', text: 'Connect personal, work and family Gmail' },
      { icon: 'check', text: 'Every subscription in one list' },
      { icon: 'wallet', text: 'One monthly total across all of them' },
    ],
    chips: [
      { text: 'Work inbox connected', icon: 'mail', solid: true },
      { text: 'Family Gmail added' },
      { text: 'Found in your work email', icon: 'check' },
      { text: 'All inboxes, one list', solid: true },
      { text: 'One monthly total' },
    ],
    status: 'live',
  },
  alerts: {
    icon: 'bell',
    title: 'Know before you’re charged',
    body: 'Pro tells you before renewals, before trials end and when prices go up.',
    points: [
      { icon: 'calendar', text: 'A reminder before every renewal' },
      { icon: 'sparkle', text: 'A heads-up before a trial turns paid' },
      { icon: 'trendUp', text: 'An alert when a price goes up' },
    ],
    chips: [
      { text: 'Renews tomorrow', icon: 'calendar', solid: true },
      { text: 'On it.' },
      { text: 'Trial ends in 2 days', icon: 'sparkle' },
      { text: 'Cancel in time', solid: true },
      { text: 'Price went up', icon: 'trendUp' },
    ],
    status: 'live',
  },
  price_hike_alerts: {
    icon: 'trendUp',
    title: 'Catch every price increase',
    body: 'Pro tells you as soon as an email shows a subscription costs more than before.',
    points: [
      { icon: 'trendUp', text: 'An alert when a price goes up' },
      { icon: 'tag', text: 'The old and new price side by side' },
      { icon: 'bell', text: 'Time to decide before you pay it' },
    ],
    chips: [
      { text: 'Price went up', icon: 'trendUp', solid: true },
      { text: 'New price spotted' },
      { text: 'Heads-up sent', icon: 'bell' },
      { text: 'Decide before you pay', solid: true },
      { text: 'Old vs new price' },
    ],
    status: 'live',
  },
  savings_history: {
    icon: 'piggy',
    title: 'Every saving, kept',
    body: 'Pro keeps every cancellation a provider confirmed, with what it saves you.',
    points: [
      { icon: 'check', text: 'Each cancellation the provider confirmed' },
      { icon: 'wallet', text: 'What it saves you every month' },
      { icon: 'calendar', text: 'Your whole history, not just this month' },
    ],
    chips: [
      { text: 'Cancellation confirmed', icon: 'check', solid: true },
      { text: 'Saving counted' },
      { text: 'Monthly saving', icon: 'piggy' },
      { text: 'Full history', solid: true },
      { text: 'Proven by email' },
    ],
    status: 'live',
  },
  csv_export: {
    icon: 'arrowRight',
    title: 'Your subscriptions in a spreadsheet',
    body: 'Pro exports every subscription in your Trace account as a CSV file.',
    points: [
      { icon: 'arrowRight', text: 'Every subscription in one CSV file' },
      { icon: 'wallet', text: 'Amounts as your emails state them' },
      { icon: 'check', text: 'No email text included' },
    ],
    chips: [
      { text: 'CSV ready', icon: 'arrowRight', solid: true },
      { text: 'Opens in Excel' },
      { text: 'Google Sheets', icon: 'check' },
      { text: 'Budget app ready', solid: true },
      { text: 'No email text' },
    ],
    status: 'live',
  },
  full_cancellation_automation: {
    icon: 'close',
    title: 'Cancellation automation',
    body: 'Pro will cancel for you at merchants with a tested workflow. None is ready yet; until then Trace opens the merchant’s official cancellation page.',
    points: [
      { icon: 'close', text: 'Trace cancels for you at tested merchants' },
      { icon: 'check', text: 'Confirmed by the merchant’s email' },
      { icon: 'arrowRight', text: 'Until then, the official cancel page' },
    ],
    chips: [
      { text: 'Coming soon', icon: 'sparkle', solid: true },
      { text: 'Tested merchants only' },
      { text: 'Confirmed by email', icon: 'check' },
      { text: 'Official cancel page', solid: true },
      { text: 'Pro first' },
    ],
    status: 'soon',
  },
  priority_scripts: {
    icon: 'sync',
    title: 'First access to new cancellation workflows',
    body: 'Pro members get each new merchant workflow first. None is ready yet.',
    points: [
      { icon: 'sync', text: 'New merchant workflows, Pro first' },
      { icon: 'check', text: 'Only after they’re tested' },
      { icon: 'bell', text: 'We’ll tell you when one is ready' },
    ],
    chips: [
      { text: 'Coming soon', icon: 'sparkle', solid: true },
      { text: 'Pro first' },
      { text: 'Tested first', icon: 'check' },
      { text: 'New workflow', solid: true },
      { text: 'You’ll hear first' },
    ],
    status: 'soon',
  },
};

/** What the daily popup lists: only what works today. */
export const DAILY_POINTS: Point[] = [
  { icon: 'mail', text: 'Every Gmail inbox in one dashboard' },
  { icon: 'bell', text: 'Alerts before renewals, trial ends and price rises' },
  { icon: 'piggy', text: 'Your full savings history and CSV export' },
];

/** The daily popup's bubbles: a mix of what Pro does (examples, never user data). */
export const DAILY_CHIPS: HeroChip[] = [
  { text: 'Renews tomorrow', icon: 'calendar', solid: true },
  { text: 'Work inbox connected', icon: 'mail' },
  { text: 'On it.' },
  { text: 'Price went up', icon: 'trendUp', solid: true },
  { text: 'CSV ready' },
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

/** An app page address worth returning to: '/subscriptions?show=ended', never Plans itself. */
const RETURNABLE = /^\/[A-Za-z0-9/?=&%_-]*$/;

export function rememberReturn(address: string): void {
  if (!RETURNABLE.test(address) || address.startsWith('/plans')) return;
  try {
    sessionStorage.setItem(RETURN_KEY, address);
  } catch {
    // Nothing to come back to: the user stays on Plans.
  }
}

export function takeReturn(): string | null {
  try {
    const address = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return address && RETURNABLE.test(address) ? address : null;
  } catch {
    return null;
  }
}
