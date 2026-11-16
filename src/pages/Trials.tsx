import { TrialRow } from '../shared/components/TrialRow';
import { InboxFilter } from '../shared/components/ui';
import { PageHead } from '../components';
import type { DashActions, DashState } from '../useDashboard';

type Ready = Extract<DashState, { kind: 'ready' }>;

/** Active free trials with a stated end date (the extension's rule), ending soonest first. */
export function Trials({ state, actions }: { state: Ready; actions: DashActions }) {
  const { data } = state;
  const inbox = state.selectedInbox;
  const trials = data.trials
    .filter((t) => inbox == null || t.accountIds.includes(inbox))
    .sort((a, b) => (a.daysLeft ?? Number.MAX_SAFE_INTEGER) - (b.daysLeft ?? Number.MAX_SAFE_INTEGER));
  return (
    <>
      <PageHead title="Free trials" subtitle="Active trials whose end date an email states.">
        <InboxFilter accounts={data.accounts} selected={inbox} onSelect={actions.selectInbox} />
      </PageHead>
      {trials.length === 0 ? (
        <p className="body">No active free trials.</p>
      ) : (
        <div className="web-grid">
          {trials.map((t, i) => (
            <TrialRow key={t.id} trial={t} index={Math.min(i, 8)} display={data.currency} rates={data.rates} />
          ))}
        </div>
      )}
    </>
  );
}
