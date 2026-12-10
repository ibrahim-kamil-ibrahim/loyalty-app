import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/network/dio_provider.dart';
import '../../../core/storage/prefs.dart';
import '../domain/staff_models.dart';

class StaffApi {
  StaffApi(this._dio);

  final Dio _dio;

  Future<StaffShift> shift({String? cursor, int limit = 20}) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/staff/shift',
      queryParameters: {'limit': limit, 'cursor': ?cursor},
    );
    return StaffShift.fromJson(response.data!);
  }

  Future<RedemptionLookup> lookup(String code) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/staff/redemptions/lookup',
      queryParameters: {'code': code},
    );
    return RedemptionLookup.fromJson(response.data!);
  }

  Future<RedemptionResult> confirm(String code, String idempotencyKey) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/staff/redemptions/confirm',
      data: {'code': code, 'idempotencyKey': idempotencyKey},
    );
    return RedemptionResult.fromJson(response.data!);
  }

  Future<EarnResult> earn({
    required String clientToken,
    required String amountEtb,
    required String idempotencyKey,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/staff/earn',
      data: {
        'clientToken': clientToken,
        'amountEtb': amountEtb,
        'idempotencyKey': idempotencyKey,
      },
    );
    return EarnResult.fromJson(response.data!);
  }
}

/// Staff-side repository with an offline snapshot of the shift (business,
/// coin rule and today's rows) so the shell still renders without internet.
class StaffRepository {
  StaffRepository(this._api, this._prefs);

  final StaffApi _api;
  final SharedPreferences _prefs;

  Future<StaffShift> shift({String? cursor}) async {
    try {
      final shift = await mapDioErrors(() => _api.shift(cursor: cursor));
      if (cursor == null) {
        await _prefs.setString(PrefKeys.staffShiftCache, jsonEncode(shift.toJson()));
      }
      return shift;
    } on ApiException catch (error) {
      if (error.isNetworkError && cursor == null) {
        final cached = _cachedShift();
        if (cached != null) return cached;
      }
      rethrow;
    }
  }

  StaffShift? _cachedShift() {
    final raw = _prefs.getString(PrefKeys.staffShiftCache);
    if (raw == null) return null;
    try {
      return StaffShift.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      return null;
    }
  }

  Future<RedemptionLookup> lookup(String code) =>
      mapDioErrors(() => _api.lookup(code));

  Future<RedemptionResult> confirm(String code, String idempotencyKey) =>
      mapDioErrors(() => _api.confirm(code, idempotencyKey));

  Future<EarnResult> earn({
    required String clientToken,
    required String amountEtb,
    required String idempotencyKey,
  }) =>
      mapDioErrors(() => _api.earn(
            clientToken: clientToken,
            amountEtb: amountEtb,
            idempotencyKey: idempotencyKey,
          ));
}

final staffApiProvider = Provider<StaffApi>((ref) => StaffApi(ref.read(dioProvider)));

final staffRepositoryProvider = Provider<StaffRepository>(
  (ref) => StaffRepository(ref.read(staffApiProvider), ref.read(sharedPreferencesProvider)),
);
