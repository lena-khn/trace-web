import { cardButton } from '../shared/api/cancellation';
import { CancelPanel } from '../CancelPanel';
import { Icon } from '../shared/components/Icon';
import { amountLines, reasonText } from '../shared/components/ui';
import { intervalLong } from '../shared/lib/money';
import { rateText, showMoney } from '../currency';
import { ProviderLogo } from '../components';
import { planLine } from '../format';
import type { WebSubscription } from '../data';
import { longDate } from '../format';
import { groupOf, STOPPED_TEXT, stoppedReason } from '../list';
import { routeHref } from '../route';
import type { DashActions, DashState } from '../useDashboard';
import { Button } from '../shared/components/ui';
import { ReviewButton } from '../review-context';

type Ready = Extract<DashState, { kind: 'ready' }>;


const LIFECYCLE: Record<NonNullable<WebSubscription['lifecycle']>, string> = {
  active: 'Active',
  pending: 'Pending',
  past_due: 'Renewal payment failing',
  paused: 'Paused',
  cancelling: 'Cancelling',
  cancelled: 'Cancelled',
  unknown: 'Not clear from the emails',
};

const AUTO_RENEWAL: Record<WebSubscription['autoRenewal']['status'], string> = {
  on: 'On',
  off: 'Off',
  cancellation_pending: 'Cancellation pending',
  cancelled: 'Cancelled',
  unknown: 'Unknown: no email says',
};

/** One subscription: beside the list on wide screens, its own page on smaller ones. */
export function Detail({
  state,
  id,
  actions,
  busy,
}: {
  state: Ready;
  id: string;
  actions: DashActions;
  busy: string | null;
}) {
  const { data } = state;
  const sub = data.subscriptions.find((s) => s.id === id);
  const close = (
    <a className="back" href={routeHref({ page: 'subscriptions' })}>
      <Icon name="arrowLeft" size={16} /> All subscriptions
    </a>
  );

  if (!sub) {
    return (
      <section className="web-rail__box glass">
        {close}
        <p className="body">This subscription isn’t in your Trace account.</p>
      </section>
    );
  }

  const display = data.currency;
  const money = amountLines(sub, display, data.rates);
  const inboxes = (sub.accountIds ?? [])
    .map((a) => data.accounts.find((x) => x.id === a)?.email)
    .filter((e): e is string => !!e);
  const group = groupOf(sub);
  const verification =
    sub.verification.state === 'verified'
      ? sub.verification.byUser
        ? 'Confirmed by you'
        : 'Verified from your emails'
      : sub.verification.state === 'needs_review'
        ? 'Needs review'
        : 'Status unknown';
  const why = sub.verification.state === 'verified' ? '' : reasonText(sub.verification.reasons);

  // In the display currency, with the amount as billed underneath; never relabelled.
  const amount = sub.price ? showMoney(sub.price, display, data.rates, sub.amountText) : null;
  const rows: [string, string][] = [
    [
      'Amount',
      !amount
        ? 'No amount stated'
        : amount.state === 'unconfirmed'
          ? `${amount.main} (currency not confirmed)`
          : amount.state === 'unavailable'
            ? `${amount.main} as billed (conversion to ${display} unavailable)`
            : amount.main,
    ],
  ];
  if (amount?.state === 'converted' && sub.price?.currency)
    rows.push([
      'Billed as',
      `${amount.original} · ${rateText(sub.price.currency, display, data.rates)}${data.rates?.rateDate ? ` (rate of ${longDate(data.rates.rateDate)})` : ''}`,
    ]);
  rows.push(
    ['Billing period', sub.interval ? `Billed ${intervalLong(sub.interval)}` : 'Not stated in the emails'],
    [
      'Next billing date',
      sub.nextRenewal
        ? sub.renewalBasis === 'estimated'
          ? `${longDate(sub.nextRenewal)} · estimated (a year after the last yearly payment; the emails don’t state the date)`
          : longDate(sub.nextRenewal)
        : 'Not known yet',
    ],
    ['Status', stoppedReason(sub) ? STOPPED_TEXT[stoppedReason(sub)!] : sub.lifecycle ? LIFECYCLE[sub.lifecycle] : 'Not known'],
    ['Verification', why ? `${verification} · ${why}` : verification],
    [
      'Auto-renewal',
      AUTO_RENEWAL[sub.autoRenewal.status] +
        (sub.autoRenewal.verifiedAt ? ` · as of ${longDate(sub.autoRenewal.verifiedAt)}` : ''),
    ],
    ['Counted in your total', group === 'active' ? 'Yes' : 'No'],
    ['Source', sub.manual ? 'Added by you' : inboxes.length ? `Gmail: ${inboxes.join(', ')}` : 'Gmail'],
  );

  const route = data.cardRoutes[sub.id];
  const button = cardButton(route);
  const awaiting = data.awaitingProof.includes(sub.id);
  const stopped =
    sub.ended || sub.autoRenewal.status === 'cancelled' || sub.autoRenewal.status === 'cancellation_pending';

  const legacy = (
        <section className="web-rail__box glass rise">
          <h2 className="panel__title">
            <Icon name="close" size={16} /> Cancel
          </h2>
          {awaiting ? (
            <p className="body">
              Cancellation was started. Trace marks it cancelled when the provider’s confirmation email arrives.
            </p>
          ) : button.kind === 'cancel' ? (
            <>
              <p className="body">
                Trace has a verified page that cancels or manages it{route?.name ? ` (${route.name})` : ''}. It opens
                in a new tab, where you’re signed in.
              </p>
              <a className="button button--small button--danger" href={button.url} target="_blank" rel="noopener noreferrer">
                Open the cancellation page
                <Icon name="arrowRight" size={14} />
              </a>
            </>
          ) : route?.url ? (
            <>
              <p className="body">Trace has no direct cancellation page for this provider, only its help page.</p>
              <a className="button button--small button--ghost" href={route.url} target="_blank" rel="noopener noreferrer">
                Open {route.name || 'the help page'}
                <Icon name="arrowRight" size={14} />
              </a>
            </>
          ) : (
            <p className="body">Trace has no verified cancellation page for this provider yet.</p>
          )}
          {!awaiting && (
            <div>
              <Button
                variant="ghost"
                small
                busy={busy === `cancel:${sub.id}`}
                onClick={() => actions.reportCancelled(sub.id)}
              >
                I’ve cancelled it
              </Button>
            </div>
          )}
          <p className="note">Opening a page doesn’t cancel anything. Savings count only after the provider confirms.</p>
        </section>
  );

  return (
    <>
      <section className="web-rail__box glass rise">
        {close}
        <div className="web-detail__head">
          <ProviderLogo sub={sub} />
          <div className="card__text">
            <h2 className="web-detail__name">{sub.provider}</h2>
            <span className="card__sub">{planLine(sub)}</span>
          </div>
          <span className="web-detail__amount">{money.main}</span>
        </div>
        <dl className="web-facts">
          {rows.map(([k, v]) => (
            <div key={k} className="web-facts__row">
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        {sub.verification.state !== 'verified' && sub.detectedId && !sub.ended && (
          <div className="web-detail__review">
            <p className="note">Not counted in your totals until you confirm it.</p>
            <ReviewButton sub={sub} />
          </div>
        )}
      </section>

      <CancelPanel
        subscriptionId={sub.id}
        nextRenewal={sub.nextRenewal}
        account={sub.account ?? inboxes[0] ?? null}
        stopped={stopped}
        display={display}
        rates={data.rates}
        legacy={legacy}
        onChanged={actions.retry}
      />
    </>
  );
}
