/*
 * DEV-ONLY LAYOUT PREVIEW WITH SAMPLE DATA (preview.html). Not part of the build (vite builds
 * index.html only) and never imported by the app. Every screen shows a SAMPLE DATA banner.
 */
import { sampleStates } from './shared/preview/samples';
import { mount } from './shared/components/mount';
import type { ViewState } from './shared/types';
import './web.css';
import { LoadingShell, Shell } from './App';
import { FeatureAlertCard } from './FeatureAlert';
import { isAlertFeature } from './featureAlerts';
import { useRoute } from './route';
import type { DashState } from './useDashboard';
import { CancelSourceContext, type CancelSource } from './CancelPanel';
import { toCancelPlan, type Attempt } from './cancelPlan';
import { useState } from 'react';
import { DEFAULT_CURRENCY, savingsIn, spendingIn } from './currency';
import { toDiscovery } from './discovery';

const readies = (Object.values(sampleStates) as ViewState[]).filter(
  (s): s is Extract<ViewState, { kind: 'ready' }> => s.kind === 'ready',
);
const base = readies.reduce((a, b) => ((b.trials?.length ?? 0) + (b.savings ? 1 : 0) > (a.trials?.length ?? 0) + (a.savings ? 1 : 0) ? b : a));

function isoDaysAgo(n: number): string {
  return daysAgo(n).toISOString().slice(0, 10);
}

function daysAgo(n: number): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d;
}

// ?plan=free previews the Free plan: one inbox, at its limit.
const free = new URLSearchParams(window.location.search).get('plan') === 'free';
// Demo inboxes: several Gmail accounts under one Trace login (Free keeps its one).
const DEMO_INBOXES = [
  { id: 'a1', email: 'alex.morgan@gmail.com', status: 'connected' as const, scanning: false, lastSyncedAt: null, emailsProcessed: 26494 },
  { id: 'a2', email: 'thewaneakhan@gmail.com', status: 'connected' as const, scanning: false, lastSyncedAt: null, emailsProcessed: 8312 },
  { id: 'a3', email: 'alex.work@gmail.com', status: 'connected' as const, scanning: false, lastSyncedAt: null, label: 'Work', emailsProcessed: 4127 },
];
const accounts = free ? DEMO_INBOXES.slice(0, 1) : DEMO_INBOXES;
/** Which demo inbox found each subscription (spread over the inboxes shown). */
const inboxOf = (i: number) => accounts[i % accounts.length]!;

const stopped = new URLSearchParams(window.location.search).get('stopped') === '1';

// ?stress=1: long merchant and plan names, large amounts and a long email, to find layout breaks.
const stress = new URLSearchParams(window.location.search).get('stress') === '1';
const LONG = 'Adobe Creative Cloud All Apps Photography Plan International Edition';
function stretch<T extends { provider: string; plan: string | null; price: { amount: number; currency: string | null } | null }>(s: T, i: number): T {
  if (!stress) return s;
  return {
    ...s,
    provider: i % 2 === 0 ? `${LONG} ${i}` : `Supercalifragilisticexpialidocious${s.provider}Subscriptions`,
    plan: 'Premium Family Annual Plan with Extra Member Add-on',
    price: s.price ? { ...s.price, amount: s.price.amount * 1234.56 } : null,
  };
}

// ?plan=free: the server keeps every upcoming date but the soonest (get_my_subscriptions); SAMPLE.
const todayIso = new Date().toISOString().slice(0, 10);
const soonestId = [...base.subscriptions]
  .filter((s) => s.nextRenewal && s.nextRenewal >= todayIso)
  .sort((a, b) => a.nextRenewal!.localeCompare(b.nextRenewal!))[0]?.id;
function freeView<T extends { id: string; nextRenewal: string | null; dateHidden: boolean }>(s: T): T {
  if (!free || s.id === soonestId || !s.nextRenewal || s.nextRenewal < todayIso) return s;
  return { ...s, nextRenewal: null, dateHidden: true };
}
const sampleTrials = readies.flatMap((r) => r.trials ?? []).filter((t, i, all) => all.findIndex((x) => x.id === t.id) === i);

