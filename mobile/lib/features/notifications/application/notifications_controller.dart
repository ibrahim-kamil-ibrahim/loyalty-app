import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/models/paged.dart';
import '../data/notifications_repository.dart';
import '../domain/notification_item.dart';

class NotificationsController extends AsyncNotifier<Paged<NotificationItem>> {
  bool _loadingMore = false;

  @override
  Future<Paged<NotificationItem>> build() => _fetch(null);

  Future<Paged<NotificationItem>> _fetch(String? cursor) =>
      ref.read(notificationsRepositoryProvider).page(cursor: cursor);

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
      state = AsyncError(error, stackTrace);
    } finally {
      _loadingMore = false;
    }
  }
}

final notificationsControllerProvider =
    AsyncNotifierProvider<NotificationsController, Paged<NotificationItem>>(
  NotificationsController.new,
);

/// Unread count for the home notification badge. The first page is enough to
/// drive an indicator; failures are swallowed by the caller (badge just hides).
final notificationsUnreadCountProvider = FutureProvider<int>((ref) async {
  final page = await ref.read(notificationsRepositoryProvider).page();
  return page.items.where((item) => !item.read).length;
});
