import { describe, expect, it } from 'vitest';
import {
  billingLine,
  fallbackLabel,
  gmailComposeUrl,
  primaryAction,
  safeUrl,
  savingText,
  toAttempt,
  toCancelPlan,
} from '../src/cancelPlan';

// Shapes as get_cancel_plan returns them (supabase/migrations/20261117090000_one_click_cancel.sql).
const netflix = {
  subscription_id: 's1',
  guide_key: 'netflix',
  name: 'Netflix',
  billed_via: 'direct',
  billing_evidence: [],
  best: {
    method: 'web_cancel_url',
    url: 'https://www.netflix.com/cancelplan',
    url_is_direct: true,
    official: true,
    assisted: false,
    steps: ['Open netflix.com/cancelplan while signed in.', 'Select Finish Cancellation.'],
    retention_offer_expected: false,
  },
  fallbacks: [
    { method: 'help_article', url: 'https://help.netflix.com/en/node/407', official: true },
    { method: 'search', url: 'https://www.google.com/search?q=netflix+cancel+subscription', official: true },
  ],
  notes: ['No cancel option = a partner bills you (Apple, phone/TV provider).'],
  verified_at: '2026-11-16',
  in_app: null,
  automation_paused: false,
  annual_saving: { amount: 191.88, currency: 'USD' },
};

describe('get_cancel_plan on the web', () => {
  it('reads the official plan', () => {
    const plan = toCancelPlan(netflix)!;
    expect(plan.best.method).toBe('web_cancel_url');
    expect(plan.best.url).toBe('https://www.netflix.com/cancelplan');
    expect(plan.best.steps).toHaveLength(2);
    expect(plan.annualSaving).toEqual({ amount: 191.88, currency: 'USD' });
    expect(plan.verifiedAt).toBe('2026-11-16');
  });

  it('a search is never official, whatever the row says', () => {
    const plan = toCancelPlan(netflix)!;
    expect(plan.fallbacks.find((f) => f.method === 'search')?.official).toBe(false);
    expect(fallbackLabel(plan.fallbacks[1]!, 'Netflix')).toContain('not official');
  });

  it('drops anything that is not https or mailto', () => {
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('http://www.netflix.com/cancelplan')).toBeNull();
    expect(safeUrl('mailto:cancel@example.com')).toBe('mailto:cancel@example.com');
    const plan = toCancelPlan({ ...netflix, best: { ...netflix.best, url: 'javascript:void(0)' } })!;
    expect(plan.best.url).toBeNull();
    // No usable target: the official steps, never a guessed page.
    expect(primaryAction(plan.best, 'Netflix', null).kind).toBe('steps');
  });

  it('no saving without a real currency (never assume USD)', () => {
    expect(toCancelPlan({ ...netflix, annual_saving: { amount: 10, currency: null } })!.annualSaving).toBeNull();
    expect(toCancelPlan({ ...netflix, annual_saving: null })!.annualSaving).toBeNull();
  });

  it('nothing for another user’s subscription (the RPC returns null)', () => {
    expect(toCancelPlan(null)).toBeNull();
  });

  it('unknown methods are ignored', () => {
    expect(toCancelPlan({ ...netflix, best: { method: 'magic' } })).toBeNull();
  });
});

describe('automatic cancel through the extension', () => {
  it('offered only when the plan says assisted, on the merchant’s own page', () => {
    expect(toCancelPlan(netflix)!.best.assisted).toBe(false);
    expect(toCancelPlan({ ...netflix, best: { ...netflix.best, assisted: true } })!.best.assisted).toBe(true);
  });

  it('never for a store-billed subscription or a page without an address', () => {
    const store = toCancelPlan({
      ...netflix,
      billed_via: 'apple',
      best: { method: 'store_deeplink', url: 'https://apps.apple.com/account/subscriptions', assisted: true, official: true },
    })!;
    expect(store.best.assisted).toBe(false);
    expect(toCancelPlan({ ...netflix, best: { ...netflix.best, url: null, assisted: true } })!.best.assisted).toBe(false);
  });
});

