import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/features/owner/domain/payment_fingerprint.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';

void main() {
  group('payment SMS fingerprint', () {
    test('is a deterministic 64-char SHA-256 hash of sender + normalized body', () {
      const body = 'Dear Customer, your account has been credited with '
          'ETB 1,000.00 from Abebe Kebede on 2026-12-29 10:28:00.';
      final first = buildPaymentSmsFingerprint(senderId: 'CBE', body: body);
      final second = buildPaymentSmsFingerprint(
        senderId: ' cbe ',
        body: '  Dear   Customer, your account has been credited with\r\n'
            'ETB 1,000.00 from Abebe Kebede on 2026-12-29 10:28:00.  ',
      );
      expect(first, hasLength(64));
      expect(RegExp(r'^[a-f0-9]{64}$').hasMatch(first), isTrue);
      expect(second, first);
      expect(first, isNot(contains('credited')));
    });

    test('changes when sender or normalized body changes', () {
      const body = 'credited ETB 500.00 from Abebe Kebede on 2026-12-29 10:28:00';
      final base = buildPaymentSmsFingerprint(senderId: 'CBE', body: body);
      expect(buildPaymentSmsFingerprint(senderId: 'Telebirr', body: body), isNot(base));
      expect(
        buildPaymentSmsFingerprint(senderId: 'CBE', body: '$body balance 100.00'),
        isNot(base),
      );
    });
  });

  group('SMS distinctiveness', () {
    test('accepts a timestamp or balance', () {
      expect(
        smsHasDistinctiveValue(
          'Your account has been credited with ETB 500.00 on 2026-12-29 10:28:00.',
        ),
        isTrue,
      );
      expect(
        smsHasDistinctiveValue(
          'Your account has been credited with ETB 500.00 on 29/12/2026 10:28.',
        ),
        isTrue,
      );
      expect(
        smsHasDistinctiveValue(
          'Your account has been credited with ETB 500.00. Your current balance is ETB 5,000.00.',
        ),
        isTrue,
      );
    });

    test('accepts another long unique numeric code but not masked accounts', () {
      expect(
        smsHasDistinctiveValue('You have received ETB 500.00. Voucher 123456789012.'),
        isTrue,
      );
      expect(
        smsHasDistinctiveValue(
          'Your account 1*******2276 has been credited with ETB 500.00 from Abebe Kebede.',
        ),
        isFalse,
      );
    });

    test('rejects SMS with no timestamp, balance or unique value', () {
      expect(
        smsHasDistinctiveValue('You have received ETB 500.00 from Abebe Kebede.'),
        isFalse,
      );
      expect(
        smsHasDistinctiveValue(
          'Your account has been credited with ETB 500.00 from Abebe Kebede.',
        ),
        isFalse,
      );
      expect(smsHasDistinctiveValue(''), isFalse);
    });
  });

  group('payment model learned-name fields', () {
    PaymentItem item(Map<String, dynamic> extra) => PaymentItem.fromJson({
          'id': 'p1',
          'businessId': 'b1',
          'providerId': 'cbe',
          'providerName': 'Commercial Bank of Ethiopia',
          'senderId': 'CBE',
          'amountEtb': '500.00',
          'transactionAt': '2026-12-29T07:31:00.000Z',
          'receivedAt': '2026-12-29T07:31:00.000Z',
          'status': 'REWARDED',
          'verificationStatus': 'VERIFIED',
          'matchStatus': 'LEARNED_NAME',
          'rewardStatus': 'REWARDED',
          'coinsAwarded': 5,
          'createdAt': '2026-12-29T07:31:00.000Z',
          'updatedAt': '2026-12-29T07:31:00.000Z',
          ...extra,
        });

    test('exposes auto-matched-by-name and alias id', () {
      final parsed = item({
        'autoMatchedByName': true,
        'payerAliasId': 'alias-1',
      });
      expect(parsed.autoMatchedByName, isTrue);
      expect(parsed.payerAliasId, 'alias-1');
      expect(parsed.isReversed, isFalse);
    });

    test('falls back to matchStatus when older payload omits the boolean', () {
      expect(item({}).autoMatchedByName, isTrue);
    });

    test('marks reversed rewards and clears active-reward flags', () {
      final reversed = item({
        'status': 'REVERSED',
        'rewardStatus': 'REVERSED',
        'coinsAwarded': 5,
      });
      expect(reversed.isReversed, isTrue);
      expect(reversed.isRewarded, isFalse);
    });
  });
}
