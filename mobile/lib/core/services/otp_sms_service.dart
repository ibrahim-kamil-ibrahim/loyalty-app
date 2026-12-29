import 'dart:io' show Platform;

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Android bridge that captures a 6-digit WAFA / OneCo verification code from
/// an incoming SMS while the login screen is waiting for one.
///
/// The native receiver only stores a code while [setOtpCapture] is enabled
/// (during an active OTP request), and only for messages that mention a
/// verification or redemption code.
class OtpSmsService {
  const OtpSmsService();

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

  Future<void> setOtpCapture(bool enabled) async {
    if (!isSupported) return;
    try {
      await _channel.invokeMethod<void>('setOtpCapture', {'enabled': enabled});
    } on MissingPluginException {
      // Tests / desktop builds without the native channel.
    } on PlatformException {
      // Auto-fill is best-effort; manual entry still works.
    }
  }

  Future<String?> getPendingOtp() async {
    if (!isSupported) return null;
    try {
      return await _channel.invokeMethod<String>('getPendingOtp');
    } on MissingPluginException {
      return null;
    } on PlatformException {
      return null;
    }
  }

  Future<void> clearPendingOtp() async {
    if (!isSupported) return;
    try {
      await _channel.invokeMethod<void>('clearPendingOtp');
    } on MissingPluginException {
      // no-op
    } on PlatformException {
      // no-op
    }
  }
}
