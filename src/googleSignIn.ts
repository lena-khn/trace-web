import { supabaseAnonKey, supabaseUrl } from './shared/lib/config';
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

/** Google's one-time code from the popup; 'cancelled' when the window is closed. */
function requestCode(oauth2: Oauth2, clientId: string): Promise<{ code: string } | 'cancelled' | 'failed'> {
  return new Promise((resolve) => {
    const client = oauth2.initCodeClient({
      client_id: clientId,
      scope: SIGN_IN_SCOPES,
      ux_mode: 'popup',
      include_granted_scopes: true,
      select_account: true,
      callback: (response) => {
        if (response.code) resolve({ code: response.code });
        else resolve(response.error === 'access_denied' ? 'cancelled' : 'failed');
      },
      error_callback: (error) =>
        resolve(error.type === 'popup_closed' || error.type === 'popup_failed_to_open' ? 'cancelled' : 'failed'),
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
  | { status: 'error'; message: string };

const FAILED = 'Could not sign in with Google. Try again.';

/** What the backend's link step reports. */
type LinkResponse = { status?: string; accountId?: string; reason?: string };

export async function continueWithGoogle(clientId: string): Promise<OneStepResult> {
  if (!supabase) return { status: 'error', message: 'Trace is not set up in this build.' };
  const oauth2 = await loadGoogle();
  if (!oauth2) return { status: 'error', message: 'Google sign-in could not load. Check your connection.' };

  const got = await requestCode(oauth2, clientId);
  if (got === 'cancelled') return { status: 'cancelled' };
  if (got === 'failed') return { status: 'error', message: FAILED };

  let start: { idToken?: string; handle?: string | null; error?: string };
  try {
    const response = await fetch(`${supabaseUrl}/functions/v1/google-signin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
      },
      body: JSON.stringify({ code: got.code, redirectUri: 'postmessage' }),
    });
    start = (await response.json()) as typeof start;
  } catch {
    return { status: 'error', message: FAILED };
  }
  if (!start.idToken) {
    console.error('[auth] google sign-in failed', start.error ?? 'unknown');
    return { status: 'error', message: FAILED };
  }

  const { error } = await supabase.auth.signInWithIdToken({ provider: 'google', token: start.idToken });
  if (error) {
    console.error('[auth] sign-in with Google ID token failed', error.code ?? error.status ?? 'unknown');
    return { status: 'error', message: FAILED };
  }
  if (!start.handle) return { status: 'signed-in', reason: 'not_granted' };

  const linked = await supabase.functions.invoke('gmail-account', {
    body: { action: 'link_signin', handle: start.handle },
  });
  const result = (linked.data ?? {}) as LinkResponse;
  if (result.status === 'connected' && result.accountId) {
    return { status: 'connected', accountId: result.accountId };
  }
  return { status: 'signed-in', reason: result.reason ?? result.status ?? null };
}
