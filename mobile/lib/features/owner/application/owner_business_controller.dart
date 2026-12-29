import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/storage/prefs.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/domain/app_user.dart';

/// Businesses owned by the signed-in user (from `GET /me`).
final ownerBusinessesProvider = Provider<List<OwnedBusinessRef>>((ref) {
  final user = ref.watch(authControllerProvider).value;
  if (user == null || user.role != UserRole.owner) return const [];
  return user.ownedBusinesses;
});

/// Persisted active business selection (non-sensitive id in shared prefs).
class OwnerSelectedBusinessId extends Notifier<String?> {
  @override
  String? build() =>
      ref.read(sharedPreferencesProvider).getString(PrefKeys.ownerActiveBusinessId);

  Future<void> select(String businessId) async {
    state = businessId;
    await ref
        .read(sharedPreferencesProvider)
        .setString(PrefKeys.ownerActiveBusinessId, businessId);
  }
}

final ownerSelectedBusinessIdProvider =
    NotifierProvider<OwnerSelectedBusinessId, String?>(OwnerSelectedBusinessId.new);

/// Active business: the selected one if still owned, else the first owned
/// business (auto-select for single-business owners).
final activeOwnerBusinessProvider = Provider<OwnedBusinessRef?>((ref) {
  final businesses = ref.watch(ownerBusinessesProvider);
  if (businesses.isEmpty) return null;
  final selectedId = ref.watch(ownerSelectedBusinessIdProvider);
  if (selectedId != null) {
    for (final business in businesses) {
      if (business.id == selectedId) return business;
    }
  }
  return businesses.first;
});

final activeOwnerBusinessIdProvider = Provider<String?>(
  (ref) => ref.watch(activeOwnerBusinessProvider)?.id,
);
