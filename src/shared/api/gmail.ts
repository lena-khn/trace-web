/** What the backend's Gmail callback reports back, and the words shown for it. Same as the Chrome extension. */
export type GmailReturn =
  | { status: 'connected'; accountId: string }
  | { status: 'cancelled' }
  | { status: 'error'; reason: string };

/** Reads the status the backend's gmail-oauth-callback added to the return URL. */
export function parseGmailReturn(url: string): GmailReturn {
  const params = new URL(url).searchParams;
  const status = params.get('status');
  const account = params.get('account');
  if (status === 'connected' && account) return { status: 'connected', accountId: account };
  if (status === 'cancelled') return { status: 'cancelled' };
  return { status: 'error', reason: params.get('reason') ?? 'unknown' };
}

/** What to tell the user for each reason the callback can report. */
export function gmailErrorMessage(reason: string): string {
  switch (reason) {
    case 'scope_not_granted':
      return 'Trace needs permission to read Gmail. Tick the Gmail box on Google’s screen and try again.';
    case 'inbox_limit':
      return 'This Trace login already has its one Gmail account connected. Choose that account here, or disconnect it first.';
    case 'extension_one_inbox':
      return 'The extension reads one Gmail account. Add more Gmail accounts in the full dashboard.';
    case 'expired':
      return 'The Google page was open too long. Try again.';
    case 'no_refresh_token':
      return 'Google didn’t give Trace lasting access. Remove Trace in your Google account’s security settings, then try again.';
    default:
      return 'Gmail could not be connected. Try again.';
  }
}
