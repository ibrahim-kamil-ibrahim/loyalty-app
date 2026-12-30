import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:loyalty/features/owner/domain/payment_providers.dart';

PaymentSms sms(String sender, String body) => PaymentSms(
      sender: sender,
      body: body,
      receivedAt: DateTime.utc(2026, 12, 28, 10, 0),
    );

void main() {
  final registry = PaymentProviderRegistry();

  group('provider registry', () {
    test('registers unique ids, names and parser versions', () {
      final infos = registry.providers;
      expect(infos, isNotEmpty);
      expect(infos.map((p) => p.id).toSet().length, infos.length);
      for (final info in infos) {
        expect(info.supported, isTrue);
        expect(info.parserVersion, isNotEmpty);
        expect(info.senderAliases, isNotEmpty);
      }
    });

    test('finds providers by sender alias (case-insensitive)', () {
      expect(registry.parserForSender('Telebirr')?.info.id, 'telebirr');
      expect(registry.parserForSender('Ebirr')?.info.id, 'ebirr');
      expect(registry.parserForSender('CBE')?.info.id, 'cbe');
      expect(registry.parserForSender('127')?.info.id, 'telebirr');
      expect(registry.parserForSender('Awash Bank')?.info.id, 'awash');
      expect(registry.parserForSender('unknown-person'), isNull);
    });

    test('unknown senders are UNRECOGNIZED, never guessed', () {
      final result = registry.parse(
        sms('+251900000000', 'You have received ETB 500.00 from Abebe. Transaction ID: XX123456'),
      );
      expect(result.status, PaymentParseStatus.unrecognized);
      expect(result.reason, 'UNKNOWN_SENDER');
      expect(result.payment, isNull);
    });

    test('disabled providers are ignored', () {
      final result = registry.parse(
        sms('Telebirr', 'You have received 500.00 ETB from 0911223344. Transaction ID: TB12345678.'),
        enabledProviderIds: {'cbe'},
      );
      expect(result.status, PaymentParseStatus.ignored);
      expect(result.reason, 'PROVIDER_DISABLED');
    });
  });

  group('provider parsers — incoming credit fixtures', () {
    for (final parser in registry.parsers) {
      final id = parser.info.id;
      final sender = parser.info.senderAliases.first;
      final ref = '${id.toUpperCase().replaceAll('_', '')}123456';

      test('$id parses a successful incoming credit', () {
        final result = parser.parse(sms(
          sender,
          'Dear customer, your account has been credited with ETB 500.00 from '
          'Abebe Kebede (0911223344). Transaction ID: $ref.',
        ));
        expect(result.status, PaymentParseStatus.parsed);
        final payment = result.payment!;
        expect(payment.providerId, id);
        expect(payment.providerName, parser.info.name);
        expect(payment.direction, PaymentDirection.credit);
        expect(payment.successful, isTrue);
        expect(payment.amountEtb, '500.00');
        expect(payment.transactionRef, ref.toUpperCase());
        expect(payment.customerPhone, '+251911223344');
        expect(payment.customerName, 'Abebe Kebede');
        expect(payment.eligibleForAutoReward, isTrue);
      });

      test('$id ignores outgoing/debit messages', () {
        final result = parser.parse(sms(
          sender,
          'Dear customer, your account has been debited with ETB 500.00 to '
          'Abebe Kebede (0911223344). Transaction ID: ${ref}D.',
        ));
        expect(result.status, PaymentParseStatus.ignored);
        expect(result.reason, 'OUTGOING_PAYMENT');
      });

      test('$id ignores failed payments', () {
        final result = parser.parse(sms(
          sender,
          'Your payment of ETB 500.00 from Abebe Kebede has failed. Transaction ID: ${ref}F.',
        ));
        expect(result.status, PaymentParseStatus.ignored);
      });

      test('$id ignores reversals', () {
        final result = parser.parse(sms(
          sender,
          'Transaction reversal: ETB 500.00 from Abebe Kebede was reversed. Transaction ID: ${ref}R.',
        ));
        expect(result.status, PaymentParseStatus.ignored);
      });

      test('$id marks a missing reference for manual review (not auto-reward)', () {
        final result = parser.parse(sms(
          sender,
          'Dear customer, you have received ETB 250.00 from Abebe Kebede (0911223344).',
        ));
        expect(result.status, PaymentParseStatus.parsed);
        expect(result.payment!.transactionRef, isNull);
        expect(result.payment!.referenceMissing, isTrue);
        expect(result.payment!.eligibleForAutoReward, isFalse);
      });

      test('$id handles malformed / unrelated messages as unrecognized or ignored', () {
        final result = parser.parse(sms(sender, 'Dear customer, your account update.'));
        expect(result.status, PaymentParseStatus.unrecognized);
        expect(result.payment, isNull);
      });
    }
  });

  group('real Ethiopian SMS formats', () {
    test('Awash Bank merchant credit SMS', () {
      final result = registry.parse(sms(
        'Awash Bank',
        'Dear Cashier, You have Received a payment from ABRAHAM  BELETE ESHETE  an amount of 2,100.00 ETB from XXXX384 on 2026-12-27 21:45:26 with reason (K) with Tip of 0.00 ETB credited to your wallet account. by REF 261227214577622 .Download your receipt by link: https://awashpay.awashbank.com:8225/-2KLI4IVF12-7OQKWZ. Thank You for Banking with us ! Awash Bank Contact Center 8980.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.providerId, 'awash');
      expect(p.amountEtb, '2100.00');
      expect(p.transactionRef, '261227214577622');
      expect(p.customerName, 'ABRAHAM BELETE ESHETE');
    });

    test('Dashen Bank credit SMS without a reference', () {
      final result = registry.parse(sms(
        'DashenBank',
        "Dear Customer, your account '7932******821' is credited with ETB 19,000.00 on 28/12/2026 at 10:09:44 AM. Your current balance is ETB 32,542.47. Dashen Bank - Always one step ahead!",
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.providerId, 'dashen');
      expect(p.amountEtb, '19000.00');
      expect(p.referenceMissing, isTrue);
    });

    test('CBE credit SMS with "from account" does not use "account" as customer name', () {
      final result = registry.parse(sms(
        'CBE',
        'Dear Customer, your account 1*******2276 has been credited with ETB 1,000.00 '
            'from account 1*******9123 on 2026-12-29 10:28:00. '
            'Your current balance is ETB 5,000.00.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.providerId, 'cbe');
      expect(p.amountEtb, '1000.00');
      expect(p.transactionRef, isNull);
      expect(p.referenceMissing, isTrue);
      expect(p.eligibleForAutoReward, isFalse);
      expect(p.customerName, isNull);
      expect(p.customerPhone, isNull);
      expect(p.payerAccountMasked, '1*******9123');
    });

    test('CBE credit SMS extracts payer name and masked payer account together', () {
      for (final body in [
        'Dear Customer, your account 1*******2276 has been credited with ETB 500.00 '
            'from Abebe Kebede account 1*******9123 on 2026-12-29 10:28:00.',
        'Dear Customer, your account 1*******2276 has been credited with ETB 500.00 '
            'from account 1*******9123 (Abebe Kebede) on 2026-12-29 10:28:00.',
      ]) {
        final result = registry.parse(sms('CBE', body));
        expect(result.status, PaymentParseStatus.parsed, reason: body);
        final p = result.payment!;
        expect(p.amountEtb, '500.00');
        expect(p.customerName, 'Abebe Kebede', reason: body);
        expect(p.payerAccountMasked, '1*******9123', reason: body);
      }
    });

    test('CBE credit SMS extracts a standalone FT reference regardless of label', () {
      final result = registry.parse(sms(
        'CBE',
        'Dear Customer, your account 1*******2276 has been credited with ETB 1,000.00 '
            'from account 1*******9123 on 2026-12-29 10:28. '
            'Transfer code FT261229ABCD.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.transactionRef, 'FT261229ABCD');
      expect(p.referenceMissing, isFalse);
      expect(p.eligibleForAutoReward, isTrue);
      expect(p.customerName, isNull);
    });

    test('CBE credit SMS extracts reference after "Trans. Ref. No:"', () {
      final result = registry.parse(sms(
        'CBE',
        'Dear Customer, your account has been credited with ETB 800.00 from '
            'Abebe Kebede. Trans. Ref. No: FT261229WXYZ.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.transactionRef, 'FT261229WXYZ');
      expect(p.customerName, 'Abebe Kebede');
    });

    test('CBO debit / service-charge SMS is ignored as outgoing', () {
      final result = registry.parse(sms(
        'CBO',
        'Dear Customer your Account ****4375 has been Debited with ETB700.00 Service Charge of ETB0 and VAT(15%) of ETB0 a Total amount of 700.00 Ref: FT26362NXT9S N/A ON 28 DEC 2026 14:04 TO COOPay Deposit. Your Current Balance is ETB 150083.13.',
      ));
      expect(result.status, PaymentParseStatus.ignored);
      expect(result.reason, 'OUTGOING_PAYMENT');
    });

    test('Telebirr merchant credit SMS with "transaction number is"', () {
      final result = registry.parse(sms(
        '127',
        'Dear NEW HISTORY HOTEL You have received ETB 1,250.00 payment from 25191*****546 mobile number on 28/12/2026 14:59:35.Your transaction number is DLS4A1FF6C. Your current balance is ETB 86,467.65. Thank you for using telebirr Ethio telecom',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.providerId, 'telebirr');
      expect(p.amountEtb, '1250.00');
      expect(p.transactionRef, 'DLS4A1FF6C');
    });

    test('Ebirr / COOPay credit SMS with compact ETB amount and phone', () {
      final result = registry.parse(sms(
        'EBIRR',
        '[-EBIRR-COOPay-] \\n Ref:3064671383 Confirmed. ETB1000 Received '
        'from Roba Abdala Sanii (251934109489),Date: , your new A/C '
        'balance is ETB24175.00 '
        'https://receipt.ebirr.com/coopay/g-fP6-ic3-FAWctcryZGqQ',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.providerId, 'ebirr');
      expect(p.amountEtb, '1000');
      expect(p.transactionRef, '3064671383');
      expect(p.customerPhone, '+251934109489');
      expect(p.customerName, 'Roba Abdala Sanii');
      expect(p.eligibleForAutoReward, isTrue);
    });

    test('ZamZam Bank credit SMS uses the receipt number as reference', () {
      final result = registry.parse(sms(
        'ZamZam Bank',
        'Dear NEW HISTORY HOTEL, your account ******210301 has been credited with ETB 4,930.00 on 28/12/2026 by NEW HISTORY HOTEL. Your current balance is ETB 25,852.64. https://receipt.zamzambank.com.et/receipt/104128309 Make your transactions faster, safer, and easier with the ZamZam Digital App.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.providerId, 'zamzam');
      expect(p.amountEtb, '4930.00');
      expect(p.transactionRef, '104128309');
    });
  });

  group('telebirr formats', () {
    test('parses received ETB amount and parenthesised name', () {
      final result = registry.parsers
          .firstWhere((p) => p.info.id == 'telebirr')
          .parse(sms(
            'Telebirr',
            'You have received 500.00 ETB from 0911223344 (Abebe Kebede). Transaction ID: TB12345678.',
          ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.amountEtb, '500.00');
      expect(p.customerPhone, '+251911223344');
      expect(p.customerName, 'Abebe Kebede');
      expect(p.transactionRef, 'TB12345678');
    });

    test('classifies an outgoing CBE bank transfer as OUTGOING_PAYMENT (no reward)', () {
      final cbe = registry.parsers.firstWhere((p) => p.info.id == 'cbe');
      final result = cbe.parse(sms(
        'CBE',
        'Dear Adem Omer Yusuf You have successfully transferred ETB 790.00 from '
            'account 1*******2276 to account 1*******9123 on 2026-12-28. '
            'Transaction Ref No: FT26123456.',
      ));
      expect(result.status, PaymentParseStatus.ignored);
      expect(result.reason, 'OUTGOING_PAYMENT');
      expect(result.payment, isNull);
    });

    test('ignores "you have paid" even when it mentions received by merchant', () {
      final result = registry.parsers
          .firstWhere((p) => p.info.id == 'telebirr')
          .parse(sms(
            'Telebirr',
            'You have paid 500.00 ETB to Abebe (0911223344). Transaction ID: TB12345678.',
          ));
      expect(result.status, PaymentParseStatus.ignored);
    });
  });

  group('amount and phone formats', () {
    final cbe = registry.parsers.firstWhere((p) => p.info.id == 'cbe');

    test('supports thousand separators and Birr prefix', () {
      final result = cbe.parse(sms(
        'CBE',
        'Your account has been credited with Birr 1,250.50 from Abebe (0911223344). Ref No: FT20261234.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      expect(result.payment!.amountEtb, '1250.50');
    });

    test('supports amount before ETB and decimal comma', () {
      final a = cbe.parse(sms(
        'CBE',
        'You have received 1,250.50 ETB from Abebe (0911223344). Ref: FT20261234.',
      ));
      expect(a.payment!.amountEtb, '1250.50');
      final b = cbe.parse(sms(
        'CBE',
        'You have received ETB 500,50 from Abebe (0911223344). Ref: FT20261235.',
      ));
      expect(b.payment!.amountEtb, '500.50');
    });

    test('keeps a CBE balance alert with ETB unrecognized (not an incoming payment)', () {
      final result = cbe.parse(sms(
        'CBE',
        'Dear Customer, your account balance is ETB 1,000.00. Thank you for banking with CBE.',
      ));
      expect(result.status, PaymentParseStatus.unrecognized);
      expect(result.reason, 'NO_CREDIT_INDICATOR');
      expect(result.payment, isNull);
    });

    test('supports credit-alert wording variations and mixed case', () {
      final result = cbe.parse(sms(
        'CBE',
        'CREDIT ALERT: YOUR ACCOUNT HAS BEEN CREDITED WITH ETB 100.00 REF FT123456.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      expect(result.payment!.amountEtb, '100.00');
      expect(result.payment!.transactionRef, 'FT123456');
    });

    test('supports multiple phone formats', () {
      for (final raw in ['0911223344', '+251911223344', '+251 911 223 344', '251911223344']) {
        final result = cbe.parse(sms(
          'CBE',
          'You have received ETB 500.00 from Abebe ($raw). Ref: FT20261236.',
        ));
        expect(result.payment!.customerPhone, '+251911223344', reason: raw);
      }
    });
  });

  group('security and safety', () {
    final telebirr = registry.parsers.firstWhere((p) => p.info.id == 'telebirr');

    test('never treats OTP/password/PIN messages as payments', () {
      for (final body in [
        'Your OTP is 123456 for payment of ETB 500.00. Transaction ID: TB12345678.',
        'Your password was reset. ETB 500.00 received. Transaction ID: TB12345678.',
        'Your PIN is 1234. Payment received ETB 100.00. Ref TB12345678.',
      ]) {
        final result = telebirr.parse(sms('Telebirr', body));
        expect(result.status, PaymentParseStatus.ignored);
        expect(result.reason, 'NOT_A_PAYMENT');
      }
    });

    test('parses a real-style payment SMS that also warns "do not share OTP/PIN"', () {
      final result = telebirr.parse(sms(
        'Telebirr',
        'Dear customer, you have received ETB 500.00 from Abebe Kebede (0911223344). '
            'Transaction Ref No: TB12345678. Do not share your OTP or PIN with anyone.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      expect(result.payment!.amountEtb, '500.00');
      expect(result.payment!.transactionRef, 'TB12345678');
      expect(result.payment!.customerPhone, '+251911223344');
    });

    test('drops an OTP-only message that has no credit payment description', () {
      final result = telebirr.parse(sms(
        'Telebirr',
        'Your verification code for payment of ETB 500 is 123456. Transaction ID: TB12345678.',
      ));
      expect(result.status, PaymentParseStatus.ignored);
      expect(result.reason, 'NOT_A_PAYMENT');
    });

    test('ignores 9-digit fragments inside longer numbers when extracting phone', () {
      final result = telebirr.parse(sms(
        'Telebirr',
        'You have received ETB 500.00 from 0911223344. Transaction Ref No: 123456789012345.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      expect(result.payment!.customerPhone, '+251911223344');
      expect(result.payment!.transactionRef, '123456789012345');
    });

    test('duplicate notifications produce the same stable reference', () {
      final body = 'You have received ETB 500.00 from 0911223344. Transaction ID: TB98765432.';
      final first = telebirr.parse(sms('Telebirr', body)).payment!;
      final second = telebirr.parse(sms('Telebirr', body)).payment!;
      expect(first.transactionRef, second.transactionRef);
      expect(first.transactionRef, 'TB98765432');
    });

    test('zero or missing amount is not parsed as a payment', () {
      expect(
        telebirr.parse(sms('Telebirr', 'You have received ETB 0.00. Transaction ID: TB12345678.')).status,
        PaymentParseStatus.unrecognized,
      );
      expect(
        telebirr.parse(sms('Telebirr', 'You have received money. Transaction ID: TB12345678.')).status,
        PaymentParseStatus.unrecognized,
      );
    });

    test('word SUCCESS is not mistaken for a transaction reference', () {
      final result = telebirr.parse(sms(
        'Telebirr',
        'You have received ETB 100.00 from Abebe. Transaction successful.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      expect(result.payment!.transactionRef, isNull);
    });

    test('extracts labelled receiver fields and receipt URL without opening it', () {
      final result = telebirr.parse(sms(
        'Telebirr',
        'You have received ETB 500.00 from Abebe Kebede. Credited to History Hotel. '
            'Receiver Account: 1*******6789. Ref: TB12345678. '
            'Receipt: https://receipts.example.test/r/TB12345678.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final payment = result.payment!;
      expect(payment.transactionRef, 'TB12345678');
      expect(payment.receiverName, 'History Hotel');
      expect(payment.receiverAccount, '1*******6789');
      expect(payment.receiptUrl, 'https://receipts.example.test/r/TB12345678');
    });

    test('leaves receiver fields and receipt URL null when not labelled', () {
      final result = telebirr.parse(sms(
        'Telebirr',
        'You have received ETB 100.00 from Abebe. Transaction ID: TB12345678.',
      ));
      expect(result.status, PaymentParseStatus.parsed);
      expect(result.payment!.receiverName, isNull);
      expect(result.payment!.receiverAccount, isNull);
      expect(result.payment!.receiptUrl, isNull);
    });
  });
}
