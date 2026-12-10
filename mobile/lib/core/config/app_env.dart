import 'dart:io' show Platform;

import 'package:flutter/foundation.dart';

/// Environment configuration.
///
/// Override at build time: `flutter run --dart-define=API_BASE_URL=http://…`.
abstract final class AppEnv {
  static const _override = String.fromEnvironment('API_BASE_URL');

  /// Android emulators reach the host machine at 10.0.2.2; iOS simulators at
  /// localhost (CLAUDE.md §Mobile).
  static String get apiBaseUrl {
    if (_override.isNotEmpty) return _override;
    if (!kIsWeb && Platform.isAndroid) return 'http://10.0.2.2:3001';
    return 'http://localhost:3001';
  }

  /// Seconds between client-QR refreshes. The token itself is valid for 120 s,
  /// so refreshing every 90 s always leaves a usable window.
  static const qrRefreshSeconds = 90;
}
