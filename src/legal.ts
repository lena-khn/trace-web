import { supabase } from './supabase';

/**
 * Trace's legal pages (public, static: privacy.html, refunds.html, terms.html served at /privacy,
 * /refunds, /terms) and the record of who accepted which version. The version is the one printed
 * at the top of each page; bump it here, on the pages and in the migration's check together.
 */
export const LEGAL_VERSION = '2026-11-17';

export const LEGAL_LINKS = {
  privacy: '/privacy',
  refunds: '/refunds',
  terms: '/terms',
} as const;

export const SUPPORT_EMAIL = 'support@tracemoney.app';

export type LegalSource = 'web_sign_in' | 'web_gate';

/** The box was ticked on the sign-in page: kept until the session exists, then recorded once. */
const PENDING_KEY = 'trace.legalPending';

export function rememberAcceptance(): void {
  try {
    sessionStorage.setItem(PENDING_KEY, LEGAL_VERSION);
  } catch {
    /* storage blocked: the screen after sign-in asks again */
  }
}

function takePending(): boolean {
  try {
    const v = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    return v === LEGAL_VERSION;
  } catch {
    return false;
  }
}

/** Records acceptance of the current version for the signed-in user. */
export async function recordAcceptance(source: LegalSource): Promise<boolean> {
  if (!supabase) return false;
  const { error } = await supabase.rpc('accept_legal', { p_version: LEGAL_VERSION, p_source: source });
  return !error;
}

export type LegalStatus = 'checking' | 'accepted' | 'needed';

/**
 * After sign-in: records a box ticked on the sign-in page, otherwise checks whether this account has
 * accepted the current version. If the check itself fails (offline, server error), the dashboard is
 * not blocked: 'accepted' is returned and the check runs again on the next load.
 */
export async function resolveLegalStatus(): Promise<LegalStatus> {
  if (!supabase) return 'accepted';
  if (takePending() && (await recordAcceptance('web_sign_in'))) return 'accepted';
  const { data, error } = await supabase.rpc('my_legal_acceptance');
  if (error) return 'accepted';
  const row = (Array.isArray(data) ? data[0] : data) as { version?: string } | null | undefined;
  return row?.version === LEGAL_VERSION ? 'accepted' : 'needed';
}
