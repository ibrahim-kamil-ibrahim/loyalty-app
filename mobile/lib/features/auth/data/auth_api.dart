import 'package:dio/dio.dart';

import '../../auth/domain/app_user.dart';

class AuthSession {
  const AuthSession({
    required this.accessToken,
    required this.refreshToken,
    required this.user,
  });

  final String accessToken;
  final String refreshToken;
  final AppUser user;
}

class AuthApi {
  AuthApi(this._dio);

  final Dio _dio;

  /// Phone + password sign-in used by the mobile app.
  Future<AuthSession> login(String phone, String password) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/auth/login',
      data: {'phone': phone, 'password': password},
    );
    final data = response.data!;

    return AuthSession(
      accessToken: data['accessToken'] as String,
      refreshToken: data['refreshToken'] as String,
      user: AppUser.fromJson(data['user'] as Map<String, dynamic>),
    );
  }

  /// Self-service client sign-up (the API always creates a CLIENT).
  Future<void> register({
    required String fullName,
    required String phone,
    required String password,
    String? language,
    String? email,
  }) async {
    await _dio.post<void>('/api/v1/auth/register', data: {
      'fullName': fullName,
      'phone': phone,
      'password': password,
      'language': ?language,
      // Optional: omitted entirely when blank so the API treats it as absent.
      'email': ?email,
      'acceptedTerms': true,
    });
  }

  Future<AppUser> me() async {
    final response = await _dio.get<Map<String, dynamic>>('/api/v1/me');
    return AppUser.fromJson(response.data!);
  }

  /// Anonymize the signed-in account: personal data erased, sessions revoked,
  /// pseudonymous ledger retained. The password re-proves ownership.
  Future<void> deleteAccount({required String password}) async {
    await _dio.post<void>(
      '/api/v1/me/delete',
      data: {'confirmation': 'DELETE', 'password': password},
    );
  }
}
