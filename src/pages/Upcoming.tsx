import { inInbox } from '../shared/api/data';

import { localToday } from '../shared/lib/date';
import { PageHead, SubscriptionTable, WebInboxFilter } from '../components';
import { monthTitle } from '../format';
import { groupOf, sortSubs } from '../list';
import type { DashActions, DashState } from '../useDashboard';
import { FreemiumGate } from '../FreemiumGate';

type Ready = Extract<DashState, { kind: 'ready' }>;

/**
 * Every verified, running subscription with a known next charge, soonest first, by month. Dates come
 * from the emails; one that isn't stated is never estimated, so those are only counted below.
 */
export function Upcoming({ state, actions }: { state: Ready; actions: DashActions }) {
  const { data } = state;
  const today = localToday();
  const display = data.currency;
  const active = data.subscriptions.filter((s) => groupOf(s) === 'active' && inInbox(s, state.selectedInbox));
  const dated = sortSubs(
    active.filter((s) => s.nextRenewal && s.nextRenewal >= today),
    'next',
    today,
    display,
    data.rates,
  );
  // A date Free doesn't show is known, not missing: those are behind the gate below, not "no date".
  const undated = active.filter((s) => !s.dateHidden && (!s.nextRenewal || s.nextRenewal < today)).length;
  const gate = data.upcomingGate;

  const months = new Map<string, typeof dated>();
  for (const s of dated) {
    const key = s.nextRenewal!.slice(0, 7);
    months.set(key, [...(months.get(key) ?? []), s]);
  }

  return (
    <>
      <PageHead title="Upcoming charges" subtitle="Verified subscriptions with a known next charge. Estimated yearly dates are marked.">
        <WebInboxFilter accounts={data.accounts} selected={state.selectedInbox} onSelect={actions.selectInbox} />
      </PageHead>
      {dated.length === 0 && !(gate && gate.hiddenCount > 0) && <p className="body">No upcoming charges with a known date.</p>}
      {[...months.entries()].map(([key, subs]) => (
        <section key={key} className="section">
          <h2 className="section__title">{monthTitle(`${key}-01`)}</h2>
          <SubscriptionTable subs={subs} data={data} />
        </section>
      ))}
      {gate && (
        <FreemiumGate
          gate={gate}
          one="charge"
          many="charges"
          body="Pro shows every upcoming charge and reminds you 7, 3 and 1 day before each one."
          source="upcoming_charges"
          display={data.currency}
          rates={data.rates}
        />
      )}
      {undated > 0 && (
        <p className="note">
          {undated} active {undated === 1 ? 'subscription has' : 'subscriptions have'} no upcoming date in the
          emails yet.
        </p>
      )}
    </>
  );
}
