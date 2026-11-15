/**
 * Savings and exchange-rate notes, the same components the Chrome extension's side panel shows.
 * Copied here on their own so the Web App carries no Chrome-only side panel code.
 */
import { formatMoney, type Rates } from '../lib/money';
import { formatShortDate, localToday } from '../lib/date';
import { ratesAreStale, type Savings } from '../api/data';
import type { Subscription } from '../types';
import { Icon } from './Icon';

/**
 * What cancelling has saved and could save. Confirmed: only cancellations a provider's email (or a
 * confirmed cancellation) proves, each once, at its own monthly amount; "this month" resets on the 1st.
 * Potential is an estimate and says so. All figures come from the server (get_savings_summary).
 */
export function SavingsPanel({ savings }: { savings: Savings }) {
  const money = (amount: number) => formatMoney({ amount, currency: savings.currency });
  if (savings.provenCount === 0 && savings.potentialCount === 0) return null;
  return (
    <div className="savings glass rise">
      <div className="savings__item">
        <span className="label label--icon">
          <Icon name="piggy" size={14} /> Saved this month
        </span>
        <span className="savings__amount">{money(savings.savedThisMonth)}</span>
        <span className="note">
          {savings.savedThisMonthCount > 0
            ? `${savings.savedThisMonthCount} confirmed ${savings.savedThisMonthCount === 1 ? 'cancellation' : 'cancellations'}`
            : 'None confirmed this month'}
          {savings.provenCount > 0 && ` · ${money(savings.savingPerMonth)}/mo in total`}
        </span>
      </div>
      {savings.potentialCount > 0 && (
        <div className="savings__item">
          <span className="label">You could save</span>
          <span className="savings__amount savings__amount--potential">
            {money(savings.potentialPerMonth)}/mo
          </span>
          <span className="note">Estimate · {savings.potentialCount} you can cancel directly</span>
        </div>
      )}
    </div>
  );
}

/** A quiet note when converted amounts use exchange rates older than two days, or none at all. */
export function RatesNote({
  rates,
  display,
  subs,
}: {
  rates: Rates | null;
  display: string | null;
  subs: Subscription[];
}) {
  const converting = subs.some((s) => s.price?.currency && s.price.currency !== display);
  if (!converting || !ratesAreStale(rates, localToday())) return null;
  return (
    <p className="note">
      <Icon name="alert" size={14} />
      {rates?.rateDate
        ? `Rates from ${formatShortDate(rates.rateDate)}`
        : 'Exchange rates unavailable'}
    </p>
  );
}
