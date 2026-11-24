import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { formatShortDate, localToday } from '../lib/date';
import { convert, formatMoney, intervalLong, intervalShort, type Rates } from '../lib/money';
import type {
  Activity,
  Detection,
  GmailAccount,
  Money,
  Subscription,
  SyncStatus,
  TraceUser,
} from '../types';
import { Icon, type IconName } from './Icon';

/** Staggered entrance; `i` is the item's position. */
export function rise(i: number): { className: string; style: CSSProperties } {
  return { className: 'rise', style: { '--i': i } as CSSProperties };
}

function cx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}

export function Glow() {
  return <div className="glow" aria-hidden="true" />;
}

/* ---------- Header ---------- */

/** The Trace mark exactly as supplied (public/icons/logo.svg), beside the wordmark. */
export function LogoMark({ size = 'header' }: { size?: 'header' | 'popup' }) {
  return (
    <img
      className={`logo-mark logo-mark--${size}`}
      src="/icons/logo.svg"
      alt=""
      aria-hidden="true"
    />
  );
}

export function LogoHeader() {
  return (
    <header className="header glass">
      <LogoMark />
      <span className="header__logo">Trace</span>
    </header>
  );
}

export type HeaderMenu = {
  onOpenSettings?: () => void;
  onOpenAdmin?: () => void;
  onSignOut: () => void;
};

