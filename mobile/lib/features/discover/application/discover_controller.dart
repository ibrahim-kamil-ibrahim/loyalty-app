import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/business_repository.dart';
import '../domain/business.dart';

/// Sort fields supported by the discovery endpoint.
enum DiscoverSort { name, servicePrice, etbPerCoin, joinBonus }

extension DiscoverSortApi on DiscoverSort {
  String get apiValue => switch (this) {
    DiscoverSort.name => 'name',
    DiscoverSort.servicePrice => 'servicePrice',
    DiscoverSort.etbPerCoin => 'etbPerCoin',
    DiscoverSort.joinBonus => 'joinBonus',
  };
}

const Object _unset = Object();

/// Immutable query describing what the Discover screen currently shows.
///
/// Every field maps directly to a server query parameter; filtering and
/// sorting always happen on the backend.
class DiscoverQuery {
  const DiscoverQuery({
    this.search = '',
    this.category,
    this.joined,
    this.affordable,
    this.sortBy = DiscoverSort.name,
    this.sortDir = 'asc',
  });

  final String search;
  final String? category;
  final bool? joined;
  final bool? affordable;
  final DiscoverSort sortBy;
  final String sortDir;

  bool get hasFilters =>
      category != null || joined != null || affordable != null;

  bool get hasCustomSort =>
      sortBy != DiscoverSort.name || sortDir != 'asc';

  bool get hasActive => search.isNotEmpty || hasFilters || hasCustomSort;

  DiscoverQuery copyWith({
    String? search,
    Object? category = _unset,
    Object? joined = _unset,
    Object? affordable = _unset,
    DiscoverSort? sortBy,
    String? sortDir,
  }) {
    return DiscoverQuery(
      search: search ?? this.search,
      category: identical(category, _unset) ? this.category : category as String?,
      joined: identical(joined, _unset) ? this.joined : joined as bool?,
      affordable:
          identical(affordable, _unset) ? this.affordable : affordable as bool?,
      sortBy: sortBy ?? this.sortBy,
      sortDir: sortDir ?? this.sortDir,
    );
  }

  DiscoverQuery clearFilters() => copyWith(
        category: null,
        joined: null,
        affordable: null,
        sortBy: DiscoverSort.name,
        sortDir: 'asc',
      );
}

class DiscoverQueryNotifier extends Notifier<DiscoverQuery> {
  @override
  DiscoverQuery build() => const DiscoverQuery();

  void setSearch(String value) =>
      state = state.copyWith(search: value.trim());

  void setCategory(String? value) => state = state.copyWith(category: value);

  void setJoined(bool? value) => state = state.copyWith(joined: value);

  void setAffordable(bool? value) => state = state.copyWith(affordable: value);

  void setSort(DiscoverSort sortBy, {String? sortDir}) =>
      state = state.copyWith(sortBy: sortBy, sortDir: sortDir);

  void clearFilters() => state = state.clearFilters();

  void clearAll() => state = const DiscoverQuery();
}

final discoverQueryProvider =
    NotifierProvider<DiscoverQueryNotifier, DiscoverQuery>(
  DiscoverQueryNotifier.new,
);

/// One page of discovery results plus cursor/load-more state.
class DiscoverState {
  const DiscoverState({
    required this.items,
    this.nextCursor,
    this.loadingMore = false,
    this.loadMoreError,
  });

  final List<Business> items;
  final String? nextCursor;
  final bool loadingMore;
  final Object? loadMoreError;

  bool get hasMore => nextCursor != null;

  DiscoverState copyWith({
    List<Business>? items,
    Object? nextCursor = _unset,
    bool? loadingMore,
    Object? loadMoreError = _unset,
  }) {
    return DiscoverState(
      items: items ?? this.items,
      nextCursor: identical(nextCursor, _unset)
          ? this.nextCursor
          : nextCursor as String?,
      loadingMore: loadingMore ?? this.loadingMore,
      loadMoreError:
          identical(loadMoreError, _unset) ? this.loadMoreError : loadMoreError,
    );
  }
}

/// Server-driven ACTIVE business list for the Discover tab.
class DiscoverController extends AsyncNotifier<DiscoverState> {
  int _generation = 0;

  @override
  Future<DiscoverState> build() async {
    final query = ref.watch(discoverQueryProvider);
    _generation++;
    return _fetchFirst(query);
  }

  Future<DiscoverState> _fetchFirst(DiscoverQuery query) async {
    final page = await _fetchPage(query);
    return DiscoverState(items: page.items, nextCursor: page.nextCursor);
  }

  Future<BusinessPage> _fetchPage(
    DiscoverQuery query, {
    String? cursor,
  }) {
    return ref.read(businessRepositoryProvider).list(
          search: query.search.isEmpty ? null : query.search,
          category: query.category,
          joined: query.joined,
          affordable: query.affordable,
          sortBy: query.sortBy.apiValue,
          sortDir: query.sortDir,
          cursor: cursor,
        );
  }

  /// Re-fetches the first page while keeping the current query.
  Future<void> refresh() async {
    final query = ref.read(discoverQueryProvider);
    final generation = ++_generation;
    state = const AsyncLoading();
    final next = await AsyncValue.guard(() => _fetchFirst(query));
    if (generation == _generation) {
      state = next;
    }
  }

  /// Appends the next cursor page. Errors stay in state so the list remains.
  Future<void> loadMore() async {
    final current = state.value;
    if (current == null || current.loadingMore || !current.hasMore) return;

    final query = ref.read(discoverQueryProvider);
    final generation = _generation;
    final cursor = current.nextCursor;
    state = AsyncData(
      current.copyWith(loadingMore: true, loadMoreError: null),
    );

    try {
      final page = await _fetchPage(query, cursor: cursor);
      if (generation != _generation) return;
      final latest = state.value ?? current;
      state = AsyncData(
        latest.copyWith(
          items: [...latest.items, ...page.items],
          nextCursor: page.nextCursor,
          loadingMore: false,
          loadMoreError: null,
        ),
      );
    } catch (error) {
      if (generation != _generation) return;
      final latest = state.value ?? current;
      state = AsyncData(
        latest.copyWith(loadingMore: false, loadMoreError: error),
      );
    }
  }
}

final discoverControllerProvider =
    AsyncNotifierProvider<DiscoverController, DiscoverState>(
  DiscoverController.new,
);

/// Canonical categories among ACTIVE businesses (server-driven chips).
final discoverCategoriesProvider = FutureProvider<List<BusinessCategory>>(
  (ref) => ref.read(businessRepositoryProvider).categories(),
);

/// Service catalog of one business (used by the detail screen).
final businessServicesProvider = FutureProvider.family<List<Service>, String>(
  (ref, businessId) => ref.read(businessRepositoryProvider).services(businessId),
);
