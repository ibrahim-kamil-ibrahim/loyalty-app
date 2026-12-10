import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../config/app_env.dart';
import '../session/session_manager.dart';
import 'auth_events.dart';

/// Attaches the bearer token and transparently refreshes it once per 401.
class AuthInterceptor extends Interceptor {
  AuthInterceptor(this._ref);

  final Ref _ref;

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    final token = _ref.read(sessionManagerProvider).accessToken;
    if (token != null && token.isNotEmpty) {
      options.headers['Authorization'] = 'Bearer $token';
    }
    handler.next(options);
  }

  @override
  Future<void> onError(DioException err, ErrorInterceptorHandler handler) async {
    final options = err.requestOptions;
    final isAuthPath = options.path.startsWith('/api/v1/auth/');
    final retried = options.extra['retried'] == true;

    if (err.response?.statusCode != 401 || isAuthPath || retried) {
      handler.next(err);
      return;
    }

    final session = _ref.read(sessionManagerProvider);
    final refreshed = await session.refreshAccessToken();

    if (!refreshed) {
      await session.clear();
      _ref.read(authEventsProvider).emitSessionLost();
      handler.next(err);
      return;
    }

    try {
      options.extra['retried'] = true;
      options.headers['Authorization'] = 'Bearer ${session.accessToken}';
      final response = await _ref.read(dioProvider).fetch<dynamic>(options);
      handler.resolve(response);
    } on DioException catch (retryError) {
      handler.next(retryError);
    }
  }
}

final dioProvider = Provider<Dio>((ref) {
  final dio = Dio(
    BaseOptions(
      baseUrl: AppEnv.apiBaseUrl,
      connectTimeout: const Duration(seconds: 12),
      receiveTimeout: const Duration(seconds: 20),
      contentType: Headers.jsonContentType,
    ),
  );
  dio.interceptors.add(AuthInterceptor(ref));
  return dio;
});
