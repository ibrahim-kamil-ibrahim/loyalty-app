import 'dart:math';

/// Retry key for one user action; the API returns the original result for a
/// repeated key (bad-network safety, same as the web portals).
String newIdempotencyKey() {
  final random = Random.secure().nextInt(1 << 32);
  return '${DateTime.now().microsecondsSinceEpoch}-$random';
}
