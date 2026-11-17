import { supabase } from './supabase';

/**
 * Buying Pro on the Web App through Lemon Squeezy (merchant of record: it takes the payment, handles
 * tax and receipts). The checkout link is made by Trace's server (functions/lemonsqueezy-checkout),
 * which names the signed-in account itself; this page only sends the browser there. The account
 * becomes Pro when Lemon Squeezy's signed webhook reaches Trace, never because the buyer came back.
 *
 * Switched on by VITE_BILLING_PROVIDER=lemonsqueezy (no key is needed in the Web App).
 */

export function lemonSqueezyOn(): boolean {
  return (import.meta.env.VITE_BILLING_PROVIDER ?? '').trim() === 'lemonsqueezy';
}

/** Back from Lemon Squeezy's checkout (it returns to /plans?checkout=done). */
export function backFromCheckout(href: string): boolean {
  return new URL(href).searchParams.get('checkout') === 'done';
}

const MESSAGES: Record<string, string> = {
  already_paid: 'This account is already on Pro.',
  not_configured: 'Payments aren’t set up yet.',
  unauthorized: 'Sign in again, then try once more.',
};

/** Leaves for Lemon Squeezy's checkout on success; only returns on an error. */
export async function startCheckout(period: 'monthly' | 'yearly'): Promise<{ error: string }> {
  if (!supabase) return { error: 'Trace is not set up in this build.' };
  const { data, error } = await supabase.functions.invoke<{ url?: string }>('lemonsqueezy-checkout', {
    body: { period },
  });
  const url = data?.url;
  if (!error && url && url.startsWith('https://')) {
    window.location.assign(url);
    return new Promise(() => undefined);
  }
  let code = '';
  try {
    code = ((await (error as { context?: Response } | null)?.context?.json()) as { error?: string } | undefined)?.error ?? '';
  } catch {
    code = '';
  }
  return { error: MESSAGES[code] ?? 'The payment page couldn’t be opened. Try again in a moment.' };
}

/** Manage billing: a short-lived link to Lemon Squeezy's customer portal for this account only. */
export async function openLemonPortal(): Promise<{ error: string } | null> {
  if (!supabase) return { error: 'Trace is not set up in this build.' };
  const { data, error } = await supabase.functions.invoke<{ overview?: string }>('lemonsqueezy-portal', { body: {} });
  const url = data?.overview;
  if (error || !url || !url.startsWith('https://')) {
    return { error: 'Billing couldn’t be opened. Try again in a moment.' };
  }
  window.open(url, '_blank', 'noopener');
  return null;
}
