import 'package:dio/dio.dart';

/// Every API/transport failure normalized for the UI layer.
class ApiException implements Exception {
  ApiException({this.statusCode, this.code = 'UNKNOWN', this.message = 'Something went wrong.'});

  final int? statusCode;
  final String code;
  final String message;

  bool get isNetworkError => statusCode == null;
  bool get isUnauthorized => statusCode == 401;

  factory ApiException.fromDio(DioException error) {
    final response = error.response;
    if (response == null) {
      return ApiException(code: 'NETWORK', message: 'Network error');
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
      );
    }

    return ApiException(
      statusCode: response.statusCode,
      code: 'HTTP_${response.statusCode}',
      message: 'Request failed',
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
