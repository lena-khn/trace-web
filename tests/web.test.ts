import { describe, expect, it } from 'vitest';
import { cleanAddress, signInError, signInReturnUrl } from '../src/auth';
import { daysText, daysUntil, planLabel, toPlan, type WebSubscription } from '../src/data';
import { countByGroup, groupOf, matchesQuery, monthlyIn, subsIn, visibleSubs } from '../src/list';
import { legacyAddress, parseRoute, routeHref } from '../src/route';

const sub = (over: Partial<WebSubscription> = {}): WebSubscription => ({
  id: 's',
  provider: 'P',
  plan: null,
  price: { amount: 10, currency: 'USD' },
  amountText: null,
  interval: 'month',
  nextRenewal: null,
  dateHidden: false,
  account: 'a@example.com',
  accountIds: ['inbox-a'],
  verification: { state: 'verified', reasons: [], byUser: false },
  autoRenewal: { status: 'unknown', verifiedAt: null },
  ended: false,
  logoUrl: null,
  status: 'active',
  pastDueRetrying: false,
  lastFailedAt: null,
  nextRetryAt: null,
  failureReason: null,
  detectedId: null,
  ...over,
});

const today = '2026-11-15';
const rates = { perUsd: { USD: 1, PKR: 280, EUR: 0.9 }, rateDate: today };

describe('list groups', () => {
  it('only verified, running rows are active', () => {
    expect(groupOf(sub())).toBe('active');
    expect(groupOf(sub({ ended: true }))).toBe('ended');
    expect(groupOf(sub({ verification: { state: 'needs_review', reasons: [], byUser: false } }))).toBe('unconfirmed');
    // 2026-11-17: an ended row is Ended whether or not it was verified (nothing left to review);
    // only a row whose status is unknown stays To review. (Before, Overview said "7 unconfirmed" while
    // the list said "Unconfirmed · 29": the list also counted cancelled, unverified rows.)
    const review = { state: 'needs_review' as const, reasons: [], byUser: false };
    expect(groupOf(sub({ ended: true, status: 'cancelled', verification: review }))).toBe('ended');
    expect(
      groupOf(sub({ ended: true, status: 'unknown', verification: { state: 'status_unknown', reasons: [], byUser: false } })),
    ).toBe('unconfirmed');
  });

  it('counts per group, inside the selected inbox only', () => {
    const subs = [
      sub({ id: '1' }),
      sub({ id: '2', ended: true }),
      sub({ id: '3', accountIds: ['inbox-b'] }),
      sub({ id: '4', verification: { state: 'needs_review', reasons: [], byUser: false } }),
    ];
    expect(countByGroup(subs, null)).toEqual({ active: 2, unconfirmed: 1, ended: 1, all: 4 });
    expect(countByGroup(subs, 'inbox-b')).toEqual({ active: 1, unconfirmed: 0, ended: 0, all: 1 });
  });

  it('the Overview and the Subscriptions page count the same rows (regression, 2026-11-17)', () => {
    const review = { state: 'needs_review' as const, reasons: ['currency_unconfirmed'], byUser: false };
    const subs = [
      sub({ id: 'verified' }),
      sub({ id: 'verified-b', accountIds: ['inbox-b'] }),
      sub({ id: 'failing', status: 'past_due' }),
      sub({ id: 'grok', verification: review }),
      sub({ id: 'openai', status: 'past_due', verification: review }),
      sub({ id: 'old', ended: true, status: 'cancelled', verification: review }),
      sub({ id: 'unknown', ended: true, status: 'unknown', verification: { state: 'status_unknown', reasons: ['status_unknown'], byUser: false } }),
      sub({ id: 'gone', ended: true, status: 'cancelled' }),
    ];
    for (const inbox of [null, 'inbox-a', 'inbox-b']) {
      const counts = countByGroup(subs, inbox);
      expect(subsIn(subs, 'active', inbox).length).toBe(counts.active);
      expect(subsIn(subs, 'unconfirmed', inbox).length).toBe(counts.unconfirmed);
      expect(counts.active + counts.unconfirmed + counts.ended).toBe(counts.all);
    }
    expect(subsIn(subs, 'active', null).map((s) => s.id)).toEqual(['verified', 'verified-b', 'failing']);
    expect(subsIn(subs, 'unconfirmed', null).map((s) => s.id)).toEqual(['grok', 'openai', 'unknown']);
  });
});

