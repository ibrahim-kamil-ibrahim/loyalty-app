import 'package:dio/dio.dart';

/// Every API/transport failure normalized for the UI layer.
class ApiException implements Exception {
  ApiException({
    this.statusCode,
    this.code = 'UNKNOWN',
    this.message = 'Something went wrong.',
    this.details,
  });

  final int? statusCode;
  final String code;
  final String message;
  final Map<String, dynamic>? details;

  bool get isNetworkError => statusCode == null;
  bool get isUnauthorized => statusCode == 401;

  factory ApiException.fromDio(DioException error) {
    final response = error.response;

    if (response == null) {
      // No HTTP response: report the real transport cause, not just "network".
      final host = error.requestOptions.uri.host;
      final (code, reason) = switch (error.type) {
        DioExceptionType.connectionTimeout ||
        DioExceptionType.sendTimeout ||
        DioExceptionType.receiveTimeout =>
          ('TIMEOUT', 'timeout connecting to $host'),
        DioExceptionType.connectionError => ('CONNECTION_ERROR', 'cannot connect to $host'),
        DioExceptionType.cancel => ('CANCELLED', 'request cancelled'),
        DioExceptionType.badCertificate => ('BAD_CERTIFICATE', 'invalid certificate for $host'),
        _ => ('NETWORK', error.message ?? 'network error'),
      };
      return ApiException(code: code, message: reason);
    }

    final data = response.data;
    if (data is Map<String, dynamic>) {
      final body = data['message'];
      final message = body is List
          ? body.join(', ')
          : body is String
              ? body
              : 'Request failed';
      return ApiException(
        statusCode: response.statusCode,
        code: (data['code'] as String?) ?? 'HTTP_${response.statusCode}',
        message: message,
        details: data,
      );
    }

    return ApiException(
      statusCode: response.statusCode,
      code: 'HTTP_${response.statusCode}',
      message: 'Request failed (HTTP ${response.statusCode})',
    );
  }

  @override
  String toString() => 'ApiException($statusCode, $code, $message)';
}

/// Runs a Dio call and converts every transport failure into [ApiException].
Future<T> mapDioErrors<T>(Future<T> Function() call) async {
  try {
    return await call();
  } on DioException catch (error) {
    throw ApiException.fromDio(error);
  }
}
