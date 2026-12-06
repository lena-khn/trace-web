import type { Trial } from '../api/trials';
/*
 * SAMPLE DATA FOR THE DESIGN PREVIEW ONLY.
 * Not from Gmail, not from Trace, and never imported by the popup, side panel or
 * background (a test enforces this). The preview page labels every frame that uses it.
 */
import type { Detection, GmailAccount, Subscription, TraceUser, ViewState } from '../types';

const user: TraceUser = { email: 'alex.morgan@gmail.com', name: 'Alex' };
const accounts: GmailAccount[] = [
  {
    id: 'a1',
    email: 'alex.morgan@gmail.com',
    status: 'connected',
    scanning: false,
    lastSyncedAt: null,
  },
  {
    id: 'a2',
    email: 'alex.work@gmail.com',
    status: 'connected',
    scanning: false,
    lastSyncedAt: null,
  },
];

const subscriptions: Subscription[] = [
  sub('s1', 'Spotify', 'Premium', 11.99, 'USD', 'month', '2026-11-18', 0),
  sub('s2', 'Netflix', 'Standard', 15.49, 'USD', 'month', '2026-11-21', 0),
  sub('s3', 'ChatGPT', 'Plus', 20, 'USD', 'month', '2026-11-27', 1),
  sub('s4', 'iCloud+', '50 GB', 0.99, 'USD', 'month', '2026-12-02', 0),
  sub('s5', '1Password', 'Individual', 35.88, 'USD', 'year', '2027-03-09', 0),
  {
    ...sub('s6', 'YouTube Premium', 'Individual', 479, null, 'month', null, 0),
    amountText: 'Rs 479',
    verification: {
      state: 'needs_review',
      reasons: ['currency_unconfirmed', 'no_date_signal'],
      byUser: false,
    },
  },
  {
    ...sub('s7', 'Cursor', 'Pro', 20, 'USD', 'month', null, 1),
    interval: null,
    verification: {
      state: 'needs_review',
      reasons: ['period_unknown', 'no_date_signal'],
      byUser: false,
    },
  },
  {
    ...sub('s8', 'Framer', null, 0, null, 'month', null, 0),
    price: null,
    verification: { state: 'status_unknown', reasons: ['status_unknown'], byUser: false },
  },
];

const detections: Detection[] = [
  {
    id: 'd1',
    provider: 'Notion',
    plan: 'Plus',
    price: { amount: 12, currency: 'USD' },
    interval: 'month',
    receivedAt: '2026-11-13',
    account: 'alex.work@gmail.com',
  },
  {
    id: 'd2',
    provider: 'Canva',
    plan: 'Pro',
    price: null,
    interval: null,
    receivedAt: '2026-11-12',
    account: 'alex.morgan@gmail.com',
  },
];

function sub(
  id: string,
  provider: string,
  plan: string | null,
  amount: number,
  currency: string | null,
  interval: Subscription['interval'],
  nextRenewal: string | null,
  accountIndex: number,
): Subscription {
  return {
    id,
    provider,
    plan,
    price: { amount, currency },
    amountText: null,
    interval,
    nextRenewal,
    account: accounts[accountIndex]?.email ?? '',
    verification: { state: 'verified', reasons: [], byUser: false },
    autoRenewal: {
      status: accountIndex === 1 ? 'unknown' : 'on',
      verifiedAt: '2026-11-10T08:00:00Z',
    },
  };
}

const synced = { state: 'synced', at: '2026-11-14T09:41:00' } as const;
// Made-up totals in the shape the backend's get_totals_for returns.
const spending = {
  monthly: { amount: 14408.8, currency: 'PKR' },
  upcoming30: { amount: 13571.6, currency: 'PKR' },
  unconvertedCount: 1,
  unverifiedCount: 3,
};

// Made-up rates for the preview only (the real ones come from the backend's exchange_rates).
const rates = { perUsd: { USD: 1, PKR: 280, EUR: 0.92 }, rateDate: '2026-11-13' };

// Cancel or Review per card (made up for the preview).
const cardRoutes = {
  s1: {
    action: 'cancel' as const,
    name: 'Spotify',
    url: 'https://www.spotify.com/account/subscription/',
  },
  s2: { action: 'cancel' as const, name: 'Netflix', url: 'https://www.netflix.com/cancelplan' },
};

