import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Local, non-sensitive storage. Tokens never live here (CLAUDE.md §Mobile).
final sharedPreferencesProvider = Provider<SharedPreferences>(
  (ref) => throw UnimplementedError('sharedPreferencesProvider must be overridden in main()'),
);

abstract final class PrefKeys {
  static const locale = 'app.locale';
  static const cachedUser = 'cache.user';
  static const cachedWallets = 'cache.wallets';
  static const staffShiftCache = 'cache.staff_shift';
  static const pendingEarns = 'staff.pending_earns';
  static const rejectedEarns = 'staff.rejected_earns';
  static const unlockedEarns = 'staff.unlocked_earns';
  static const consentAccepted = 'consent.accepted';
  static const consentVersion = 'consent.version';
  static const namePromptDismissed = 'profile.name_prompt_dismissed';
  static const themeMode = 'app.theme_mode';
  static const appLockBiometric = 'security.app_lock_biometric';

  // Owner app (non-sensitive local preferences and caches only).
  static const ownerActiveBusinessId = 'owner.active_business';
  static const ownerPaymentSettings = 'owner.payment_settings';
  static const ownerPaymentEvents = 'owner.payment_events';
  static const ownerLastPaymentSync = 'owner.payment_last_sync';
  static const ownerLastPaymentDetection = 'owner.payment_last_detection';
  static const ownerPendingPaymentUploads = 'owner.pending_payment_uploads';
static const ownerPaymentDeviceId = 'owner.payment_device_id';
}
