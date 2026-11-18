import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { cardButton } from './shared/api/cancellation';
import { Icon, type IconName } from './shared/components/Icon';
import { InboxFilter, amountLines } from './shared/components/ui';
import type { GmailAccount } from './shared/types';
import { localToday } from './shared/lib/date';
import type { Rates } from './shared/lib/money';
import { daysText, daysUntil, type WebSubscription } from './data';
import { longDate, openSubscription, planLine } from './format';
import { groupOf, STOPPED_LABEL, stoppedReason } from './list';
import { routeHref } from './route';
import { ReviewButton } from './review-context';
import type { Dashboard } from './useDashboard';

/** The provider's logo where Trace has one, else its first letter (the extension's mark). */
export function ProviderLogo({ sub }: { sub: Pick<WebSubscription, 'provider' | 'logoUrl'> }) {
  const [failed, setFailed] = useState(false);
  if (sub.logoUrl && !failed) {
    return (
      <span className="web-logo" aria-hidden="true">
        <img src={sub.logoUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      </span>
    );
  }
  return (
    <span className="icon-circle" aria-hidden="true">
      {sub.provider.charAt(0).toUpperCase()}
    </span>
  );
}


/**
 * The row's action, by the extension's rule: Cancel only when Trace has a verified page that cancels
 * or manages it (it opens in a new tab, signed in as the user); otherwise Review, which opens the
 * subscription with what Trace knows. Opening a page never marks anything cancelled.
 */
export function CancelAction({ sub, data }: { sub: WebSubscription; data: Dashboard }) {
  if (data.awaitingProof.includes(sub.id))
    return (
      <span
        className="status status--wait web-nowrap"
        title="Cancellation started. Trace marks it cancelled when the provider’s confirmation email arrives."
      >
        <Icon name="sync" size={12} /> Awaiting email
      </span>
    );
  if (
    sub.ended ||
    sub.autoRenewal.status === 'cancelled' ||
    sub.autoRenewal.status === 'cancellation_pending'
  )
    return null;
  // Not verified: confirm it first (the Review dialog); cancelling comes after.
  if (sub.verification.state !== 'verified' && sub.detectedId) return <ReviewButton sub={sub} />;
  const button = cardButton(data.cardRoutes[sub.id]);
  if (button.kind === 'cancel')
    return (
      <button
        type="button"
        className="button button--small button--danger"
        onClick={(e) => {
          e.stopPropagation();
          window.open(button.url, '_blank', 'noopener,noreferrer');
        }}
      >
        Cancel
        <Icon name="arrowRight" size={14} />
      </button>
    );
  return (
    <button
      type="button"
      className="button button--small button--ghost"
      onClick={(e) => {
        e.stopPropagation();
        openSubscription(sub.id);
      }}
    >
      Review
    </button>
  );
}

function StatusCell({ sub }: { sub: WebSubscription }) {
  const group = groupOf(sub);
  if (group === 'unconfirmed')
    return (
      <span className="status status--review">
        <Icon name="alert" size={12} />{' '}
        {sub.verification.state === 'needs_review' ? 'Needs review' : 'Status unknown'}
      </span>
    );
  if (group === 'ended') {
    const stopped = stoppedReason(sub);
    return (
      <span className="status">
        {stopped ? STOPPED_LABEL[stopped] : sub.lifecycle === 'paused' ? 'Paused' : sub.lifecycle === 'pending' ? 'Pending' : 'Ended'}
      </span>
    );
  }
  return (
    <span className="status">
      <Icon name="check" size={12} /> {sub.verification.byUser ? 'Confirmed by you' : 'Verified'}
    </span>
  );
}

/**
 * Subscriptions as a table on wide screens (merchant, amount, next renewal, status, action) and as
 * stacked cards on phones. A row opens the subscription; the action never does.
 */
export function SubscriptionTable({
  subs,
  data,
  showStatus = false,
  selectedId,
}: {
  subs: WebSubscription[];
  data: Dashboard;
  showStatus?: boolean;
  selectedId?: string | null;
}) {
  const today = localToday();
  const display = data.currency;
  return (
    <div className="web-table glass rise" role="table" aria-label="Subscriptions">
      <div className={`web-table__row web-table__head ${showStatus ? 'web-table__row--status' : ''}`} role="row">
        <span role="columnheader">Merchant</span>
        <span role="columnheader">Amount</span>
        <span role="columnheader">Next renewal</span>
        {showStatus && <span role="columnheader">Status</span>}
        <span role="columnheader" className="web-table__end">
          Action
        </span>
      </div>
      {subs.map((s) => (
        <TableRow
          key={s.id}
          sub={s}
          data={data}
          today={today}
          display={display}
          rates={data.rates}
          showStatus={showStatus}
          selected={selectedId === s.id}
        />
      ))}
    </div>
  );
}

function TableRow({
  sub,
  data,
  today,
  display,
  rates,
  showStatus,
  selected,
}: {
  sub: WebSubscription;
  data: Dashboard;
  today: string;
  display: string | null;
  rates: Rates | null;
  showStatus: boolean;
  selected: boolean;
}) {
  const money = amountLines(sub, display, rates);
  const days = sub.nextRenewal ? daysUntil(sub.nextRenewal, today) : null;
  const open = () => openSubscription(sub.id);
  return (
    <div
      className={`web-table__row ${showStatus ? 'web-table__row--status' : ''} ${selected ? 'web-table__row--on' : ''}`}
      role="row"
      tabIndex={0}
      aria-current={selected ? 'true' : undefined}
      onClick={open}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          open();
        }
      }}
    >
      <span className="web-table__merchant" role="cell">
        <ProviderLogo sub={sub} />
        <span className="card__text">
          <span className="card__title">{sub.provider}</span>
          <span className="card__sub card__sub--one-line">{planLine(sub)}</span>
        </span>
      </span>
      <span className="web-table__amount" role="cell">
        <span className={sub.price ? 'web-table__value' : 'web-table__value web-table__value--none'}>
          {money.main}
        </span>
        {sub.verification.state !== 'verified' && sub.price ? (
          <span className="card__per">Unconfirmed</span>
        ) : (
          money.original && <span className="card__per">{money.original}</span>
        )}
      </span>
      <span className="web-table__date" role="cell">
        {sub.nextRenewal ? (
          <>
            <span className="web-table__value">{longDate(sub.nextRenewal)}</span>
            <span className={`card__per ${days != null && days >= 0 && days <= 3 ? 'web-soon' : ''}`}>
              {sub.renewalBasis === 'estimated' && <EstimatedTag />}
              {days != null && days < 0 ? `Was due ${daysText(days)}` : daysText(days ?? 0)}
            </span>
          </>
        ) : (
          <span className="card__per">No date yet</span>
        )}
      </span>
      {showStatus && (
        <span className="web-table__status" role="cell">
          <StatusCell sub={sub} />
        </span>
      )}
      <span className="web-table__end" role="cell">
        <CancelAction sub={sub} data={data} />
      </span>
    </div>
  );
}

