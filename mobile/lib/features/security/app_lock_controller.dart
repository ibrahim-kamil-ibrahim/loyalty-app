import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:local_auth/local_auth.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/session/token_storage.dart';
import '../../core/storage/prefs.dart';
import '../auth/application/auth_controller.dart';
import '../auth/domain/app_user.dart';

const _pinKey = 'loyalty.app_lock_pin';

class AppLockState {
  const AppLockState({
    required this.initialized,
    required this.hasPin,
    required this.biometricEnabled,
    required this.biometricAvailable,
    required this.locked,
  });

  final bool initialized;
  final bool hasPin;
  final bool biometricEnabled;
  final bool biometricAvailable;
  final bool locked;

  AppLockState copyWith({
    bool? initialized,
    bool? hasPin,
    bool? biometricEnabled,
    bool? biometricAvailable,
    bool? locked,
  }) => AppLockState(
    initialized: initialized ?? this.initialized,
    hasPin: hasPin ?? this.hasPin,
    biometricEnabled: biometricEnabled ?? this.biometricEnabled,
    biometricAvailable: biometricAvailable ?? this.biometricAvailable,
    locked: locked ?? this.locked,
  );
}

final appLockControllerProvider =
    NotifierProvider<AppLockController, AppLockState>(AppLockController.new);

class AppLockController extends Notifier<AppLockState> {
  final LocalAuthentication _localAuth = LocalAuthentication();

  FlutterSecureStorage get _secure => ref.read(secureStorageProvider);
  SharedPreferences get _prefs => ref.read(sharedPreferencesProvider);

  @override
  AppLockState build() {
    ref.listen<AsyncValue<AppUser?>>(authControllerProvider, (prev, next) {
      final prevUser = prev?.asData?.value;
      final nextUser = next.asData?.value;
      if (nextUser == null && !next.isLoading) {
        state = state.copyWith(locked: false);
      } else if (prevUser == null && nextUser != null && state.hasPin) {
        // Fresh sign-in: keep unlocked for this session until backgrounded.
        state = state.copyWith(locked: false);
      }
    });

    Future.microtask(_load);

    return const AppLockState(
      initialized: false,
      hasPin: false,
      biometricEnabled: false,
      biometricAvailable: false,
      locked: false,
    );
  }

  Future<void> _load() async {
    String? pin;
    try {
      pin = await _secure.read(key: _pinKey);
    } catch (_) {
      pin = null;
    }

    var biometricAvailable = false;
    try {
      final supported = await _localAuth.isDeviceSupported();
      final canCheck = await _localAuth.canCheckBiometrics;
      biometricAvailable = supported && canCheck;
    } catch (_) {
      biometricAvailable = false;
    }

    final hasPin = pin != null && pin.length == 4;
    final biometricEnabled =
        hasPin &&
        biometricAvailable &&
        (_prefs.getBool(PrefKeys.appLockBiometric) ?? false);
    final isAuthenticated =
        ref.read(authControllerProvider).asData?.value != null;

    state = AppLockState(
      initialized: true,
      hasPin: hasPin,
      biometricEnabled: biometricEnabled,
      biometricAvailable: biometricAvailable,
      locked: hasPin && isAuthenticated,
    );
  }

  void lockIfEnabled() {
    if (!state.hasPin) return;
    if (ref.read(authControllerProvider).asData?.value == null) {
      return;
    }
    if (!state.locked) {
      state = state.copyWith(locked: true);
    }
  }

  Future<bool> verifyPin(String pin) async {
    final stored = await _secure.read(key: _pinKey);
    if (stored != null && stored == pin) {
      state = state.copyWith(locked: false);
      return true;
    }
    return false;
  }

  Future<bool> unlockWithBiometric(String reason) async {
    if (!state.biometricEnabled || !state.biometricAvailable) return false;
    try {
      final ok = await _localAuth.authenticate(
        localizedReason: reason,
        biometricOnly: true,
      );
      if (ok) {
        state = state.copyWith(locked: false);
      }
      return ok;
    } catch (_) {
      return false;
    }
  }

  /// Step-up biometric check for sensitive actions (e.g. confirming a coin
  /// transfer). Unlike [unlockWithBiometric], this works whenever the device
  /// has an enrolled biometric — the user does not have to enable app-lock
  /// biometrics first — and it never changes the app-lock state.
  Future<bool> authorizeWithBiometric(String reason) async {
    if (!state.biometricAvailable) return false;
    try {
      return await _localAuth.authenticate(
        localizedReason: reason,
        biometricOnly: true,
      );
    } catch (_) {
      return false;
    }
  }

  Future<void> setPin(String pin) async {
    await _secure.write(key: _pinKey, value: pin);
    state = state.copyWith(hasPin: true, locked: false);
  }

  Future<void> disablePin() async {
    await _secure.delete(key: _pinKey);
    await _prefs.setBool(PrefKeys.appLockBiometric, false);
    state = state.copyWith(
      hasPin: false,
      biometricEnabled: false,
      locked: false,
    );
  }

  Future<void> setBiometricEnabled(bool enabled) async {
    if (!state.hasPin) return;
    await _prefs.setBool(PrefKeys.appLockBiometric, enabled);
    state = state.copyWith(biometricEnabled: enabled);
  }
}
