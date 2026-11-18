// @vitest-environment jsdom
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* The dashboard's loading states, with every backend call replaced: never a blank page. */

const session = { user: { id: 'user-1', email: 'me@example.com', user_metadata: { full_name: 'Sam Lee' } } };
const api = vi.hoisted(() => ({
  getSession: vi.fn(),
  fetchAccounts: vi.fn(),
  fetchAlerts: vi.fn(),
  fetchAllSubscriptions: vi.fn(),
  fetchActivity: vi.fn(),
}));

vi.mock('../src/shared/lib/config', () => ({
  isConfigured: true,
  supabaseUrl: 'https://abcd.supabase.co',
  supabaseAnonKey: 'anon',
}));
vi.mock('../src/supabase', () => {
  const channel = { on: () => channel, subscribe: () => channel };
  return {
    MISSING_FUNCTION: 'PGRST202',
    supabase: {
      auth: {
        getSession: api.getSession,
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
        signOut: async () => ({ error: null }),
      },
      channel: () => channel,
      removeChannel: async () => undefined,
      rpc: async () => ({ data: null, error: null }),
    },
  };
});
vi.mock('../src/shared/api/data', async (original) => ({
  ...(await original<typeof import('../src/shared/api/data')>()),
  fetchAccounts: api.fetchAccounts,
  fetchSpending: async () => null,
  fetchSubscriptionSources: async () => new Map(),
  fetchRates: async () => null,
  fetchSavings: async () => null,
  fetchPriceIncreases: async () => [],
}));
vi.mock('../src/currency', async (original) => ({
  ...(await original<typeof import('../src/currency')>()),
  fetchDisplayCurrency: async () => 'USD',
  ratesNeedRefresh: () => false,
  refreshRates: async () => false,
}));
vi.mock('../src/shared/api/cancellation', async (original) => ({
  ...(await original<typeof import('../src/shared/api/cancellation')>()),
  fetchCardRoutes: async () => ({}),
  fetchAwaitingProof: async () => [],
}));
vi.mock('../src/shared/api/trials', async (original) => ({
  ...(await original<typeof import('../src/shared/api/trials')>()),
  fetchActiveTrials: async () => [],
}));
vi.mock('../src/data', async (original) => ({
  ...(await original<typeof import('../src/data')>()),
  fetchAllSubscriptions: api.fetchAllSubscriptions,
  fetchMyPlan: async () => null,
}));
vi.mock('../src/freemium', async (original) => ({
  ...(await original<typeof import('../src/freemium')>()),
  fetchTrialsGate: async () => null,
  fetchUpcomingGate: async () => null,
}));
vi.mock('../src/alerts', async (original) => ({
  ...(await original<typeof import('../src/alerts')>()),
  fetchAlerts: api.fetchAlerts,
}));
vi.mock('../src/payments', async (original) => ({
  ...(await original<typeof import('../src/payments')>()),
  fetchActivity: api.fetchActivity,
  fetchBankCharges: async () => [],
}));
vi.mock('../src/extension', async (original) => ({
  ...(await original<typeof import('../src/extension')>()),
  extensionUser: async () => null,
}));
vi.mock('../src/loadTiming', async (original) => ({
  ...(await original<typeof import('../src/loadTiming')>()),
  trackLoad: vi.fn(),
  watchPageErrors: () => undefined,
}));

const { useDashboard, SESSION_TIMEOUT_MS, PART_TIMEOUT_MS, ESSENTIAL_RETRY_MS, ESSENTIAL_TIMEOUT_MS } = await import(
  '../src/useDashboard'
);
const { usableCopy, writeDashboardCopy, readDashboardCopy, clearDashboardCopies, savedSessionUser } = await import(
  '../src/loadCache'
);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Result = ReturnType<typeof useDashboard>;
let root: Root | null = null;
function mountHook(): { current: () => Result } {
  let latest: Result | null = null;
  function Probe() {
    latest = useDashboard();
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => root!.render(createElement(Probe)));
  return { current: () => latest! };
}
const flush = () => act(async () => {
  await vi.advanceTimersByTimeAsync(0);
});

