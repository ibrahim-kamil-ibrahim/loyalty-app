import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app.dart';
import 'core/storage/prefs.dart';
import 'features/push/push_service.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Paint edge-to-edge so the app's own background flows behind the system
  // status/navigation bars instead of leaving a white system strip at the
  // bottom of the screen.
  await SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  // Initialize Firebase before runApp (when push is configured) so a
  // terminated-state notification tap can be read as the launch message.
  await PushService.initialize();
  final prefs = await SharedPreferences.getInstance();

  runApp(
    ProviderScope(
      overrides: [sharedPreferencesProvider.overrideWithValue(prefs)],
      child: const LoyaltyApp(),
    ),
  );
}
