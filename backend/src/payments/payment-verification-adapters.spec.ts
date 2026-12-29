import { describe, expect, it } from 'vitest';
import {
  PaymentVerificationRegistry,
  paymentVerificationRegistry,
} from './payment-verification-adapters.js';

describe('official payment verification adapters', () => {
  it('has no enabled or invented provider adapters by default', async () => {
    expect(paymentVerificationRegistry.list()).toEqual([]);
    const result = await paymentVerificationRegistry.verifyIfEnabled({
      providerId: 'cbe',
      transactionRef: 'FT123456',
      amountEtb: '500.00',
      transactionAt: new Date(),
    });
    expect(result).toBeNull();
  });

  it('keeps disabled adapters disabled', async () => {
    const registry = new PaymentVerificationRegistry();
    registry.register({
      providerId: 'cbe',
      enabled: false,
      verify: async () => ({ verified: true, source: 'should-not-run' }),
    });
    expect(registry.list()).toEqual([{ providerId: 'cbe', enabled: false }]);
    expect(
      await registry.verifyIfEnabled({
        providerId: 'CBE',
        transactionRef: 'FT123456',
        amountEtb: '500.00',
        transactionAt: new Date(),
      }),
    ).toBeNull();
  });
});
