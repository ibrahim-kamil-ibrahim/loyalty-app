import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/async_view.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/staff_controllers.dart';
import '../domain/staff_models.dart';
import 'staff_widgets.dart';

/// Today's transactions for this staff member with the shift totals.
class ShiftHistoryScreen extends ConsumerWidget {
  const ShiftHistoryScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final shift = ref.watch(staffShiftControllerProvider);

    return Scaffold(
      appBar: AppBar(title: Text(l10n.staffHistoryTitle)),
      body: RefreshIndicator(
        onRefresh: () => ref.read(staffShiftControllerProvider.notifier).refresh(),
        child: AsyncView<StaffShift>(
          value: shift,
          onRetry: () => ref.read(staffShiftControllerProvider.notifier).refresh(),
          builder: (context, data) => NotificationListener<ScrollNotification>(
            onNotification: (notification) {
              if (notification.metrics.extentAfter < 240 && data.nextCursor != null) {
                ref.read(staffShiftControllerProvider.notifier).loadMore();
              }
              return false;
            },
            child: ListView(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 28),
              children: [
                ShiftTotalsCard(shift: data),
                const SizedBox(height: 18),
                Text(
                  l10n.staffHistoryToday,
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        color: AppColors.navy,
                        fontWeight: FontWeight.w800,
                      ),
                ),
                const SizedBox(height: 10),
                if (data.transactions.isEmpty)
                  EmptyState(
                    icon: Icons.receipt_long_outlined,
                    title: l10n.staffHistoryEmpty,
                    body: l10n.staffHistoryEmptyBody,
                  )
                else ...[
                  for (final transaction in data.transactions) ...[
                    ShiftTransactionTile(transaction: transaction),
                    const SizedBox(height: 8),
                  ],
                  if (data.nextCursor != null)
                    const Padding(
                      padding: EdgeInsets.all(12),
                      child: Center(child: CircularProgressIndicator()),
                    ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
