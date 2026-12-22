import 'dart:async';
import 'dart:convert';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/storage/prefs.dart';
import '../data/staff_repository.dart';
import '../domain/pending_earn.dart';
import '../domain/rejected_earn.dart';
import '../domain/staff_models.dart';
import '../domain/unlocked_earn.dart';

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

  Future<void> enqueue({
    String? clientToken,
    String? phone,
    String? customerCode,
    required String amountEtb,
  }) async {
    final item = PendingEarn.capture(
      clientToken: clientToken,
      phone: phone,
      customerCode: customerCode,
      amountEtb: amountEtb,
    );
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
          final result = await ref.read(staffRepositoryProvider).earn(
                clientToken: item.clientToken,
                phone: item.phone,
                customerCode: item.customerCode,
                amountEtb: item.amountEtb,
                idempotencyKey: item.idempotencyKey,
              );
          if (result.activatedNow) {
            await ref.read(unlockedEarnControllerProvider.notifier).record(
                  UnlockedEarn(
                    idempotencyKey: item.idempotencyKey,
                    amountEtb: item.amountEtb,
                    unlockedAt: DateTime.now(),
                    clientId: item.clientId,
                  ),
                );
          }
          state = state.where((entry) => entry.idempotencyKey != item.idempotencyKey).toList();
          await _persist(state);
        } on ApiException catch (error) {
          if (error.isNetworkError) break; // still offline: keep everything
          // Permanently rejected (a coin limit, expired beyond the grace window,
          // bad data): surface it to staff with the reason instead of silently
          // dropping it, then remove it from the queue so the badge only counts
          // what is still waiting to sync.
          await ref
              .read(rejectedEarnControllerProvider.notifier)
              .record(
                RejectedEarn(
                  idempotencyKey: item.idempotencyKey,
                  amountEtb: item.amountEtb,
                  rejectedAt: DateTime.now(),
                  code: error.code,
                  message: error.message,
                  clientId: item.clientId,
                ),
              );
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

/// Offline earns the server permanently rejected at sync time. Persisted and
/// shown on the staff hub until acknowledged, so a rejection is never silent.
class RejectedEarnController extends Notifier<List<RejectedEarn>> {
  /// Keep the list bounded so it cannot grow without limit on the device.
  static const _maxItems = 50;

  @override
  List<RejectedEarn> build() => _load();

  List<RejectedEarn> _load() {
    final raw = ref.read(sharedPreferencesProvider).getString(PrefKeys.rejectedEarns);
    if (raw == null) return const [];
    try {
      return (jsonDecode(raw) as List<dynamic>)
          .map((row) => RejectedEarn.fromJson(row as Map<String, dynamic>))
          .toList();
    } catch (_) {
      return const [];
    }
  }

  Future<void> _persist(List<RejectedEarn> items) => ref
      .read(sharedPreferencesProvider)
      .setString(PrefKeys.rejectedEarns, jsonEncode(items.map((item) => item.toJson()).toList()));

  Future<void> record(RejectedEarn item) async {
    final next = [
      item,
      ...state.where((entry) => entry.idempotencyKey != item.idempotencyKey),
    ];
    state = next.length > _maxItems ? next.sublist(0, _maxItems) : next;
    await _persist(state);
  }

  Future<void> acknowledge(String idempotencyKey) async {
    state = state.where((entry) => entry.idempotencyKey != idempotencyKey).toList();
    await _persist(state);
  }

  Future<void> clear() async {
    state = const [];
    await _persist(state);
  }
}

final rejectedEarnControllerProvider =
    NotifierProvider<RejectedEarnController, List<RejectedEarn>>(RejectedEarnController.new);

/// Offline earns that crossed the customer's activation threshold upon sync.
class UnlockedEarnController extends Notifier<List<UnlockedEarn>> {
  static const _maxItems = 50;

  @override
  List<UnlockedEarn> build() => _load();

  List<UnlockedEarn> _load() {
    final raw = ref.read(sharedPreferencesProvider).getString(PrefKeys.unlockedEarns);
    if (raw == null) return const [];
    try {
      return (jsonDecode(raw) as List<dynamic>)
          .map((row) => UnlockedEarn.fromJson(row as Map<String, dynamic>))
          .toList();
    } catch (_) {
      return const [];
    }
  }

  Future<void> _persist(List<UnlockedEarn> items) => ref
      .read(sharedPreferencesProvider)
      .setString(PrefKeys.unlockedEarns, jsonEncode(items.map((item) => item.toJson()).toList()));

  Future<void> record(UnlockedEarn item) async {
    final next = [
      item,
      ...state.where((entry) => entry.idempotencyKey != item.idempotencyKey),
    ];
    state = next.length > _maxItems ? next.sublist(0, _maxItems) : next;
    await _persist(state);
  }

  Future<void> acknowledge(String idempotencyKey) async {
    state = state.where((entry) => entry.idempotencyKey != idempotencyKey).toList();
    await _persist(state);
  }

  Future<void> clear() async {
    state = const [];
    await _persist(state);
  }
}

final unlockedEarnControllerProvider =
    NotifierProvider<UnlockedEarnController, List<UnlockedEarn>>(UnlockedEarnController.new);

/// Pre-confirm details of a redemption code.
final redemptionLookupProvider = FutureProvider.family<RedemptionLookup, String>(
  (ref, code) => ref.read(staffRepositoryProvider).lookup(code),
);
