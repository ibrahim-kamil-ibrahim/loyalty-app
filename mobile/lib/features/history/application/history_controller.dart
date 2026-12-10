import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/models/paged.dart';
import '../data/history_repository.dart';
import '../domain/ledger_entry.dart';

class HistoryController extends AsyncNotifier<Paged<LedgerEntry>> {
  bool _loadingMore = false;

  @override
  Future<Paged<LedgerEntry>> build() => _fetch(null);

  Future<Paged<LedgerEntry>> _fetch(String? cursor) =>
      ref.read(historyRepositoryProvider).page(cursor: cursor);

  Future<void> refresh() async {
    state = const AsyncLoading();
    state = await AsyncValue.guard(() => _fetch(null));
  }

  Future<void> loadMore() async {
    final current = state.value;
    if (current == null || !current.hasMore || _loadingMore) return;

    _loadingMore = true;
    try {
      final next = await _fetch(current.nextCursor);
      state = AsyncData(current.append(next));
    } catch (error, stackTrace) {
      // Keep the loaded items; surface the failure without destroying them.
      state = AsyncError(error, stackTrace);
    } finally {
      _loadingMore = false;
    }
  }
}

final historyControllerProvider =
    AsyncNotifierProvider<HistoryController, Paged<LedgerEntry>>(HistoryController.new);
