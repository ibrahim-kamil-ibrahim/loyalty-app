import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_design.dart';
import '../../../core/widgets/async_view.dart';
import '../../../core/widgets/brand.dart';
import '../../../core/widgets/ui_kit.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../wallet/application/wallets_controller.dart';
import '../../wallet/data/wallet_repository.dart';
import '../application/discover_controller.dart';
import '../data/business_repository.dart';
import '../domain/business.dart';
import 'business_format.dart';

/// Premium business header, my-coins / join card, and the service catalog.
///
/// All server rules are preserved: joining is idempotent, redeeming is gated on
/// wallet activation and stock, and transfers go through the dedicated screen.
class BusinessDetailScreen extends ConsumerWidget {
  const BusinessDetailScreen({super.key, required this.businessId, this.business});

  final String businessId;
  final Business? business;

  Business? _resolveBusiness(DiscoverState? state) {
    final items = state?.items;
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
      ref.invalidate(discoverControllerProvider);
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

    final resolved =
        business ?? _resolveBusiness(ref.watch(discoverControllerProvider).value);

    if (resolved == null) {
      return Scaffold(
        appBar: AppHeader(title: ''),
        body: AppErrorState(
          message: l10n.commonError,
          onRetry: () => ref.invalidate(discoverControllerProvider),
          retryLabel: l10n.commonRetry,
        ),
      );
    }

    final services = ref.watch(businessServicesProvider(businessId));
    final wallet = _resolveWallet(ref.watch(walletsControllerProvider).value?.wallets);
    final meta = [
      businessCategoryLabel(l10n, resolved.categorySlug),
      resolved.city,
    ].whereType<String>().join(' · ');

    return Scaffold(
      body: CustomScrollView(
        slivers: [
          _BusinessSliverAppBar(name: resolved.name, meta: meta),
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(AppSpace.gutter, AppSpace.md, AppSpace.gutter, 96),
            sliver: SliverList(
              delegate: SliverChildListDelegate([
                if (resolved.description != null || resolved.address != null)
                  _InfoCard(business: resolved),
                if (resolved.description != null || resolved.address != null)
                  const SizedBox(height: AppSpace.md),
                SectionHeader(
                  title: l10n.businessCoinRuleTitle,
                  icon: Icons.rule_rounded,
                ),
                const SizedBox(height: AppSpace.md),
                _CoinRuleCard(rule: resolved.coinRule),
                const SizedBox(height: AppSpace.xl),
                if (wallet != null)
                  _MyCoinsCard(wallet: wallet)
                else
                  _JoinCard(onJoin: () => _join(context, ref)),
                const SizedBox(height: AppSpace.xl),
                SectionHeader(
                  title: l10n.businessServices,
                  icon: Icons.storefront_rounded,
                ),
                if (wallet != null && wallet.isLocked) ...[
                  _LockedBanner(coinsNeeded: wallet.remainingToActivate),
                  const SizedBox(height: AppSpace.md),
                ],
                AsyncView<List<Service>>(
                  value: services,
                  onRetry: () => ref.invalidate(businessServicesProvider(businessId)),
                  loading: const SkeletonList(count: 3, height: 84),
                  builder: (context, items) {
                    if (items.isEmpty) {
                      return AppEmptyState(
                        icon: Icons.storefront_outlined,
                        title: l10n.businessNoServices,
                        body: l10n.discoverEmptyBody,
                      );
                    }
                    return Column(
                      children: [
                        for (final service in items) ...[
                          _ServiceCard(
                            service: service,
                            canRedeem: wallet != null && !wallet.isLocked && !service.outOfStock,
                            coinsLabel: l10n.walletCoins,
                            onRedeem: () => context.push('/redeem', extra: service),
                          ),
                          const SizedBox(height: AppSpace.md),
                        ],
                      ],
                    );
                  },
                ),
              ]),
            ),
          ),
        ],
      ),
    );
  }
}

class _BusinessSliverAppBar extends StatelessWidget {
  const _BusinessSliverAppBar({required this.name, required this.meta});

  final String name;
  final String meta;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return SliverAppBar(
      expandedHeight: 190,
      pinned: true,
      backgroundColor: AppPalette.primary,
      foregroundColor: Colors.white,
      surfaceTintColor: Colors.transparent,
      titleTextStyle: theme.textTheme.titleLarge?.copyWith(
        color: Colors.white,
        fontWeight: FontWeight.w800,
      ),
      flexibleSpace: FlexibleSpaceBar(
        titlePadding: const EdgeInsets.fromLTRB(56, 0, 16, 14),
        title: Text(
          name,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(
            color: Colors.white,
            fontWeight: FontWeight.w800,
          ),
        ),
        background: Container(
          decoration: const BoxDecoration(
            gradient: LinearGradient(
              colors: [AppPalette.primaryDark, AppPalette.primary],
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
            ),
          ),
          child: Center(
            child: MonogramAvatar(letter: name, size: 76, onDark: true),
          ),
        ),
      ),
    );
  }
}

class _InfoCard extends StatelessWidget {
  const _InfoCard({required this.business});

