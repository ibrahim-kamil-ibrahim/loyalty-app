import 'package:dio/dio.dart';

import '../../auth/domain/app_user.dart';

class AuthSession {
  const AuthSession({
    required this.accessToken,
    required this.refreshToken,
    required this.user,
    this.claimedExistingCoins = 0,
    this.claimedBusinessesCount = 0,
  });

  final String accessToken;
  final String refreshToken;
  final AppUser user;
  final int claimedExistingCoins;
  final int claimedBusinessesCount;
}

class AuthApi {
  AuthApi(this._dio);

  final Dio _dio;

  /// Phone + password sign-in used by the mobile app.
  Future<AuthSession> login(String phone, String password) =>
      _login({'phone': phone, 'password': password});

  /// Email + password sign-in used by business owners (web and owner mobile).
  Future<AuthSession> loginWithEmail(String email, String password) =>
      _login({'email': email.trim(), 'password': password});

  Future<AuthSession> _login(Map<String, dynamic> body) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/auth/login',
      data: body,
    );
    final data = response.data!;

    return AuthSession(
      accessToken: data['accessToken'] as String,
      refreshToken: data['refreshToken'] as String,
      user: AppUser.fromJson(data['user'] as Map<String, dynamic>),
      claimedExistingCoins: (data['claimedExistingCoins'] as num?)?.toInt() ?? 0,
      claimedBusinessesCount: (data['claimedBusinessesCount'] as num?)?.toInt() ?? 0,
    );
  }

  /// Request a 6-digit login/signup OTP for `phone`.
  Future<void> requestOtp(String phone) async {
    await _dio.post<void>('/api/v1/auth/otp/request', data: {'phone': phone});
  }

  /// Verify a 6-digit OTP; creates or claims a CLIENT account if needed.
  Future<AuthSession> verifyOtp({
    required String phone,
    required String code,
    required bool acceptedTerms,
    String? language,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/auth/otp/verify',
      data: {
        'phone': phone,
        'code': code,
        'acceptedTerms': acceptedTerms,
        'language': ?language,
      },
    );
    final data = response.data!;
    return AuthSession(
      accessToken: data['accessToken'] as String,
      refreshToken: data['refreshToken'] as String,
      user: AppUser.fromJson(data['user'] as Map<String, dynamic>),
      claimedExistingCoins: (data['claimedExistingCoins'] as num?)?.toInt() ?? 0,
      claimedBusinessesCount: (data['claimedBusinessesCount'] as num?)?.toInt() ?? 0,
    );
  }

  Future<AppUser> me() async {
    final response = await _dio.get<Map<String, dynamic>>('/api/v1/me');
    return AppUser.fromJson(response.data!);
  }

  Future<AppUser> updateProfile({
    String? fullName,
    String? email,
    String? bio,
    String? language,
  }) async {
    final response = await _dio.patch<Map<String, dynamic>>(
      '/api/v1/client/profile',
      data: {
        'fullName': ?fullName,
        'email': ?email,
        'bio': ?bio,
        'language': ?language,
      },
    );
    return AppUser.fromJson(response.data!);
  }

  Future<AppUser> uploadAvatar(String filePath) async {
    final form = FormData.fromMap({
      'file': await MultipartFile.fromFile(filePath),
    });
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/client/profile/avatar',
      data: form,
    );
    return AppUser.fromJson(response.data!);
  }

  Future<AppUser> deleteAvatar() async {
    final response = await _dio.delete<Map<String, dynamic>>('/api/v1/client/profile/avatar');
    return AppUser.fromJson(response.data!);
  }

  /// Anonymize the signed-in account: personal data erased, sessions revoked,
  /// pseudonymous ledger retained. Password is required only for password accounts.
  Future<void> deleteAccount({String? password}) async {
    await _dio.post<void>(
      '/api/v1/me/delete',
      data: {
        'confirmation': 'DELETE',
        if (password != null && password.isNotEmpty) 'password': password,
      },
    );
  }
}
