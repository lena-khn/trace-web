import { supabase } from './supabase';

/** Where Google sign-in returns: this site's own start page (must be in Supabase's Redirect URLs). */
export function signInReturnUrl(origin: string): string {
  return `${origin}/`;
}

/** The error Supabase put on the return address, if sign-in failed there. */
export function signInError(href: string): string | null {
  const url = new URL(href);
  const params = new URLSearchParams(url.search);
  new URLSearchParams(url.hash.replace(/^#/, '')).forEach((v, k) => params.set(k, v));
  if (params.get('code')) return null;
  return params.get('error_description') ?? params.get('error');
}

/** The address without sign-in leftovers (?code, ?error…), keeping the page (and an old #/route). */
export function cleanAddress(href: string): string | null {
  const url = new URL(href);
  const keys = ['code', 'error', 'error_code', 'error_description', 'state'];
  if (!keys.some((k) => url.searchParams.has(k))) return null;
  for (const k of keys) url.searchParams.delete(k);
  const route = url.hash.startsWith('#/') ? url.hash : '';
  return `${url.pathname}${url.search}${route}`;
}

/** Sends the browser to Google; it comes back here signed in. */
export async function signInWithGoogle(): Promise<{ error: string } | null> {
  if (!supabase) return { error: 'Trace is not set up in this build.' };
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: signInReturnUrl(window.location.origin) },
  });
  return error ? { error: 'Could not start Google sign-in. Try again.' } : null;
}

/** Signs out of this browser only. The app, the extension and Gmail connections are not touched. */
export async function signOut(): Promise<void> {
  await supabase?.auth.signOut({ scope: 'local' });
}

/* ---------- Email and password: the same Trace accounts and messages as the phone app ---------- */

export type AuthField = 'email' | 'password';
export type AuthResult =
  | { status: 'done' }
  /** Email confirmation is on in Supabase: no session until the link in the email is opened. */
  | { status: 'check-email' }
  | { status: 'error'; field: AuthField; message: string };

const FAILED = 'Something went wrong. Try again.';
const RATE_LIMITED = 'Too many attempts. Try again later.';

/** Supabase error codes in words (the phone app's wording, src/lib/auth.ts). */
const ERRORS: Record<string, { field: AuthField; message: string }> = {
  invalid_credentials: { field: 'password', message: 'Email or password is incorrect.' },
  email_not_confirmed: { field: 'email', message: 'Confirm your email first, then sign in.' },
  user_banned: { field: 'email', message: 'This account is unavailable.' },
  email_address_invalid: { field: 'email', message: 'Enter a valid email address.' },
  email_exists: { field: 'email', message: 'An account with this email already exists.' },
  user_already_exists: { field: 'email', message: 'An account with this email already exists.' },
  weak_password: { field: 'password', message: 'Choose a stronger password.' },
  same_password: { field: 'password', message: 'Choose a password you haven’t used here before.' },
  signup_disabled: { field: 'email', message: 'Sign up is unavailable right now.' },
  email_provider_disabled: { field: 'email', message: 'Email sign-in is unavailable right now.' },
  over_email_send_rate_limit: { field: 'email', message: RATE_LIMITED },
  over_request_rate_limit: { field: 'email', message: RATE_LIMITED },
};

export function authError(code: string | undefined, fallback: AuthField = 'email'): AuthResult {
  return { status: 'error', ...(ERRORS[code ?? ''] ?? { field: fallback, message: FAILED }) };
}

/** Shortest password Trace accepts, checked here before asking the server. */
export const MIN_PASSWORD = 8;

/** Checks the form before anything is sent; null when it can be sent. */
export function checkForm(email: string, password?: string): AuthResult | null {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
    return { status: 'error', field: 'email', message: 'Enter a valid email address.' };
  if (password !== undefined && password.length < MIN_PASSWORD)
    return { status: 'error', field: 'password', message: `Use at least ${MIN_PASSWORD} characters.` };
  return null;
}

/** Signs in with email and password. The password is never logged or stored by this page. */
export async function signInWithEmail(email: string, password: string): Promise<AuthResult> {
  if (!supabase) return authError(undefined);
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  if (error) {
    console.error('[auth] sign-in failed', error.code ?? error.status ?? 'unknown');
    return authError(error.code, 'password');
  }
  return { status: 'done' };
}

/** Creates a Trace account; the confirmation link (when that is on) returns to this site. */
export async function signUpWithEmail(email: string, password: string): Promise<AuthResult> {
  if (!supabase) return authError(undefined);
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
    options: { emailRedirectTo: signInReturnUrl(window.location.origin) },
  });
  if (error) {
    console.error('[auth] sign-up failed', error.code ?? error.status ?? 'unknown');
    return authError(error.code);
  }
  // With confirmation on, Supabase hides an existing account behind a user with no identities.
  if (data.user && data.user.identities?.length === 0) return authError('user_already_exists');
  return data.session ? { status: 'done' } : { status: 'check-email' };
}

/** Where the password reset link returns: this site's "choose a new password" page. */
export function resetReturnUrl(origin: string): string {
  return `${origin}/reset-password`;
}

/**
 * Emails a reset link. Says "sent" whether or not the account exists, so this page never reveals
 * which addresses have accounts; only rate limits and failures are errors.
 */
export async function sendPasswordReset(email: string): Promise<AuthResult> {
  if (!supabase) return authError(undefined);
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: resetReturnUrl(window.location.origin),
  });
  if (error) {
    console.error('[auth] reset email failed', error.code ?? error.status ?? 'unknown');
    if (error.code === 'over_email_send_rate_limit' || error.code === 'over_request_rate_limit' || error.status === 429)
      return authError('over_request_rate_limit');
    return authError(undefined);
  }
  return { status: 'check-email' };
}

/** Sets a new password for the account the reset link signed in. */
export async function setNewPassword(password: string): Promise<AuthResult> {
  if (!supabase) return authError(undefined);
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    console.error('[auth] password not changed', error.code ?? error.status ?? 'unknown');
    return authError(error.code, 'password');
  }
  return { status: 'done' };
}
