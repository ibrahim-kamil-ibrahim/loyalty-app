import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_design.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_payment_controller.dart';
import '../application/owner_providers.dart';
import 'widgets/owner_widgets.dart';

/// Owner notification center: recent payment alerts from the local detector
/// plus live payment situations (pending review / unmatched / rewards) from
/// the backend. Payment previews stay out of lock-screen notifications unless
/// the owner explicitly opts in (see Payment settings).
class OwnerNotificationsScreen extends ConsumerWidget {
  const OwnerNotificationsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    final events = ref.watch(ownerPaymentControllerProvider).value?.events ?? const [];
    final paymentsAsync = ref.watch(ownerPaymentsProvider((
      businessId: businessId ?? '',
      query: const OwnerPaymentQuery(tab: 'PENDING'),
    )));

    return Scaffold(
      appBar: AppBar(title: Text(l10n.ownerNotificationsTitle)),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.read(ownerPaymentsRefreshProvider.notifier).state++;
          await ref
              .read(ownerPaymentControllerProvider.notifier)
              .drainIncoming()
              .catchError((_) {});
        },
        child: ListView(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
          children: [
            if (businessId != null)
              paymentsAsync.when(
                data: (page) {
                  final attention = page.data
                      .where((p) => !p.isIgnored && !p.isDuplicate && !p.isRewarded)
                      .take(5)
                      .toList();
                  if (attention.isEmpty) return const SizedBox.shrink();
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      OwnerSectionTitle(l10n.ownerPendingReview),
                      ...attention.map(
                        (payment) => Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: OwnerActionTile(
                            icon: Icons.payments_outlined,
                            title:
                                '${payment.providerName} · ${OwnerFormat.etb(payment.amountEtb)}',
                            subtitle:
                                '${payment.customerName ?? l10n.ownerUnknownCustomer} · ${payment.status}',
                            onTap: () => context.push('/owner/payments/${payment.id}'),
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),
                    ],
                  );
                },
                loading: () => const SizedBox.shrink(),
                error: (_, _) => const SizedBox.shrink(),
              ),
            OwnerSectionTitle(l10n.ownerRecentEvents),
            if (events.isEmpty)
              OwnerCard(
                child: Row(
                  children: [
                    Icon(Icons.notifications_none_rounded,
                        color: theme.colorScheme.onSurface.withValues(alpha: 0.4)),
                    const SizedBox(width: 10),
                    Expanded(child: Text(l10n.ownerNoNotifications)),
                  ],
                ),
              )
            else
              ...events.map((event) {
                final reason = event.kind == 'error'
                    ? [
                        if (event.httpStatus != null) 'HTTP ${event.httpStatus}',
                        if (event.errorMessage != null && event.errorMessage!.isNotEmpty)
                          event.errorMessage!,
                      ].join(' — ')
                    : event.detail;
                final statusColor = switch (event.kind) {
                  'error' => AppPalette.danger,
                  'unrecognized' => AppPalette.warning,
                  'ignored' || 'duplicate' => AppPalette.info,
                  'rewarded' || 'detected' => AppPalette.success,
                  _ => AppPalette.primary,
                };
                final icon = switch (event.kind) {
                  'rewarded' => Icons.auto_awesome_rounded,
                  'duplicate' => Icons.copy_rounded,
                  'error' => Icons.error_outline_rounded,
                  'unrecognized' => Icons.help_outline_rounded,
                  'ignored' => Icons.block_rounded,
                  _ => Icons.payments_outlined,
                };
                return Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: OwnerCard(
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                    onTap: event.paymentId == null
                        ? null
                        : () => context.push('/owner/payments/${event.paymentId}'),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Container(
                          width: 40,
                          height: 40,
                          decoration: BoxDecoration(
                            color: statusColor.withValues(alpha: 0.12),
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Icon(icon, size: 20, color: statusColor),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Expanded(
                                    child: Text(
                                      '${event.providerName.isEmpty ? l10n.ownerUnknown : event.providerName}'
                                      '${event.amountEtb != null ? ' · ${OwnerFormat.etb(event.amountEtb)}' : ''}',
                                      style: theme.textTheme.titleSmall?.copyWith(
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 6),
                                  OwnerBadge(event.kind.toUpperCase(), color: statusColor),
                                ],
                              ),
                              if (reason != null && reason.isNotEmpty) ...[
                                const SizedBox(height: 4),
                                Text(
                                  '${l10n.ownerDetectionReason}: $reason',
                                  maxLines: 3,
                                  overflow: TextOverflow.ellipsis,
                                  style: theme.textTheme.bodySmall?.copyWith(
                                    color: theme.colorScheme.onSurface.withValues(alpha: 0.75),
                                  ),
                                ),
                              ],
                              if (event.transactionRef != null && event.transactionRef!.isNotEmpty) ...[
                                const SizedBox(height: 2),
                                Text(
                                  '${l10n.ownerDetectionReference}: ${event.transactionRef}',
                                  style: theme.textTheme.labelSmall?.copyWith(
                                    color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                                  ),
                                ),
                              ],
                              if (event.customerName != null && event.customerName!.isNotEmpty) ...[
                                const SizedBox(height: 2),
                                Text(
                                  event.customerName!,
                                  style: theme.textTheme.labelSmall?.copyWith(
                                    color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                                  ),
                                ),
                              ],
                              if (event.rawSms != null && event.rawSms!.isNotEmpty) ...[
                                const SizedBox(height: 4),
                                Text(
                                  '${l10n.ownerDetectionSms}: ${event.rawSms}',
                                  maxLines: 3,
                                  overflow: TextOverflow.ellipsis,
                                  style: theme.textTheme.labelSmall?.copyWith(
                                    color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                                  ),
                                ),
                              ],
                              const SizedBox(height: 4),
                              Text(
                                OwnerFormat.dateTime(event.at),
                                style: theme.textTheme.labelSmall?.copyWith(
                                  color: theme.colorScheme.onSurface.withValues(alpha: 0.45),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                );
              }),
            const SizedBox(height: 10),
            Text(
              l10n.ownerPaymentNoteSecure,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
              ),
            ),
            const SizedBox(height: 4),
            Text(
              l10n.ownerPermissionStatus,
              style: theme.textTheme.labelSmall?.copyWith(color: AppPalette.primary),
            ),
          ],
        ),
      ),
    );
  }
}
