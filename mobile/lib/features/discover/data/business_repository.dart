import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/network/dio_provider.dart';
import '../domain/business.dart';

class BusinessApi {
  BusinessApi(this._dio);

  final Dio _dio;

  Future<BusinessPage> list({String? search, String? cursor, int limit = 20}) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/client/businesses',
      queryParameters: {
        'limit': limit,
        if (search != null && search.isNotEmpty) 'search': search,
        'cursor': ?cursor,
      },
    );
    final data = response.data!;
    return BusinessPage(
      (data['data'] as List<dynamic>)
          .map((row) => Business.fromJson(row as Map<String, dynamic>))
          .toList(),
      data['nextCursor'] as String?,
    );
  }

  Future<List<Service>> services(String businessId) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/client/businesses/$businessId/services',
      queryParameters: {'limit': 50},
    );
    final data = response.data!;
    return (data['data'] as List<dynamic>)
        .map((row) => Service.fromJson(row as Map<String, dynamic>))
        .toList();
  }

  Future<void> join(String businessId) async {
    await _dio.post<void>('/api/v1/client/businesses/$businessId/join');
  }
}

class BusinessRepository {
  BusinessRepository(this._api);

  final BusinessApi _api;

  Future<BusinessPage> list({String? search}) => mapDioErrors(() => _api.list(search: search));

  Future<List<Service>> services(String businessId) =>
      mapDioErrors(() => _api.services(businessId));

  Future<void> join(String businessId) => mapDioErrors(() => _api.join(businessId));
}

final businessApiProvider = Provider<BusinessApi>((ref) => BusinessApi(ref.read(dioProvider)));

final businessRepositoryProvider = Provider<BusinessRepository>(
  (ref) => BusinessRepository(ref.read(businessApiProvider)),
);