describe('one tap', () => {
  it('a direct page opens with the url_opened event', () => {
    const a = primaryAction(toCancelPlan(netflix)!.best, 'Netflix', null);
    expect(a).toEqual({ kind: 'open', url: 'https://www.netflix.com/cancelplan', event: 'url_opened', label: 'Cancel Netflix' });
  });

  it('a help article is labelled as steps, not as cancelling', () => {
    const a = primaryAction({ method: 'web_cancel_url', url: 'https://help.example.com/x', email: null, urlIsDirect: false }, 'Audible', null);
    expect(a.kind === 'open' && a.label).toBe('Open Audible’s cancellation steps');
  });

  it('store-billed goes to the store', () => {
    const plan = toCancelPlan({
      ...netflix,
      billed_via: 'apple',
      best: { method: 'store_deeplink', url: 'https://apps.apple.com/account/subscriptions', url_is_direct: true, official: true, steps: [] },
    })!;
    expect(billingLine(plan)).toContain('Billed by Apple');
    const a = primaryAction(plan.best, 'Netflix', null);
    expect(a.kind === 'open' && a.event).toBe('store_opened');
  });

  it('email cancel only opens a draft the user sends', () => {
    const a = primaryAction({ method: 'email_cancel', url: 'mailto:x@y.com', email: 'cancel@example.com', urlIsDirect: false }, 'Acme', 'me@gmail.com');
    expect(a.kind).toBe('open');
    if (a.kind !== 'open') return;
    expect(a.event).toBe('mail_draft_opened');
    const u = new URL(a.url);
    expect(u.origin).toBe('https://mail.google.com');
    expect(u.searchParams.get('view')).toBe('cm');
    expect(u.searchParams.get('to')).toBe('cancel@example.com');
    expect(u.searchParams.get('authuser')).toBe('me@gmail.com');
  });

  it('phone, in-app-only and in-app automated show the steps on the web', () => {
    for (const method of ['phone_chat', 'in_app_only', 'in_app_automated'] as const) {
      expect(primaryAction({ method, url: null, email: null, urlIsDirect: false }, 'X', null).kind).toBe('steps');
    }
  });

  it('gmail compose url escapes its fields', () => {
    const u = new URL(gmailComposeUrl('a@b.com', 'Cancel & stop', 'Hi\nthere', null));
    expect(u.searchParams.get('su')).toBe('Cancel & stop');
    expect(u.searchParams.get('body')).toBe('Hi\nthere');
    expect(u.searchParams.has('authuser')).toBe(false);
  });
});

describe('attempt state and the saving', () => {
  const row = (over: Record<string, unknown>) => ({
    id: 'op1',
    cancellation_status: 'initiated',
    last_error_code: null,
    opened_at: null,
    annual_saving: 191.88,
    annual_saving_currency: 'USD',
    ...over,
  });

  it('follows cancel_attempt_state', () => {
    expect(toAttempt(row({}))!.state).toBe('started');
    expect(toAttempt(row({ opened_at: '2026-11-17T10:00:00Z' }))!.state).toBe('opened');
    expect(toAttempt(row({ cancellation_status: 'verification_pending' }))!.state).toBe('awaiting_confirmation');
    expect(toAttempt(row({ cancellation_status: 'failed', last_error_code: 'abandoned' }))!.state).toBe('abandoned');
    expect(toAttempt(row({ cancellation_status: 'failed', last_error_code: 'charged_after_request' }))!.state).toBe('failed');
    expect(toAttempt(null)).toBeNull();
  });

  it('a saving exists only once the provider confirmed', () => {
    for (const status of ['initiated', 'submitted', 'pending', 'verification_pending', 'failed', 'action_required']) {
      expect(toAttempt(row({ cancellation_status: status }))!.saving).toBeNull();
    }
    expect(toAttempt(row({ cancellation_status: 'confirmed' }))!.saving).toEqual({ amount: 191.88, currency: 'USD' });
    expect(toAttempt(row({ cancellation_status: 'access_ending' }))!.state).toBe('confirmed');
  });

  it('shows the saving in the display currency when it converts', () => {
    const rates = { perUsd: { USD: 1, PKR: 280 }, rateDate: '2026-11-17' };
    expect(savingText({ amount: 120, currency: 'USD' }, 'PKR', rates)).toMatch(/33,600/);
    // No rate: the original currency, never a made-up conversion.
    expect(savingText({ amount: 120, currency: 'USD' }, 'EUR', rates)).toMatch(/120/);
    expect(savingText({ amount: 120, currency: 'USD' }, 'EUR', rates)).toMatch(/conversion to EUR unavailable/);
  });
});
