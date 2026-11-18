import type { CardRoute } from '../api/cancellation';
import type { Trial } from '../api/trials';
import type { Rates } from '../lib/money';

/** Extension pages that render UI. */
export type Surface = 'popup' | 'sidepanel';

export type BillingInterval = 'week' | 'month' | 'quarter' | 'year';

/**
 * An amount in its original currency. `currency` is an ISO 4217 code, or null when the email
 * didn't make it clear (the backend never guesses one).
 */
export type Money = { amount: number; currency: string | null };

export type AccountStatus = 'connected' | 'reauth_required' | 'revoked' | 'error' | 'disconnected';

/** A connected Gmail inbox (from the backend's gmail_accounts). */
export type GmailAccount = {
  id: string;
  email: string;
  status: AccountStatus;
  /** A scan of this inbox is queued or running. */
  scanning: boolean;
  lastSyncedAt: string | null;
  /** The user's own name for it ("Work"), set in the app. */
  label?: string | null;
  /** Emails of this inbox Trace has read. */
  emailsProcessed?: number | null;
  /** Emails still waiting to be read while a scan runs. */
  pendingEmails?: number | null;
  /** The first full scan of this inbox finished (full_scan_completed_at). */
  firstScanDone?: boolean;
  /** Older mail (backfill) has been checked too (backfill_completed_at). */
  olderScanDone?: boolean;
};

export type TraceUser = { email: string; name: string | null };

/** A subscription record from the Trace backend: the same rows the app shows. */
export type Subscription = {
  id: string;
  provider: string;
  plan: string | null;
  /** Null when no email stated an amount (scan rows only). */
  price: Money | null;
  /** The amount exactly as the email wrote it ("Rs 1650.00"); shown when the currency is unknown. */
  amountText: string | null;
  /** Null when no email states the billing period (scan rows only): "Period unknown" in the app. */
  interval: BillingInterval | null;
  /**
   * ISO date, only when known. An email states it, the user entered it, or (yearly plans only,
   * 20261119120000) it is a year after the last paid yearly charge: then renewalBasis is
   * 'estimated' and the page always says so.
   */
  nextRenewal: string | null;
  /** Where nextRenewal comes from; null on an older backend (read as stated). */
  renewalBasis?: 'stated' | 'estimated' | 'user' | null;
  account: string;
  /** Inboxes that found it (get_subscription_sources); empty for one the user added. */
  accountIds?: string[];
  /** Added by the user in the app, not found in an inbox. */
  manual?: boolean;
  /** The Home row's status (past_due: the renewal payment is failing; not counted as spending). */
  lifecycle?: 'active' | 'pending' | 'past_due' | 'paused' | 'cancelling' | 'cancelled' | 'unknown';
  /** The backend's verification (20261114130000): only verified rows count in totals. */
  verification: Verification;
  /** What the emails state about renewing automatically; unknown when none says. */
  autoRenewal: { status: AutoRenewalStatus; verifiedAt: string | null };
};

/** The backend's auto-renewal statuses (detected_subscriptions.auto_renewal_status). */
export type AutoRenewalStatus = 'on' | 'off' | 'cancellation_pending' | 'cancelled' | 'unknown';

/**
 * verified: amount, confirmed currency, period, a reliable date and a recognized merchant (or the
 * user confirmed or added it). needs_review: something is missing (reasons). status_unknown: the
 * emails don't show whether it still runs.
 */
export type Verification = {
  state: 'verified' | 'needs_review' | 'status_unknown';
  reasons: string[];
  /** The user confirmed or added it (never presented as automatic). */
  byUser: boolean;
};

/** A subscription email Trace found that the user has not confirmed yet (Phase 2). */
export type Detection = {
  id: string;
  provider: string;
  plan: string | null;
  price: Money | null;
  interval: BillingInterval | null;
  receivedAt: string;
  account: string;
};

/** The app's Home totals (get_totals_for), in the currency chosen in the app's Settings. */
export type SpendingSummary = {
  monthly: Money;
  /** The same subscriptions per year, from the backend's own yearly total (not monthly × 12). */
  yearly?: Money | null;
  /** Charges in the next 30 days, as on the app's Home. */
  upcoming30: Money;
  /** Subscriptions left out because no exchange rate converts their currency. */
  unconvertedCount: number;
  /** Rows waiting for review, never in the total (null on an older backend). */
  unverifiedCount: number | null;
};

export type SyncStatus =
  { state: 'synced'; at: string } | { state: 'syncing' } | { state: 'offline' };

/** Every state the side panel and popup can show. */
export type ViewState =
  | { kind: 'loading' }
  | { kind: 'not-configured' }
  | { kind: 'signed-out' }
  | { kind: 'error'; user: TraceUser | null; offline: boolean }
  | { kind: 'no-gmail'; user: TraceUser }
  | {
      kind: 'empty';
      user: TraceUser;
      accounts: GmailAccount[];
      /** The user's other linked inboxes, which only the Web App shows. */
      otherInboxes?: number;
      sync: SyncStatus;
    }
  | {
      kind: 'ready';
      user: TraceUser;
      accounts: GmailAccount[];
      /** Null when the backend has no total to give (for example no currency chosen yet). */
      spending: SpendingSummary | null;
      subscriptions: Subscription[];
      /** For showing each amount in the display currency; null when unavailable. */
      rates?: Rates | null;
      /** Cancel or Review per subscription id. */
      cardRoutes?: Record<string, CardRoute>;
      /** Active free trials only. */
      trials?: Trial[];
      /** Subscriptions whose cancellation waits for the provider's confirmation email. */
      awaitingProof?: string[];
      /** Money saved (confirmed) and potential savings; null on an older backend. */
      savings?: import('../api/data').Savings | null;
      /** Verified price increases. */
      priceIncreases?: import('../api/data').PriceIncrease[];
      /** Undefined until new-email detection exists (Phase 2). */
      detections?: Detection[];
      /** The inbox the dashboard is filtered to; null: all inboxes. */
      selectedInbox?: string | null;
      /** The user's other linked inboxes, which only the Web App shows. */
      otherInboxes?: number;
      sync: SyncStatus;
    };

/** Something the user started is running, or finished with a message to show. */
export type Activity = {
  /** `disconnect:<account id>`: that inbox is being disconnected. */
  busy: 'sign-in' | 'gmail' | `disconnect:${string}` | null;
  notice: { tone: 'error' | 'info'; text: string } | null;
};

/** What the side panel's buttons do. The design preview passes no-ops. */
export type Actions = {
  signIn: () => void;
  signOut: () => void;
  connectGmail: (options?: { loginHint?: string; chooseAccount?: boolean }) => void;
  /**
   * Stops reading one inbox. keepData: what Trace found in it stays (the app's "Keep what it
   * found"); false also deletes its emails, evidence and subscriptions (the app's "Delete its data").
   */
  disconnectGmail?: (accountId: string, keepData: boolean) => void;
  /** Shows every amount in another display currency (saved on the profile, as in the app). */
  setCurrency?: (code: string) => void;
  /** Opens the Trace command center; present only for Trace admins. */
  openAdmin?: () => void;
  retry: () => void;
  dismissNotice: () => void;
};
