import { supabase } from './supabase';

/**
 * Talking to the Trace Chrome extension from this site, so the dashboard opened from the extension
 * is the SAME Trace account. Chrome delivers these messages only because the extension lists this
 * site in its manifest (externally_connectable); nothing goes through a link or the address bar.
 *
 * - who: which Trace account the extension is signed in to (its email), to offer "Continue as …"
 *   and to warn when this dashboard is signed in to a different account.
 * - handoff: after the user clicks "Continue as …", a single-use, short-lived sign-in code from the
 *   backend (web-handoff), exchanged here for this site's OWN session. No session or token is copied.
 */

/**
 * The extension IDs to talk to (VITE_TRACE_EXTENSION_ID, comma-separated): the Chrome Web Store's
 * first, then the fixed development ID. Each is asked in turn; the first that answers is used.
 */
export function parseExtensionIds(value: string | undefined): string[] {
  return [...new Set((value ?? '').split(/[\s,]+/).filter((id) => /^[a-p]{32}$/.test(id)))];
}

// VITE_TRACE_EXTENSION_IDS (the store's ID) first, then VITE_TRACE_EXTENSION_ID (the development ID).
export const extensionIds = parseExtensionIds(
  `${import.meta.env.VITE_TRACE_EXTENSION_IDS ?? ''},${import.meta.env.VITE_TRACE_EXTENSION_ID ?? ''}`,
);

/** The first configured ID (kept for callers that need one). */
export const extensionId = extensionIds[0] ?? null;

// A sleeping extension worker that also renews its session can take a few seconds to answer.
const WAIT_MS = 5000;

type ChromeRuntime = {
  sendMessage: (id: string, message: unknown, reply: (response: unknown) => void) => void;
  lastError?: { message?: string };
};

function runtime(): ChromeRuntime | null {
  const r = (globalThis as { chrome?: { runtime?: ChromeRuntime } }).chrome?.runtime;
  return r && typeof r.sendMessage === 'function' ? r : null;
}

/** Sends one message; null when there is no extension, it doesn't answer, or it isn't allowed. */
export type ExtensionMessage =
  | { type: 'trace:who' | 'trace:handoff' | 'trace:switch' }
  /** signedInAs: the account this page is already signed in to (the extension then issues no code for it). */
  | { type: 'trace:open'; signedInAs?: string | null }
  /** Opens the extension's own Cancel window for this subscription; nothing runs until the user starts it there. */
  | { type: 'trace:cancel'; subscriptionId: string };

/** The ID that answered last, asked first next time. */
let answering: string | null = null;

/**
 * Sends the message to each configured extension in turn (the one that answered last first) and
 * returns the first answer. An ID that isn't installed answers at once with nothing.
 */
export async function askExtension(message: ExtensionMessage, ids: string[] = extensionIds): Promise<unknown> {
  const order = answering && ids.includes(answering) ? [answering, ...ids.filter((i) => i !== answering)] : ids;
  for (const id of order) {
    const response = await askOne(message, id);
    if (response != null) {
      answering = id;
      return response;
    }
  }
  return null;
}

function askOne(message: ExtensionMessage, id: string): Promise<unknown> {
  const r = runtime();
  if (!r || !id) return Promise.resolve(null);
  return new Promise((done) => {
    const timer = setTimeout(() => done(null), message.type === 'trace:who' ? WAIT_MS : 15_000);
    try {
      r.sendMessage(id, message, (response) => {
        clearTimeout(timer);
        // Not installed, or this site isn't allowed: Chrome reports it here instead of throwing.
        void r.lastError;
        done(response ?? null);
      });
    } catch {
      clearTimeout(timer);
      done(null);
    }
  });
}

export type ExtensionUser = { email: string };

/** The extension's signed-in Trace account, or null (not installed, signed out, or no answer). */
export function toExtensionUser(response: unknown): ExtensionUser | null {
  const r = response as { signedIn?: unknown; email?: unknown } | null;
  return r?.signedIn === true && typeof r.email === 'string' && r.email.includes('@') ? { email: r.email } : null;
}

export async function extensionUser(): Promise<ExtensionUser | null> {
  return toExtensionUser(await askExtension({ type: 'trace:who' }));
}

/** True when this dashboard and the extension are signed in to different Trace accounts. */
export function differentAccounts(webEmail: string | null | undefined, ext: ExtensionUser | null): boolean {
  return !!ext && !!webEmail && webEmail.trim().toLowerCase() !== ext.email.trim().toLowerCase();
}

