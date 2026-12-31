import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_design.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_payment_controller.dart';
import '../application/owner_providers.dart';
import '../domain/owner_models.dart';
import '../domain/payment_models.dart';
import 'widgets/owner_widgets.dart';

class OwnerDashboardScreen extends ConsumerWidget {
  const OwnerDashboardScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    final dashboard = ref.watch(ownerDashboardProvider);
    final paymentState = ref.watch(ownerPaymentControllerProvider).value;
    final period = ref.watch(ownerPeriodProvider);

    return Scaffold(
      body: Column(
        children: [
          OwnerTopBar(
            actions: [
              IconButton(
                tooltip: l10n.ownerNotificationsTitle,
                onPressed: () => context.push('/owner/notifications'),
                icon: const Icon(Icons.notifications_none_rounded),
              ),
            ],
          ),
          Expanded(
            child: businessId == null
                ? OwnerEmptyState(
                    icon: Icons.storefront_outlined,
                    title: l10n.ownerNoBusiness,
                    body: l10n.ownerNoBusinessBody,
                    action: FilledButton(
                      style: FilledButton.styleFrom(minimumSize: const Size(0, 46)),
                      onPressed: () => ref.invalidate(ownerDashboardProvider),
                      child: Text(l10n.commonRetry),
                    ),
                  )
                : OwnerAsync<OwnerDashboardData>(
                    value: dashboard,
                    onRetry: () => ref.read(ownerRefreshProvider.notifier).state++,
                    builder: (context, data) => RefreshIndicator(
                      onRefresh: () async {
                        ref.read(ownerRefreshProvider.notifier).state++;
                        ref.read(ownerPaymentsRefreshProvider.notifier).state++;
                        ref.invalidate(ownerDashboardProvider);
                        try {
                          await ref.read(ownerDashboardProvider.future);
                        } catch (_) {}
                      },
                      child: ListView(
                        padding: const EdgeInsets.fromLTRB(20, 4, 20, 32),
                        children: [
                          Text(
                            l10n.ownerDashboardTitle,
                            style: theme.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800),
                          ),
                          const SizedBox(height: 14),
                          OwnerStatGrid(
                            items: [
                              StatTileData(
                                label: l10n.ownerTotalCustomers,
                                value: OwnerFormat.intNumber(data.analytics.totalCustomers),
                                icon: Icons.people_alt_outlined,
                              ),
                              StatTileData(
                                label: l10n.ownerActiveCustomers,
                                value: OwnerFormat.intNumber(data.analytics.activeWallets),
                                icon: Icons.verified_user_outlined,
                                color: AppPalette.success,
                              ),
                              StatTileData(
                                label: l10n.ownerCoinsIssued,
                                value: OwnerFormat.intNumber(data.report.coinsIssued),
                                icon: Icons.add_circle_outline_rounded,
                                color: AppPalette.success,
                              ),
                              StatTileData(
                                label: l10n.ownerCoinsRedeemed,
                                value: OwnerFormat.intNumber(data.report.coinsRedeemed),
                                icon: Icons.redeem_outlined,
                                color: AppPalette.info,
                              ),
                              StatTileData(
                                label: l10n.ownerRevenueInfluenced,
                                value: OwnerFormat.etb(data.report.amountEtb),
                                icon: Icons.trending_up_rounded,
                                color: AppPalette.warning,
                              ),
                              StatTileData(
                                label: l10n.ownerTodayTransactions,
                                value: OwnerFormat.intNumber(data.todayTransactions),
                                icon: Icons.receipt_long_outlined,
                              ),
                            ],
                          ),
                          const SizedBox(height: 18),
                          _SmartPaymentCard(
                            summary: data.paymentSummary,
                            paymentState: paymentState,
                          ),
                          const SizedBox(height: 18),
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  l10n.ownerCoinsChart,
                                  style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
                                ),
                              ),
                              _PeriodSelector(
                                value: period,
                                onChanged: (value) =>
                                    ref.read(ownerPeriodProvider.notifier).state = value,
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          OwnerCard(
                            child: OwnerBarChart(
                              points: data.report.buckets
                                  .map(
                                    (b) => OwnerBarPoint(
                                      OwnerFormat.shortDate(DateTime.tryParse(b.bucket)),
                                      b.coinsIssued,
                                      b.coinsRedeemed,
                                    ),
                                  )
                                  .toList(),
                              primaryLabel: l10n.ownerReportIssued,
                              secondaryLabel: l10n.ownerReportRedeemed,
                            ),
                          ),
                          const SizedBox(height: 18),
                          Text(
                            l10n.ownerCustomerChart,
                            style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
                          ),
                          const SizedBox(height: 10),
                          OwnerCard(
                            child: OwnerBarChart(
                              points: data.report.buckets
                                  .map(
                                    (b) => OwnerBarPoint(
                                      OwnerFormat.shortDate(DateTime.tryParse(b.bucket)),
                                      b.activeCustomers,
                                    ),
                                  )
                                  .toList(),
                              primaryLabel: l10n.ownerReportActive,
                              secondaryLabel: l10n.ownerCoinsIssued,
                              height: 130,
                            ),
                          ),
                          const SizedBox(height: 18),
                          OwnerSectionTitle(l10n.ownerTopServices),
                          if (data.report.topServices.isEmpty)
                            OwnerCard(
                              child: Text(
                                l10n.ownerNoServices,
                                style: theme.textTheme.bodyMedium?.copyWith(
                                  color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                                ),
                              ),
                            )
                          else
                            OwnerCard(
                              child: Column(
                                children: data.report.topServices.asMap().entries.map((entry) {
                                  final item = entry.value;
                                  return Padding(
                                    padding: EdgeInsets.only(
                                      bottom: entry.key == data.report.topServices.length - 1 ? 0 : 12,
                                    ),
                                    child: Row(
                                      children: [
                                        Container(
                                          width: 28,
                                          height: 28,
                                          alignment: Alignment.center,
                                          decoration: BoxDecoration(
                                            color: AppPalette.lavender.withValues(
                                              alpha: theme.brightness == Brightness.dark ? 0.16 : 1,
                                            ),
                                            borderRadius: BorderRadius.circular(8),
                                          ),
                                          child: Text(
                                            '${entry.key + 1}',
                                            style: theme.textTheme.labelMedium?.copyWith(
                                              fontWeight: FontWeight.w800,
                                              color: theme.colorScheme.primary,
                                            ),
                                          ),
                                        ),
                                        const SizedBox(width: 10),
                                        Expanded(
                                          child: Column(
                                            crossAxisAlignment: CrossAxisAlignment.start,
                                            children: [
                                              Text(
                                                item.name,
                                                maxLines: 1,
                                                overflow: TextOverflow.ellipsis,
                                                style: theme.textTheme.bodyMedium?.copyWith(
                                                  fontWeight: FontWeight.w700,
                                                ),
                                              ),
                                              Text(
                                                OwnerFormat.coins(item.coins),
                                                style: theme.textTheme.bodySmall?.copyWith(
                                                  color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                        Text(
                                          '${item.redemptions}x',
                                          style: theme.textTheme.labelLarge?.copyWith(
                                            fontWeight: FontWeight.w800,
                                          ),
                                        ),
                                      ],
                                    ),
                                  );
                                }).toList(),
                              ),
                            ),
                          const SizedBox(height: 18),
                          OwnerSectionTitle(
                            l10n.ownerRecentTransactions,
                            actionLabel: l10n.ownerViewAll,
                            onAction: () => context.push('/owner/transactions'),
                          ),
                          if (data.recentTransactions.isEmpty)
                            OwnerCard(
                              child: Text(
                                l10n.ownerNoTransactions,
                                style: theme.textTheme.bodyMedium?.copyWith(
                                  color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                                ),
                              ),
                            )
                          else
                            Column(
                              children: data.recentTransactions
                                  .map((tx) => Padding(
                                        padding: const EdgeInsets.only(bottom: 8),
                                        child: _RecentTxTile(tx: tx),
                                      ))
                                  .toList(),
                            ),
                        ],
                      ),
                    ),
                  ),
          ),
        ],
      ),
    );
  }
}

class _PeriodSelector extends StatelessWidget {
  const _PeriodSelector({required this.value, required this.onChanged});

  final String value;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final options = [
      ('daily', l10n.ownerPeriodDaily),
      ('weekly', l10n.ownerPeriodWeekly),
      ('monthly', l10n.ownerPeriodMonthly),
    ];
    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surface,
        borderRadius: BorderRadius.circular(AppRadius.pill),
        border: Border.all(color: Theme.of(context).colorScheme.outline.withValues(alpha: 0.5)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: options.map((option) {
          final selected = option.$1 == value;
          return GestureDetector(
            onTap: () => onChanged(option.$1),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 180),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
              decoration: BoxDecoration(
                color: selected ? Theme.of(context).colorScheme.primary : Colors.transparent,
                borderRadius: BorderRadius.circular(AppRadius.pill),
              ),
              child: Text(
                option.$2,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: selected ? Colors.white : Theme.of(context).colorScheme.onSurface,
                      fontWeight: FontWeight.w700,
                    ),
              ),
            ),
          );
        }).toList(),
      ),
    );
  }
}

