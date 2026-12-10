import { computeEarnCoins, decimalToScaled } from './coin-math.js';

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
