import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../config/app_env.dart';
import 'token_storage.dart';

/// In-memory mirror of the stored tokens plus a single-flight refresh.
///
/// The refresh call uses a bare [Dio] (no interceptor) so it can never recurse
/// into itself. Rotation is honored: the backend revokes the old refresh token,
/// so the new pair is persisted immediately.
class SessionManager {
  SessionManager(this._tokens, {String? baseUrl}) : _baseUrl = baseUrl ?? AppEnv.apiBaseUrl;

  final TokenStorage _tokens;
  final String _baseUrl;

  String? accessToken;
  String? refreshToken;
  Future<bool>? _refreshing;

  bool get hasSession => refreshToken != null;

  Future<void> restore() async {
    final stored = await _tokens.read();
    accessToken = stored?.access;
    refreshToken = stored?.refresh;
  }

  Future<void> save({required String access, required String refresh}) async {
    accessToken = access;
    refreshToken = refresh;
    await _tokens.write(access: access, refresh: refresh);
  }

  Future<void> clear() async {
    accessToken = null;
    refreshToken = null;
    await _tokens.clear();
  }

  /// Refreshes the access token once, even when several requests hit 401
  /// together. Returns false when there is no usable session.
  Future<bool> refreshAccessToken() {
    return _refreshing ??= _refresh().whenComplete(() => _refreshing = null);
  }

  Future<bool> _refresh() async {
    final refresh = refreshToken;
    if (refresh == null) return false;

    try {
      final dio = Dio(
        BaseOptions(
          baseUrl: _baseUrl,
          connectTimeout: const Duration(seconds: 12),
          receiveTimeout: const Duration(seconds: 20),
          contentType: Headers.jsonContentType,
        ),
      );
      final response = await dio.post<Map<String, dynamic>>(
        '/api/v1/auth/refresh',
        data: {'refreshToken': refresh},
      );

      final data = response.data;
      if (data == null) return false;

      await save(
        access: data['accessToken'] as String,
        refresh: data['refreshToken'] as String,
      );
      return true;
    } on DioException {
      return false;
    }
  }
}

final sessionManagerProvider = Provider<SessionManager>(
  (ref) => SessionManager(ref.read(tokenStorageProvider)),
);
