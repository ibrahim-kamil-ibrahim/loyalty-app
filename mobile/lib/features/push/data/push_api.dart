import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/network/dio_provider.dart';

class PushApi {
  PushApi(this._dio);

  final Dio _dio;

  Future<void> register(String token, String platform) => mapDioErrors(
        () => _dio.post<void>(
          '/api/v1/notifications/devices',
          data: {'token': token, 'platform': platform},
        ),
      );

  Future<void> unregister(String token) => mapDioErrors(
        () => _dio.delete<void>(
          '/api/v1/notifications/devices',
          data: {'token': token},
        ),
      );
}

final pushApiProvider = Provider<PushApi>((ref) => PushApi(ref.read(dioProvider)));
