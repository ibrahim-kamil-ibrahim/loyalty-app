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

/** Rejection codes the earn path can return (all map to HTTP 422). */
export type EarnRejectionCode =
  | 'EARN_BELOW_MIN_PURCHASE'
  | 'AMOUNT_TOO_SMALL'
  | 'EARN_WALLET_FULL'
  | 'DAILY_LIMIT_REACHED';

/** The optional limits of a coin rule. Null/undefined = no limit (legacy behavior). */
export type EarnLimits = {
  minPurchaseEtb?: string | null;
  maxCoinsPerTransaction?: number | null;
  maxWalletBalance?: number | null;
  /** Existing convention: 0 = no daily limit. */
  dailyLimitPerCustomer: number;
};

export type EarnEvaluation =
  | { ok: true; coins: number; cappedBy: string | null }
  | { ok: false; code: EarnRejectionCode };

/**
 * The single source of truth for how an EARN is computed and limited.
 *
 * Order (CLAUDE.md: caps run after the multiplier, before the ledger write):
 *
 *   a) amount < minPurchaseEtb            -> reject EARN_BELOW_MIN_PURCHASE
 *   b) coins = floor(amount / etbPerCoin * multiplier), <= 0 -> AMOUNT_TOO_SMALL
 *   c) cap at maxCoinsPerTransaction
 *   d) cap at remaining wallet room; room <= 0 -> reject EARN_WALLET_FULL
 *   e) cap at remaining daily limit; remaining <= 0 -> reject DAILY_LIMIT_REACHED
 *
 * `cappedBy` names the last cap that reduced the award (null = uncapped).
 * The caller supplies the wallet balance and today's earned coins only when the
 * matching limit is set, so a null limit never costs a DB read.
 */
export function evaluateEarn(args: {
  amountEtb: string;
  etbPerCoin: string;
  multiplier: string;
  limits: EarnLimits;
  /** Current wallet balance; read only when maxWalletBalance is set. */
  walletBalance?: number | null;
  /** Coins the client already earned today (Addis day); read only when dailyLimit > 0. */
  earnedToday?: number;
}): EarnEvaluation {
  const { amountEtb, etbPerCoin, multiplier, limits } = args;

  // (a) minimum purchase gate — checked on the raw amount, before any math.
  if (limits.minPurchaseEtb != null) {
    if (decimalToScaled(amountEtb, 2) < decimalToScaled(limits.minPurchaseEtb, 2)) {
      return { ok: false, code: 'EARN_BELOW_MIN_PURCHASE' };
    }
  }

  // (b) base award (rule rate x campaign multiplier).
  const base = computeEarnCoins(amountEtb, etbPerCoin, multiplier);
  if (base <= 0) return { ok: false, code: 'AMOUNT_TOO_SMALL' };

  let coins = base;
  let cappedBy: string | null = null;

  // (c) per-transaction cap.
  if (limits.maxCoinsPerTransaction != null && coins > limits.maxCoinsPerTransaction) {
    coins = limits.maxCoinsPerTransaction;
    cappedBy = 'maxCoinsPerTransaction';
  }

  // (d) wallet room: cap to what fits, reject only when nothing fits.
  if (limits.maxWalletBalance != null) {
    const room = limits.maxWalletBalance - (args.walletBalance ?? 0);
    if (room <= 0) return { ok: false, code: 'EARN_WALLET_FULL' };
    if (coins > room) {
      coins = room;
      cappedBy = 'maxWalletBalance';
    }
  }

  // (e) daily limit: existing behavior — cap, reject only when nothing remains.
  if (limits.dailyLimitPerCustomer > 0) {
    const remaining = limits.dailyLimitPerCustomer - (args.earnedToday ?? 0);
    if (remaining <= 0) return { ok: false, code: 'DAILY_LIMIT_REACHED' };
    if (coins > remaining) {
      coins = remaining;
      cappedBy = 'dailyLimit';
    }
  }

  return { ok: true, coins, cappedBy };
}
