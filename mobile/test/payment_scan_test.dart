import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/features/owner/data/owner_api.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:loyalty/features/owner/domain/payment_providers.dart';
import 'package:loyalty/features/owner/domain/payment_scan.dart';
import 'package:loyalty/features/owner/domain/payment_shared_input.dart';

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

  group('PaymentReceiptOcrParser ZamZam date-only regression', () {
    const zamzam = '''
Dear TEST HOTEL, your account *******000000 has been credited with ETB 4,930.00 on 28/12/2026 by TEST HOTEL. Your current balance is ETB 20,000.00.
https://receipt.zamzambank.com.et/receipt/000000000
Make your transactions faster, safer, and easier with the ZamZam Digital App.
Download the app and activate your account. Link:
https://onelink.to/vr2rfd
Thank you for banking with us!''';

    test('keeps date-only, reference, receiver and receipt link from a ZamZam SMS screenshot', () {
      final draft = PaymentReceiptOcrParser.parse(zamzam);
      expect(draft.providerId, 'zamzam');
      expect(draft.amountEtb, '4930.00');
      expect(draft.transactionRef, '000000000');
      expect(draft.transactionAt, isNull);
      expect(draft.transactionDate, '2026-12-28');
      expect(draft.transactionTimeUnknown, isTrue);
      expect(draft.receiverName, 'TEST HOTEL');
      expect(draft.receiverAccountMasked, '*******000000');
      expect(draft.receiptUrl, 'https://receipt.zamzambank.com.et/receipt/000000000');
    });

    test('does not treat "Thank you for banking with us" as the receiver name', () {
      final draft = PaymentReceiptOcrParser.parse(
        'ZamZam Bank: ETB 4,930.00 has been credited to your account on 28/12/2026. '
        'Thank you for banking with us!',
      );
      expect(draft.providerId, 'zamzam');
      expect(draft.receiverName, isNull);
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

    test('parses inline CBE receipt date, names and party account last-4', () {
      const raw =
          'ETB 100.00 has been debited from TEST PAYER ETB-0000 for TEST OWNER ETB-1111 '
          'on Dec 30, 2026 12:56 PM with transaction ID: FT00000TEST. Reason: MB Transfer';
      final draft = PaymentReceiptOcrParser.parse(raw);
      expect(draft.amountEtb, '100.00');
      expect(draft.transactionRef, 'FT00000TEST');
      // Dec 30, 2026 12:56 PM Addis Ababa = 09:56 UTC.
      expect(draft.transactionAt, DateTime.utc(2026, 12, 30, 9, 56));
      expect(draft.payerName, 'TEST PAYER');
      expect(draft.payerAccountMasked, '****0000');
      expect(draft.receiverName, 'TEST OWNER');
      expect(draft.receiverAccountMasked, '****1111');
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

    test('does not invent receiver fields when content has none', () {
      final draft = PaymentReceiptOcrParser.parse('''
Telebirr
Transaction ID: TB12345678
Amount: ETB 100.00
From: Abebe Kebede
''');
      expect(draft.receiverName, isNull);
      expect(draft.receiverAccountMasked, isNull);
    });
  });

  group('Shared/pasted SMS text (untrusted scan prefill)', () {
    final registry = PaymentProviderRegistry();

    test('parses credit fields but leaves transactionAt null when text has no date', () {
      final result = SharedTextPaymentParser.parse(
        'Telebirr: You have received ETB 500.00 from Abebe Kebede. Transaction ID: TB12345678.',
        registry,
      );
      expect(result.status, SharedTextParseStatus.parsed);
      final prefill = result.prefill!;
      expect(prefill.providerId, 'telebirr');
      expect(prefill.transactionRef, 'TB12345678');
      expect(prefill.amountEtb, '500.00');
      expect(prefill.payerName, 'Abebe Kebede');
      // Change A: never default to "now".
      expect(prefill.transactionAt, isNull);
    });

    test('uses the date found in the message when present', () {
      final result = SharedTextPaymentParser.parse(
        'Telebirr: You have received ETB 500.00 from Abebe Kebede on 2026-12-29 13:45. Transaction ID: TB12345678.',
        registry,
      );
      expect(result.status, SharedTextParseStatus.parsed);
      expect(result.prefill!.transactionAt, DateTime.utc(2026, 12, 29, 10, 45));
    });

    test('blocks an outgoing payer message with payer-message classification', () {
      final result = SharedTextPaymentParser.parse(
        'Telebirr: You have paid ETB 100.00 to Abebe Kebede. Transaction ID: TB87654321.',
        registry,
      );
      expect(result.status, SharedTextParseStatus.outgoingPayerMessage);
      expect(result.reason, 'OUTGOING_PAYMENT');
    });

    test('blocks failed and reversed messages without manual-entry classification', () {
      final result = SharedTextPaymentParser.parse(
        'Telebirr: Payment failed. Amount: ETB 100.00. Reference: TB22222222',
        registry,
      );
      expect(result.status, SharedTextParseStatus.blocked);
      expect(result.prefill, isNull);
    });

    test('marks unknown provider and missing amount as unrecognized', () {
      final unknown = SharedTextPaymentParser.parse(
        'UnknownWallet: You have received ETB 100.00 from Abebe',
        registry,
      );
      expect(unknown.status, SharedTextParseStatus.unrecognized);
      expect(unknown.reason, 'UNKNOWN_PROVIDER');

      final noAmount = SharedTextPaymentParser.parse(
        'Telebirr: Payment notification without an amount. Transaction ID: TB12345678.',
        registry,
      );
      expect(noAmount.status, SharedTextParseStatus.unrecognized);
      expect(noAmount.reason, 'NO_AMOUNT');
    });

    test('rejects text longer than the limit', () {
      final result = SharedTextPaymentParser.parse(
        'Telebirr ${'A' * maxSharedPaymentTextLength}',
        registry,
      );
      expect(result.status, SharedTextParseStatus.blocked);
      expect(result.reason, 'TEXT_TOO_LONG');
    });
  });

  group('Scan trust boundary', () {
    test('shared/pasted scan request never contains SMS-only fields', () async {
      final request = PaymentScanRequest(
        captureType: 'MANUAL',
        providerId: 'telebirr',
        amountEtb: '500.00',
        inputSource: 'PASTE',
        idempotencyKey: 'scan-share-test',
        transactionRef: 'TB12345678',
        evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
      );
      final json = request.toJson();
      expect(json['inputSource'], 'PASTE');
      expect(json['evidenceRole'], 'CUSTOMER_PAYER_EVIDENCE');
      expect(json.containsKey('transactionAt'), isFalse);
      expect(json.containsKey('smsFingerprint'), isFalse);
      expect(json.containsKey('smsDistinctive'), isFalse);
      expect(json.containsKey('clientKey'), isFalse);

      RequestOptions? captured;
      final dio = Dio(
        BaseOptions(
          baseUrl: 'https://example.test',
          validateStatus: (_) => true,
        ),
      );
      dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (options, handler) {
            captured = options;
            handler.resolve(
              Response<Map<String, dynamic>>(
                requestOptions: options,
                statusCode: 200,
                data: {
                  'payment': {
                    'id': 'p1',
                    'businessId': 'b1',
                    'providerId': 'telebirr',
                    'providerName': 'Telebirr',
                    'senderId': 'MANUAL',
                    'amountEtb': '500.00',
                    'transactionAt': '2026-12-29T10:00:00.000Z',
                    'receivedAt': '2026-12-29T10:00:00.000Z',
                    'status': 'PENDING',
                    'verificationStatus': 'UNVERIFIED',
                    'matchStatus': 'UNMATCHED',
                    'rewardStatus': 'NOT_PROCESSED',
                    'source': 'MANUAL',
                    'smsMatched': false,
                    'coinsAwarded': 0,
                    'createdAt': '2026-12-29T10:00:00.000Z',
                    'updatedAt': '2026-12-29T10:00:00.000Z',
                  },
                  'scanStatus': 'NEEDS_OWNER_REVIEW',
                  'duplicate': false,
                  'conflicts': ['SCAN_DATE_MISSING'],
                  'candidates': [],
                },
              ),
            );
          },
        ),
      );
      await OwnerApi(dio).scanPayment('b1', request);
      expect(captured?.path, '/api/v1/businesses/b1/payments/scan');
      expect(captured?.path.contains('/sms/ingest'), isFalse);
      expect(
        (captured?.data as Map<String, dynamic>).containsKey('smsFingerprint'),
        isFalse,
      );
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
          'rewardStatus': 'NOT_PROCESSED',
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
        'rewardStatus': 'NOT_PROCESSED',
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

    test('serializes receipt link and date-only fields for receipt verification', () {
      final request = PaymentScanRequest(
        captureType: 'OCR',
        providerId: 'cbe',
        amountEtb: '1000.00',
        transactionDate: '2026-12-29',
        transactionTimeUnknown: true,
        receiptUrl: 'https://mbreciept.cbe.com.et/v2-TESTTOKEN',
        inputSource: 'SCREENSHOT',
        idempotencyKey: 'verify-12345678',
      );
      final json = request.toJson();
      expect(json['transactionDate'], '2026-12-29');
      expect(json['transactionTimeUnknown'], isTrue);
      expect(json['receiptUrl'], 'https://mbreciept.cbe.com.et/v2-TESTTOKEN');
      expect(json['inputSource'], 'SCREENSHOT');
      expect(json.containsKey('transactionAt'), isFalse);
      expect(json.containsKey('autoProcess'), isFalse);
    });

    test('never serializes autoProcess from scan/receipt verification and keeps classification', () {
      final request = PaymentScanRequest(
        captureType: 'OCR',
        providerId: 'telebirr',
        amountEtb: '500.00',
        idempotencyKey: 'verify-no-auto-12345678',
        classification: 'INCOMING_PAYMENT',
      );
      final json = request.toJson();
      expect(json.containsKey('autoProcess'), isFalse);
      expect(json['classification'], 'INCOMING_PAYMENT');
    });

    test('classifies exact payer-side screenshots as outgoing and incoming SMS as incoming', () {
      expect(
        classifyPaymentTextDirection(
          'EBIRR-KAAFI-> Id: 803064047508, You sent ETB100, Charges:ETB1 with VAT:ETB0.20 '
          'to adam omar yusuf(928078282) at 01/01/27 10:43:48',
        ),
        'OUTGOING_PAYMENT',
      );
      expect(
        classifyPaymentTextDirection(
          '[–EBIRR–COOPay–] Ref: 3074678811 Sent ETB100 to adem omer yusuf(251928078282), '
          'date: 01/01/27 10:44:33',
        ),
        'OUTGOING_PAYMENT',
      );
      expect(
        classifyPaymentTextDirection(
          'Successful -101.00 (ETB) Transaction Time: 2027/01/01 10:47:39 '
          'Transaction Type: Transfer Money Transaction To: Adam Transaction Number: EA15GGT9FP',
        ),
        'OUTGOING_PAYMENT',
      );
      expect(
        classifyPaymentTextDirection(
          '[–EBIRR–COOPay–] Ref:3074678811 Confirmed. ETB100 Received from Firomsa Abdi Kasim '
          '(903213990), Date: 01/01/27 10:44:33',
        ),
        'INCOMING_PAYMENT',
      );
      expect(
        classifyPaymentTextDirection(
          'Dear Adam You have received ETB 100.00 from Firomsa abdi(2519****3990) on '
          '01/01/2027 10:47:39. Your transaction number is EA15GGT9FP.',
        ),
        'INCOMING_PAYMENT',
      );
    });

    test('OCR detects COOPay before EBirr and extracts exact real-device fixtures', () {
      final incoming = PaymentReceiptOcrParser.parse(
        '[–EBIRR–COOPay–] Ref:3074678811 Confirmed. ETB100 Received from Firomsa Abdi Kasim '
        '(903213990), Date: 01/01/27 10:44:33, your new A/C balance is ETB4,960.73 '
        'https://receipt.ebirr.com/coopay/4HldjicrHuLFflodT4crAg',
      );
      expect(incoming.providerId, 'coopay');
      expect(incoming.classification, 'INCOMING_PAYMENT');
      expect(incoming.transactionRef, '3074678811');
      expect(incoming.payerName, 'Firomsa Abdi Kasim');
      expect(incoming.receiverName, isNull);
      expect(incoming.receiptUrl, 'https://receipt.ebirr.com/coopay/4HldjicrHuLFflodT4crAg');

      final ebirrOutgoing = PaymentReceiptOcrParser.parse(
        'EBIRR-KAAFI-> Id: 803064047508, You sent ETB100, Charges:ETB1 with VAT:ETB0.20 '
        'to adam omar yusuf(928078282) at 01/01/27 10:43:48, Your Balance is ETB8,370.24. '
        'https://receipt.ebirr.com/kaafimf/wHU3vzBEOAJ1DVCfpTk6Wg',
      );
      expect(ebirrOutgoing.providerId, 'ebirr');
      expect(ebirrOutgoing.classification, 'OUTGOING_PAYMENT');
      expect(ebirrOutgoing.transactionRef, '803064047508');
      expect(ebirrOutgoing.isOutgoingOrDebit, isTrue);

      final coopayOutgoing = PaymentReceiptOcrParser.parse(
        '[–EBIRR–COOPay–] Ref: 3074678811 Sent ETB100 to adem omer yusuf(251928078282), '
        'date: 01/01/27 10:44:33',
      );
      expect(coopayOutgoing.providerId, 'coopay');
      expect(coopayOutgoing.classification, 'OUTGOING_PAYMENT');
      expect(coopayOutgoing.transactionRef, '3074678811');
    });

    test('parses a receipt verification outcome with reasons and receipt metadata', () {
      final result = PaymentScanResult.fromJson({
        'payment': {
          'id': 'p1',
          'businessId': 'b1',
          'providerId': 'telebirr',
          'providerName': 'Telebirr',
          'senderId': 'SCAN',
          'amountEtb': '500.00',
          'transactionAt': '2026-12-29T10:00:00.000Z',
          'receivedAt': '2026-12-29T10:00:00.000Z',
          'status': 'VERIFIED',
          'verificationStatus': 'VERIFIED',
          'matchStatus': 'MATCHED',
          'rewardStatus': 'NOT_PROCESSED',
          'source': 'SCAN',
          'smsMatched': false,
          'coinsAwarded': 0,
          'createdAt': '2026-12-29T10:00:00.000Z',
          'updatedAt': '2026-12-29T10:00:00.000Z',
        },
        'scanStatus': 'NEEDS_OWNER_REVIEW',
        'duplicate': false,
        'conflicts': [],
        'candidates': [],
        'receiptVerification': {
          'outcome': 'VERIFIED',
          'reasonCode': null,
          'reasons': [],
          'receipt': {
            'status': 'PARSED',
            'host': 'transactioninfo.ethiotelecom.et',
            'urlHash': 'a' * 64,
            'sourceKey': 'telebirr:transactioninfo.ethiotelecom.et:443',
          },
          'verifiedAt': '2026-12-29T10:00:05.000Z',
        },
      });
      expect(result.receiptVerification?.outcome, 'VERIFIED');
      expect(result.receiptVerification?.isVerified, isTrue);
      expect(result.receiptVerification?.receiptHost, 'transactioninfo.ethiotelecom.et');
      expect(result.payment.receiptVerification, isNull);
    });

    test('QR link without a reference is kept as a receipt link for backend review', () {
      final linkOnly = PaymentQrParser.parse('https://example.com/promo');
      expect(linkOnly.found, isFalse);
      expect(linkOnly.hasReceiptLink, isTrue);
      expect(linkOnly.hasResult, isTrue);
      expect(linkOnly.reference, isNull);
      expect(linkOnly.receiptLink, 'https://example.com/promo');

      final withRef = PaymentQrParser.parse(
        'https://mbreciept.cbe.com.et/v2-TEST?ref=FT261229ABCD',
      );
      expect(withRef.found, isTrue);
      expect(withRef.reference, 'FT261229ABCD');
      expect(withRef.receiptLink, contains('mbreciept.cbe.com.et'));
    });
  });
}
