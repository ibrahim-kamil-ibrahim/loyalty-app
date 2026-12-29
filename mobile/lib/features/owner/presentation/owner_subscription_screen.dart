import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_design.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_providers.dart';
import '../domain/owner_models.dart';
import 'widgets/owner_widgets.dart';

class OwnerSubscriptionScreen extends ConsumerWidget {
  const OwnerSubscriptionScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    final async = businessId == null ? null : ref.watch(ownerSubscriptionsProvider(businessId));

    return Scaffold(
      appBar: AppBar(title: Text(l10n.ownerSubscriptionTitle)),
      body: businessId == null
          ? OwnerEmptyState(icon: Icons.storefront_outlined, title: l10n.ownerNoBusiness)
          : OwnerAsync<List<SubscriptionItem>>(
              value: async!,
              onRetry: () => ref.read(ownerRefreshProvider.notifier).state++,
              builder: (context, items) {
                final current = items.where((s) => s.isActive).cast<SubscriptionItem?>().firstWhere(
                      (s) => s != null,
                      orElse: () => null,
                    ) ??
                    (items.isNotEmpty ? items.first : null);
                return RefreshIndicator(
                  onRefresh: () async => ref.read(ownerRefreshProvider.notifier).state++,
                  child: ListView(
                    padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
                    children: [
                      if (current == null)
                        OwnerCard(child: Text(l10n.ownerNoSubscription))
                      else
                        Container(
                          padding: const EdgeInsets.all(18),
                          decoration: BoxDecoration(
                            gradient: AppGradients.primaryLinear,
                            borderRadius: BorderRadius.circular(AppRadius.xl),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                l10n.ownerCurrentPlan,
                                style: theme.textTheme.labelMedium?.copyWith(
                                  color: Colors.white.withValues(alpha: 0.75),
                                ),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                current.plan,
                                style: theme.textTheme.headlineMedium?.copyWith(
                                  color: Colors.white,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                              const SizedBox(height: 10),
                              Text(
                                '${l10n.ownerSubscriptionStatus}: ${current.status}',
                                style: theme.textTheme.bodySmall?.copyWith(color: Colors.white),
                              ),
                              Text(
                                '${l10n.ownerExpires}: ${OwnerFormat.date(current.endsAt)}',
                                style: theme.textTheme.bodySmall?.copyWith(color: Colors.white),
                              ),
                            ],
                          ),
                        ),
                      const SizedBox(height: 20),
                      OwnerSectionTitle(l10n.ownerSubscriptionHistory),
                      if (items.isEmpty)
                        OwnerCard(child: Text(l10n.ownerNoSubscription))
                      else
                        ...items.map(
                          (item) => Padding(
                            padding: const EdgeInsets.only(bottom: 8),
                            child: OwnerCard(
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                              child: Row(
                                children: [
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          item.plan,
                                          style: theme.textTheme.titleSmall?.copyWith(
                                            fontWeight: FontWeight.w800,
                                          ),
                                        ),
                                        Text(
                                          '${OwnerFormat.date(item.startsAt)} → ${OwnerFormat.date(item.endsAt)}',
                                          style: theme.textTheme.bodySmall?.copyWith(
                                            color: theme.colorScheme.onSurface
                                                .withValues(alpha: 0.58),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  OwnerBadge(item.status),
                                ],
                              ),
                            ),
                          ),
                        ),
                      const SizedBox(height: 12),
                      Text(
                        l10n.ownerSubscriptionHint,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                        ),
                      ),
                    ],
                  ),
                );
              },
            ),
    );
  }
}