const state: Extract<DashState, { kind: 'ready' }> = {
  kind: 'ready',
  user: stress ? { ...base.user, email: 'alexandra.montgomery-wellington.personal@gmail.com' } : base.user,
  selectedInbox: null,
  sync: base.sync,
  // ?stale=failed|slow and ?failed=alerts,totals preview the load banner.
  stale: (['failed', 'slow'] as const).find((v) => v === new URLSearchParams(window.location.search).get('stale')) ?? null,
  data: {
    failed: new URLSearchParams(window.location.search).get('failed')?.split(',').filter(Boolean) ?? [],
    currency: base.spending?.monthly.currency ?? DEFAULT_CURRENCY,
    accounts: stress ? accounts.map((a) => ({ ...a, email: `very.long.inbox.address.${a.email}` })) : accounts,
    spending: base.spending,
    subscriptions: base.subscriptions.map(stretch).map((s, i) => ({
      ...s,
      account: inboxOf(i).email,
      accountIds: [inboxOf(i).id],
      ended: false,
      logoUrl: null,
      // SAMPLE: the third one has a failing renewal, to show the Payments page.
      status: i === 2 ? 'past_due' : 'active',
      lifecycle: i === 2 ? ('past_due' as const) : s.lifecycle,
      pastDueRetrying: i === 2,
      lastFailedAt: i === 2 ? daysAgo(2) : null,
      nextRetryAt: i === 2 ? daysAgo(-3) : null,
      failureReason: i === 2 ? ('insufficient_funds' as const) : null,
      detectedId: s.manual ? null : `sample-${s.id}`,
      dateHidden: false,
    })).map(freeView).map((s, i) =>
      // ?stopped=1: SAMPLE rows the server stopped counting (20261119160000), one of each reason.
      stopped && (i === 0 || i === 1)
        ? {
            ...s,
            ended: true,
            status: 'unknown',
            lifecycle: 'unknown' as const,
            verification: { state: 'status_unknown' as const, reasons: ['status_unknown', i === 0 ? 'renewal_not_seen' : 'payment_failed_too_long'], byUser: false },
          }
        : s,
    ),
    rates: base.rates ?? null,
    trials: free ? sampleTrials.slice(0, 1) : sampleTrials,
    savings: readies.find((r) => r.savings)?.savings ?? null,
    plan: free
      ? { tier: 'free', source: null, maxInboxes: 1, activeInboxes: 1, heldInboxIds: [], features: [] }
      : { tier: 'paid', source: 'test_override', maxInboxes: null, activeInboxes: accounts.length, heldInboxIds: [], features: ['renewal_alerts', 'trial_alerts', 'price_hike_alerts', 'savings_history', 'csv_export'] },
    cardRoutes: base.cardRoutes ?? {},
    awaitingProof: base.awaitingProof ?? [],
    priceIncreases: readies.flatMap((r) => r.priceIncreases ?? []),
    alerts: base.subscriptions.slice(0, 4).map((s, i) => ({
      id: `alert-${i}`,
      kind: ['renewal_reminder', 'payment_failed', 'price_change', 'trial_expired'][i] ?? 'renewal_reminder',
      category: (['renewals', 'payment_problems', 'price_changes', 'trials'] as const)[i] ?? 'renewals',
      title: [`${s.provider} renews in 3 days`, `${s.provider} payment failed`, `${s.provider} price went up`, 'Trial ended'][i] ?? '',
      body: [
        `Expected charge on ${s.nextRenewal ?? 'the renewal date'}.`,
        'The provider could not charge your card. Update your payment method to keep it.',
        'Your next charge will be higher than the last one.',
        'Your free trial has ended.',
      ][i] ?? '',
      subscriptionId: s.id,
      eventDate: s.nextRenewal,
      read: i > 1,
      createdAt: daysAgo(i).toISOString(),
      priority: i === 1 ? ('high' as const) : ('normal' as const),
      needsReview: i === 3,
      current: null,
    })),
    activity: base.subscriptions
      .filter((s) => s.price?.currency)
      .flatMap((s, i) => [0, 1, 2].map((m) => ({
        ids: [`${s.id}-${m}`],
        subscriptionId: s.id,
        name: s.provider,
        logoUrl: null,
        event: (m === 0 && i === 2 ? 'payment_failed' : 'payment_successful') as 'payment_failed' | 'payment_successful',
        upcoming: false,
        amount: s.price!.amount,
        currency: s.price!.currency!,
        date: daysAgo(m * 30 + i * 2 + 1),
      })))
      .sort((a, b) => b.date.getTime() - a.date.getTime()),
    bankCharges: [
      // SAMPLE bank notices: one merchant charging monthly with no subscription, one being declined.
      ...[0, 1, 2].map((m) => ({ id: `b-h${m}`, kind: 'succeeded' as const, merchant: 'Higgsfield Inc', domain: null, amountRaw: 'Rs.13,136.65', amount: 13136.65, currency: null, at: daysAgo(m * 30 + 5).toISOString(), accountId: null, subscriptionId: null })),
      ...[0, 1].map((m) => ({ id: `b-c${m}`, kind: 'declined' as const, merchant: 'Cursor', domain: 'cursor.com', amountRaw: 'Rs.18,324.45', amount: 18324.45, currency: null, at: daysAgo(m * 3 + 1).toISOString(), accountId: null, subscriptionId: null })),
      { id: 'b-c9', kind: 'succeeded' as const, merchant: 'Cursor', domain: 'cursor.com', amountRaw: 'Rs.18,321.12', amount: 18321.12, currency: 'PKR', at: daysAgo(40).toISOString(), accountId: null, subscriptionId: null },
      { id: 'b-g1', kind: 'one_time' as const, merchant: 'Bookshop', domain: null, amountRaw: 'Rs.4,198.00', amount: 4198, currency: 'PKR', at: daysAgo(20).toISOString(), accountId: null, subscriptionId: null },
    ],
    // SAMPLE gate numbers for the layout (the real ones come from get_upcoming_charges / get_trials_gate).
    upcomingGate: {
      tier: free ? 'free' : 'paid',
      currency: base.spending?.monthly.currency ?? DEFAULT_CURRENCY,
      windowDays: 30,
      hiddenCount: free ? 3 : 0,
      hiddenTotal: free ? 8423 : null,
      totalCount: 4,
      totalAmount: 11780,
      weekCount: 2,
      weekAmount: 7694,
    },
    trialsGate: {
      tier: free ? 'free' : 'paid',
      currency: base.spending?.monthly.currency ?? DEFAULT_CURRENCY,
      windowDays: 30,
      hiddenCount: free ? Math.max(sampleTrials.length - 1, 0) : 0,
      hiddenTotal: free ? 2790 : null,
      hiddenUnpriced: 0,
      endingThisWeek: 1,
      activeCount: sampleTrials.length,
    },
    // SAMPLE discovery figures (the real ones come from get_discovery_summary). ?moment=1 opens the
    // one-time summary; ?plan=free shows Free's yearly list (one row, the rest a count and a total).
    discovery: toDiscovery({
      tier: free ? 'free' : 'paid',
      currency: base.spending?.monthly.currency ?? DEFAULT_CURRENCY,
      today: todayIso,
      ready: true,
      show_moment: new URLSearchParams(window.location.search).get('moment') === '1',
      monthly: { count: 7, amount: 86, unconverted: 0 },
      yearly: { count: 3, amount: 420, monthly_equivalent: 35, unconverted: 0 },
      other: { count: 0, monthly_amount: 0 },
      total: { count: 10, monthly: 121, annual: 1452, unconverted: 0 },
      upcoming_yearly: { window_days: 60, count: 1, amount: 79 },
      renewing_soon: { window_days: 30, count: 4 },
      needs_review: 2,
      forgotten_yearly: {
        rows: [
          { id: 'y1', name: stress ? LONG : 'Pixelgrove Pro', logo_url: null, price: 79, currency: 'USD', converted: 79, last_payment: isoDaysAgo(350), next_renewal: isoDaysAgo(-15), basis: 'estimated', days_until: 15, status: 'active' },
          ...(free ? [] : [
            { id: 'y2', name: 'NameWharf Privacy Plus', logo_url: null, price: 14.99, currency: 'USD', converted: 14.99, last_payment: isoDaysAgo(300), next_renewal: isoDaysAgo(-65), basis: 'stated', days_until: 65, status: 'active' },
            { id: 'y3', name: 'Kartograf Pro', logo_url: null, price: 48, currency: 'EUR', converted: 53.33, last_payment: isoDaysAgo(210), next_renewal: isoDaysAgo(-155), basis: 'estimated', days_until: 155, status: 'active' },
          ]),
        ],
        total_count: 3,
        hidden_count: free ? 2 : 0,
        hidden_amount: free ? 341 : null,
      },
    }),
    at: new Date().toISOString(),
  },
};

