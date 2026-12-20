import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/features/staff/domain/earn_preview.dart';
import 'package:loyalty/features/staff/domain/staff_models.dart';

StaffCoinRule rule({
  String etbPerCoin = '100.00',
  String bonusMultiplier = '1.00',
  String? minPurchaseEtb,
  int? maxCoinsPerTransaction,
  int? maxWalletBalance,
}) =>
    StaffCoinRule(
      etbPerCoin: etbPerCoin,
      bonusMultiplier: bonusMultiplier,
      coinExpiryDays: 0,
      dailyLimitPerCustomer: 0,
      active: true,
      minPurchaseEtb: minPurchaseEtb,
      maxCoinsPerTransaction: maxCoinsPerTransaction,
      maxWalletBalance: maxWalletBalance,
    );

void main() {
  group('evaluateEarnPreview', () {
    test('returns null without a rule or a valid amount', () {
      expect(evaluateEarnPreview(amountEtb: '100', rule: null), isNull);
      expect(evaluateEarnPreview(amountEtb: '', rule: rule()), isNull);
      expect(evaluateEarnPreview(amountEtb: '0', rule: rule()), isNull);
      expect(evaluateEarnPreview(amountEtb: 'abc', rule: rule()), isNull);
    });

    test('null limits = unchanged estimate', () {
      final preview = evaluateEarnPreview(amountEtb: '2000', rule: rule());
      expect(preview, isNotNull);
      expect(preview!.coins, 20);
      expect(preview.belowMin, isFalse);
      expect(preview.cappedBy, isNull);
    });

    test('flags an amount below the minimum purchase', () {
      final preview = evaluateEarnPreview(
        amountEtb: '499.99',
        rule: rule(minPurchaseEtb: '500.00'),
      );
      expect(preview!.belowMin, isTrue);
      expect(preview.coins, 0);
    });

    test('allows an amount exactly at the minimum purchase', () {
      final preview = evaluateEarnPreview(
        amountEtb: '500',
        rule: rule(minPurchaseEtb: '500.00'),
      );
      expect(preview!.belowMin, isFalse);
      expect(preview.coins, 5);
    });

    test('caps at maxCoinsPerTransaction and reports cappedBy', () {
      final preview = evaluateEarnPreview(
        amountEtb: '2000',
        rule: rule(maxCoinsPerTransaction: 5),
      );
      expect(preview!.coins, 5);
      expect(preview.cappedBy, 'maxCoinsPerTransaction');
    });

    test('does not cap when the award is under maxCoinsPerTransaction', () {
      final preview = evaluateEarnPreview(
        amountEtb: '2000',
        rule: rule(maxCoinsPerTransaction: 20),
      );
      expect(preview!.coins, 20);
      expect(preview.cappedBy, isNull);
    });

    test('applies the base multiplier, then the cap', () {
      // 500 / 100 * 1.50 = 7.5 -> 7, capped to 5.
      final preview = evaluateEarnPreview(
        amountEtb: '500',
        rule: rule(bonusMultiplier: '1.50', maxCoinsPerTransaction: 5),
      );
      expect(preview!.coins, 5);
      expect(preview.cappedBy, 'maxCoinsPerTransaction');
    });

    test('leaves the wallet/daily limits to the server (no customer state)', () {
      // The estimate cannot know the customer's balance or today's total, so it
      // must not pretend to apply those caps.
      final preview = evaluateEarnPreview(
        amountEtb: '2000',
        rule: rule(maxWalletBalance: 3),
      );
      expect(preview!.coins, 20);
      expect(preview.cappedBy, isNull);
    });
  });
}
