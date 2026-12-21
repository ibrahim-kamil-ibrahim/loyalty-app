import 'dart:io';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/services.dart';

/// Thin seam over `firebase_messaging` so registration, message handling and
/// tap routing can be unit-tested without Firebase: tests inject a fake, the
/// app injects [FirebaseMessagingFacade] (see `messagingFacadeProvider` in
/// `push_service.dart`).
abstract class MessagingFacade {
  /// Asks for the notification permission (Android 13+/iOS). Returns false
  /// when the user or policy denied it — callers must then skip registration.
  Future<bool> requestPermission();

  /// Current FCM registration token (null when FCM is unavailable).
  Future<String?> getToken();

  /// Drops the local token so the next sign-in registers a fresh one.
  Future<void> deleteToken();

  /// Fires when FCM rotates the registration token.
  Stream<String> get onTokenRefresh;

  /// Notification received while the app is in the foreground.
  Stream<RemoteMessage> get onMessage;

  /// User tapped a system-tray notification while the app was backgrounded.
  Stream<RemoteMessage> get onMessageOpenedApp;

  /// Notification the app was cold-started from (terminated state), if any.
  Future<RemoteMessage?> getInitialMessage();

  /// Creates (or renames) the Android notification channel that background
  /// notifications post to. No-op outside Android; never throws.
  Future<void> createNotificationChannel({required String id, required String name});
}

/// Real implementation talking to the `firebase_messaging` plugin.
class FirebaseMessagingFacade implements MessagingFacade {
  const FirebaseMessagingFacade();

  @override
  Future<bool> requestPermission() async {
    final settings = await FirebaseMessaging.instance.requestPermission();
    return settings.authorizationStatus != AuthorizationStatus.denied;
  }

  @override
  Future<String?> getToken() {
    // ignore: deprecated_member_use
    return FirebaseMessaging.instance.getToken();
  }

  @override
  Future<void> deleteToken() {
    // ignore: deprecated_member_use
    return FirebaseMessaging.instance.deleteToken();
  }

  @override
  Stream<String> get onTokenRefresh {
    // ignore: deprecated_member_use
    return FirebaseMessaging.instance.onTokenRefresh;
  }

  @override
  Stream<RemoteMessage> get onMessage => FirebaseMessaging.onMessage;

  @override
  Stream<RemoteMessage> get onMessageOpenedApp => FirebaseMessaging.onMessageOpenedApp;

  @override
  Future<RemoteMessage?> getInitialMessage() => FirebaseMessaging.instance.getInitialMessage();

  @override
  Future<void> createNotificationChannel({required String id, required String name}) async {
    if (!Platform.isAndroid) return;
    // Created/renamed by MainActivity through the loyalty/push channel.
    await const MethodChannel('loyalty/push').invokeMethod<void>(
      'createNotificationChannel',
      <String, Object?>{'id': id, 'name': name},
    );
  }
}
