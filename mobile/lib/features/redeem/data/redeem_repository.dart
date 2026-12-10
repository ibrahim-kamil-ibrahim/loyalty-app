import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/network/dio_provider.dart';
import '../../../core/utils/idempotency.dart';

export '../../../core/utils/idempotency.dart' show newIdempotencyKey;

class Redemption {
  const Redemption({
    required this.id,
    required this.code,
    required this.serviceName,
    required this.priceCoins,
    required this.expiresAt,
    required this.status,
  });

  final String id;
  final String code;
  final String serviceName;
  final int priceCoins;
  final DateTime expiresAt;
  final String status;

  bool get isUsed => status == 'USED';
  bool get isExpired => status == 'EXPIRED' || status == 'CANCELLED';
}

class RedeemApi {
  RedeemApi(this._dio);

  final Dio _dio;

  Future<Redemption> request(String serviceId, String idempotencyKey) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/client/redemptions',
      data: {'serviceId': serviceId, 'idempotencyKey': idempotencyKey},
    );
    final data = response.data!;
    return Redemption(
      id: data['redemptionId'] as String,
      code: data['code'] as String,
      serviceName: data['serviceName'] as String,
      priceCoins: data['priceCoins'] as int,
      expiresAt: DateTime.parse(data['expiresAt'] as String),
      status: 'PENDING',
    );
  }

  Future<String> statusOf(String redemptionId) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/client/redemptions',
      queryParameters: {'limit': 50},
    );
    final rows = response.data!['data'] as List<dynamic>;
    final match = rows
        .cast<Map<String, dynamic>>()
        .where((row) => row['id'] == redemptionId)
        .firstOrNull;
    return (match?['status'] as String?) ?? 'PENDING';
  }
}

class RedeemRepository {
  RedeemRepository(this._api);

  final RedeemApi _api;

  Future<Redemption> request(String serviceId) =>
      mapDioErrors(() => _api.request(serviceId, newIdempotencyKey()));

  Future<String> statusOf(String redemptionId) =>
      mapDioErrors(() => _api.statusOf(redemptionId));
}

final redeemApiProvider = Provider<RedeemApi>((ref) => RedeemApi(ref.read(dioProvider)));

final redeemRepositoryProvider = Provider<RedeemRepository>(
  (ref) => RedeemRepository(ref.read(redeemApiProvider)),
);