const inbox = { id: 'inbox-1', email: 'me@example.com', status: 'active', scanning: false };
const never = () => new Promise<never>(() => undefined);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  api.getSession.mockResolvedValue({ data: { session } });
  api.fetchAccounts.mockResolvedValue([inbox]);
  api.fetchAlerts.mockResolvedValue([]);
  api.fetchAllSubscriptions.mockResolvedValue([]);
  api.fetchActivity.mockResolvedValue([]);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('dashboard loading', () => {
  it('a session read that never finishes ends in Try again, not a blank page', async () => {
    api.getSession.mockImplementation(never);
    const hook = mountHook();
    expect(hook.current().state.kind).toBe('loading');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_TIMEOUT_MS + 10);
    });
    expect(hook.current().state).toMatchObject({ kind: 'error', user: null });
  });

  it('shows the saved copy at once, before the session check and the fresh load finish', async () => {
    localStorage.setItem('sb-abcd-auth-token', JSON.stringify({ refresh_token: 'r', user: session.user }));
    writeDashboardCopy('user-1', { at: new Date().toISOString(), accounts: [inbox], subscriptions: [], currency: 'EUR' });
    api.getSession.mockImplementation(never);
    api.fetchAccounts.mockImplementation(never);
    const hook = mountHook();
    const state = hook.current().state;
    expect(state.kind).toBe('ready');
    expect(state.kind === 'ready' && state.data.currency).toBe('EUR');
  });

  it('one part failing still shows the page, naming what did not load', async () => {
    api.fetchAlerts.mockRejectedValue(new Error('alerts: 500 boom'));
    const hook = mountHook();
    await flush();
    const state = hook.current().state;
    expect(state.kind).toBe('ready');
    expect(state.kind === 'ready' && state.data.failed).toEqual(['alerts']);
    expect(state.kind === 'ready' && state.stale).toBeNull();
  });

  it('a part that never answers is given up on, and the page shows', async () => {
    api.fetchAlerts.mockImplementation(never);
    const hook = mountHook();
    await flush();
    expect(hook.current().state.kind).toBe('loading');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PART_TIMEOUT_MS + 10);
    });
    const state = hook.current().state;
    expect(state.kind === 'ready' && state.data.failed).toEqual(['alerts']);
  });

  it('the inbox list failing once right after sign-in is tried again on its own, and the page shows', async () => {
    api.fetchAccounts.mockRejectedValueOnce(new Error('accounts: 500'));
    const hook = mountHook();
    await flush();
    expect(hook.current().state.kind).toBe('loading');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ESSENTIAL_RETRY_MS[0]! + 10);
    });
    expect(hook.current().state.kind).toBe('ready');
    expect(api.fetchAccounts).toHaveBeenCalledTimes(2);
  });

  it('the inbox list still failing after every try shows Try again, and Try again recovers', async () => {
    api.fetchAccounts.mockRejectedValue(new Error('accounts: 500'));
    const hook = mountHook();
    await flush();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ESSENTIAL_RETRY_MS.reduce((a, b) => a + b, 0) + 10);
    });
    expect(api.fetchAccounts).toHaveBeenCalledTimes(ESSENTIAL_RETRY_MS.length + 1);
    expect(hook.current().state).toMatchObject({ kind: 'error', user: { email: 'me@example.com' } });
    api.fetchAccounts.mockResolvedValue([inbox]);
    act(() => hook.current().actions.retry());
    await flush();
    expect(hook.current().state.kind).toBe('ready');
  });

  it('an inbox list that never answers is given up on and tried again', async () => {
    api.fetchAccounts.mockImplementationOnce(never);
    const hook = mountHook();
    await flush();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ESSENTIAL_TIMEOUT_MS + ESSENTIAL_RETRY_MS[0]! + 10);
    });
    expect(hook.current().state.kind).toBe('ready');
  });

  it('a failed refresh keeps the figures on screen and says they are not current', async () => {
    const hook = mountHook();
    await flush();
    api.fetchAccounts.mockRejectedValue(new Error('accounts: 503'));
    act(() => hook.current().actions.retry());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ESSENTIAL_RETRY_MS.reduce((a, b) => a + b, 0) + 10);
    });
    const state = hook.current().state;
    expect(state.kind === 'ready' && state.stale).toBe('failed');
  });

  it('a session check that stalls behind the saved account ends in Try again, not an endless skeleton', async () => {
    localStorage.setItem('sb-abcd-auth-token', JSON.stringify({ refresh_token: 'r', user: session.user }));
    api.getSession.mockImplementation(never);
    api.fetchAccounts.mockImplementation(never);
    const hook = mountHook();
    expect(hook.current().state.kind).toBe('loading');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_TIMEOUT_MS + 10);
    });
    expect(hook.current().state).toMatchObject({ kind: 'error', user: { email: 'me@example.com' } });
  });

  it('a confirmed sign-in moves the start address to /overview without a new history entry', async () => {
    window.history.replaceState(null, '', '/');
    const before = window.history.length;
    mountHook();
    await flush();
    expect(window.location.pathname).toBe('/overview');
    expect(window.history.length).toBe(before);
  });

  it('a page opened on purpose stays where it is after sign-in', async () => {
    window.history.replaceState(null, '', '/plans');
    mountHook();
    await flush();
    expect(window.location.pathname).toBe('/plans');
  });

  it('signed out stays on the start address', async () => {
    window.history.replaceState(null, '', '/');
    api.getSession.mockResolvedValue({ data: { session: null } });
    mountHook();
    await flush();
    expect(window.location.pathname).toBe('/');
  });

  it('the page shows before the slow payment activity arrives, and the activity fills in after', async () => {
    let answer: (v: unknown[]) => void = () => undefined;
    api.fetchActivity.mockImplementation(() => new Promise((done) => (answer = done)));
    const hook = mountHook();
    await flush();
    const first = hook.current().state;
    expect(first.kind).toBe('ready');
    expect(first.kind === 'ready' && first.data.activityLoading).toBe(true);
    expect(readDashboardCopy('user-1')).toBeNull();
    await act(async () => {
      answer([]);
      await vi.advanceTimersByTimeAsync(0);
    });
    const after = hook.current().state;
    expect(after.kind === 'ready' && after.data.activity).toEqual([]);
    expect(after.kind === 'ready' && after.data.activityLoading).toBe(false);
    expect(readDashboardCopy('user-1')).not.toBeNull();
  });

  it('several reload signals at once make one load, not several', async () => {
    mountHook();
    await flush();
    expect(api.fetchAccounts).toHaveBeenCalledTimes(1);
    api.fetchAccounts.mockImplementation(never);
    act(() => {
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('online'));
    });
    expect(api.fetchAccounts).toHaveBeenCalledTimes(2);
  });

  it('coming back to the tab right after a load does not load again', async () => {
    mountHook();
    await flush();
    expect(api.fetchAccounts).toHaveBeenCalledTimes(1);
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    await flush();
    expect(api.fetchAccounts).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    await flush();
    expect(api.fetchAccounts).toHaveBeenCalledTimes(2);
  });

  it('a full load is saved for the next visit; sign-out removes it', async () => {
    const hook = mountHook();
    await flush();
    expect(readDashboardCopy('user-1')).not.toBeNull();
    act(() => hook.current().actions.signOut());
    expect(readDashboardCopy('user-1')).toBeNull();
  });

  it('a load with a failed part is not saved as the next visit’s copy', async () => {
    api.fetchAlerts.mockRejectedValue(new Error('alerts: 500'));
    mountHook();
    await flush();
    expect(readDashboardCopy('user-1')).toBeNull();
  });
});

