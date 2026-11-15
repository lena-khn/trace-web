import { inInbox } from '../shared/api/data';
import { InboxFilter } from '../shared/components/ui';
import { localToday } from '../shared/lib/date';
import { PageHead, SubscriptionTable } from '../components';
import { monthTitle } from '../format';
import { groupOf, sortSubs } from '../list';
import type { DashActions, DashState } from '../useDashboard';

type Ready = Extract<DashState, { kind: 'ready' }>;

/**
 * Every verified, running subscription with a known next charge, soonest first, by month. Dates come
 * from the emails; one that isn't stated is never estimated, so those are only counted below.
 */
export function Upcoming({ state, actions }: { state: Ready; actions: DashActions }) {
  const { data } = state;
  const today = localToday();
  const display = data.spending?.monthly.currency ?? null;
  const active = data.subscriptions.filter((s) => groupOf(s) === 'active' && inInbox(s, state.selectedInbox));
  const dated = sortSubs(
    active.filter((s) => s.nextRenewal && s.nextRenewal >= today),
    'next',
    today,
    display,
    data.rates,
  );
  const undated = active.filter((s) => !s.nextRenewal || s.nextRenewal < today).length;

  const months = new Map<string, typeof dated>();
  for (const s of dated) {
    const key = s.nextRenewal!.slice(0, 7);
    months.set(key, [...(months.get(key) ?? []), s]);
  }

  return (
    <>
      <PageHead title="Upcoming charges" subtitle="Verified subscriptions with a known next charge.">
        <InboxFilter accounts={data.accounts} selected={state.selectedInbox} onSelect={actions.selectInbox} />
      </PageHead>
      {dated.length === 0 && <p className="body">No upcoming charges with a known date.</p>}
      {[...months.entries()].map(([key, subs]) => (
        <section key={key} className="section">
          <h2 className="section__title">{monthTitle(`${key}-01`)}</h2>
          <SubscriptionTable subs={subs} data={data} />
        </section>
      ))}
      {undated > 0 && (
        <p className="note">
          {undated} active {undated === 1 ? 'subscription has' : 'subscriptions have'} no upcoming date in the
          emails yet.
        </p>
      )}
    </>
  );
}