export function AccountHeader({
  user,
  inboxes,
  hasNew,
  menu,
}: {
  user: TraceUser;
  inboxes: number | null;
  /** Undefined hides the bell: there is nothing to notify about yet. */
  hasNew?: boolean;
  menu: HeaderMenu;
}) {
  const name = user.name ?? user.email.split('@')[0] ?? user.email;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <div className="header-wrap" ref={ref}>
      <header className="header glass">
        <button
          type="button"
          className="header__account"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <span className="avatar" aria-hidden="true">
            {name.charAt(0).toUpperCase()}
          </span>
          <span className="header__name">{name}</span>
          {inboxes !== null && (
            <span className="header__meta">
              {inboxes} {inboxes === 1 ? 'inbox' : 'inboxes'}
            </span>
          )}
        </button>
        <span className="header__spacer" />
        {hasNew !== undefined && (
          <button
            className="icon-button"
            type="button"
            aria-label={hasNew ? 'Notifications, new items' : 'Notifications'}
          >
            <Icon name="bell" size={20} />
            {hasNew && <span className="dot" />}
          </button>
        )}
      </header>
      {open && (
        <div className="menu glass" role="menu">
          <p className="menu__email">Signed in to Trace as {user.email}</p>
          {menu.onOpenSettings && (
            <button
              type="button"
              role="menuitem"
              className="menu__item"
              onClick={pick(menu.onOpenSettings)}
            >
              <Icon name="bell" size={16} />
              Notifications
            </button>
          )}
          {menu.onOpenAdmin && (
            <button
              type="button"
              role="menuitem"
              className="menu__item"
              onClick={pick(menu.onOpenAdmin)}
            >
              <Icon name="sync" size={16} />
              Command center
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="menu__item"
            onClick={pick(menu.onSignOut)}
          >
            <Icon name="signOut" size={16} />
            Sign out of the extension
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- Buttons ---------- */

export function Button({
  children,
  variant,
  small,
  block,
  busy,
  disabled,
  onClick,
}: {
  children: ReactNode;
  variant: 'light' | 'ghost' | 'danger';
  small?: boolean;
  block?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={cx(
        'button',
        `button--${variant}`,
        small && 'button--small',
        block && 'button--block',
      )}
      onClick={onClick}
      disabled={busy || disabled}
      aria-busy={busy}
    >
      {busy && <span className="spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

/* ---------- Notices ---------- */

export function Notice({
  notice,
  onDismiss,
}: {
  notice: Activity['notice'];
  onDismiss: () => void;
}) {
  if (!notice) return null;
  return (
    <div
      className={cx('notice glass rise', notice.tone === 'error' && 'notice--error')}
      role="status"
    >
      <Icon name={notice.tone === 'error' ? 'alert' : 'check'} size={16} />
      <p className="notice__text">{notice.text}</p>
      <button type="button" className="notice__close" aria-label="Dismiss" onClick={onDismiss}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

/* ---------- Spending ---------- */

export function SpendingAmount({ monthly }: { monthly: Money }) {
  return (
    <p className="amount">
      {formatMoney(monthly)}
      <span className="amount__unit">/mo</span>
    </p>
  );
}

export function UnconvertedNote({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <p className="note">
      <Icon name="alert" size={14} />
      {count} not counted: no exchange rate
    </p>
  );
}

export function Stats({ items }: { items: { label: string; value: string; dot?: boolean }[] }) {
  return (
    <div className="stats">
      {items.map((s) => (
        <div className="stat" key={s.label}>
          <span className="label">{s.label}</span>
          <span className="stat__value">
            {s.value}
            {s.dot && <span className="stat__dot" aria-hidden="true" />}
          </span>
        </div>
      ))}
    </div>
  );
}

export function Section({
  title,
  subtitle,
  icon,
  children,
  id,
}: {
  title: string;
  /** One short line, only when the title needs it. */
  subtitle?: string;
  icon?: IconName;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section className="section" id={id}>
      <div className="section__head">
        <h2 className="section__title">
          {icon && <Icon name={icon} size={18} />}
          {title}
        </h2>
        {subtitle && <p className="body">{subtitle}</p>}
      </div>
      <div className="list">{children}</div>
    </section>
  );
}

/* ---------- Cards ---------- */

export function InfoCard({
  icon,
  title,
  text,
  faded,
  index,
}: {
  icon: IconName;
  title: string;
  text: string;
  faded?: boolean;
  index: number;
}) {
  const r = rise(index);
  return (
    <div
      className={cx('card card--info glass', faded && 'card--faded', r.className)}
      style={r.style}
    >
      <span className="icon-circle">
        <Icon name={icon} size={18} />
      </span>
      <div className="card__text">
        <p className="card__title">{title}</p>
        <p className="card__sub">{text}</p>
      </div>
    </div>
  );
}

function ProviderMark({ name }: { name: string }) {
  return (
    <span className="icon-circle" aria-hidden="true">
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

const REASONS: Record<string, string> = {
  currency_unconfirmed: 'Currency not confirmed',
  no_date_signal: 'No renewal date found',
  period_unknown: 'Billing period unknown',
  merchant_unrecognized: 'Merchant not recognized',
  single_billing_email: 'Only one billing email so far',
  no_amount: 'No amount stated',
  status_unknown: 'Not clear it’s still running',
  no_evidence: 'No emails behind it',
  renewal_not_seen: 'Renewal not seen in your emails',
  payment_failed_too_long: 'Payments failed for three weeks',
  trial_ended: 'Free trial ended, no payment after it',
};

/** Why a row isn't verified, in plain words: the first two reasons. */
export function reasonText(reasons: string[]): string {
  // A specific reason says more than "not clear it's still running".
  const specific = reasons.some((r) => r === 'renewal_not_seen' || r === 'payment_failed_too_long' || r === 'trial_ended');
  return reasons
    .filter((r) => !(specific && r === 'status_unknown'))
    .map((r) => REASONS[r])
    .filter(Boolean)
    .slice(0, 2)
    .join(' · ');
}

/** The amount in its currency; as the email wrote it when the currency is unknown; or "No amount". */
function priceText(sub: Subscription): string {
  if (!sub.price) return 'No amount';
  if (sub.price.currency) return formatMoney(sub.price);
  return sub.amountText ?? formatMoney(sub.price);
}

/**
 * Main and secondary amount: in the display currency when it converts (the original underneath),
 * else the original as stored, with why it isn't converted.
 */
export function amountLines(
  sub: Subscription,
  displayCurrency: string | null,
  rates: Rates | null,
): { main: string; original: string | null } {
  if (!sub.price) return { main: 'No amount', original: null };
  if (!sub.price.currency) return { main: priceText(sub), original: 'Currency not confirmed' };
  if (!displayCurrency || sub.price.currency === displayCurrency)
    return { main: formatMoney(sub.price), original: null };
  const converted = convert(sub.price, displayCurrency, rates);
  if (!converted)
    return { main: formatMoney(sub.price), original: `Conversion to ${displayCurrency} unavailable` };
  return { main: `≈ ${formatMoney(converted)}`, original: formatMoney(sub.price) };
}

const AUTO_RENEWAL: Record<Subscription['autoRenewal']['status'], string> = {
  on: 'Auto-renew on',
  off: 'Auto-renew off',
  cancellation_pending: 'Cancellation pending',
  cancelled: 'Cancelled',
  unknown: 'Auto-renew unknown',
};

export function SubscriptionRow({
  sub,
  index,
  onOpen,
  cancel,
  awaitingProof = false,
  displayCurrency = null,
  rates = null,
}: {
  sub: Subscription;
  index: number;
  onOpen?: () => void;
  /** The card's cancel button: "Cancel" when automated cancel is ready, else "How to cancel". */
  cancel?: { label: string; automated: boolean; onPress: () => void };
  /** Cancellation asked for and waiting for the provider's email: shown instead of the button. */
  awaitingProof?: boolean;
  displayCurrency?: string | null;
  rates?: Rates | null;
}) {
  const r = rise(index);
  const estimated = sub.renewalBasis === 'estimated' ? ' (estimated)' : '';
  const when = !sub.nextRenewal
    ? 'No renewal date yet'
    : sub.nextRenewal >= localToday()
      ? `Renews ${formatShortDate(sub.nextRenewal)}${estimated}`
      : `Was due ${formatShortDate(sub.nextRenewal)}${estimated}`;
  const money = amountLines(sub, displayCurrency, rates);
  const renewal = AUTO_RENEWAL[sub.autoRenewal.status];
  const checked = sub.autoRenewal.verifiedAt
    ? ` · as of ${formatShortDate(sub.autoRenewal.verifiedAt.slice(0, 10))}`
    : '';
  const open = onOpen
    ? {
        role: 'button',
        tabIndex: 0,
        onClick: onOpen,
        onKeyDown: (e: ReactKeyboardEvent) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onOpen();
          }
        },
      }
    : {};
  return (
    <div
      className={cx('card card--stack glass', onOpen && 'card--button', r.className)}
      style={r.style}
      {...open}
    >
      <div className="card__main">
        <ProviderMark name={sub.provider} />
        <div className="card__text">
          <p className="card__title">
            {sub.provider}
            {sub.plan && <span className="card__plan">{sub.plan}</span>}
          </p>
          <p className="card__sub card__sub--one-line">
            {sub.verification.state === 'needs_review' ? (
              <span className="status status--review">
                <Icon name="alert" size={12} /> Needs review
              </span>
            ) : sub.verification.state === 'status_unknown' ? (
              <span className="status">
                <Icon name="alert" size={12} /> Status unknown
              </span>
            ) : (
              <span className="status">
                <Icon name="check" size={12} />{' '}
                {sub.verification.byUser ? 'Confirmed by you' : 'Verified'}
              </span>
            )}
            {' · '}
            {when}
          </p>
          <p className="card__sub card__sub--one-line">
            {renewal}
            {checked}
          </p>
          <p className="card__sub card__sub--one-line">{sub.account}</p>
          {sub.verification.state !== 'verified' && reasonText(sub.verification.reasons) && (
            <p className="card__sub card__sub--one-line">{reasonText(sub.verification.reasons)}</p>
          )}
        </div>
        <div className="card__amount">
          {sub.verification.state !== 'verified' && sub.price && (
            <span className="card__per">Unconfirmed</span>
          )}
          <span className={cx('card__price', !sub.price && 'card__price--none')}>{money.main}</span>
          <span className="card__per">
            {sub.interval ? intervalShort(sub.interval) : 'Period unknown'}
          </span>
          {money.original && <span className="card__per">{money.original}</span>}
        </div>
      </div>
      {awaitingProof ? (
        <div className="card__actions">
          <span className="status status--wait">
            <Icon name="sync" size={12} /> Awaiting cancellation email
          </span>
        </div>
      ) : (
        cancel && (
          <div className="card__actions">
            <button
              type="button"
              className={cx(
                'button button--small',
                cancel.automated ? 'button--danger' : 'button--ghost',
              )}
              onClick={(e) => {
                e.stopPropagation();
                cancel.onPress();
              }}
            >
              {cancel.label}
            </button>
          </div>
        )
      )}
    </div>
  );
}

export function DetectionCard({ item, index }: { item: Detection; index: number }) {
  const r = rise(index);
  const price =
    item.price && item.interval
      ? `${formatMoney(item.price)} ${intervalLong(item.interval)}`
      : item.price
        ? formatMoney(item.price)
        : 'Amount not found';
  return (
    <div className={cx('detection glass', r.className)} style={r.style}>
      <div className="detection__row">
        <ProviderMark name={item.provider} />
        <div className="card__text">
          <p className="card__title">
            {item.provider}
            {item.plan && <span className="card__plan">{item.plan}</span>}
          </p>
          <p className="card__sub card__sub--one-line">
            {price} · {formatShortDate(item.receivedAt)}
          </p>
          <p className="card__sub card__sub--one-line">{item.account}</p>
        </div>
        <span className="tag">New</span>
      </div>
      <div className="detection__actions">
        <Button variant="light" small>
          Add to Trace
        </Button>
        <Button variant="ghost" small>
          Not a subscription
        </Button>
      </div>
    </div>
  );
}

/** What an inbox is doing, from the backend's own numbers. Exported for tests. */
/**
 * What an inbox is doing, in short: scanning with emails processed and subscriptions found so far,
 * then "Scan complete" (only once the first full pass finished; older mail still being checked is
 * said so). `found`: verified subscriptions from this inbox. Exported for tests.
 */
export function accountLine(
  account: GmailAccount,
  found?: number,
): { text: string; attention: boolean } {
  const n = (x: number) => x.toLocaleString();
  const subs = found == null ? '' : ` · ${found} ${found === 1 ? 'subscription' : 'subscriptions'}`;
  switch (account.status) {
    case 'reauth_required':
    case 'revoked':
      return { text: 'Access ended · reconnect to keep reading', attention: true };
    case 'error':
      return { text: 'Can’t reach this inbox', attention: true };
    case 'disconnected':
      return { text: 'Disconnected', attention: false };
    default:
      // Emails processed so far is a real count (pending_emails counts only search matches waiting
      // to be read, not every listed email still to check, so "N left" understated what remained).
      if (!account.firstScanDone) {
        return {
          text: account.emailsProcessed
            ? `Scanning · ${n(account.emailsProcessed)} emails processed${subs}`
            : 'Scanning…',
          attention: false,
        };
      }
      if (!account.olderScanDone) {
        return { text: `Scan complete${subs} · checking older emails`, attention: false };
      }
      return { text: `Scan complete${subs}`, attention: false };
  }
}

export function AccountCard({
  account,
  index,
  busy,
  onReconnect,
  onDisconnect,
  disconnecting,
  found,
}: {
  account: GmailAccount;
  index: number;
  busy: boolean;
  onReconnect: () => void;
  /**
   * Absent: no Disconnect button (e.g. the design preview of an error state). keepData false also
   * deletes what Trace found in this inbox.
   */
  onDisconnect?: (keepData: boolean) => void;
  disconnecting?: boolean;
  /** Verified subscriptions from this inbox. */
  found?: number;
}) {
  const r = rise(index);
  const line = accountLine(account, found);
  const [confirming, setConfirming] = useState(false);
  return (
    <div className={cx('card glass card--inbox', r.className)} style={r.style}>
      <span className="icon-circle">
        <Icon name="inbox" size={18} />
      </span>
      <div className="card__text">
        <p className="card__title">
          {account.email}
          {account.label && <span className="card__plan">{account.label}</span>}
        </p>
        <p className="card__sub card__sub--one-line">
          <span className={cx('status', line.attention && 'status--review')}>
            <Icon name={line.attention ? 'alert' : account.scanning ? 'sync' : 'check'} size={12} />{' '}
            {line.text}
          </span>
        </p>
        {confirming && (
          <p className="card__sub">
            Trace will stop reading this Gmail account and remove its permission.
            Delete data also removes the emails, evidence and subscriptions found in it
            (subscriptions also found in another inbox stay). This can’t be undone.
          </p>
        )}
      </div>
      <div className="card__actions">
        {confirming ? (
          <>
            <Button variant="ghost" small onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              variant="ghost"
              small
              busy={disconnecting}
              onClick={() => {
                setConfirming(false);
                onDisconnect?.(true);
              }}
            >
              Disconnect
            </Button>
            <Button
              variant="danger"
              small
              busy={disconnecting}
              onClick={() => {
                setConfirming(false);
                onDisconnect?.(false);
              }}
            >
              Delete data
            </Button>
          </>
        ) : (
          <>
            {line.attention && (
              <Button variant="ghost" small busy={busy} onClick={onReconnect}>
                Reconnect
              </Button>
            )}
            {onDisconnect && (
              <Button
                variant="ghost"
                small
                busy={disconnecting}
                onClick={() => setConfirming(true)}
              >
                Disconnect
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** "All inboxes" and one chip per inbox. Shown only with two or more inboxes. */
export function InboxFilter({
  accounts,
  selected,
  onSelect,
}: {
  accounts: GmailAccount[];
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  if (accounts.length < 2) return null;
  const chip = (id: string | null, text: string, title: string) => (
    <button
      key={id ?? 'all'}
      type="button"
      className={cx('chip', selected === id && 'chip--on')}
      aria-pressed={selected === id}
      title={title}
      onClick={() => onSelect(id)}
    >
      {text}
    </button>
  );
  return (
    <div className="chips rise" role="group" aria-label="Show subscriptions from">
      {chip(null, 'All inboxes', 'All inboxes')}
      {accounts.map((a) => chip(a.id, a.label || a.email.split('@')[0] || a.email, a.email))}
    </div>
  );
}

/* ---------- Bottom ---------- */

function syncText(sync: SyncStatus): { title: string; detail: string } {
  switch (sync.state) {
    case 'synced':
      return {
        title: 'Up to date',
        detail: `Synced ${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(sync.at))}`,
      };
    case 'syncing':
      return { title: 'Syncing', detail: 'Updating from Trace' };
    case 'offline':
      return { title: 'Offline', detail: 'Showing the last loaded data' };
  }
}

/**
 * Opens the Trace Web App's dashboard in a new tab. The Web App keeps its own sign-in: signed in, it
 * opens the dashboard; signed out, its sign-in page, which returns to the dashboard. No token or
 * account detail is put in the address.
 */
export function openDashboard(appUrl: string) {
  const url = `${appUrl.replace(/\/+$/, '')}/#/overview`;
  if (typeof chrome !== 'undefined' && chrome.tabs?.create) void chrome.tabs.create({ url, active: true });
  else window.open(url, '_blank', 'noopener');
}

/** Sync status, plus Open Full Dashboard when this build has the Web App's address. */
export function BottomBar({ sync, appUrl }: { sync: SyncStatus; appUrl: string | null }) {
  const t = syncText(sync);
  return (
    <div className="bottom">
      <div className="bottom__bar glass">
        <div className="bottom__status">
          <span className="bottom__title">
            <Icon name="sync" size={14} className={sync.state === 'syncing' ? 'spin' : undefined} />
            {t.title}
          </span>
          <span className="card__sub">{t.detail}</span>
        </div>
        {appUrl && (
          <Button variant="light" onClick={() => openDashboard(appUrl)}>
            Open Full Dashboard
            <Icon name="arrowRight" size={16} />
          </Button>
        )}
      </div>
    </div>
  );
}

export function BottomAction({
  label,
  busy,
  onClick,
}: {
  label: string;
  busy?: boolean;
  onClick?: () => void;
}) {
  return (
    <div className="bottom">
      <Button variant="ghost" block busy={busy} onClick={onClick}>
        {label}
      </Button>
    </div>
  );
}
