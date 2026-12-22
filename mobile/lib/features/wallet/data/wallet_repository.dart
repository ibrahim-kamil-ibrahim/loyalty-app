import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/network/dio_provider.dart';
import '../../../core/storage/prefs.dart';

class Wallet {
  const Wallet({
    required this.businessId,
    required this.businessName,
    required this.balance,
    required this.joinedAt,
    this.customerCode,
    this.activated = true,
    this.threshold,
    this.coinsToActivate,
  });

  final String businessId;
  final String businessName;
  final int balance;
  final String joinedAt;
  final String? customerCode;
  final bool activated;
  final int? threshold;
  final int? coinsToActivate;

  bool get isLocked => !activated && threshold != null;

  int get remainingToActivate {
    if (!isLocked) return 0;
    if (coinsToActivate != null) return coinsToActivate!;
    final t = threshold;
    if (t == null) return 0;
    return balance >= t ? 0 : t - balance;
  }

  factory Wallet.fromJson(Map<String, dynamic> json) => Wallet(
        businessId: json['businessId'] as String,
        businessName: json['businessName'] as String,
        balance: json['balance'] as int,
        joinedAt: json['joinedAt'] as String,
        customerCode: json['customerCode'] as String?,
        activated: json['activated'] as bool? ?? true,
        threshold: json['threshold'] as int?,
        coinsToActivate: json['coinsToActivate'] as int?,
      );

  Map<String, dynamic> toJson() => {
        'businessId': businessId,
        'businessName': businessName,
        'balance': balance,
        'joinedAt': joinedAt,
        'customerCode': customerCode,
        'activated': activated,
        'threshold': threshold,
        'coinsToActivate': coinsToActivate,
      };
}

/// Wallets plus whether they came from the offline cache.
class WalletSnapshot {
  const WalletSnapshot(this.wallets, {required this.fromCache});

  final List<Wallet> wallets;
  final bool fromCache;
}

class WalletApi {
  WalletApi(this._dio);

  final Dio _dio;

  Future<List<Wallet>> wallets() async {
    final response = await _dio.get<List<dynamic>>('/api/v1/client/wallets');
    return response.data!
        .map((row) => Wallet.fromJson(row as Map<String, dynamic>))
        .toList();
  }

  Future<Map<String, dynamic>> transferCoins({
    required String businessId,
    required String recipientPhone,
    required int coins,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/client/transfers',
      data: {
        'businessId': businessId,
        'recipientPhone': recipientPhone,
        'coins': coins,
      },
    );
    return response.data!;
  }
}

/// Online first, cache second: when the request fails because there is no
/// network, the last snapshot is served with `fromCache: true`.
class WalletRepository {
  WalletRepository(this._api, this._prefs);

  final WalletApi _api;
  final SharedPreferences _prefs;

  Future<WalletSnapshot> fetch() async {
    try {
      final wallets = await mapDioErrors(() => _api.wallets());
      await _prefs.setString(
        PrefKeys.cachedWallets,
        jsonEncode(wallets.map((wallet) => wallet.toJson()).toList()),
      );
      return WalletSnapshot(wallets, fromCache: false);
    } on ApiException catch (error) {
      final cached = _cached();
      if (!error.isNetworkError || cached == null) rethrow;
      return WalletSnapshot(cached, fromCache: true);
    }
  }

  Future<int> transferCoins({
    required String businessId,
    required String recipientPhone,
    required int coins,
  }) async {
    final res = await mapDioErrors(
      () => _api.transferCoins(
        businessId: businessId,
        recipientPhone: recipientPhone,
        coins: coins,
      ),
    );
    return (res['senderBalance'] as num?)?.toInt() ?? 0;
  }

  List<Wallet>? _cached() {
    final raw = _prefs.getString(PrefKeys.cachedWallets);
    if (raw == null) return null;
    try {
      return (jsonDecode(raw) as List<dynamic>)
          .map((row) => Wallet.fromJson(row as Map<String, dynamic>))
          .toList();
    } catch (_) {
      return null;
    }
  }
}

final walletApiProvider = Provider<WalletApi>((ref) => WalletApi(ref.read(dioProvider)));

final walletRepositoryProvider = Provider<WalletRepository>(
  (ref) => WalletRepository(ref.read(walletApiProvider), ref.read(sharedPreferencesProvider)),
);
