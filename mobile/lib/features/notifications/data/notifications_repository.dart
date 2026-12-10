import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/models/paged.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/network/dio_provider.dart';
import '../domain/notification_item.dart';

class NotificationsApi {
  NotificationsApi(this._dio);

  final Dio _dio;

  Future<Paged<NotificationItem>> list({String? cursor, int limit = 20}) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/client/notifications',
      queryParameters: {'limit': limit, 'cursor': ?cursor},
    );
    final data = response.data!;
    return Paged(
      (data['data'] as List<dynamic>)
          .map((row) => NotificationItem.fromJson(row as Map<String, dynamic>))
          .toList(),
      data['nextCursor'] as String?,
    );
  }
}

class NotificationsRepository {
  NotificationsRepository(this._api);

  final NotificationsApi _api;

  Future<Paged<NotificationItem>> page({String? cursor}) =>
      mapDioErrors(() => _api.list(cursor: cursor));
}

final notificationsApiProvider =
    Provider<NotificationsApi>((ref) => NotificationsApi(ref.read(dioProvider)));

final notificationsRepositoryProvider = Provider<NotificationsRepository>(
  (ref) => NotificationsRepository(ref.read(notificationsApiProvider)),
);
