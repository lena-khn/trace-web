import type { WebSubscription } from './data';
import { routeHref } from './route';

/** A calendar date (YYYY-MM-DD) with its year, read without a time zone shift: "Nov 18, 2026". */
export function longDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)));
}

/** "November 2026" for a YYYY-MM-DD date. */
export function monthTitle(iso: string): string {
  const [y, m] = iso.slice(0, 10).split('-').map(Number);
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, 1)),
  );
}

export const BILLED = {
  week: 'Weekly',
  month: 'Monthly',
  quarter: 'Every 3 months',
  year: 'Yearly',
} as const;

/**
 * The plan without the merchant's name repeated in front ("Spotify Premium" under Spotify reads as
 * "Premium"). The stored plan is never changed; only how it is shown.
 */
export function shortPlan(provider: string, plan: string | null): string | null {
  if (!plan) return null;
  const name = provider.trim().toLowerCase();
  const text = plan.trim();
  if (name && text.toLowerCase().startsWith(`${name} `)) return text.slice(name.length).trim() || null;
  return text;
}

/** "Premium · Monthly", "Monthly", or "Period unknown". */
export function planLine(sub: Pick<WebSubscription, 'provider' | 'plan' | 'interval'>): string {
  const period = sub.interval ? BILLED[sub.interval] : 'Period unknown';
  const plan = shortPlan(sub.provider, sub.plan);
  return plan ? `${plan} · ${period}` : period;
}

export function openSubscription(id: string) {
  window.location.hash = routeHref({ page: 'subscription', id });
}
