import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:loyalty/features/owner/domain/payment_providers.dart';

PaymentSms _sms(String body) => PaymentSms(
      sender: 'EBIRR',
      body: body,
      receivedAt: DateTime.utc(2026, 12, 30, 15, 20),
    );

void main() {
  final registry = PaymentProviderRegistry();

  test('parses the supplied real EBirr KAAFI SMS', () {
    final result = registry.parse(_sms(
      '[–EBIRR-KAAFI–] Ref:803054471133\nConfirmed. ETB5 Received from Ibrahim kamil Ibrahim (980030903), Date: 30/12/26 18:14:35',
    ));
    expect(result.status, PaymentParseStatus.parsed);
    final p = result.payment!;
    expect(p.providerId, 'ebirr');
    expect(p.providerName, 'Ebirr');
    expect(p.transactionRef, '803054471133');
    expect(p.amountEtb, '5');
    expect(p.customerName, 'Ibrahim kamil Ibrahim');
    expect(p.customerPhone, '+251980030903');
    expect(p.transactionAt, DateTime.utc(2026, 12, 30, 15, 14, 35));
    expect(p.transactionDate, isNull);
    expect(p.transactionTimeUnknown, isFalse);
    expect(p.referenceMissing, isFalse);
    expect(p.direction, PaymentDirection.credit);
    expect(p.eligibleForAutoReward, isTrue);
  });

  test('parses existing COOPay EBirr fixture with receipt URL and empty date', () {
    final result = registry.parse(_sms(
      "[-EBIRR-COOPay-] \\n Ref:3064671383 Confirmed. ETB1000 Received from Roba Abdala Sanii (251934109489),Date: , your new A/C balance is ETB24175.00 https://receipt.ebirr.com/coopay/g-fP6-ic3-FAWctcryZGqQ",
    ));
    expect(result.status, PaymentParseStatus.parsed);
    final p = result.payment!;
    expect(p.transactionRef, '3064671383');
    expect(p.amountEtb, '1000');
    expect(p.customerName, 'Roba Abdala Sanii');
    expect(p.customerPhone, '+251934109489');
    expect(p.transactionAt, isNull);
    expect(p.receiptUrl, 'https://receipt.ebirr.com/coopay/g-fP6-ic3-FAWctcryZGqQ');
  });

  test('parses lowercase, punctuation and 12-hour time variants', () {
    final result = registry.parse(_sms(
      '[-ebirr-kaafi-]  ref:803054471134  confirmed.  birr 1,250.50 received from Hanna Tesfaye (0945123456) on 30-12-26 at 07:05 PM',
    ));
    expect(result.status, PaymentParseStatus.parsed);
    final p = result.payment!;
    expect(p.amountEtb, '1250.50');
    expect(p.transactionRef, '803054471134');
    expect(p.customerName, 'Hanna Tesfaye');
    expect(p.customerPhone, '+251945123456');
    expect(p.transactionAt, DateTime.utc(2026, 12, 30, 16, 5));
  });

  test('parses free-form credited template and ISO date', () {
    final result = registry.parse(_sms(
      '[EBIRR] You have received ETB 250 from Abebe Kebede (251911223344) on 2026-12-30 12:00:00. Ref: EB12345678',
    ));
    expect(result.status, PaymentParseStatus.parsed);
    final p = result.payment!;
    expect(p.amountEtb, '250');
    expect(p.customerName, 'Abebe Kebede');
    expect(p.customerPhone, '+251911223344');
    expect(p.transactionRef, 'EB12345678');
    expect(p.transactionAt, DateTime.utc(2026, 12, 30, 9));
  });

  test('flags date-only EBirr SMS without inventing midnight time', () {
    final result = registry.parse(_sms(
      '[EBIRR] Credited with ETB 10 from Abebe Kebede (0911223344) on 30/12/26',
    ));
    expect(result.status, PaymentParseStatus.parsed);
    final p = result.payment!;
    expect(p.transactionAt, isNull);
    expect(p.transactionDate, '2026-12-30');
    expect(p.transactionTimeUnknown, isTrue);
  });

  test('marks missing reference for manual review', () {
    final result = registry.parse(_sms(
      '[EBIRR] Confirmed. ETB 75 Received from Abebe Kebede (0911223344) on 30/12/26 10:00:00',
    ));
    expect(result.status, PaymentParseStatus.parsed);
    expect(result.payment!.transactionRef, isNull);
    expect(result.payment!.referenceMissing, isTrue);
    expect(result.payment!.eligibleForAutoReward, isFalse);
  });

  test('ignores outgoing EBirr transfers', () {
    final result = registry.parse(_sms(
      '[EBIRR] You have sent ETB 50 to Abebe (0911223344). Ref: EB99999999',
    ));
    expect(result.status, PaymentParseStatus.ignored);
    expect(result.reason, 'OUTGOING_PAYMENT');
  });

  test('never credits failed or reversed EBirr messages', () {
    for (final body in [
      '[EBIRR] Confirmed payment failed. ETB 50 from Abebe (0911223344). Ref: EB11111111',
      '[EBIRR] Payment reversed. ETB 50 from Abebe (0911223344). Ref: EB22222222',
      '[EBIRR] Payment refunded. ETB 50 from Abebe (0911223344). Ref: EB33333333',
    ]) {
      final result = registry.parse(_sms(body));
      expect(result.status, PaymentParseStatus.ignored, reason: body);
    }
  });

  test('rejects malformed EBirr messages without amount', () {
    final result = registry.parse(_sms('[EBIRR] Confirmed. Received from Abebe (0911223344).'));
    expect(result.status, PaymentParseStatus.unrecognized);
    expect(result.reason, 'NO_AMOUNT');
  });
}
