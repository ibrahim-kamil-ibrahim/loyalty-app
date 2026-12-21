import 'dart:io';

import 'package:firebase_core/firebase_core.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'data/push_api.dart';
import 'messaging_facade.dart';

/// Firebase Cloud Messaging registration.
///
/// Push is opt-in and configuration-free by default: without the FCM
/// dart-defines (see README) nothing is initialized and the app keeps working.
/// Every call is best-effort and never throws — a push failure must not break
/// sign-in, logout or any other action.
class PushService {
  static const _projectId = String.fromEnvironment('FCM_PROJECT_ID');
  static const _apiKey = String.fromEnvironment('FCM_API_KEY');
  static const _appId = String.fromEnvironment('FCM_APP_ID');
  static const _senderId = String.fromEnvironment('FCM_SENDER_ID');

  /// Android notification channel background notifications post to. Must stay
  /// in sync with `ANDROID_NOTIFICATION_CHANNEL_ID` in the backend
  /// (`firebase-push.provider.ts`).
  static const channelId = 'loyalty_updates';

  static bool get enabled => _projectId.isNotEmpty && _appId.isNotEmpty;

  static String get platform => Platform.isAndroid ? 'android' : 'ios';

  /// Initializes Firebase as early as possible — call it from `main()` before
  /// `runApp` so background/terminated tap handlers can read the launch
  /// message. Safe to call when push is disabled or the options are bad.
  static Future<void> initialize() async {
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
    } catch (_) {
      // Push is optional: a bad configuration must not stop the app.
    }
  }

  /// Requests permission and registers the FCM token with the API. Call it
  /// after a successful sign-in. Never throws.
  static Future<void> register(Ref ref) async {
    final messaging = ref.read(messagingFacadeProvider);
    if (messaging == null) return;

    try {
      if (!await messaging.requestPermission()) return;

      // The FCM registration token is what firebase-admin's sendEach() targets.
      // (v17 deprecates getToken in favour of the Installation ID flow, which
      // the backend push sender does not use yet.)
      final token = await messaging.getToken();
      if (token != null) await ref.read(pushApiProvider).register(token, platform);
    } catch (_) {
      // Push is optional: never break sign-in because FCM is unavailable.
    }
  }

  /// Removes this device's token (call it before clearing the session) and
  /// drops the local token so the next sign-in gets a fresh one. Never throws.
  static Future<void> unregister(Ref ref) async {
    final messaging = ref.read(messagingFacadeProvider);
    if (messaging == null) return;

    try {
      final token = await messaging.getToken();
      if (token != null) await ref.read(pushApiProvider).unregister(token);
      await messaging.deleteToken();
    } catch (_) {
      // Best effort.
    }
  }
}

/// `null` when push is not configured (no FCM dart-defines): every caller
/// treats that as "push off" and touches no Firebase API. Tests override this
/// with a fake facade.
final messagingFacadeProvider = Provider<MessagingFacade?>((ref) {
  return PushService.enabled ? const FirebaseMessagingFacade() : null;
});
