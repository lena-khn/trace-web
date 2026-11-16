import { useEffect, useState } from 'react';
import type { GroupFilter } from './list';

/**
 * The Web App's pages, as clean paths (tracemoney.app/plans). Vercel serves index.html for every
 * path that isn't a file (vercel.json), and old addresses with #/ still open the right page.
 */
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

/** Reads '/plans', '/subscriptions?show=ended' or an old '#/plans'. */
export function parseRoute(address: string): Route {
  const [path = '', query = ''] = address.replace(/^#/, '').replace(/^\/+/, '').split('?');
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
    case 'subscriptions':
      return route.show ? `/subscriptions?show=${route.show}` : '/subscriptions';
    case 'subscription':
      return `/subscriptions/${encodeURIComponent(route.id)}`;
    default:
      return `/${route.page}`;
  }
}

/** The page address of the current location: path and query. */
function currentAddress(): string {
  return `${window.location.pathname}${window.location.search}`;
}

const NAVIGATE = 'trace:navigate';

/** Opens a page without reloading. `replace`: no new history entry (redirects, returns). */
export function navigate(href: string, { replace = false }: { replace?: boolean } = {}): void {
  if (href === currentAddress()) return;
  if (replace) window.history.replaceState(null, '', href);
  else window.history.pushState(null, '', href);
  window.dispatchEvent(new Event(NAVIGATE));
}

/** Paths served as files, not app pages: these links load normally. */
const NOT_APP = /^\/(privacy|refunds|terms|assets|icons)(\/|$|\?|\.)/;

/**
 * An old address with #/ (links in emails, the extension, bookmarks): the same page at its clean
 * path, keeping any query (a sign-in ?code= among them). Null when there is nothing to change.
 */
export function legacyAddress(href: string): string | null {
  const url = new URL(href);
  if (!url.hash.startsWith('#/')) return null;
  const [path = '', query = ''] = url.hash.slice(1).split('?');
  const params = new URLSearchParams(url.search);
  new URLSearchParams(query).forEach((v, k) => params.set(k, v));
  const search = params.toString();
  return `${path || '/'}${search ? `?${search}` : ''}`;
}

/** Same-site links to app pages open without a reload (plain left click, no new tab). */
function followLinks(e: MouseEvent) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = (e.target as Element | null)?.closest?.('a');
  if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
  const url = new URL(a.href, window.location.href);
  if (url.origin !== window.location.origin || NOT_APP.test(url.pathname)) return;
  if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash) return;
  e.preventDefault();
  navigate(`${url.pathname}${url.search}`);
}

/**
 * The current page. The address is read on every render (never a value remembered from an older
 * version of this code), and a change of address re-renders.
 */
export function useRoute(): Route {
  const [, setTick] = useState(0);
  useEffect(() => {
    const old = legacyAddress(window.location.href);
    if (old) window.history.replaceState(null, '', old);
    let last = parseRoute(currentAddress()).page;
    const follow = () => {
      const next = parseRoute(currentAddress());
      // On wide screens a subscription opens beside the list: keep the list where it was.
      const family = (p: Route['page']) => p === 'subscriptions' || p === 'subscription';
      const besideList = family(last) && family(next.page) && window.matchMedia(WIDE).matches;
      last = next.page;
      setTick((t) => t + 1);
      if (!besideList) window.scrollTo({ top: 0 });
    };
    window.addEventListener('popstate', follow);
    window.addEventListener(NAVIGATE, follow);
    document.addEventListener('click', followLinks);
    if (old) follow();
    return () => {
      window.removeEventListener('popstate', follow);
      window.removeEventListener(NAVIGATE, follow);
      document.removeEventListener('click', followLinks);
    };
  }, []);
  return parseRoute(legacyAddress(window.location.href) ?? currentAddress());
}
