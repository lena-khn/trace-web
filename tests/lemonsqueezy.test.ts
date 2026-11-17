import { describe, expect, it } from 'vitest';
import { backFromCheckout } from '../src/lemonsqueezy';

describe('Lemon Squeezy return', () => {
  it('recognises only the checkout return address', () => {
    expect(backFromCheckout('https://tracemoney.app/plans?checkout=done')).toBe(true);
    expect(backFromCheckout('https://tracemoney.app/plans')).toBe(false);
    expect(backFromCheckout('https://tracemoney.app/plans?checkout=other')).toBe(false);
  });
});
