import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchAccounts,
  fetchPriceIncreases,
  fetchRates,
  fetchSavings,
  fetchSpending,
  fetchSubscriptionSources,
  withSources,
  fromConnectedInbox,
  setDisplayCurrency,
  type PriceIncrease,
  type Savings,
} from './shared/api/data';
import {
  DEFAULT_CURRENCY,
  fetchDisplayCurrency,
  ratesNeedRefresh,
  refreshRates,
  savingsIn,
  spendingIn,
} from './currency';
import {
  fetchAwaitingProof,
  fetchCardRoutes,
  type CardRoute,
} from './shared/api/cancellation';
import { fetchActiveTrials, type Trial } from './shared/api/trials';
import type { Rates } from './shared/lib/money';
import { withTimeout } from './shared/lib/timeout';
import type { GmailAccount, SpendingSummary, SyncStatus, TraceUser } from './shared/types';
import { cleanAddress, signInError, signInWithGoogle, signOut } from './auth';
import { continueWithGoogle, googleClientId, preloadGoogle } from './googleSignIn';
import {
  addressAfterAuth,
  callbackErrorCode,
  flushAuthEvents,
  followAuth,
  sessionOutcome,
  sessionRetryDelay,
  trackAuth,
} from './authSession';
import {
  atInboxLimit,
  connectErrorMessage,
  disconnectInbox,
  gmailReturnOf,
  startGmailConnect,
  startScan,
} from './gmail';
import { fetchAllSubscriptions, fetchMyPlan, type MyPlan, type WebSubscription } from './data';
import { fetchTrialsGate, fetchUpcomingGate, type TrialsGate, type UpcomingGate } from './freemium';
import { dismissAlerts, fetchAlerts, markAlertsOpened, markAlertsRead, type Alert } from './alerts';
import { fetchActivity, fetchBankCharges, type ActivityItem, type BankCharge } from './payments';
import { reportCancelled } from './cancel';
import {
  continueFromExtension,
  extensionUser,
  mayAskExtension,
  signInFromDashboardOpen,
  type ExtensionUser,
} from './extension';
import { supabase } from './supabase';
import { fetchDiscovery, type Discovery } from './discovery';
import { legacyAddress, navigate, parseRoute, routeHref } from './route';
import { clearDashboardCopies, readDashboardCopy, savedSessionUser, writeDashboardCopy } from './loadCache';
import { errorKind, requestId, sinceStart, trackLoad, watchPageErrors } from './loadTiming';

/** A burst of changes (a scan saving many rows) becomes one reload. */
const LIVE_DEBOUNCE_MS = 800;
/** Coming back to the tab reloads, at most this often. */
const FOCUS_RELOAD_MS = 60_000;
/** While an inbox is being read, check for new results this often. */
const SCANNING_REFRESH_MS = 15_000;
/** Otherwise refresh this often while the tab is visible (and whenever it comes back into view). */
const IDLE_REFRESH_MS = 5 * 60_000;
/** Reading the saved session (which may renew it over the network) gets this long, then Try again. */
export const SESSION_TIMEOUT_MS = 10_000;
/** One optional part of the dashboard (alerts, savings…) gets this long; then the page shows without it. */
export const PART_TIMEOUT_MS = 8_000;
/** A refresh behind a saved copy taking longer than this says so on the page. */
const SLOW_REFRESH_MS = 4_000;
/**
 * The two requests the page can't show without (the inbox list and the subscriptions). Right after
 * sign-in the backend is at its busiest (connecting Gmail, starting the scan) and one of them can hit
 * the database's 8 s limit: each try gets this long, and a failure is tried again after these waits
 * before the page says Try again.
 */
export const ESSENTIAL_TIMEOUT_MS = 10_000;
export const ESSENTIAL_RETRY_MS = [1_000, 3_000];
/** The whole load: room for every try of the essential requests (10 + 1 + 10 + 3 + 10 s). */
export const LOAD_LIMIT_MS = 36_000;

/** `work` with its own time limit, tried again after each wait in ESSENTIAL_RETRY_MS while `current()`. */
async function essential<T>(name: string, work: () => Promise<T>, current: () => boolean): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await withTimeout(work(), ESSENTIAL_TIMEOUT_MS, name);
    } catch (caught) {
      const wait = ESSENTIAL_RETRY_MS[attempt];
      if (wait === undefined || !current()) throw caught;
      console.warn(`[trace] ${name} failed, trying again in ${wait}ms`, errorKind(caught));
      await new Promise((done) => setTimeout(done, wait));
    }
  }
}

