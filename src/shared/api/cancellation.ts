import type { Automation } from '../cancel/decide';
import type { RunResult } from '../cancel/contract';
import { supabase } from './supabase';

// The same database functions the app uses (src/lib/cancellation.ts in the repository root), so a
// cancellation started here shows in the app and the other way round. Nothing here can mark a
// subscription cancelled: only proof (a confirmation email, a provider state) does that.

export type OperationStatus =
  | 'not_started'
  | 'initiated'
  | 'submitted'
  | 'pending'
  | 'confirmed'
  | 'failed'
  | 'action_required'
  | 'verification_pending'
  | 'access_ending'
  | 'expired';

export type Route = {
  method: string;
  providerId: string | null;
  name: string;
  url: string;
  official: boolean;
  steps: string[];
  accessUntilPeriodEnd: boolean | null;
  urlIsDirect: boolean;
  /** YYYY-MM-DD the route was last checked against the provider's official pages. */
  verifiedAt: string | null;
};

export type Operation = {
  id: string;
  status: OperationStatus;
  verificationStatus: string;
  authorizationHash: string | null;
  lastErrorCode: string | null;
  accessEndDate: string | null;
};

export type Overview = {
  name: string;
  plan: string | null;
  nextRenewal: string | null;
  route: Route;
  blocked: 'already_cancelled' | 'cancellation_open' | 'auto_renew_off' | null;
  operation: Operation | null;
  canVerify: boolean;
};

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' ? v : null);

export function toOverview(data: Row): Overview {
  const sub = (data.subscription ?? {}) as Row;
  const route = (data.route ?? {}) as Row;
  const op = data.operation as Row | null;
  const verification = (data.verification ?? {}) as Row;
  return {
    name: text(sub.name) ?? text(route.name) ?? 'this subscription',
    plan: text(sub.plan),
    nextRenewal: text(sub.next_renewal),
    route: {
      method: text(route.method) ?? 'unsupported',
      providerId: text(route.provider_id),
      name: text(route.name) ?? '',
      url: text(route.url) ?? '',
      official: route.official === true,
      steps: Array.isArray(route.steps) ? (route.steps as string[]) : [],
      accessUntilPeriodEnd: typeof route.access_until_period_end === 'boolean' ? route.access_until_period_end : null,
      urlIsDirect: route.url_is_direct === true,
      verifiedAt: text(route.verified_at),
    },
    blocked: (text(data.blocked) as Overview['blocked']) ?? null,
    operation: op
      ? {
          id: String(op.id),
          status: (text(op.cancellation_status) as OperationStatus) ?? 'not_started',
          verificationStatus: text(op.verification_status) ?? 'not_started',
          authorizationHash: text(op.authorization_hash),
          lastErrorCode: text(op.last_error_code),
          accessEndDate: text(op.access_end_date),
        }
      : null,
    canVerify: verification.can_verify === true,
  };
}

export function toAutomation(data: Row | null): Automation | null {
  if (!data) return null;
  return {
    guideKey: text(data.guide_key),
    available: data.available === true,
    reason: text(data.reason),
    scriptId: text(data.script_id),
    scriptVersion: text(data.script_version),
    minExtensionVersion: text(data.min_extension_version),
    environments: Array.isArray(data.environments) ? (data.environments as Automation['environments']) : [],
  };
}

async function call(name: string, params: Record<string, unknown>): Promise<Overview> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase.rpc(name, params);
  if (error) throw new Error(`${name}: ${error.code ?? ''} ${error.message}`);
  if (!data) throw new Error('subscription_not_found');
  return toOverview(data as Row);
}

export const fetchOverview = (subscriptionId: string) =>
  call('get_cancellation_overview', { p_subscription_id: subscriptionId });

/** Records exactly what will be cancelled. Changes nothing yet. */
export const prepare = (subscriptionId: string, key: string) =>
  call('prepare_cancellation', { p_subscription_id: subscriptionId, p_idempotency_key: key });

/** The user's confirmation. Repeating it returns the same operation. */
export const confirm = (operation: Operation) =>
  call('confirm_cancellation', { p_operation_id: operation.id, p_authorization_hash: operation.authorizationHash });

/** "I've finished on their page": the user's report, never a confirmation. */
export const reportFinished = (operationId: string) =>
  call('report_cancellation_finished', { p_operation_id: operationId });

/** "Keep my subscription", before finishing with the merchant. */
export const stop = (operationId: string) => call('stop_cancellation', { p_operation_id: operationId });

export async function fetchAutomation(subscriptionId: string): Promise<Automation | null> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase.rpc('get_cancellation_automation', { p_subscription_id: subscriptionId });
  if (error) {
    // An older backend without the registry: no automation, so Review.
    if (error.code === 'PGRST202') return { guideKey: null, available: false, reason: 'no_script', scriptId: null, scriptVersion: null, minExtensionVersion: null, environments: [] };
    throw new Error(`automation: ${error.code ?? ''} ${error.message}`);
  }
  return toAutomation(data as Row | null);
}

