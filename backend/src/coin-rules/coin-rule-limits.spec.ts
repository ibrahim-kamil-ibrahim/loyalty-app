import { expectApiError } from '../common/testing/expect-api-error.js';
import type { CoinRule } from '../generated/prisma/client.js';
import { assertCoinLimitRelations } from './coin-rule-limits.js';
import { coinRuleLimitSnapshot } from './dto/coin-rule.response.js';

describe('assertCoinLimitRelations', () => {
  it('passes when the related limits are unset, equal, or consistent', () => {
    expect(() => assertCoinLimitRelations({})).not.toThrow();
    expect(() => assertCoinLimitRelations({ maxWalletBalance: 500 })).not.toThrow();
    expect(() => assertCoinLimitRelations({ redeemActivationCoins: 1000 })).not.toThrow();
    expect(() =>
      assertCoinLimitRelations({
        maxCoinsPerTransaction: 100,
        maxWalletBalance: 500,
        redeemActivationCoins: 400,
      }),
    ).not.toThrow();
    // Equal values are allowed on both relationships.
    expect(() =>
      assertCoinLimitRelations({ maxWalletBalance: 500, redeemActivationCoins: 500 }),
    ).not.toThrow();
    expect(() =>
      assertCoinLimitRelations({ maxCoinsPerTransaction: 500, maxWalletBalance: 500 }),
    ).not.toThrow();
  });

  it('skips a comparison when one side is null', () => {
    expect(() =>
      assertCoinLimitRelations({ maxCoinsPerTransaction: 600, maxWalletBalance: null }),
    ).not.toThrow();
    expect(() =>
      assertCoinLimitRelations({ maxWalletBalance: 500, redeemActivationCoins: null }),
    ).not.toThrow();
  });

  it('rejects maxWalletBalance below redeemActivationCoins', async () => {
    await expectApiError(
      () => assertCoinLimitRelations({ maxWalletBalance: 500, redeemActivationCoins: 1000 }),
      422,
      'INVALID_COIN_LIMIT',
    );
  });

  it('rejects maxCoinsPerTransaction above maxWalletBalance', async () => {
    await expectApiError(
      () => assertCoinLimitRelations({ maxCoinsPerTransaction: 600, maxWalletBalance: 500 }),
      422,
      'INVALID_COIN_LIMIT',
    );
  });
});

describe('coinRuleLimitSnapshot', () => {
  const base = {
    etbPerCoin: { toString: () => '100.00' },
    bonusMultiplier: { toString: () => '1.00' },
    coinExpiryDays: 0,
    dailyLimitPerCustomer: 0,
    minPurchaseEtb: null,
    maxCoinsPerTransaction: null,
    maxWalletBalance: null,
    redeemActivationCoins: 1000,
  } as unknown as CoinRule;

  it('captures redeemActivationCoins alongside the other numeric settings', () => {
    const snapshot = coinRuleLimitSnapshot(base);
    expect(snapshot.redeemActivationCoins).toBe(1000);
    expect(snapshot.etbPerCoin).toBe('100.00');
    expect(snapshot.maxWalletBalance).toBeNull();
  });

  it('reports redeemActivationCoins as null when unset', () => {
    const snapshot = coinRuleLimitSnapshot({
      ...base,
      redeemActivationCoins: null,
    } as unknown as CoinRule);
    expect(snapshot.redeemActivationCoins).toBeNull();
  });
});
