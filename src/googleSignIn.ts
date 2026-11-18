import { supabaseAnonKey, supabaseUrl } from './shared/lib/config';
import { withTimeout } from './shared/lib/timeout';
import { supabase } from './supabase';

/**
 * "Continue with Google" in one Google window: signs in to Trace AND connects that Gmail account
 * (read-only), like the Android app. Free keeps that one inbox; Paid can add more on Gmail accounts.
 *
 * 1. Google's popup (Google Identity Services, code flow) returns a one-time code to this page. No
 *    token is put in a link.
 * 2. The backend's google-signin function exchanges it. It returns Google's ID token (to sign in to
 *    Supabase) and, if Gmail was allowed, a single-use handle. Google's access and refresh tokens stay
 *    on the backend.
 * 3. Signed in, gmail-account { action: 'link_signin', handle } connects the inbox under the plan's
 *    rules.
 *
 * The popup needs VITE_GOOGLE_CLIENT_ID (Trace's Gmail Connector OAuth client; public) and this site's
 * address in that client's "Authorized JavaScript origins". Without the setting, sign-in falls back to
 * the two-step redirect (auth.ts signInWithGoogle).
 */
export const googleClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim() || null;

export const SIGN_IN_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/gmail.readonly',
].join(' ');

const GIS_SRC = 'https://accounts.google.com/gsi/client';

type CodeResponse = { code?: string; error?: string };
type CodeClient = { requestCode: () => void };
type Oauth2 = {
  initCodeClient: (config: {
    client_id: string;
    scope: string;
    ux_mode: 'popup';
    include_granted_scopes: boolean;
    select_account: boolean;
    callback: (response: CodeResponse) => void;
    error_callback: (error: { type?: string }) => void;
  }) => CodeClient;
};

let loading: Promise<Oauth2 | null> | null = null;

function googleOauth2(): Oauth2 | null {
  return (globalThis as { google?: { accounts?: { oauth2?: Oauth2 } } }).google?.accounts?.oauth2 ?? null;
}

/** Google's script gets this long to load; then the click says so instead of waiting. */
export const GOOGLE_SCRIPT_MS = 10_000;
/** Each backend step after Google's window (code exchange, sign-in, Gmail link) gets this long. */
export const STEP_TIMEOUT_MS = 20_000;

/**
 * Loads Google's script ahead of the click (the sign-in page calls it when it shows): the window then
 * opens straight from the click, which Chrome never blocks as a pop-up.
 */
export function preloadGoogle(): void {
  if (googleClientId && typeof document !== 'undefined') void loadGoogle();
}