  final Business business;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return UiCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (business.description != null) ...[
            Text(l10n.businessAbout, style: theme.textTheme.labelLarge),
            const SizedBox(height: AppSpace.xs),
            Text(
              business.description!,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.7),
                height: 1.5,
              ),
            ),
          ],
          if (business.address != null) ...[
            if (business.description != null) const SizedBox(height: AppSpace.md),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.place_outlined, size: 16, color: theme.colorScheme.primary),
                const SizedBox(width: AppSpace.xs),
                Expanded(
                  child: Text(
                    business.address!,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                    ),
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

class _CoinRuleCard extends StatelessWidget {
  const _CoinRuleCard({required this.rule});

  final CoinRule? rule;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final current = rule;
    if (current == null) {
      return UiCard(
        child: Text(
          l10n.businessNoCoinRule,
          style: theme.textTheme.bodyMedium?.copyWith(
            color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
            height: 1.45,
          ),
        ),
      );
    }

    final lines = coinRuleLines(l10n, current);
    return UiCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (var index = 0; index < lines.length; index++) ...[
            if (index > 0) const SizedBox(height: AppSpace.sm),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(
                  Icons.check_circle_outline_rounded,
                  size: 17,
                  color: theme.colorScheme.primary,
                ),
                const SizedBox(width: AppSpace.sm),
                Expanded(
                  child: Text(
                    lines[index],
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurface.withValues(alpha: 0.78),
                      height: 1.35,
                    ),
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

class _MyCoinsCard extends StatelessWidget {
  const _MyCoinsCard({required this.wallet});

  final Wallet wallet;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return Container(
      padding: const EdgeInsets.all(AppSpace.xl),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(AppRadius.xl),
        gradient: const LinearGradient(
          colors: [AppPalette.primaryDark, AppPalette.primary],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        boxShadow: [
          BoxShadow(
            color: AppPalette.primary.withValues(alpha: 0.30),
            blurRadius: 26,
            offset: const Offset(0, 12),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  l10n.businessMyCoins,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: Colors.white.withValues(alpha: 0.75),
                  ),
                ),
              ),
              if (!wallet.isLocked && wallet.threshold != null)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: 0.18),
                    borderRadius: BorderRadius.circular(AppRadius.pill),
                  ),
                  child: Text(
                    l10n.walletStatusActive,
                    style: const TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      color: Colors.white,
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: AppSpace.sm),
          CoinBalance(
            coins: wallet.balance,
            unitLabel: l10n.walletCoins,
            hero: true,
            color: Colors.white,
          ),
          if (!wallet.isLocked && wallet.balance > 0) ...[
            const SizedBox(height: AppSpace.lg),
            OutlinedButton.icon(
              onPressed: () => context.push('/transfer', extra: wallet.businessId),
              icon: const Icon(Icons.send_rounded, size: 20),
              label: Text(l10n.transferSendButton),
              style: OutlinedButton.styleFrom(
                foregroundColor: Colors.white,
                minimumSize: const Size.fromHeight(54),
                side: BorderSide(color: Colors.white.withValues(alpha: 0.45)),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(AppRadius.md),
                ),
                textStyle: const TextStyle(
                  fontSize: 15.5,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ],
          if (wallet.isLocked && wallet.threshold != null) ...[
            const SizedBox(height: AppSpace.lg),
            ActivationProgress(
              balance: wallet.balance,
              threshold: wallet.threshold!,
              locked: true,
              progressLabel: l10n.walletUnlockProgress(wallet.balance, wallet.threshold!),
              onDark: true,
            ),
          ],
        ],
      ),
    );
  }
}

class _JoinCard extends StatelessWidget {
  const _JoinCard({required this.onJoin});

  final VoidCallback onJoin;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return UiCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(l10n.businessJoin, style: theme.textTheme.titleMedium),
          const SizedBox(height: AppSpace.xs),
          Text(
            l10n.walletEmptyBody,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
            ),
          ),
          const SizedBox(height: AppSpace.lg),
          PrimaryButton(label: l10n.businessJoin, onPressed: onJoin),
        ],
      ),
    );
  }
}

class _LockedBanner extends StatelessWidget {
  const _LockedBanner({required this.coinsNeeded});

  final int coinsNeeded;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: AppSpace.md, vertical: AppSpace.md),
      decoration: BoxDecoration(
        color: AppPalette.warning.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(AppRadius.md),
        border: Border.all(color: AppPalette.warning.withValues(alpha: 0.4)),
      ),
      child: Row(
        children: [
          const Icon(Icons.lock_outline_rounded, size: 18, color: AppPalette.warning),
          const SizedBox(width: AppSpace.sm),
          Expanded(
            child: Text(
              l10n.redeemLockedExplanation(coinsNeeded),
              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );
  }
}

class _ServiceCard extends StatelessWidget {
  const _ServiceCard({
    required this.service,
    required this.canRedeem,
    required this.coinsLabel,
    required this.onRedeem,
  });

  final Service service;
  final bool canRedeem;
  final String coinsLabel;
  final VoidCallback onRedeem;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return UiCard(
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(service.name, style: theme.textTheme.titleSmall),
                if (service.description != null) ...[
                  const SizedBox(height: 2),
                  Text(
                    service.description!,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                    ),
                  ),
                ],
                const SizedBox(height: AppSpace.sm),
                Row(
                  children: [
                    CoinPill(coins: service.priceCoins, label: coinsLabel),
                    const SizedBox(width: AppSpace.sm),
                    Text(
                      service.stock == null
                          ? l10n.serviceUnlimited
                          : service.outOfStock
                              ? l10n.serviceOutOfStock
                              : '${service.stock}',
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: service.outOfStock
                            ? theme.colorScheme.error
                            : theme.colorScheme.onSurface.withValues(alpha: 0.5),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(width: AppSpace.md),
          SizedBox(
            width: 110,
            child: PrimaryButton(
              label: l10n.redeemService,
              expand: false,
              onPressed: canRedeem ? onRedeem : null,
            ),
          ),
        ],
      ),
    );
  }
}


