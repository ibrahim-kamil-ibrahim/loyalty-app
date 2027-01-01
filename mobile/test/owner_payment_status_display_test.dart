import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/features/owner/application/owner_business_controller.dart';
import 'package:loyalty/features/owner/data/owner_api.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:loyalty/features/owner/presentation/owner_payment_detail_screen.dart';
import 'package:loyalty/l10n/generated/app_localizations.dart';

class _FakeOwnerApi extends OwnerApi {
  _FakeOwnerApi(this.item, {this.evidence}) : super(Dio());

  final PaymentItem item;
  final PaymentEvidenceSummary? evidence;

  @override
  Future<PaymentItem> payment(String businessId, String paymentId) async => item;

  @override
  Future<List<PaymentReceivingAccount>> receivingAccounts(String businessId) async =>
      const [];

  @override
  Future<PaymentEvidenceSummary> paymentEvidence(String businessId, String paymentId) async =>
      evidence ??
      PaymentEvidenceSummary(
        paymentId: paymentId,
        evidenceStatus: 'NOT_PROVIDED',
        items: const [],
      );

  @override
  Future<Uint8List> paymentEvidenceImage(
    String businessId,
    String paymentId,
    String evidenceId,
  ) async {
    return base64Decode(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAumA+X4AAAAASUVORK5CYII=',
    );
  }
}

PaymentItem _payment({
  required String rewardStatus,
  String? rewardReason,
  int coinsAwarded = 0,
  String? receiptUrl,
  String? fsNo,
  String? workflowStage,
}) =>
    PaymentItem.fromJson({
      'receiptUrl': receiptUrl,
      'fsNo': ?fsNo,
      if (fsNo != null) 'fsOrderId': 'fs-1',
      'workflowStage': ?workflowStage,
      'id': 'p1',
      'businessId': 'biz-1',
      'providerId': 'ebirr',
      'providerName': 'Ebirr',
      'senderId': 'EBIRR',
      'transactionRef': '803055696584',
      'amountEtb': '5.00',
      'transactionAt': '2026-12-30T17:45:27.000Z',
      'receivedAt': '2026-12-30T17:45:27.000Z',
      'status': 'VERIFIED',
      'verificationStatus': 'VERIFIED',
      'matchStatus': 'MATCHED',
      'rewardStatus': rewardStatus,
      'rewardReason': rewardReason,
      'customerId': 'c1',
      'customerName': 'Ibrahim kamil Ibrahim',
      'customerPhone': '+251980030903',
      'customerCode': 'JH-AA001',
      'coinsAwarded': coinsAwarded,
      'createdAt': '2026-12-30T17:45:27.000Z',
      'updatedAt': '2026-12-30T17:45:27.000Z',
    });

