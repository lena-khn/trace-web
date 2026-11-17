import { AccountCard, Button } from '../shared/components/ui';
import { Icon } from '../shared/components/Icon';
import { PageHead } from '../components';
import { atInboxLimit } from '../gmail';
import { groupOf } from '../list';
import type { DashActions, DashState } from '../useDashboard';
import { useProLock } from '../ProPrompt';

type Ready = Extract<DashState, { kind: 'ready' }>;

/**
 * Every Gmail inbox on this Trace login: what each is doing, Reconnect when Google access ended,
 * Disconnect (keeping what Trace found), and Add another. Free: one inbox; Pro: unlimited. The
 * server enforces the limit; this page only explains it before anyone is sent to Google.
 */
export function Accounts({
  state,
  actions,
  busy,
}: {
  state: Ready;
  actions: DashActions;
  busy: string | null;
}) {
  const { data } = state;
  const plan = data.plan;
  const held = new Set(plan?.heldInboxIds ?? []);
  const limited = atInboxLimit(plan);
  const askPro = useProLock();
  const verified = data.subscriptions.filter((s) => groupOf(s) === 'active');
  const found = (id: string) => verified.filter((s) => (s.accountIds ?? []).includes(id)).length;
  // Problems first, then the order they were connected.
  const ordered = [...data.accounts].sort(
    (a, b) => Number(a.status === 'connected') - Number(b.status === 'connected'),
  );

  const allowance =
    plan == null
      ? null
      : plan.maxInboxes == null
        ? `${plan.activeInboxes} connected · unlimited on Pro`
        : `${Math.min(plan.activeInboxes, plan.maxInboxes)} of ${plan.maxInboxes} in use on Free`;

  return (
    <>
      <PageHead title="Gmail accounts" subtitle={allowance ?? undefined}>
        <Button
          variant={limited ? 'ghost' : 'light'}
          small
          busy={busy === 'gmail'}
          // Free with its one inbox in use: the Pro popup instead of Google (the server refuses it anyway).
          onClick={() =>
            limited && plan?.tier === 'free' ? askPro('unlimited_inboxes') : actions.connectGmail({ chooseAccount: true })
          }
        >
          <Icon name="plus" size={14} />
          {data.accounts.length === 0 ? 'Connect Gmail' : 'Add another Gmail'}
        </Button>
      </PageHead>

      {limited && (
        <div className="panel glass rise">
          <p className="panel__title">
            <Icon name="inbox" size={16} /> One inbox on Free
          </p>
          <p className="body">
            To use another inbox, disconnect this one first, or get Pro for unlimited inboxes.
            {held.size > 0 && ' Inboxes on hold keep their data but aren’t read.'}
          </p>
        </div>
      )}

      {ordered.length === 0 ? (
        <p className="body">No Gmail inbox connected yet.</p>
      ) : (
        <div className="web-grid web-grid--wide">
          {ordered.map((a, i) => (
            <div key={a.id} className="web-inbox">
              <AccountCard
                account={a}
                index={Math.min(i, 8)}
                busy={busy === 'gmail'}
                onReconnect={() => actions.connectGmail({ loginHint: a.email })}
                onDisconnect={(keepData) => actions.disconnectGmail(a.id, keepData)}
                disconnecting={busy === `disconnect:${a.id}`}
                found={found(a.id)}
              />
              {held.has(a.id) && (
                <p className="note web-inbox__note">
                  <Icon name="alert" size={14} />
                  On hold (Free plan limit)
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      <p className="note">
        <Icon name="inbox" size={14} />
        Read-only access: Trace can’t send, delete or change email. Disconnecting stops reading that inbox;
        what it found stays.
      </p>
    </>
  );
}