/** The parts that can fail on their own, in words for the "didn't load" line. */
export const PART_LABELS: Record<string, string> = {
  totals: 'monthly total',
  trials: 'free trials',
  savings: 'savings',
  plan: 'plan',
  cancellation: 'cancellation options',
  price_increases: 'price increases',
  alerts: 'alerts',
  activity: 'payment activity',
  bank_charges: 'bank charges',
  upcoming: 'upcoming charges',
  discovery: 'monthly and yearly summary',
  currency: 'display currency',
  inboxes: 'inbox names',
};

export type Dashboard = {
  /**
   * The display currency (profiles.currency): every amount on every page is shown in it, converted
   * from the currency it was billed in. Never empty: USD until the user picks another.
   */
  currency: string;
  accounts: GmailAccount[];
  /** The server's totals (get_totals_for) for the selected inbox, or null when it has none. */
  spending: SpendingSummary | null;
  /** Every Home row, active or not, with the inboxes that found it. */
  subscriptions: WebSubscription[];
  rates: Rates | null;
  trials: Trial[];
  savings: Savings | null;
  plan: MyPlan | null;
  /** Cancel (a verified page that cancels it) or Review, per subscription id. */
  cardRoutes: Record<string, CardRoute>;
  /** Cancellation asked for; waiting for the provider's email before anything counts. */
  awaitingProof: string[];
  /** Verified subscriptions whose latest charge is higher than the one before. */
  priceIncreases: PriceIncrease[];
  /** The phone app's notification list (null when it couldn't be read). */
  alerts: Alert[] | null;
  /** The phone app's activity feed: charges, failures, renewals… (null when it couldn't be read). */
  activity: ActivityItem[] | null;
  /**
   * True while the activity feed is still on its way: it is the slowest read (about 5 s), so the page
   * shows without it and it fills in when it arrives.
   */
  activityLoading?: boolean;
  /** Bank and card charges (get_bank_charges); null before that database update or on an error. */
  bankCharges: BankCharge[] | null;
  /** What Free doesn't show of the upcoming charges (null before the database update or on an error). */
  upcomingGate: UpcomingGate | null;
  /** The same for free trials. */
  trialsGate: TrialsGate | null;
  /** Monthly and yearly figures and the yearly list (get_discovery_summary); null before that update. */
  discovery?: Discovery | null;
  /** Parts that didn't load this time (keys of PART_LABELS); the rest of the page still shows. */
  failed?: string[];
  at: string;
};

export type DashState =
  | { kind: 'not-configured' }
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  /** user null: the saved session itself couldn't be read (Try again reloads the page). */
  | { kind: 'error'; user: TraceUser | null; offline: boolean }
  | {
      kind: 'ready';
      user: TraceUser;
      data: Dashboard;
      sync: SyncStatus;
      selectedInbox: string | null;
      /**
       * 'failed': the last refresh failed, so these are the figures from data.at. 'slow': a saved copy
       * is shown and its refresh is taking a while. null: current.
       */
      stale: 'failed' | 'slow' | null;
    };

export type DashActions = {
  signIn: () => void;
  /** Signs this site in as the Trace extension's account (one-time code; see extension.ts). */
  continueAsExtension: () => void;
  signOut: () => void;
  /** Adds an inbox (chooseAccount) or reconnects one (loginHint). Leaves for Google on success. */
  connectGmail: (options: { loginHint?: string; chooseAccount?: boolean }) => void;
  /** Stops reading one inbox; what Trace found in it stays. */
  disconnectGmail: (accountId: string, keepData: boolean) => void;
  /** Alerts: mark read (ids or all), opened (followed), or dismiss; then the list reloads. */
  alerts: {
    read: (ids: string[] | 'all') => void;
    opened: (ids: string[]) => void;
    dismiss: (ids: string[]) => void;
  };
  selectInbox: (id: string | null) => void;
  /**
   * Shows every amount in another currency at once (saved rates), saves it on the profile and
   * reloads Trace's totals. Never reads Gmail again.
   */
  setCurrency: (code: string) => void;
  /** "I've cancelled it": recorded as waiting for the provider's email, never as cancelled. */
  reportCancelled: (subscriptionId: string) => void;
  retry: () => void;
  /** Shows a short message (after a review is saved, say). */
  notify: (text: string) => void;
  dismissNotice: () => void;
};

export type Notice = { tone: 'error' | 'info'; text: string } | null;

function toUser(user: User): TraceUser {
  const meta = user.user_metadata as { full_name?: unknown; name?: unknown };
  const name =
    typeof meta.full_name === 'string' ? meta.full_name : typeof meta.name === 'string' ? meta.name : null;
  return { email: user.email ?? '', name: name?.split(' ')[0] ?? null };
}

