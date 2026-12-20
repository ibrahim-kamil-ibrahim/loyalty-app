import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/async_view.dart';
import '../../../core/widgets/brand.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../wallet/application/wallets_controller.dart';
import '../../wallet/data/wallet_repository.dart';
import '../application/discover_controller.dart';
import '../data/business_repository.dart';
import '../domain/business.dart';

/// Info, my coins and the service catalog for one business.
class BusinessDetailScreen extends ConsumerWidget {
  const BusinessDetailScreen({super.key, required this.businessId, this.business});

  final String businessId;
  final Business? business;

  Business? _resolveBusiness(List<Business>? items) {
    if (items == null) return null;
    for (final item in items) {
      if (item.id == businessId) return item;
    }
    return null;
  }

  Wallet? _resolveWallet(List<Wallet>? wallets) {
    if (wallets == null) return null;
    for (final wallet in wallets) {
      if (wallet.businessId == businessId) return wallet;
    }
    return null;
  }

  Future<void> _join(BuildContext context, WidgetRef ref) async {
    final l10n = AppLocalizations.of(context);
    try {
      await ref.read(businessRepositoryProvider).join(businessId);
      ref.invalidate(walletsControllerProvider);
      if (context.mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(l10n.businessJoined)));
      }
    } catch (error) {
      if (context.mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(messageForError(context, error))));
      }
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);

    final resolved =
        business ?? _resolveBusiness(ref.watch(discoverControllerProvider).value);

    if (resolved == null) {
      return Scaffold(
        appBar: AppBar(),
        body: ErrorView(
          message: l10n.commonError,
          onRetry: () => ref.invalidate(discoverControllerProvider),
        ),
      );
    }

    final services = ref.watch(businessServicesProvider(businessId));
    final wallet = _resolveWallet(ref.watch(walletsControllerProvider).value?.wallets);

    return Scaffold(
      appBar: AppBar(title: Text(resolved.name)),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 28),
        children: [
          // Header
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Container(
                      width: 56,
                      height: 56,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        gradient: const LinearGradient(
                          colors: [AppColors.navy, AppColors.navySoft],
                        ),
                        borderRadius: BorderRadius.circular(18),
                      ),
                      child: Text(
                        resolved.name.isEmpty
                            ? '?'
                            : resolved.name.substring(0, 1).toUpperCase(),
                        style: const TextStyle(
                          color: AppColors.gold,
                          fontSize: 24,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            resolved.name,
                            style: theme.textTheme.titleLarge
                                ?.copyWith(fontWeight: FontWeight.w800),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            [resolved.category, resolved.city]
                                .whereType<String>()
                                .join(' · '),
                            style: theme.textTheme.bodySmall?.copyWith(
                              color: AppColors.ink.withValues(alpha: 0.5),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                if (resolved.description != null) ...[
                  const SizedBox(height: 14),
                  Text(
                    l10n.businessAbout,
                    style: theme.textTheme.labelLarge?.copyWith(
                      fontWeight: FontWeight.w700,
                      color: AppColors.navy,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    resolved.description!,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: AppColors.ink.withValues(alpha: 0.65),
                      height: 1.45,
                    ),
                  ),
                ],
                if (resolved.address != null) ...[
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      const Icon(Icons.place_outlined, size: 16),
                      const SizedBox(width: 4),
                      Expanded(
                        child: Text(
                          resolved.address!,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: AppColors.ink.withValues(alpha: 0.55),
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 12),

          // My coins here, or join
          if (wallet != null)
            HeroPanel(
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          l10n.businessMyCoins,
                          style: theme.textTheme.bodyMedium?.copyWith(
                            color: Colors.white.withValues(alpha: 0.7),
                          ),
                        ),
                        const SizedBox(height: 6),
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Text(
                              '${wallet.balance}',
                              style: theme.textTheme.headlineMedium?.copyWith(
                                color: Colors.white,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                            const SizedBox(width: 6),
                            Padding(
                              padding: const EdgeInsets.only(bottom: 6),
                              child: Text(
                                l10n.walletCoins,
                                style: theme.textTheme.bodySmall?.copyWith(
                                  color: Colors.white.withValues(alpha: 0.6),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                  const Icon(Icons.monetization_on_rounded,
                      color: AppColors.gold, size: 44),
                ],
              ),
            )
          else
            AppCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    l10n.businessJoin,
                    style: theme.textTheme.titleMedium
                        ?.copyWith(fontWeight: FontWeight.w700),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    l10n.walletEmptyBody,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: AppColors.ink.withValues(alpha: 0.55),
                    ),
                  ),
                  const SizedBox(height: 12),
                  FilledButton(
                    onPressed: () => _join(context, ref),
                    child: Text(l10n.businessJoin),
                  ),
                ],
              ),
            ),
          const SizedBox(height: 20),

          // Services
          Text(
            l10n.businessServices,
            style: theme.textTheme.titleMedium?.copyWith(
              color: AppColors.navy,
              fontWeight: FontWeight.w800,
            ),
          ),
          const SizedBox(height: 10),
          AsyncView<List<Service>>(
            value: services,
            onRetry: () => ref.invalidate(businessServicesProvider(businessId)),
            builder: (context, items) {
              if (items.isEmpty) {
                return EmptyState(
                  icon: Icons.storefront_outlined,
                  title: l10n.businessNoServices,
                  body: l10n.discoverEmptyBody,
                );
              }

              return Column(
                children: [
                  for (final service in items) ...[
                    AppCard(
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  service.name,
                                  style: theme.textTheme.titleSmall
                                      ?.copyWith(fontWeight: FontWeight.w700),
                                ),
                                if (service.description != null) ...[
                                  const SizedBox(height: 2),
                                  Text(
                                    service.description!,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: theme.textTheme.bodySmall?.copyWith(
                                      color: AppColors.ink.withValues(alpha: 0.5),
                                    ),
                                  ),
                                ],
                                const SizedBox(height: 8),
                                Row(
                                  children: [
                                    CoinPill(
                                      coins: service.priceCoins,
                                      label: l10n.walletCoins,
                                    ),
                                    const SizedBox(width: 8),
                                    Text(
                                      service.stock == null
                                          ? l10n.serviceUnlimited
                                          : service.outOfStock
                                              ? l10n.serviceOutOfStock
                                              : '${service.stock}',
                                      style: theme.textTheme.labelSmall?.copyWith(
                                        color: service.outOfStock
                                            ? AppColors.danger
                                            : AppColors.ink.withValues(alpha: 0.45),
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 10),
                          // The global button theme sets an infinite minimum
                          // width, which would let the button claim the whole
                          // row and squeeze the name column to ~1 character.
                          // Pin it to a fixed width instead.
                          SizedBox(
                            width: 110,
                            child: FilledButton.tonal(
                              onPressed: wallet == null || service.outOfStock
                                  ? null
                                  : () => context.push('/redeem', extra: service),
                              child: Text(l10n.redeemService),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 10),
                  ],
                ],
              );
            },
          ),
        ],
      ),
    );
  }
}
