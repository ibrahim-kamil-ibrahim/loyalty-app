import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/business_repository.dart';
import '../domain/business.dart';

/// Searchable business list for the Discover tab.
class DiscoverController extends AsyncNotifier<List<Business>> {
  String _search = '';

  @override
  Future<List<Business>> build() => _load();

  Future<List<Business>> _load() async {
    final page = await ref.read(businessRepositoryProvider).list(search: _search);
    return page.items;
  }

  Future<void> search(String term) async {
    _search = term.trim();
    state = const AsyncLoading();
    state = await AsyncValue.guard(_load);
  }
}

final discoverControllerProvider =
    AsyncNotifierProvider<DiscoverController, List<Business>>(DiscoverController.new);

/// Service catalog of one business (used by the detail screen).
final businessServicesProvider = FutureProvider.family<List<Service>, String>(
  (ref, businessId) => ref.read(businessRepositoryProvider).services(businessId),
);
