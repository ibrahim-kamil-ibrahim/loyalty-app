import 'package:flutter/material.dart';

/// Root messenger used by app-level hosts (share intake, etc.) that sit above
/// the navigator in MaterialApp.builder.
final rootScaffoldMessengerKey = GlobalKey<ScaffoldMessengerState>();

void showRootSnack(String message, {bool error = false}) {
  final messenger = rootScaffoldMessengerKey.currentState;
  if (messenger == null) return;
  messenger.showSnackBar(
    SnackBar(
      content: Text(message),
      backgroundColor: error ? const Color(0xFFDC4C64) : null,
    ),
  );
}
