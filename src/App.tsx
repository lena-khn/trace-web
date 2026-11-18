import { Button, Glow, LogoMark, Notice } from './shared/components/ui';
import { Icon, type IconName } from './shared/components/Icon';
import type { TraceUser } from './shared/types';
import type { ReactNode } from 'react';
import { planLabel, type MyPlan } from './data';
import { groupOf } from './list';
import { Detail } from './pages/Detail';
import { Overview } from './pages/Overview';
import { Subscriptions } from './pages/Subscriptions';
import { Accounts } from './pages/Accounts';
import { Alerts } from './pages/Alerts';
import { Payments } from './pages/Payments';
import { Plans } from './pages/Plans';
import { Savings } from './pages/Savings';
import { Settings } from './pages/Settings';
import { ResetPassword, SignIn } from './pages/SignIn';
import { Trials } from './pages/Trials';
import { Upcoming } from './pages/Upcoming';
import { navigate, routeHref, useRoute, type Route } from './route';
import { differentAccounts, type ExtensionUser } from './extension';
import { useEffect, useState } from 'react';
import { recordAcceptance, resolveLegalStatus, type LegalStatus } from './legal';
import { CONSENT_NEEDED, ConsentBox, LegalLinks } from './LegalLinks';
import { AddToChrome } from './AddToChrome';
import { PART_LABELS, useDashboard, type DashActions, type DashState } from './useDashboard';
import { ProPrompts } from './ProPrompt';
import { FeatureAlerts } from './FeatureAlert';
import { ReviewProvider } from './review-context';
import { Dialog } from './Dialog';

type Ready = Extract<DashState, { kind: 'ready' }>;

/** The pages in the menu: only ones that work with real data today. */
/** `tab`: also in the phone's bottom bar (four, then More, which lists the rest). */
const PAGES: { route: Route; label: string; short: string; icon: IconName; tab: boolean }[] = [
  { route: { page: 'overview' }, label: 'Overview', short: 'Overview', icon: 'wallet', tab: true },
  { route: { page: 'subscriptions' }, label: 'Subscriptions', short: 'Subscriptions', icon: 'check', tab: true },
  { route: { page: 'payments' }, label: 'Payments', short: 'Payments', icon: 'tag', tab: false },
  { route: { page: 'upcoming' }, label: 'Upcoming charges', short: 'Upcoming', icon: 'calendar', tab: false },
  { route: { page: 'trials' }, label: 'Free trials', short: 'Trials', icon: 'sparkle', tab: false },
  { route: { page: 'alerts' }, label: 'Alerts', short: 'Alerts', icon: 'bell', tab: true },
  { route: { page: 'accounts' }, label: 'Gmail accounts', short: 'Inboxes', icon: 'mail', tab: false },
  { route: { page: 'savings' }, label: 'Savings', short: 'Savings', icon: 'piggy', tab: false },
  { route: { page: 'plans' }, label: 'Plans', short: 'Plans', icon: 'plan', tab: true },
  { route: { page: 'settings' }, label: 'Settings', short: 'Settings', icon: 'settings', tab: false },
];

export function App() {
  const { state, busy, notice, actions, extension } = useDashboard();
  const route = useRoute();
  const userId = state.kind === 'ready' ? state.user.email : null;
  const [legal, setLegal] = useState<{ user: string; status: LegalStatus } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    void resolveLegalStatus().then((status) => live && setLegal({ user: userId, status }));
    return () => {
      live = false;
    };
  }, [userId]);
  const legalNeeded = userId != null && legal?.user === userId && legal.status === 'needed';
  return (
    <>
      {legalNeeded && state.kind === 'ready' ? (
        <LegalGate
          email={state.user.email}
          onAccepted={() => setLegal({ user: state.user.email, status: 'accepted' })}
          onSignOut={actions.signOut}
        />
      ) : route.page === 'reset-password' && state.kind === 'ready' ? (
        <ResetPassword email={state.user.email} onDone={() => navigate(routeHref({ page: 'overview' }))} />
      ) : state.kind === 'ready' ? (
        <Shell state={state} route={route} actions={actions} busy={busy} extension={extension} />
      ) : state.kind === 'signed-out' ? (
        <SignIn
          busy={busy}
          onGoogle={actions.signIn}
          extension={extension}
          onContinueAsExtension={actions.continueAsExtension}
        />
      ) : state.kind === 'loading' ? (
        <LoadingShell route={route} />
      ) : (
        <Welcome state={state} actions={actions} />
      )}
      <div className="web__notice">
        <Notice notice={notice} onDismiss={actions.dismissNotice} />
      </div>
    </>
  );
}