const noop = () => {};

// SAMPLE cancel plan for the Cancel box (Netflix's official data from merchants.json). One attempt
// held in memory; ?cancel=confirmed previews the provider-confirmed state. Nothing reaches a server.
const sampleAttempts = new Map<string, Attempt>();
if (new URLSearchParams(window.location.search).get('cancel') === 'confirmed') {
  for (const s of state.data.subscriptions) sampleAttempts.set(s.id, { id: `op-${s.id}`, state: 'confirmed', saving: { amount: 191.88, currency: 'USD' }, failure: null });
}
const sampleExtension = new URLSearchParams(window.location.search).get('auto') === '1';
const sampleCancel: CancelSource = {
  // ?auto=1 previews the "Cancel automatically" button (extension installed, script live).
  extensionReady: async () => sampleExtension,
  openExtensionCancel: async () => sampleExtension,
  fetchCancelPlan: async (id, extension) =>
    toCancelPlan({
      subscription_id: id,
      guide_key: 'netflix',
      name: 'Netflix',
      billed_via: 'direct',
      best: {
        method: 'web_cancel_url',
        url: 'https://www.netflix.com/cancelplan',
        url_is_direct: true,
        official: true,
        steps: ['Open netflix.com/cancelplan while signed in.', 'Select Finish Cancellation.'],
        retention_offer_expected: false,
        assisted: !!extension,
      },
      fallbacks: [
        { method: 'help_article', url: 'https://help.netflix.com/en/node/407', official: true },
        { method: 'search', url: 'https://www.google.com/search?q=netflix+cancel+subscription', official: false },
      ],
      notes: ['No cancel option = a partner bills you (Apple, phone/TV provider).'],
      verified_at: '2026-11-16',
      automation_paused: false,
      annual_saving: { amount: 191.88, currency: 'USD' },
    }),
  fetchLatestAttempt: async (id) => sampleAttempts.get(id) ?? null,
  startAttempt: async (id) => {
    const a = sampleAttempts.get(id);
    if (a && ['started', 'opened', 'awaiting_confirmation'].includes(a.state)) return a.id;
    sampleAttempts.set(id, { id: `op-${id}`, state: 'started', saving: null, failure: null });
    return `op-${id}`;
  },
  markAttempt: async (attemptId, event) => {
    for (const [k, a] of sampleAttempts) {
      if (a.id !== attemptId) continue;
      if (event === 'url_opened' && a.state === 'started') sampleAttempts.set(k, { ...a, state: 'opened' });
      if (event === 'abandoned') sampleAttempts.set(k, { ...a, state: 'abandoned' });
      if (event === 'user_said_still_charged') sampleAttempts.set(k, { ...a, state: 'failed', failure: 'still_charged' });
    }
  },
  finishAttempt: async (attemptId) => {
    for (const [k, a] of sampleAttempts) if (a.id === attemptId) sampleAttempts.set(k, { ...a, state: 'awaiting_confirmation' });
  },
};

