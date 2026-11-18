import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../shared/components/Icon';
import { PageHead } from '../components';
import { Dialog } from '../Dialog';
import { Button } from '../shared/components/ui';
import type { Rates } from '../shared/lib/money';
import { SUPPORT_EMAIL } from '../legal';
import { LegalLinks } from '../LegalLinks';
import {
  currencyName,
  currencyOptions,
  currencySymbol,
  searchCurrencies,
} from '../currency';
import type { DashActions, DashState } from '../useDashboard';
import { useFeatureAlertSetting } from '../FeatureAlert';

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
  const [picking, setPicking] = useState(false);
  const current = data.currency;
  const saving = busy === 'currency';
  const tips = useFeatureAlertSetting();

  return (
    <>
      <PageHead title="Settings" />

      <section className="section" aria-labelledby="currency-title">
        <h2 className="section__title" id="currency-title">
          <Icon name="wallet" size={18} /> Currency
        </h2>
        <div className="web-currency-now glass rise">
          <span className="icon-circle" aria-hidden="true">
            {currencySymbol(current)}
          </span>
          <span className="card__text">
            <span className="card__title">
              {currencyName(current) ?? current} · {current}
            </span>
            <span className="card__per">Every amount is shown in it. Billed amounts never change.</span>
          </span>
          {saving ? (
            <Icon name="sync" size={16} className="spin" />
          ) : (
            <button type="button" className="button button--small button--ghost" onClick={() => setPicking(true)}>
              Change
            </button>
          )}
        </div>
      </section>

      {tips.enabled != null && (
        <section className="section" aria-labelledby="tips-title">
          <h2 className="section__title" id="tips-title">
            <Icon name="bell" size={18} /> Pro feature tips
          </h2>
          <label className="web-currency-now web-tips glass rise">
            <span className="card__text">
              <span className="card__title">Show occasional Pro feature tips</span>
              <span className="card__per">
                A short note now and then about a Pro feature, here and in the Trace extension.
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="switch"
              checked={tips.enabled}
              aria-checked={tips.enabled}
              disabled={tips.saving}
              onChange={() => tips.setEnabled(!tips.enabled)}
            />
          </label>
        </section>
      )}

      <section className="section" aria-labelledby="legal-title">
        <h2 className="section__title" id="legal-title">
          <Icon name="check" size={18} /> Legal and support
        </h2>
        <LegalLinks className="web-settings__legal" />
        <p className="note">
          Questions:{' '}
          <a className="link" href={`mailto:${SUPPORT_EMAIL}`}>
            {SUPPORT_EMAIL}
          </a>
        </p>
      </section>

      {picking && (
        <CurrencyDialog
          current={current}
          rates={data.rates}
          onClose={() => setPicking(false)}
          onSave={(code) => {
            setPicking(false);
            actions.setCurrency(code);
          }}
        />
      )}
    </>
  );
}

/**
 * The display currency, chosen in a centred dialog: search, one list (the only thing that scrolls,
 * and only when it must), the choice marked, and Save / Cancel always visible. Saving converts at
 * once; nothing reads Gmail again.
 */
export function CurrencyDialog({
  current,
  rates,
  onClose,
  onSave,
}: {
  current: string;
  rates: Rates | null;
  onClose: () => void;
  onSave: (code: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState(current);
  const options = useMemo(() => currencyOptions(rates), [rates]);
  const shown = searchCurrencies(options, query);
  // The current choice in view when the dialog opens.
  useEffect(() => {
    document.querySelector('.web-dialog .web-currency--on')?.scrollIntoView({ block: 'center' });
  }, []);
  return (
    <Dialog
      title="Display currency"
      onClose={onClose}
      footer={
        <>
          <Button variant="light" block onClick={() => (chosen === current ? onClose() : onSave(chosen))}>
            Save
          </Button>
          <Button variant="ghost" block onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <input
        className="field__input web-dialog__search"
        type="search"
        placeholder={`Search ${options.length} currencies`}
        aria-label="Search currencies"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        data-autofocus=""
      />
      {shown.length === 0 ? (
        <p className="body">No currency matches “{query.trim()}”.</p>
      ) : (
        <ul className="web-currency-list" role="listbox" aria-label="Currencies">
          {shown.map((o) => {
            const on = o.code === chosen;
            return (
              <li key={o.code} role="option" aria-selected={on}>
                <button type="button" className={`web-currency ${on ? 'web-currency--on' : ''}`} onClick={() => setChosen(o.code)}>
                  <span className="web-currency__symbol" aria-hidden="true">
                    {o.symbol}
                  </span>
                  <span className="card__text">
                    <span className="card__title">{o.name}</span>
                    <span className="card__per">
                      {o.code}
                      {!o.hasRate && ' · no rate yet, shown as billed'}
                    </span>
                  </span>
                  {on && <Icon name="check" size={16} />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
