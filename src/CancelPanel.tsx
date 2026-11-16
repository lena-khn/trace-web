import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  billingLine,
  fallbackLabel,
  fetchCancelPlan,
  fetchLatestAttempt,
  finishAttempt,
  markAttempt,
  PlanUnavailable,
  primaryAction,
  savingText,
  startAttempt,
  type Attempt,
  type CancelPlan,
  type PlanOption,
} from './cancelPlan';
import { extensionUser, openExtensionCancel } from './extension';
import { longDate } from './format';
import { Icon } from './shared/components/Icon';
import { Button } from './shared/components/ui';
import type { Rates } from './shared/lib/money';

// The Cancel box on a subscription (spec §7, web): the official plan from get_cancel_plan, one tap
// to the right place, "Did you finish?" when the user comes back, then "Waiting for {service}'s
// confirmation email". "You saved" appears only once the provider's email has confirmed it.
// [CONFIRM-FIGMA] No design frame exists for this box yet: built from the page's existing classes.

/** Where the box reads and writes. The real server calls, except in the dev-only sample preview. */
export type CancelSource = {
  /** True when the Trace extension is installed here and signed in. */
  extensionReady: () => Promise<boolean>;
  openExtensionCancel: typeof openExtensionCancel;
  fetchCancelPlan: typeof fetchCancelPlan;
  fetchLatestAttempt: typeof fetchLatestAttempt;
  startAttempt: typeof startAttempt;
  markAttempt: typeof markAttempt;
  finishAttempt: typeof finishAttempt;
};
export const CancelSourceContext = createContext<CancelSource>({
  extensionReady: async () => (await extensionUser()) !== null,
  openExtensionCancel,
  fetchCancelPlan,
  fetchLatestAttempt,
  startAttempt,
  markAttempt,
  finishAttempt,
});

type Load =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'ready'; plan: CancelPlan; attempt: Attempt | null };

const errorCode = (e: unknown): string => (e instanceof Error ? (e.message.split(':')[0] ?? 'unknown') : 'unknown');