function Preview() {
  const route = useRoute();
  // Settings → Currency works here on the sample data (nothing is saved).
  const [currency, setCurrency] = useState(state.data.currency);
  const shown = {
    ...state,
    data: {
      ...state.data,
      currency,
      spending: spendingIn(state.data.spending, currency, state.data.rates),
      savings: savingsIn(state.data.savings, currency, state.data.rates),
    },
  };
  // ?loading=1 previews the placeholder frame shown before the first data arrives.
  if (new URLSearchParams(window.location.search).get('loading') === '1') return <LoadingShell route={route} />;
  return (
    <>
      {/* Demo only: no plan tag under the account. */}
      <style>{'.web-account__plan { display: none !important; }'}</style>
      <CancelSourceContext.Provider value={sampleCancel}>
      <Shell
        state={shown}
        route={route}
        actions={{
          signIn: noop,
          signOut: noop,
          connectGmail: noop,
          disconnectGmail: noop,
          reportCancelled: noop,
          continueAsExtension: noop,
          alerts: { read: noop, opened: noop, dismiss: noop },
          selectInbox: noop,
          setCurrency,
          retry: noop,
          dismissNotice: noop,
          notify: noop,
        }}
        // ?ext=other previews the banner for an extension signed in to a different account.
        extension={new URLSearchParams(window.location.search).get('ext') === 'other' ? { email: 'other.account@gmail.com' } : null}
      />
      </CancelSourceContext.Provider>
      {(() => {
        // ?alert=<feature> previews a Premium feature alert (the server decides when real ones show).
        const f = new URLSearchParams(window.location.search).get('alert');
        return isAlertFeature(f) ? (
          <FeatureAlertCard alert={{ id: 'preview', feature: f }} onClose={noop} onUpgrade={noop} />
        ) : null;
      })()}
    </>
  );
}

mount(<Preview />);
