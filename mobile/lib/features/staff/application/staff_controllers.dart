import 'dart:async';
import 'dart:convert';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/storage/prefs.dart';
import '../data/staff_repository.dart';
import '../domain/pending_earn.dart';
import '../domain/staff_models.dart';

/// True while the device has any network connection.
final onlineProvider = StreamProvider<bool>((ref) async* {
  final connectivity = Connectivity();
  yield _isOnline(await connectivity.checkConnectivity());
  yield* connectivity.onConnectivityChanged.map(_isOnline);
});

bool _isOnline(List<ConnectivityResult> results) => !results.contains(ConnectivityResult.none);

/// Today's shift (business, coin rule, totals, my transactions).
class StaffShiftController extends AsyncNotifier<StaffShift> {
  bool _loadingMore = false;

  @override
  Future<StaffShift> build() => ref.read(staffRepositoryProvider).shift();

  Future<void> refresh() async {
    state = const AsyncLoading();
    state = await AsyncValue.guard(() => ref.read(staffRepositoryProvider).shift());
  }

  Future<void> loadMore() async {
    final current = state.value;
    if (current == null || current.nextCursor == null || _loadingMore) return;

    _loadingMore = true;
    try {
      final next = await ref.read(staffRepositoryProvider).shift(cursor: current.nextCursor);
      state = AsyncData(current.append(next));
    } catch (error, stackTrace) {
      state = AsyncError(error, stackTrace);
    } finally {
      _loadingMore = false;
    }
  }
}

final staffShiftControllerProvider =
    AsyncNotifierProvider<StaffShiftController, StaffShift>(StaffShiftController.new);

/// Offline EARN queue: persists to shared prefs and drains itself whenever the
/// device comes back online. Items keep their idempotency key across retries.
class PendingSyncController extends Notifier<List<PendingEarn>> {
  bool _syncing = false;

  @override
  List<PendingEarn> build() => _load();

  List<PendingEarn> _load() {
    final raw = ref.read(sharedPreferencesProvider).getString(PrefKeys.pendingEarns);
    if (raw == null) return const [];
    try {
      return (jsonDecode(raw) as List<dynamic>)
          .map((row) => PendingEarn.fromJson(row as Map<String, dynamic>))
          .toList();
    } catch (_) {
      return const [];
    }
  }

  Future<void> _persist(List<PendingEarn> items) => ref
      .read(sharedPreferencesProvider)
      .setString(PrefKeys.pendingEarns, jsonEncode(items.map((item) => item.toJson()).toList()));

  Future<void> enqueue({required String clientToken, required String amountEtb}) async {
    final item = PendingEarn.capture(clientToken: clientToken, amountEtb: amountEtb);
    state = [...state, item];
    await _persist(state);
  }

  Future<void> sync() async {
    if (_syncing || state.isEmpty) return;
    if (ref.read(onlineProvider).value != true) return;

    _syncing = true;
    try {
      for (final item in [...state]) {
        try {
          await ref.read(staffRepositoryProvider).earn(
                clientToken: item.clientToken,
                amountEtb: item.amountEtb,
                idempotencyKey: item.idempotencyKey,
              );
          state = state.where((entry) => entry.idempotencyKey != item.idempotencyKey).toList();
          await _persist(state);
        } on ApiException catch (error) {
          if (error.isNetworkError) break; // still offline: keep everything
          // Permanently rejected (expired beyond the grace window, bad data):
          // drop it so the queue cannot get stuck forever.
          state = state.where((entry) => entry.idempotencyKey != item.idempotencyKey).toList();
          await _persist(state);
        }
      }
    } finally {
      _syncing = false;
      ref.invalidate(staffShiftControllerProvider);
    }
  }
}

final pendingSyncControllerProvider =
    NotifierProvider<PendingSyncController, List<PendingEarn>>(PendingSyncController.new);

/// Pre-confirm details of a redemption code.
final redemptionLookupProvider = FutureProvider.family<RedemptionLookup, String>(
  (ref, code) => ref.read(staffRepositoryProvider).lookup(code),
);
