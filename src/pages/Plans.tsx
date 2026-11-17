import { useEffect, useState, type ReactNode } from 'react';
import { LEGAL_LINKS } from '../legal';
import { buyNow, canBuy, openBillingPortal } from '../paddle';
import { backFromCheckout, lemonSqueezyOn, openLemonPortal, startCheckout } from '../lemonsqueezy';
import { Icon } from '../shared/components/Icon';
import { LogoMark } from '../shared/components/ui';
import {
  FREE_GROUPS,
  fetchPlanCatalog,
  inboxHeadline,
  paidGroups,
  priceText,
  yearlySaving,
  type FeatureGroup,
  type PlanCatalog,
} from '../plans';
import type { DashState } from '../useDashboard';
import { sourceOf, trackFreemium } from '../freemium';

type Ready = Extract<DashState, { kind: 'ready' }>;
type Period = 'monthly' | 'yearly';

/** Prices and limits from the last visit: shown at once, then refreshed from the server. */
let lastCatalog: PlanCatalog | undefined;

/**
 * Free and Paid side by side: a headline with the Monthly / Annual switch, a line about the user's
 * current plan, then one card per plan (price, what it adds, one headline figure, grouped features)
 * and the fine print. Prices and limits come from the server. There is no checkout yet: paying on the
 * web waits for a payment provider, and the page says so rather than showing a button that does nothing.
 */
