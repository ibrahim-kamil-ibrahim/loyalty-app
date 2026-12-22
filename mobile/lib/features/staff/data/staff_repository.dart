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
    String? clientToken,
    String? phone,
    String? customerCode,
    required String amountEtb,
    required String idempotencyKey,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/staff/earn',
      data: {
        'clientToken': ?clientToken,
        'phone': ?phone,
        'customerCode': ?customerCode,
        'amountEtb': amountEtb,
        'idempotencyKey': idempotencyKey,
      },
    );
    return EarnResult.fromJson(response.data!);
  }

  Future<List<StaffServiceItem>> services() async {
    final response = await _dio.get<List<dynamic>>('/api/v1/staff/services');
    return (response.data ?? const [])
        .map((row) => StaffServiceItem.fromJson(row as Map<String, dynamic>))
        .toList();
  }

  Future<int> requestPhoneRedemption({
    String? phone,
    String? customerCode,
    required String serviceId,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/staff/redemptions/phone-request',
      data: {
        'phone': ?phone,
        'customerCode': ?customerCode,
        'serviceId': serviceId,
      },
    );
    return (response.data?['expiresInSeconds'] as int?) ?? 300;
  }

  Future<RedemptionResult> confirmPhoneRedemption({
    String? phone,
    String? customerCode,
    required String serviceId,
    required String code,
    required String idempotencyKey,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/staff/redemptions/phone-confirm',
      data: {
        'phone': ?phone,
        'customerCode': ?customerCode,
        'serviceId': serviceId,
        'code': code,
        'idempotencyKey': idempotencyKey,
      },
    );
    return RedemptionResult.fromJson(response.data!);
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
    String? clientToken,
    String? phone,
    String? customerCode,
    required String amountEtb,
    required String idempotencyKey,
  }) =>
      mapDioErrors(() => _api.earn(
            clientToken: clientToken,
            phone: phone,
            customerCode: customerCode,
            amountEtb: amountEtb,
            idempotencyKey: idempotencyKey,
          ));

  Future<List<StaffServiceItem>> services() => mapDioErrors(() => _api.services());

  Future<int> requestPhoneRedemption({
    String? phone,
    String? customerCode,
    required String serviceId,
  }) =>
      mapDioErrors(() => _api.requestPhoneRedemption(
            phone: phone,
            customerCode: customerCode,
            serviceId: serviceId,
          ));

  Future<RedemptionResult> confirmPhoneRedemption({
    String? phone,
    String? customerCode,
    required String serviceId,
    required String code,
    required String idempotencyKey,
  }) =>
      mapDioErrors(() => _api.confirmPhoneRedemption(
            phone: phone,
            customerCode: customerCode,
            serviceId: serviceId,
            code: code,
            idempotencyKey: idempotencyKey,
          ));
}

final staffApiProvider = Provider<StaffApi>((ref) => StaffApi(ref.read(dioProvider)));

final staffRepositoryProvider = Provider<StaffRepository>(
  (ref) => StaffRepository(ref.read(staffApiProvider), ref.read(sharedPreferencesProvider)),
);
