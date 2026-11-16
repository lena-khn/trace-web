import { useEffect, useState } from 'react';
import { Button } from '../shared/components/ui';
import { Icon } from '../shared/components/Icon';
import { formatMoney } from '../shared/lib/money';
import { localToday } from '../shared/lib/date';
import { SavingsPanel } from '../shared/components/Savings';
import { PageHead } from '../components';
import { longDate } from '../format';
import {
  downloadFile,
  fetchExportCsv,
  fetchSavingsHistory,
  type Locked,
  type SavedRow,
} from '../savings';
import { useProLock } from '../ProPrompt';
import type { DashState } from '../useDashboard';

type Ready = Extract<DashState, { kind: 'ready' }>;

const PROVEN_BY: Record<SavedRow['provenBy'], string> = {
  cancellation_email: 'Provider’s cancellation email',
  confirmed_cancellation: 'Confirmed cancellation',
};

/**
 * Money saved by cancelling, and the CSV export. Every figure is from the server: a cancellation counts
 * only once the provider proved it, never because a cancel page was opened. History and export are
 * Pro; the server refuses them on Free, so the lock here only explains it.
 */
export function Savings({ state }: { state: Ready }) {
  const { data } = state;
  const features = data.plan?.features ?? [];
  const hasHistory = features.includes('savings_history');
  const hasExport = features.includes('csv_export');
  const askPro = useProLock();

  const [history, setHistory] = useState<Locked<SavedRow[]> | null>(null);
  useEffect(() => {
    if (!hasHistory) return;
    let live = true;
    void fetchSavingsHistory().then((r) => live && setHistory(r));
    return () => {
      live = false;
    };
  }, [hasHistory, data.at]);

  const [exporting, setExporting] = useState(false);
  const [exportProblem, setExportProblem] = useState<string | null>(null);
  const exportCsv = () => {
    setExporting(true);
    setExportProblem(null);
    void fetchExportCsv().then((r) => {
      setExporting(false);
      if (r.kind === 'ok') downloadFile(`trace-subscriptions-${localToday()}.csv`, r.value);
      else setExportProblem(lockedText(r.kind, 'Export'));
    });
  };

  return (
    <>
      <PageHead
        title="Savings"
        subtitle="Counted only after the provider confirms a cancellation."
      />
      {data.savings && data.savings.provenCount + data.savings.potentialCount > 0 ? (
        <SavingsPanel savings={data.savings} />
      ) : (
        <p className="body">No confirmed cancellations yet.</p>
      )}

      <section className="section">
        <h2 className="section__title">
          <Icon name="piggy" size={16} /> Savings history
        </h2>
        {!hasHistory ? (
          <ProNote what="The complete savings history" onMore={() => askPro('savings_history')} />
        ) : history == null ? (
          <p className="body">Loading…</p>
        ) : history.kind !== 'ok' ? (
          <p className="body">{lockedText(history.kind, 'Savings history')}</p>
        ) : history.value.length === 0 ? (
          <p className="body">No cancellation has been confirmed by a provider yet.</p>
        ) : (
          <ul className="timeline-list glass">
            {history.value.map((r) => (
              <li key={r.subscriptionId} className="timeline-list__row">
                <span className="timeline-list__date">{longDate(r.provenAt.slice(0, 10))}</span>
                <span className="timeline-list__name">
                  {r.name}
                  {r.plan ? ` · ${r.plan}` : ''}
                  <span className="timeline-list__meta">{PROVEN_BY[r.provenBy]}</span>
                </span>
                <span className="timeline-list__amount">
                  {r.counted && r.monthlySaving != null
                    ? `${formatMoney({ amount: r.monthlySaving, currency: r.displayCurrency })}/mo`
                    : 'Amount not confirmed'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="section">
        <h2 className="section__title">
          <Icon name="arrowRight" size={16} /> Export
        </h2>
        <p className="body">
          Every subscription in your Trace account as a CSV file: amounts as the emails state them, and
          no currency where the emails didn’t confirm one. No email text is included.
        </p>
        <div>
          {/* Free: the button opens the Pro popup; the server refuses the export anyway. */}
          <Button variant="ghost" small busy={exporting} onClick={hasExport ? exportCsv : () => askPro('csv_export')}>
            Download CSV
          </Button>
        </div>
        {!hasExport && <p className="note">CSV export is part of Pro.</p>}
        {exportProblem && <p className="note">{exportProblem}</p>}
      </section>
    </>
  );
}

function ProNote({ what, onMore }: { what: string; onMore: () => void }) {
  return (
    <p className="body">
      {what} is part of Pro.{' '}
      <button type="button" className="link" onClick={onMore}>
        See what Pro adds
      </button>
    </p>
  );
}

function lockedText(kind: Exclude<Locked<unknown>['kind'], 'ok'>, what: string): string {
  switch (kind) {
    case 'paid':
      return `${what} is part of Pro.`;
    case 'unavailable':
      return `${what} isn’t available yet.`;
    case 'error':
      return `${what} couldn’t load. Try again in a moment.`;
  }
}
