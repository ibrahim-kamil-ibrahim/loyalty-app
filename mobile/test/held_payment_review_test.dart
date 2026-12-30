import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:loyalty/features/owner/presentation/widgets/held_payment_review_card.dart';
import 'package:loyalty/l10n/generated/app_localizations.dart';

void main() {
  testWidgets('held payment review shows both records side by side with both actions',
      (tester) async {
    final held = PaymentItem.fromJson({
      'id': 'held-1',
      'businessId': 'biz-1',
      'providerId': 'cbe',
      'providerName': 'Commercial Bank of Ethiopia',
      'senderId': 'CBE',
      'transactionRef': 'FT2012134AB',
      'amountEtb': '500.00',
      'transactionAt': '2026-12-29T10:00:00.000Z',
      'receivedAt': '2026-12-29T10:01:00.000Z',
      'status': 'PENDING',
      'verificationStatus': 'VERIFIED',
      'matchStatus': 'MATCHED',
      'rewardStatus': 'NOT_PROCESSED',
      'customerId': 'c1',
      'customerName': 'Held SMS Customer',
      'failureReason': 'SIMILAR_SCAN_PAYMENT_FOUND',
      'source': 'SMS',
      'coinsAwarded': 0,
      'createdAt': '2026-12-29T10:01:00.000Z',
      'updatedAt': '2026-12-29T10:01:00.000Z',
    });
    final candidate = PaymentCandidate.fromJson({
      'id': 'scan-1',
      'businessId': 'biz-1',
      'providerId': 'cbe',
      'providerName': 'Commercial Bank of Ethiopia',
      'transactionRef': 'FT2O12I34AB',
      'amountEtb': '450.00',
      'transactionAt': '2026-12-29T09:30:00.000Z',
      'receivedAt': '2026-12-29T09:31:00.000Z',
      'status': 'REWARDED',
      'verificationStatus': 'VERIFIED',
      'source': 'SCAN',
      'smsMatched': false,
      'scanStatus': 'REWARDED',
      'customerName': 'Scanned Customer',
    });

    var sameTapped = 0;
    var separateTapped = 0;
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('en'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: SingleChildScrollView(
            child: HeldPaymentReviewCard(
              payment: held,
              candidate: candidate,
              onSamePayment: () => sameTapped++,
              onSeparatePayment: () => separateTapped++,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Held payment review'), findsOneWidget);
    expect(find.text('This payment'), findsOneWidget);
    expect(find.text('Scanned payment'), findsOneWidget);
    expect(find.text('ETB 500.00'), findsOneWidget);
    expect(find.text('ETB 450.00'), findsOneWidget);
    expect(find.text('FT2012134AB'), findsOneWidget);
    expect(find.text('FT2O12I34AB'), findsOneWidget);
    expect(find.text('2026-12-29 13:00'), findsOneWidget);
    expect(find.text('2026-12-29 12:30'), findsOneWidget);
    expect(find.text('Held SMS Customer'), findsOneWidget);
    expect(find.text('Scanned Customer'), findsOneWidget);

    await tester.tap(find.text('Same payment'));
    await tester.pump();
    expect(sameTapped, 1);
    await tester.tap(find.text('Separate payment'));
    await tester.pump();
    expect(separateTapped, 1);
  });
}