describe('search and sort', () => {
  it('searches name, plan and inbox address', () => {
    const s = sub({ provider: 'Netflix', plan: 'Premium', account: 'work@example.com' });
    expect(matchesQuery(s, 'netf')).toBe(true);
    expect(matchesQuery(s, 'PREM')).toBe(true);
    expect(matchesQuery(s, 'work@')).toBe(true);
    expect(matchesQuery(s, 'spotify')).toBe(false);
    expect(matchesQuery(s, '  ')).toBe(true);
  });

  it('monthly cost converts with real rates and never guesses', () => {
    expect(monthlyIn(sub({ price: { amount: 120, currency: 'USD' }, interval: 'year' }), 'USD', rates)).toBe(10);
    expect(monthlyIn(sub({ price: { amount: 2800, currency: 'PKR' } }), 'USD', rates)).toBeCloseTo(10);
    expect(monthlyIn(sub({ price: { amount: 5, currency: null } }), 'USD', rates)).toBeNull();
    expect(monthlyIn(sub({ interval: null }), 'USD', rates)).toBeNull();
    expect(monthlyIn(sub({ price: { amount: 5, currency: 'XYZ' } }), 'USD', rates)).toBeNull();
  });

  it('sorts by monthly cost with unknown amounts last', () => {
    const subs = [
      sub({ id: 'cheap', price: { amount: 2, currency: 'USD' } }),
      sub({ id: 'none', price: null }),
      sub({ id: 'dear', price: { amount: 240, currency: 'USD' }, interval: 'year' }),
      sub({ id: 'mid', price: { amount: 5, currency: 'USD' } }),
    ];
    const q = { query: '', group: 'all' as const, inbox: null, sort: 'amount' as const };
    expect(visibleSubs(subs, q, today, 'USD', rates).map((s) => s.id)).toEqual(['dear', 'mid', 'cheap', 'none']);
  });

  it('sorts by next billing date: upcoming first, then past, then none', () => {
    const subs = [
      sub({ id: 'none' }),
      sub({ id: 'past', nextRenewal: '2026-11-01' }),
      sub({ id: 'later', nextRenewal: '2026-12-20' }),
      sub({ id: 'soon', nextRenewal: '2026-11-18' }),
    ];
    const q = { query: '', group: 'all' as const, inbox: null, sort: 'next' as const };
    expect(visibleSubs(subs, q, today, 'USD', rates).map((s) => s.id)).toEqual(['soon', 'later', 'past', 'none']);
  });

  it('filters by group, inbox and search together', () => {
    const subs = [
      sub({ id: 'a', provider: 'Alpha' }),
      sub({ id: 'b', provider: 'Beta', accountIds: ['inbox-b'] }),
      sub({ id: 'c', provider: 'Alpha Pro', ended: true }),
    ];
    const q = { query: 'alpha', group: 'active' as const, inbox: 'inbox-a', sort: 'name' as const };
    expect(visibleSubs(subs, q, today, 'USD', rates).map((s) => s.id)).toEqual(['a']);
  });
});

describe('plan', () => {
  it('reads get_my_plan and labels test access honestly', () => {
    const paid = toPlan({ tier: 'paid', source: 'test_override', max_inboxes: null, active_inboxes: 3, held_inbox_ids: [], features: ['csv_export'] });
    expect(paid).toEqual({ tier: 'paid', source: 'test_override', maxInboxes: null, activeInboxes: 3, heldInboxIds: [], features: ['csv_export'] });
    expect(toPlan({ tier: 'free', held_inbox_ids: ['h1'] })?.heldInboxIds).toEqual(['h1']);
    expect(planLabel(paid)).toBe('Pro plan · test access');
    expect(planLabel(toPlan({ tier: 'paid', source: 'google_play' }))).toBe('Pro plan');
    const free = toPlan({ tier: 'free', source: null, max_inboxes: 1, active_inboxes: 1, features: [] });
    expect(free?.maxInboxes).toBe(1);
    expect(planLabel(free)).toBe('Free plan');
    expect(toPlan(null)).toBeNull();
    expect(planLabel(null)).toBeNull();
    // Anything unexpected is Free, never Paid.
    expect(toPlan({ tier: 'premium' })?.tier).toBe('free');
  });
});

