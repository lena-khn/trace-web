import { supabase } from './supabase';

/**
 * Buying Paid on the Web App through Paddle (merchant of record: Paddle takes the payment, handles
 * tax and receipts). This page only opens Paddle's checkout; the account becomes Paid when Paddle's
 * signed webhook reaches Trace (functions/paddle-webhook), never because the checkout says so here.
 *
 * Switched off until configured: without a client-side token (VITE_PADDLE_CLIENT_TOKEN) and the
 * Paddle price ids in plan_prices, no Buy now button is shown. VITE_PADDLE_ENV=sandbox uses Paddle's
 * test environment (test cards, no money).
 */

const token = (import.meta.env.VITE_PADDLE_CLIENT_TOKEN ?? '').trim();
const sandbox = (import.meta.env.VITE_PADDLE_ENV ?? '').trim() !== 'production';

/** Paddle.js from Paddle's CDN (developer.paddle.com: always load it from cdn.paddle.com). */
export const PADDLE_SCRIPT = 'https://cdn.paddle.com/paddle/v2/paddle.js';

export function paddleConfigured(): boolean {
  return token !== '';
}

/** Whether Buy now can be offered for this price: Paddle set up and the price linked to Paddle. */
export function canBuy(providerPriceId: string | null | undefined, onPaid: boolean): boolean {
  return paddleConfigured() && !onPaid && !!providerPriceId && providerPriceId.startsWith('pri_');
}

type PaddleEvent = { name?: string };
type PaddleJs = {
  Environment: { set: (env: 'sandbox') => void };
  Initialize: (options: { token: string; eventCallback?: (e: PaddleEvent) => void }) => void;
  Checkout: {
    open: (options: {
      items: { priceId: string; quantity: number }[];
      customer?: { email: string };
      customData?: Record<string, string>;
      settings?: { displayMode?: 'overlay'; theme?: 'dark' | 'light'; allowLogout?: boolean };
    }) => void;
  };
};

let loading: Promise<PaddleJs> | null = null;
let onEvent: ((e: PaddleEvent) => void) | null = null;

function loadPaddle(): Promise<PaddleJs> {
  loading ??= new Promise<PaddleJs>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = PADDLE_SCRIPT;
    script.async = true;
    script.onload = () => {
      const paddle = (window as unknown as { Paddle?: PaddleJs }).Paddle;
      if (!paddle) return reject(new Error('paddle_missing'));
      if (sandbox) paddle.Environment.set('sandbox');
      paddle.Initialize({ token, eventCallback: (e) => onEvent?.(e) });
      resolve(paddle);
    };
    script.onerror = () => reject(new Error('paddle_unreachable'));
    document.head.appendChild(script);
  }).catch((e: unknown) => {
    loading = null;
    throw e;
  });
  return loading;
}

export type CheckoutOutcome = 'completed' | 'closed';

/**
 * Opens Paddle's checkout for one price, for the signed-in Trace account (its id goes in custom
 * data, which the webhook uses to find the account). Resolves when the buyer finishes or closes it.
 */
export async function buyNow(priceId: string): Promise<CheckoutOutcome | { error: string }> {
  if (!paddleConfigured()) return { error: 'Payments aren’t set up yet.' };
  const { data } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  const user = data.user;
  if (!user) return { error: 'Sign in again, then try once more.' };
  let paddle: PaddleJs;
  try {
    paddle = await loadPaddle();
  } catch {
    return { error: 'The payment page couldn’t load. Check your connection and try again.' };
  }
  return new Promise((done) => {
    onEvent = (e) => {
      if (e.name === 'checkout.completed') done('completed');
      if (e.name === 'checkout.closed') done('closed');
    };
    paddle.Checkout.open({
      items: [{ priceId, quantity: 1 }],
      ...(user.email ? { customer: { email: user.email } } : {}),
      customData: { trace_user_id: user.id },
      settings: { displayMode: 'overlay', theme: 'dark', allowLogout: false },
    });
  });
}

/**
 * Manage billing: short-lived links to Paddle's customer portal (payment method, cancel, invoices),
 * made by the backend (functions/paddle-portal, which holds the private API key) for this account's
 * own Paddle customer only. The links are opened once and never stored.
 */
export async function openBillingPortal(): Promise<{ error: string } | null> {
  if (!supabase) return { error: 'Trace is not set up in this build.' };
  const { data, error } = await supabase.functions.invoke<{ overview?: string }>('paddle-portal', { body: {} });
  const url = data?.overview;
  if (error || !url || !url.startsWith('https://')) {
    return { error: 'Billing couldn’t be opened. Try again in a moment.' };
  }
  window.open(url, '_blank', 'noopener');
  return null;
}
