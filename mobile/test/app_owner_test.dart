import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/app.dart';
import 'package:loyalty/core/session/token_storage.dart';
import 'package:loyalty/core/storage/prefs.dart';
import 'package:loyalty/features/auth/data/auth_repository.dart';
import 'package:loyalty/features/auth/domain/app_user.dart';
import 'package:loyalty/features/owner/application/owner_providers.dart';
import 'package:loyalty/features/owner/domain/owner_models.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support/fake_auth_api.dart';
import 'support/in_memory_token_storage.dart';

class FakeOwnerAuthApi extends FakeAuthApi {
  @override
  Future<AppUser> me() async => const AppUser(
        id: 'owner-1',
        phone: '+251911000001',
        email: 'owner@historyhotel.et',
        fullName: 'Owner Name',
        role: UserRole.owner,
        status: 'ACTIVE',
        language: 'EN',
        ownedBusinesses: [
          OwnedBusinessRef(id: 'biz-1', name: 'History Hotel', status: 'ACTIVE'),
        ],
      );
}

Future<void> pumpOwnerApp(
  WidgetTester tester, {
  required bool signedIn,
  FakeAuthApi? authApi,
}) async {
  SharedPreferences.setMockInitialValues({
    'app.locale': 'en',
    'consent.accepted': true,
  });
  final prefs = await SharedPreferences.getInstance();
  final tokens = InMemoryTokenStorage();
  if (signedIn) {
    await tokens.write(access: 'access-token', refresh: 'refresh-token');
  }
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        sharedPreferencesProvider.overrideWithValue(prefs),
        tokenStorageProvider.overrideWithValue(tokens),
        if (authApi != null) authApiProvider.overrideWithValue(authApi),
        ownerDashboardProvider.overrideWith(
          (ref) async => OwnerDashboardData(
            report: OwnerReport(
              period: 'daily',
              from: DateTime.utc(2026, 11, 28),
              to: DateTime.utc(2026, 12, 28),
              buckets: const [],
              coinsIssued: 0,
              coinsRedeemed: 0,
              activeCustomers: 0,
              amountEtb: '0.00',
              topServices: const [],
            ),
            analytics: CustomerAnalytics.fromJson(const {}),
            recentTransactions: const [],
            todayTransactions: 0,
            paymentSummary: PaymentSummary.empty,
          ),
        ),
      ],
      child: const LoyaltyApp(),
    ),
  );
}

void main() {
  testWidgets('client login screen links to the owner sign-in', (tester) async {
    await pumpOwnerApp(tester, signedIn: false);
    await tester.pumpAndSettle();
    expect(find.text('Welcome to WAFA Coin'), findsOneWidget);
    await tester.tap(find.text('Owner sign in'));
    await tester.pumpAndSettle();
    expect(
      find.text('Use your WAFA owner email or phone number and password.'),
      findsOneWidget,
    );
    expect(find.byKey(const Key('owner-email-field')), findsOneWidget);
  });

  testWidgets('owner sign-in validates identifier before calling the API', (tester) async {
    await pumpOwnerApp(tester, signedIn: false);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Owner sign in'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('owner-email-field')), 'not-an-email');
    await tester.tap(find.byKey(const Key('owner-sign-in-button')));
    await tester.pump();
    expect(find.text('Enter a valid email or Ethiopian phone number.'), findsOneWidget);
  });

  testWidgets('signed-in owner is routed to the owner shell, not client/staff', (tester) async {
    await pumpOwnerApp(tester, signedIn: true, authApi: FakeOwnerAuthApi());
    await tester.pumpAndSettle();

    expect(find.text('History Hotel'), findsOneWidget);
    expect(find.text('Home'), findsWidgets);
    expect(find.text('Payments'), findsWidgets);
    expect(find.text('Customers'), findsWidgets);
    expect(find.text('Reports'), findsWidgets);
    expect(find.text('More'), findsWidgets);
    expect(find.text('Discover'), findsNothing);
    expect(find.text('Smart Payment Rewards'), findsOneWidget);
  });
}