describe('sign-in return', () => {
  it('returns to this site, never with a token in the address', () => {
    expect(signInReturnUrl('http://localhost:8082')).toBe('http://localhost:8082/');
    expect(signInError('http://localhost:8082/?code=abc')).toBeNull();
    expect(signInError('http://localhost:8082/?error=access_denied&error_description=Denied')).toBe('Denied');
    expect(signInError('http://localhost:8082/#/overview')).toBeNull();
  });

  it('removes the one-time code and errors from the address, keeping the page', () => {
    expect(cleanAddress('http://localhost:8082/?code=abc#/subscriptions')).toBe('/#/subscriptions');
    expect(cleanAddress('http://localhost:8082/?error=x&keep=1')).toBe('/?keep=1');
    expect(cleanAddress('http://localhost:8082/#/overview')).toBeNull();
  });
});

describe('routes', () => {
  it('reads and writes every page', () => {
    expect(parseRoute('')).toEqual({ page: 'overview' });
    expect(parseRoute('#/nowhere')).toEqual({ page: 'overview' });
    expect(parseRoute('#/subscriptions')).toEqual({ page: 'subscriptions' });
    expect(parseRoute('#/subscriptions?show=unconfirmed')).toEqual({ page: 'subscriptions', show: 'unconfirmed' });
    expect(parseRoute('#/subscriptions?show=bogus')).toEqual({ page: 'subscriptions' });
    expect(parseRoute('#/subscriptions/a%2Fb')).toEqual({ page: 'subscription', id: 'a/b' });
    expect(parseRoute('#/upcoming')).toEqual({ page: 'upcoming' });
    expect(parseRoute('#/trials')).toEqual({ page: 'trials' });
    expect(parseRoute('/plans')).toEqual({ page: 'plans' });
    expect(parseRoute('/subscriptions/a%2Fb')).toEqual({ page: 'subscription', id: 'a/b' });
    expect(parseRoute('/subscriptions?show=ended')).toEqual({ page: 'subscriptions', show: 'ended' });
    expect(parseRoute('/')).toEqual({ page: 'overview' });
    for (const r of [
      { page: 'overview' } as const,
      { page: 'subscriptions' } as const,
      { page: 'subscriptions', show: 'ended' } as const,
      { page: 'subscription', id: 'x y' } as const,
      { page: 'upcoming' } as const,
      { page: 'trials' } as const,
    ])
      expect(parseRoute(routeHref(r))).toEqual(r);
  });

  it('writes clean paths, never #', () => {
    expect(routeHref({ page: 'plans' })).toBe('/plans');
    expect(routeHref({ page: 'subscriptions', show: 'ended' })).toBe('/subscriptions?show=ended');
    expect(routeHref({ page: 'subscription', id: 'x y' })).toBe('/subscriptions/x%20y');
  });

  it('moves old #/ addresses to clean paths, keeping the query', () => {
    expect(legacyAddress('https://tracemoney.app/#/plans')).toBe('/plans');
    expect(legacyAddress('https://tracemoney.app/#/subscriptions?show=ended')).toBe('/subscriptions?show=ended');
    expect(legacyAddress('https://tracemoney.app/?code=abc#/overview')).toBe('/overview?code=abc');
    expect(legacyAddress('https://tracemoney.app/#/')).toBe('/');
    expect(legacyAddress('https://tracemoney.app/plans')).toBeNull();
    expect(legacyAddress('https://tracemoney.app/privacy#gmail')).toBeNull();
  });
});

