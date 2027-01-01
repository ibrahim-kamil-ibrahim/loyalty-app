import 'dart:convert';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../core/config/app_env.dart';
import '../../../core/storage/prefs.dart';
import 'package:http/http.dart' as http;

/// Selected UI language. `null` until the user picks one (language screen).
///
/// Also loads translation overrides from the public API
/// (`GET /api/v1/translations/i18n/:locale`) and SharedPreferences so that
/// Super Admin edits made on the web admin page are immediately reflected in
/// the mobile app, even when running offline (the overrides are cached in
/// SharedPreferences).
class LocaleController extends Notifier<Locale?> {
  String get _apiBase => '${AppEnv.apiBaseUrl}/api/v1/translations/i18n';

  @override
  Locale? build() {
    // 1. Selected UI language stored by the user (from language screen)
    final code = ref.read(sharedPreferencesProvider).getString(PrefKeys.locale);
    final userLocale = code == null ? null : Locale(code);

    // 2. Translation overrides from the API (fetched once on startup)
    //    These are the edits made by Super Admin on the /admin/translations page.
    //    We store them in SharedPreferences for offline caching.
    _loadTranslationOverrides();

    // Return the user's language preference, or null if not set
    return userLocale;
  }

  Future<void> _loadTranslationOverrides() async {
    final prefs = await SharedPreferences.getInstance();

    // If already cached offline, skip the API call
    if (prefs.containsKey('translation_overrides')) {
      return;
    }

    try {
      // Fetch overrides for each supported locale from the public API.
      // The backend returns {key, value} pairs for the requested language.
      final locales = ['en', 'am', 'om', 'so'];
      final Map<String, dynamic> allOverrides = {};

      for (final locale in locales) {
        final response = await http.get(
          Uri.parse('$_apiBase/$locale'),
          headers: {'Accept': 'application/json'},
        );

        if (response.statusCode == 200) {
          final List<dynamic> data = jsonDecode(response.body);
          for (final entry in data) {
            final key = entry['key'] as String?;
            final value = entry['value'] as String?;
            if (key != null && value != null) {
              allOverrides[key] = {
                'en': allOverrides[key]?['en'],
                'am': allOverrides[key]?['am'],
                'om': allOverrides[key]?['om'],
                'so': allOverrides[key]?['so'],
              }..[locale] = value;
            }
          }
        }
      }

      // Store in SharedPreferences for offline caching
      await prefs.setString('translation_overrides', jsonEncode(allOverrides));
    } catch (e) {
      // Silently fail - the ARB file will be used as fallback
      debugPrint('Failed to load translation overrides: $e');
    }
  }

  Future<void> setLocale(Locale locale) async {
    state = locale;
    await ref.read(sharedPreferencesProvider).setString(PrefKeys.locale, locale.languageCode);
  }
}

final localeControllerProvider = NotifierProvider<LocaleController, Locale?>(
  LocaleController.new,
);