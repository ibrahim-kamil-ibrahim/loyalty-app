import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/network/dio_provider.dart';
import '../domain/income_expense_models.dart';
import '../domain/owner_models.dart' show Paged;

/// Owner-only income/expense endpoints. The backend enforces OWNER role and
/// account ownership; this client never writes coin data.
class IncomeExpenseApi {
  IncomeExpenseApi(this._dio);

  final Dio _dio;
  static const _base = '/api/v1/owner/income-expense';

  Future<List<IncomeExpenseAccount>> accounts() async {
    final response = await mapDioErrors(
      () => _dio.get<List<dynamic>>('$_base/accounts'),
    );
    return (response.data ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(IncomeExpenseAccount.fromJson)
        .toList(growable: false);
  }

  Future<Paged<IncomeExpenseEntry>> entries({
    required String accountId,
    String? month,
    String? type,
    String? category,
    String? search,
    String? cursor,
    int limit = 20,
  }) async {
    final data = await mapDioErrors(
      () => _dio.get<Map<String, dynamic>>(
        '$_base/entries',
        queryParameters: {
          'accountId': accountId,
          'month': ?month,
          'type': ?type,
          'category': ?category,
          'search': ?search,
          'cursor': ?cursor,
          'limit': limit,
        },
      ),
    );
    final map = data.data ?? const {};
    return Paged(
      data: ((map['data'] as List<dynamic>?) ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(IncomeExpenseEntry.fromJson)
          .toList(growable: false),
      nextCursor: map['nextCursor'] as String?,
    );
  }

  Future<IncomeExpenseSummary> summary({
    required String accountId,
    required String month,
  }) async {
    final response = await mapDioErrors(
      () => _dio.get<Map<String, dynamic>>(
        '$_base/summary',
        queryParameters: {'accountId': accountId, 'month': month},
      ),
    );
    return IncomeExpenseSummary.fromJson(response.data ?? const {});
  }

  Future<IncomeExpenseEntry> createEntry(Map<String, dynamic> body) async {
    final response = await mapDioErrors(
      () => _dio.post<Map<String, dynamic>>('$_base/entries', data: body),
    );
    return IncomeExpenseEntry.fromJson(response.data!);
  }

  Future<IncomeExpenseEntry> updateEntry(String entryId, Map<String, dynamic> body) async {
    final response = await mapDioErrors(
      () => _dio.patch<Map<String, dynamic>>('$_base/entries/$entryId', data: body),
    );
    return IncomeExpenseEntry.fromJson(response.data!);
  }

  Future<void> deleteEntry(String entryId) async {
    await mapDioErrors(() => _dio.delete<Map<String, dynamic>>('$_base/entries/$entryId'));
  }

  Future<List<IncomeExpenseHistoryItem>> history(String entryId) async {
    final response = await mapDioErrors(
      () => _dio.get<List<dynamic>>('$_base/entries/$entryId/history'),
    );
    return (response.data ?? const [])
        .whereType<Map<String, dynamic>>()
        .map(IncomeExpenseHistoryItem.fromJson)
        .toList(growable: false);
  }
}

final incomeExpenseApiProvider =
    Provider<IncomeExpenseApi>((ref) => IncomeExpenseApi(ref.read(dioProvider)));
