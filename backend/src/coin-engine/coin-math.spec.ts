import { computeEarnCoins, decimalToScaled, evaluateEarn } from './coin-math.js';

describe('decimalToScaled', () => {
  it('parses whole and fractional decimals exactly', () => {
    expect(decimalToScaled('100.00', 2)).toBe(10_000n);
    expect(decimalToScaled('100', 2)).toBe(10_000n);
    expect(decimalToScaled('1.5', 2)).toBe(150n);
    expect(decimalToScaled('0.01', 2)).toBe(1n);
    expect(decimalToScaled('0', 2)).toBe(0n);
  });

  it('rejects more precision than the scale', () => {
    expect(() => decimalToScaled('1.234', 2)).toThrow(/decimal places/);
  });

  it('rejects negatives and garbage', () => {
    expect(() => decimalToScaled('-5', 2)).toThrow();
    expect(() => decimalToScaled('abc', 2)).toThrow();
    expect(() => decimalToScaled('', 2)).toThrow();
  });
});

describe('computeEarnCoins', () => {
  it('100 ETB = 1 coin', () => {
    expect(computeEarnCoins('2000', '100.00', '1.00')).toBe(20);
    expect(computeEarnCoins('100', '100.00', '1.00')).toBe(1);
  });

  it('floors fractions (never rounds up)', () => {
    expect(computeEarnCoins('99.99', '100.00', '1.00')).toBe(0);
    expect(computeEarnCoins('250', '100.00', '1.00')).toBe(2);
  });

  it('applies a campaign multiplier', () => {
    expect(computeEarnCoins('250', '100.00', '1.50')).toBe(3); // 3.75 -> 3
    expect(computeEarnCoins('500', '100.00', '1.50')).toBe(7); // 7.5 -> 7
  });

  it('is exact for awkward decimals (no float drift)', () => {
    // 0.3 / 0.1 = 2.999... in floats; scaled integers give exactly 3.
    expect(computeEarnCoins('0.30', '0.10', '1.00')).toBe(3);
  });

  it('refuses a zero or negative rate', () => {
    expect(() => computeEarnCoins('100', '0', '1')).toThrow();
    expect(() => computeEarnCoins('100', '100', '0')).toThrow();
  });
});

describe('evaluateEarn', () => {
  const base = { amountEtb: '2000', etbPerCoin: '100.00', multiplier: '1.00' };
  const noLimits = { dailyLimitPerCustomer: 0 };

  it('returns uncapped coins when every limit is null/absent', () => {
    expect(evaluateEarn({ ...base, limits: noLimits })).toEqual({
      ok: true,
      coins: 20,
      cappedBy: null,
    });
  });

  it('rejects below the minimum purchase before any math', () => {
    expect(
      evaluateEarn({
        ...base,
        amountEtb: '499.99',
        limits: { ...noLimits, minPurchaseEtb: '500.00' },
      }),
    ).toEqual({ ok: false, code: 'EARN_BELOW_MIN_PURCHASE' });
  });

  it('accepts an amount exactly at the minimum purchase', () => {
    expect(
      evaluateEarn({
        ...base,
        amountEtb: '500',
        limits: { ...noLimits, minPurchaseEtb: '500.00' },
      }),
    ).toEqual({ ok: true, coins: 5, cappedBy: null });
  });

  it('caps at maxCoinsPerTransaction and reports cappedBy', () => {
    expect(
      evaluateEarn({ ...base, limits: { ...noLimits, maxCoinsPerTransaction: 5 } }),
    ).toEqual({ ok: true, coins: 5, cappedBy: 'maxCoinsPerTransaction' });
  });

  it('does not cap when the award is already under maxCoinsPerTransaction', () => {
    expect(
      evaluateEarn({ ...base, limits: { ...noLimits, maxCoinsPerTransaction: 20 } }),
    ).toEqual({ ok: true, coins: 20, cappedBy: null });
  });

  it('rejects EARN_WALLET_FULL when there is no wallet room', () => {
    expect(
      evaluateEarn({
        ...base,
        limits: { ...noLimits, maxWalletBalance: 20 },
        walletBalance: 20,
      }),
    ).toEqual({ ok: false, code: 'EARN_WALLET_FULL' });
  });

  it('caps to the remaining wallet room', () => {
    expect(
      evaluateEarn({
        ...base,
        limits: { ...noLimits, maxWalletBalance: 25 },
        walletBalance: 20,
      }),
    ).toEqual({ ok: true, coins: 5, cappedBy: 'maxWalletBalance' });
  });

  it('caps at the daily limit and rejects when none remains', () => {
    expect(
      evaluateEarn({ ...base, limits: { dailyLimitPerCustomer: 100 }, earnedToday: 95 }),
    ).toEqual({ ok: true, coins: 5, cappedBy: 'dailyLimit' });
    expect(
      evaluateEarn({ ...base, limits: { dailyLimitPerCustomer: 100 }, earnedToday: 100 }),
    ).toEqual({ ok: false, code: 'DAILY_LIMIT_REACHED' });
  });

  it('applies caps after the multiplier and lets the last reducer win', () => {
    // 500 ETB x 1.50 = 7.5 -> 7 coins; wallet room 6; daily remaining 4 -> daily wins.
    expect(
      evaluateEarn({
        ...base,
        amountEtb: '500',
        multiplier: '1.50',
        limits: { maxCoinsPerTransaction: 10, maxWalletBalance: 6, dailyLimitPerCustomer: 100 },
        walletBalance: 0,
        earnedToday: 96,
      }),
    ).toEqual({ ok: true, coins: 4, cappedBy: 'dailyLimit' });
  });

  it('still rejects an amount too small to earn a coin', () => {
    expect(
      evaluateEarn({ ...base, amountEtb: '0.50', limits: { ...noLimits, maxCoinsPerTransaction: 5 } }),
    ).toEqual({ ok: false, code: 'AMOUNT_TOO_SMALL' });
  });
});
