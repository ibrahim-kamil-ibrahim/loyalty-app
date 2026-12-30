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
  _FakeOwnerApi(this.item) : super(Dio());

  final PaymentItem item;

  @override
  Future<PaymentItem> payment(String businessId, String paymentId) async => item;
}

PaymentItem _payment({
  required String rewardStatus,
  String? rewardReason,
  int coinsAwarded = 0,
}) =>
    PaymentItem.fromJson({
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

Future<void> _pump(WidgetTester tester, PaymentItem item) async {
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        activeOwnerBusinessIdProvider.overrideWithValue('biz-1'),
        ownerApiProvider.overrideWithValue(_FakeOwnerApi(item)),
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

    expect(find.text('Payment: Verified'), findsOneWidget);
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

  testWidgets('shows recoverable REWARD_FAILED with reward retry only', (tester) async {
    await _pump(
      tester,
      _payment(
        rewardStatus: 'REWARD_FAILED',
        rewardReason: 'COIN_RULE_NOT_CONFIGURED',
      ),
    );

    expect(find.text('Payment: Verified'), findsOneWidget);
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
}
