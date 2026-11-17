import { useMemo, useState } from 'react';
import { Dialog } from './Dialog';
import { Button, reasonText } from './shared/components/ui';
import type { BillingInterval } from './shared/types';
import type { Rates } from './shared/lib/money';
import { currencyOptions } from './currency';
import { ProviderLogo } from './components';
import type { WebSubscription } from './data';
import { reviewSubscription, type ReviewChoice } from './review';

const PERIODS: [BillingInterval, string][] = [
  ['month', 'Monthly'],
  ['year', 'Yearly'],
  ['quarter', 'Every 3 months'],
  ['week', 'Weekly'],
];

/**
 * Review one subscription Trace couldn't verify: what the emails left unclear, the fields to fill
 * (only those), then Confirm (counts it, as confirmed by you) or Not a subscription (removes it).
 * The currency is never preselected from a symbol: "$" or "Rs" alone don't say which one.
 */
export function ReviewDialog({
  sub,
  rates,
  onClose,
  onSaved,
}: {
  sub: WebSubscription;
  rates: Rates | null;
  onClose: () => void;
  onSaved: (text: string) => void;
}) {
  const reasons = sub.verification.reasons;
  const needsCurrency = reasons.includes('currency_unconfirmed') || (!!sub.price && !sub.price.currency);
  const needsAmount = reasons.includes('no_amount') || !sub.price;
  const needsPeriod = reasons.includes('period_unknown') || !sub.interval;
  const options = useMemo(() => currencyOptions(rates), [rates]);
  const [currency, setCurrency] = useState('');
  const [amount, setAmount] = useState(sub.price ? String(sub.price.amount) : '');
  const [period, setPeriod] = useState<BillingInterval | ''>(sub.interval ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<'confirm' | 'not_subscription' | null>(null);

  const save = async (action: 'confirm' | 'not_subscription') => {
    if (!sub.detectedId) return;
    let choice: ReviewChoice = { action: 'not_subscription' };
    if (action === 'confirm') {
      const value = Number(amount.replace(/,/g, ''));
      const code = needsCurrency ? currency : (sub.price?.currency ?? currency);
      if ((needsAmount || needsCurrency) && (!amount.trim() || !Number.isFinite(value) || value <= 0))
        return setError('Enter the amount you’re charged.');
      if ((needsAmount || needsCurrency) && !code) return setError('Choose the currency you’re charged in.');
      if (needsPeriod && !period) return setError('Choose how often it bills.');
      choice = {
        action: 'confirm',
        amount: needsAmount || needsCurrency ? { value, currency: code } : undefined,
        interval: needsPeriod && period ? period : undefined,
      };
    }
    setError(null);
    setSaving(action);
    const problem = await reviewSubscription(sub.detectedId, choice);
    setSaving(null);
    if (problem) return setError(problem);
    onSaved(action === 'confirm' ? `${sub.provider} confirmed. It now counts in your totals.` : `${sub.provider} removed.`);
  };

  return (
    <Dialog
      title="Review subscription"
      onClose={onClose}
      footer={
        <>
          <Button variant="light" block busy={saving === 'confirm'} disabled={saving != null} onClick={() => void save('confirm')}>
            Confirm
          </Button>
          <Button variant="ghost" block busy={saving === 'not_subscription'} disabled={saving != null} onClick={() => void save('not_subscription')}>
            Not a subscription
          </Button>
        </>
      }
    >
      <div className="web-review__sub">
        <ProviderLogo sub={sub} />
        <span className="card__text">
          <span className="card__title">{sub.provider}</span>
          <span className="card__per">
            {sub.amountText ?? (sub.price ? String(sub.price.amount) : 'No amount')}
            {sub.account ? ` · ${sub.account}` : ''}
          </span>
        </span>
      </div>
      <p className="note">{reasonText(reasons) || 'Some details are missing.'}</p>

      {(needsAmount || needsCurrency) && (
        <div className="web-review__row">
          <label className="field">
            <span className="label">Amount</span>
            <input
              className="field__input"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              data-autofocus={needsAmount ? '' : undefined}
            />
          </label>
          <label className="field">
            <span className="label">Currency</span>
            <select
              className="field__input"
              value={needsCurrency ? currency : (sub.price?.currency ?? '')}
              disabled={!needsCurrency}
              onChange={(e) => setCurrency(e.target.value)}
              data-autofocus={!needsAmount && needsCurrency ? '' : undefined}
            >
              <option value="">Choose…</option>
              {options.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.code} · {o.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {needsPeriod && (
        <label className="field">
          <span className="label">Billed</span>
          <select className="field__input" value={period} onChange={(e) => setPeriod(e.target.value as BillingInterval)}>
            <option value="">Choose…</option>
            {PERIODS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
      )}

      {!sub.detectedId && <p className="note">Added by hand: nothing to confirm.</p>}
      {error && (
        <p className="note field__error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
