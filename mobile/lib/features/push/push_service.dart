import 'dart:io';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'data/push_api.dart';

/// Firebase Cloud Messaging registration.
///
/// Push is opt-in and configuration-free by default: without the FCM
/// dart-defines (see README) nothing is initialized and the app keeps working.
class PushService {
  static const _projectId = String.fromEnvironment('FCM_PROJECT_ID');
  static const _apiKey = String.fromEnvironment('FCM_API_KEY');
  static const _appId = String.fromEnvironment('FCM_APP_ID');
  static const _senderId = String.fromEnvironment('FCM_SENDER_ID');

  static bool get enabled => _projectId.isNotEmpty && _appId.isNotEmpty;

  static String get _platform => Platform.isAndroid ? 'android' : 'ios';

  /// Requests permission, registers the FCM token with the API and keeps it
  /// fresh. Call it after a successful sign-in.
  static Future<void> register(Ref ref) async {
    if (!enabled) return;

    try {
      if (Firebase.apps.isEmpty) {
        await Firebase.initializeApp(
          options: const FirebaseOptions(
            apiKey: _apiKey,
            appId: _appId,
            messagingSenderId: _senderId,
            projectId: _projectId,
          ),
        );
      }

      final messaging = FirebaseMessaging.instance;
      final settings = await messaging.requestPermission();
      if (settings.authorizationStatus == AuthorizationStatus.denied) return;

      // The FCM registration token is what firebase-admin's sendEach() targets.
      // (v17 deprecates getToken in favour of the Installation ID flow, which
      // the backend push sender does not use yet.)
      // ignore: deprecated_member_use
      final token = await messaging.getToken();
      if (token != null) await ref.read(pushApiProvider).register(token, _platform);

      // ignore: deprecated_member_use
      messaging.onTokenRefresh.listen((token) {
        ref.read(pushApiProvider).register(token, _platform).ignore();
      });
    } catch (_) {
      // Push is optional: never break sign-in because FCM is unavailable.
    }
  }

  /// Removes this device's token (call it before clearing the session).
  static Future<void> unregister(Ref ref) async {
    if (!enabled) return;

    try {
      // ignore: deprecated_member_use
      final token = await FirebaseMessaging.instance.getToken();
      if (token != null) await ref.read(pushApiProvider).unregister(token);
    } catch (_) {
      // Best effort.
    }
  }
}
