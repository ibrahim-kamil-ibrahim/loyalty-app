import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/features/owner/domain/ebirr_sms_parser.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:loyalty/features/owner/domain/payment_providers.dart';

const _baseline =
    '[–EBIRR-KAAFI–] Ref:803054471133\n'
    'Confirmed. ETB5 Received from Ibrahim kamil Ibrahim (980030903), Date: 30/12/26 18:14:35';

PaymentSms _sms(String sender, String body) => PaymentSms(
      sender: sender,
      body: body,
      receivedAt: DateTime.utc(2026, 12, 30, 15, 14, 35),
    );

void main() {
  final registry = PaymentProviderRegistry();
  final ebirr = registry.parsers.firstWhere((p) => p.info.id == 'ebirr');

  group('EBirr flexible parser', () {
    test('parses the supplied KAAFI SMS baseline through the provider registry', () {
      expect(registry.parserForSender('-EBIRR-KAAFI-')?.info.id, 'ebirr');
      final result = registry.parse(_sms('-EBIRR-KAAFI-', _baseline));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.providerId, 'ebirr');
      expect(p.providerName, 'Ebirr');
      expect(p.classification, PaymentSmsClassification.incomingPayment);
      expect(p.parserTemplate, 'ebirr-kaafi-ref-confirmed-v1');
      expect(p.parserConfidence, greaterThanOrEqualTo(0.9));
      expect(p.amountEtb, '5');
      expect(p.currency, 'ETB');
      expect(p.transactionRef, '803054471133');
      expect(p.transactionAt, DateTime.utc(2026, 12, 30, 15, 14, 35));
      expect(p.transactionDate, isNull);
      expect(p.transactionTimeUnknown, isFalse);
      expect(p.customerName, 'Ibrahim kamil Ibrahim');
      expect(p.customerPhone, '+251980030903');
      expect(p.receiverName, isNull);
      expect(p.receiverAccount, isNull);
      expect(p.originalSms, _baseline);
      expect(p.referenceMissing, isFalse);
      expect(result.classification, PaymentSmsClassification.incomingPayment);
      expect(result.parserTemplate, 'ebirr-kaafi-ref-confirmed-v1');
      expect(result.originalSms, _baseline);
    });

    test('is case/punctuation/spacing tolerant and handles 12-hour times', () {
      final result = ebirr.parse(_sms(
        'ebirr',
        '[ - ebirr - kaafi - ]   REF : 803054471133\n'
        'confirmed...  etb5   received   from   ibrahim  kamil ibrahim (0980030903),  date: 30/12/2026 6:14:35 pm',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.amountEtb, '5');
      expect(p.customerName?.toLowerCase(), 'ibrahim kamil ibrahim');
      expect(p.customerPhone, '+251980030903');
      expect(p.transactionAt, DateTime.utc(2026, 12, 30, 15, 14, 35));
    });

    test('supports alternate wording, Birr amounts, Reference and Transaction ID labels', () {
      final generic = ebirr.parse(_sms(
        'EBIRR',
        '[-EBIRR-] You have received ETB 5.00 from Ibrahim Kamil Ibrahim (980030903) on 30/12/2026 18:14:35. Reference: 803054471133',
      ));
      expect(generic.status, PaymentParseStatus.parsed);
      expect(generic.payment!.parserTemplate, 'ebirr-received-from-v1');
      expect(generic.payment!.amountEtb, '5.00');
      expect(generic.payment!.transactionRef, '803054471133');
      expect(generic.payment!.transactionAt, DateTime.utc(2026, 12, 30, 15, 14, 35));

      final birr = ebirr.parse(_sms(
        'Ebirr',
        'Ebirr: 5,50 Birr received from 0912345678 (Ibrahim Kamil) on 2026-12-30 18:14:35. Transaction ID: 803054471133',
      ));
      expect(birr.status, PaymentParseStatus.parsed);
      expect(birr.payment!.amountEtb, '5.50');
      expect(birr.payment!.customerName, 'Ibrahim Kamil');
      expect(birr.payment!.customerPhone, '+251912345678');
    });

    test('extracts explicit receiver name/account only when actually present', () {
      final named = ebirr.parse(_sms(
        'EBIRR',
        'EBIRR: ETB 100.00 credited to Tofik Abdurahman Muhammed account 1*******6470 '
        'from Ibrahim Kamil (980030903) on 30/12/26 18:14:35 Ref: 803054471134',
      ));
      expect(named.status, PaymentParseStatus.parsed);
      expect(named.payment!.receiverName, 'Tofik Abdurahman Muhammed');
      expect(named.payment!.receiverAccount, '1*******6470');
      expect(named.payment!.parserTemplate, 'ebirr-credited-account-v1');

      final accountOnly = ebirr.parse(_sms(
        'EBIRR',
        'You have received ETB 50.00 from Ibrahim Kamil (980030903) to your account 1*******6470. Ref: 803054471135 Date: 30/12/26 18:14:35',
      ));
      expect(accountOnly.payment!.receiverName, isNull);
      expect(accountOnly.payment!.receiverAccount, '1*******6470');

      final baseline = ebirr.parse(_sms('EBIRR', _baseline));
      expect(baseline.payment!.customerName, 'Ibrahim kamil Ibrahim');
      expect(baseline.payment!.receiverName, isNull);
      expect(baseline.payment!.receiverAccount, isNull);
    });

    test('supports compact amount, comma decimal and balance exclusion', () {
      expect(extractEbirrAmount('ETB5')!.amountEtb, '5');
      expect(extractEbirrAmount('ETB 1,000.00')!.amountEtb, '1000.00');
      expect(extractEbirrAmount('5,50 Birr')!.amountEtb, '5.50');
      final parsed = ebirr.parse(_sms(
        'EBIRR',
        'ETB 5.00 received from Ibrahim Kamil (980030903). Your current balance is ETB 51,827.57. Ref: 803054471133',
      ));
      expect(parsed.payment!.amountEtb, '5.00');
      expect(extractEbirrAmount('Your balance is ETB 500.00'), isNull);
      expect(extractEbirrAmount('You have received ETB 0.00 from A B (0980030903)'), isNull);
    });

    test('normalizes all supported phone formats', () {
      for (final raw in ['+251980030903', '251980030903', '0980030903', '980030903', '+251 980 030 903']) {
        final result = ebirr.parse(_sms(
          'EBIRR',
          'You have received ETB 5.00 from Ibrahim Kamil ($raw) on 30/12/26 18:14:35. Ref: 803054471133',
        ));
        expect(result.payment!.customerPhone, '+251980030903', reason: raw);
      }
    });

    test('supports flexible date/time formats and flags date-only without inventing time', () {
      for (final pair in <String, DateTime>{
        '30/12/26 18:14:35': DateTime.utc(2026, 12, 30, 15, 14, 35),
        '30/12/2026 6:14:35 PM': DateTime.utc(2026, 12, 30, 15, 14, 35),
        '2026-12-30 18:14:35': DateTime.utc(2026, 12, 30, 15, 14, 35),
        'Dec 30, 2026 6:14:35 PM': DateTime.utc(2026, 12, 30, 15, 14, 35),
        '30 Dec 2026 18:14:35': DateTime.utc(2026, 12, 30, 15, 14, 35),
        '30/12/2026 at 18:14': DateTime.utc(2026, 12, 30, 15, 14),
      }.entries) {
        final result = ebirr.parse(_sms(
          'EBIRR',
          'ETB 5 received from Ibrahim Kamil (980030903) on ${pair.key}. Ref: 803054471133',
        ));
        expect(result.payment!.transactionAt, pair.value, reason: pair.key);
      }

      final dateOnly = ebirr.parse(_sms(
        'EBIRR',
        'ETB 5 received from Ibrahim Kamil (980030903) on 30/12/2026. Ref: 803054471133',
      ));
      expect(dateOnly.payment!.transactionAt, isNull);
      expect(dateOnly.payment!.transactionDate, '2026-12-30');
      expect(dateOnly.payment!.transactionTimeUnknown, isTrue);

      final invalid = ebirr.parse(_sms(
        'EBIRR',
        'ETB 5 received from Ibrahim Kamil (980030903) on 31/02/2026 18:14:35. Ref: 803054471133',
      ));
      expect(invalid.status, PaymentParseStatus.unrecognized);
      expect(invalid.reason, 'INVALID_DATE');
      expect(invalid.payment, isNull);
      expect(invalid.originalSms, isNotNull);

      final missingDate = ebirr.parse(_sms(
        'EBIRR',
        'You have received ETB 5.00 from Ibrahim Kamil (980030903). Ref: 803054471133',
      ));
      expect(missingDate.status, PaymentParseStatus.parsed);
      expect(missingDate.payment!.transactionAt, isNull);
      expect(missingDate.payment!.parserReason, 'MISSING_DATE');
      expect(missingDate.payment!.parserConfidence, lessThan(0.75));
    });

    test('supports missing reference as parsed but not auto-rewardable', () {
      final result = ebirr.parse(_sms(
        'EBIRR',
        'You have received ETB 5.00 from Ibrahim Kamil (980030903) on 30/12/2026 18:14:35',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      expect(result.payment!.transactionRef, isNull);
      expect(result.payment!.referenceMissing, isTrue);
      expect(result.payment!.eligibleForAutoReward, isFalse);
      expect(result.payment!.parserTemplate, 'ebirr-received-from-v1');
      expect(result.payment!.parserConfidence, lessThan(0.9));
    });

    test('classifies outgoing payments as ignored, never incoming', () {
      for (final body in [
        'EBIRR: You have successfully transferred ETB 5.00 to Ibrahim Kamil (0980030903). Ref: 803054471133',
        'EBIRR: ETB 5.00 has been debited from your account 1*******6470 to Ibrahim Kamil. Transaction ID: 803054471133',
        'EBIRR: You have sent 5.00 Birr to 0912345678. Reference: 803054471133',
      ]) {
        final result = ebirr.parse(_sms('EBIRR', body));
        expect(result.status, PaymentParseStatus.ignored, reason: body);
        expect(result.reason, 'OUTGOING_PAYMENT');
        expect(result.classification, PaymentSmsClassification.outgoingPayment);
        expect(result.payment, isNull);
        expect(result.parserTemplate, 'ebirr-outgoing-transfer-v1');
      }
    });

    test('classifies reversals and failed payments distinctly', () {
      final reversal = ebirr.parse(_sms(
        'EBIRR',
        'EBIRR: Transaction reversal of ETB 5.00 received from Ibrahim Kamil (980030903). Ref: 803054471133',
      ));
      expect(reversal.status, PaymentParseStatus.ignored);
      expect(reversal.reason, 'PAYMENT_REVERSAL');
      expect(reversal.classification, PaymentSmsClassification.paymentReversal);
      expect(reversal.parserTemplate, 'ebirr-payment-reversal-v1');

      final failed = ebirr.parse(_sms(
        'EBIRR',
        'EBIRR: Payment of ETB 5.00 from Ibrahim Kamil failed. Ref: 803054471133',
      ));
      expect(failed.status, PaymentParseStatus.ignored);
      expect(failed.reason, 'PAYMENT_FAILED');
      expect(failed.classification, PaymentSmsClassification.paymentFailed);
      expect(failed.parserTemplate, 'ebirr-payment-failed-v1');
    });

    test('puts unknown, contradictory and untrusted/misleading SMS into UNKNOWN', () {
      final unrelated = ebirr.parse(_sms('EBIRR', 'Your EBirr balance is ETB 500.00.'));
      expect(unrelated.status, PaymentParseStatus.unrecognized);
      expect(unrelated.classification, PaymentSmsClassification.unknown);
      expect(unrelated.parserTemplate, 'ebirr-unknown-v1');
      expect(unrelated.parserConfidence, 0);

      final noAmount = ebirr.parse(_sms(
        'EBIRR',
        'You have received a payment from Ibrahim Kamil (980030903). Ref: 803054471133',
      ));
      expect(noAmount.status, PaymentParseStatus.unrecognized);
      expect(noAmount.reason, 'NO_AMOUNT');

      final contradictory = ebirr.parse(_sms(
        'EBIRR',
        'ETB 5.00 received from Ibrahim Kamil but you have sent ETB 5.00 to Abebe. Transaction ID: 803054471133',
      ));
      expect(contradictory.status, PaymentParseStatus.unrecognized);
      expect(contradictory.reason, 'AMBIGUOUS_PAYMENT_CUE');

      final untrusted = ebirr.parse(_sms('+251900000000', _baseline));
      expect(untrusted.status, PaymentParseStatus.unrecognized);
      expect(untrusted.reason, 'UNTRUSTED_SENDER');
      expect(untrusted.originalSms, _baseline);

      final misleading = ebirr.parse(_sms(
        'EBIRR',
        'ETB 5.00 received from Ibrahim Kamil (980030903) failed. Transaction ID: 803054471133',
      ));
      expect(misleading.status, PaymentParseStatus.ignored);
      expect(misleading.classification, PaymentSmsClassification.paymentFailed);
    });

    test('extracts receipt link as opaque text only', () {
      final result = ebirr.parse(_sms(
        'EBIRR',
        'You have received ETB 5.00 from Ibrahim Kamil (980030903). Ref: 803054471133 https://receipt.ebirr.com/abc123',
      ));
      expect(result.payment!.receiptUrl, 'https://receipt.ebirr.com/abc123');
    });

    test('exposes supported template metadata', () {
      expect(ebirrSupportedTemplateSummary.map((e) => e['id']).toSet(), ebirrTemplateIds.toSet());
      expect(ebirrParserVersion, 'ebirr-2');
      expect(ebirr.info.parserVersion, ebirrParserVersion);
    });
  });
}
