import { describe, expect, it } from 'vitest';
import { fromConnectedInbox } from '../src/shared/api/data';

describe('subscriptions from disconnected inboxes', () => {
  const connected = new Set(['inbox-a']);

  it('shows what a connected inbox found', () => {
    expect(fromConnectedInbox({ manual: false, accountIds: ['inbox-a'] }, connected)).toBe(true);
  });

  it('hides what only disconnected inboxes found', () => {
    expect(fromConnectedInbox({ manual: false, accountIds: ['inbox-b', 'inbox-c'] }, connected)).toBe(false);
  });

  it('keeps one still backed by a connected inbox when another inbox was disconnected', () => {
    expect(fromConnectedInbox({ manual: false, accountIds: ['inbox-b', 'inbox-a'] }, connected)).toBe(true);
  });

  it('always shows hand-added subscriptions', () => {
    expect(fromConnectedInbox({ manual: true, accountIds: [] }, connected)).toBe(true);
    expect(fromConnectedInbox({ manual: true, accountIds: [] }, new Set())).toBe(true);
  });

  it('hides a found subscription with no known inbox when none is connected', () => {
    expect(fromConnectedInbox({ manual: false, accountIds: [] }, new Set())).toBe(false);
  });
});