describe('days until a charge', () => {
  it('counts calendar days and says them in words', () => {
    expect(daysUntil('2026-11-18', today)).toBe(3);
    expect(daysUntil('2026-11-15', today)).toBe(0);
    expect(daysUntil('2026-11-01', today)).toBe(-14);
    expect(daysUntil('2027-03-15', today)).toBe(120);
    expect(daysText(0)).toBe('today');
    expect(daysText(1)).toBe('tomorrow');
    expect(daysText(3)).toBe('in 3 days');
    expect(daysText(-1)).toBe('yesterday');
    expect(daysText(-14)).toBe('14 days ago');
  });
});

describe('plan line', async () => {
  const { planLine, shortPlan } = await import('../src/format');
  it('drops the merchant name repeated in front of the plan', () => {
    expect(shortPlan('Spotify', 'Spotify Premium')).toBe('Premium');
    expect(shortPlan('Spotify', 'spotify premium family')).toBe('premium family');
    expect(shortPlan('Anthropic', 'Pro')).toBe('Pro');
    expect(shortPlan('Spotify', 'Spotify')).toBe('Spotify');
    expect(shortPlan('X', 'Xbox Game Pass')).toBe('Xbox Game Pass');
    expect(shortPlan('Spotify', null)).toBeNull();
    expect(planLine({ provider: 'Spotify', plan: 'Spotify Premium', interval: 'month' })).toBe('Premium · Monthly');
    expect(planLine({ provider: 'xAI', plan: null, interval: null })).toBe('Period unknown');
  });
});

describe('Gmail inboxes', async () => {
  const { atInboxLimit, connectErrorMessage, gmailReturnOf, gmailReturnUrl } = await import('../src/gmail');
  it('returns to the address the backend allows, and reads only status, inbox id or reason', () => {
    expect(gmailReturnUrl('http://localhost:8082')).toBe('http://localhost:8082/gmail-connected');
    expect(gmailReturnOf('http://localhost:8082/gmail-connected?status=connected&account=a1')).toEqual({ status: 'connected', accountId: 'a1' });
    expect(gmailReturnOf('http://localhost:8082/gmail-connected?status=error&reason=inbox_limit')).toEqual({ status: 'error', reason: 'inbox_limit' });
    expect(gmailReturnOf('http://localhost:8082/gmail-connected?status=cancelled')).toEqual({ status: 'cancelled' });
    expect(gmailReturnOf('http://localhost:8082/#/accounts')).toBeNull();
  });

  it('Free with its one inbox in use is at the limit; Paid never is', () => {
    expect(atInboxLimit({ maxInboxes: 1, activeInboxes: 1 })).toBe(true);
    expect(atInboxLimit({ maxInboxes: 1, activeInboxes: 0 })).toBe(false);
    expect(atInboxLimit({ maxInboxes: null, activeInboxes: 9 })).toBe(false);
    expect(atInboxLimit(null)).toBe(false);
    expect(connectErrorMessage('inbox_limit')).toMatch(/Free plan includes one Gmail inbox/);
    expect(connectErrorMessage('expired')).toMatch(/open too long/);
  });
});

