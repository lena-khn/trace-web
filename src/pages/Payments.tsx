import { useState } from 'react';
import { Icon } from '../shared/components/Icon';
import { amountLines } from '../shared/components/ui';
import { formatShortDate, localToday } from '../shared/lib/date';
import { convert, formatMoney, type Rates } from '../shared/lib/money';
import { showMoney, sumIn, type Shown } from '../currency';
import {
  FAILURE_REASON_TEXT,
  failingLabel,
  failingTotal,
  failureDates,
  outstandingItems,
} from '../appLib/lib/failedPayments';
import { PageHead, ProviderLogo, Tile } from '../components';
import { openSubscription, planLine } from '../format';
import { monthTitle } from '../format';
import { logoUrlForDomain } from '../data';
import { routeHref } from '../route';
import {
  chargesOf,
  failuresOf,
  groupByMerchant,
  monthKey,
  type ActivityItem,
  type BankCharge,
  type MerchantCharges,
} from '../payments';
import type { DashState } from '../useDashboard';

type Ready = Extract<DashState, { kind: 'ready' }>;
type HistoryFilter = 'all' | 'charges' | 'failed';

const LAST_DAYS = 30;
const dayFormat = (d: Date) => formatShortDate(localToday(d));

/**
 * Payments, by the phone app's rules: what is failing or still pending now (past due or pending on
 * Home, decided by the scan engine), and the history of charges and failed attempts from the billing
 * emails (get_activity, built by the app's buildActivity). Every amount is shown in the display
 * currency (Settings) with the amount the email states underneath; one with no rate is shown as
 * billed, says so, and is left out of every total.
 */
