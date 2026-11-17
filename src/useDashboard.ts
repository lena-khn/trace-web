import type { User } from '@supabase/supabase-js';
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
import { LOAD_TIMEOUT_MS, withTimeout } from './shared/lib/timeout';
import type { GmailAccount, SpendingSummary, SyncStatus, TraceUser } from './shared/types';
import { cleanAddress, signInError, signInWithGoogle, signOut } from './auth';
import { continueWithGoogle, googleClientId } from './googleSignIn';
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
import { continueFromExtension, extensionUser, type ExtensionUser } from './extension';
import { supabase } from './supabase';
import { legacyAddress, navigate, parseRoute, routeHref } from './route';

/** A burst of changes (a scan saving many rows) becomes one reload. */
const LIVE_DEBOUNCE_MS = 800;
/** Coming back to the tab reloads, at most this often. */
const FOCUS_RELOAD_MS = 60_000;
/** While an inbox is being read, check for new results this often. */
const SCANNING_REFRESH_MS = 15_000;
/** Otherwise refresh this often while the tab is visible (and whenever it comes back into view). */
const IDLE_REFRESH_MS = 5 * 60_000;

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
  /** Bank and card charges (get_bank_charges); null before that database update or on an error. */
  bankCharges: BankCharge[] | null;
  /** What Free doesn't show of the upcoming charges (null before the database update or on an error). */
  upcomingGate: UpcomingGate | null;
  /** The same for free trials. */
  trialsGate: TrialsGate | null;
  at: string;
};