/* ---------- Loading and errors (signed out is the SignIn page): one centred column ---------- */

function Welcome({
  state,
  actions,
}: {
  state: Exclude<DashState, Ready | { kind: 'loading' }>;
  actions: DashActions;
}) {
  let body: ReactNode = null;
  if (state.kind === 'not-configured')
    body = (
      <div className="hero rise">
        <h1 className="display">Setup needed</h1>
        <p className="body">
          This build has no Trace server address. Add the Supabase settings to web/.env and build again.
        </p>
      </div>
    );
  if (state.kind === 'error')
    body = (
      <>
        <div className="hero rise">
          <h1 className="display">
            {state.offline ? 'You’re offline' : state.user ? 'Couldn’t load Trace' : 'Couldn’t reach Trace'}
          </h1>
          <p className="body">
            {state.offline
              ? 'Your subscriptions will load when you’re back online.'
              : 'Trace didn’t respond. Your data is safe; try again in a moment.'}
          </p>
        </div>
        <Button variant="ghost" block onClick={actions.retry}>
          Try again
        </Button>
        <Button variant="ghost" small onClick={actions.signOut}>
          Sign out
        </Button>
      </>
    );
  return (
    <div className="surface web-welcome">
      <Glow />
      <header className="web-welcome__top">
        <Brand />
      </header>
      <main className="web-welcome__body">{body}</main>
    </div>
  );
}

/** Shown once to an account that hasn't accepted the current Terms and Privacy Policy. */
function LegalGate({ email, onAccepted, onSignOut }: { email: string; onAccepted: () => void; onSignOut: () => void }) {
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const accept = async () => {
    if (!agreed) return setError(CONSENT_NEEDED);
    setSaving(true);
    const ok = await recordAcceptance('web_gate');
    setSaving(false);
    if (ok) onAccepted();
    else setError('Couldn’t save that. Check your connection and try again.');
  };
  return (
    <div className="surface web-welcome">
      <Glow />
      <header className="web-welcome__top">
        <Brand />
      </header>
      <main className="web-welcome__body">
        <div className="hero rise">
          <h1 className="display">Before you continue</h1>
          <p className="body">
            Trace has Terms and Conditions, a Privacy Policy and a Refund Policy. Please read them and agree to
            continue as {email}.
          </p>
        </div>
        <ConsentBox
          checked={agreed}
          onChange={(v) => {
            setAgreed(v);
            if (v) setError(null);
          }}
          error={error}
        />
        <Button variant="light" block busy={saving} onClick={() => void accept()}>
          Continue
        </Button>
        <Button variant="ghost" small onClick={onSignOut}>
          Sign out
        </Button>
        <LegalLinks support />
      </main>
    </div>
  );
}

/**
 * While the session or the first data load is on its way: the dashboard's own frame (menu, header,
 * tabs) with grey placeholders where the figures go. No numbers are shown until real ones arrive.
 */
