import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/models/paged.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/network/dio_provider.dart';
import '../domain/ledger_entry.dart';

class HistoryApi {
  HistoryApi(this._dio);

  final Dio _dio;

  Future<Paged<LedgerEntry>> transactions({String? cursor, int limit = 20}) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/client/transactions',
      queryParameters: {'limit': limit, 'cursor': ?cursor},
    );
    final data = response.data!;
    return Paged(
      (data['data'] as List<dynamic>)
          .map((row) => LedgerEntry.fromJson(row as Map<String, dynamic>))
          .toList(),
      data['nextCursor'] as String?,
    );
  }
}

class HistoryRepository {
  HistoryRepository(this._api);

  final HistoryApi _api;

  Future<Paged<LedgerEntry>> page({String? cursor}) =>
      mapDioErrors(() => _api.transactions(cursor: cursor));
}

final historyApiProvider = Provider<HistoryApi>((ref) => HistoryApi(ref.read(dioProvider)));

final historyRepositoryProvider = Provider<HistoryRepository>(
  (ref) => HistoryRepository(ref.read(historyApiProvider)),
);
