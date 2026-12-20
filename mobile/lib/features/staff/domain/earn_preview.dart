import 'staff_models.dart';

/// Client-side mirror of the server's `evaluateEarn` for the amount-only limits.
///
/// The staff phone can only apply the limits that depend on the entered amount
/// and the coin rule: the minimum-purchase gate and the per-transaction cap.
/// The wallet-balance and daily limits depend on the customer's current balance
/// and today's total, so the server enforces them at earn time (see
/// backend/src/coin-engine/coin-math.ts). Campaign multipliers are also chosen
/// server-side, so this preview uses the rule's base multiplier as an estimate —
/// the server always decides the final coins.
class EarnPreview {
  const EarnPreview({required this.coins, this.belowMin = false, this.cappedBy});

  final int coins;

  /// True when the amount is under `minPurchaseEtb` (no coins would be awarded).
  final bool belowMin;

  /// Which limit reduced the estimate (currently only `maxCoinsPerTransaction`).
  final String? cappedBy;
}

/// Returns null when the amount or rule cannot produce an estimate yet.
EarnPreview? evaluateEarnPreview({
  required String amountEtb,
  required StaffCoinRule? rule,
}) {
  final amount = double.tryParse(amountEtb.trim());
  if (amount == null || amount <= 0 || rule == null) return null;

  final rate = double.tryParse(rule.etbPerCoin);
  final multiplier = double.tryParse(rule.bonusMultiplier);
  if (rate == null || rate <= 0 || multiplier == null || multiplier <= 0) return null;

  // (a) minimum purchase gate — checked on the raw amount, before any math.
  final min = rule.minPurchaseEtb == null ? null : double.tryParse(rule.minPurchaseEtb!);
  if (min != null && amount < min) {
    return const EarnPreview(coins: 0, belowMin: true);
  }

  // (b) base award: floor(amount / etb_per_coin * multiplier).
  var coins = (amount / rate * multiplier).floor();
  String? cappedBy;

  // (c) per-transaction cap.
  final maxCoins = rule.maxCoinsPerTransaction;
  if (maxCoins != null && coins > maxCoins) {
    coins = maxCoins;
    cappedBy = 'maxCoinsPerTransaction';
  }

  return EarnPreview(coins: coins, cappedBy: cappedBy);
}