class _SmartPaymentCard extends StatelessWidget {
  const _SmartPaymentCard({required this.summary, required this.paymentState});

  final PaymentSummary summary;
  final OwnerPaymentState? paymentState;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final status = paymentState?.status;
    final active = status?.monitoringEnabled == true && status?.hasPermission == true;
    final statusLabel = status == null
        ? l10n.ownerMonitoringInactive
        : !status.platformSupported
            ? l10n.ownerMonitoringUnsupportedShort
            : active
                ? l10n.ownerMonitoringActive
                : l10n.ownerMonitoringInactive;
    final statusColor = active
        ? AppPalette.success
        : !status!.platformSupported
            ? AppPalette.warning
            : AppPalette.danger;

    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        gradient: AppGradients.primaryLinear,
        borderRadius: BorderRadius.circular(AppRadius.xl),
        boxShadow: [
          BoxShadow(
            color: AppPalette.primaryDark.withValues(alpha: 0.25),
            blurRadius: 24,
            offset: const Offset(0, 10),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  color: Colors.white.withValues(alpha: 0.16),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: const Icon(Icons.auto_awesome_rounded, color: Colors.white, size: 20),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  l10n.ownerSmartPaymentRewards,
                  style: theme.textTheme.titleMedium?.copyWith(
                    color: Colors.white,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
                decoration: BoxDecoration(
                  color: Colors.white.withValues(alpha: 0.16),
                  borderRadius: BorderRadius.circular(AppRadius.pill),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 7,
                      height: 7,
                      decoration: BoxDecoration(color: statusColor, shape: BoxShape.circle),
                    ),
                    const SizedBox(width: 5),
                    Text(
                      statusLabel,
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: Colors.white,
                        fontWeight: FontWeight.w700,
                        fontSize: 10.5,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),
          Row(
            children: [
              _MiniStat(label: l10n.ownerPaymentsToday, value: '${summary.todayDetected}'),
              _MiniStat(label: l10n.ownerVerifiedToday, value: '${summary.todayVerified}'),
              _MiniStat(label: l10n.ownerPendingReview, value: '${summary.pendingReview}'),
              _MiniStat(label: l10n.ownerCoinsAwardedToday, value: '${summary.todayCoinsAwarded}'),
            ],
          ),
          const SizedBox(height: 12),
          Text(
            '${l10n.ownerLastSync}: ${summary.lastSyncedAt == null ? l10n.ownerNeverSynced : OwnerFormat.dateTime(summary.lastSyncedAt)}',
            style: theme.textTheme.bodySmall?.copyWith(color: Colors.white.withValues(alpha: 0.75)),
          ),
          const SizedBox(height: 14),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              _CardAction(
                icon: Icons.inbox_outlined,
                label: l10n.ownerOpenInbox,
                onTap: () => context.go('/owner/payments'),
              ),
              _CardAction(
                icon: Icons.dashboard_customize_outlined,
                label: l10n.ownerManageSources,
                onTap: () => context.push('/owner/payment-management'),
              ),
              _CardAction(
                icon: Icons.history_rounded,
                label: l10n.ownerViewHistory,
                onTap: () => context.go('/owner/payments'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _MiniStat extends StatelessWidget {
  const _MiniStat({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            value,
            style: theme.textTheme.titleLarge?.copyWith(
              color: Colors.white,
              fontWeight: FontWeight.w800,
            ),
          ),
          const SizedBox(height: 2),
          Text(
            label,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: theme.textTheme.labelSmall?.copyWith(
              color: Colors.white.withValues(alpha: 0.72),
              fontSize: 10,
            ),
          ),
        ],
      ),
    );
  }
}

class _CardAction extends StatelessWidget {
  const _CardAction({required this.icon, required this.label, required this.onTap});

  final IconData icon;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(AppRadius.pill),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(
          color: Colors.white.withValues(alpha: 0.14),
          borderRadius: BorderRadius.circular(AppRadius.pill),
          border: Border.all(color: Colors.white.withValues(alpha: 0.18)),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, color: Colors.white, size: 15),
            const SizedBox(width: 6),
            Text(
              label,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: Colors.white,
                    fontWeight: FontWeight.w700,
                  ),
            ),
          ],
        ),
      ),
    );
  }
}

class _RecentTxTile extends StatelessWidget {
  const _RecentTxTile({required this.tx});

  final TransactionItem tx;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final coins = tx.coins;
    final color = coins >= 0 ? AppPalette.success : AppPalette.info;
    return OwnerCard(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
      child: Row(
        children: [
          Container(
            width: 36,
            height: 36,
            decoration: BoxDecoration(
              color: color.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Icon(
              coins >= 0 ? Icons.add_rounded : Icons.remove_rounded,
              color: color,
              size: 19,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  OwnerFormat.phone(tx.customerPhone),
                  style: theme.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w700),
                ),
                Text(
                  '${tx.type} · ${OwnerFormat.dateTime(tx.createdAt)}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                  ),
                ),
              ],
            ),
          ),
          Text(
            '${coins > 0 ? '+' : ''}$coins',
            style: theme.textTheme.titleSmall?.copyWith(color: color, fontWeight: FontWeight.w800),
          ),
        ],
      ),
    );
  }
}
