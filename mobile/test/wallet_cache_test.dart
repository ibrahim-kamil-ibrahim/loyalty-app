import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyalty/core/network/api_exception.dart';
import 'package:loyalty/features/wallet/data/wallet_repository.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _OnlineApi extends WalletApi {
  _OnlineApi(List<Wallet> wallets) : _wallets = wallets, super(Dio());

  final List<Wallet> _wallets;

  @override
  Future<List<Wallet>> wallets() async => _wallets;
}

class _OfflineApi extends WalletApi {
  _OfflineApi() : super(Dio());

  @override
  Future<List<Wallet>> wallets() async {
    throw DioException.connectionError(
      requestOptions: RequestOptions(path: '/api/v1/client/wallets'),
      reason: 'no internet',
    );
  }
}

Wallet _wallet(int balance) => Wallet(
      businessId: 'business-1',
      businessName: 'History Hotel',
      balance: balance,
      joinedAt: '2026-12-10T00:00:00.000Z',
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('caches wallets and serves them when the network is gone', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();

    final online = await WalletRepository(_OnlineApi([_wallet(42)]), prefs).fetch();
    expect(online.fromCache, isFalse);
    expect(online.wallets.single.balance, 42);

    final offline = await WalletRepository(_OfflineApi(), prefs).fetch();
    expect(offline.fromCache, isTrue);
    expect(offline.wallets.single.balance, 42);
  });

  test('rethrows when offline with no cache', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();

    await expectLater(
      WalletRepository(_OfflineApi(), prefs).fetch(),
      throwsA(isA<ApiException>().having((e) => e.isNetworkError, 'network', isTrue)),
    );
  });

  test('ignores a corrupt cache', () async {
    SharedPreferences.setMockInitialValues({'cache.wallets': 'not-json'});
    final prefs = await SharedPreferences.getInstance();

    await expectLater(
      WalletRepository(_OfflineApi(), prefs).fetch(),
      throwsA(isA<ApiException>()),
    );
  });
}
