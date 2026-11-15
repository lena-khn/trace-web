import { gmailErrorMessage, parseGmailReturn, type GmailReturn } from './shared/api/gmail';
import { supabase } from './supabase';

/**
 * Gmail inboxes from the Web App, through the same backend functions as the phone app and the
 * extension (gmail-oauth-start, gmail-oauth-callback, gmail-account, scan-start). Google's tokens
 * are exchanged and kept on the backend; this page only learns whether it worked. The plan's inbox
 * limit is enforced there too (can_connect_gmail, save_gmail_account), never only here.
 */

/** Where Google's Gmail permission returns: listed in the backend's GMAIL_APP_RETURN_URLS. */
export const GMAIL_RETURN_PATH = '/gmail-connected';

export function gmailReturnUrl(origin: string): string {
  return `${origin}${GMAIL_RETURN_PATH}`;
}

/** The connection's result when the page loads at the return address, else null. */
export function gmailReturnOf(href: string): GmailReturn | null {
  const url = new URL(href);
  return url.pathname === GMAIL_RETURN_PATH ? parseGmailReturn(href) : null;
}

/** The Web App's wording; the reasons come from the backend's callback. */
export function connectErrorMessage(reason: string): string {
  if (reason === 'inbox_limit')
    return 'The Free plan includes one Gmail inbox, and this Trace login already has one. Disconnect it first to connect a different one.';
  return gmailErrorMessage(reason);
}

/**
 * Sends the browser to Google's Gmail permission page; it comes back to GMAIL_RETURN_PATH.
 * `loginHint`: the inbox to reconnect. `chooseAccount`: adding another inbox.
 */
export async function startGmailConnect(options: {
  loginHint?: string;
  chooseAccount?: boolean;
}): Promise<{ error: string } | null> {
  if (!supabase) return { error: 'Trace is not set up in this build.' };
  const { data, error } = await supabase.functions.invoke<{ url: string }>('gmail-oauth-start', {
    body: {
      returnUrl: gmailReturnUrl(window.location.origin),
      loginHint: options.loginHint,
      chooseAccount: options.chooseAccount === true,
    },
  });
  if (error || !data?.url) return { error: 'Could not start the Gmail connection. Try again.' };
  window.location.assign(data.url);
  return null;
}

/** Starts reading a newly connected inbox now, the same call the app makes. */
export async function startScan(accountId: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.functions.invoke('scan-start', { body: { accountIds: [accountId] } });
  if (error) console.error('[gmail] scan did not start', error.name);
}

/**
 * Stops reading one inbox and keeps what Trace found (the app's "Disconnect" with "keep data"):
 * the backend deletes the stored Google token. Other inboxes are untouched.
 */
/** keepData false also deletes what Trace found in that inbox (the app's "Delete its data"). */
export async function disconnectInbox(
  accountId: string,
  keepData: boolean,
): Promise<{ error: string } | null> {
  if (!supabase) return { error: 'Trace is not set up in this build.' };
  const { error } = await supabase.functions.invoke('gmail-account', {
    body: { action: 'disconnect', accountId, keepData },
  });
  if (error) {
    console.error('[gmail] disconnect failed', error.name);
    return { error: 'The inbox could not be disconnected. Try again.' };
  }
  return null;
}

/** Free with every inbox slot used: adding another would be refused, so say so before Google. */
export function atInboxLimit(plan: { maxInboxes: number | null; activeInboxes: number } | null): boolean {
  return !!plan && plan.maxInboxes != null && plan.activeInboxes >= plan.maxInboxes;
}
