import { useEffect } from 'react';
import { Icon } from './shared/components/Icon';
import type { Rates } from './shared/lib/money';
import { showMoney } from './currency';
import { moreText, onceThisSession, plansHref, trackFreemium, type HiddenSummary, type UpgradeSource } from './freemium';

/** A total from the server (in its currency) shown in the page's display currency, without "≈". */
export function atRisk(total: number | null, from: string, display: string, rates: Rates | null): string | null {
  if (total == null || total <= 0) return null;
  const shown = showMoney({ amount: total, currency: from }, display, rates);
  if (shown.state === 'unavailable' || shown.state === 'unconfirmed') return null;
  return shown.main.replace(/^≈\s*/, '');
}

/**
 * What Free doesn't show, below the one row it does: generic blurred rows (never built from hidden
 * data — the page doesn't have any), how many more there are and their total, and the way to Pro.
 * Shown only when something is hidden.
 */
export function FreemiumGate({
  gate,
  one,
  many,
  body,
  source,
  display,
  rates,
}: {
  gate: HiddenSummary;
  /** "charge" / "charges", "trial" / "trials". */
  one: string;
  many: string;
  /** One line on what Pro does about it. */
  body: string;
  source: UpgradeSource;
  display: string;
  rates: Rates | null;
}) {
  const count = gate.tier === 'free' ? gate.hiddenCount : 0;
  useEffect(() => {
    if (count > 0 && onceThisSession(`upsell:${source}`)) trackFreemium('upsell_viewed', source, count);
  }, [count, source]);
  if (count === 0) return null;
  const total = atRisk(gate.hiddenTotal, gate.currency, display, rates);
  const headingId = `free-gate-${source}`;
  return (
    <section className="free-gate glass" aria-labelledby={headingId}>
      <div className="free-gate__rows" aria-hidden="true">
        {Array.from({ length: Math.min(count, 3) }, (_, i) => (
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
        <p id={headingId} className="free-gate__summary">
          <span>{moreText(count, one, many, gate.windowDays)}</span>
          {total && <span className="free-gate__risk">~{total} at risk</span>}
        </p>
        <p className="free-gate__body">{body}</p>
        <a
          className="button button--light free-gate__cta"
          href={plansHref(source)}
          onClick={() => trackFreemium('pro_upgrade_clicked', source, count)}
        >
          See all with Pro
        </a>
      </div>
    </section>
  );
}

/** Three of Pro's live features (plans.ts), in plain words. */
const PRO_PERKS = [
  'Reminders before every charge and trial ends',
  'Alerts when a price goes up',
  'Every Gmail inbox, not just one',
];

/**
 * Free plan, on Overview: what the user really pays, from the server's totals only (verified,
 * running subscriptions; never estimated). Each fact shows only when the server has it. One
 * contextual line about Pro, from the same real numbers.
 */
export function FreeSummary({
  monthly,
  yearly,
  count,
  trialsThisWeek,
  upcoming,
}: {
  /** Formatted monthly total, or null when the server has none. */
  monthly: string | null;
  yearly: string | null;
  count: number;
  trialsThisWeek: number;
  /** The next 30 days' charges, formatted, or null when unknown. */
  upcoming: string | null;
}) {
  const show = count > 0 && monthly != null;
  useEffect(() => {
    if (show && onceThisSession('free-summary')) trackFreemium('free_summary_viewed', 'summary');
  }, [show]);
  if (!show) return null;
  const noun = count === 1 ? 'subscription' : 'subscriptions';
  return (
    <section className="free-summary free-summary--pro glass rise" aria-label="Your subscription spending">
      <span className="free-summary__badge">
        <Icon name="sparkle" size={12} /> Pro
      </span>
      <p className="free-summary__lead">
        You’re paying {monthly}/month across {count} {noun}.
      </p>
      <ul className="free-summary__facts">
        {yearly && <li>About {yearly} a year</li>}
        {trialsThisWeek > 0 && <li>{trialsThisWeek} {trialsThisWeek === 1 ? 'trial ends' : 'trials end'} this week</li>}
        {upcoming && <li>{upcoming} due in the next 30 days</li>}
      </ul>
      <div className="free-summary__pro">
        <p className="free-summary__pitch">
          {upcoming
            ? `Pro watches all ${count} ${noun} every day and reminds you 7 days before each charge.`
            : 'Pro reminds you 7, 3 and 1 day before every charge and trial.'}
        </p>
        <ul className="free-summary__perks">
          {PRO_PERKS.map((perk) => (
            <li key={perk}>
              <Icon name="check" size={14} /> {perk}
            </li>
          ))}
        </ul>
        <a
          className="button button--light free-summary__cta"
          href={plansHref('summary')}
          onClick={() => trackFreemium('pro_upgrade_clicked', 'summary')}
        >
          See Pro <Icon name="arrowRight" size={16} />
        </a>
      </div>
    </section>
  );
}
