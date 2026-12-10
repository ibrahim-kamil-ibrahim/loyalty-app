import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:loyalty/core/session/token_storage.dart';

/// In-memory stand-in for the keychain/keystore in widget tests.
class InMemoryTokenStorage extends TokenStorage {
  InMemoryTokenStorage() : super(const FlutterSecureStorage());

  String? _access;
  String? _refresh;

  @override
  Future<({String access, String refresh})?> read() async {
    if (_access == null || _refresh == null) return null;
    return (access: _access!, refresh: _refresh!);
  }

  @override
  Future<void> write({required String access, required String refresh}) async {
    _access = access;
    _refresh = refresh;
  }

  @override
  Future<void> clear() async {
    _access = null;
    _refresh = null;
  }
}