describe('alerts', async () => {
  const { filterAlerts, staleNote, toAlert } = await import('../src/alerts');
  const row = (over: Record<string, unknown> = {}) =>
    toAlert({
      id: 'n1', kind: 'renewal_reminder', category: 'renewals', title: 'T', body: 'B',
      subscription_id: 's1', event_date: '2026-11-18', data: null, read_at: null,
      created_at: '2026-11-15T09:00:00Z', priority: null, subscriptions: { status: 'active', next_renewal: '2026-11-18' },
      ...over,
    } as Parameters<typeof toAlert>[0]);

  it('reads rows as the app does', () => {
    const a = row();
    expect(a.read).toBe(false);
    expect(a.priority).toBe('normal');
    expect(a.current).toEqual({ status: 'active', nextRenewal: '2026-11-18' });
    expect(row({ data: { needsReview: true } }).needsReview).toBe(true);
    expect(row({ subscriptions: [{ status: 'cancelled', next_renewal: null }] }).current?.status).toBe('cancelled');
  });

  it('filters by the app’s groups', () => {
    const items = [row(), row({ id: 'n2', category: 'payment_problems', read_at: '2026-11-15T10:00:00Z' }), row({ id: 'n3', category: 'price_changes' })];
    expect(filterAlerts(items, 'all')).toHaveLength(3);
    expect(filterAlerts(items, 'unread').map((a) => a.id)).toEqual(['n1', 'n3']);
    expect(filterAlerts(items, 'payments').map((a) => a.id)).toEqual(['n2']);
    expect(filterAlerts(items, 'priceChanges').map((a) => a.id)).toEqual(['n3']);
  });

  it('says when a reminder no longer holds, never rewriting it', () => {
    const fmt = (d: string) => d;
    expect(staleNote(row(), fmt)).toBeNull();
    expect(staleNote(row({ subscriptions: { status: 'active', next_renewal: '2026-12-18' } }), fmt)).toBe('Its renewal date is now 2026-12-18.');
    expect(staleNote(row({ subscriptions: { status: 'cancelled', next_renewal: null } }), fmt)).toBe('This subscription has since been cancelled.');
    expect(staleNote(row({ kind: 'cancellation_confirmed', subscriptions: { status: 'cancelled', next_renewal: null } }), fmt)).toBeNull();
  });
});

describe('payments', async () => {
  const { chargesOf, failuresOf, toEvidence } = await import('../src/payments');
  const { buildActivity } = await import('../src/appLib/lib/activity');
  const ev = (id: string, event: string, at: string, amount: string | null = '20.00') =>
    toEvidence({
      evidence_id: id, subscription_id: 's1', name: 'xAI', logo_url: null, subscription_price: '20', subscription_currency: 'USD',
      event, event_at: at, amount_value: amount, amount_currency: amount ? 'USD' : null, next_renewal_date: null, confidence: 0.9,
    });

  it('charges are money that left; failures and upcoming renewals are not', () => {
    const feed = buildActivity(
      [
        ev('a', 'payment_succeeded', '2026-09-18T10:00:00Z'),
        ev('b', 'payment_succeeded', '2026-10-18T10:00:00Z'),
        ev('c', 'payment_failed', '2026-11-18T10:00:00Z'),
        ev('d', 'payment_succeeded', '2026-11-20T10:00:00Z', '25.00'),
      ],
      new Date('2026-11-21T00:00:00Z'),
    );
    expect(chargesOf(feed).map((c) => c.event)).toEqual(['unexpected_charge', 'payment_successful', 'payment_successful']);
    expect(failuresOf(feed)).toHaveLength(1);
    // No amount in the email: the subscription's own price is used, as in the app.
    expect(ev('e', 'payment_succeeded', '2026-11-01T00:00:00Z', null).subscriptionPrice).toBe(20);
  });
});

describe('bank and card charges', async () => {
  const { groupByMerchant, toBankCharge } = await import('../src/payments');
  const c = (id: string, kind: string, merchant: string, at: string, sub: string | null = null) =>
    toBankCharge({
      id, kind: kind as 'succeeded', merchant_name: merchant, merchant_domain: null, amount_raw: 'Rs.100',
      amount_value: 100, currency: null, event_at: at, account_id: null, home_subscription_id: sub,
    });

  it('groups by merchant: keeps charging, failing, linked or not', () => {
    const groups = groupByMerchant([
      c('1', 'succeeded', 'Higgsfield Inc', '2026-09-08T00:00:00Z'),
      c('2', 'succeeded', 'HiggsfieldInc', '2026-10-08T00:00:00Z'),
      c('3', 'succeeded', 'Cursor', '2026-09-10T00:00:00Z'),
      c('4', 'declined', 'Cursor', '2026-10-17T00:00:00Z'),
      c('5', 'one_time', 'Shop', '2026-08-01T00:00:00Z'),
      c('6', 'succeeded', 'Spotify', '2026-11-04T00:00:00Z', 'sub-1'),
    ]);
    const by = Object.fromEntries(groups.map((g) => [g.key, g]));
    expect(groups.map((g) => g.key)).toEqual(['spotify', 'cursor', 'higgsfieldinc', 'shop']);
    expect(by.higgsfieldinc?.repeats).toBe(true);
    expect(by.higgsfieldinc?.state).toBe('charging');
    expect(by.higgsfieldinc?.subscriptionId).toBeNull();
    expect(by.cursor?.state).toBe('failing');
    expect(by.cursor?.repeats).toBe(false);
    expect(by.shop?.state).toBe('one_time');
    expect(by.spotify?.subscriptionId).toBe('sub-1');
    expect(c('7', 'succeeded', '  ', '2026-01-01T00:00:00Z').merchant).toBe('Unknown merchant');
  });
});

