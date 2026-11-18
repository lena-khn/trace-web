import { activeTrials, toTrial, type Trial } from './shared/api/trials';
import { localToday } from './shared/lib/date';
import { MISSING_FUNCTION, supabase } from './supabase';

/**
 * The Free plan's view of upcoming charges and trials (migration 20261118090000). The server decides
 * what a Free user may see: one upcoming charge and one trial in full, the rest only as a count and
 * a total in the display currency. Hidden rows never reach this page, so nothing here can reveal
 * them; the blurred rows the page draws are generic placeholders.
 */

export type Tier = 'free' | 'paid';

/** What get_upcoming_charges / get_trials_gate say about what Free doesn't show. */
export type HiddenSummary = {
  tier: Tier;
  /** The display currency every total is in. */
  currency: string;
  /** The window the counts cover (30 days). */
  windowDays: number;
  /** How many more (Free only; 0 on Pro). */
  hiddenCount: number;
  /** Their total in `currency`; null when any couldn't be converted, or none states a price. */
  hiddenTotal: number | null;
};

export type UpcomingGate = HiddenSummary & {
  /** Every upcoming charge in the window, for the spending summary (count, and total when known). */
  totalCount: number;
  totalAmount: number | null;
  /** Every charge in the next 7 days, shown or not (Overview's tile). */
  weekCount: number;
  weekAmount: number | null;
};

export type TrialsGate = HiddenSummary & {
  /** Trials that state no price after the trial: never counted in a total. */
  hiddenUnpriced: number;
  endingThisWeek: number;
  activeCount: number;
};

const num = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const int = (v: unknown): number => Math.max(0, Math.trunc(Number(v) || 0));

function summaryOf(raw: Record<string, unknown>): HiddenSummary {
  return {
    tier: raw.tier === 'paid' ? 'paid' : 'free',
    currency: typeof raw.currency === 'string' ? raw.currency : 'USD',
    windowDays: int(raw.window_days) || 30,
    hiddenCount: int(raw.hidden_count),
    hiddenTotal: num(raw.hidden_total),
  };
}

export function toUpcomingGate(raw: unknown): UpcomingGate | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    ...summaryOf(r),
    totalCount: int(r.total_count),
    totalAmount: num(r.total_amount),
    weekCount: int(r.week_count),
    weekAmount: num(r.week_amount),
  };
}

export function toTrialsGate(raw: unknown): { gate: TrialsGate; rows: unknown[] } | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    gate: {
      ...summaryOf(r),
      hiddenUnpriced: int(r.hidden_unpriced),
      endingThisWeek: int(r.ending_this_week),
      activeCount: int(r.active_count),
    },
    rows: Array.isArray(r.rows) ? r.rows : [],
  };
}

/** The upcoming-charges summary; null before the migration is live (the page then shows no gate). */
export async function fetchUpcomingGate(): Promise<UpcomingGate | null> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase.rpc('get_upcoming_charges');
  if (error) {
    if (error.code !== MISSING_FUNCTION) console.error('[trace] upcoming not loaded', error.code);
    return null;
  }
  return toUpcomingGate(data);
}

/**
 * The trials the server allows, through the same rules as before (toTrial / activeTrials), and the
 * summary of the rest. Null before the migration is live: the caller then reads trials as before.
 */
export async function fetchTrialsGate(): Promise<{ gate: TrialsGate; trials: Trial[] } | null> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase.rpc('get_trials_gate');
  if (error) {
    if (error.code !== MISSING_FUNCTION) console.error('[trace] trials not loaded', error.code);
    return null;
  }
  const parsed = toTrialsGate(data);
  if (!parsed) return null;
  const today = localToday();
  const trials = activeTrials(
    parsed.rows
      .map((row) => toTrial(row as Parameters<typeof toTrial>[0], today))
      .filter((t): t is Trial => t !== null),
  );
  return { gate: parsed.gate, trials };
}

/** Where an upgrade started, recorded with the Plans visit (no merchant data). */
export type UpgradeSource = 'upcoming_charges' | 'free_trials' | 'alerts' | 'summary' | 'discovery' | 'yearly_renewals';

export function plansHref(source: UpgradeSource): string {
  return `/plans?source=${source}`;
}

/** "3 more charges in the next 30 days", "1 more trial in the next 30 days". */
export function moreText(count: number, one: string, many: string, windowDays: number): string {
  return `${count} more ${count === 1 ? one : many} in the next ${windowDays} days`;
}

export type FreemiumEvent = 'free_summary_viewed' | 'upsell_viewed' | 'pro_upgrade_clicked' | 'plans_opened';

/**
 * One analytics event: where (the source) and, for upsells, how many rows were behind it. Never a
 * merchant, an amount or a date. Never blocks or throws.
 */
export function trackFreemium(name: FreemiumEvent, source: UpgradeSource | string, hiddenCount?: number): void {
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
      p_metadata: { source, ...(hiddenCount != null ? { hidden_count: hiddenCount } : {}) },
    })
    .then(
      () => undefined,
      () => undefined,
    );
}

/** Once per browser tab session per key, so a page re-render or revisit isn't counted again. */
export function onceThisSession(key: string): boolean {
  try {
    const k = `trace:once:${key}`;
    if (sessionStorage.getItem(k)) return false;
    sessionStorage.setItem(k, '1');
    return true;
  } catch {
    return true;
  }
}

/** The Plans page's ?source=, when it is one of ours. */
export function sourceOf(search: string): UpgradeSource | null {
  const s = new URLSearchParams(search).get('source');
  return s === 'upcoming_charges' || s === 'free_trials' || s === 'alerts' || s === 'summary' || s === 'discovery' || s === 'yearly_renewals'
    ? s
    : null;
}
