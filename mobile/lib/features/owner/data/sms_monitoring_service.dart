import 'dart:convert';
import 'dart:io' show Platform;

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import '../domain/payment_models.dart';

/// Android SMS bridge (`wafa/sms` channel).
///
/// The native BroadcastReceiver only queues sender/body/receivedAt when the
/// owner has explicitly enabled monitoring. OTP/password messages and
/// unrelated senders are filtered natively and again in Dart. `getPending()`
/// drains the native queue; raw bodies are never persisted by Dart.
class SmsMonitoringService {
  static const MethodChannel _channel = MethodChannel('wafa/sms');

  bool get isSupported => !kIsWeb && Platform.isAndroid;

  Future<String> permissionStatus() async {
    if (!isSupported) return 'unsupported';
    try {
      final value = await _channel.invokeMethod<String>('permissionStatus');
      return value ?? 'unknown';
    } on MissingPluginException {
      return 'unsupported';
    } on PlatformException {
      return 'unknown';
    }
  }

  /// Shows the Android runtime permission prompt. Returns the new status.
  Future<String> requestPermission() async {
    if (!isSupported) return 'unsupported';
    try {
      final value = await _channel.invokeMethod<String>('requestPermission');
      return value ?? 'denied';
    } on MissingPluginException {
      return 'unsupported';
    } on PlatformException {
      return 'denied';
    }
  }

  Future<void> setMonitoringEnabled(bool enabled) async {
    if (!isSupported) return;
    try {
      await _channel.invokeMethod<void>('setMonitoringEnabled', {'enabled': enabled});
    } on MissingPluginException {
      // Running on a build without the native channel (tests/desktop).
    } on PlatformException {
      // Status is surfaced by the controller.
    }
  }

  Future<List<PaymentSms>> getPending() async {
    if (!isSupported) return const [];
    try {
      final raw = await _channel.invokeMethod<String>('getPendingMessages');
      if (raw == null || raw.isEmpty) return const [];
      final decoded = jsonDecode(raw);
      if (decoded is! List) return const [];
      final messages = <PaymentSms>[];
      for (final entry in decoded.whereType<Map>()) {
        final sender = entry['sender']?.toString() ?? '';
        final body = entry['body']?.toString() ?? '';
        final received = int.tryParse('${entry['receivedAt']}');
        if (sender.isEmpty || body.isEmpty) continue;
        messages.add(PaymentSms(
          sender: sender,
          body: body,
          receivedAt: received == null
              ? DateTime.now().toUtc()
              : DateTime.fromMillisecondsSinceEpoch(received, isUtc: true),
        ));
      }
      return messages;
    } on MissingPluginException {
      return const [];
    } on PlatformException {
      return const [];
    }
  }

  Future<void> clearPending() async {
    if (!isSupported) return;
    try {
      await _channel.invokeMethod<void>('clearPendingMessages');
    } on MissingPluginException {
      // no-op
    } on PlatformException {
      // no-op
    }
  }

  Future<void> openAppSettings() async {
    if (!isSupported) return;
    try {
      await _channel.invokeMethod<void>('openAppSettings');
    } on MissingPluginException {
      // no-op
    } on PlatformException {
      // no-op
    }
  }

  /// "ignoring" | "optimized" | "unknown" | "unsupported".
  Future<String> batteryOptimizationStatus() async {
    if (!isSupported) return 'unsupported';
    try {
      final value = await _channel.invokeMethod<String>('batteryOptimizationStatus');
      return value ?? 'unknown';
    } on MissingPluginException {
      return 'unsupported';
    } on PlatformException {
      return 'unknown';
    }
  }

  /// Native SMS diagnostics (timestamps/counts only — never message bodies).
  Future<Map<String, dynamic>> diagnostics() async {
    if (!isSupported) return const {};
    try {
      final value = await _channel.invokeMethod<Map<dynamic, dynamic>>('smsDiagnostics');
      if (value == null) return const {};
      return value.map((key, value) => MapEntry(key.toString(), value));
    } on MissingPluginException {
      return const {};
    } on PlatformException {
      return const {};
    }
  }

  /// Opens Android's battery-optimization list so the owner can exempt WAFA.
  Future<void> openBatterySettings() async {
    if (!isSupported) return;
    try {
      await _channel.invokeMethod<void>('openBatterySettings');
    } on MissingPluginException {
      // no-op
    } on PlatformException {
      // no-op
    }
  }
}
