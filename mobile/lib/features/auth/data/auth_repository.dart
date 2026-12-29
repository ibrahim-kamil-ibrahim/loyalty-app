import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/network/dio_provider.dart';
import '../../../core/storage/prefs.dart';
import '../domain/app_user.dart';
import 'auth_api.dart';

/// Wraps the API and caches the signed-in user (non-sensitive) so the app can
/// still show something useful when the network is gone.
class AuthRepository {
  AuthRepository(this._api, this._prefs);

  final AuthApi _api;
  final SharedPreferences _prefs;

  Future<AuthSession> login(String phone, String password) async {
    final session = await mapDioErrors(() => _api.login(phone, password));
    await _cacheUser(session.user);
    return session;
  }

  Future<AuthSession> loginWithEmail(String email, String password) async {
    final session = await mapDioErrors(() => _api.loginWithEmail(email, password));
    await _cacheUser(session.user);
    return session;
  }

  Future<void> requestOtp(String phone) =>
      mapDioErrors(() => _api.requestOtp(phone));

  Future<AuthSession> verifyOtp({
    required String phone,
    required String code,
    required bool acceptedTerms,
    String? language,
  }) async {
    final session = await mapDioErrors(
      () => _api.verifyOtp(
        phone: phone,
        code: code,
        acceptedTerms: acceptedTerms,
        language: language,
      ),
    );
    await _cacheUser(session.user);
    return session;
  }

  Future<AppUser> me() async {
    final user = await mapDioErrors(() => _api.me());
    await _cacheUser(user);
    return user;
  }

  Future<AppUser> updateProfile({
    String? fullName,
    String? email,
    String? bio,
    String? language,
  }) async {
    final user = await mapDioErrors(
      () => _api.updateProfile(
        fullName: fullName,
        email: email,
        bio: bio,
        language: language,
      ),
    );
    await _cacheUser(user);
    return user;
  }

  Future<AppUser> uploadAvatar(String filePath) async {
    final user = await mapDioErrors(() => _api.uploadAvatar(filePath));
    await _cacheUser(user);
    return user;
  }

  Future<AppUser> deleteAvatar() async {
    final user = await mapDioErrors(() => _api.deleteAvatar());
    await _cacheUser(user);
    return user;
  }

  /// Anonymizes the account server-side (POST /me/delete).
  Future<void> deleteAccount({String? password}) =>
      mapDioErrors(() => _api.deleteAccount(password: password));

  AppUser? cachedUser() {
    final raw = _prefs.getString(PrefKeys.cachedUser);
    if (raw == null) return null;
    try {
      return AppUser.fromCache(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      return null;
    }
  }

  Future<void> _cacheUser(AppUser user) =>
      _prefs.setString(PrefKeys.cachedUser, jsonEncode(user.toJson()));
}

final authApiProvider = Provider<AuthApi>((ref) => AuthApi(ref.read(dioProvider)));

final authRepositoryProvider = Provider<AuthRepository>(
  (ref) => AuthRepository(ref.read(authApiProvider), ref.read(sharedPreferencesProvider)),
);