export function Plans({ state, onPurchased }: { state: Ready; onPurchased?: () => void }) {
  const plan = state.data.plan;
  const [buying, setBuying] = useState(false);
  const [checkout, setCheckout] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [catalog, setCatalog] = useState<PlanCatalog | null | undefined>(lastCatalog);
  const [period, setPeriod] = useState<Period>('monthly');
  useEffect(() => {
    let live = true;
    void fetchPlanCatalog()
      .catch(() => null)
      .then((c) => {
        if (c) lastCatalog = c;
        // A failed refresh keeps the prices already shown.
        if (live) setCatalog((shown) => c ?? shown ?? null);
      });
    return () => {
      live = false;
    };
  }, []);

  const monthly = catalog?.web.find((p) => p.period === 'monthly');
  const yearly = catalog?.web.find((p) => p.period === 'yearly');
  const saving = yearlySaving(monthly, yearly);
  const onPaid = plan?.tier === 'paid';
  const currency = monthly?.currency ?? 'USD';
  const chosen = period === 'monthly' ? monthly : yearly;
  // Lemon Squeezy when switched on (the server picks its variant for the period), else Paddle.
  const lemon = lemonSqueezyOn();
  const provider = lemon ? 'Lemon Squeezy' : 'Paddle';
  const buyable = lemon ? !onPaid && !!chosen : canBuy(chosen?.providerPriceId, onPaid);

  // Where the visit came from (?source= on an upgrade link): recorded once, no merchant data.
  useEffect(() => {
    const source = sourceOf(window.location.search);
    if (source) trackFreemium('plans_opened', source);
  }, []);

  // Back from Lemon Squeezy's checkout: the plan switches only when its signed webhook arrives, so
  // say so and re-read the plan a few times; the address loses ?checkout=done at once.
  useEffect(() => {
    if (!backFromCheckout(window.location.href)) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('checkout');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    setCheckout({ tone: 'info', text: 'Thanks. Your plan switches to Pro as soon as Lemon Squeezy confirms the payment.' });
    const timers = [2000, 6000, 15000, 30000, 60000].map((ms) => setTimeout(() => onPurchased?.(), ms));
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Paddle takes the payment; Trace switches the plan only when Paddle's signed webhook arrives, so
  // after a completed checkout the plan is re-read a few times until it shows Paid.
  const buy = () => {
    if (lemon) {
      if (buying) return;
      setBuying(true);
      setCheckout(null);
      void startCheckout(period).then((r) => {
        setBuying(false);
        setCheckout({ tone: 'error', text: r.error });
      });
      return;
    }
    if (!chosen?.providerPriceId || buying) return;
    setBuying(true);
    setCheckout(null);
    void buyNow(chosen.providerPriceId).then((r) => {
      setBuying(false);
      if (typeof r === 'object') return setCheckout({ tone: 'error', text: r.error });
      if (r === 'completed') {
        setCheckout({ tone: 'info', text: 'Payment received. Your plan switches to Pro as soon as Paddle confirms it.' });
        for (const ms of [2000, 6000, 15000, 30000]) setTimeout(() => onPurchased?.(), ms);
      }
    });
  };

  const banner = !plan
    ? null
    : onPaid
      ? plan.source === 'test_override'
        ? 'You have Pro as test access. Nothing is charged.'
        : 'You’re on Pro.'
      : buyable
        ? 'You’re on Free.'
        : 'You’re on Free. Paying on the web isn’t available yet; it opens once payments are set up.';
  const billingSource = onPaid && (plan?.source === 'paddle' || plan?.source === 'lemonsqueezy') ? plan.source : null;
  const manage = () => {
    if (buying) return;
    setBuying(true);
    setCheckout(null);
    void (billingSource === 'lemonsqueezy' ? openLemonPortal() : openBillingPortal()).then((r) => {
      setBuying(false);
      if (r) setCheckout({ tone: 'error', text: r.error });
    });
  };

  return (
    <div className="web-pricing rise">
      <div className="web-pricing__top">
        <span className="web-pricing__brand" aria-hidden="true">
          <LogoMark />
        </span>
        <h1 className="web-pricing__title">One plan. All of Trace.</h1>
        <div className="web-segment" role="group" aria-label="Billing">
          {(['monthly', 'yearly'] as const).map((p) => (
            <button
              key={p}
              type="button"
              className={`web-segment__item ${period === p ? 'web-segment__item--on' : ''}`}
              aria-pressed={period === p}
              onClick={() => setPeriod(p)}
            >
              {p === 'monthly' ? 'Monthly' : 'Annual'}
            </button>
          ))}
        </div>
      </div>

      {banner && (
        <div className="web-pricing__banner">
          <Icon name={onPaid ? 'check' : 'tag'} size={18} />
          <span>{banner}</span>
        </div>
      )}

      {catalog === undefined ? (
        <p className="body">Loading plans…</p>
      ) : catalog === null ? (
        <p className="body">Plans couldn’t be loaded. Try again in a moment.</p>
      ) : (
        <div className="web-pricing__cards">
          <PlanCard
            name="Free"
            current={!onPaid}
            price={priceText({ amountMinor: 0, currency })}
            unit="forever"
            lead="Our free plan:"
            headline={inboxHeadline(catalog.maxInboxes.free)}
            groups={FREE_GROUPS}
            status={
              onPaid
                ? 'Moving to Free keeps all your data. Inboxes over the limit are kept but not read.'
                : 'Your current plan'
            }
          />
          <PlanCard
            name="Pro"
            current={onPaid}
            price={
              period === 'monthly'
                ? monthly
                  ? priceText(monthly)
                  : '—'
                : yearly
                  ? priceText(yearly)
                  : '—'
            }
            unit={period === 'monthly' ? '/month' : '/year'}
            sub={
              period === 'yearly' && yearly
                ? `${priceText({ amountMinor: Math.round(yearly.amountMinor / 12), currency: yearly.currency })} a month, billed yearly${saving ? ` · save ${saving}%` : ''}`
                : saving
                  ? `Or ${yearly ? priceText(yearly) : ''} a year: save ${saving}%`
                  : undefined
            }
            lead="Everything in Free, and:"
            headline={inboxHeadline(catalog.maxInboxes.paid)}
            groups={paidGroups(catalog.paidFeatures)}
            status={
              onPaid
                ? plan?.source === 'test_override'
                  ? 'Your current plan · test access, nothing charged'
                  : 'Your current plan'
                : buyable
                  ? null
                  : 'Upgrading on the web opens once payments are set up. Nothing can be charged yet.'
            }
            action={
              billingSource ? (
                <>
                  <button
                    type="button"
                    className="button button--ghost button--block"
                    disabled={buying}
                    aria-busy={buying}
                    onClick={manage}
                  >
                    {buying && <span className="spinner" aria-hidden="true" />}
                    Manage billing
                  </button>
                  <p className="note web-pricecard__fine">
                    Payment method, invoices and cancelling, on {billingSource === 'lemonsqueezy' ? 'Lemon Squeezy' : 'Paddle'}.{' '}
                    <a href={LEGAL_LINKS.refunds} target="_blank" rel="noopener">
                      Refund Policy
                    </a>
                  </p>
                  {checkout && (
                    <p className={`note web-pricecard__fine ${checkout.tone === 'error' ? 'field__error' : ''}`} role="status">
                      {checkout.text}
                    </p>
                  )}
                </>
              ) : buyable ? (
                <>
                  <button
                    type="button"
                    className="button button--light button--block"
                    disabled={buying}
                    aria-busy={buying}
                    onClick={buy}
                  >
                    {buying && <span className="spinner" aria-hidden="true" />}
                    Buy now · {chosen ? priceText(chosen) : ''}
                    {period === 'monthly' ? '/month' : '/year'}
                  </button>
                  <p className="note web-pricecard__fine">Secure checkout by {provider}. Cancel anytime.</p>
                  <p className="note web-pricecard__fine">
                    Renews automatically until you cancel. By buying you agree to the{' '}
                    <a href={LEGAL_LINKS.terms} target="_blank" rel="noopener">
                      Terms
                    </a>{' '}
                    and{' '}
                    <a href={LEGAL_LINKS.refunds} target="_blank" rel="noopener">
                      Refund Policy
                    </a>
                    .
                  </p>
                  {checkout && (
                    <p className={`note web-pricecard__fine ${checkout.tone === 'error' ? 'field__error' : ''}`} role="status">
                      {checkout.text}
                    </p>
                  )}
                </>
              ) : undefined
            }
          />
        </div>
      )}

      <p className="web-pricing__fine">
        Prices in US dollars, for the Trace Web App; the Android app’s Google Play prices are separate. Moving
        from Pro to Free never deletes your data: inboxes over Free’s limit are kept but not read. The Chrome
        extension stays free with one inbox you choose. What each plan includes is checked by Trace’s server.
      </p>
    </div>
  );
}

function PlanCard({
  name,
  current,
  price,
  unit,
  sub,
  lead,
  headline,
  groups,
  status,
  action,
}: {
  /** The card's last line: the plan you're on, or why there is no checkout button yet. */
  status: string | null;
  /** Buy now, where the reference has its button. */
  action?: ReactNode;
  name: string;
  current: boolean;
  price: string;
  unit: string;
  sub?: string;
  lead: string;
  headline: { big: string; small: string };
  groups: FeatureGroup[];
}) {
  return (
    <section className={`web-pricecard glass ${current ? 'web-pricecard--current' : ''}`} aria-label={`${name} plan`}>
      <div className="web-pricecard__head">
        <h2 className="web-pricecard__name">{name}</h2>
        {current && <span className="tag">Your plan</span>}
      </div>
      <p className="web-pricecard__price">
        {price}
        <span className="web-pricecard__unit">{unit}</span>
      </p>
      {sub && <p className="card__per">{sub}</p>}
      <p className="web-pricecard__lead">{lead}</p>
      <p className="web-pricecard__big">{headline.big}</p>
      <p className="web-pricecard__small">{headline.small}</p>
      {groups.map((g) => (
        <div key={g.title} className="web-pricecard__group">
          <p className="web-pricecard__group-title">{g.title}</p>
          <ul className="web-pricecard__list">
            {g.items.map((f) => (
              <li key={f.label} className={f.status === 'soon' ? 'web-pricecard__soon' : ''}>
                <Icon name={f.icon} size={16} />
                <span>
                  {f.label}
                  {f.status === 'soon' && <span className="tag tag--grey web-pricecard__badge">Coming</span>}
                  {f.note && <span className="web-pricecard__note">{f.note}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {action && <div className="web-pricecard__action">{action}</div>}
      {status && (
        <p className={`web-pricecard__status ${current ? 'web-pricecard__status--current' : ''}`}>{status}</p>
      )}
    </section>
  );
}