/** Loads Google's sign-in script once. Null when it can't load (offline, blocked). */
function loadGoogle(): Promise<Oauth2 | null> {
  const ready = googleOauth2();
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = GIS_SRC;
    script.async = true;
    script.onload = () => resolve(googleOauth2());
    script.onerror = () => {
      loading = null;
      resolve(null);
    };
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * Google's answer in words: the one-time code, 'cancelled' (window closed, or "Cancel" on Google's
 * page), 'blocked' (Chrome didn't let the window open) or 'failed'.
 */
export function codeOutcome(
  response: { code?: string; error?: string } | null,
  windowError?: { type?: string },
): { code: string } | 'cancelled' | 'blocked' | 'failed' {
  if (windowError) {
    if (windowError.type === 'popup_closed') return 'cancelled';
    if (windowError.type === 'popup_failed_to_open') return 'blocked';
    return 'failed';
  }
  if (response?.code) return { code: response.code };
  return response?.error === 'access_denied' ? 'cancelled' : 'failed';
}

/** Google's one-time code from the popup. */
function requestCode(oauth2: Oauth2, clientId: string): Promise<{ code: string } | 'cancelled' | 'blocked' | 'failed'> {
  return new Promise((resolve) => {
    const client = oauth2.initCodeClient({
      client_id: clientId,
      scope: SIGN_IN_SCOPES,
      ux_mode: 'popup',
      include_granted_scopes: true,
      select_account: true,
      callback: (response) => resolve(codeOutcome(response)),
      error_callback: (error) => resolve(codeOutcome(null, error)),
    });
    client.requestCode();
  });
}

export type OneStepResult =
  /** Signed in, and the Gmail account signed in with is connected (accountId: start its scan). */
  | { status: 'connected'; accountId: string }
  /** Signed in; Gmail was not connected (unticked, plan limit, or Google needs consent later). */
  | { status: 'signed-in'; reason: string | null }
  | { status: 'cancelled' }
  /** Chrome blocked Google's window: the caller falls back to the full-page Google sign-in. */
  | { status: 'blocked' }
  /** reason: a short code for the diagnosis log (never a token or a message). */
  | { status: 'error'; message: string; reason: string };

const FAILED = 'Could not sign in with Google. Try again.';

/** What the backend's link step reports. */
type LinkResponse = { status?: string; accountId?: string; reason?: string };

export async function continueWithGoogle(clientId: string): Promise<OneStepResult> {
  if (!supabase) return { status: 'error', message: 'Trace is not set up in this build.', reason: 'not_configured' };
  const client = supabase;
  const oauth2 = await withTimeout(loadGoogle(), GOOGLE_SCRIPT_MS, 'google_script').catch(() => null);
  if (!oauth2)
    return { status: 'error', message: 'Google sign-in could not load. Check your connection.', reason: 'google_script' };

  const got = await requestCode(oauth2, clientId);
  if (got === 'cancelled') return { status: 'cancelled' };
  if (got === 'blocked') return { status: 'blocked' };
  if (got === 'failed') return { status: 'error', message: FAILED, reason: 'google_code' };

  let start: { idToken?: string; handle?: string | null; error?: string };
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), STEP_TIMEOUT_MS);
  try {
    const response = await fetch(`${supabaseUrl}/functions/v1/google-signin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
      },
      body: JSON.stringify({ code: got.code, redirectUri: 'postmessage' }),
      signal: abort.signal,
    });
    start = (await response.json()) as typeof start;
  } catch (caught) {
    const timedOut = caught instanceof Error && caught.name === 'AbortError';
    return { status: 'error', message: FAILED, reason: timedOut ? 'exchange_timeout' : 'exchange_network' };
  } finally {
    clearTimeout(timer);
  }
  if (!start.idToken) {
    console.error('[auth] google sign-in failed', start.error ?? 'unknown');
    return { status: 'error', message: FAILED, reason: `exchange_${typeof start.error === 'string' ? start.error : 'unknown'}` };
  }

  const signedIn = await withTimeout(
    client.auth.signInWithIdToken({ provider: 'google', token: start.idToken }),
    STEP_TIMEOUT_MS,
    'id_token',
  ).catch(() => null);
  if (!signedIn || signedIn.error) {
    const code = signedIn?.error ? (signedIn.error.code ?? String(signedIn.error.status ?? 'unknown')) : 'timeout';
    console.error('[auth] sign-in with Google ID token failed', code);
    return { status: 'error', message: FAILED, reason: `id_token_${code}` };
  }
  if (!start.handle) return { status: 'signed-in', reason: 'not_granted' };

  // Signed in from here on: a Gmail link that fails or is slow never undoes that.
  const linked = await withTimeout(
    client.functions.invoke('gmail-account', { body: { action: 'link_signin', handle: start.handle } }),
    STEP_TIMEOUT_MS,
    'link_signin',
  ).catch(() => null);
  if (!linked) return { status: 'signed-in', reason: 'link_timeout' };
  const result = (linked.data ?? {}) as LinkResponse;
  if (result.status === 'connected' && result.accountId) {
    return { status: 'connected', accountId: result.accountId };
  }
  return { status: 'signed-in', reason: result.reason ?? result.status ?? null };
}
