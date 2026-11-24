import { describe, expect, it } from 'vitest';
import { groupOf, stoppedReason } from '../src/list';
import { reasonText } from '../src/shared/components/ui';

// Rows the server stopped counting as running (migration 20261119160000) say why, and sit under
// Ended, not "To review". Rows with an unknown status and no reason stay in "To review".
const row = (status: string, reasons: string[], state: 'verified' | 'needs_review' | 'status_unknown' = 'status_unknown') => ({
  status,
  ended: status !== 'active' && status !== 'past_due',
  verification: { state, reasons, byUser: false },
});

describe('subscriptions the server stopped counting', () => {
  it('go under Ended with their reason', () => {
    expect(groupOf(row('unknown', ['status_unknown', 'renewal_not_seen']))).toBe('ended');
    expect(groupOf(row('unknown', ['status_unknown', 'payment_failed_too_long']))).toBe('ended');
    expect(stoppedReason(row('unknown', ['status_unknown', 'payment_failed_too_long']))).toBe('payment_failed_too_long');
  });

  it('a free trial that ended with no payment after it goes under Ended as "Trial ended" (20261124090000)', () => {
    expect(groupOf(row('unknown', ['status_unknown', 'trial_ended']))).toBe('ended');
    expect(stoppedReason(row('unknown', ['status_unknown', 'trial_ended']))).toBe('trial_ended');
    expect(reasonText(['status_unknown', 'trial_ended'])).toBe('Free trial ended, no payment after it');
  });

  it('an unknown status with no reason is still something to review', () => {
    expect(groupOf(row('unknown', ['status_unknown']))).toBe('unconfirmed');
    expect(stoppedReason(row('unknown', ['status_unknown']))).toBeNull();
  });

  it('running and verified rows are unchanged', () => {
    expect(groupOf(row('active', [], 'verified'))).toBe('active');
  });

  it('the specific reason replaces "not clear it’s still running"', () => {
    expect(reasonText(['status_unknown', 'renewal_not_seen'])).toBe('Renewal not seen in your emails');
    expect(reasonText(['status_unknown', 'payment_failed_too_long'])).toBe('Payments failed for three weeks');
    expect(reasonText(['status_unknown'])).toBe('Not clear it’s still running');
  });
});
