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
  });

  final String businessId;
  final String businessName;
  final int balance;
  final String joinedAt;

  factory Wallet.fromJson(Map<String, dynamic> json) => Wallet(
        businessId: json['businessId'] as String,
        businessName: json['businessName'] as String,
        balance: json['balance'] as int,
        joinedAt: json['joinedAt'] as String,
      );

  Map<String, dynamic> toJson() => {
        'businessId': businessId,
        'businessName': businessName,
        'balance': balance,
        'joinedAt': joinedAt,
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
