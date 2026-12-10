import 'dart:convert';

/// Reads a JWT payload **without verifying** it.
///
/// Only used for local display (client id on a queued earn). The backend always
/// verifies the signature before trusting the token.
Map<String, dynamic>? decodeJwtPayload(String token) {
  final parts = token.split('.');
  if (parts.length < 2) return null;

  try {
    final normalized = base64.normalize(parts[1].replaceAll('-', '+').replaceAll('_', '/'));
    final decoded = jsonDecode(utf8.decode(base64.decode(normalized)));
    return decoded is Map<String, dynamic> ? decoded : null;
  } catch (_) {
    return null;
  }
}
