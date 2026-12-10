import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/storage/prefs.dart';

/// Whether the user accepted the Terms and Privacy Policy on this device.
class ConsentController extends Notifier<bool> {
  @override
  bool build() =>
      ref.read(sharedPreferencesProvider).getBool(PrefKeys.consentAccepted) ?? false;

  Future<void> accept() async {
    state = true;
    final prefs = ref.read(sharedPreferencesProvider);
    await prefs.setBool(PrefKeys.consentAccepted, true);
    await prefs.setString(PrefKeys.consentVersion, consentVersion);
  }
}

/// Bump when the Terms/Privacy text changes materially (re-consent later).
const consentVersion = '2026-12-10';

final consentControllerProvider =
    NotifierProvider<ConsentController, bool>(ConsentController.new);
