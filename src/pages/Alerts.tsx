import { useState } from 'react';
import { Icon, type IconName } from '../shared/components/Icon';
import { Button } from '../shared/components/ui';
import { formatShortDate, localToday } from '../shared/lib/date';
import { ALERT_FILTERS, filterAlerts, staleNote, type Alert, type AlertCategory, type AlertFilter } from '../alerts';
import { PageHead } from '../components';
import { daysText, daysUntil } from '../data';
import { routeHref } from '../route';
import type { DashActions, DashState } from '../useDashboard';
import { plansHref, trackFreemium } from '../freemium';

type Ready = Extract<DashState, { kind: 'ready' }>;

const ICONS: Partial<Record<AlertCategory, IconName>> = {
  renewals: 'calendar',
  trace_billing: 'calendar',
  trials: 'sparkle',
  payments: 'wallet',
  charges: 'wallet',
  payment_problems: 'alert',
  price_changes: 'trendUp',
  cancellations: 'close',
  auto_renewal: 'sync',
  new_subscriptions: 'plus',
};

const FILTER_ORDER: AlertFilter[] = ['all', 'unread', ...(Object.keys(ALERT_FILTERS) as (keyof typeof ALERT_FILTERS)[])];

function filterLabel(f: AlertFilter): string {
  if (f === 'all') return 'All';
  if (f === 'unread') return 'Unread';
  return ALERT_FILTERS[f].label;
}

/** When it arrived: "today", "yesterday", "3 days ago", else the date. */
function whenText(createdAt: string, today: string): string {
  const day = localToday(new Date(createdAt));
  const ago = daysUntil(day, today);
  return ago >= -6 ? daysText(ago) : formatShortDate(day);
}

/**
 * The server's alerts for this login (the same list as the phone app), plus inboxes whose Gmail
 * access ended. Nothing here is made up: an empty list says so.
 */
export function Alerts({ state, actions }: { state: Ready; actions: DashActions }) {
  const { data } = state;
  const [filter, setFilter] = useState<AlertFilter>('all');

  const today = localToday();
  const alerts = data.alerts;
  const problems = data.accounts.filter(
    (a) => a.status === 'reauth_required' || a.status === 'revoked' || a.status === 'error',
  );
  const unread = alerts?.filter((a) => !a.read).length ?? 0;
  const shown = alerts ? filterAlerts(alerts, filter) : [];

  return (
    <>
      <PageHead title="Alerts">
        {unread > 0 && (
          <Button variant="ghost" small onClick={() => actions.alerts.read('all')}>
            <Icon name="check" size={14} /> Mark all read
          </Button>
        )}
      </PageHead>

      {problems.length > 0 && (
        <div className="panel glass rise">
          <p className="panel__title panel__title--warn">
            <Icon name="mail" size={16} /> Gmail connection {problems.length === 1 ? 'problem' : 'problems'}
          </p>
          {problems.map((a) => (
            <p key={a.id} className="body">
              {a.email}:{' '}
              {a.status === 'error' ? 'Trace can’t reach this inbox right now.' : 'Google access ended, so Trace can’t read new emails.'}
            </p>
          ))}
          <a className="button button--small button--ghost" href={routeHref({ page: 'accounts' })}>
            Go to Gmail accounts
            <Icon name="arrowRight" size={14} />
          </a>
        </div>
      )}

      {data.plan?.tier === 'free' && (
        <p className="note">
          <Icon name="bell" size={14} />
          Free reminds you the day before your next charge and your next trial end. Get reminded 7 days earlier
          with Pro, plus price-increase and duplicate-subscription alerts.{' '}
          <a className="link" href={plansHref('alerts')} onClick={() => trackFreemium('pro_upgrade_clicked', 'alerts')}>
            See Pro
          </a>
        </p>
      )}

      {alerts == null ? (
        <p className="body">Alerts couldn’t be loaded. They’ll appear when Trace answers.</p>
      ) : (
        <>
          <div className="chips rise" role="group" aria-label="Show">
            {FILTER_ORDER.map((f) => {
              const count = filterAlerts(alerts, f).length;
              return (
                <button
                  key={f}
                  type="button"
                  className={`chip ${filter === f ? 'chip--on' : ''}`}
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                >
                  {filterLabel(f)} · {count}
                </button>
              );
            })}
          </div>

          {shown.length === 0 ? (
            <p className="body">{filter === 'unread' ? 'No unread alerts.' : 'No alerts here yet.'}</p>
          ) : (
            <ul className="web-alerts glass rise">
              {shown.map((a) => (
                <AlertRow key={a.id} alert={a} today={today} actions={actions} />
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}

function AlertRow({ alert, today, actions }: { alert: Alert; today: string; actions: DashActions }) {
  const note = staleNote(alert, formatShortDate);
  const urgent = alert.priority === 'critical' || alert.priority === 'high';
  return (
    <li className={`web-alert ${alert.read ? '' : 'web-alert--unread'}`}>
      <span className={`icon-circle ${urgent ? 'web-alert__icon--urgent' : ''}`} aria-hidden="true">
        <Icon name={ICONS[alert.category] ?? 'bell'} size={18} />
      </span>
      <div className="card__text">
        <p className="card__title web-alert__title">
          {!alert.read && <span className="web-alert__dot" aria-label="Unread" />}
          {alert.title}
        </p>
        <p className="card__sub">{alert.body}</p>
        <p className="card__per">
          {whenText(alert.createdAt, today)}
          {alert.needsReview && ' · Needs review: the emails aren’t certain'}
        </p>
        {note && <p className="card__per web-alert__stale">{note}</p>}
      </div>
      <div className="web-alert__actions">
        {alert.subscriptionId && (
          <a
            className="button button--small button--ghost"
            href={routeHref({ page: 'subscription', id: alert.subscriptionId })}
            onClick={() => actions.alerts.opened([alert.id])}
          >
            View
          </a>
        )}
        {!alert.read && (
          <Button variant="ghost" small onClick={() => actions.alerts.read([alert.id])}>
            Mark read
          </Button>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label="Remove this alert"
          title="Remove from the list"
          onClick={() => actions.alerts.dismiss([alert.id])}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
    </li>
  );
}