describe('saved copy', () => {
  const copy = (at: string) => JSON.stringify({ v: 1, data: { at, accounts: [], subscriptions: [] } });
  it('accepts a recent copy of the current shape only', () => {
    const now = Date.parse('2026-11-18T12:00:00Z');
    expect(usableCopy(copy('2026-11-18T11:00:00Z'), now)).not.toBeNull();
    expect(usableCopy(copy('2026-11-01T11:00:00Z'), now)).toBeNull();
    expect(usableCopy(JSON.stringify({ v: 0, data: { at: '2026-11-18T11:00:00Z', accounts: [], subscriptions: [] } }), now)).toBeNull();
    expect(usableCopy('not json', now)).toBeNull();
    expect(usableCopy(null, now)).toBeNull();
  });
  it('the saved session gives the account only with a refresh token, and never on a sign-in return', () => {
    localStorage.setItem('sb-abcd-auth-token', JSON.stringify({ refresh_token: 'r', user: session.user }));
    expect(savedSessionUser('https://tracemoney.app/overview')).toEqual({
      id: 'user-1',
      user: { email: 'me@example.com', name: 'Sam' },
    });
    expect(savedSessionUser('https://tracemoney.app/?code=abc')).toBeNull();
    localStorage.setItem('sb-abcd-auth-token', JSON.stringify({ user: session.user }));
    expect(savedSessionUser('https://tracemoney.app/overview')).toBeNull();
    clearDashboardCopies();
  });
});
