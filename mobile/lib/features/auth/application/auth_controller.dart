import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/network/auth_events.dart';
import '../../../core/session/session_manager.dart';
import '../../../core/storage/prefs.dart';
import '../../../core/utils/phone.dart';
import '../../push/push_service.dart';
import '../data/auth_api.dart';
import '../data/auth_repository.dart';
import '../domain/app_user.dart';

/// Global session state: null = signed out, a user = signed in.
///
/// After login the role decides the shell (CLIENT vs STAFF).
class AuthController extends AsyncNotifier<AppUser?> {
  @override
  Future<AppUser?> build() async {
    final events = ref.read(authEventsProvider);
    final subscription = events.sessionLost.listen((_) {
      state = const AsyncData(null);
    });
    ref.onDispose(subscription.cancel);

    final session = ref.read(sessionManagerProvider);
    await session.restore();
    if (!session.hasSession) return null;

    try {
      if (session.accessToken == null && !await session.refreshAccessToken()) {
        await session.clear();
        return null;
      }
      final user = await ref.read(authRepositoryProvider).me();
      unawaited(PushService.register(ref));
      return user;
    } on ApiException catch (error) {
      if (error.isNetworkError) {
        // Offline start: keep the cached identity so cached data is reachable.
        return ref.read(authRepositoryProvider).cachedUser();
      }
      await session.clear();
      return null;
    }
  }

  Future<void> requestOtp(String phone) =>
      ref.read(authRepositoryProvider).requestOtp(phone);

  Future<AuthSession> verifyOtp({
    required String phone,
    required String code,
    required bool acceptedTerms,
    String? language,
  }) async {
    final session = await ref.read(authRepositoryProvider).verifyOtp(
          phone: phone,
          code: code,
          acceptedTerms: acceptedTerms,
          language: language,
        );
    await ref
        .read(sessionManagerProvider)
        .save(access: session.accessToken, refresh: session.refreshToken);
    state = AsyncData(session.user);
    unawaited(PushService.register(ref));
    return session;
  }

  Future<AppUser> updateProfile({
    String? fullName,
    String? email,
    String? bio,
    String? language,
  }) async {
    final user = await ref.read(authRepositoryProvider).updateProfile(
          fullName: fullName,
          email: email,
          bio: bio,
          language: language,
        );
    state = AsyncData(user);
    return user;
  }

  Future<AppUser> uploadAvatar(String filePath) async {
    final user = await ref.read(authRepositoryProvider).uploadAvatar(filePath);
    state = AsyncData(user);
    return user;
  }

  Future<AppUser> deleteAvatar() async {
    final user = await ref.read(authRepositoryProvider).deleteAvatar();
    state = AsyncData(user);
    return user;
  }

  Future<AppUser> loginWithEmail(String email, String password) =>
      loginOwner(identifier: email, password: password);

  /// Owner sign-in with either email or Ethiopian phone + password.
  ///
  /// `/auth/login` accepts both identifiers; the owner entry screen lets the
  /// owner type either one. Only OWNER accounts are accepted here.
  Future<AppUser> loginOwner({
    required String identifier,
    required String password,
  }) async {
    state = const AsyncLoading();
    try {
      final repo = ref.read(authRepositoryProvider);
      final trimmed = identifier.trim();
      final session = trimmed.contains('@')
          ? await repo.loginWithEmail(trimmed, password)
          : await repo.login(normalizePhone(trimmed), password);
      if (session.user.role != UserRole.owner) {
        await ref.read(sessionManagerProvider).clear();
        throw ApiException(
          statusCode: 403,
          code: 'OWNER_ONLY',
          message: 'This account is not a business owner account.',
        );
      }
      await ref
          .read(sessionManagerProvider)
          .save(access: session.accessToken, refresh: session.refreshToken);
      // POST /auth/login returns a plain profile without `ownedBusinesses`;
      // only GET /me includes the businesses bound to this owner.
      var user = session.user;
      try {
        user = await repo.me();
      } on ApiException catch (error) {
        if (!error.isNetworkError) rethrow;
      }
      state = AsyncData(user);
      unawaited(PushService.register(ref));
      return user;
    } catch (error) {
      // Restore the signed-out state so the router stays on the owner login
      // and the form can display the error.
      state = const AsyncData(null);
      rethrow;
    }
  }

  Future<AppUser> login(String phone, String password) async {
    state = const AsyncLoading();
    try {
      final session = await ref.read(authRepositoryProvider).login(phone, password);
      await ref
          .read(sessionManagerProvider)
          .save(access: session.accessToken, refresh: session.refreshToken);
      state = AsyncData(session.user);
      unawaited(PushService.register(ref));
      return session.user;
    } catch (error, stackTrace) {
      state = AsyncError(error, stackTrace);
      rethrow;
    }
  }

  Future<void> reload() async {
    final user = await ref.read(authRepositoryProvider).me();
    state = AsyncData(user);
  }

  Future<void> logout() async {
    await PushService.unregister(ref);
    await ref.read(sessionManagerProvider).clear();
    state = const AsyncData(null);
  }

  /// Anonymizes the account (personal data erased, sessions revoked,
  /// pseudonymous ledger retained) and signs out locally.
  ///
  /// The API requires the account password: ownership is re-proven before
  /// anything is erased. The server already drops this device's push tokens
  /// and refresh tokens in the same transaction, so there is no unregister
  /// call — only the local session and cached profile are cleared here.
  Future<void> deleteAccount({String? password}) async {
    await ref.read(authRepositoryProvider).deleteAccount(password: password);
    await ref.read(sharedPreferencesProvider).remove(PrefKeys.cachedUser);
    await ref.read(sessionManagerProvider).clear();
    state = const AsyncData(null);
  }
}

final authControllerProvider = AsyncNotifierProvider<AuthController, AppUser?>(
  AuthController.new,
);