/**
 * "Continue as …" / "Switch to …": signs this site in as the extension's account. Extension 0.5.5 and
 * later hand over the same 60-second, single-use, origin-bound code as Open Full Dashboard
 * (trace:switch), redeemed here. Older extensions only know trace:handoff (a one-time login token):
 * still accepted so they keep working.
 */
export type SwitchDeps = {
  askSwitch: () => Promise<unknown>;
  askLegacy: () => Promise<unknown>;
  redeem: OpenDeps['redeem'];
  verify: OpenDeps['verify'];
  signOut: () => Promise<void>;
};

export const SWITCH_FAILED = 'The Trace extension couldn’t sign you in here. Sign in below instead.';
export const SWITCH_REJECTED = 'That sign-in didn’t work. Sign in below instead.';

export async function switchFromExtension(deps: SwitchDeps): Promise<{ error: string; reason: string } | null> {
  const r = (await deps.askSwitch()) as { code?: unknown; userId?: unknown; signedIn?: unknown; error?: unknown } | null;
  if (r && typeof r.code === 'string' && typeof r.userId === 'string') {
    const redeemed = await deps.redeem(r.code);
    if (!redeemed || typeof redeemed.tokenHash !== 'string' || redeemed.userId !== r.userId)
      return { error: SWITCH_REJECTED, reason: typeof redeemed?.error === 'string' ? redeemed.error : 'redeem_failed' };
    // Leave the account on this site only once the new one is certain.
    await deps.signOut();
    const verified = await deps.verify(redeemed.tokenHash);
    if (verified.error) return { error: SWITCH_REJECTED, reason: 'verify_failed' };
    if (verified.userId !== r.userId) {
      await deps.signOut();
      return { error: SWITCH_REJECTED, reason: 'wrong_account' };
    }
    return null;
  }
  if (r && r.signedIn === false) return { error: SWITCH_FAILED, reason: 'extension_signed_out' };
  if (r && r.error) return { error: SWITCH_FAILED, reason: 'code_not_issued' };
  // No answer to trace:switch: an extension older than 0.5.5.
  const legacy = (await deps.askLegacy()) as { tokenHash?: unknown } | null;
  const tokenHash = typeof legacy?.tokenHash === 'string' ? legacy.tokenHash : null;
  if (!tokenHash) return { error: SWITCH_FAILED, reason: 'no_answer' };
  await deps.signOut();
  const verified = await deps.verify(tokenHash);
  return verified.error ? { error: SWITCH_REJECTED, reason: 'verify_failed' } : null;
}

/** The real calls behind switchFromExtension. */
export async function continueFromExtension(): Promise<{ error: string; reason: string } | null> {
  const client = supabase;
  if (!client) return { error: 'Trace is not set up in this build.', reason: 'not_configured' };
  return switchFromExtension({
    askSwitch: () => askExtension({ type: 'trace:switch' }),
    askLegacy: () => askExtension({ type: 'trace:handoff' }),
    ...realCalls(client),
  });
}

/** "Cancel automatically": asks the extension to open its Cancel window. False when it didn't. */
export async function openExtensionCancel(subscriptionId: string): Promise<boolean> {
  const r = (await askExtension({ type: 'trace:cancel', subscriptionId })) as { opened?: unknown } | null;
  return r?.opened === true;
}

/**
 * Open Full Dashboard (the extension opened this tab). Asked once, when this page loads signed out:
 * the extension answers only the tab it just opened, within a minute, once, with a 60-second
 * single-use code from the backend. The code is redeemed here (web-handoff, from this origin) for a
 * one-time login token, turned at once into this site's OWN session. Nothing goes in the address,
 * and nothing is saved anywhere but Supabase's own session for this site.
 *
 * - 'none': not opened by the extension (or no extension): show the sign-in page as usual.
 * - 'signed-in': this site now has a session for the extension's account.
 * - otherwise a message for the sign-in page.
 */
export type OpenResult = { status: 'none' } | { status: 'signed-in'; destination: string } | { status: 'error'; message: string };

export const OPEN_MESSAGES = {
  signedOut: 'Your Trace extension is signed out. Sign in below.',
  accountChanged: 'The Trace extension switched accounts. Sign in below, or open the dashboard from the extension again.',
  expired: 'That dashboard link expired or was already used. Open it from the Trace extension again, or sign in below.',
  failed: 'Trace couldn’t sign you in from the extension. Sign in below.',
} as const;

/** Only Overview for now; anything else from the backend lands on Overview too. */
export function safeDestination(value: unknown): string {
  return value === '/overview' ? value : '/overview';
}

