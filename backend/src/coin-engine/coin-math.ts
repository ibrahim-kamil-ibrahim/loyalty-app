/**
 * Exact money/coin arithmetic for the coin engine.
 *
 * Everything is computed in integer "scaled" units (BigInt) and only converted
 * to a JS number at the very end, so no float rounding can ever leak into a
 * balance (CLAUDE.md rule 7: never floats for money).
 */

/** Parse a non-negative decimal string into an integer scaled by 10^scale. */
export function decimalToScaled(value: string, scale: number): bigint {
  const text = value.trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new Error(`not a non-negative decimal: "${value}"`);

  const [, whole, fraction = ''] = match;
  if (fraction.length > scale) {
    throw new Error(`"${value}" has more than ${scale} decimal places`);
  }

  const padded = fraction.padEnd(scale, '0');
  return BigInt(whole) * 10n ** BigInt(scale) + BigInt(padded || '0');
}

/**
 * Coins for an EARN, matching CLAUDE.md rule 2:
 *
 *   coins = floor(amount_etb / etb_per_coin * multiplier)
 *
 * The multiplier is the active campaign value (or the coin rule's
 * `bonus_multiplier` when no campaign applies).
 */
export function computeEarnCoins(
  amountEtb: string,
  etbPerCoin: string,
  multiplier: string,
): number {
  const amountSantim = decimalToScaled(amountEtb, 2); // 1 ETB = 100 santim
  const perCoinSantim = decimalToScaled(etbPerCoin, 2);
  const multiplierHundredths = decimalToScaled(multiplier, 2);

  if (perCoinSantim <= 0n) throw new Error('etb_per_coin must be greater than zero');
  if (multiplierHundredths <= 0n) throw new Error('multiplier must be greater than zero');

  const coins = (amountSantim * multiplierHundredths) / (perCoinSantim * 100n);

  if (coins > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('coin amount out of range');
  return Number(coins);
}
