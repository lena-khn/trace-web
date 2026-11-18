import { inInbox, upcomingRenewals } from '../shared/api/data';
import { Icon } from '../shared/components/Icon';
import { trialEndText } from '../shared/components/TrialRow';
import {
  Button,
  InboxFilter,
  SpendingAmount,
  UnconvertedNote,
  amountLines,
} from '../shared/components/ui';
import { formatShortDate, localToday } from '../shared/lib/date';
import { convert, formatMoney } from '../shared/lib/money';
import { RatesNote, SavingsPanel } from '../shared/components/Savings';
import type { ReactNode } from 'react';
import { EstimatedTag, PageHead, ProviderLogo, RailBox, SubscriptionTable, Tile, WebInboxFilter } from '../components';
import { openSubscription, planLine } from '../format';
import { daysText, daysUntil } from '../data';
import { monthlyIn, sortSubs, subsIn } from '../list';
import { reasonText } from '../shared/components/ui';
import { ReviewButton } from '../review-context';
import { routeHref } from '../route';
import { showMoney } from '../currency';
import type { DashActions, DashState } from '../useDashboard';
import { FreeSummary, atRisk } from '../FreemiumGate';
import { plansHref, trackFreemium } from '../freemium';
import { chargeFlagText, chargeFlags } from '../payments';
import { DiscoveryFigures, DiscoveryMomentHost, ForgottenYearly } from '../DiscoveryView';

type Ready = Extract<DashState, { kind: 'ready' }>;

/** Rows in the Overview's table; the Subscriptions page has them all. */
const TABLE_ROWS = 8;
const LARGEST = 5;
const TRIALS_IN_PANEL = 3;
const REVIEW_ROWS = 4;

