import { useScrollLock } from './Dialog';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './shared/components/Icon';
import { LogoMark } from './shared/components/ui';
import { buyNow, canBuy } from './paddle';
import { lemonSqueezyOn, startCheckout } from './lemonsqueezy';
import { fetchPlanCatalog, priceText, yearlySaving, type PlanCatalog } from './plans';
import {
  DAILY_CHIPS,
  DAILY_POINTS,
  PRO_COPY,
  askedThisSession,
  canAskDaily,
  claimDailyPrompt,
  markAskedThisSession,
  rememberReturn,
  takeReturn,
  trackPro,
  type HeroChip,
  type ProFeature,
  type PromptKind,
} from './pro';
import { navigate, routeHref, type Route } from './route';
import type { DashState } from './useDashboard';

type Ready = Extract<DashState, { kind: 'ready' }>;
type Period = 'monthly' | 'yearly';
type Open = { kind: 'lock'; feature: ProFeature } | { kind: 'daily' };
type Phase = 'idle' | 'checkout' | 'confirming' | 'unconfirmed' | 'done';

/** Wait after the page settles before the daily popup, so it never lands mid-click. */
const DAILY_DELAY_MS = 8000;
/** After Paddle says the payment went through: re-read the plan until the webhook made it Pro. */
const CONFIRM_AFTER_MS = [2000, 5000, 10000, 20000, 40000];
/** "You're on Pro", then the popup closes and the user is where they were. */
const DONE_CLOSE_MS = 1600;

const ProContext = createContext<(feature: ProFeature) => void>(() => undefined);

/** Opens the Pro lock popup for a feature (does nothing for Pro users). */
export function useProLock(): (feature: ProFeature) => void {
  return useContext(ProContext);
}

/** Prices from the server, kept for the session once loaded. */
let catalogCache: PlanCatalog | null = null;
/** One Paddle checkout at a time, across every popup and page. */
let checkoutInFlight = false;

export function ProPrompts({
  state,
  route,
  busy,
  onRefresh,
  children,
}: {
  state: Ready;
  route: Route;
  busy: string | null;
  onRefresh: () => void;
  children: ReactNode;
}) {
  const plan = state.data.plan;
  const tier = plan?.tier ?? null;
  const [open, setOpen] = useState<Open | null>(null);
  const userKey = state.user.email;

  const ask = useCallback(
    (feature: ProFeature) => {
      if (tier !== 'free') return;
      setOpen((current) => {
        if (current) return current;
        trackPro('pro_prompt_shown', 'lock', feature);
        return { kind: 'lock', feature };
      });
    },
    [tier],
  );

  // The daily popup: once the page has settled with nothing in progress, ask the server once per tab.
  const scanning = state.data.accounts.some((a) => a.scanning);
  const context = {
    tier,
    page: route.page,
    path: window.location.pathname,
    busy: busy != null,
    scanning,
    hasInbox: state.data.accounts.some((a) => a.status === 'connected'),
    otherPopup: open != null || checkoutInFlight,
    hidden: typeof document !== 'undefined' && document.visibilityState === 'hidden',
  };
  const ready = canAskDaily(context) && !askedThisSession(userKey);
  const latest = useRef(context);
  latest.current = context;
  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => {
      if (!canAskDaily(latest.current) || askedThisSession(userKey)) return;
      markAskedThisSession(userKey);
      void claimDailyPrompt().then((show) => {
        if (!show || !canAskDaily(latest.current)) return;
        setOpen((current) => {
          if (current) return current;
          trackPro('pro_prompt_shown', 'daily');
          return { kind: 'daily' };
        });
      });
    }, DAILY_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [ready, userKey]);

  // Paid on the Plans page after coming from a lock popup: back to where the user was.
  const previousTier = useRef(tier);
  useEffect(() => {
    if (previousTier.current === 'free' && tier === 'paid') {
      const back = takeReturn();
      if (back && route.page === 'plans') navigate(back, { replace: true });
    }
    previousTier.current = tier;
  }, [tier, route.page]);

  return (
    <ProContext.Provider value={ask}>
      {children}
      {open && (
        <ProDialog
          open={open}
          tier={tier}
          onRefresh={onRefresh}
          onClose={(dismissed) => {
            if (dismissed) trackPro('pro_prompt_dismissed', open.kind, open.kind === 'lock' ? open.feature : undefined);
            setOpen(null);
          }}
        />
      )}
    </ProContext.Provider>
  );
}

