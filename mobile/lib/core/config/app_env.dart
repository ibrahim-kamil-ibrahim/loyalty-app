/// Environment configuration.
///
/// Override at build time:
/// `flutter build apk --release --dart-define=API_BASE_URL=https://loyalty.oneco.solutions`
///
/// The value is the API **origin**. Every request path already starts with
/// `/api/v1`, so a value that ends with `/api/v1` is accepted and trimmed.
/// There is deliberately no localhost/emulator default: the app always talks
/// to the production API unless the build explicitly overrides it.
abstract final class AppEnv {
  static const _override = String.fromEnvironment('API_BASE_URL');

  /// Production API origin.
  static const productionApiBaseUrl = 'https://loyalty.oneco.solutions';

  static String get apiBaseUrl {
    var base = _override.isEmpty ? productionApiBaseUrl : _override;

    base = base.trim();
    while (base.endsWith('/')) {
      base = base.substring(0, base.length - 1);
    }
    // Paths already include /api/v1: accept an origin with or without it.
    if (base.endsWith('/api/v1')) {
      base = base.substring(0, base.length - '/api/v1'.length);
    }
    return base;
  }

  /// Seconds between client-QR refreshes. The token itself is valid for 120 s,
  /// so refreshing every 90 s always leaves a usable window.
  static const qrRefreshSeconds = 90;
}
