import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/features/owner/domain/ebirr_sms_parser.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:loyalty/features/owner/domain/payment_providers.dart';
import 'package:loyalty/features/owner/domain/payment_scan.dart';
import 'package:loyalty/features/owner/domain/payment_shared_input.dart';
import 'package:loyalty/features/owner/domain/reference_ambiguity.dart';

void main() {
  final registry = PaymentProviderRegistry();

  const awashSms =
      'Dear Cashier, You have Received a payment from ABRAHAM  BELETE ESHETE  '
      'an amount of 2,100.00 ETB from XXXX384 on 2026-12-27 21:45:26 with reason (K) '
      'with Tip of 0.00 ETB credited to your wallet account. by REF 261227214577622 '
      '.Download your receipt by link: '
      'https://awashpay.awashbank.com:8225/-2KLI4IVF12-7OQKWZ. '
      'Thank You for Banking with us ! Awash Bank Contact Center 8980.';

  group('Awash scan prefill regression (fake fixture)', () {
    test('shared/pasted Awash SMS keeps its date and reference', () {
      final result = SharedTextPaymentParser.parse(awashSms, registry);
      expect(result.status, SharedTextParseStatus.parsed);
      final p = result.prefill!;
      expect(p.providerId, 'awash');
      expect(p.amountEtb, '2100.00');
      expect(p.transactionAt, DateTime.utc(2026, 12, 27, 18, 45, 26));
      expect(p.transactionRef, '261227214577622');
      expect(p.referenceAmbiguity, isNull);
    });

    test('OCR Awash SMS keeps its date and reference', () {
      final draft = PaymentReceiptOcrParser.parse(awashSms);
      expect(draft.providerId, 'awash');
      expect(draft.amountEtb, '2100.00');
      expect(draft.transactionAt, DateTime.utc(2026, 12, 27, 18, 45, 26));
      expect(draft.transactionRef, '261227214577622');
      expect(draft.referenceNeedsConfirmation, isFalse);
    });

    test('OCR line breaks and repeated spaces do not lose Awash date/reference', () {
      final noisy = awashSms
          .replaceFirst('2026-12-27 21:45:26', '2026-12-27\n\n   21:45:26')
          .replaceFirst('REF 261227214577622', 'REF\n261227214577622');
      final draft = PaymentReceiptOcrParser.parse(noisy);
      expect(draft.providerId, 'awash');
      expect(draft.transactionAt, DateTime.utc(2026, 12, 27, 18, 45, 26));
      expect(draft.transactionRef, '261227214577622');
    });

    test('OCR date and time separated by explicit labels are still parsed', () {
      final labeled = awashSms
          .replaceFirst('2026-12-27 21:45:26', '2026-12-27\nTime: 21:45:26')
          .replaceFirst('REF 261227214577622', 'Reference No: 261227214577622');
      final draft = PaymentReceiptOcrParser.parse(labeled);
      expect(draft.providerId, 'awash');
      expect(draft.transactionAt, DateTime.utc(2026, 12, 27, 18, 45, 26));
      expect(draft.transactionRef, '261227214577622');
    });
  });

  group('CBE O/0 reference ambiguity (never silently corrected)', () {
    const rawWithLetterO = 'FT26357MOMZ8';
    const expectedZeroCandidate = 'FT26357M0MZ8';

    test('OCR keeps the exact letter-O reference and exposes a suggestion', () {
      final draft = PaymentReceiptOcrParser.parse(
        'CBE\nTransaction ID: FT26357MOMZ8\nDate: 2026-12-27 21:45:26\n'
        'Amount: ETB 100.00\nFrom: Abebe Kebede\n',
      );
      expect(draft.providerId, 'cbe');
      expect(draft.transactionRef, rawWithLetterO);
      expect(draft.referenceNeedsConfirmation, isTrue);
      expect(draft.referenceAmbiguity?.raw, rawWithLetterO);
      expect(draft.referenceAmbiguity?.suggestion, expectedZeroCandidate);
      expect(draft.referenceAmbiguity?.reason, 'CBE_REFERENCE_O_ZERO_AMBIGUITY');
    });

    test('shared CBE SMS keeps the exact reference and exposes confirmation metadata', () {
      final result = SharedTextPaymentParser.parse(
        'CBE: You have received ETB 100.00 from Abebe Kebede on 2026-12-27 21:45:26. '
        'Transaction ID: FT26357MOMZ8.',
        registry,
      );
      expect(result.status, SharedTextParseStatus.parsed);
      final prefill = result.prefill!;
      expect(prefill.providerId, 'cbe');
      expect(prefill.transactionRef, rawWithLetterO);
      expect(prefill.referenceNeedsConfirmation, isTrue);
      expect(prefill.referenceAmbiguity?.suggestion, expectedZeroCandidate);
    });

    test('CBE provider parser never rewrites letter O to zero', () {
      final result = registry.parse(PaymentSms(
        sender: 'CBE',
        body: 'Dear Customer, your account 1*******2276 has been credited with '
            'ETB 100.00 from Abebe Kebede account 1*******9123 on 2026-12-27 21:45:26. '
            'Transaction ID: FT26357MOMZ8.',
        receivedAt: DateTime.utc(2026, 12, 27, 19),
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.transactionRef, rawWithLetterO);
      expect(p.referenceNeedsConfirmation, isTrue);
      expect(p.referenceAmbiguity?.suggestion, expectedZeroCandidate);
      expect(normalizeScanReference(rawWithLetterO), rawWithLetterO);
    });

    test('already-zero CBE reference is accepted unchanged without ambiguity', () {
      final draft = PaymentReceiptOcrParser.parse(
        'CBE\nTransaction ID: FT26357M0MZ8\nAmount: ETB 100.00\n',
      );
      expect(draft.transactionRef, expectedZeroCandidate);
      expect(draft.referenceNeedsConfirmation, isFalse);
    });

    test('ambiguity helper suggests O to zero without mutating the raw reference', () {
      final ambiguity = analyzeReferenceAmbiguity(rawWithLetterO, providerId: 'cbe');
      expect(ambiguity, isNotNull);
      expect(ambiguity!.raw, rawWithLetterO);
      expect(ambiguity.suggestion, expectedZeroCandidate);
      expect(ambiguity.reason, 'CBE_REFERENCE_O_ZERO_AMBIGUITY');
      expect(analyzeReferenceAmbiguity('AW123456', providerId: 'awash'), isNull);
    });
  });

  group('EBirr outgoing sender screenshot (fake fixture)', () {
    const outgoingScreenshot = '''EBIRR-KAAFI->
Id:803059335437
ETB25,Charges:ETB0.15
VAT:ETB0 sent to TEST RECIPIENT(901234567)
at 31/12/26 14:50:12, Your
balance is ETB401.11.
https://receipt
.ebirr.com/kaafimf
/TESTTOKEN123''';

    test('OCR reads Id reference, amount, date and wrapped receipt link', () {
      final draft = PaymentReceiptOcrParser.parse(outgoingScreenshot);
      expect(draft.providerId, 'ebirr');
      expect(draft.transactionRef, '803059335437');
      expect(draft.amountEtb, '25');
      expect(draft.transactionAt, DateTime.utc(2026, 12, 31, 11, 50, 12));
      expect(
        draft.receiptUrl,
        'https://receipt.ebirr.com/kaafimf/TESTTOKEN123',
      );
    });

    test('EBirr parser classifies the sender-side screenshot as outgoing, never incoming', () {
      final result = registry.parse(PaymentSms(
        sender: 'EBIRR',
        body: outgoingScreenshot,
        receivedAt: DateTime.utc(2026, 12, 31, 11, 51),
      ));
      expect(result.status, PaymentParseStatus.ignored);
      expect(result.reason, 'OUTGOING_PAYMENT');
      expect(result.payment, isNull);
      expect(extractEbirrReference('EBIRR-KAAFI-> Id:803059335437'), '803059335437');
    });
  });

  group('EBirr amount and reference extraction regression (fake fixture)', () {
    test('OCR balance-first EBirr receipt extracts the transaction amount, not balance', () {
      final draft = PaymentReceiptOcrParser.parse(
        'EBIRR\n'
        'Your new A/C balance is ETB24175.00\n'
        'Confirmed. ETB1000 Received from Roba Abdala Sanii (251934109489), '
        'Date: 30/12/26 18:14:35 Ref:3064671383\n',
      );
      expect(draft.providerId, 'ebirr');
      expect(draft.amountEtb, '1000');
      expect(draft.transactionRef, '3064671383');
      expect(draft.transactionAt, DateTime.utc(2026, 12, 30, 15, 14, 35));
    });

    test('EBirr parser ignores new A/C balance and extracts compact amount/reference', () {
      final result = registry.parse(PaymentSms(
        sender: 'EBIRR',
        body: '[-EBIRR-KAAFI-] Your new A/C balance is ETB24175.00. '
            'Confirmed. ETB1000 Received from Roba Abdala Sanii (251934109489), '
            'Date: 30/12/26 18:14:35 Ref:3064671383',
        receivedAt: DateTime.utc(2026, 12, 30, 15, 20),
      ));
      expect(result.status, PaymentParseStatus.parsed);
      final p = result.payment!;
      expect(p.amountEtb, '1000');
      expect(p.transactionRef, '3064671383');
      expect(p.transactionAt, DateTime.utc(2026, 12, 30, 15, 14, 35));
    });

    test('EBirr OCR keeps transaction amount when balance/fee follow it', () {
      final draft = PaymentReceiptOcrParser.parse(
        'EBIRR\nConfirmed. ETB 1,250.50 Received from Ibrahim Kamil (980030903) '
        'Ref: 803054471133. Your current balance is ETB 50,000.00. '
        'Service charge ETB 5.00.\n',
      );
      expect(draft.providerId, 'ebirr');
      expect(draft.amountEtb, '1250.50');
      expect(draft.transactionRef, '803054471133');
    });

    test('EBirr extractors handle balance-first, compact and labelled reference forms', () {
      expect(
        extractEbirrAmount(
          'Your new A/C balance is ETB24175.00. Confirmed. ETB1000 Received from Roba',
        )?.amountEtb,
        '1000',
      );
      expect(extractEbirrAmount('ETB5')?.amountEtb, '5');
      expect(extractEbirrAmount('5,50 Birr')?.amountEtb, '5.50');
      expect(extractEbirrReference('Transaction Receipt Ref: 3064671383'), '3064671383');
      expect(extractEbirrReference('Reference:\n3064671384'), '3064671384');
      expect(extractEbirrReference('Transaction ID: 803054471135'), '803054471135');
    });
  });
}
