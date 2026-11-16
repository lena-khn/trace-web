import { AccountCard, Button } from '../shared/components/ui';
import { Icon } from '../shared/components/Icon';
import { PageHead, RailBox } from '../components';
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
  const verified = data.subscriptions.filter((s) => groupOf(s) !== 'unconfirmed');
  const found = (id: string) => verified.filter((s) => (s.accountIds ?? []).includes(id)).length;
  // Problems first, then the order they were connected.
  const ordered = [...data.accounts].sort(
    (a, b) => Number(a.status === 'connected') - Number(b.status === 'connected'),
  );

  const allowance =
    plan == null
      ? null
      : plan.maxInboxes == null
        ? `Your plan includes unlimited Gmail inboxes. ${plan.activeInboxes} connected.`
        : `The Free plan includes ${plan.maxInboxes} Gmail ${plan.maxInboxes === 1 ? 'inbox' : 'inboxes'}. ${plan.activeInboxes} of ${plan.maxInboxes} in use.`;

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
            Your Free plan has its one Gmail inbox connected. To use a different inbox, disconnect this one
            first; what Trace found in it stays. Pro includes unlimited inboxes.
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
                  On hold: over the Free plan’s inbox limit. Its data is kept; it isn’t read.
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="web-columns">
        <RailBox title="What Trace can do" icon="inbox">
          <p className="body">
            Read-only Gmail access. Trace reads billing emails; it cannot send, delete or change your email.
          </p>
        </RailBox>
        <RailBox title="Disconnecting" icon="close">
          <p className="body">
            Trace stops reading that inbox and Google’s access is removed. Subscriptions already found stay
            in your list. Your other inboxes aren’t affected.
          </p>
        </RailBox>
      </div>
    </>
  );
}
