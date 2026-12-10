import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/network/dio_provider.dart';

class QrToken {
  const QrToken({required this.token, required this.expiresIn, required this.issuedAt});

  final String token;
  final int expiresIn;
  final DateTime issuedAt;

  DateTime get expiresAt => issuedAt.add(Duration(seconds: expiresIn));
}

class QrApi {
  QrApi(this._dio);

  final Dio _dio;

  Future<QrToken> fetch() async {
    final issuedAt = DateTime.now();
    final response = await _dio.get<Map<String, dynamic>>('/api/v1/client/qr');
    final data = response.data!;
    return QrToken(
      token: data['token'] as String,
      expiresIn: data['expiresIn'] as int,
      issuedAt: issuedAt,
    );
  }
}

class QrRepository {
  QrRepository(this._api);

  final QrApi _api;

  Future<QrToken> fetch() => mapDioErrors(() => _api.fetch());
}

final qrApiProvider = Provider<QrApi>((ref) => QrApi(ref.read(dioProvider)));

final qrRepositoryProvider = Provider<QrRepository>(
  (ref) => QrRepository(ref.read(qrApiProvider)),
);