/** A small glass tile with one real figure. */
export function Tile({ label, value, note, href }: { label: string; value: string; note?: string; href?: string }) {
  const body = (
    <>
      <span className="label">{label}</span>
      <span className="web-tile__value">{value}</span>
      {note && <span className="card__per">{note}</span>}
    </>
  );
  return href ? (
    <a className="web-tile web-tile--link glass" href={href}>
      {body}
    </a>
  ) : (
    <div className="web-tile glass">{body}</div>
  );
}

/** A right-panel box: a title and its content. */
export function RailBox({
  title,
  icon,
  children,
}: {
  title: string;
  icon: IconName;
  children: ReactNode;
}) {
  return (
    <section className="web-rail__box glass rise">
      <h2 className="panel__title">
        <Icon name={icon} size={16} />
        {title}
      </h2>
      {children}
    </section>
  );
}

/** A page heading with optional controls on the right (the inbox switcher, say). */
export function PageHead({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  return (
    <div className="web-head rise">
      <div className="section__head">
        <h1 className="web-page-title">{title}</h1>
        {subtitle && <p className="body">{subtitle}</p>}
      </div>
      {children && <div className="web-head__side">{children}</div>}
    </div>
  );
}

/**
 * The inbox switcher: chips on wide screens; on a phone one compact menu, so a row of addresses
 * never runs off the screen.
 */
export function WebInboxFilter({
  accounts,
  selected,
  onSelect,
}: {
  accounts: GmailAccount[];
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  if (accounts.length < 2) return null;
  return (
    <>
      <div className="web-wide-only">
        <InboxFilter accounts={accounts} selected={selected} onSelect={onSelect} />
      </div>
      <select
        className="field__input web-select web-phone-only"
        aria-label="Show subscriptions from"
        value={selected ?? ''}
        onChange={(e) => onSelect(e.target.value || null)}
      >
        <option value="">All inboxes</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.email}
          </option>
        ))}
      </select>
    </>
  );
}

/**
 * Marks a renewal date that no email states: a year after the last paid yearly charge
 * (20261119120000). Every estimated date on the page carries it.
 */
export function EstimatedTag() {
  return (
    <span className="web-estimated" title="Estimated: a year after the last yearly payment. The emails don't state the date.">
      Estimated
    </span>
  );
}