export type DashState =
  | { kind: 'not-configured' }
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'error'; user: TraceUser; offline: boolean }
  | {
      kind: 'ready';
      user: TraceUser;
      data: Dashboard;
      sync: SyncStatus;
      selectedInbox: string | null;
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

export function useDashboard(): {
  state: DashState;
  busy: string | null;
  notice: Notice;
  actions: DashActions;
  /** The Trace extension's signed-in account in this Chrome, or null. */
  extension: ExtensionUser | null;
} {
  const [user, setUser] = useState<TraceUser | null | undefined>(supabase ? undefined : null);
  const [userId, setUserId] = useState<string | null>(null);
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && !navigator.onLine);
  /** 'sign-in', 'gmail', or 'disconnect:<id>' while that runs. */
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [selectedInbox, setSelectedInbox] = useState<string | null>(null);
  const inboxRef = useRef<string | null>(null);
  const loadId = useRef(0);

  // Session: read once (this also finishes a Google sign-in returning with ?code=), then follow it.
  useEffect(() => {
    if (!supabase) return;
    const returnedError = signInError(window.location.href);
    // Back from Google's Gmail permission page (gmail-oauth-callback added only a status, an inbox
    // id or a reason: never a token).
    const gmail = gmailReturnOf(window.location.href);
    // Connected: straight to the dashboard, where the scan's real progress shows. A failure goes to
    // the Gmail accounts page, where it can be tried again.
    if (gmail) navigate(routeHref({ page: gmail.status === 'connected' ? 'overview' : 'accounts' }), { replace: true });
    void supabase.auth.getSession().then(async ({ data: s }) => {
      setUser(s.session ? toUser(s.session.user) : null);
      setUserId(s.session?.user.id ?? null);
      if (gmail?.status === 'connected' && s.session) {
        await startScan(gmail.accountId);
        setNotice({ tone: 'info', text: 'Gmail connected. Trace is reading it now; subscriptions appear as they’re confirmed.' });
      } else if (gmail?.status === 'error') {
        console.error('[gmail] connection failed', gmail.reason);
        setNotice({ tone: 'error', text: connectErrorMessage(gmail.reason) });
      } else if (!gmail && returnedError && !s.session) {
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
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session ? toUser(session.user) : null);
      setUserId(session?.user.id ?? null);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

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

  const load = useCallback(async () => {
    const id = ++loadId.current;
    const inbox = inboxRef.current;
    setLoading(true);
    try {
      // Inboxes first: the total counts only connected inboxes (plus hand-added subscriptions).
      const accountsLoad = fetchAccounts();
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
        activity,
        bankCharges,
        upcomingGate,
        trialsGated,
      ] = await withTimeout(
        Promise.all([
          fetchDisplayCurrency().catch(() => null),
          accountsLoad,
          accountsLoad.then((list) => fetchSpending(inbox, list.map((a) => a.id))),
          fetchAllSubscriptions(),
          fetchSubscriptionSources().catch(() => new Map<string, string[]>()),
          fetchRates(),
          // Trials come from get_trials_gate; before that database update, read as before.
          trialsLoad.then((gated) => (gated ? gated.trials : fetchActiveTrials().catch(() => [] as Trial[]))),
          fetchSavings().catch(() => null),
          fetchMyPlan().catch(() => null),
          fetchCardRoutes().catch(() => ({}) as Record<string, CardRoute>),
          fetchAwaitingProof().catch(() => [] as string[]),
          fetchPriceIncreases().catch(() => [] as PriceIncrease[]),
          fetchAlerts().catch(() => null),
          fetchActivity().catch(() => null),
          fetchBankCharges().catch(() => null),
          fetchUpcomingGate().catch(() => null),
          trialsLoad,
        ]),
        LOAD_TIMEOUT_MS,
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
      const display = currency ?? spending?.monthly.currency ?? DEFAULT_CURRENCY;
      setData({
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
        activity,
        bankCharges,
        upcomingGate,
        trialsGate: trialsGated?.gate ?? null,
        at: new Date().toISOString(),
      });
      setFailed(false);
    } catch (caught) {
      if (id !== loadId.current) return;
      console.error('[trace] load failed', caught instanceof Error ? caught.message : 'unknown');
      setFailed(true);
    } finally {
      if (id === loadId.current) setLoading(false);
    }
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

  // A different account (or signing out) never shows the previous account's data.
  useEffect(() => {
    loadId.current++;
    inboxRef.current = null;
    setSelectedInbox(null);
    setData(null);
    setFailed(false);
    if (userId) void load();
  }, [userId, load]);

  // Back to the tab: the plan may have changed elsewhere (bought on another device, refunded,
  // expired). Everything is read again, the plan and what it shows included, at most once a minute.
  const lastFocusLoad = useRef(0);
  useEffect(() => {
    if (!userId) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastFocusLoad.current < FOCUS_RELOAD_MS) return;
      lastFocusLoad.current = Date.now();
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
    const onVisible = () => document.visibilityState === 'visible' && void load();
    const onOnline = () => {
      setOffline(false);
      void load();
    };
    const onOffline = () => setOffline(true);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [userId, scanning, load]);

  const actions: DashActions = {
    signIn: () => {
      if (busy) return;
      setBusy('sign-in');
      setNotice(null);
      // One Google window: sign in and connect the Gmail account signed in with (googleSignIn.ts).
      if (googleClientId) {
        void continueWithGoogle(googleClientId).then(async (r) => {
          if (r.status === 'connected') {
            await startScan(r.accountId);
            await load();
            setNotice({ tone: 'info', text: 'Gmail connected. Scanning now.' });
          } else if (r.status === 'signed-in' && r.reason === 'inbox_limit') {
            setNotice({ tone: 'info', text: connectErrorMessage('inbox_limit') });
          } else if (r.status === 'error') {
            setNotice({ tone: 'error', text: r.message });
          }
          setBusy(null);
        });
        return;
      }
      // On success the browser leaves for Google; it only comes back here on an error.
      void signInWithGoogle().then((r) => {
        if (r) {
          setBusy(null);
          setNotice({ tone: 'error', text: r.error });
        }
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
      // Signed in as someone else here: leave that account on this site first (this browser only).
      void (user ? signOut() : Promise.resolve())
        .then(() => continueFromExtension())
        .then((r) => {
          setBusy(null);
          if (r) setNotice({ tone: 'error', text: r.error });
          else navigate(routeHref({ page: 'overview' }), { replace: true });
        });
    },
    signOut: () => void signOut(),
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
      void load();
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
    retry: () => void load(),
    notify: (text) => setNotice({ tone: 'info', text }),
    dismissNotice: () => setNotice(null),
  };

  let state: DashState;
  if (!supabase) state = { kind: 'not-configured' };
  else if (user === undefined) state = { kind: 'loading' };
  else if (user === null) state = { kind: 'signed-out' };
  else if (!data)
    state = failed || offline ? { kind: 'error', user, offline } : { kind: 'loading' };
  else
    state = {
      kind: 'ready',
      user,
      data,
      selectedInbox,
      sync: offline ? { state: 'offline' } : loading ? { state: 'syncing' } : { state: 'synced', at: data.at },
    };

  return { state, busy, notice, actions, extension };
}