export function LoadingShell({ route }: { route: Route }) {
  // The menu is drawn but not usable until the dashboard has loaded: a click would only change the
  // address while the page stayed on this placeholder.
  return (
    <div className="surface web">
      <Glow />
      <aside className="web-side" aria-label="Trace">
        <Brand />
        <nav className="web-nav" aria-label="Pages" inert>
          {PAGES.map((p) => (
            <NavItem key={p.route.page} item={p} current={route} />
          ))}
        </nav>
      </aside>
      <header className="web-topbar">
        <Brand />
      </header>
      <div className="web-body">
        <main className="web-main" aria-busy="true">
          <p className="web-skeleton__status" role="status">
            Loading your dashboard
          </p>
          <div className="web-skeleton" aria-hidden="true">
            <span className="web-skeleton__bar web-skeleton__bar--title" />
            <div className="web-summary">
              <div className="web-total glass">
                <span className="web-skeleton__bar web-skeleton__bar--label" />
                <span className="web-skeleton__bar web-skeleton__bar--amount" />
                <span className="web-skeleton__bar web-skeleton__bar--line" />
              </div>
              <div className="web-tiles">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="web-tile glass">
                    <span className="web-skeleton__bar web-skeleton__bar--label" />
                    <span className="web-skeleton__bar web-skeleton__bar--value" />
                  </div>
                ))}
              </div>
            </div>
            <div className="web-skeleton__list glass">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="web-skeleton__row">
                  <span className="web-skeleton__dot" />
                  <span className="web-skeleton__bar web-skeleton__bar--line" />
                  <span className="web-skeleton__bar web-skeleton__bar--short" />
                </div>
              ))}
            </div>
          </div>
        </main>
      </div>
      <nav className="web-tabs" aria-label="Pages" inert>
        {PAGES.filter((p) => p.tab).map((p) => (
          <a
            key={p.route.page}
            href={routeHref(p.route)}
            className={`web-tabs__item ${isOn(p.route, route) ? 'web-tabs__item--on' : ''}`}
          >
            <Icon name={p.icon} size={20} />
            {p.short}
          </a>
        ))}
      </nav>
    </div>
  );
}