export function CancelPanel({
  subscriptionId,
  nextRenewal,
  account,
  stopped,
  display,
  rates,
  legacy,
  onChanged,
}: {
  subscriptionId: string;
  nextRenewal: string | null;
  /** The inbox the subscription was found in, so a Gmail draft opens in that account. */
  account: string | null;
  /** Already ended or not renewing: show only a confirmed result, never a new cancellation. */
  stopped: boolean;
  display: string | null;
  rates: Rates | null;
  /** The earlier cancel box, kept while the backend has no plan support. */
  legacy: ReactNode;
  /** Reload the dashboard after the user reports something. */
  onChanged: () => void;
}) {
  const api = useContext(CancelSourceContext);
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const [showOthers, setShowOthers] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const extension = await api.extensionReady().catch(() => false);
      const [plan, attempt] = await Promise.all([api.fetchCancelPlan(subscriptionId, extension), api.fetchLatestAttempt(subscriptionId)]);
      if (!plan) {
        setLoad({ kind: 'unavailable' });
        return;
      }
      setLoad({ kind: 'ready', plan, attempt });
      // Came back after opening the page earlier (or in another tab): ask once.
      if (attempt?.state === 'opened') setAsk(true);
    } catch (e) {
      if (!(e instanceof PlanUnavailable)) console.error('[cancel] plan not loaded', errorCode(e));
      setLoad({ kind: 'unavailable' });
    }
  }, [subscriptionId, api]);

  useEffect(() => {
    setLoad({ kind: 'loading' });
    setAsk(false);
    setMessage(null);
    setShowOthers(false);
    void refresh();
  }, [refresh]);

  // Back on this tab after opening the provider's page: ask whether they finished.
  const [waitingReturn, setWaitingReturn] = useState(false);
  useEffect(() => {
    if (!waitingReturn) return;
    const back = () => {
      if (document.visibilityState === 'visible') {
        setAsk(true);
        setWaitingReturn(false);
      }
    };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [waitingReturn]);

  if (load.kind === 'loading') return stopped ? null : <section className="web-rail__box glass rise"><p className="body">Loading how to cancel…</p></section>;
  if (load.kind === 'unavailable') return stopped ? null : <>{legacy}</>;

  const { plan, attempt } = load;
  const name = plan.name;

  const run = async (key: string, work: () => Promise<void>, done?: string) => {
    if (busy) return;
    setBusy(key);
    setMessage(null);
    try {
      await work();
      if (done) setMessage({ tone: 'info', text: done });
      await refresh();
      onChanged();
    } catch (e) {
      console.error('[cancel] action failed', errorCode(e));
      setMessage({
        tone: 'error',
        text: errorCode(e) === 'extension_cancel'
          ? 'The Trace extension didn’t open. Update it, or use the cancel page below.'
          : errorCode(e).startsWith('start_cancel_attempt')
          ? 'Couldn’t start the cancellation. Try again in a moment.'
          : 'Couldn’t save that. Try again in a moment.',
      });
    } finally {
      setBusy(null);
    }
  };

  /** One tap: record the attempt, then (the link itself opens the page in a new tab). */
  const opened = (option: PlanOption, event: 'url_opened' | 'store_opened' | 'mail_draft_opened') => {
    setWaitingReturn(true);
    void run(`open:${option.method}`, async () => {
      const id = await api.startAttempt(subscriptionId, option.method);
      await api.markAttempt(id, event);
    });
  };

  const finished = () =>
    run(
      'finish',
      async () => {
        const id = attempt && (attempt.state === 'opened' || attempt.state === 'started') ? attempt.id : await api.startAttempt(subscriptionId, plan.best.method);
        await api.finishAttempt(id, nextRenewal);
        setAsk(false);
      },
      `Noted. Trace marks it cancelled when ${name}’s confirmation email arrives.`,
    );

  const box = (children: ReactNode) => (
    <section className="web-rail__box glass rise" aria-live="polite">
      <h2 className="panel__title">
        <Icon name="close" size={16} /> Cancel {name}
      </h2>
      {children}
      {message && <p className={message.tone === 'error' ? 'note web-cancel__error' : 'note'}>{message.text}</p>}
    </section>
  );

  // Provider-confirmed: the only place "Cancelled" and the saving appear.
  if (attempt?.state === 'confirmed') {
    return box(
      <p className="body">
        <Icon name="check" size={14} /> Cancelled. {name} confirmed it by email.
        {attempt.saving ? ` You saved ${savingText(attempt.saving, display, rates)}.` : ''}
      </p>,
    );
  }
  if (stopped) return null;

  if (attempt?.state === 'awaiting_confirmation') {
    return box(
      <>
        <p className="body">Waiting for {name}’s confirmation email. Trace marks it cancelled when it arrives.</p>
        <div className="web-cancel__actions">
          <Button
            variant="ghost"
            small
            busy={busy === 'said_cancelled'}
            onClick={() =>
              void run('said_cancelled', () => api.markAttempt(attempt.id, 'user_said_cancelled'), `You marked it cancelled. Still waiting for ${name}’s email.`)
            }
          >
            It’s cancelled
          </Button>
          <Button
            variant="ghost"
            small
            busy={busy === 'still_charged'}
            onClick={() => void run('still_charged', () => api.markAttempt(attempt.id, 'user_said_still_charged'))}
          >
            I’m still being charged
          </Button>
        </div>
      </>,
    );
  }

  if (ask && attempt && (attempt.state === 'opened' || attempt.state === 'started')) {
    return box(
      <>
        <p className="body">Did you finish cancelling on {name}?</p>
        <div className="web-cancel__actions">
          <Button variant="danger" small busy={busy === 'finish'} onClick={() => void finished()}>
            I’ve cancelled
          </Button>
          <Button variant="ghost" small onClick={() => setAsk(false)}>
            Not yet
          </Button>
          <Button
            variant="ghost"
            small
            busy={busy === 'didnt_work'}
            onClick={() =>
              void run('didnt_work', async () => {
                await api.markAttempt(attempt.id, 'abandoned', { reason: 'user_cancelled_flow' });
                setAsk(false);
                setShowOthers(true);
              })
            }
          >
            It didn’t work
          </Button>
        </div>
      </>,
    );
  }

  const action = primaryAction(plan.best, name, account);
  const others = plan.fallbacks.filter((o) => o.url);
  const failedAfterRequest = attempt?.state === 'failed';

  return box(
    <>
      {failedAfterRequest && (
        <p className="body web-cancel__error">
          You may still have been charged after your cancellation request. Try again, or use another way below.
        </p>
      )}
      <p className="body">{billingLine(plan)}</p>
      {plan.automationPaused && <p className="note">Automatic cancel is paused for {name} while we fix it.</p>}

      {plan.best.assisted && (
        <>
          <p className="body">
            The Trace extension can click through {name}’s site for you. Nothing is cancelled until you confirm in
            Trace.
          </p>
          <div className="web-cancel__actions">
            <Button
              variant="danger"
              small
              busy={busy === 'auto'}
              onClick={() =>
                void run('auto', async () => {
                  if (!(await api.openExtensionCancel(subscriptionId))) throw new Error('extension_cancel');
                  setWaitingReturn(true);
                }, 'Continue in the Trace window that opened.')
              }
            >
              Cancel automatically
            </Button>
          </div>
        </>
      )}

      {action.kind === 'open' ? (
        <div className="web-cancel__actions">
          <a
            className={`button button--small ${plan.best.assisted ? 'button--ghost' : 'button--danger'}`}
            href={action.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => opened(plan.best, action.event)}
          >
            {action.label}
            <Icon name="arrowRight" size={14} />
          </a>
          <Button variant="ghost" small busy={busy === 'finish'} onClick={() => void finished()}>
            I’ve cancelled it
          </Button>
        </div>
      ) : null}

      {plan.best.steps.length > 0 && (
        <ol className="web-cancel__steps">
          {plan.best.steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      )}
      {action.kind === 'steps' && (
        <div className="web-cancel__actions">
          <Button variant="danger" small busy={busy === 'finish'} onClick={() => void finished()}>
            {action.label}
          </Button>
        </div>
      )}
      {plan.best.retentionOfferExpected && <p className="note">Expect an offer to stay. You can skip it.</p>}
      {plan.notes.map((n, i) => (
        <p key={i} className="note">
          {n}
        </p>
      ))}

      {others.length > 0 &&
        (showOthers || failedAfterRequest ? (
          <div className="web-cancel__others">
            <p className="note">Other ways</p>
            <ul>
              {others.map((o, i) => (
                <li key={`${o.method}-${i}`}>
                  <a
                    href={o.url!}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => opened(o, o.method === 'store_deeplink' ? 'store_opened' : 'url_opened')}
                  >
                    {fallbackLabel(o, name)}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <button type="button" className="web-cancel__more" onClick={() => setShowOthers(true)}>
            Other ways to cancel
          </button>
        ))}

      <p className="note">
        Opening a page doesn’t cancel anything. Savings count only after {name} confirms by email.
        {plan.verifiedAt ? ` Last checked ${longDate(plan.verifiedAt)}.` : ''}
      </p>
    </>,
  );
}