describe('plans', async () => {
  const { PAID_FEATURES, FREE_GROUPS, inboxHeadline, paidGroups, priceText, yearlySaving } = await import('../src/plans');
  it('shows server prices, groups features and says what is not built yet', () => {
    const monthly = { id: 'web_monthly', period: 'monthly' as const, amountMinor: 1000, currency: 'USD' };
    const yearly = { id: 'web_yearly', period: 'yearly' as const, amountMinor: 9600, currency: 'USD' };
    expect(priceText(monthly)).toMatch(/10/);
    expect(priceText(monthly)).not.toMatch(/\.00/);
    expect(yearlySaving(monthly, yearly)).toBe(20);
    expect(yearlySaving(monthly, { ...yearly, amountMinor: 12000 })).toBeNull();
    expect(inboxHeadline(1)).toEqual({ big: '1', small: 'Gmail inbox' });
    expect(inboxHeadline(null)).toEqual({ big: 'Unlimited', small: 'Gmail inboxes' });
    const groups = paidGroups(['unlimited_inboxes', 'full_cancellation_automation', 'price_hike_alerts', 'renewal_alerts', 'trial_alerts', 'savings_history', 'csv_export', 'priority_scripts']);
    expect(groups.map((g) => g.title)).toEqual(['Alerts', 'Savings and export', 'Cancelling']);
    expect(PAID_FEATURES.csv_export?.status).toBe('live');
    expect(PAID_FEATURES.full_cancellation_automation?.status).toBe('soon');
    expect(PAID_FEATURES.renewal_alerts?.status).toBe('live');
    expect(FREE_GROUPS.flatMap((g) => g.items).every((f) => f.status === 'live')).toBe(true);
  });
});

describe('savings history and CSV export', () => {
  it('a cancellation whose amount isn’t confirmed is listed without a figure', async () => {
    const { toSavedRow } = await import('../src/savings');
    const row = toSavedRow({
      subscription_id: 's1',
      name: 'Netflix',
      plan: null,
      proven_at: '2026-11-10T08:00:00Z',
      proven_by: 'cancellation_email',
      price: null,
      currency: null,
      period: null,
      counted: false,
      monthly_saving: '4.00',
      display_currency: 'USD',
    });
    expect(row.counted).toBe(false);
    expect(row.monthlySaving).toBeNull();
  });

  it('writes RFC 4180 CSV, empty for unknown values, and never a spreadsheet formula', async () => {
    const { csvCell, toCsv } = await import('../src/savings');
    expect(csvCell(null)).toBe('');
    expect(csvCell(true)).toBe('Yes');
    expect(csvCell('Plan "Pro", yearly')).toBe('"Plan ""Pro"", yearly"');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('-5')).toBe("'-5");
    expect(csvCell(-5)).toBe('-5');
    const csv = toCsv([{ name: 'Spotify', price: 10, currency: null, counted_in_total: true }]);
    const [head, line] = csv.split('\r\n');
    expect(head!.startsWith('Name,Plan,Status')).toBe(true);
    expect(line).toBe('Spotify,,,,Yes,10,,,,,,,,');
  });
});

