import { useEffect, useState } from 'react';
import { Dialog } from './Dialog';
import { EstimatedTag, ProviderLogo, Tile } from './components';
import { showMoney } from './currency';
import { daysText } from './data';
import { finishMoment, markDiscoverySeen, momentFeatures, momentPending, type Discovery, type YearlyRow } from './discovery';
import { longDate } from './format';
import { onceThisSession, plansHref, trackFreemium } from './freemium';
import { fetchPlanCatalog } from './plans';
import { routeHref } from './route';
import { Icon } from './shared/components/Icon';
import { Button } from './shared/components/ui';

import type { Rates } from './shared/lib/money';

/** An amount from the summary (in its currency) in the display currency; "—" when it can't be. */
function shown(amount: number, from: string, display: string, rates: Rates | null): string {
  const s = showMoney({ amount, currency: from }, display, rates);
  return s.state === 'unavailable' ? '—' : s.main;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Overview's monthly and yearly figures (get_discovery_summary). The same verified, running
 * subscriptions as the spending total; every figure is the server's.
 */
export function DiscoveryFigures({ d, display, rates }: { d: Discovery; display: string; rates: Rates | null }) {
  const money = (amount: number) => shown(amount, d.currency, display, rates);
  const left = d.total.unconverted;
  return (
    <section className="section" aria-labelledby="discovery-figures">
      <div className="web-section-head">
        <h2 id="discovery-figures" className="section__title">
          <Icon name="wallet" size={18} /> Monthly and yearly
        </h2>
      </div>
      <div className="web-tiles">
        <Tile label="Monthly plans" value={String(d.monthly.count)} note={`${money(d.monthly.amount)} a month`} />
        <Tile
          label="Yearly plans"
          value={String(d.yearly.count)}
          note={`${money(d.yearly.amount)} a year · ${money(d.yearly.monthlyEquivalent)}/mo`}
        />
        <Tile label="All subscriptions, a year" value={money(d.total.annual)} note={`${money(d.total.monthly)} a month`} />
        <Tile
          label="Yearly renewals"
          value={String(d.upcomingYearly.count)}
          note={
            d.upcomingYearly.count > 0
              ? `${money(d.upcomingYearly.amount)} in the next ${d.upcomingYearly.windowDays} days`
              : `none in the next ${d.upcomingYearly.windowDays} days`
          }
        />
      </div>
      <div className="web-total__notes">
        {d.other.count > 0 && (
          <p className="note">
            Includes {plural(d.other.count, 'weekly or quarterly plan', 'weekly or quarterly plans')} (
            {money(d.other.monthlyAmount)} a month).
          </p>
        )}
        {left > 0 && (
          <p className="note">
            <Icon name="alert" size={14} />
            {plural(left, 'subscription', 'subscriptions')} not in these totals: no exchange rate for its currency.
          </p>
        )}
        {d.renewingSoon.count > 0 && (
          <p className="note">
            <Icon name="calendar" size={14} />
            {plural(d.renewingSoon.count, 'renewal', 'renewals')} in the next {d.renewingSoon.windowDays} days.
          </p>
        )}
      </div>
    </section>
  );
}

/** One yearly plan: when it was last paid and when it renews (an estimate always says so). */
function YearlyItem({ row, display, rates }: { row: YearlyRow; display: string; rates: Rates | null }) {
  const price = showMoney({ amount: row.price, currency: row.currency }, display, rates);
  const soon = row.daysUntil != null && row.daysUntil >= 0 && row.daysUntil <= 30;
  return (
    <li className="yearly-item">
      <a className="yearly-item__main web-plain-link" href={routeHref({ page: 'subscription', id: row.id })}>
        <ProviderLogo sub={{ provider: row.name, logoUrl: row.logoUrl }} />
        <span className="card__text">
          <span className="card__title">{row.name}</span>
          <span className="card__per">
            {row.lastPayment ? `Last paid ${longDate(row.lastPayment)}` : 'Last payment not in the emails'}
            {row.status === 'cancelling' ? ' · cancelling' : ''}
          </span>
        </span>
      </a>
      <span className="yearly-item__price">
        <span className="web-table__value">{price.main} a year</span>
        {price.original && <span className="card__per">{price.original}</span>}
      </span>
      <span className="yearly-item__date">
        {row.nextRenewal ? (
          <>
            <span className="web-table__value">{longDate(row.nextRenewal)}</span>
            <span className={`card__per ${soon ? 'web-soon' : ''}`}>
              {row.basis === 'estimated' && <EstimatedTag />}
              {row.daysUntil != null && row.daysUntil < 0 ? `Was due ${daysText(row.daysUntil)}` : daysText(row.daysUntil ?? 0)}
            </span>
          </>
        ) : (
          <span className="card__per">No renewal date in the emails</span>
        )}
      </span>
    </li>
  );
}

/**
 * Forgotten yearly subscriptions: verified yearly plans, the soonest renewal first. On Free the
 * server sends the first one only; the rest are generic blurred shapes over a count and a total.
 */
export function ForgottenYearly({ d, display, rates }: { d: Discovery; display: string; rates: Rates | null }) {
  const fy = d.forgottenYearly;
  const hidden = d.tier === 'free' ? fy.hiddenCount : 0;
  useEffect(() => {
    if (hidden > 0 && onceThisSession('upsell:yearly_renewals')) trackFreemium('upsell_viewed', 'yearly_renewals', hidden);
  }, [hidden]);
  if (fy.totalCount === 0) return null;
  const hiddenTotal = fy.hiddenAmount != null ? shown(fy.hiddenAmount, d.currency, display, rates) : null;
  return (
    <section className="section" aria-labelledby="forgotten-yearly">
      <div className="web-section-head">
        <h2 id="forgotten-yearly" className="section__title">
          <Icon name="calendar" size={18} /> Forgotten yearly subscriptions
        </h2>
      </div>
      <p className="note">Yearly plans renew once a year, so they are easy to forget. The soonest renewal comes first.</p>
      {fy.rows.length > 0 && (
        <ul className="yearly-list glass rise">
          {fy.rows.map((row) => (
            <YearlyItem key={row.id} row={row} display={display} rates={rates} />
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <section className="free-gate glass" aria-labelledby="yearly-gate">
          <div className="free-gate__rows" aria-hidden="true">
            {Array.from({ length: Math.min(hidden, 3) }, (_, i) => (
              <div key={i} className="free-gate__row">
                <span className="free-gate__logo" />
                <span className="free-gate__lines">
                  <span />
                  <span />
                </span>
                <span className="free-gate__amount" />
              </div>
            ))}
          </div>
          <div className="free-gate__panel">
            <p id="yearly-gate" className="free-gate__summary">
              <span>{plural(hidden, 'more yearly plan', 'more yearly plans')}</span>
              {hiddenTotal && hiddenTotal !== '—' && <span className="free-gate__risk">{hiddenTotal} a year</span>}
            </p>
            <p className="free-gate__body">
              Pro shows every yearly renewal and reminds you 7, 3 and 1 day before each charge.
            </p>
            <a
              className="button button--light free-gate__cta"
              href={plansHref('yearly_renewals')}
              onClick={() => trackFreemium('pro_upgrade_clicked', 'yearly_renewals', hidden)}
            >
              See all with Pro
            </a>
          </div>
        </section>
      )}
    </section>
  );
}

/**
 * The one-time summary after the first full scan: the user's real numbers, then (Free) what Pro adds.
 * Recorded as seen on the server when it opens, so it never shows again on any device.
 */
export function DiscoveryMoment({
  d,
  display,
  rates,
  onClose,
}: {
  d: Discovery;
  display: string;
  rates: Rates | null;
  onClose: () => void;
}) {
  const [step, setStep] = useState<'found' | 'pro'>('found');
  const [features, setFeatures] = useState<string[] | null>(null);
  useEffect(() => {
    finishMoment();
    void markDiscoverySeen();
    trackFreemium('free_summary_viewed', 'discovery', d.total.count);
  }, [d.total.count]);
  useEffect(() => {
    if (d.tier !== 'free') return;
    let live = true;
    void fetchPlanCatalog()
      .catch(() => null)
      .then((c) => {
        if (live) setFeatures(c ? momentFeatures(c.paidFeatures) : []);
      });
    return () => {
      live = false;
    };
  }, [d.tier]);

  const money = (amount: number) => shown(amount, d.currency, display, rates);
  const found = d.total.count > 0;
  const offerPro = found && d.tier === 'free';

  if (step === 'pro') {
    return (
      <Dialog
        title="Now make sure you never forget them"
        onClose={onClose}
        footer={
          <div className="moment__actions">
            <Button variant="ghost" onClick={onClose}>
              Not now
            </Button>
            <a
              className="button button--light"
              href={plansHref('discovery')}
              data-autofocus
              onClick={() => trackFreemium('pro_upgrade_clicked', 'discovery', d.total.count)}
            >
              See Pro
            </a>
          </div>
        }
      >
        <p className="body">Trace Pro helps monitor upcoming renewals, forgotten yearly charges, price increases, and more.</p>
        {features && features.length > 0 && (
          <ul className="moment__perks">
            {features.map((f) => (
              <li key={f}>
                <Icon name="check" size={14} /> {f}
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    );
  }

  return (
    <Dialog
      title={found ? 'You found your hidden subscriptions' : 'No verified subscriptions yet'}
      onClose={onClose}
      footer={
        <div className="moment__actions">
          {offerPro ? (
            <button type="button" className="button button--light" data-autofocus onClick={() => setStep('pro')}>
              Continue
            </button>
          ) : (
            <button type="button" className="button button--light" data-autofocus onClick={onClose}>
              Done
            </button>
          )}
        </div>
      }
    >
      {found ? (
        <>
          <ul className="moment__facts">
            <li>
              <strong>{d.monthly.count}</strong> monthly {d.monthly.count === 1 ? 'subscription' : 'subscriptions'}
            </li>
            <li>
              <strong>{d.yearly.count}</strong> yearly {d.yearly.count === 1 ? 'subscription' : 'subscriptions'}
            </li>
            <li>
              <strong>{money(d.monthly.amount)}</strong> in monthly recurring spending
            </li>
            <li>
              <strong>{money(d.yearly.amount)}</strong> in yearly subscriptions
            </li>
            <li>
              <strong>{money(d.total.annual)}</strong> a year for all your subscriptions
            </li>
          </ul>
          <p className="body">Some subscriptions renew only once a year. Trace helps you remember them before the next charge.</p>
          {d.total.unconverted > 0 && (
            <p className="note">
              {plural(d.total.unconverted, 'subscription isn’t', 'subscriptions aren’t')} in these totals: no exchange rate
              for its currency.
            </p>
          )}
        </>
      ) : (
        <p className="body">
          Trace finished reading your inbox and didn’t find a subscription it could verify.{' '}
          {d.needsReview > 0
            ? 'Some it found need a quick review before they count.'
            : 'New receipts are read as they arrive, and subscriptions appear here when they do.'}
        </p>
      )}
      {found && d.needsReview > 0 && (
        <p className="note">
          {plural(d.needsReview, 'more was', 'more were')} found but {d.needsReview === 1 ? 'isn’t' : 'aren’t'} counted until you
          review {d.needsReview === 1 ? 'it' : 'them'}.
        </p>
      )}
    </Dialog>
  );
}

/** Opens the one-time summary when the server says so (Overview, every inbox), once per tab. */
export function DiscoveryMomentHost({ d, display, rates }: { d: Discovery | null | undefined; display: string; rates: Rates | null }) {
  const [open, setOpen] = useState(() => momentPending(d));
  useEffect(() => {
    if (momentPending(d)) setOpen(true);
  }, [d]);
  if (!open || !d) return null;
  return <DiscoveryMoment d={d} display={display} rates={rates} onClose={() => setOpen(false)} />;
}
