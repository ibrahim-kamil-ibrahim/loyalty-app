import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/network/dio_provider.dart';
import '../domain/business.dart';

class BusinessApi {
  BusinessApi(this._dio);

  final Dio _dio;

  Future<BusinessPage> list({
    String? search,
    String? category,
    bool? joined,
    bool? affordable,
    String? sortBy,
    String? sortDir,
    String? cursor,
    int limit = 20,
  }) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/client/businesses',
      queryParameters: {
        'limit': limit,
        if (search != null && search.isNotEmpty) 'search': search,
        if (category != null && category.isNotEmpty) 'category': category,
        'joined': ?joined,
        'affordable': ?affordable,
        'sortBy': ?sortBy,
        'sortDir': ?sortDir,
        if (cursor != null && cursor.isNotEmpty) 'cursor': cursor,
      },
    );
    final data = response.data!;
    return BusinessPage(
      (data['data'] as List<dynamic>)
          .map((row) => Business.fromJson(row as Map<String, dynamic>))
          .toList(growable: false),
      data['nextCursor'] as String?,
    );
  }

  Future<List<BusinessCategory>> categories() async {
    final response = await _dio.get<List<dynamic>>(
      '/api/v1/client/businesses/categories',
    );
    return (response.data ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(BusinessCategory.fromJson)
        .toList(growable: false);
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

  Future<BusinessPage> list({
    String? search,
    String? category,
    bool? joined,
    bool? affordable,
    String? sortBy,
    String? sortDir,
    String? cursor,
    int limit = 20,
  }) =>
      mapDioErrors(
        () => _api.list(
          search: search,
          category: category,
          joined: joined,
          affordable: affordable,
          sortBy: sortBy,
          sortDir: sortDir,
          cursor: cursor,
          limit: limit,
        ),
      );

  Future<List<BusinessCategory>> categories() =>
      mapDioErrors(() => _api.categories());

  Future<List<Service>> services(String businessId) =>
      mapDioErrors(() => _api.services(businessId));

  Future<void> join(String businessId) => mapDioErrors(() => _api.join(businessId));
}

final businessApiProvider = Provider<BusinessApi>((ref) => BusinessApi(ref.read(dioProvider)));

final businessRepositoryProvider = Provider<BusinessRepository>(
  (ref) => BusinessRepository(ref.read(businessApiProvider)),
);