export function Payments({ state }: { state: Ready }) {
  const { data } = state;
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const display = data.currency;
  const rates = data.rates;
  const subsById = new Map(data.subscriptions.map((s) => [s.id, s]));

  const outstanding = outstandingItems(data.subscriptions);
  const owed = display
    ? failingTotal(
        outstanding.map((s) => ({ status: s.status, price: s.price?.amount ?? null, currency: s.price?.currency ?? null })),
        display,
        (value, from) => convert({ amount: value, currency: from }, display, rates)?.amount ?? null,
      )
    : null;

  const activity = data.activity;
  const charges = activity ? chargesOf(activity) : [];
  const failures = activity ? failuresOf(activity) : [];
  const since = new Date();
  since.setDate(since.getDate() - LAST_DAYS);
  const recent = charges.filter((c) => c.date >= since);
  const recentTotal = sumIn(recent, display, rates);
  const history = filter === 'charges' ? charges : filter === 'failed' ? failures : [...charges, ...failures].sort((a, b) => b.date.getTime() - a.date.getTime());

  const months = new Map<string, ActivityItem[]>();
  for (const item of history) {
    const key = monthKey(item.date);
    months.set(key, [...(months.get(key) ?? []), item]);
  }

  return (
    <>
      <PageHead title="Payments" />

      <div className="web-tiles web-tiles--row">
        <Tile
          label={`Charged, last ${LAST_DAYS} days`}
          value={recentTotal ? `${recentTotal.approx ? '≈ ' : ''}${formatMoney({ amount: recentTotal.amount, currency: display! })}` : '—'}
          note={`${recent.length} ${recent.length === 1 ? 'charge' : 'charges'}${recentTotal?.left ? ` · ${recentTotal.left} not converted` : ''}`}
        />
        <Tile label="Failing or pending" value={String(outstanding.length)} note={owed ? `${formatMoney({ amount: owed.value, currency: owed.currency })} not paid yet` : 'payments'} />
        <Tile label="Failed attempts" value={String(failures.length)} note="in your emails" />
      </div>

      <section className="section">
        <h2 className="section__title">
          <Icon name="alert" size={18} /> Failing or pending
        </h2>
        {outstanding.length === 0 ? (
          <p className="body">No failing or pending payments. Every renewal Trace can see went through.</p>
        ) : (
          <div className="web-table glass rise" role="table" aria-label="Failing or pending payments">
            {outstanding.map((s) => {
              const failing = s.status === 'past_due';
              const money = amountLines(s, display, rates);
              return (
                <div
                  key={s.id}
                  className="web-table__row"
                  role="row"
                  tabIndex={0}
                  onClick={() => openSubscription(s.id)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      openSubscription(s.id);
                    }
                  }}
                >
                  <span className="web-table__merchant" role="cell">
                    <ProviderLogo sub={s} />
                    <span className="card__text">
                      <span className="card__title">{s.provider}</span>
                      <span className="card__sub card__sub--one-line">{planLine(s)}</span>
                    </span>
                  </span>
                  <span className="web-table__amount" role="cell">
                    <span className="web-table__value">{money.main}</span>
                    {money.original && <span className="card__per">{money.original}</span>}
                  </span>
                  <span className="web-table__date" role="cell">
                    <span className="card__per">
                      {failing ? failureDates(s, dayFormat) || 'Date not stated' : 'Processing'}
                    </span>
                    {failing && s.failureReason && <span className="card__per">{FAILURE_REASON_TEXT[s.failureReason]}</span>}
                  </span>
                  <span className="web-table__end" role="cell">
                    <span className={`status ${failing ? 'status--review' : ''} web-nowrap`}>
                      <Icon name={failing ? 'alert' : 'sync'} size={12} /> {failing ? failingLabel(s) : 'Pending'}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        )}
        {outstanding.length > 0 && (
          <p className="note">
            <Icon name="alert" size={14} />
            Not counted as spending until the payment goes through.
          </p>
        )}
      </section>

      <BankCharges charges={data.bankCharges} display={display} rates={rates} />

      <section className="section">
        <div className="web-section-head">
          <h2 className="section__title">
            <Icon name="wallet" size={18} /> Payment history
          </h2>
          <div className="chips" role="group" aria-label="Show">
            {(['all', 'charges', 'failed'] as HistoryFilter[]).map((f) => (
              <button key={f} type="button" className={`chip ${filter === f ? 'chip--on' : ''}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f === 'all' ? 'All' : f === 'charges' ? 'Charges' : 'Failed'}
              </button>
            ))}
          </div>
        </div>
        {activity == null && data.activityLoading ? (
          <p className="body">Loading payment history…</p>
        ) : activity == null ? (
          <p className="body">Payment history couldn’t be loaded. It will appear when Trace answers.</p>
        ) : history.length === 0 ? (
          <p className="body">{filter === 'failed' ? 'No failed payments in your emails.' : 'No charges found in your emails yet.'}</p>
        ) : (
          [...months.entries()].map(([key, items]) => (
            <div key={key} className="section">
              <h3 className="label">{monthTitle(`${key}-01`)}</h3>
              <ol className="timeline-list glass">
                {items.map((c) => {
                  const sub = subsById.get(c.subscriptionId);
                  const failed = c.event === 'payment_failed';
                  const shown = showMoney({ amount: c.amount, currency: c.currency }, display, rates);
                  return (
                    <li key={c.ids.join(',')} className="timeline-list__row">
                      <span className="timeline-list__date">{dayFormat(c.date)}</span>
                      <button type="button" className="timeline-list__name web-history__name" onClick={() => openSubscription(c.subscriptionId)}>
                        {sub ? <ProviderLogo sub={sub} /> : null}
                        <span>
                          {c.name}
                          <span className={`timeline-list__meta ${failed || c.event === 'unexpected_charge' ? 'web-soon' : ''}`}>
                            {failed ? 'Payment failed' : c.event === 'unexpected_charge' ? 'Unexpected charge: differs from the last one' : 'Charged'}
                          </span>
                        </span>
                      </button>
                      <span className="timeline-list__amount">
                        {shown.main}
                        {shown.original && <span className="timeline-list__meta">{shown.original}</span>}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))
        )}
      </section>
    </>
  );
}

type BankFilter = 'recurring' | 'failing' | 'untracked' | 'all';

const BANK_FILTERS: { key: BankFilter; label: string; test: (m: MerchantCharges) => boolean }[] = [
  { key: 'recurring', label: 'Keeps charging', test: (m) => m.repeats && m.state !== 'refunded' },
  { key: 'failing', label: 'Failing', test: (m) => m.state === 'failing' },
  {
    key: 'untracked',
    label: 'Not a tracked subscription',
    test: (m) => !m.subscriptionId && (m.succeeded.length > 0 || m.failed.length > 0),
  },
  { key: 'all', label: 'All', test: () => true },
];

/**
 * An amount from a bank email in the display currency, with the amount as stated underneath. With no
 * confirmed currency it is exactly as written.
 */
function bankAmount(c: BankCharge, display: string, rates: Rates | null): Shown {
  if (c.amount == null) return { main: c.amountRaw ?? '—', original: null, state: 'unconfirmed' };
  if (!c.currency)
    return { main: c.amountRaw ?? formatMoney({ amount: c.amount, currency: null }), original: 'Currency not confirmed', state: 'unconfirmed' };
  return showMoney({ amount: c.amount, currency: c.currency }, display, rates);
}

const monthYear = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' }).format(new Date(iso));

/**
 * Charges from bank, card and payment emails (get_bank_charges), by merchant, including ones Trace
 * hasn't attached to a subscription. "Keeps charging": successful charges in two or more months.
 * Facts only: what was charged, declined or refunded, when, and the amount as written.
 */
function BankCharges({
  charges,
  display,
  rates,
}: {
  charges: BankCharge[] | null;
  display: string;
  rates: Rates | null;
}) {
  const [filter, setFilter] = useState<BankFilter>('recurring');
  const groups = charges ? groupByMerchant(charges) : [];
  const active = BANK_FILTERS.find((f) => f.key === filter)!;
  const shown = groups.filter(active.test);
  return (
    <section className="section">
      <div className="web-section-head">
        <h2 className="section__title">
          <Icon name="tag" size={18} /> From your bank and cards
        </h2>
        {charges && (
          <div className="chips" role="group" aria-label="Show">
            {BANK_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                className={`chip ${filter === f.key ? 'chip--on' : ''}`}
                aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}
              >
                {f.label} · {groups.filter(f.test).length}
              </button>
            ))}
          </div>
        )}
      </div>
      <p className="body">
        Charges and declines from bank, card and payment emails, including merchants Trace hasn’t matched to a
        subscription.
      </p>
      {charges == null ? (
        <p className="note">
          <Icon name="alert" size={14} />
          Waiting for a Trace server update (get_bank_charges) before these can be shown.
        </p>
      ) : shown.length === 0 ? (
        <p className="body">Nothing here.</p>
      ) : (
        <div className="web-table glass rise" role="table" aria-label="Bank and card charges">
          {shown.map((m) => (
            <MerchantRow key={m.key} m={m} display={display} rates={rates} />
          ))}
        </div>
      )}
    </section>
  );
}

function MerchantRow({ m, display, rates }: { m: MerchantCharges; display: string; rates: Rates | null }) {
  const latest = m.events[0]!;
  const lastCharge = m.succeeded[0];
  const lastFailure = m.failed[0];
  const amount = bankAmount(lastCharge ?? latest, display, rates);
  const first = m.succeeded[m.succeeded.length - 1];
  const history =
    m.succeeded.length > 0
      ? `Charged ${m.succeeded.length} ${m.succeeded.length === 1 ? 'time' : 'times'}${first && m.months > 1 ? ` since ${monthYear(first.at)}` : ''}`
      : 'No successful charge yet';
  const status =
    m.state === 'failing'
      ? { text: `${latest.kind === 'declined' ? 'Declined' : 'Failed'} ${dayFormat(new Date(latest.at))}`, warn: true }
      : m.state === 'pending'
        ? { text: 'Pending', warn: false }
        : m.state === 'refunded'
          ? { text: 'Refunded', warn: false }
          : m.state === 'one_time'
            ? { text: 'One-time purchase', warn: false }
            : { text: 'Charging', warn: false };
  return (
    <div className="web-table__row" role="row">
      <span className="web-table__merchant" role="cell">
        <ProviderLogo sub={{ provider: m.merchant, logoUrl: m.domain ? logoUrlForDomain(m.domain) : null }} />
        <span className="card__text">
          <span className="card__title">{m.merchant}</span>
          <span className="card__sub card__sub--one-line">
            {m.subscriptionId ? (
              <a className="link" href={routeHref({ page: 'subscription', id: m.subscriptionId })}>
                Tracked subscription
              </a>
            ) : (
              'Not matched to a subscription'
            )}
            {m.failed.length > 0 && ` · ${m.failed.length} declined or failed`}
          </span>
        </span>
      </span>
      <span className="web-table__amount" role="cell">
        <span className="web-table__value">{amount.main}</span>
        {amount.original && <span className="card__per">{amount.original}</span>}
        <span className="card__per">
          {lastCharge
            ? `last charge ${dayFormat(new Date(lastCharge.at))}`
            : `${latest.kind.replace('_', ' ')} ${dayFormat(new Date(latest.at))}`}
        </span>
      </span>
      <span className="web-table__date" role="cell">
        <span className="card__per">{history}</span>
        {lastFailure && m.state !== 'failing' && (
          <span className="card__per">Last declined {dayFormat(new Date(lastFailure.at))}</span>
        )}
      </span>
      <span className="web-table__end" role="cell">
        <span className={`status ${status.warn ? 'status--review' : ''} web-nowrap`}>
          <Icon name={status.warn ? 'alert' : m.state === 'charging' ? 'check' : 'sync'} size={12} /> {status.text}
        </span>
      </span>
    </div>
  );
}

