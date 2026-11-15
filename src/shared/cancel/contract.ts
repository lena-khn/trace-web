/**
 * The contract every merchant cancellation script follows. Each merchant has its own file in
 * src/cancel/merchants/ written against that merchant's real pages: no selector or step is shared
 * between merchants, and nothing clicks without matching an exact element.
 *
 * A script is data plus page checks, run by runner.ts in a tab the user can see. It never reads
 * or sends cookies, passwords or page content: checks return true/false, and the plan check
 * compares text inside the page.
 */

/** An element: a CSS selector, narrowed by visible text when the page has several alike. */
export type Selector = {
  css: string;
  /** Case-insensitive; whitespace collapsed. */
  text?: string;
};

/** True when the URL contains `urlIncludes` (if given) and any of the selectors is visible. */
export type PageCheck = {
  urlIncludes?: string;
  anyOf: Selector[];
};

export type ScriptStep = {
  /** Reported when the step fails (lowercase, digits, underscores). */
  id: string;
  /** Shown to the user while it runs. */
  describe: string;
  /** Must be true before the step acts; otherwise the run stops (unexpected page). */
  page: PageCheck;
  /** The one element to click. Must match exactly one visible element. */
  click?: Selector;
  /** The click that cancels. The user confirms in Trace first. Exactly one step, the last. */
  final?: boolean;
};

export type Environment = 'chrome' | 'edge';

export type MerchantScript = {
  /** The merchant's cancellation_guides key (e.g. "netflix"). */
  key: string;
  /** Must equal the current version in cancellation_automation_scripts. */
  version: string;
  name: string;
  /** Exact hosts the script may run on. Any other host stops the run. */
  domains: string[];
  accountUrl: string;
  cancelUrl?: string;
  /** The merchant's own sign-in page; the user signs in there, Trace never sees it. */
  loginUrl: string;
  environments: Environment[];
  timeouts: { pageMs: number; loginMs: number; confirmationMs: number };
  states: {
    signedIn: PageCheck;
    signedOut: PageCheck;
    mfa?: PageCheck;
    captcha?: PageCheck;
  };
  /** Where the account page names the plan; compared with the plan Trace has. */
  plan: Selector;
  steps: ScriptStep[];
  /** The merchant's own "your plan is cancelled" state. */
  success: PageCheck;
  knownIssues?: string[];
};

/** Every way a run can end. Mirrors the outcome check in 20261114120000_cancellation_automation.sql. */
export type RunOutcome =
  | 'merchant_confirmed'
  | 'selector_missing'
  | 'unexpected_page'
  | 'unexpected_redirect'
  | 'confirmation_missing'
  | 'timeout'
  | 'script_error'
  | 'user_stopped'
  | 'login_required'
  | 'login_failed'
  | 'wrong_account'
  | 'subscription_not_found'
  | 'mfa_required'
  | 'captcha_required'
  | 'tab_closed'
  | 'network_error'
  | 'unsupported_environment';

export type RunResult = { outcome: RunOutcome; failedStep: string | null; durationMs: number };
