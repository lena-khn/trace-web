import { useEffect, useState } from 'react';
import { Icon } from '../shared/components/Icon';
import { InboxFilter } from '../shared/components/ui';
import { localToday } from '../shared/lib/date';
import { PageHead, SubscriptionTable } from '../components';
import {
  GROUP_LABELS,
  SORT_LABELS,
  countByGroup,
  visibleSubs,
  type GroupFilter,
  type SortKey,
} from '../list';
import type { DashActions, DashState } from '../useDashboard';

type Ready = Extract<DashState, { kind: 'ready' }>;

const GROUP_ORDER: GroupFilter[] = ['active', 'unconfirmed', 'ended', 'all'];

const GROUP_NOTES: Record<GroupFilter, string> = {
  active: 'Verified and still running. These make up your total.',
  unconfirmed: 'Something is missing or unclear in the emails. Never counted in your total.',
  ended: 'Cancelled, paused or finished.',
  all: 'Everything Trace has, active or not.',
};

export function Subscriptions({
  state,
  actions,
  show,
  selectedId = null,
}: {
  state: Ready;
  actions: DashActions;
  show?: GroupFilter;
  /** The subscription open beside the list (wide screens). */
  selectedId?: string | null;
}) {
  const { data } = state;
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<GroupFilter>(show ?? 'active');
  const [sort, setSort] = useState<SortKey>('next');
  useEffect(() => {
    if (show) setGroup(show);
  }, [show]);

  const display = data.spending?.monthly.currency ?? null;
  const inbox = state.selectedInbox;
  const counts = countByGroup(data.subscriptions, inbox);
  const shown = visibleSubs(data.subscriptions, { query, group, inbox, sort }, localToday(), display, data.rates);

  return (
    <>
      <PageHead title="Subscriptions" subtitle={GROUP_NOTES[group]}>
        <InboxFilter accounts={data.accounts} selected={inbox} onSelect={actions.selectInbox} />
      </PageHead>

      <div className="web-toolbar rise">
        <div className="chips" role="group" aria-label="Show">
          {GROUP_ORDER.map((g) => (
            <button
              key={g}
              type="button"
              className={`chip ${group === g ? 'chip--on' : ''}`}
              aria-pressed={group === g}
              onClick={() => setGroup(g)}
            >
              {GROUP_LABELS[g]} · {counts[g]}
            </button>
          ))}
        </div>
        <div className="web-toolbar__right" role="search">
          <input
            className="field__input web-search"
            type="search"
            placeholder="Search name, plan or inbox"
            aria-label="Search subscriptions"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            className="field__input web-select"
            aria-label="Sort by"
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
          >
            {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
              <option key={k} value={k}>
                Sort: {SORT_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="body">{query.trim() ? 'No subscriptions match your search.' : 'Nothing here.'}</p>
      ) : (
        <SubscriptionTable subs={shown} data={data} showStatus selectedId={selectedId} />
      )}
      {shown.length > 0 && group !== 'active' && (
        <p className="note">
          <Icon name="alert" size={14} />
          Only active, verified subscriptions count toward your totals.
        </p>
      )}
    </>
  );
}