/** The Overview: the main column and its right panel. Everything comes from the server's data. */
export function Overview({
  state,
  actions,
  busy = null,
}: {
  state: Ready;
  actions: DashActions;
  busy?: string | null;
}): {
  main: ReactNode;
  rail?: ReactNode;
} {
  const { data } = state;
  const inbox = state.selectedInbox;
  const today = localToday();
  const display = data.currency;

  if (data.accounts.length === 0 && data.subscriptions.length === 0) {
    return {
      main: (
        <>
          <PageHead title="Overview" />
          <div className="hero rise">
            <h2 className="display">Connect Gmail</h2>
            <p className="body">
              Trace looks for receipts, renewals and trials in your inbox. Your monthly total appears here once
              Trace finds a subscription.
            </p>
          </div>
          <div>
            <Button
              variant="light"
              busy={busy === 'gmail'}
              onClick={() => actions.connectGmail({ loginHint: state.user.email })}
            >
              <Icon name="mail" size={16} /> Connect Gmail
            </Button>
          </div>
        </>
      ),
    };
  }

  // Only verified, still-running rows are subscriptions here, as on the app's Home; uncertain
  // detections never count. The total itself is the server's (get_totals_for, same inbox filter).
  const mine = data.subscriptions.filter((s) => inInbox(s, inbox));
  const active = sortSubs(
    subsIn(data.subscriptions, 'active', inbox),
    'next',
    today,
    display,
    data.rates,
  );
  // Same rule as the Subscriptions page's "To review" (list.ts groupOf): the two always agree.
  const toReview = sortSubs(
    subsIn(data.subscriptions, 'unconfirmed', inbox),
    'next',
    today,
    display,
    data.rates,
  );
  const unconfirmed = toReview.length;
  const trials = data.trials.filter((t) => inbox == null || t.accountIds.includes(inbox));
  const week = upcomingRenewals(active, today, 7);
  const scanning = data.accounts.filter((a) => a.scanning).length;
  const { spending } = data;
  // Verified charges due in the next 7 days, in the display currency. A charge whose currency has no
  // rate is counted in `left`, never guessed.
  let weekAmount = 0;
  let weekLeft = 0;
  let weekApprox = false;
  for (const s of week) {
    const c = s.price && display ? convert(s.price, display, data.rates) : null;
    if (!c) weekLeft += 1;
    else {
      weekAmount += c.amount;
      if (s.price?.currency !== display) weekApprox = true;
    }
  }
  let weekValue =
    display && (week.length === 0 || weekLeft < week.length)
      ? `${weekApprox ? '≈ ' : ''}${formatMoney({ amount: weekAmount, currency: display })}`
      : '—';
  let weekNote = `${week.length} ${week.length === 1 ? 'charge' : 'charges'}${weekLeft ? ` · ${weekLeft} not converted` : ''}`;

  // Free (the server's plan): the page has only the one charge Free shows, so the week's count and
  // total come from the server (every charge, no details). The same for the trials count.
  const upcomingGate = data.upcomingGate;
  const free = upcomingGate?.tier === 'free' && inbox == null;
  const weekMore = free ? Math.max(upcomingGate.weekCount - week.length, 0) : 0;
  if (free) {
    const shown =
      upcomingGate.weekAmount != null
        ? showMoney({ amount: upcomingGate.weekAmount, currency: upcomingGate.currency }, display, data.rates)
        : null;
    weekValue =
      upcomingGate.weekCount === 0
        ? formatMoney({ amount: 0, currency: display })
        : shown && shown.state !== 'unavailable'
          ? shown.main
          : '—';
    weekNote = `${upcomingGate.weekCount} ${upcomingGate.weekCount === 1 ? 'charge' : 'charges'}`;
  }
  const trialCount = free && data.trialsGate ? data.trialsGate.activeCount : trials.length;

  const main = (
    <>
      <PageHead title="Overview">
        <WebInboxFilter accounts={data.accounts} selected={inbox} onSelect={actions.selectInbox} />
      </PageHead>

      <div className="web-summary">
        <div className="web-total glass rise">
          <span className="label label--icon">
            <Icon name="wallet" size={14} /> Monthly spending
          </span>
          {/* No verified subscription yet: nothing is counted, so the total is zero, not missing. */}
          {spending ? (
            <SpendingAmount monthly={spending.monthly} />
          ) : active.length === 0 ? (
            <SpendingAmount monthly={{ amount: 0, currency: display }} />
          ) : (
            <p className="display">Total not available</p>
          )}
          {!spending && active.length > 0 && (
            <p className="note">
              <Icon name="alert" size={14} />
              {data.failed?.includes('totals')
                ? 'The total didn’t load. Try again.'
                : `No ${display} total right now: an exchange rate is missing.`}
            </p>
          )}
          {spending?.yearly && <p className="body">{formatMoney(spending.yearly)} a year</p>}
          <div className="web-total__notes">
            {spending && <UnconvertedNote count={spending.unconvertedCount} />}
            {spending && <RatesNote rates={data.rates} display={display} subs={active} />}
            {unconfirmed > 0 && (
              <p className="note">
                <Icon name="alert" size={14} />
                {unconfirmed} to review, not counted
              </p>
            )}
            {scanning > 0 && (
              <p className="note">
                <Icon name="sync" size={14} className="spin" />
                Reading {scanning === 1 ? 'an inbox' : `${scanning} inboxes`}; more may appear.
              </p>
            )}
          </div>
        </div>
        <div className="web-tiles">
          <Tile
            label="Next 7 days"
            value={weekValue}
            note={weekNote}
            href={routeHref({ page: 'upcoming' })}
          />
          <Tile label="Active" value={String(active.length)} note={active.length === 1 ? 'subscription' : 'subscriptions'} />
          <Tile label="Free trials" value={String(trialCount)} note="active" href={routeHref({ page: 'trials' })} />
          <Tile label="Inboxes" value={String(data.accounts.length)} note="connected" href={routeHref({ page: 'accounts' })} />
        </div>
      </div>

      {free && (
        <FreeSummary
          monthly={spending ? formatMoney(spending.monthly) : null}
          yearly={spending?.yearly ? formatMoney(spending.yearly) : null}
          count={active.length}
          trialsThisWeek={data.trialsGate?.endingThisWeek ?? 0}
          upcoming={atRisk(upcomingGate.totalAmount, upcomingGate.currency, display, data.rates)}
        />
      )}

      {/* Every inbox only: the server's summary covers all connected inboxes. */}
      {data.discovery && inbox == null && data.discovery.total.count > 0 && (
        <DiscoveryFigures d={data.discovery} display={display} rates={data.rates} />
      )}
      {inbox == null && <DiscoveryMomentHost d={data.discovery} display={display} rates={data.rates} />}

      <section className="section">
        <div className="web-section-head">
          <h2 className="section__title">
            <Icon name="calendar" size={18} /> Next 7 days
          </h2>
          <a className="link" href={routeHref({ page: 'upcoming' })}>
            All upcoming charges
          </a>
        </div>
        {weekMore > 0 && (
          <p className="note">
            {weekMore} more {weekMore === 1 ? 'charge' : 'charges'} this week ·{' '}
            <a
              className="link"
              href={plansHref('upcoming_charges')}
              onClick={() => trackFreemium('pro_upgrade_clicked', 'upcoming_charges', weekMore)}
            >
              See all with Pro
            </a>
          </p>
        )}
        {week.length === 0 && weekMore === 0 ? (
          <p className="body">No verified charges in the next 7 days.</p>
        ) : week.length === 0 ? null : (
          <div className="web-strip">
            {week.map((s) => {
              const sub = active.find((a) => a.id === s.id)!;
              // Red when it renews automatically or its last charge was unexpected (evidence only).
              const flags = chargeFlags(sub, data.activity);
              const flagText = flags.length ? chargeFlagText(flags) : undefined;
              return (
                <button
                  key={s.id}
                  type="button"
                  className={`web-charge glass rise${flags.length ? ' web-charge--flagged' : ''}`}
                  title={flagText}
                  aria-description={flagText}
                  onClick={() => openSubscription(s.id)}
                >
                  <ProviderLogo sub={sub} />
                  <span className="card__text">
                    <span className="card__title">{s.provider}</span>
                    <span className="card__sub card__sub--one-line">{planLine(sub)}</span>
                  </span>
                  <span className="web-charge__right">
                    <span className="web-table__value">{amountLines(s, display, data.rates).main}</span>
                    <span className="card__per">
                      {s.renewalBasis === 'estimated' && <EstimatedTag />}
                      {formatShortDate(s.nextRenewal!)} · {daysText(daysUntil(s.nextRenewal!, today))}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <section className="section">
        <div className="web-section-head">
          <h2 className="section__title">
            <Icon name="check" size={18} /> Your subscriptions
          </h2>
          <a className="link" href={routeHref({ page: 'subscriptions' })}>
            See all {active.length}
          </a>
        </div>
        {active.length === 0 ? (
          <p className="body">
            {inbox ? 'None verified in this inbox.' : 'None verified yet.'}
            {unconfirmed > 0 && ' Review the ones below to count them.'}
          </p>
        ) : (
          <SubscriptionTable subs={active.slice(0, TABLE_ROWS)} data={data} />
        )}
      </section>

      {data.discovery && inbox == null && <ForgottenYearly d={data.discovery} display={display} rates={data.rates} />}

      {unconfirmed > 0 && (
        <section className="section" id="to-review">
          <div className="web-section-head">
            <h2 className="section__title">
              <Icon name="alert" size={18} /> To review
            </h2>
            <a className="link" href={routeHref({ page: 'subscriptions', show: 'unconfirmed' })}>
              See all {unconfirmed}
            </a>
          </div>
          <p className="note">Found in your emails but not counted until confirmed.</p>
          <ul className="web-review-list glass rise">
            {toReview.slice(0, REVIEW_ROWS).map((s) => (
              <li key={s.id} className="web-review-item">
                <button type="button" className="web-review-item__main" onClick={() => openSubscription(s.id)}>
                  <ProviderLogo sub={s} />
                  <span className="card__text">
                    <span className="card__title">{s.provider}</span>
                    <span className="card__per">
                      {s.amountText ?? (s.price ? amountLines(s, display, data.rates).main : 'No amount')}
                    </span>
                    <span className="card__per">{reasonText(s.verification.reasons) || 'Details missing'}</span>
                  </span>
                </button>
                <ReviewButton sub={s} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.savings && inbox == null && (
        <section className="section">
          <div className="web-section-head">
            <h2 className="section__title">
              <Icon name="piggy" size={18} /> Savings
            </h2>
            <a className="link" href={routeHref({ page: 'savings' })}>
              History and export
            </a>
          </div>
          {data.savings.provenCount + data.savings.potentialCount > 0 ? (
            <SavingsPanel savings={data.savings} />
          ) : (
            <p className="body">No confirmed cancellations yet.</p>
          )}
        </section>
      )}
    </>
  );

  // Right panel: what needs a look, price increases, trials ending, the largest subscriptions.
  const attention = data.accounts.filter((a) => a.status === 'reauth_required' || a.status === 'revoked' || a.status === 'error');
  const awaiting = data.awaitingProof.filter((id) => mine.some((s) => s.id === id)).length;
  const failing = mine.filter((s) => s.status === 'past_due').length;
  const increases = data.priceIncreases.filter((p) => active.some((s) => s.id === p.subscriptionId));
  const ending = trials
    .filter((t) => t.endDate && t.daysLeft != null)
    .sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0))
    .slice(0, TRIALS_IN_PANEL);
  const largest = active
    .map((s) => ({ s, monthly: monthlyIn(s, display, data.rates) }))
    .filter((x): x is { s: (typeof active)[number]; monthly: number } => x.monthly != null)
    .sort((a, b) => b.monthly - a.monthly)
    .slice(0, LARGEST);

  const rail = (
    <>
      <RailBox title="Needs attention" icon="alert">
        {unconfirmed === 0 && attention.length === 0 && awaiting === 0 && failing === 0 ? (
          <p className="body">Nothing needs a look right now.</p>
        ) : (
          <ul className="web-rail__list">
            {failing > 0 && (
              <li>
                <a className="link web-soon" href={routeHref({ page: 'payments' })}>
                  {failing} failing {failing === 1 ? 'payment' : 'payments'}
                </a>
                <span className="card__per">The renewal payment didn’t go through</span>
              </li>
            )}
            {unconfirmed > 0 && (
              <li>
                <a className="link" href={routeHref({ page: 'subscriptions', show: 'unconfirmed' })}>
                  {unconfirmed} to review
                </a>
                <span className="card__per">Not counted until confirmed</span>
              </li>
            )}
            {attention.map((a) => (
              <li key={a.id}>
                <span className="status status--review">
                  <Icon name="alert" size={12} /> {a.email}
                </span>
                <span className="card__per">
                  {a.status === 'error' ? 'Trace can’t reach this inbox' : 'Access ended: '}
                  {a.status !== 'error' && (
                    <a className="link" href={routeHref({ page: 'accounts' })}>
                      reconnect
                    </a>
                  )}
                </span>
              </li>
            ))}
            {awaiting > 0 && (
              <li>
                <span className="status status--wait">
                  <Icon name="sync" size={12} /> {awaiting} awaiting a cancellation email
                </span>
                <span className="card__per">Counted as saved once the provider confirms</span>
              </li>
            )}
          </ul>
        )}
      </RailBox>

      {increases.length > 0 && (
        <RailBox title="Price increases" icon="trendUp">
          <ul className="web-rail__list">
            {increases.map((p) => (
              <li key={p.subscriptionId} className="web-rail__pair">
                <span>
                  <span className="card__title">{p.name}</span>
                  <span className="card__per">
                    {increaseText(p, display, data.rates)}
                  </span>
                </span>
                <span className="price-up">+{p.percent}%</span>
              </li>
            ))}
          </ul>
        </RailBox>
      )}

      {ending.length > 0 && (
        <RailBox title="Trials ending" icon="sparkle">
          <ul className="web-rail__list">
            {ending.map((t) => (
              <li key={t.id}>
                <span className="card__title">{t.name}</span>
                <span className="card__per">{trialEndText(t)}</span>
              </li>
            ))}
          </ul>
        </RailBox>
      )}

      {largest.length > 0 && display && (
        <RailBox title="Largest subscriptions" icon="wallet">
          <ul className="web-rail__list">
            {largest.map(({ s, monthly }) => (
              <li key={s.id} className="web-rail__pair">
                <a className="web-plain-link card__title" href={routeHref({ page: 'subscription', id: s.id })}>
                  {s.provider}
                </a>
                <span className="web-table__value">
                  {s.price?.currency === display ? '' : '≈ '}
                  {formatMoney({ amount: monthly, currency: display })}/mo
                </span>
              </li>
            ))}
          </ul>
        </RailBox>
      )}
    </>
  );

  return { main, rail };
}

/**
 * "≈ €9.20 → ≈ €11.04" in the display currency; as charged ("$10.00 → $12.00") when there is no
 * rate. The percentage is always the one charged: exchange rates never make a price increase.
 */
function increaseText(
  p: { previous: number; current: number; currency: string },
  display: string,
  rates: Ready['data']['rates'],
): string {
  const before = showMoney({ amount: p.previous, currency: p.currency }, display, rates);
  const after = showMoney({ amount: p.current, currency: p.currency }, display, rates);
  if (before.state === 'unavailable' || after.state === 'unavailable')
    return `${formatMoney({ amount: p.previous, currency: p.currency })} → ${formatMoney({ amount: p.current, currency: p.currency })} · conversion to ${display} unavailable`;
  return `${before.main} → ${after.main}`;
}
