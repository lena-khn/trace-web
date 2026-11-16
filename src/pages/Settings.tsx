import { useMemo, useState } from 'react';
import { Icon } from '../shared/components/Icon';
import { PageHead } from '../components';
import { SUPPORT_EMAIL } from '../legal';
import { LegalLinks } from '../LegalLinks';
import {
  currencyName,
  currencyOptions,
  currencySymbol,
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
  const saving = busy === 'currency';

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

      <section className="section" aria-labelledby="legal-title">
        <h2 className="section__title" id="legal-title">
          <Icon name="check" size={18} /> Legal and support
        </h2>
        <p className="body">
          How Trace handles your data, how billing and refunds work, and the terms for using Trace. Questions:{' '}
          <a className="link" href={`mailto:${SUPPORT_EMAIL}`}>
            {SUPPORT_EMAIL}
          </a>
          .
        </p>
        <LegalLinks className="web-settings__legal" />
      </section>
    </>
  );
}