/** Telemetry for the script's health. Holds no page content. */
export async function recordRun(
  scriptId: string,
  operationId: string | null,
  run: RunResult,
  extensionVersion: string,
  browser: string,
): Promise<{ suspended: boolean } | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('record_cancellation_automation_run', {
    p_script_id: scriptId,
    p_operation_id: operationId,
    p_outcome: run.outcome,
    p_failed_step: run.failedStep,
    p_duration_ms: run.durationMs,
    p_extension_version: extensionVersion,
    p_browser: browser,
  });
  if (error) {
    console.error('[cancel] run not recorded', error.code);
    return null;
  }
  return data as { suspended: boolean };
}

export function newIdempotencyKey(): string {
  return `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 12)}`;
}

/** The app's status words (src/lib/cancellation.ts), so both say the same thing. */
export function statusLabel(op: Operation): string {
  if (op.status === 'verification_pending' && op.verificationStatus === 'user_reported') return 'Reported by you · awaiting proof';
  if (op.status === 'verification_pending' && op.verificationStatus === 'no_proof_found') return 'Not confirmed';
  const labels: Record<OperationStatus, string> = {
    not_started: 'Not started',
    initiated: 'Cancellation in progress',
    submitted: 'Cancellation in progress',
    pending: 'Cancellation in progress',
    confirmed: 'Cancelled',
    failed: 'Still active — action required',
    action_required: 'Your action is needed',
    verification_pending: 'Awaiting confirmation',
    access_ending: 'Cancelled, access continues',
    expired: 'Expired',
  };
  return labels[op.status];
}

/** A route older than this is stale (as in get_cancellation_extras). */
export const ROUTE_STALE_DAYS = 180;

/**
 * The cancellation button, the same rule as the app (src/lib/cancellation.ts cancelButton) and
 * get_cancellation_routes(): Cancel when the route is the provider's official page that cancels
 * or manages it directly, or the Apple / Google Play subscription settings, verified in the last
 * 180 days; otherwise Review. Opening the page never marks anything cancelled.
 */
export function cancelKind(
  route: Pick<Route, 'method' | 'official' | 'urlIsDirect' | 'verifiedAt'>,
  now = new Date(),
): 'cancel' | 'review' {
  const fresh =
    route.verifiedAt != null &&
    (now.getTime() - new Date(`${route.verifiedAt}T00:00:00`).getTime()) / 86_400_000 <= ROUTE_STALE_DAYS;
  const direct = route.urlIsDirect || route.method === 'app_store' || route.method === 'google_play';
  return route.official && route.method !== 'unsupported' && direct && fresh ? 'cancel' : 'review';
}

/** Each subscription's route, for labelling every card at once (get_cancellation_routes). */
export type CardRoute = { action: 'cancel' | 'review'; name: string; url: string };

/**
 * A card's button, from the backend's verdict (get_cancellation_routes, the app's rule): Cancel
 * opens the verified page at once; Review opens the subscription's screen, where the user sees the
 * steps and confirms before any page opens. No route (or no page address): Review.
 */
export function cardButton(route: CardRoute | undefined): { kind: 'cancel'; label: 'Cancel'; url: string } | { kind: 'review'; label: 'Review' } {
  return route?.action === 'cancel' && route.url ? { kind: 'cancel', label: 'Cancel', url: route.url } : { kind: 'review', label: 'Review' };
}

export async function fetchCardRoutes(): Promise<Record<string, CardRoute>> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase.rpc('get_cancellation_routes');
  if (error) {
    // An older backend: every card says Review, and the detail screen still finds the route.
    console.error('[cancel] routes not loaded', error.code);
    return {};
  }
  const out: Record<string, CardRoute> = {};
  for (const r of (data ?? []) as { subscription_id: string; action: string; name: string | null; url: string | null }[]) {
    out[r.subscription_id] = { action: r.action === 'cancel' ? 'cancel' : 'review', name: r.name ?? '', url: r.url ?? '' };
  }
  return out;
}

/** Cancellation states that mean "asked to cancel, waiting for the provider's email as proof". */
const AWAITING_PROOF = new Set(['submitted', 'pending', 'verification_pending']);

/**
 * Subscriptions whose latest cancellation was submitted or reported done by the user ("I've
 * finished") and now waits for the provider's confirmation email. Their card shows that instead of
 * Cancel, so nobody cancels twice. Read under row-level security: the user's own operations only.
 */
export async function fetchAwaitingProof(): Promise<string[]> {
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase
    .from('cancellation_operations')
    .select('subscription_id, cancellation_status, created_at')
    .not('subscription_id', 'is', null)
    .order('created_at', { ascending: false });
  if (error) {
    console.error('[cancel] operations not loaded', error.code);
    return [];
  }
  return awaitingProof((data ?? []) as { subscription_id: string; cancellation_status: string }[]);
}

/** Latest operation per subscription (rows newest first); those still awaiting proof. */
export function awaitingProof(rows: { subscription_id: string; cancellation_status: string }[]): string[] {
  const latest = new Map<string, string>();
  for (const r of rows) if (!latest.has(r.subscription_id)) latest.set(r.subscription_id, r.cancellation_status);
  return [...latest].filter(([, status]) => AWAITING_PROOF.has(status)).map(([id]) => id);
}
