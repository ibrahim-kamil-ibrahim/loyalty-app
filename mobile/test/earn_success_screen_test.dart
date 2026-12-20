import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:loyalty/features/staff/domain/staff_models.dart';
import 'package:loyalty/features/staff/presentation/earn_success_screen.dart';
import 'package:loyalty/l10n/generated/app_localizations.dart';

/// Pumps [EarnSuccessScreen] in a minimal router + l10n harness (the screen is
/// a plain StatefulWidget, so no Riverpod overrides are needed).
Future<void> _pumpSuccess(WidgetTester tester, EarnOutcome outcome) async {
  final router = GoRouter(
    initialLocation: '/staff/success',
    routes: [
      GoRoute(path: '/staff/success', builder: (_, _) => EarnSuccessScreen(outcome: outcome)),
      GoRoute(path: '/staff', builder: (_, _) => const Scaffold(body: Text('hub'))),
    ],
  );

  await tester.pumpWidget(
    MaterialApp.router(
      locale: const Locale('en'),
      supportedLocales: AppLocalizations.supportedLocales,
      localizationsDelegates: const [
        AppLocalizations.delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      routerConfig: router,
    ),
  );
  await tester.pumpAndSettle();
}

/// Fires the screen's auto-return timer so no timer is pending at teardown.
Future<void> _letAutoReturnFire(WidgetTester tester) async {
  await tester.pump(const Duration(seconds: 3));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('says the award was capped when a limit applied', (tester) async {
    await _pumpSuccess(
      tester,
      const EarnOutcome(
        queued: false,
        amountEtb: '1000.00',
        coins: 5,
        balanceAfter: 15,
        cappedBy: 'maxCoinsPerTransaction',
      ),
    );

    expect(find.textContaining('limit reached'), findsOneWidget);

    await _letAutoReturnFire(tester);
  });

  testWidgets('shows the normal message when nothing was capped', (tester) async {
    await _pumpSuccess(
      tester,
      const EarnOutcome(
        queued: false,
        amountEtb: '1000.00',
        coins: 10,
        balanceAfter: 10,
      ),
    );

    expect(find.textContaining('limit reached'), findsNothing);
    expect(find.textContaining('coins for'), findsOneWidget);
    expect(find.text('Customer unlocked redeeming!'), findsNothing);

    await _letAutoReturnFire(tester);
  });

  testWidgets('shows unlocked banner when activatedNow is true', (tester) async {
    await _pumpSuccess(
      tester,
      const EarnOutcome(
        queued: false,
        amountEtb: '1000.00',
        coins: 25,
        balanceAfter: 205,
        activatedNow: true,
      ),
    );

    expect(find.text('Customer unlocked redeeming!'), findsOneWidget);

    await _letAutoReturnFire(tester);
  });
}