/** The extension is asked about Open Full Dashboard once per page load (not again on a re-mount). */
let openAsked = false;
function takeOpenAsk(): boolean {
  if (openAsked) return false;
  openAsked = true;
  return true;
}

export function useDashboard(): {
  state: DashState;
  busy: string | null;
  notice: Notice;
  actions: DashActions;
  /** The Trace extension's signed-in account in this Chrome, or null. */
  extension: ExtensionUser | null;
} {
  // The account this browser was signed in as shows at once (with its saved copy); the session check
  // below confirms it, or signs out.
  const [saved] = useState(() =>
    supabase && typeof window !== 'undefined' ? savedSessionUser(window.location.href) : null,
  );
  const [user, setUser] = useState<TraceUser | null | undefined>(supabase ? saved?.user : null);
  const [userId, setUserId] = useState<string | null>(saved?.id ?? null);
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sessionStuck, setSessionStuck] = useState(false);
  /** The session check (or an auth event) has answered: only then is the address changed for the user. */
  const [confirmed, setConfirmed] = useState(false);
  const [slow, setSlow] = useState(false);
  const dataRef = useRef<{ data: Dashboard; inbox: string | null } | null>(null);
  const inflight = useRef<{ promise: Promise<void>; inbox: string | null; id: number } | null>(null);
  const timing = useRef<{ session?: number; cached?: number; fresh?: number; sent: boolean }>({ sent: false });
  /** When a load last finished (or a tab-return reload started): the tab coming back skips a reload within a minute. */
  const lastLoadAt = useRef(0);
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && !navigator.onLine);
  /** 'sign-in', 'gmail', or 'disconnect:<id>' while that runs. */
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [selectedInbox, setSelectedInbox] = useState<string | null>(null);
  /** Signed out on load: asking the Trace extension whether it opened this tab (Open Full Dashboard). */
  const [handingOff, setHandingOff] = useState(() => mayAskExtension());
  const inboxRef = useRef<string | null>(null);
  const loadId = useRef(0);

  /** Checks the session again now (Try again, back online); set by the session effect. */
  const recheckSession = useRef<() => void>(() => undefined);

  // Session: read once (this also finishes a Google sign-in returning with ?code=), then follow it.
  // "Couldn't reach Trace" (an expired session whose renewal failed on the network) is never taken
  // for signed out: the saved account and its copy stay, and the check is tried again by itself.
  useEffect(() => {
    if (!supabase) return;
    const client = supabase;
    let live = true;
    let answered = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const returnedError = signInError(window.location.href);
    if (returnedError) trackAuth('callback', callbackErrorCode(window.location.href) ?? 'error');
    // Back from Google's Gmail permission page (gmail-oauth-callback added only a status, an inbox
    // id or a reason: never a token).
    const gmail = gmailReturnOf(window.location.href);
    // Connected: straight to the dashboard, where the scan's real progress shows. A failure goes to
    // the Gmail accounts page, where it can be tried again.
    if (gmail) navigate(routeHref({ page: gmail.status === 'connected' ? 'overview' : 'accounts' }), { replace: true });
    watchPageErrors();
    const started = sinceStart();

    /** Opened from the extension's Open Full Dashboard: the same account as the extension. Asked once per page load. */
    const askOpen = async (signedInAs: string | null): Promise<void> => {
      if (gmail || returnedError || !takeOpenAsk()) return;
      const opened = await signInFromDashboardOpen(signedInAs, () => {
        // Another account was signed in here: its saved copy goes, and the loading frame shows
        // (not the sign-in page) until the extension's account is in.
        clearDashboardCopies();
        setHandingOff(true);
      }).catch((caught: unknown) => {
        trackAuth('open', errorKind(caught));
        return { status: 'none' } as const;
      });
      if (!live) return;
      // Signed in already: the switch (if any) is over, whatever its result.
      if (signedInAs) setHandingOff(false);
      if (opened.status === 'signed-in') navigate(opened.destination, { replace: true });
      else if (opened.status === 'error') {
        trackAuth('open', 'failed');
        setNotice({ tone: 'error', text: opened.message });
      }
    };

    /** The first definite answer (signed in or signed out): the one-time work for this page load. */
    const firstAnswer = async (session: Session | null): Promise<void> => {
      answered = true;
      timing.current.session = sinceStart() - started;
      setSessionStuck(false);
      setConfirmed(true);
      if (!session) clearDashboardCopies();
      else flushAuthEvents();
      if (session) {
        // Signed in already: the dashboard shows now; the extension is asked alongside.
        void askOpen(session.user.id);
      } else {
        // Signed out: ask the extension before showing the sign-in page (the loading frame stays).
        await askOpen(null);
        if (!live) return;
      }
      setHandingOff(false);
      if (!session && (await client.auth.getSession().then((r) => !!r.data.session, () => false))) {
        // The extension's account came in meanwhile: the auth event has set it.
        return;
      }
      if (!live) return;
      setUser(session ? toUser(session.user) : null);
      setUserId(session?.user.id ?? null);
      if (gmail?.status === 'connected' && session) {
        await startScan(gmail.accountId);
        setNotice({ tone: 'info', text: 'Gmail connected. Trace is reading it now; subscriptions appear as they’re confirmed.' });
      } else if (gmail?.status === 'error') {
        console.error('[gmail] connection failed', gmail.reason);
        setNotice({ tone: 'error', text: connectErrorMessage(gmail.reason) });
      } else if (!gmail && returnedError && !session) {
        const reset = parseRoute(legacyAddress(window.location.href) ?? window.location.pathname).page === 'reset-password';
        setNotice({
          tone: 'error',
          text: reset
            ? 'That password reset link has expired or was already used. Ask for a new one.'
            : 'Sign-in didn’t finish. Try again.',
        });
      }
      if (!gmail) {
        const clean = cleanAddress(window.location.href);
        if (clean) window.history.replaceState(null, '', clean);
      }
    };

    const scheduleRetry = () => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(() => void check(), sessionRetryDelay(attempt++));
    };

    const check = async (): Promise<void> => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      let result: Awaited<ReturnType<typeof client.auth.getSession>>;
      try {
        // Never wait forever: renewing an expired session is a network call that can stall.
        result = await withTimeout(client.auth.getSession(), SESSION_TIMEOUT_MS, 'session');
      } catch (caught) {
        if (!live || answered) return;
        // With a saved account, its copy stays on screen; without one, the page says Trace can't be
        // reached instead of staying blank. Tried again by itself.
        if (attempt === 0) {
          trackLoad('dashboard_error', { step: 'session', error_code: errorKind(caught) });
          trackAuth('session', 'timeout');
        }
        setHandingOff(false);
        setSessionStuck(true);
        scheduleRetry();
        return;
      }
      if (!live || answered) return;
      const outcome = sessionOutcome(result);
      if (outcome === 'unreachable') {
        if (attempt === 0) trackAuth('session', 'unreachable');
        setHandingOff(false);
        setSessionStuck(true);
        scheduleRetry();
        return;
      }
      await firstAnswer(result.data.session);
    };
    recheckSession.current = () => {
      if (!answered) {
        attempt = 0;
        void check();
      }
    };
    void check();

    const unfollow = followAuth(client, (event: AuthChangeEvent, session: Session | null) => {
      // The first session check above answers for the page load (INITIAL_SESSION would say "signed
      // out" while a renewal is only waiting for the network).
      if (event === 'INITIAL_SESSION') return;
      if (session) {
        setSessionStuck(false);
        if (!answered) {
          // Renewed by supabase-js once the network came back: the waiting check is no longer needed.
          void firstAnswer(session);
          return;
        }
      }
      setConfirmed(true);
      setUser(session ? toUser(session.user) : null);
      setUserId(session?.user.id ?? null);
      if (event === 'SIGNED_IN') flushAuthEvents();
      // Signed out: back to the start address, so the next sign-in lands on Overview, not on the last
      // account's page.
      const next = addressAfterAuth({ confirmed: true, signedIn: !!session, signedOutEvent: event === 'SIGNED_OUT' }, window.location.pathname);
      if (event === 'SIGNED_OUT' && next) navigate(next, { replace: true });
    });
    const onOnline = () => recheckSession.current();
    window.addEventListener('online', onOnline);
    return () => {
      live = false;
      if (retryTimer) clearTimeout(retryTimer);
      window.removeEventListener('online', onOnline);
      unfollow();
    };
  }, []);

  // The sign-in page: Google's script loads ahead of the click (a window opened later can be blocked).
  useEffect(() => {
    if (user === null) preloadGoogle();
  }, [user]);

  // Signed in (confirmed by the session check, never only by the saved copy): the start address becomes
  // /overview, replacing it in history so Back doesn't return to it. A page opened on purpose
  // (/plans, a subscription) stays where it is.
  useEffect(() => {
    const next = addressAfterAuth({ confirmed, signedIn: !!user }, window.location.pathname);
    if (next) navigate(next, { replace: true });
  }, [confirmed, user]);

  // The extension's account, asked again whenever this site's sign-in changes or the tab comes back.
  const [extension, setExtension] = useState<ExtensionUser | null>(null);
  useEffect(() => {
    let live = true;
    const ask = () => void extensionUser().then((e) => live && setExtension(e));
    ask();
    const onVisible = () => document.visibilityState === 'visible' && ask();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId]);

  /**
   * Loads the dashboard. A load already running for the same inbox is shared, not repeated (the
   * timer, the tab coming back and a live change can all ask at once); `fresh` starts a new one
   * (after a change the user made, or Retry). Only the inbox list and the subscriptions are needed to
   * show the page; every other part has its own time limit and, if it fails, the page shows without
   * it and says so.
   */
  const load = useCallback((fresh = false): Promise<void> => {
    const inbox = inboxRef.current;
    if (!fresh && inflight.current && inflight.current.inbox === inbox) return inflight.current.promise;
    const id = ++loadId.current;
    const rid = requestId();
    const started = sinceStart();
    setLoading(true);
    const promise = (async () => {
      const failedParts: string[] = [];
      /** An optional part: its own time limit; on failure, `fallback` and its name in failedParts. */
      const part = <T,>(name: string, work: Promise<T>, fallback: T): Promise<T> =>
        withTimeout(work, PART_TIMEOUT_MS, name).catch((caught: unknown) => {
          failedParts.push(name);
          console.warn(`[trace] ${rid} ${name} not loaded`, errorKind(caught));
          return fallback;
        });
      // The previous figures for the same inbox stand in for a total that didn't load this time.
      const previous = dataRef.current && dataRef.current.inbox === inbox ? dataRef.current.data : null;
      try {
        // Inboxes first: the total counts only connected inboxes (plus hand-added subscriptions).
        const current = () => id === loadId.current;
        const accountsLoad = essential('accounts', fetchAccounts, current);
        // The slowest read: started with the rest, but the page doesn't wait for it.
        const activityLoad = part('activity', fetchActivity(), previous?.activity ?? null);
        const trialsLoad = fetchTrialsGate().catch(() => null);
        const [
          currency,
          accounts,
          spending,
          rows,
          sources,
          rates,
          trials,
          savings,
          plan,
          cardRoutes,
          awaitingProof,
          priceIncreases,
          alerts,
          bankCharges,
          upcomingGate,
          trialsGated,
          discovery,
        ] = await withTimeout(
          Promise.all([
            part('currency', fetchDisplayCurrency(), null),
            accountsLoad,
            accountsLoad.then((list) =>
              part('totals', fetchSpending(inbox, list.map((a) => a.id)), previous?.spending ?? null),
            ),
            essential('subscriptions', fetchAllSubscriptions, current),
            part('inboxes', fetchSubscriptionSources(), new Map<string, string[]>()),
            // Never fails: without fresh rates the saved ones (or none) are used, and that is shown.
            fetchRates().catch(() => null),
            // Trials come from get_trials_gate; before that database update, read as before.
            part(
              'trials',
              trialsLoad.then((gated) => (gated ? gated.trials : fetchActiveTrials())),
              previous?.trials ?? ([] as Trial[]),
            ),
            part('savings', fetchSavings(), previous?.savings ?? null),
            part('plan', fetchMyPlan(), previous?.plan ?? null),
            part('cancellation', fetchCardRoutes(), previous?.cardRoutes ?? ({} as Record<string, CardRoute>)),
            part('cancellation', fetchAwaitingProof(), previous?.awaitingProof ?? ([] as string[])),
            part('price_increases', fetchPriceIncreases(), previous?.priceIncreases ?? ([] as PriceIncrease[])),
            part('alerts', fetchAlerts(), previous?.alerts ?? null),
            part('bank_charges', fetchBankCharges(), previous?.bankCharges ?? null),
            part('upcoming', fetchUpcomingGate(), previous?.upcomingGate ?? null),
            withTimeout(trialsLoad, PART_TIMEOUT_MS, 'trials').catch(() => null),
            part('discovery', fetchDiscovery(), previous?.discovery ?? null),
          ]),
          LOAD_LIMIT_MS,
          'load',
        );
        if (id !== loadId.current) return;
        // Subscriptions found only by a disconnected inbox are kept in the database but not shown.
        const connected = new Set(accounts.map((a) => a.id));
        const withInboxes = (withSources(rows, sources, accounts) as WebSubscription[]).filter((s) =>
          fromConnectedInbox(s, connected),
        );
        const shownIds = new Set(withInboxes.map((s) => s.id));
        if (inbox && !accounts.some((a) => a.id === inbox)) {
          inboxRef.current = null;
          setSelectedInbox(null);
        }
        // The server's totals are in the profile currency. Read separately, the two can disagree for a
        // moment (a change on another device): the totals are then shown converted, never mixed.
        const display = currency ?? previous?.currency ?? spending?.monthly.currency ?? DEFAULT_CURRENCY;
        const next: Dashboard = {
          currency: display,
          accounts,
          spending: spendingIn(spending, display, rates),
          subscriptions: withInboxes,
          rates,
          trials: trials.filter((t) => t.accountIds.length === 0 || t.accountIds.some((a) => connected.has(a))),
          savings: savingsIn(savings, display, rates),
          plan,
          cardRoutes,
          awaitingProof,
          priceIncreases: priceIncreases.filter((p) => shownIds.has(p.subscriptionId)),
          alerts,
          activity: previous?.activity ?? null,
          activityLoading: true,
          bankCharges,
          upcomingGate,
          trialsGate: trialsGated?.gate ?? previous?.trialsGate ?? null,
          discovery,
          failed: [...new Set(failedParts)],
          at: new Date().toISOString(),
        };
        dataRef.current = { data: next, inbox };
        lastLoadAt.current = Date.now();
        setData(next);
        setFailed(false);
        setLoading(false);
        // The activity feed fills in when it arrives (it has its own time limit, like every part).
        const activity = await activityLoad;
        if (id !== loadId.current) return;
        const failedNow = [...new Set(failedParts)];
        const full: Dashboard = { ...next, activity, activityLoading: false, failed: failedNow };
        dataRef.current = { data: full, inbox };
        setData((d) => (d ? { ...d, activity, activityLoading: false, failed: failedNow } : full));
        // Kept for the next visit: every inbox only, and only when every part loaded.
        const uid = (await supabase?.auth.getSession())?.data.session?.user.id;
        // A saved copy never opens the one-time summary again: only a fresh answer from the server does.
        if (uid && inbox == null && failedParts.length === 0)
          writeDashboardCopy(uid, full.discovery ? { ...full, discovery: { ...full.discovery, showMoment: false } } : full);
        const ms = sinceStart() - started;
        console.info(`[trace] ${rid} load ${ms}ms`, failedParts.length ? `failed: ${failedParts.join(',')}` : 'ok');
        if (!timing.current.sent) {
          timing.current.sent = true;
          timing.current.fresh = sinceStart();
          trackLoad('dashboard_loaded', {
            request_id: rid,
            ms_session: timing.current.session ?? -1,
            ms_cached: timing.current.cached ?? -1,
            ms_fresh: timing.current.fresh,
            ms_load: ms,
            failed_count: failedParts.length,
            ...(failedParts.length ? { step: failedParts.slice(0, 4).join(',') } : {}),
          });
        }
      } catch (caught) {
        if (id !== loadId.current) return;
        const kind = errorKind(caught);
        console.error(`[trace] ${rid} load failed after ${sinceStart() - started}ms`, kind);
        trackLoad('dashboard_error', { step: 'load', error_code: kind, request_id: rid });
        setFailed(true);
      } finally {
        if (id === loadId.current) setLoading(false);
        if (inflight.current?.id === id) inflight.current = null;
      }
    })();
    inflight.current = { promise, inbox, id };
    return promise;
  }, []);

  // Exchange rates more than a day old: ask the backend to refresh them once (it fetches at most
  // every 12 hours for everyone), then load again if it saved new ones.
  const ratesAsked = useRef(false);
  useEffect(() => {
    if (!data || ratesAsked.current || !ratesNeedRefresh(data.rates)) return;
    ratesAsked.current = true;
    void refreshRates().then((updated) => updated && void load());
  }, [data, load]);

  // Data loaded by an older version of this page (open while it was updated) lacks the newer parts:
  // load again instead of showing those pages as empty.
  useEffect(() => {
    if (data && (data.currency === undefined || data.alerts === undefined || data.activity === undefined || data.bankCharges === undefined)) void load();
  }, [data, load]);

  // A different account (or signing out) never shows the previous account's data. The last copy this
  // browser saved for this account shows at once; the fresh load replaces it.
  useEffect(() => {
    loadId.current++;
    inflight.current = null;
    inboxRef.current = null;
    dataRef.current = null;
    setSelectedInbox(null);
    setFailed(false);
    const copy = userId ? readDashboardCopy<Dashboard>(userId) : null;
    setData(copy);
    if (copy) {
      dataRef.current = { data: copy, inbox: null };
      timing.current.cached ??= sinceStart();
    }
    if (userId) void load();
  }, [userId, load]);

  // A saved copy whose refresh is slow says so (only after a few seconds: a quick refresh never flickers).
  useEffect(() => {
    setSlow(false);
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), SLOW_REFRESH_MS);
    return () => clearTimeout(timer);
  }, [loading]);

  // Back to the tab: the plan may have changed elsewhere (bought on another device, refunded,
  // expired). Everything is read again, the plan and what it shows included, at most once a minute.
  useEffect(() => {
    if (!userId) return;
    const onVisible = () => {
      // Data loaded less than a minute ago (by any load, the first one included) is fresh enough.
      if (document.visibilityState !== 'visible' || Date.now() - lastLoadAt.current < FOCUS_RELOAD_MS) return;
      lastLoadAt.current = Date.now();
      void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [userId, load]);

  // Live: new exchange rates (saved by the backend's hourly job) reload, so every converted amount
  // and total follows the new rates without waiting for the timer. One reload per batch of rows.
  useEffect(() => {
    if (!supabase || !userId) return;
    const client = supabase;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const channel = client
      .channel(`web-rates:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'exchange_rates' }, () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void load(), LIVE_DEBOUNCE_MS * 2);
      })
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void client.removeChannel(channel);
    };
  }, [userId, load]);

  // Live: a change to one of this user's Home rows reloads (the event is only a signal).
  useEffect(() => {
    if (!supabase || !userId) return;
    const client = supabase;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const changed = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), LIVE_DEBOUNCE_MS);
    };
    const channel = client
      .channel(`web-home:${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'subscriptions', filter: `user_id=eq.${userId}` },
        changed,
      )
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void client.removeChannel(channel);
    };
  }, [userId, load]);

  const scanning = data?.accounts.some((a) => a.scanning) ?? false;
  useEffect(() => {
    if (!userId) return;
    const timer = setInterval(
      () => document.visibilityState === 'visible' && void load(),
      scanning ? SCANNING_REFRESH_MS : IDLE_REFRESH_MS,
    );
    // Coming back to the tab is handled once, above (at most once a minute): not again here.
    const onOnline = () => {
      setOffline(false);
      void load();
    };
    const onOffline = () => setOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [userId, scanning, load]);

  const actions: DashActions = {
    signIn: () => {
      if (busy) return;
      setBusy('sign-in');
      setNotice(null);
      // On success the browser leaves for Google; it only comes back here on an error.
      const redirect = () =>
        signInWithGoogle().then((r) => {
          if (r) {
            trackAuth('google', 'redirect_start');
            setBusy(null);
            setNotice({ tone: 'error', text: r.error });
          }
        });
      // One Google window: sign in and connect the Gmail account signed in with (googleSignIn.ts).
      if (!googleClientId) {
        void redirect();
        return;
      }
      void continueWithGoogle(googleClientId)
        .then((r) => {
          if (r.status === 'blocked') {
            // Chrome didn't let Google's window open: the full-page Google sign-in instead.
            trackAuth('google', 'popup_blocked');
            return redirect().then(() => 'left' as const);
          }
          if (r.status === 'connected') {
            // The scan starts in the background; the dashboard loads on the auth event.
            void startScan(r.accountId).then(() => load(true));
            setNotice({ tone: 'info', text: 'Gmail connected. Scanning now.' });
          } else if (r.status === 'signed-in' && r.reason === 'inbox_limit') {
            setNotice({ tone: 'info', text: connectErrorMessage('inbox_limit') });
          } else if (r.status === 'signed-in' && r.reason === 'link_timeout') {
            trackAuth('google', 'link_timeout');
          } else if (r.status === 'error') {
            trackAuth('google', r.reason);
            setNotice({ tone: 'error', text: r.message });
          }
          return 'done' as const;
        })
        .catch((caught: unknown) => {
          trackAuth('google', errorKind(caught));
          setNotice({ tone: 'error', text: 'Could not sign in with Google. Try again.' });
          return 'done' as const;
        })
        .then((how) => {
          if (how !== 'left') setBusy(null);
        });
    },
    connectGmail: (options) => {
      if (busy) return;
      // Free with its one inbox in use: say so here; the server would refuse it anyway.
      if (options.chooseAccount && atInboxLimit(data?.plan ?? null)) {
        setNotice({ tone: 'error', text: connectErrorMessage('inbox_limit') });
        return;
      }
      setBusy('gmail');
      setNotice(null);
      void startGmailConnect(options).then((r) => {
        if (r) {
          setBusy(null);
          setNotice({ tone: 'error', text: r.error });
        }
      });
    },
    disconnectGmail: (accountId, keepData) => {
      if (busy) return;
      setBusy(`disconnect:${accountId}`);
      setNotice(null);
      void disconnectInbox(accountId, keepData).then(async (r) => {
        if (!r) await load();
        setBusy(null);
        setNotice(
          r
            ? { tone: 'error', text: r.error }
            : {
                tone: 'info',
                text: keepData
                  ? 'Inbox disconnected. What Trace found in it stays.'
                  : 'Inbox disconnected and its data deleted.',
              },
        );
      });
    },
    continueAsExtension: () => {
      if (busy) return;
      setBusy('sign-in');
      setNotice(null);
      // The account on this site is left only once the extension's code proved good (extension.ts).
      void continueFromExtension()
        .catch((caught: unknown) => ({ error: 'The Trace extension couldn’t sign you in here. Sign in below instead.', reason: errorKind(caught) }))
        .then((r) => {
          setBusy(null);
          if (r) {
            trackAuth('switch', r.reason);
            setNotice({ tone: 'error', text: r.error });
          } else {
            clearDashboardCopies();
            navigate(routeHref({ page: 'overview' }), { replace: true });
          }
        });
    },
    signOut: () => {
      clearDashboardCopies();
      void signOut().catch((caught: unknown) => trackAuth('sign_out', errorKind(caught)));
    },
    reportCancelled: (subscriptionId) => {
      if (busy) return;
      setBusy(`cancel:${subscriptionId}`);
      setNotice(null);
      void reportCancelled(subscriptionId).then(async (r) => {
        if (!r) await load();
        setBusy(null);
        setNotice(
          r
            ? { tone: 'error', text: r.error }
            : { tone: 'info', text: 'Noted. Trace marks it cancelled when the provider’s email arrives.' },
        );
      });
    },
    alerts: {
      // Shown at once; the server's answer replaces it on the reload.
      read: (ids) => {
        setData((d) =>
          d?.alerts
            ? { ...d, alerts: d.alerts.map((a) => (ids === 'all' || ids.includes(a.id) ? { ...a, read: true } : a)) }
            : d,
        );
        void markAlertsRead(ids).catch(() => setNotice({ tone: 'error', text: 'Alerts not updated. Try again.' })).finally(() => void load());
      },
      opened: (ids) => {
        setData((d) => (d?.alerts ? { ...d, alerts: d.alerts.map((a) => (ids.includes(a.id) ? { ...a, read: true } : a)) } : d));
        void markAlertsOpened(ids).catch(() => null);
      },
      dismiss: (ids) => {
        setData((d) => (d?.alerts ? { ...d, alerts: d.alerts.filter((a) => !ids.includes(a.id)) } : d));
        void dismissAlerts(ids).catch(() => setNotice({ tone: 'error', text: 'Alert not removed. Try again.' })).finally(() => void load());
      },
    },
    selectInbox: (id) => {
      inboxRef.current = id;
      setSelectedInbox(id);
      void load(true);
    },
    setCurrency: (code) => {
      if (!data || code === data.currency || busy === 'currency') return;
      const before = data;
      // At once, with the saved rates: every page converts from the billed amounts; the server's
      // totals are converted until its answer in the new currency arrives.
      setData({
        ...data,
        currency: code,
        spending: spendingIn(data.spending, code, data.rates),
        savings: savingsIn(data.savings, code, data.rates),
      });
      setBusy('currency');
      setNotice(null);
      void setDisplayCurrency(code)
        .then(
          async () => {
            await load();
            setNotice({ tone: 'info', text: `Amounts are now shown in ${code}.` });
          },
          () => {
            setData(before);
            setNotice({ tone: 'error', text: 'Currency not saved. Check your connection and try again.' });
          },
        )
        .finally(() => setBusy(null));
    },
    // A session that couldn't be read is checked again (the page also does that by itself).
    retry: () => (sessionStuck ? recheckSession.current() : void load(true)),
    notify: (text) => setNotice({ tone: 'info', text }),
    dismissNotice: () => setNotice(null),
  };

  let state: DashState;
  if (!supabase) state = { kind: 'not-configured' };
  else if (user === undefined)
    state = sessionStuck || offline ? { kind: 'error', user: null, offline } : { kind: 'loading' };
  else if (user === null) state = handingOff ? { kind: 'loading' } : { kind: 'signed-out' };
  else if (!data)
    // A session check that stalled behind the saved account: Try again, never an endless skeleton.
    state = failed || offline || sessionStuck ? { kind: 'error', user, offline } : { kind: 'loading' };
  else
    state = {
      kind: 'ready',
      user,
      data,
      selectedInbox,
      sync: offline ? { state: 'offline' } : loading ? { state: 'syncing' } : { state: 'synced', at: data.at },
      stale: failed || offline ? 'failed' : loading && slow ? 'slow' : null,
    };

  return { state, busy, notice, actions, extension };
}