function ProDialog({
  open,
  tier,
  onRefresh,
  onClose,
}: {
  open: Open;
  tier: 'free' | 'paid' | null;
  onRefresh: () => void;
  /** dismissed: closed by the user (Maybe later, ×, Escape, outside), not by an upgrade. */
  onClose: (dismissed: boolean) => void;
}) {
  const kind: PromptKind = open.kind;
  const feature = open.kind === 'lock' ? open.feature : undefined;
  const copy = feature ? PRO_COPY[feature] : null;
  const [catalog, setCatalog] = useState<PlanCatalog | null>(catalogCache);
  const [period, setPeriod] = useState<Period>('monthly');
  const [phase, setPhase] = useState<Phase>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useScrollLock(true);

  useEffect(() => {
    if (catalogCache) return;
    let live = true;
    void fetchPlanCatalog()
      .catch(() => null)
      .then((c) => {
        if (c) catalogCache = c;
        if (live && c) setCatalog(c);
      });
    return () => {
      live = false;
    };
  }, []);

  // Focus inside the popup while open; back where it was after. Escape closes (not mid-checkout).
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    card.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => before?.focus?.();
  }, []);
  const busy = phase === 'checkout' || phase === 'confirming';
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) closeRef.current(phase !== 'done');
      if (e.key === 'Tab' && card.current) {
        const items = card.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]');
        const first = items[0];
        const last = items[items.length - 1];
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, phase]);

  // Paddle's webhook made the account Pro: say so, then close; the user is still where they were.
  useEffect(() => {
    if (tier !== 'paid' || (phase !== 'confirming' && phase !== 'unconfirmed')) return;
    setPhase('done');
    const t = window.setTimeout(() => closeRef.current(false), DONE_CLOSE_MS);
    return () => window.clearTimeout(t);
  }, [tier, phase]);

  const monthly = catalog?.web.find((p) => p.period === 'monthly');
  const yearly = catalog?.web.find((p) => p.period === 'yearly');
  const saving = yearlySaving(monthly, yearly);
  const chosen = period === 'monthly' ? monthly : yearly;

  const upgrade = async () => {
    if (phase !== 'idle' || checkoutInFlight) return;
    setProblem(null);
    trackPro('pro_upgrade_clicked', kind, feature);
    if (lemonSqueezyOn() && chosen) {
      // Lemon Squeezy's own checkout page; it returns to Plans, which waits for the webhook.
      checkoutInFlight = true;
      setPhase('checkout');
      trackPro('pro_checkout_opened', kind, feature);
      const r = await startCheckout(period);
      checkoutInFlight = false;
      setProblem(r.error);
      setPhase('idle');
      return;
    }
    if (!chosen || !canBuy(chosen.providerPriceId, false)) {
      // No checkout here yet: Plans, and back to this screen after paying there.
      rememberReturn(`${window.location.pathname}${window.location.search}`);
      closeRef.current(false);
      navigate(routeHref({ page: 'plans' }));
      return;
    }
    checkoutInFlight = true;
    setPhase('checkout');
    trackPro('pro_checkout_opened', kind, feature);
    const result = await buyNow(chosen.providerPriceId as string);
    checkoutInFlight = false;
    if (typeof result === 'object') {
      setProblem(result.error);
      setPhase('idle');
      return;
    }
    if (result === 'closed') {
      // Cancelled or failed: nothing changes, the account stays on Free.
      trackPro('pro_checkout_closed', kind, feature);
      setPhase('idle');
      return;
    }
    trackPro('pro_checkout_completed', kind, feature);
    setPhase('confirming');
    CONFIRM_AFTER_MS.forEach((ms, i) =>
      window.setTimeout(() => {
        onRefresh();
        if (i === CONFIRM_AFTER_MS.length - 1) setPhase((p) => (p === 'confirming' ? 'unconfirmed' : p));
      }, ms),
    );
  };

  const titleId = 'pro-dialog-title';
  const title =
    phase === 'done'
      ? 'You’re on Pro'
      : copy
        ? copy.status === 'soon'
          ? `${copy.title}: coming to Pro`
          : copy.title
        : 'Get more from Trace with Pro';

  const points = copy ? copy.points : DAILY_POINTS;
  const chips = copy ? copy.chips : DAILY_CHIPS;
  const lead =
    phase === 'done'
      ? 'Every Pro feature is unlocked. Thank you for supporting Trace.'
      : phase === 'confirming'
        ? 'Payment received. Unlocking Pro as soon as Paddle confirms it…'
        : phase === 'unconfirmed'
          ? 'Payment received. Paddle hasn’t confirmed it yet; Pro unlocks by itself when it does. You can close this.'
          : copy?.body ?? 'Everything Free does, plus:';

  return (
    <div className="pro-dialog" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose(true)}>
      <div ref={card} className="pro-dialog__card" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <button
          type="button"
          className="pro-dialog__close"
          aria-label="Close"
          disabled={busy}
          onClick={() => onClose(phase !== 'done')}
        >
          <Icon name="close" size={14} />
        </button>

        <ProHero chips={chips} done={phase === 'done'} />

        <div className="pro-dialog__text">
          {copy?.status === 'soon' && <span className="tag pro-dialog__tag">Coming soon</span>}
          <h2 id={titleId} className="pro-dialog__title">
            {title}
          </h2>
          <p className="pro-dialog__lead" role={phase === 'idle' || phase === 'checkout' ? undefined : 'status'}>
            {lead}
          </p>
        </div>

        {(phase === 'idle' || phase === 'checkout') && (
          <>
            <ul className="pro-dialog__points">
              {points.map((p, i) => (
                <li key={p.text} style={{ animationDelay: `calc(var(--stagger) * ${i + 3})` }}>
                  <span className={`pro-dialog__blob pro-dialog__blob--${i % 3}`} aria-hidden="true">
                    <Icon name={p.icon} size={15} />
                  </span>
                  <span>{p.text}</span>
                </li>
              ))}
            </ul>

            <div className="web-segment pro-dialog__periods" role="group" aria-label="Billing">
              {(['monthly', 'yearly'] as const).map((p) => {
                const price = p === 'monthly' ? monthly : yearly;
                return (
                  <button
                    key={p}
                    type="button"
                    className={`web-segment__item ${period === p ? 'web-segment__item--on' : ''}`}
                    aria-pressed={period === p}
                    onClick={() => setPeriod(p)}
                  >
                    {price ? priceText(price) : '—'}
                    {p === 'monthly' ? '/month' : '/year'}
                    {p === 'yearly' && saving ? <span className="pro-dialog__save">−{saving}%</span> : null}
                  </button>
                );
              })}
            </div>
          </>
        )}

        {problem && (
          <p className="note field__error pro-dialog__problem" role="alert">
            {problem}
          </p>
        )}

        {phase !== 'done' && phase !== 'confirming' && (
          <div className="pro-dialog__actions">
            {phase !== 'unconfirmed' && (
              <button
                type="button"
                className="button button--light button--block pro-dialog__cta"
                data-autofocus
                disabled={busy}
                aria-busy={phase === 'checkout'}
                onClick={() => void upgrade()}
              >
                {phase === 'checkout' && <span className="spinner" aria-hidden="true" />}
                Upgrade to Pro
              </button>
            )}
            <button
              type="button"
              className="pro-dialog__later"
              data-autofocus={phase === 'unconfirmed' ? true : undefined}
              disabled={busy}
              onClick={() => onClose(phase === 'idle')}
            >
              {phase === 'unconfirmed' ? 'Close' : 'Maybe later'}
            </button>
            <p className="pro-dialog__fine">
              {chosen && lemonSqueezyOn()
                ? 'Secure checkout by Lemon Squeezy. '
                : chosen && canBuy(chosen.providerPriceId, false)
                  ? 'Secure checkout by Paddle. '
                  : ''}
              Cancel anytime. Your data stays if you go back to Free.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The picture at the top: the Trace mark in a glowing circle with example bubbles floating around
 * it (what the feature does, never the user's data). Decorative only.
 */
function ProHero({ chips, done }: { chips: HeroChip[]; done: boolean }) {
  return (
    <div className="pro-hero" aria-hidden="true">
      <span className="pro-hero__halo" />
      {chips.slice(0, 5).map((c, i) => (
        <span
          key={c.text}
          className={`pro-hero__chip pro-hero__chip--${i} ${c.solid ? 'pro-hero__chip--solid' : ''}`}
        >
          {c.icon && <Icon name={c.icon} size={12} />}
          {c.text}
        </span>
      ))}
      <span className={`pro-hero__orb ${done ? 'pro-hero__orb--done' : ''}`}>
        {done ? <Icon name="check" size={34} /> : <LogoMark size="popup" />}
      </span>
    </div>
  );
}
