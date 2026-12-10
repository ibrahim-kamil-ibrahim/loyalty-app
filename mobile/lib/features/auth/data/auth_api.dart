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

  Future<void> requestOtp(String phone) async {
    await _dio.post<void>('/api/v1/auth/otp/request', data: {'phone': phone});
  }

  Future<AuthSession> verifyOtp(String phone, String code) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/auth/otp/verify',
      data: {'phone': phone, 'code': code},
    );
    final data = response.data!;

    return AuthSession(
      accessToken: data['accessToken'] as String,
      refreshToken: data['refreshToken'] as String,
      user: AppUser.fromJson(data['user'] as Map<String, dynamic>),
    );
  }

  Future<AppUser> me() async {
    final response = await _dio.get<Map<String, dynamic>>('/api/v1/me');
    return AppUser.fromJson(response.data!);
  }
}