/** "Couldn't refresh…" or "Some parts didn't load…", with Try again; nothing when all is current. */
export function LoadBanner({ state, onRetry }: { state: Ready; onRetry: () => void }) {
  const failedParts = [...new Set((state.data.failed ?? []).map((k) => PART_LABELS[k] ?? k))];
  const at = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(state.data.at));
  const offline = state.sync.state === 'offline';
  let text: string | null = null;
  if (state.stale === 'failed')
    text = offline
      ? `You’re offline. Showing what Trace loaded at ${at}.`
      : `Couldn’t refresh. Showing what Trace loaded at ${at}.`;
  else if (state.stale === 'slow') text = `Updating. Showing what Trace loaded at ${at}.`;
  else if (failedParts.length) text = `Some parts didn’t load: ${failedParts.join(', ')}.`;
  if (!text) return null;
  const slow = state.stale === 'slow';
  return (
    <div className="web-banner glass rise" role="status">
      <Icon name={slow ? 'sync' : 'alert'} size={16} className={slow ? 'spin' : undefined} />
      <span className="body">{text}</span>
      {!slow && !offline && (
        <Button variant="ghost" small busy={state.sync.state === 'syncing'} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

function Brand() {
  return (
    <a className="web-brand" href={routeHref({ page: 'overview' })} aria-label="Trace overview">
      <LogoMark />
      <span className="header__logo">Trace</span>
    </a>
  );
}

/* ---------- Signed in: sidebar, page, optional right panel ---------- */

export function Shell({
  state,
  route,
  actions,
  busy = null,
  extension = null,
}: {
  state: Ready;
  route: Route;
  actions: DashActions;
  busy?: string | null;
  extension?: ExtensionUser | null;
}) {
  const { data } = state;
  const [mismatchHidden, setMismatchHidden] = useState(false);
  const mismatch = !mismatchHidden && differentAccounts(state.user.email, extension);
  const counts: Partial<Record<Route['page'], number>> = {
    subscriptions: data.subscriptions.length,
    trials: data.trials.length,
    accounts: data.accounts.length,
    alerts: data.alerts?.filter((a) => !a.read).length ?? 0,
    payments: data.subscriptions.filter((s) => s.status === 'past_due' || s.status === 'pending').length,
  };
  const page = pageFor(state, route, actions, busy);
  const [more, setMore] = useState(false);
  // A page chosen in More closes it.
  const where = routeHref(route);
  useEffect(() => setMore(false), [where]);
  const inMore = !PAGES.some((p) => p.tab && isOn(p.route, route));
  return (
    <ProPrompts state={state} route={route} busy={busy} onRefresh={actions.retry}>
    <FeatureAlerts state={state} route={route} busy={busy}>
    <ReviewProvider
      rates={data.rates}
      onSaved={(text) => {
        actions.retry();
        actions.notify(text);
      }}
    >
    <div className="surface web">
      <Glow />
      <aside className="web-side" aria-label="Trace">
        <Brand />
        <nav className="web-nav" aria-label="Pages">
          {PAGES.map((p) => (
            <NavItem key={p.route.page} item={p} current={route} count={counts[p.route.page]} />
          ))}
        </nav>
        <div className="web-side__spacer" />
        {!extension && <AddToChrome className="web-side__chrome" />}
        <div className="web-side__note">
          <Icon name="inbox" size={16} />
          <span>Read-only Gmail access. Trace can’t send, delete or change your email.</span>
        </div>
        <LegalLinks className="web-side__legal" />
        <Account user={state.user} plan={data.plan} currency={data.currency} onSignOut={actions.signOut} />
      </aside>

      <header className="web-topbar">
        <Brand />
        <Account user={state.user} plan={data.plan} currency={data.currency} onSignOut={actions.signOut} compact />
      </header>

      <div className={`web-body ${page.rail ? 'web-body--rail' : ''} ${page.className ?? ''}`}>
        <main className="web-main">
          {mismatch && extension && (
            <div className="web-banner glass rise" role="status">
              <Icon name="alert" size={16} />
              <span className="body">
                This dashboard is signed in as {state.user.email}. Your Trace extension uses {extension.email}.
              </span>
              <Button variant="light" small busy={busy === 'sign-in'} onClick={actions.continueAsExtension}>
                Switch to {extension.email}
              </Button>
              <Button variant="ghost" small onClick={() => setMismatchHidden(true)}>
                Keep this account
              </Button>
            </div>
          )}
          <LoadBanner state={state} onRetry={actions.retry} />
          {page.main}
        </main>
        {page.rail && <aside className="web-rail">{page.rail}</aside>}
      </div>

      <nav className="web-tabs" aria-label="Pages">
        {PAGES.filter((p) => p.tab).map((p) => (
          <a
            key={p.route.page}
            href={routeHref(p.route)}
            className={`web-tabs__item ${isOn(p.route, route) ? 'web-tabs__item--on' : ''}`}
            aria-current={isOn(p.route, route) ? 'page' : undefined}
          >
            <Icon name={p.icon} size={20} />
            {p.short}
          </a>
        ))}
        <button
          type="button"
          className={`web-tabs__item ${inMore ? 'web-tabs__item--on' : ''}`}
          aria-haspopup="dialog"
          aria-expanded={more}
          onClick={() => setMore(true)}
        >
          <Icon name="more" size={20} />
          More
        </button>
      </nav>
      {more && (
        <Dialog title="More" onClose={() => setMore(false)}>
          <nav className="web-more" aria-label="More pages">
            {PAGES.filter((p) => !p.tab).map((p) => (
              <NavItem key={p.route.page} item={p} current={route} count={counts[p.route.page]} />
            ))}
          </nav>
          <div className="web-more__foot">
            {!extension && <AddToChrome className="web-more__chrome" />}
            <LegalLinks />
            <button type="button" className="web-more__signout" onClick={actions.signOut}>
              <Icon name="signOut" size={16} /> Sign out
            </button>
          </div>
        </Dialog>
      )}
    </div>
    </ReviewProvider>
    </FeatureAlerts>
    </ProPrompts>
  );
}

function pageFor(
  state: Ready,
  route: Route,
  actions: DashActions,
  busy: string | null,
): { main: ReactNode; rail?: ReactNode; className?: string } {
  switch (route.page) {
    case 'overview':
    case 'reset-password':
      return Overview({ state, actions, busy });
    case 'accounts':
      return { main: <Accounts state={state} actions={actions} busy={busy} /> };
    case 'alerts':
      return { main: <Alerts state={state} actions={actions} /> };
    case 'payments':
      return { main: <Payments state={state} /> };
    case 'plans':
      return { main: <Plans state={state} onPurchased={actions.retry} /> };
    case 'savings':
      return { main: <Savings state={state} /> };
    case 'settings':
      return { main: <Settings state={state} actions={actions} busy={busy} /> };
    case 'upcoming':
      return { main: <Upcoming state={state} actions={actions} /> };
    case 'trials':
      return { main: <Trials state={state} actions={actions} /> };
    case 'subscriptions':
      return { main: <Subscriptions state={state} actions={actions} show={route.show} /> };
    case 'subscription': {
      // Wide screens: the list stays and the subscription opens beside it. Narrower: its own page.
      const sub = state.data.subscriptions.find((s) => s.id === route.id);
      return {
        main: (
          <Subscriptions
            state={state}
            actions={actions}
            show={sub ? (groupOf(sub) === 'active' ? undefined : groupOf(sub)) : undefined}
            selectedId={route.id}
          />
        ),
        rail: <Detail state={state} id={route.id} actions={actions} busy={busy} />,
        className: 'web-body--detail',
      };
    }
  }
}

function isOn(item: Route, current: Route): boolean {
  return item.page === current.page || (item.page === 'subscriptions' && current.page === 'subscription');
}

function NavItem({
  item,
  current,
  count,
}: {
  item: (typeof PAGES)[number];
  current: Route;
  count?: number;
}) {
  const on = isOn(item.route, current);
  return (
    <a
      href={routeHref(item.route)}
      className={`web-nav__item ${on ? 'web-nav__item--on' : ''}`}
      aria-current={on ? 'page' : undefined}
      title={item.label}
    >
      <Icon name={item.icon} size={18} />
      <span className="web-nav__label">{item.label}</span>
      {count != null && count > 0 && (
        <span
          className={`web-nav__count ${item.route.page === 'alerts' || item.route.page === 'payments' ? 'web-nav__count--alert' : ''}`}
          aria-label={item.route.page === 'alerts' ? `${count} unread` : item.route.page === 'payments' ? `${count} failing or pending` : undefined}
        >
          {count}
        </span>
      )}
    </a>
  );
}

function Account({
  user,
  plan,
  currency,
  onSignOut,
  compact = false,
}: {
  user: TraceUser;
  plan: MyPlan | null;
  currency: string;
  onSignOut: () => void;
  compact?: boolean;
}) {
  const name = user.name ?? user.email.split('@')[0] ?? user.email;
  const label = planLabel(plan);
  return (
    <div className={`web-account ${compact ? 'web-account--compact' : ''}`}>
      <span className="avatar" aria-hidden="true">
        {name.charAt(0).toUpperCase()}
      </span>
      {!compact && (
        <span className="web-account__text">
          <span className="card__title">{name}</span>
          <span className="card__sub card__sub--one-line" title={user.email}>
            {user.email}
          </span>
          <span className="web-account__tags">
            {label && (
              <a className="tag tag--grey web-account__plan" href={routeHref({ page: 'plans' })} title="See plans">
                {label}
              </a>
            )}
            <a
              className="tag tag--grey web-account__plan"
              href={routeHref({ page: 'settings' })}
              title="Display currency: change it in Settings"
              aria-label={`Display currency ${currency}. Change it in Settings`}
            >
              {currency}
            </a>
          </span>
        </span>
      )}
      {compact && (
        <a
          className="tag tag--grey"
          href={routeHref({ page: 'settings' })}
          title="Display currency: change it in Settings"
          aria-label={`Display currency ${currency}. Change it in Settings`}
        >
          {currency}
        </a>
      )}
      {!compact && (
        <button type="button" className="icon-button" aria-label="Sign out" title="Sign out" onClick={onSignOut}>
          <Icon name="signOut" size={18} />
        </button>
      )}
    </div>
  );
}
