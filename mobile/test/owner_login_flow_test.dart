import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/app.dart';
import 'package:loyalty/core/network/api_exception.dart';
import 'package:loyalty/core/session/token_storage.dart';
import 'package:loyalty/core/storage/prefs.dart';
import 'package:loyalty/features/auth/data/auth_api.dart';
import 'package:loyalty/features/auth/data/auth_repository.dart';
import 'package:loyalty/features/auth/domain/app_user.dart';
import 'package:loyalty/features/owner/application/owner_providers.dart';
import 'package:loyalty/features/owner/domain/owner_models.dart';
import 'package:loyalty/features/owner/domain/payment_models.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support/fake_auth_api.dart';
import 'support/in_memory_token_storage.dart';

const _owner = AppUser(
  id: 'owner-1',
  phone: '+251911000001',
  email: 'shopper@ikishop.et',
  fullName: 'Owner Name',
  role: UserRole.owner,
  status: 'ACTIVE',
  language: 'EN',
  ownedBusinesses: [
    OwnedBusinessRef(id: 'biz-1', name: 'JANGAL HOTEL', status: 'ACTIVE'),
  ],
);

class _RecordingOwnerAuthApi extends FakeAuthApi {
  final List<String> emailLogins = [];
  final List<String> phoneLogins = [];
  bool failWithDelay = false;

  @override
  Future<AuthSession> loginWithEmail(String email, String password) async {
    emailLogins.add(email);
    if (failWithDelay) {
      await Future<void>.delayed(const Duration(milliseconds: 300));
      throw ApiException(
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'The phone number, email or password is incorrect.',
      );
    }
    return const AuthSession(
      accessToken: 'owner-access',
      refreshToken: 'owner-refresh',
      user: _owner,
    );
  }

  @override
  Future<AuthSession> login(String phone, String password) async {
    phoneLogins.add(phone);
    return const AuthSession(
      accessToken: 'owner-access',
      refreshToken: 'owner-refresh',
      user: _owner,
    );
  }

  @override
  Future<AppUser> me() async => _owner;
}

Future<void> _pumpApp(WidgetTester tester, _RecordingOwnerAuthApi api) async {
  SharedPreferences.setMockInitialValues({
    'app.locale': 'en',
    'consent.accepted': true,
  });
  final prefs = await SharedPreferences.getInstance();
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        sharedPreferencesProvider.overrideWithValue(prefs),
        tokenStorageProvider.overrideWithValue(InMemoryTokenStorage()),
        authApiProvider.overrideWithValue(api),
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
  await tester.pumpAndSettle();
}

Future<void> _openOwnerLogin(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('owner-login-link')));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('owner can submit email login and reaches owner shell', (tester) async {
    final api = _RecordingOwnerAuthApi();
    await _pumpApp(tester, api);
    await _openOwnerLogin(tester);
    await tester.enterText(
      find.byKey(const Key('owner-email-field')),
      'shopper@ikishop.et',
    );
    await tester.enterText(
      find.byKey(const Key('owner-password-field')),
      'secret123',
    );
    await tester.tap(find.byKey(const Key('owner-sign-in-button')));
    await tester.pumpAndSettle();
    expect(api.emailLogins, ['shopper@ikishop.et']);
    expect(find.text('JANGAL HOTEL'), findsOneWidget);
  });

  testWidgets('owner can submit phone login and reaches owner shell', (tester) async {
    final api = _RecordingOwnerAuthApi();
    await _pumpApp(tester, api);
    await _openOwnerLogin(tester);
    await tester.enterText(
      find.byKey(const Key('owner-email-field')),
      '0911000567',
    );
    await tester.enterText(
      find.byKey(const Key('owner-password-field')),
      'secret123',
    );
    await tester.tap(find.byKey(const Key('owner-sign-in-button')));
    await tester.pumpAndSettle();
    expect(api.phoneLogins, ['+251911000567']);
    expect(api.emailLogins, isEmpty);
    expect(find.text('JANGAL HOTEL'), findsOneWidget);
  });

  testWidgets('slow failed owner login stays on the owner form with the error', (tester) async {
    final api = _RecordingOwnerAuthApi()..failWithDelay = true;
    await _pumpApp(tester, api);
    await _openOwnerLogin(tester);
    await tester.enterText(
      find.byKey(const Key('owner-email-field')),
      'shopper@ikishop.et',
    );
    await tester.enterText(
      find.byKey(const Key('owner-password-field')),
      'wrong-password',
    );
    await tester.tap(find.byKey(const Key('owner-sign-in-button')));
    await tester.pump(const Duration(milliseconds: 50));
    // Loading must not replace the form with the splash/client screen.
    expect(find.byKey(const Key('owner-email-field')), findsOneWidget);
    expect(find.text('Welcome to WAFA Coin'), findsNothing);
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('owner-email-field')), findsOneWidget);
    expect(find.text('Welcome to WAFA Coin'), findsNothing);
    expect(
      find.text('The phone number, email or password is incorrect.'),
      findsOneWidget,
    );
  });
}
