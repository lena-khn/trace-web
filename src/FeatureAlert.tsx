import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './shared/components/Icon';
import {
  ALERT_COPY,
  PAGE_SETTLE_MS,
  alertPlansHref,
  askedRecently,
  canAskAlert,
  claimAlert,
  contextFor,
  fetchAlertsEnabled,
  markAsked,
  popupOnScreen,
  recordAlert,
  saveAlertsEnabled,
  signedInAt,
  type ClaimedAlert,
} from './featureAlerts';
import { rememberReturn } from './pro';
import { navigate, routeHref, type Route } from './route';
import type { DashState } from './useDashboard';

type Ready = Extract<DashState, { kind: 'ready' }>;

/** When this page load started (the first minutes after opening Trace stay quiet). */
const OPENED_AT = Date.now();
/** After the first wait, look again this often (the server and the per-tab limits keep calls rare). */
const RECHECK_MS = 60_000;

type Setting = {
  /** null: not loaded yet (or Pro, who never gets these). */
  enabled: boolean | null;
  saving: boolean;
  setEnabled: (on: boolean) => void;
};

const SettingContext = createContext<Setting>({ enabled: null, saving: false, setEnabled: () => undefined });

/** The "Pro feature tips" setting, shared with the extension through the server. */
export function useFeatureAlertSetting(): Setting {
  return useContext(SettingContext);
}

/**
 * Premium feature alerts for Free users: asks the server when the user is settled and actively using
 * Trace, and shows at most one small note at a time. Pro users never see one.
 */
export function FeatureAlerts({
  state,
  route,
  busy,
  children,
}: {
  state: Ready;
  route: Route;
  busy: string | null;
  children: ReactNode;
}) {
  const tier = state.data.plan?.tier ?? null;
  const user = state.user.email;
  const [enabled, setEnabledState] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [alert, setAlert] = useState<ClaimedAlert | null>(null);

  useEffect(() => {
    setEnabledState(null);
    if (tier !== 'free') return;
    let live = true;
    void fetchAlertsEnabled().then((on) => live && setEnabledState(on));
    return () => {
      live = false;
    };
  }, [tier, user]);

  const setEnabled = useCallback((on: boolean) => {
    setSaving(true);
    void saveAlertsEnabled(on).then((ok) => {
      setSaving(false);
      if (ok) {
        setEnabledState(on);
        if (!on) setAlert(null);
      }
    });
  }, []);

  // The last time the user did something here: alerts only come while Trace is in use.
  const lastInput = useRef(Date.now());
  useEffect(() => {
    const seen = () => {
      lastInput.current = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;
    for (const e of events) window.addEventListener(e, seen, { passive: true, capture: true });
    return () => {
      for (const e of events) window.removeEventListener(e, seen, { capture: true });
    };
  }, []);

  const context = contextFor(route);
  const live = {
    tier,
    enabled,
    context,
    busy: busy != null,
    scanning: state.data.accounts.some((a) => a.scanning),
    hasInbox: state.data.accounts.some((a) => a.status === 'connected'),
  };
  const latest = useRef(live);
  latest.current = live;
  const where = routeHref(route);

  useEffect(() => {
    if (alert || tier !== 'free' || enabled !== true || context == null) return;
    let cancelled = false;
    let asking = false;
    const check = async () => {
      if (cancelled || asking) return;
      const now = Date.now();
      const l = latest.current;
      const gate = {
        ...l,
        path: window.location.pathname,
        otherPopup: popupOnScreen(),
        hidden: document.visibilityState === 'hidden' || !document.hasFocus(),
        now,
        openedAt: OPENED_AT,
        signedInAt: null as number | null,
        lastInputAt: lastInput.current,
      };
      if (!canAskAlert(gate) || !l.context || askedRecently(user, l.context, now)) return;
      asking = true;
      gate.signedInAt = await signedInAt();
      if (cancelled || !canAskAlert(gate)) {
        asking = false;
        return;
      }
      markAsked(user, l.context, now);
      const claimed = await claimAlert(l.context);
      asking = false;
      // Only shown if nothing started meanwhile (a dialog, a checkout, a scan).
      if (!claimed || cancelled || popupOnScreen() || latest.current.tier !== 'free') return;
      setAlert(claimed);
    };
    const first = window.setTimeout(() => void check(), PAGE_SETTLE_MS);
    const again = window.setInterval(() => void check(), RECHECK_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(again);
    };
  }, [alert, tier, enabled, context, where, user]);

  // Pro now (paid in another tab, say): the note goes.
  useEffect(() => {
    if (tier !== 'free') setAlert(null);
  }, [tier]);

  return (
    <SettingContext.Provider value={{ enabled: tier === 'free' ? enabled : null, saving, setEnabled }}>
      {children}
      {alert && (
        <FeatureAlertCard
          alert={alert}
          onClose={() => {
            recordAlert(alert.id, 'dismissed');
            setAlert(null);
          }}
          onUpgrade={() => {
            recordAlert(alert.id, 'clicked');
            rememberReturn(`${window.location.pathname}${window.location.search}`);
            setAlert(null);
            navigate(alertPlansHref(alert.feature));
          }}
        />
      )}
    </SettingContext.Provider>
  );
}

export function FeatureAlertCard({
  alert,
  onClose,
  onUpgrade,
}: {
  alert: ClaimedAlert;
  onClose: () => void;
  onUpgrade: () => void;
}) {
  const copy = ALERT_COPY[alert.feature];
  const titleId = `feature-alert-${alert.id}`;
  return (
    <aside className="feature-alert" role="status" aria-live="polite" aria-labelledby={titleId}>
      <span className="feature-alert__icon" aria-hidden="true">
        <Icon name={copy.icon} size={16} />
      </span>
      <div className="feature-alert__text">
        <span className="feature-alert__badge">Pro</span>
        <p className="feature-alert__title" id={titleId}>
          {copy.title}
        </p>
        <p className="feature-alert__body">{copy.body}</p>
        <a
          className="feature-alert__link"
          href={alertPlansHref(alert.feature)}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            onUpgrade();
          }}
        >
          Upgrade <Icon name="arrowRight" size={14} />
        </a>
      </div>
      <button type="button" className="feature-alert__close" aria-label="Close" onClick={onClose}>
        <Icon name="close" size={16} />
      </button>
    </aside>
  );
}
