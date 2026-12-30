import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/core/localization/fallback_localizations.dart';
import 'package:loyalty/core/widgets/ui_kit.dart';
import 'package:loyalty/features/wallet/application/wallets_controller.dart';
import 'package:loyalty/features/wallet/data/wallet_repository.dart';
import 'package:loyalty/features/wallet/presentation/transfer_screen.dart';
import 'package:loyalty/l10n/generated/app_localizations.dart';

class _FakeWalletsController extends WalletsController {
  @override
  Future<WalletSnapshot> build() async => const WalletSnapshot(
        [
          Wallet(
            businessId: 'biz-1',
            businessName: 'History Hotel',
            balance: 100,
            joinedAt: '2026-12-28T00:00:00.000Z',
          ),
        ],
        fromCache: false,
      );
}

void main() {
  for (final code in ['en', 'am', 'om', 'so']) {
    testWidgets('$code transfer review shows amount, 10% fee and total debited', (
      tester,
    ) async {
      final l10n = lookupAppLocalizations(Locale(code));
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            walletsControllerProvider.overrideWith(_FakeWalletsController.new),
          ],
          child: MaterialApp(
            locale: Locale(code),
            supportedLocales: AppLocalizations.supportedLocales,
            localizationsDelegates: const [
              AppLocalizations.delegate,
              FallbackMaterialLocalizationsDelegate(),
              FallbackWidgetsLocalizationsDelegate(),
              FallbackCupertinoLocalizationsDelegate(),
              GlobalMaterialLocalizations.delegate,
              GlobalWidgetsLocalizations.delegate,
              GlobalCupertinoLocalizations.delegate,
            ],
            home: const TransferScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final fields = find.byType(TextField);
      expect(fields, findsNWidgets(2));
      await tester.enterText(fields.at(0), '+251911000102');
      await tester.enterText(fields.at(1), '30');
      await tester.pump();

      final sendButton = find.widgetWithText(PrimaryButton, l10n.transferSendButton);
      await tester.ensureVisible(sendButton);
      await tester.tap(sendButton);
      await tester.pumpAndSettle();

      expect(find.text(l10n.transferReviewTitle), findsOneWidget);
      expect(find.text(l10n.transferAmountLabel), findsWidgets);
      expect(find.text(l10n.transferFeeLabel), findsOneWidget);
      expect(find.text(l10n.transferTotalLabel), findsOneWidget);
      expect(find.text('30 ${l10n.walletCoins}'), findsOneWidget);
      expect(find.text('3 ${l10n.walletCoins}'), findsOneWidget);
      expect(find.text('33 ${l10n.walletCoins}'), findsOneWidget);
      expect(find.text('67 ${l10n.walletCoins}'), findsOneWidget);
    });
  }
}