// Free trials (made up for the preview).
const trials: Trial[] = [
  {
    id: 't1',
    name: 'Canva',
    plan: 'Pro',
    account: 'thewaneakhan@gmail.com',
    accountIds: [],
    endDate: '2026-11-16',
    startDate: '2026-10-17',
    daysLeft: 2,
    status: 'ending_soon',
    autoRenewal: 'on',
    afterTrial: { price: { amount: 14.99, currency: 'USD' }, interval: 'month' },
  },
  {
    id: 't2',
    name: 'Duolingo',
    plan: 'Super',
    account: 'thewaneakhan@gmail.com',
    accountIds: [],
    endDate: '2026-11-28',
    startDate: null,
    daysLeft: 14,
    status: 'active',
    autoRenewal: 'unknown',
    afterTrial: null,
  },
];

// Three inboxes (made up for the preview): one being read, one whose access ended.
const threeInboxes: GmailAccount[] = [
  {
    id: 'a1',
    email: 'alex.morgan@gmail.com',
    status: 'connected',
    scanning: false,
    lastSyncedAt: null,
    emailsProcessed: 26494,
  },
  {
    id: 'a2',
    email: 'alex.work@gmail.com',
    status: 'connected',
    scanning: true,
    lastSyncedAt: null,
    label: 'Work',
    pendingEmails: 1240,
  },
  {
    id: 'a3',
    email: 'alex.old@gmail.com',
    status: 'reauth_required',
    scanning: false,
    lastSyncedAt: null,
  },
];
const sourced = subscriptions.map((s, i) => ({ ...s, accountIds: [i % 2 === 0 ? 'a1' : 'a2'] }));

export const sampleStates = {
  loading: { kind: 'loading' },
  'signed-out': { kind: 'signed-out' },
  error: { kind: 'error', user, offline: false },
  offline: { kind: 'error', user, offline: true },
  'no-gmail': { kind: 'no-gmail', user },
  scanning: {
    kind: 'empty',
    user,
    accounts: [{ ...accounts[0]!, scanning: true }],
    sync: { state: 'syncing' },
  },
  empty: {
    kind: 'empty',
    user,
    accounts: [{ ...accounts[0]!, status: 'reauth_required' }],
    sync: synced,
  },
  ready: {
    kind: 'ready',
    user,
    accounts: [accounts[0]!],
    spending,
    subscriptions,
    rates,
    cardRoutes,
    sync: synced,
  },
  'with-trials': {
    kind: 'ready',
    user,
    accounts: [accounts[0]!],
    spending,
    subscriptions,
    trials,
    rates,
    cardRoutes,
    sync: synced,
  },
  // A Paid user with three inboxes (added in the Web App): the extension shows its one inbox.
  'other-inboxes': {
    kind: 'ready',
    user,
    accounts: [threeInboxes[1]!],
    spending,
    subscriptions: sourced,
    trials,
    rates,
    cardRoutes,
    selectedInbox: 'a2',
    otherInboxes: 2,
    sync: synced,
  },
  'awaiting-proof': {
    kind: 'ready',
    user,
    accounts,
    spending,
    subscriptions,
    rates,
    cardRoutes,
    awaitingProof: ['s2'],
    sync: synced,
  },
  'with-savings': {
    kind: 'ready',
    user,
    accounts,
    spending,
    subscriptions,
    rates,
    cardRoutes,
    sync: synced,
    savings: {
      currency: 'PKR',
      savedThisMonth: 4337,
      savedThisMonthCount: 1,
      savingPerMonth: 7694,
      provenCount: 2,
      potentialPerMonth: 3357,
      potentialCount: 1,
    },
    priceIncreases: [
      {
        subscriptionId: 's1',
        name: 'Spotify',
        previous: 9.99,
        current: 11.99,
        currency: 'USD',
        percent: 20,
        chargedOn: '2026-11-12',
      },
    ],
  },
  'with-detections': {
    kind: 'ready',
    user,
    accounts,
    spending,
    subscriptions,
    detections,
    rates,
    cardRoutes,
    sync: synced,
  },
} satisfies Record<string, ViewState>;

export type SampleName = keyof typeof sampleStates;
