import { useMemo, useState } from 'react';
import { Icon } from '../shared/components/Icon';
import { formatShortDate } from '../shared/lib/date';
import { PageHead } from '../components';
import {
  currencyName,
  currencyOptions,
  currencySymbol,
  rateSourceName,
  ratesInUse,
  searchCurrencies,
} from '../currency';
import type { DashActions, DashState } from '../useDashboard';

type Ready = Extract<DashState, { kind: 'ready' }>;

/**
 * Settings: the display currency. Saved on the Trace profile, so it is the same after signing in
 * again, on another device, in the extension and in the phone app. Billed amounts never change.
 */
export function Settings({
  state,
  actions,
  busy,
}: {
  state: Ready;
  actions: DashActions;
  busy: string | null;
}) {
  const { data } = state;
  const [query, setQuery] = useState('');
  const options = useMemo(() => currencyOptions(data.rates), [data.rates]);
  const shown = searchCurrencies(options, query);
  const current = data.currency;
  const rates = data.rates;
  const saving = busy === 'currency';
  // Every currency the user is billed in: subscriptions, charges and bank emails.
  const inUse = ratesInUse(
    [
      ...data.subscriptions.map((s) => s.price?.currency),
      ...(data.activity ?? []).map((a) => a.currency),
      ...(data.bankCharges ?? []).map((c) => c.currency),
    ],
    current,
    rates,
  );

  return (
    <>
      <PageHead title="Settings" />

      <section className="section" aria-labelledby="currency-title">
        <h2 className="section__title" id="currency-title">
          <Icon name="wallet" size={18} /> Currency
        </h2>
        <p className="body">
          Every amount in Trace is shown in this currency. Your subscriptions keep the currency they’re billed in;
          only what you see is converted.
        </p>

        <div className="web-currency-now glass rise">
          <span className="icon-circle" aria-hidden="true">
            {currencySymbol(current)}
          </span>
          <span className="card__text">
            <span className="label">Display currency</span>
            <span className="card__title">
              {currencyName(current) ?? current} · {current}
            </span>
          </span>
          {saving && <Icon name="sync" size={16} className="spin" />}
        </div>

        <div className="web-toolbar rise" role="search">
          <input
            className="field__input web-search"
            type="search"
            placeholder="Search currency, code or symbol"
            aria-label="Search currencies"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <span className="card__per">{options.length} currencies</span>
        </div>

        {shown.length === 0 ? (
          <p className="body">No currency matches “{query.trim()}”.</p>
        ) : (
          <ul className="web-currency-list glass" role="listbox" aria-label="Currencies">
            {shown.map((o) => {
              const on = o.code === current;
              return (
                <li key={o.code} role="option" aria-selected={on}>
                  <button
                    type="button"
                    className={`web-currency ${on ? 'web-currency--on' : ''}`}
                    disabled={saving}
                    onClick={() => actions.setCurrency(o.code)}
                  >
                    <span className="web-currency__symbol" aria-hidden="true">
                      {o.symbol}
                    </span>
                    <span className="card__text">
                      <span className="card__title">{o.name}</span>
                      <span className="card__per">
                        {o.code}
                        {!o.hasRate && ' · No exchange rate right now: amounts stay as billed'}
                      </span>
                    </span>
                    {on && <Icon name="check" size={16} />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="section" aria-labelledby="rates-title">
        <h2 className="section__title" id="rates-title">
          <Icon name="sync" size={18} /> Exchange rates
        </h2>
        {inUse.length > 0 && (
          <>
            <h3 className="label">Rates in use, to {current}</h3>
            <dl className="web-facts glass" aria-label={`Exchange rates to ${current}`}>
              {inUse.map((r) => (
                <div key={r.from} className="web-facts__row">
                  <dt className="label">
                    {currencyName(r.from) ?? r.from} · {r.from}
                  </dt>
                  <dd className="body">{r.text ?? `No rate right now: ${r.from} amounts stay as billed`}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
        <dl className="web-facts glass">
          <div className="web-facts__row">
            <dt className="label">Source</dt>
            <dd className="body">{rates ? rateSourceName(rates.source) : 'Not loaded'}</dd>
          </div>
          <div className="web-facts__row">
            <dt className="label">Rates published</dt>
            <dd className="body">{rates?.rateDate ? formatShortDate(rates.rateDate) : 'Not loaded'}</dd>
          </div>
          <div className="web-facts__row">
            <dt className="label">Saved in Trace</dt>
            <dd className="body">
              {rates?.fetchedAt
                ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
                    new Date(rates.fetchedAt),
                  )
                : 'Not known'}
            </dd>
          </div>
        </dl>
        <p className="note">
          <Icon name="alert" size={14} />
          Trace checks for new rates every hour and updates this page as soon as they change. The source
          publishes new rates once a day. Converted amounts are estimates at the latest rate, for past charges and savings too (not the rate on
          the day they were charged). An amount with no rate is shown as billed and left out of totals.
        </p>
      </section>
    </>
  );
}