Future<void> _pump(
  WidgetTester tester,
  PaymentItem item, {
  PaymentEvidenceSummary? evidence,
}) async {
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        activeOwnerBusinessIdProvider.overrideWithValue('biz-1'),
        ownerApiProvider.overrideWithValue(_FakeOwnerApi(item, evidence: evidence)),
      ],
      child: MaterialApp(
        locale: const Locale('en'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: const OwnerPaymentDetailScreen(paymentId: 'p1'),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('shows verified payment and NO_REWARD independently without a retry button',
      (tester) async {
    await _pump(
      tester,
      _payment(rewardStatus: 'NO_REWARD', rewardReason: 'AMOUNT_TOO_SMALL'),
    );

    expect(find.text('Verified'), findsOneWidget);
    expect(find.text('Reward: No reward'), findsOneWidget);
    expect(find.text('NO_REWARD'), findsOneWidget);
    expect(find.text('0 coins'), findsOneWidget);
    expect(find.text('Below minimum reward threshold.'), findsOneWidget);
    await tester.drag(find.byType(ListView), const Offset(0, -1600));
    await tester.pumpAndSettle();
    expect(find.text('Process reward'), findsNothing);
    expect(find.text('Retry safe processing'), findsNothing);
    expect(find.text('Failed'), findsNothing);
  });

  testWidgets('verified payment requires FS No selection before automatic reward', (tester) async {
    await _pump(
      tester,
      _payment(rewardStatus: 'NOT_PROCESSED'),
    );

    expect(
      find.text('Verified — select FS No (Order ID) to award coins'),
      findsOneWidget,
    );
    await tester.scrollUntilVisible(
      find.text('Select FS No (Order ID)'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(
      find.text('A valid FS No (Order ID) is required before coins can be awarded.'),
      findsWidgets,
    );
    expect(find.text('Select FS No (Order ID)'), findsOneWidget);
    expect(find.text('Process reward'), findsNothing);
  });

  testWidgets('shows linked FS No details on the payment', (tester) async {
    await _pump(
      tester,
      _payment(
        rewardStatus: 'REWARDED',
        coinsAwarded: 5,
        fsNo: 'FS-2027-0009',
        workflowStage: 'REWARDED',
      ),
    );

    await tester.scrollUntilVisible(
      find.text('FS-2027-0009'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('FS-2027-0009'), findsOneWidget);
    expect(find.text('FS No selected. Coins are awarded automatically when all checks pass.'), findsOneWidget);
  });

  testWidgets('shows recoverable REWARD_FAILED with reward retry only', (tester) async {
    await _pump(
      tester,
      _payment(
        rewardStatus: 'REWARD_FAILED',
        rewardReason: 'COIN_RULE_NOT_CONFIGURED',
        fsNo: 'FS-2027-0001',
      ),
    );

    expect(find.text('Verified'), findsOneWidget);
    expect(find.text('Reward: Reward failed'), findsOneWidget);
    expect(find.text('REWARD_FAILED'), findsOneWidget);
    expect(
      find.text('Coin rule is not configured. Retry after updating coin rules.'),
      findsOneWidget,
    );
    await tester.drag(find.byType(ListView), const Offset(0, -1600));
    await tester.pumpAndSettle();
    expect(find.text('Retry safe processing'), findsOneWidget);
    expect(find.text('Failed'), findsNothing);
  });

  testWidgets('shows optional customer evidence status separately from payment status',
      (tester) async {
    final evidence = PaymentEvidenceSummary.fromJson({
      'paymentId': 'p1',
      'evidenceStatus': 'MISMATCHED',
      'data': [
        {
          'id': 'ev-1',
          'paymentId': 'p1',
          'businessId': 'biz-1',
          'evidenceMatchStatus': 'MISMATCHED',
          'imageUrl': '/api/v1/businesses/biz-1/payments/p1/evidence/ev-1/image',
          'imageMimeType': 'image/png',
          'imageSize': 68,
          'ocrExtractedData': {
            'transactionRef': '803055696585',
            'amountEtb': '7.00',
            'senderPhone': '+251980030903',
            'receiverName': 'KAAFI',
            'direction': 'RECEIVED',
            'transactionStatus': 'CONFIRMED',
          },
          'ocrConfidence': 0.93,
          'mismatchReasons': ['TRANSACTION_REFERENCE_MISMATCH', 'AMOUNT_MISMATCH'],
          'missingFields': [],
          'comparisonResults': [
            {
              'field': 'transactionRef',
              'expected': '803055696584',
              'actual': '803055696585',
              'matched': false,
              'reason': 'TRANSACTION_REFERENCE_MISMATCH',
            },
          ],
          'createdAt': '2026-12-30T18:00:00.000Z',
          'updatedAt': '2026-12-30T18:00:01.000Z',
        },
      ],
    });

    await _pump(
      tester,
      _payment(rewardStatus: 'NO_REWARD', rewardReason: 'AMOUNT_TOO_SMALL'),
      evidence: evidence,
    );

    await tester.scrollUntilVisible(
      find.text('Optional - Customer screenshot is not required for automatic payment verification.'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(
      find.text('Optional - Customer screenshot is not required for automatic payment verification.'),
      findsOneWidget,
    );
    expect(find.text('Evidence status: Mismatched'), findsOneWidget);
    expect(find.text('• Transaction reference differs from the owner SMS.'), findsOneWidget);
    expect(find.text('• Amount differs from the owner SMS.'), findsOneWidget);
    expect(find.text('Retry OCR'), findsNothing);
    expect(find.text('Upload Customer SMS Screenshot'), findsOneWidget);
    expect(find.text('Take Photo'), findsOneWidget);
    expect(find.text('Review Evidence'), findsOneWidget);
  });

  testWidgets('shows one primary status, localized labels, payer vs matched customer, and receiving-account action',
      (tester) async {
    final item = PaymentItem.fromJson({
      'id': 'p1',
      'businessId': 'biz-1',
      'providerId': 'telebirr',
      'providerName': 'Telebirr',
      'senderId': 'SCAN',
      'source': 'SCAN',
      'amountEtb': '100.00',
      'transactionAt': '2027-01-01T07:47:39.000Z',
      'receivedAt': '2027-01-01T07:50:00.000Z',
      'status': 'PENDING',
      'verificationStatus': 'UNVERIFIED',
      'matchStatus': 'UNMATCHED',
      'rewardStatus': 'NOT_PROCESSED',
      'customerName': 'Firomsa Abdi',
      'customerPhone': '+251903213990',
      'payerName': 'Firomsa Abdi',
      'payerPhone': '+251903213990',
      'matchedCustomerId': null,
      'receiverName': 'Adam',
      'receiverMatchStatus': 'MISMATCH',
      'failureReason': 'RECEIVER_ACCOUNT_MISMATCH',
      'classification': 'INCOMING_PAYMENT',
      'receiptVerification': {
        'outcome': 'MANUAL_REVIEW',
        'reasonCode': 'RECEIVER_ACCOUNT_MISMATCH',
        'reasons': ['RECEIVER_ACCOUNT_MISMATCH'],
        'receipt': {'status': 'PARSED', 'host': 'transactioninfo.ethiotelecom.et'},
        'verifiedAt': '2027-01-01T07:50:01.000Z',
      },
      'createdAt': '2027-01-01T07:50:00.000Z',
      'updatedAt': '2027-01-01T07:50:01.000Z',
    });
    await _pump(tester, item);

    expect(find.text('Pending review'), findsOneWidget);
    expect(find.text('Reward: Not processed'), findsOneWidget);
    expect(find.textContaining('The receiver does not match'), findsWidgets);
    expect(find.text('Configure Receiving Account'), findsOneWidget);
    expect(find.text('Match customer'), findsWidgets);
    expect(find.text('Sender'), findsNothing); // never "Sender: SCAN"
    expect(find.text('Payer detected'), findsOneWidget);
    expect(find.text('Matched customer'), findsOneWidget);
    expect(find.text('Not matched'), findsWidgets);
    expect(find.textContaining('UNVERIFIED'), findsNothing);
    expect(find.textContaining('UNMATCHED'), findsNothing);
    expect(find.text('SMS received'), findsNothing);
    expect(find.text('Uploaded at'), findsOneWidget);
  });

  testWidgets('shows duplicate outcome without manual-review text or Process Reward',
      (tester) async {
    final item = PaymentItem.fromJson({
      'id': 'p2',
      'businessId': 'biz-1',
      'providerId': 'telebirr',
      'providerName': 'Telebirr',
      'senderId': 'SCAN',
      'source': 'SCAN',
      'amountEtb': '100.00',
      'transactionAt': '2027-01-01T07:47:39.000Z',
      'receivedAt': '2027-01-01T07:50:00.000Z',
      'status': 'DUPLICATE',
      'verificationStatus': 'UNVERIFIED',
      'matchStatus': 'UNMATCHED',
      'rewardStatus': 'NOT_PROCESSED',
      'failureReason': 'DUPLICATE_REFERENCE',
      'receiptVerification': {
        'outcome': 'DUPLICATE',
        'reasonCode': 'DUPLICATE_REFERENCE',
        'reasons': ['DUPLICATE_REFERENCE'],
        'receipt': {'status': 'NOT_CHECKED'},
        'verifiedAt': '2027-01-01T07:50:01.000Z',
      },
      'createdAt': '2027-01-01T07:50:00.000Z',
      'updatedAt': '2027-01-01T07:50:01.000Z',
    });
    await _pump(tester, item);

    expect(find.text('Duplicate'), findsOneWidget);
    expect(
      find.text(
        'This reference has already been used at your business. No new reward will be created.',
      ),
      findsOneWidget,
    );
    expect(find.textContaining('Review this payment manually'), findsNothing);
    expect(find.text('Process reward'), findsNothing);
  });

  testWidgets('shows OCR text, localized deduplicated missing fields and crop action', (tester) async {
    final evidence = PaymentEvidenceSummary.fromJson({
      'paymentId': 'p1',
      'evidenceStatus': 'MANUAL_REVIEW',
      'data': [
        {
          'id': 'ev-ocr',
          'paymentId': 'p1',
          'businessId': 'biz-1',
          'evidenceMatchStatus': 'MANUAL_REVIEW',
          'imageUrl': '/api/v1/businesses/biz-1/payments/p1/evidence/ev-ocr/image',
          'imageMimeType': 'image/png',
          'imageSize': 68,
          'ocrExtractedData': {
            'transactionRef': null,
            'amountEtb': null,
            'direction': 'UNKNOWN',
            'transactionStatus': 'UNKNOWN',
          },
          'ocrText': 'EBIRR-KAAFI-> Id: 803064047508 partial text',
          'ocrConfidence': 0.42,
          'mismatchReasons': [],
          'missingFields': [
            'AMOUNT',
            'DIRECTION',
            'RECEIVER_EVIDENCE',
            'SENDER_NAME',
            'SENDER_PHONE',
            'TRANSACTION_DATE',
            'TRANSACTION_REFERENCE',
            'TRANSACTION_STATUS',
          ],
          'comparisonResults': [],
          'createdAt': '2026-12-30T18:00:00.000Z',
          'updatedAt': '2026-12-30T18:00:01.000Z',
        },
      ],
    });
    await _pump(
      tester,
      _payment(rewardStatus: 'NO_REWARD', rewardReason: 'AMOUNT_TOO_SMALL'),
      evidence: evidence,
    );
    await tester.scrollUntilVisible(
      find.text('Extracted text'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Extracted text'), findsOneWidget);
    expect(find.text('EBIRR-KAAFI-> Id: 803064047508 partial text'), findsOneWidget);
    expect(find.textContaining('Amount was not found'), findsOneWidget);
    expect(find.textContaining('Transaction reference was not found'), findsOneWidget);
    expect(find.textContaining('Transaction status or direction is missing'), findsOneWidget);
    expect(find.textContaining('Sender identity evidence is missing'), findsOneWidget);
    expect(find.textContaining('Receiver evidence is missing'), findsOneWidget);
    expect(find.textContaining('Transaction date is missing'), findsOneWidget);
    expect(find.textContaining('UNKNOWN'), findsNothing);
    expect(find.text('Crop photo'), findsOneWidget);
  });

  testWidgets('shows customer payer evidence and trusted owner confirmation separately with dual-match explanation',
      (tester) async {
    final evidence = PaymentEvidenceSummary.fromJson({
      'paymentId': 'p1',
      'evidenceStatus': 'MATCHED',
      'data': [
        {
          'id': 'ev-dual',
          'paymentId': 'p1',
          'businessId': 'biz-1',
          'evidenceRole': 'CUSTOMER_PAYER_EVIDENCE',
          'evidenceMatchStatus': 'MATCHED',
          'imageUrl': '/api/v1/businesses/biz-1/payments/p1/evidence/ev-dual/image',
          'imageMimeType': 'image/png',
          'imageSize': 68,
          'ocrExtractedData': {
            'transactionRef': '803064047508',
            'amountEtb': '100.00',
            'senderName': 'Ibrahim kamil Ibrahim',
            'direction': 'OUTGOING',
            'transactionStatus': 'CONFIRMED',
            'providerId': 'ebirr',
          },
          'ocrText': 'You sent ETB100 to Adam',
          'ocrConfidence': 0.93,
          'mismatchReasons': [],
          'missingFields': [],
          'comparisonResults': [],
          'createdAt': '2026-12-30T18:00:00.000Z',
          'updatedAt': '2026-12-30T18:00:01.000Z',
        },
      ],
    });
    final item = PaymentItem.fromJson({
      'id': 'p1',
      'businessId': 'biz-1',
      'providerId': 'ebirr',
      'providerName': 'Ebirr',
      'senderId': 'EBIRR',
      'transactionRef': '803064047508',
      'amountEtb': '100.00',
      'transactionAt': '2026-12-30T17:45:27.000Z',
      'receivedAt': '2026-12-30T17:45:27.000Z',
      'status': 'VERIFIED',
      'verificationStatus': 'VERIFIED',
      'matchStatus': 'MATCHED',
      'rewardStatus': 'NOT_PROCESSED',
      'evidenceStatus': 'MATCHED',
      'customerId': 'c1',
      'customerName': 'Ibrahim kamil Ibrahim',
      'customerPhone': '+251980030903',
      'payerName': 'Ibrahim kamil Ibrahim',
      'payerPhone': '+251980030903',
      'receiverName': 'Adam',
      'receiverAccountMasked': '****6789',
      'smsMatched': true,
      'ownerReceiverEvidence': {
        'trusted': true,
        'direction': 'RECEIVED',
        'source': 'TRUSTED_OWNER_SMS',
        'status': 'TRUSTED_VERIFIED',
      },
      'customerPayerEvidence': {
        'present': true,
        'status': 'MATCHED',
        'awaitingOwnerConfirmation': false,
      },
      'coinsAwarded': 0,
      'createdAt': '2026-12-30T17:45:27.000Z',
      'updatedAt': '2026-12-30T17:45:27.000Z',
    });
    await _pump(tester, item, evidence: evidence);
    await tester.scrollUntilVisible(
      find.text('Customer payment evidence matches the trusted owner confirmation.'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Owner bank/wallet confirmation'), findsOneWidget);
    expect(find.text('Customer payment evidence'), findsOneWidget);
    expect(find.text('Trusted owner incoming SMS verified'), findsWidgets);
    expect(
      find.text('Customer payment evidence matches the trusted owner confirmation.'),
      findsOneWidget,
    );
    expect(find.text('Incoming (received)'), findsWidgets);
    expect(find.text('Outgoing (sent)'), findsWidgets);
    expect(find.text('Customer name'), findsOneWidget);
    expect(find.text('OCR confidence'), findsOneWidget);
    expect(find.textContaining('ETB 100.00'), findsWidgets);
  });

  testWidgets('shows pending confirmation and awaiting owner SMS explanation', (tester) async {
    final evidence = PaymentEvidenceSummary.fromJson({
      'paymentId': 'p1',
      'evidenceStatus': 'MANUAL_REVIEW',
      'data': [
        {
          'id': 'ev-pending',
          'paymentId': 'p1',
          'businessId': 'biz-1',
          'evidenceRole': 'CUSTOMER_PAYER_EVIDENCE',
          'evidenceMatchStatus': 'MANUAL_REVIEW',
          'imageUrl': '/api/v1/businesses/biz-1/payments/p1/evidence/ev-pending/image',
          'imageMimeType': 'image/png',
          'imageSize': 68,
          'ocrExtractedData': {
            'transactionRef': 'EA15GGT9FP',
            'amountEtb': '100.00',
            'direction': 'OUTGOING',
            'transactionStatus': 'CONFIRMED',
            'providerId': 'telebirr',
          },
          'ocrText': 'You have transferred ETB 100.00 to Adam',
          'ocrConfidence': 0.95,
          'mismatchReasons': [],
          'missingFields': ['OWNER_RECEIVER_EVIDENCE'],
          'comparisonResults': [],
          'createdAt': '2026-12-30T18:00:00.000Z',
          'updatedAt': '2026-12-30T18:00:01.000Z',
        },
      ],
    });
    final item = PaymentItem.fromJson({
      'id': 'p1',
      'businessId': 'biz-1',
      'providerId': 'telebirr',
      'providerName': 'Telebirr',
      'senderId': 'SCAN',
      'source': 'SCAN',
      'transactionRef': 'EA15GGT9FP',
      'amountEtb': '100.00',
      'transactionAt': '2026-12-30T17:45:27.000Z',
      'receivedAt': '2026-12-30T17:45:27.000Z',
      'status': 'PENDING_CONFIRMATION',
      'verificationStatus': 'UNVERIFIED',
      'matchStatus': 'UNMATCHED',
      'rewardStatus': 'NOT_PROCESSED',
      'evidenceStatus': 'MANUAL_REVIEW',
      'payerName': 'Firomsa',
      'receiverName': 'Adam',
      'smsMatched': false,
      'ownerReceiverEvidence': {
        'trusted': false,
        'status': 'AWAITING_TRUSTED_OWNER_SMS',
      },
      'customerPayerEvidence': {
        'present': true,
        'status': 'MANUAL_REVIEW',
        'awaitingOwnerConfirmation': true,
      },
      'coinsAwarded': 0,
      'createdAt': '2026-12-30T17:45:27.000Z',
      'updatedAt': '2026-12-30T17:45:27.000Z',
    });
    await _pump(tester, item, evidence: evidence);
    expect(find.text('Waiting for owner incoming SMS'), findsWidgets);
    await tester.scrollUntilVisible(
      find.text(
        'Customer payment evidence received. Payment will be verified only after the trusted owner incoming SMS arrives.',
      ),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Customer payment evidence'), findsOneWidget);
    expect(
      find.text(
        'Customer payment evidence received. Payment will be verified only after the trusted owner incoming SMS arrives.',
      ),
      findsOneWidget,
    );
    expect(find.text('Waiting for trusted owner incoming SMS'), findsWidgets);
    expect(find.text('Process reward'), findsNothing);
  });

  testWidgets('shows the payment receipt link with safe Open receipt action', (tester) async {
    const url = 'https://transactioninfo.ethiotelecom.et/receipt/TST12345';
    await _pump(
      tester,
      _payment(rewardStatus: 'NO_REWARD', receiptUrl: url),
    );

    await tester.scrollUntilVisible(
      find.text('Receipt link'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Receipt link'), findsOneWidget);
    expect(find.text('Open receipt'), findsOneWidget);
    final urlText = tester.widget<Text>(
      find.byKey(const ValueKey('owner-receipt-link-url')),
    );
    expect(urlText.textSpan?.toPlainText(), url);
    final button = tester.widget<FilledButton>(
      find.byKey(const ValueKey('owner-receipt-open-button')),
    );
    expect(button.onPressed, isNotNull);
  });
}
