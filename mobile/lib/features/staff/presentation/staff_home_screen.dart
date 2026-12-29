import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/widgets/async_view.dart';
import '../../../core/widgets/brand.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../auth/application/auth_controller.dart';
import '../application/staff_controllers.dart';
import '../domain/staff_models.dart';
import 'staff_widgets.dart';

/// Staff hub: today's numbers and the two cashier actions.
class StaffHomeScreen extends ConsumerWidget {
  const StaffHomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final shift = ref.watch(staffShiftControllerProvider);
    final pending = ref.watch(pendingSyncControllerProvider);
    final rejected = ref.watch(rejectedEarnControllerProvider);
    final unlocked = ref.watch(unlockedEarnControllerProvider);
    final online = ref.watch(onlineProvider).value ?? true;

    // As soon as connectivity returns, drain the offline earn queue.
    ref.listen(onlineProvider, (previous, next) {
      if (next.value == true) {
        ref.read(pendingSyncControllerProvider.notifier).sync();
      }
    });

    return Scaffold(
      appBar: AppBar(
        title: Row(
          children: [
            const BrandMark(size: 30),
            const SizedBox(width: 10),
            Text(l10n.staffHomeTitle),
          ],
        ),
        actions: [
          IconButton(
            tooltip: l10n.profileLogout,
            onPressed: () => ref.read(authControllerProvider.notifier).logout(),
            icon: const Icon(Icons.logout_rounded),
          ),
          const SizedBox(width: 8),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: () => ref.read(staffShiftControllerProvider.notifier).refresh(),
        child: ListView(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 28),
          children: [
            if (!online) ...[
              OfflineBanner(message: l10n.staffOfflineBanner),
              const SizedBox(height: 12),
            ],
            if (pending.isNotEmpty) ...[
              PendingSyncBanner(
                count: pending.length,
                onSync: () => ref.read(pendingSyncControllerProvider.notifier).sync(),
              ),
              const SizedBox(height: 12),
            ],
            if (unlocked.isNotEmpty) ...[
              UnlockedEarnsCard(
                unlocked: unlocked,
                onAcknowledge: (item) => ref
                    .read(unlockedEarnControllerProvider.notifier)
                    .acknowledge(item.idempotencyKey),
                onClear: () => ref.read(unlockedEarnControllerProvider.notifier).clear(),
              ),
              const SizedBox(height: 12),
            ],
            if (rejected.isNotEmpty) ...[
              RejectedEarnsCard(
                rejected: rejected,
                onAcknowledge: (item) => ref
                    .read(rejectedEarnControllerProvider.notifier)
                    .acknowledge(item.idempotencyKey),
                onClear: () => ref.read(rejectedEarnControllerProvider.notifier).clear(),
              ),
              const SizedBox(height: 12),
            ],
            AsyncView<StaffShift>(
              value: shift,
              onRetry: () => ref.read(staffShiftControllerProvider.notifier).refresh(),
              builder: (context, data) => Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  ShiftTotalsCard(shift: data),
                  const SizedBox(height: 20),
                  BigActionCard(
                    primary: true,
                    icon: Icons.qr_code_scanner_rounded,
                    label: l10n.staffScanClient,
                    hint: l10n.staffScanClientHint,
                    onTap: () {
                      HapticFeedback.mediumImpact();
                      context.push('/staff/scan');
                    },
                  ),
                  const SizedBox(height: 12),
                  BigActionCard(
                    icon: Icons.receipt_long_rounded,
                    label: l10n.scanPaymentTitle,
                    hint: l10n.scanPaymentSubtitle,
                    onTap: () {
                      HapticFeedback.mediumImpact();
                      context.push('/staff/scan-payment');
                    },
                  ),
                  const SizedBox(height: 12),
                  BigActionCard(
                    icon: Icons.qr_code_2_rounded,
                    label: l10n.staffVerifyRedemption,
                    hint: l10n.staffVerifyHint,
                    onTap: () {
                      HapticFeedback.mediumImpact();
                      context.push('/staff/verify');
                    },
                  ),
                  const SizedBox(height: 16),
                  OutlinedButton.icon(
                    onPressed: () => context.push('/staff/history'),
                    icon: const Icon(Icons.receipt_long_rounded),
                    label: Text(l10n.staffShiftHistory),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
