import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:loyalty/features/owner/domain/payment_providers.dart';

/// Anonymized real SMS samples supplied for parser verification. Times in the
/// bodies are Africa/Addis_Ababa (+03:00); assertions use UTC.
PaymentSms _sms(String sender, String body, DateTime receivedAt) => PaymentSms(
      sender: sender,
      body: body,
      receivedAt: receivedAt,
    );

void main() {
  final registry = PaymentProviderRegistry();

  void expectCommon(
    ParsedPayment p, {
    required String providerId,
    required String senderId,
    required String amountEtb,
    required DateTime receivedAt,
    required DateTime? transactionAt,
    String? transactionDate,
    bool transactionTimeUnknown = false,
  }) {
    expect(p.providerId, providerId);
    expect(p.providerName, isNotEmpty);
    expect(p.senderId, senderId);
    expect(p.amountEtb, amountEtb);
    expect(p.direction, PaymentDirection.credit);
    expect(p.successful, isTrue);
    expect(p.receivedAt, receivedAt);
    expect(p.transactionAt, transactionAt);
    expect(p.transactionDate, transactionDate);
    expect(p.transactionTimeUnknown, transactionTimeUnknown);
    expect(p.parserVersion, isNotEmpty);
  }

  group('anonymized real SMS fixtures', () {
    test('Telebirr credit SMS', () {
      final receivedAt = DateTime.utc(2026, 12, 28, 11, 59, 35);
      final result = registry.parse(_sms(
        '127',
        '''Dear TEST HOTEL
You have received ETB 1,250.00
 payment from 25191****000 mobile number on 28/12/2026 14:59:35.Your transaction number is TST4A1AA1A.
 Your current balance is ETB 10,000.00.
Thank you for using telebirr
Ethio telecom''',
        receivedAt,
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expectCommon(
        p,
        providerId: 'telebirr',
        senderId: '127',
        amountEtb: '1250.00',
        receivedAt: receivedAt,
        transactionAt: DateTime.utc(2026, 12, 28, 11, 59, 35),
      );
      expect(p.transactionRef, 'TST4A1AA1A');
      expect(p.referenceMissing, isFalse);
      expect(p.customerPhone, isNull);
      expect(p.customerName, isNull);
      expect(p.payerAccountMasked, '25191****000');
      expect(p.receiverName, 'TEST HOTEL');
      expect(p.receiverAccount, isNull);
      expect(p.senderName, isNull);
      expect(p.receiptUrl, isNull);
      expect(p.merchantInfo, isNull);
    });

    test('Awash Bank credit SMS with receipt link', () {
      final receivedAt = DateTime.utc(2026, 12, 27, 18, 45, 26);
      final result = registry.parse(_sms(
        'Awash Bank',
        '''Dear Cashier, You have Received a payment from TEST PAYER NAME an amount of 2,100.00 ETB from XXXX000 on 2026-12-27 21:45:26 with reason (K) with Tip of 0.00 ETB credited to your wallet account. by REF 261227000000000 .Download your receipt by link: https://awashpay.awashbank.com:8225/-TESTTOKEN-000000.
Thank You for Banking with us !
Awash Bank
Contact Center  8980.''',
        receivedAt,
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expectCommon(
        p,
        providerId: 'awash',
        senderId: 'Awash Bank',
        amountEtb: '2100.00',
        receivedAt: receivedAt,
        transactionAt: DateTime.utc(2026, 12, 27, 18, 45, 26),
      );
      expect(p.transactionRef, '261227000000000');
      expect(p.referenceMissing, isFalse);
      expect(p.customerPhone, isNull);
      expect(p.customerName, 'TEST PAYER NAME');
      expect(p.payerAccountMasked, isNull);
      expect(p.receiverName, isNull);
      expect(p.receiverAccount, isNull);
      expect(p.senderName, isNull);
      expect(
        p.receiptUrl,
        'https://awashpay.awashbank.com:8225/-TESTTOKEN-000000',
      );
      expect(p.merchantInfo, isNull);
    });

    test('Dashen Bank credit SMS has no reference and stays manual', () {
      final receivedAt = DateTime.utc(2026, 12, 28, 7, 9, 44);
      final result = registry.parse(_sms(
        'DashenBank',
        '''Dear Customer, your account '1234******000' is credited with ETB 19,000.00 on 28/12/2026 at 10:09:44 AM. Your current balance is ETB 30,000.00.
Dashen Bank - Always one step ahead!''',
        receivedAt,
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expectCommon(
        p,
        providerId: 'dashen',
        senderId: 'DashenBank',
        amountEtb: '19000.00',
        receivedAt: receivedAt,
        transactionAt: DateTime.utc(2026, 12, 28, 7, 9, 44),
      );
      expect(p.transactionRef, isNull);
      expect(p.referenceMissing, isTrue);
      expect(p.eligibleForAutoReward, isFalse);
      expect(p.customerPhone, isNull);
      expect(p.customerName, isNull);
      expect(p.payerAccountMasked, isNull);
      expect(p.receiverName, isNull);
      expect(p.receiverAccount, '1234******000');
      expect(p.senderName, isNull);
      expect(p.receiptUrl, isNull);
      expect(p.merchantInfo, isNull);
    });

    test('CBE reference-less credit SMS extracts clean receiver and masked receiver account', () {
      final receivedAt = DateTime.utc(2026, 12, 30, 9, 56);
      final result = registry.parse(_sms(
        'CBE',
        '''Dear TEST OWNER You have received ETB 100.00 from account 1********0000 (TEST PAYER) to your account 1********1111. Your current balance is ETB 1,000.00. Thanks for Banking with CBE.
https://mbreciept.cbe.com.et/v2-TESTTOKEN''',
        receivedAt,
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expectCommon(
        p,
        providerId: 'cbe',
        senderId: 'CBE',
        amountEtb: '100.00',
        receivedAt: receivedAt,
        transactionAt: null,
      );
      expect(p.transactionRef, isNull);
      expect(p.referenceMissing, isTrue);
      expect(p.eligibleForAutoReward, isFalse);
      expect(p.customerName, 'TEST PAYER');
      expect(p.payerAccountMasked, '1********0000');
      expect(p.receiverName, 'TEST OWNER');
      expect(p.receiverAccount, '1********1111');
      expect(p.receiptUrl, 'https://mbreciept.cbe.com.et/v2-TESTTOKEN');
      expect(p.senderName, isNull);
    });

    test('ZamZam credit SMS uses receipt reference and never treats business as customer', () {
      final receivedAt = DateTime.utc(2026, 12, 28, 8, 0);
      final result = registry.parse(_sms(
        'ZamZam Bank',
        '''Dear TEST HOTEL, your account *******000000 has been credited with ETB 4,930.00 on 28/12/2026 by TEST HOTEL. Your current balance is ETB 20,000.00.
https://receipt.zamzambank.com.et/receipt/000000000
Make your transactions faster, safer, and easier with the ZamZam Digital App.
Download the app and activate your account. Link:
https://onelink.to/vr2rfd
Thank you for banking with us!''',
        receivedAt,
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expectCommon(
        p,
        providerId: 'zamzam',
        senderId: 'ZamZam Bank',
        amountEtb: '4930.00',
        receivedAt: receivedAt,
        transactionAt: null,
        transactionDate: '2026-12-28',
        transactionTimeUnknown: true,
      );
      expect(p.transactionRef, '000000000');
      expect(p.referenceMissing, isFalse);
      expect(p.customerPhone, isNull);
      expect(p.customerName, isNull);
      expect(p.payerAccountMasked, isNull);
      expect(p.receiverName, 'TEST HOTEL');
      expect(p.receiverAccount, '*******000000');
      expect(p.senderName, 'TEST HOTEL');
      expect(
        p.receiptUrl,
        'https://receipt.zamzambank.com.et/receipt/000000000',
      );
      expect(p.receiptUrl, isNot(contains('onelink.to')));
      expect(p.merchantInfo, isNull);
    });
  });
}
