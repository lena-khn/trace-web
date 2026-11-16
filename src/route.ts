import { useEffect, useState } from 'react';
import type { GroupFilter } from './list';

/** The Web App's pages, in the address after # so any static host can serve it. */
export type Route =
  | { page: 'overview' }
  | { page: 'upcoming' }
  | { page: 'trials' }
  | { page: 'accounts' }
  | { page: 'alerts' }
  | { page: 'payments' }
  | { page: 'plans' }
  | { page: 'savings' }
  | { page: 'settings' }
  | { page: 'reset-password' }
  | { page: 'subscriptions'; show?: GroupFilter }
  | { page: 'subscription'; id: string };

/** Three columns (sidebar, page, right panel) from this width; web.css uses the same value. */
export const WIDE = '(min-width: 1280px)';

const GROUPS: GroupFilter[] = ['active', 'unconfirmed', 'ended', 'all'];

export function parseRoute(hash: string): Route {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'subscriptions' && parts[1])
    return { page: 'subscription', id: decodeURIComponent(parts[1]) };
  if (parts[0] === 'subscriptions') {
    const show = new URLSearchParams(query).get('show');
    return GROUPS.includes(show as GroupFilter)
      ? { page: 'subscriptions', show: show as GroupFilter }
      : { page: 'subscriptions' };
  }
  if (parts[0] === 'upcoming') return { page: 'upcoming' };
  if (parts[0] === 'trials') return { page: 'trials' };
  if (parts[0] === 'accounts') return { page: 'accounts' };
  if (parts[0] === 'alerts') return { page: 'alerts' };
  if (parts[0] === 'payments') return { page: 'payments' };
  if (parts[0] === 'plans') return { page: 'plans' };
  if (parts[0] === 'savings') return { page: 'savings' };
  if (parts[0] === 'settings') return { page: 'settings' };
  if (parts[0] === 'reset-password') return { page: 'reset-password' };
  return { page: 'overview' };
}

export function routeHref(route: Route): string {
  switch (route.page) {
    case 'overview':
      return '#/overview';
    case 'upcoming':
      return '#/upcoming';
    case 'trials':
      return '#/trials';
    case 'accounts':
      return '#/accounts';
    case 'alerts':
      return '#/alerts';
    case 'payments':
      return '#/payments';
    case 'plans':
      return '#/plans';
    case 'savings':
      return '#/savings';
    case 'settings':
      return '#/settings';
    case 'reset-password':
      return '#/reset-password';
    case 'subscriptions':
      return route.show ? `#/subscriptions?show=${route.show}` : '#/subscriptions';
    case 'subscription':
      return `#/subscriptions/${encodeURIComponent(route.id)}`;
  }
}

/**
 * The current page. The address is read on every render (never a value remembered from an older
 * version of this code), and a change of address re-renders.
 */
export function useRoute(): Route {
  const [, setTick] = useState(0);
  useEffect(() => {
    let last = parseRoute(window.location.hash).page;
    const follow = () => {
      const next = parseRoute(window.location.hash);
      // On wide screens a subscription opens beside the list: keep the list where it was.
      const family = (p: Route['page']) => p === 'subscriptions' || p === 'subscription';
      const besideList = family(last) && family(next.page) && window.matchMedia(WIDE).matches;
      last = next.page;
      setTick((t) => t + 1);
      if (!besideList) window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  return parseRoute(window.location.hash);
}