export type OpenDeps = {
  ask: () => Promise<unknown>;
  redeem: (code: string) => Promise<{ tokenHash?: unknown; userId?: unknown; error?: unknown; status?: number } | null>;
  verify: (tokenHash: string) => Promise<{ userId: string | null; error: boolean }>;
  signOut: () => Promise<void>;
};

/**
 * signedInAs: the account this page already has (null when signed out). The same account: nothing to
 * do. Another account: it is left only after the extension's code proved good (onSwitch first, so
 * the page shows its loading frame instead of the sign-in page in between).
 */
export async function openFromExtension(
  deps: OpenDeps,
  signedInAs: string | null = null,
  onSwitch: () => void = () => undefined,
): Promise<OpenResult> {
  const r = (await deps.ask()) as
    | { pending?: unknown; signedIn?: unknown; error?: unknown; code?: unknown; userId?: unknown; same?: unknown }
    | null;
  if (!r || r.pending !== true) return { status: 'none' };
  if (signedInAs) {
    // Already signed in: only a different extension account is worth acting on; any problem keeps
    // this page as it is (no message over a working dashboard).
    if (r.same === true || r.userId === signedInAs) return { status: 'none' };
    if (typeof r.code !== 'string' || typeof r.userId !== 'string') return { status: 'none' };
  } else {
    if (r.signedIn === false) return { status: 'error', message: OPEN_MESSAGES.signedOut };
    if (r.error === 'account_changed') return { status: 'error', message: OPEN_MESSAGES.accountChanged };
    if (typeof r.code !== 'string' || typeof r.userId !== 'string') return { status: 'error', message: OPEN_MESSAGES.failed };
  }
  const redeemed = await deps.redeem(r.code);
  if (!redeemed || typeof redeemed.tokenHash !== 'string') {
    return { status: 'error', message: redeemed?.error === 'invalid_code' ? OPEN_MESSAGES.expired : OPEN_MESSAGES.failed };
  }
  // The code must be for the account the extension said it was for.
  if (redeemed.userId !== r.userId) return { status: 'error', message: OPEN_MESSAGES.failed };
  if (signedInAs) {
    onSwitch();
    await deps.signOut();
  }
  const verified = await deps.verify(redeemed.tokenHash);
  if (verified.error) return { status: 'error', message: OPEN_MESSAGES.expired };
  if (verified.userId !== r.userId) {
    // Never keep a session for an account nobody asked for.
    await deps.signOut();
    return { status: 'error', message: OPEN_MESSAGES.failed };
  }
  return { status: 'signed-in', destination: safeDestination((redeemed as { destination?: unknown }).destination) };
}

type Client = NonNullable<typeof supabase>;

/** Redeeming a code (web-handoff, from this origin), turning a login token into this site's session, signing out here. */
function realCalls(client: Client): Pick<OpenDeps, 'redeem' | 'verify' | 'signOut'> {
  return {
    redeem: async (code) => {
      const { data, error } = await client.functions.invoke<{ tokenHash?: string; userId?: string; destination?: string }>(
        'web-handoff',
        { body: { action: 'redeem', code } },
      );
      if (!error) return data;
      // A used or expired code is a 410 with { error: 'invalid_code' }.
      const context = (error as { context?: Response }).context;
      const body = context && typeof context.json === 'function' ? await context.json().catch(() => null) : null;
      console.error('[auth] sign-in code not redeemed', context?.status ?? 'network');
      return { error: (body as { error?: unknown } | null)?.error ?? 'failed' };
    },
    verify: async (tokenHash) => {
      const { data, error } = await client.auth.verifyOtp({ token_hash: tokenHash, type: 'email' });
      if (error) console.error('[auth] code sign-in failed', error.code ?? error.status ?? 'unknown');
      return { userId: data.user?.id ?? null, error: !!error };
    },
    signOut: async () => {
      await client.auth.signOut({ scope: 'local' });
    },
  };
}

/** The real calls behind openFromExtension. */
export async function signInFromDashboardOpen(
  signedInAs: string | null = null,
  onSwitch?: () => void,
): Promise<OpenResult> {
  const client = supabase;
  if (!client || extensionIds.length === 0 || !runtime()) return { status: 'none' };
  return openFromExtension(
    { ask: () => askExtension({ type: 'trace:open', signedInAs }), ...realCalls(client) },
    signedInAs,
    onSwitch,
  );
}

/** Whether this page might have been opened by the extension (worth asking before showing sign-in). */
export function mayAskExtension(): boolean {
  return !!supabase && extensionIds.length > 0 && !!runtime();
}
