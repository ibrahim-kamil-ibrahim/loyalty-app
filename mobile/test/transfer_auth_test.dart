import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/core/session/token_storage.dart';
import 'package:loyalty/core/storage/prefs.dart';
import 'package:loyalty/features/auth/application/auth_controller.dart';
import 'package:loyalty/features/auth/domain/app_user.dart';
import 'package:loyalty/features/security/app_lock_controller.dart';
import 'package:loyalty/features/security/transfer_auth.dart';
import 'package:loyalty/l10n/generated/app_localizations.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _FakeSecureStorage extends Fake implements FlutterSecureStorage {
  final Map<String, String> store = {};

  @override
  Future<String?> read({
    required String key,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async =>
      store[key];

  @override
  Future<void> write({
    required String key,
    required String? value,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async {
    if (value == null) {
      store.remove(key);
    } else {
      store[key] = value;
    }
  }

  @override
  Future<void> delete({
    required String key,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async {
    store.remove(key);
  }
}

class _FakeAuthController extends AuthController {
  @override
  Future<AppUser?> build() async => const AppUser(
        id: 'user-1',
        phone: '+251911000001',
        role: UserRole.client,
        status: 'ACTIVE',
        language: 'en',
      );
}

class _TestAppLockController extends AppLockController {
  _TestAppLockController({required this.hasPin});

  final bool hasPin;

  @override
  AppLockState build() => AppLockState(
        initialized: true,
        hasPin: hasPin,
        biometricEnabled: false,
        biometricAvailable: false,
        locked: false,
      );
}

void main() {
  Future<({ValueNotifier<bool?> result, _FakeSecureStorage secure})> openSheet(
    WidgetTester tester, {
    String? existingPin,
  }) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final secure = _FakeSecureStorage();
    if (existingPin != null) secure.store['loyalty.app_lock_pin'] = existingPin;
    final result = ValueNotifier<bool?>(null);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          sharedPreferencesProvider.overrideWithValue(prefs),
          secureStorageProvider.overrideWithValue(secure),
          authControllerProvider.overrideWith(_FakeAuthController.new),
          appLockControllerProvider.overrideWith(
            () => _TestAppLockController(hasPin: existingPin != null),
          ),
        ],
        child: MaterialApp(
          locale: const Locale('en'),
          supportedLocales: AppLocalizations.supportedLocales,
          localizationsDelegates: const [
            AppLocalizations.delegate,
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate,
            GlobalCupertinoLocalizations.delegate,
          ],
          home: Scaffold(
            body: Builder(
              builder: (context) => Center(
                child: ElevatedButton(
                  onPressed: () async {
                    final value = await showModalBottomSheet<bool>(
                      context: context,
                      isScrollControlled: true,
                      isDismissible: false,
                      enableDrag: false,
                      builder: (_) => const CoinTransferAuthSheet(),
                    );
                    result.value = value;
                  },
                  child: const Text('open'),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    return (result: result, secure: secure);
  }

  testWidgets('requires the correct PIN after Confirm', (tester) async {
    final ctx = await openSheet(tester, existingPin: '1234');

    // Wrong PIN shows an error and keeps the sheet open.
    for (final digit in ['0', '0', '0', '0']) {
      await tester.tap(find.widgetWithText(OutlinedButton, digit));
      await tester.pump();
    }
    await tester.pumpAndSettle();
    expect(find.text('Incorrect PIN. Try again.'), findsOneWidget);
    expect(find.text('Enter your transfer PIN'), findsOneWidget);

    // Correct PIN returns true.
    for (final digit in ['1', '2', '3', '4']) {
      await tester.tap(find.widgetWithText(OutlinedButton, digit));
      await tester.pump();
    }
    await tester.pumpAndSettle();
    expect(ctx.result.value, isTrue);
  });

  testWidgets('first transfer without a PIN creates one and confirms it', (tester) async {
    final ctx = await openSheet(tester);
    expect(find.text('Create a transfer PIN'), findsOneWidget);

    for (final digit in ['1', '2', '3', '4']) {
      await tester.tap(find.widgetWithText(OutlinedButton, digit));
      await tester.pump();
    }
    await tester.pumpAndSettle();
    expect(find.text('Confirm your PIN'), findsOneWidget);

    for (final digit in ['1', '2', '3', '4']) {
      await tester.tap(find.widgetWithText(OutlinedButton, digit));
      await tester.pump();
    }
    await tester.pumpAndSettle();
    expect(ctx.result.value, isTrue);
    expect(ctx.secure.store['loyalty.app_lock_pin'], '1234');
  });

  testWidgets('cancel stops the transfer', (tester) async {
    final ctx = await openSheet(tester, existingPin: '1234');
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(ctx.result.value, isFalse);
  });
}
