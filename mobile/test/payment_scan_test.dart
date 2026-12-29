import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:loyalty/features/owner/domain/payment_scan.dart';

void main() {
  group('PaymentQrParser (extract reference only)', () {
    test('extracts a direct reference and normalizes case', () {
      final result = PaymentQrParser.parse('  ft261229abcd  ');
      expect(result.found, isTrue);
      expect(result.reference, 'FT261229ABCD');
    });

    test('extracts reference from a link query without opening the link', () {
      final result = PaymentQrParser.parse(
        'https://receipt.example/pay?amount=500&ref=FT261229ABCD&customer=Abebe',
      );
      expect(result.reference, 'FT261229ABCD');
    });

    test('extracts reference from a JSON payload but ignores other fields', () {
      final result = PaymentQrParser.parse(
        '{"transactionId":"FT99887766","amount":"999.00","payer":"Abebe"}',
      );
      expect(result.reference, 'FT99887766');
    });

    test('rejects links and payloads without a valid reference', () {
      expect(PaymentQrParser.parse('https://example.com/promo').found, isFalse);
      expect(PaymentQrParser.parse('https://example.com/pay?ref=abc').found, isFalse);
      expect(PaymentQrParser.parse('hello world').found, isFalse);
      expect(PaymentQrParser.parse('').found, isFalse);
      expect(PaymentQrParser.parse('{"amount":"500"}').found, isFalse);
    });

    test('a whole URL is never accepted as a transaction reference', () {
      expect(normalizeScanReference('https://example.com/pay?ref=FT123456'), isNull);
      expect(normalizeScanReference('abc'), isNull);
      expect(normalizeScanReference('FT123456'), 'FT123456');
    });
  });

  group('PaymentReceiptOcrParser (on-device prefill only)', () {
    const receipt = '''
CBE Birr
Payment Receipt
Transaction ID: FT261229ABCD1234
Date: 2026-12-29 13:45
From: Abebe Kebede
Phone: 0911223344
Payer Account: 1*******9123
To: Scan Business
Receiver Account: 100012345678
Amount: ETB 1,250.50
Fee: ETB 5.00
Balance: ETB 9,999.00
''';

    test('extracts editable fields conservatively', () {
      final draft = PaymentReceiptOcrParser.parse(receipt);
      expect(draft.providerId, 'cbe');
      expect(draft.transactionRef, 'FT261229ABCD1234');
      expect(draft.amountEtb, '1250.50');
      expect(draft.payerName, 'Abebe Kebede');
      expect(draft.payerPhone, '+251911223344');
      expect(draft.payerAccountMasked, '1*******9123');
      expect(draft.receiverName, 'Scan Business');
      expect(draft.receiverAccountMasked, '****5678');
      // 2026-12-29 13:45 Addis Ababa = 10:45 UTC.
      expect(draft.transactionAt, DateTime.utc(2026, 12, 29, 10, 45));
    });

    test('masks full account numbers instead of keeping raw values', () {
      const raw = '''
Telebirr
Transaction No: TB123456789
From: Hana Tesfaye
Ph 0912345678
Payer Account: 1000123456789
Amount: 250.00 ETB
To: Wafa Shop
Account Number: 998877665544
''';
      final draft = PaymentReceiptOcrParser.parse(raw);
      expect(draft.providerId, 'telebirr');
      expect(draft.amountEtb, '250.00');
      expect(draft.payerAccountMasked, '****6789');
      expect(draft.receiverAccountMasked, '****5544');
      expect(draft.payerAccountMasked, isNot(contains('1000123456789')));
      expect(draft.receiverAccountMasked, isNot(contains('998877665544')));
    });

    test('does not treat fees or balances as the payment amount', () {
      const raw = '''
Awash Bank
Receipt
Fee: ETB 25.00
Balance: ETB 4,000.00
Amount: ETB 400.00
Ref No: AW123456
''';
      final draft = PaymentReceiptOcrParser.parse(raw);
      expect(draft.providerId, 'awash');
      expect(draft.amountEtb, '400.00');
      expect(draft.transactionRef, 'AW123456');
    });

    test('returns an empty draft for unreadable text', () {
      final draft = PaymentReceiptOcrParser.parse('   ');
      expect(draft.providerId, isNull);
      expect(draft.amountEtb, isNull);
      expect(draft.transactionRef, isNull);
    });
  });

  group('Scan Payment DTO parsing', () {
    test('parses scan result status, conflicts and candidates', () {
      final result = PaymentScanResult.fromJson({
        'payment': {
          'id': 'p1',
          'businessId': 'b1',
          'providerId': 'cbe',
          'providerName': 'Commercial Bank of Ethiopia',
          'senderId': 'SCAN',
          'transactionRef': null,
          'amountEtb': '333.00',
          'transactionAt': '2026-12-29T10:00:00.000Z',
          'receivedAt': '2026-12-29T10:00:00.000Z',
          'status': 'PENDING',
          'verificationStatus': 'UNVERIFIED',
          'matchStatus': 'MANUAL',
          'rewardStatus': 'NOT_AWARDED',
          'coinsAwarded': 0,
          'source': 'SCAN',
          'scannedAt': '2026-12-29T10:01:00.000Z',
          'scannedByName': 'Active Staff',
          'smsMatched': false,
          'receiverMatchStatus': 'MATCHED_HINT',
          'scanStatus': 'NEEDS_OWNER_REVIEW',
          'createdAt': '2026-12-29T10:01:00.000Z',
          'updatedAt': '2026-12-29T10:01:00.000Z',
        },
        'scanStatus': 'NEEDS_OWNER_REVIEW',
        'duplicate': false,
        'conflicts': ['NO_TRANSACTION_REFERENCE'],
        'candidates': [
          {
            'id': 'p2',
            'businessId': 'b1',
            'providerId': 'cbe',
            'providerName': 'Commercial Bank of Ethiopia',
            'transactionRef': 'FT12345678',
            'amountEtb': '333.00',
            'transactionAt': '2026-12-29T10:00:00.000Z',
            'receivedAt': '2026-12-29T10:00:00.000Z',
            'status': 'REWARDED',
            'verificationStatus': 'VERIFIED',
            'source': 'SMS',
            'smsMatched': true,
            'scanStatus': 'REWARDED',
          },
        ],
      });
      expect(result.scanStatus, 'NEEDS_OWNER_REVIEW');
      expect(result.conflicts, ['NO_TRANSACTION_REFERENCE']);
      expect(result.payment.source, 'SCAN');
      expect(result.payment.smsMatched, isFalse);
      expect(result.payment.receiverMatchStatus, 'MATCHED_HINT');
      expect(result.candidates.single.source, 'SMS');
      expect(result.candidates.single.smsMatched, isTrue);
    });

    test('parses prior rewarded payments shown before scan approval', () {
      final payment = PaymentItem.fromJson({
        'id': 'p1',
        'businessId': 'b1',
        'providerId': 'cbe',
        'providerName': 'Commercial Bank of Ethiopia',
        'senderId': 'SCAN',
        'transactionRef': 'SCANREF001',
        'amountEtb': '310.00',
        'transactionAt': '2026-12-29T10:00:00.000Z',
        'receivedAt': '2026-12-29T10:01:00.000Z',
        'status': 'PENDING',
        'verificationStatus': 'UNVERIFIED',
        'matchStatus': 'MANUAL',
        'rewardStatus': 'NOT_AWARDED',
        'source': 'SCAN',
        'coinsAwarded': 0,
        'priorRewardedPayments': [
          {
            'id': 'prior-1',
            'businessId': 'b1',
            'providerId': 'cbe',
            'providerName': 'Commercial Bank of Ethiopia',
            'transactionRef': 'PRIOR001',
            'amountEtb': '200.00',
            'transactionAt': '2026-12-10T10:00:00.000Z',
            'receivedAt': '2026-12-10T10:00:00.000Z',
            'status': 'REWARDED',
            'verificationStatus': 'VERIFIED',
            'source': 'SMS',
            'smsMatched': true,
            'scanStatus': 'REWARDED',
            'customerName': 'Prior Customer',
          },
        ],
        'createdAt': '2026-12-29T10:01:00.000Z',
        'updatedAt': '2026-12-29T10:01:00.000Z',
      });
      expect(payment.priorRewardedPayments, hasLength(1));
      expect(payment.priorRewardedPayments.single.id, 'prior-1');
      expect(payment.priorRewardedPayments.single.amountEtb, '200.00');
    });

    test('serializes scan request fields without empty optional values', () {
      final request = PaymentScanRequest(
        captureType: 'QR',
        providerId: 'cbe',
        amountEtb: '500.00',
        transactionAt: DateTime.utc(2026, 12, 29, 10),
        idempotencyKey: 'scan-12345678',
        transactionRef: 'FT12345678',
        payerName: 'Abebe',
        customerPhone: '+251911223344',
      );
      final json = request.toJson();
      expect(json['captureType'], 'QR');
      expect(json['providerId'], 'cbe');
      expect(json['transactionRef'], 'FT12345678');
      expect(json.containsKey('receiverAccount'), isFalse);
      expect(json.containsKey('customerId'), isFalse);
    });
  });
}