describe('email sign-in, sign-up and password reset', () => {
  it('checks the form before sending, and words server errors like the phone app', async () => {
    const { authError, checkForm, resetReturnUrl } = await import('../src/auth');
    expect(checkForm('not-an-email', 'longenough')).toMatchObject({ field: 'email' });
    expect(checkForm('a@b.co', 'short')).toMatchObject({ field: 'password' });
    expect(checkForm('a@b.co', 'longenough')).toBeNull();
    expect(checkForm('a@b.co')).toBeNull();
    expect(authError('invalid_credentials')).toEqual({
      status: 'error',
      field: 'password',
      message: 'Email or password is incorrect.',
    });
    expect(authError('something_new')).toMatchObject({ field: 'email', message: 'Something went wrong. Try again.' });
    expect(resetReturnUrl('https://app.example.com')).toBe('https://app.example.com/reset-password');
  });
});

describe('same Trace account as the extension', () => {
  it('reads only a signed-in answer with an email; compares accounts by email, ignoring case', async () => {
    const { differentAccounts, toExtensionUser } = await import('../src/extension');
    expect(toExtensionUser({ signedIn: true, email: 'A@Gmail.com' })).toEqual({ email: 'A@Gmail.com' });
    expect(toExtensionUser({ signedIn: false })).toBeNull();
    expect(toExtensionUser({ signedIn: true, email: null })).toBeNull();
    expect(toExtensionUser(null)).toBeNull();
    expect(differentAccounts('a@gmail.com', { email: 'A@Gmail.com' })).toBe(false);
    expect(differentAccounts('a@gmail.com', { email: 'b@gmail.com' })).toBe(true);
    expect(differentAccounts('a@gmail.com', null)).toBe(false);
  });

  it('without the extension (or another browser), asking returns nothing and never throws', async () => {
    const { askExtension } = await import('../src/extension');
    expect(await askExtension({ type: 'trace:who' }, ['some-id'])).toBeNull();
    expect(await askExtension({ type: 'trace:who' }, [])).toBeNull();
  });
});

describe('password reset link', () => {
  it('opens its own page, and keeps that page through the sign-in clean-up', () => {
    expect(parseRoute('#/reset-password')).toEqual({ page: 'reset-password' });
    expect(routeHref({ page: 'reset-password' })).toBe('/reset-password');
    expect(cleanAddress('https://app.example.com/?code=abc#/reset-password')).toBe('/#/reset-password');
    expect(cleanAddress('https://app.example.com/reset-password?code=abc')).toBe('/reset-password');
    expect(parseRoute('/reset-password')).toEqual({ page: 'reset-password' });
  });
});

describe('Buy now (Paddle)', () => {
  it('stays hidden without Paddle set up, for a price not linked to Paddle, and on Paid', async () => {
    const { canBuy, paddleConfigured, PADDLE_SCRIPT } = await import('../src/paddle');
    // Tests build without VITE_PADDLE_CLIENT_TOKEN: nothing can be bought.
    expect(paddleConfigured()).toBe(false);
    expect(canBuy('pri_01abc', false)).toBe(false);
    expect(canBuy(null, false)).toBe(false);
    expect(canBuy('pri_01abc', true)).toBe(false);
    expect(PADDLE_SCRIPT).toBe('https://cdn.paddle.com/paddle/v2/paddle.js');
  });
});

describe('extension IDs', () => {
  it('reads a comma-separated list, store ID first, ignoring anything that is not an extension ID', async () => {
    const { parseExtensionIds } = await import('../src/extension');
    expect(parseExtensionIds('dafgildofhjpmkocmeoiofhdldnkdmpl, bdmdbdgnidbjhfleaiaaihdbpgjhpedn')).toEqual([
      'dafgildofhjpmkocmeoiofhdldnkdmpl',
      'bdmdbdgnidbjhfleaiaaihdbpgjhpedn',
    ]);
    expect(parseExtensionIds('bdmdbdgnidbjhfleaiaaihdbpgjhpedn')).toEqual(['bdmdbdgnidbjhfleaiaaihdbpgjhpedn']);
    expect(parseExtensionIds('not-an-id, ,https://x')).toEqual([]);
    expect(parseExtensionIds(undefined)).toEqual([]);
  });
});
