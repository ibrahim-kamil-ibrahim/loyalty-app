import 'package:dio/dio.dart';
import 'package:loyalty/features/auth/data/auth_api.dart';
import 'package:loyalty/features/auth/domain/app_user.dart';

/// AuthApi stand-in for widget tests.
///
/// [me] always returns a signed-in client so the router opens the client
/// shell; [deleteAccount] records each password it was called with and can be
/// told to fail with any object (typically an ApiException).
class FakeAuthApi extends AuthApi {
  FakeAuthApi() : super(Dio());

  final List<String?> deletePasswords = [];
  Object? deleteError;

  @override
  Future<AppUser> me() async => AppUser(
        id: 'user-1',
        phone: '+251911123456',
        role: UserRole.client,
        status: 'ACTIVE',
        language: 'EN',
        fullName: 'Test User',
      );

  @override
  Future<void> deleteAccount({required String password}) async {
    final error = deleteError;
    if (error != null) throw error;
    deletePasswords.add(password);
  }
}
