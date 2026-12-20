import { apiError } from '../common/api-error.js';

/** The interrelated optional coin-rule limits (null/undefined = not set). */
export type CoinLimitRelations = {
  maxCoinsPerTransaction?: number | null;
  maxWalletBalance?: number | null;
  redeemActivationCoins?: number | null;
};

/**
 * Cross-field consistency for the optional coin limits. This is validation
 * only — it does not compute or enforce earning (that is `evaluateEarn` in
 * coin-math.ts, which stays the single source of truth for earn maths).
 *
 *  - `maxWalletBalance` must be >= `redeemActivationCoins`: a wallet can never
 *    be asked to redeem more coins than it is allowed to hold.
 *  - `maxCoinsPerTransaction` must be <= `maxWalletBalance`: a single earn can
 *    never be larger than the whole wallet may hold.
 *
 * Throws a stable `INVALID_COIN_LIMIT` error so clients can localise the reason.
 */
export function assertCoinLimitRelations(limits: CoinLimitRelations): void {
  const { maxCoinsPerTransaction, maxWalletBalance, redeemActivationCoins } = limits;

  if (
    maxWalletBalance != null &&
    redeemActivationCoins != null &&
    maxWalletBalance < redeemActivationCoins
  ) {
    throw apiError(
      422,
      'INVALID_COIN_LIMIT',
      'maxWalletBalance must be greater than or equal to redeemActivationCoins.',
    );
  }

  if (
    maxCoinsPerTransaction != null &&
    maxWalletBalance != null &&
    maxCoinsPerTransaction > maxWalletBalance
  ) {
    throw apiError(
      422,
      'INVALID_COIN_LIMIT',
      'maxCoinsPerTransaction must be less than or equal to maxWalletBalance.',
    );
  }
}
