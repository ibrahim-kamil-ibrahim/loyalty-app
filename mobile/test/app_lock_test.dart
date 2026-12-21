import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:loyalty/core/session/token_storage.dart';
import 'package:loyalty/core/storage/prefs.dart';
import 'package:loyalty/features/auth/application/auth_controller.dart';
import 'package:loyalty/features/auth/domain/app_user.dart';
import 'package:loyalty/features/security/app_lock_controller.dart';

class _FakeSecureStorage extends Fake implements FlutterSecureStorage {
  final Map<String, String> _store = {};

  @override
  Future<String?> read({
    required String key,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async => _store[key];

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
      _store.remove(key);
    } else {
      _store[key] = value;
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
    _store.remove(key);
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

void main() {
  test('AppLockController sets, locks, verifies, and disables 4-digit PIN', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final secure = _FakeSecureStorage();

    final container = ProviderContainer(
      overrides: [
        sharedPreferencesProvider.overrideWithValue(prefs),
        secureStorageProvider.overrideWithValue(secure),
        authControllerProvider.overrideWith(_FakeAuthController.new),
      ],
    );
    addTearDown(container.dispose);

    // Wait for initial async auth + lock load.
    await container.read(authControllerProvider.future);
    container.read(appLockControllerProvider);
    await Future<void>.delayed(const Duration(milliseconds: 20));

    final notifier = container.read(appLockControllerProvider.notifier);
    expect(container.read(appLockControllerProvider).hasPin, isFalse);

    await notifier.setPin('1234');
    expect(container.read(appLockControllerProvider).hasPin, isTrue);
    expect(container.read(appLockControllerProvider).locked, isFalse);

    notifier.lockIfEnabled();
    expect(container.read(appLockControllerProvider).locked, isTrue);

    expect(await notifier.verifyPin('9999'), isFalse);
    expect(container.read(appLockControllerProvider).locked, isTrue);

    expect(await notifier.verifyPin('1234'), isTrue);
    expect(container.read(appLockControllerProvider).locked, isFalse);

    await notifier.disablePin();
    expect(container.read(appLockControllerProvider).hasPin, isFalse);
    expect(container.read(appLockControllerProvider).locked, isFalse);
  });
}
