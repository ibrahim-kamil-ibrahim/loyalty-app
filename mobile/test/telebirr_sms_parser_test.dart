import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:loyalty/features/owner/domain/payment_providers.dart';
import 'package:loyalty/features/owner/domain/telebirr_sms_parser.dart';

PaymentSms _sms(String sender, String body) => PaymentSms(
      sender: sender,
      body: body,
      receivedAt: DateTime.utc(2026, 12, 28, 11, 59, 35),
    );

void main() {
  final registry = PaymentProviderRegistry();
  final telebirr = registry.parsers.firstWhere((p) => p.info.id == 'telebirr');

  group('Telebirr dedicated parser', () {
    test('uses its own parser version and template ids', () {
      expect(telebirr.info.parserVersion, telebirrParserVersion);
      expect(telebirr.info.parserVersion, isNot('telebirr-1'));
      expect(telebirrTemplateIds, contains('telebirr-merchant-received-v1'));
      expect(telebirrTemplateIds, contains('telebirr-otp-only-v1'));
    });

    test('parses the real-style merchant credit SMS completely', () {
      final body =
          'Dear NEW HISTORY HOTEL You have received ETB 1,250.00 payment from '
          '25191*****546 mobile number on 28/12/2026 14:59:35.Your transaction '
          'number is DLS4A1FF6C. Your current balance is ETB 86,467.65. '
          'Thank you for using telebirr Ethio telecom';
      final result = telebirr.parse(_sms('127', body));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.providerId, 'telebirr');
      expect(p.amountEtb, '1250.00');
      expect(p.currency, 'ETB');
      expect(p.transactionRef, 'DLS4A1FF6C');
      expect(p.customerName, isNull);
      expect(p.customerPhone, isNull);
      expect(p.payerAccountMasked, '25191*****546');
      expect(p.receiverName, 'NEW HISTORY HOTEL');
      expect(p.transactionAt, DateTime.utc(2026, 12, 28, 11, 59, 35));
      expect(p.classification, PaymentSmsClassification.incomingPayment);
      expect(p.parserTemplate, 'telebirr-merchant-received-v1');
      expect(p.parserConfidence, greaterThanOrEqualTo(0.75));
      expect(p.parserReason, isNull);
      expect(p.rawSmsHash, hasLength(64));
    });

    test('extracts sender phone, amount, reference and date from generic credit SMS', () {
      final result = telebirr.parse(_sms(
        'Telebirr',
        'You have received 500.00 ETB from 0911223344 on 28/12/2026 15:00:01. '
            'Transaction ID: TB12345678.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.amountEtb, '500.00');
      expect(p.customerPhone, '+251911223344');
      expect(p.transactionRef, 'TB12345678');
      expect(p.transactionAt, DateTime.utc(2026, 12, 28, 12, 0, 1));
      expect(p.classification, PaymentSmsClassification.incomingPayment);
    });

    test('extracts labelled receiver name/account and receipt URL without opening it', () {
      final result = telebirr.parse(_sms(
        'Telebirr',
        'You have received ETB 500.00 from Abebe Kebede. Credited to History Hotel. '
            'Receiver Account: 1*******6789. Ref: TB12345678. '
            'Receipt: https://receipts.example.test/r/TB12345678.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.receiverName, 'History Hotel');
      expect(p.receiverAccount, '1*******6789');
      expect(p.receiptUrl, 'https://receipts.example.test/r/TB12345678');
    });

    test('routes unknown templates to unrecognized / owner review queue', () {
      final result = telebirr.parse(_sms(
        '127',
        'Telebirr: Your account balance is ETB 500.00. Download the app today.',
      ));
      expect(result.status, PaymentParseStatus.unrecognized);
      expect(result.reason, 'UNKNOWN_TEMPLATE');
      expect(result.payment, isNull);
      expect(result.classification, PaymentSmsClassification.unknown);
    });

    test('rejects outgoing, failed and reversed SMS', () {
      final outgoing = telebirr.parse(_sms(
        'Telebirr',
        'You have transferred ETB 500.00 to Abebe Kebede (0911223344). '
            'Transaction ID: TB12345678.',
      ));
      expect(outgoing.status, PaymentParseStatus.ignored);
      expect(outgoing.reason, 'OUTGOING_PAYMENT');
      expect(outgoing.payment, isNull);

      final failed = telebirr.parse(_sms(
        'Telebirr',
        'Your Telebirr transfer of ETB 500.00 to Abebe has failed. '
            'Transaction ID: TB12345679.',
      ));
      expect(failed.status, PaymentParseStatus.ignored);
      expect(failed.reason, 'PAYMENT_FAILED');
      expect(failed.payment, isNull);

      final reversed = telebirr.parse(_sms(
        'Telebirr',
        'Your Telebirr transaction ETB 500.00 from Abebe was reversed. '
            'Transaction ID: TB12345680.',
      ));
      expect(reversed.status, PaymentParseStatus.ignored);
      expect(reversed.reason, 'PAYMENT_REVERSAL');
      expect(reversed.payment, isNull);
    });

    test('filters OTP/PIN only messages, but allows a payment with an OTP disclaimer', () {
      for (final body in [
        'Telebirr verification code for payment of ETB 500 is 123456. Transaction ID: TB12345678.',
        'Your Telebirr PIN is 1234. Payment received ETB 100.00. Ref TB12345678.',
      ]) {
        final result = telebirr.parse(_sms('127', body));
        expect(result.status, PaymentParseStatus.ignored);
        expect(result.reason, 'NOT_A_PAYMENT');
        expect(result.classification, PaymentSmsClassification.otpOnly);
      }
      final genuine = telebirr.parse(_sms(
        'Telebirr',
        'You have received ETB 500.00 from Abebe Kebede (0911223344). '
            'Transaction Ref No: TB12345678. Do not share your OTP or PIN with anyone.',
      ));
      expect(genuine.status, PaymentParseStatus.parsed);
      expect(genuine.payment!.transactionRef, 'TB12345678');
    });

    test('missing reference still parses for manual review but confidence drops', () {
      final result = telebirr.parse(_sms(
        'Telebirr',
        'You have received ETB 250.00 from Abebe Kebede (0911223344) on 28/12/2026 15:00:01.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      expect(result.payment!.transactionRef, isNull);
      expect(result.payment!.referenceMissing, isTrue);
      expect(result.payment!.parserReason, 'MISSING_TRANSACTION_REFERENCE');
    });

    test('missing date is explicit and lowers confidence for manual review', () {
      final result = telebirr.parse(_sms(
        '127',
        'You have received 500.00 ETB from 0911223344. Transaction ID: TB12345678.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.transactionAt, isNull);
      expect(p.parserReason, 'MISSING_DATE');
      expect(p.parserConfidence, lessThan(0.75));
    });

    test('never spills transaction amount into balance/fee amounts', () {
      final parsed = parseTelebirrSms(
        sender: '127',
        body:
            'You have received ETB 1,000.00 payment from 0911223344 on 28/12/2026 15:00:01. '
            'Service charge ETB 5.00. Your current balance is ETB 9,995.00. '
            'Your transaction number is TB10000001.',
      );
      expect(parsed.amountEtb, '1000.00');
      expect(parsed.currency, 'ETB');
    });

    test('duplicate SMS produces identical reference and raw SMS hash', () {
      const body =
          'You have received ETB 500.00 from 0911223344 on 28/12/2026 15:00:01. '
          'Transaction ID: TB98765432.';
      final a = telebirr.parse(_sms('Telebirr', body)).payment!;
      final b = telebirr.parse(_sms('Telebirr', body)).payment!;
      expect(a.transactionRef, 'TB98765432');
      expect(a.transactionRef, b.transactionRef);
      expect(a.rawSmsHash, b.rawSmsHash);
      expect(a.rawSmsHash, hasLength(64));
    });

    test('unknown sender is unrecognized even with telebirr-like text', () {
      final result = registry.parse(_sms(
        '+251900000001',
        'You have received ETB 500.00 from Abebe. Transaction ID: TB12345678.',
      ));
      expect(result.status, PaymentParseStatus.unrecognized);
      expect(result.reason, 'UNKNOWN_SENDER');
    });
  });
}
