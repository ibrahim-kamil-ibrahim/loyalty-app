import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_design.dart';
import '../../../core/utils/ledger_format.dart';
import '../../../core/widgets/async_view.dart';
import '../../../core/widgets/ui_kit.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/wallets_controller.dart';
import '../data/wallet_repository.dart';

/// The Wallet tab: a total-loyalty hero plus one card per business wallet.
///
/// Balances stay per-business (coins never merge across businesses); the hero
/// total is a convenience sum of the same separate wallets.
class WalletScreen extends ConsumerWidget {
  const WalletScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final wallets = ref.watch(walletsControllerProvider);

    return Scaffold(
      appBar: AppHeader(
        title: l10n.walletsTitle,
        actions: [
          IconButton(
            tooltip: l10n.transferSendButton,
            onPressed: () => context.push('/transfer'),
            icon: const Icon(Icons.swap_horiz_rounded),
          ),
          const SizedBox(width: 4),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: () => ref.read(walletsControllerProvider.notifier).refresh(),
        child: AsyncView<WalletSnapshot>(
          value: wallets,
          onRetry: () => ref.read(walletsControllerProvider.notifier).refresh(),
          loading: const Padding(
            padding: EdgeInsets.fromLTRB(AppSpace.gutter, AppSpace.lg, AppSpace.gutter, 0),
            child: SkeletonList(count: 3, height: 96),
          ),
          builder: (context, snapshot) {
            if (snapshot.wallets.isEmpty) {
              return ListView(
                padding: const EdgeInsets.all(AppSpace.gutter),
                children: [
                  const SizedBox(height: 60),
                  AppEmptyState(
                    icon: Icons.account_balance_wallet_outlined,
                    title: l10n.walletEmpty,
                    body: l10n.walletEmptyBody,
                    action: PrimaryButton(
                      label: l10n.discoverBusinessesCta,
                      onPressed: () => context.go('/discover'),
                    ),
                  ),
                ],
              );
            }

            final total = snapshot.wallets.fold<int>(0, (sum, w) => sum + w.balance);

            return ListView(
              padding: const EdgeInsets.fromLTRB(AppSpace.gutter, AppSpace.sm, AppSpace.gutter, 90),
              children: [
                _WalletHero(total: total, businessCount: snapshot.wallets.length),
                if (snapshot.fromCache) ...[
                  const SizedBox(height: AppSpace.md),
                  _OfflineNotice(
                    message: l10n.walletOffline,
                    retryLabel: l10n.commonRetry,
                    onRetry: () => ref.read(walletsControllerProvider.notifier).refresh(),
                  ),
                ],
                const SizedBox(height: AppSpace.xl),
                SectionHeader(title: l10n.walletsTitle, icon: Icons.account_balance_wallet_rounded),
                for (final wallet in snapshot.wallets) ...[
                  WalletCard(
                    businessName: wallet.businessName,
                    balance: wallet.balance,
                    customerCode: wallet.customerCode,
                    joinedLabel: l10n.walletJoined(formatDayMonthYear(wallet.joinedAt)),
                    coinsLabel: l10n.walletCoins,
                    activated: wallet.activated,
                    threshold: wallet.threshold,
                    activeLabel: l10n.walletStatusActive,
                    unlockProgressLabel: wallet.threshold == null
                        ? null
                        : l10n.walletUnlockProgress(wallet.balance, wallet.threshold!),
                    onTap: () => context.push('/business/${wallet.businessId}'),
                  ),
                  const SizedBox(height: AppSpace.md),
                ],
              ],
            );
          },
        ),
      ),
    );
  }
}

class _WalletHero extends StatelessWidget {
  const _WalletHero({required this.total, required this.businessCount});

  final int total;
  final int businessCount;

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
          Text(
            l10n.homeTotalLabel,
            style: theme.textTheme.labelMedium?.copyWith(color: Colors.white.withValues(alpha: 0.75)),
          ),
          const SizedBox(height: AppSpace.sm),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                '$total',
                style: theme.textTheme.displaySmall?.copyWith(
                  color: Colors.white,
                  fontWeight: FontWeight.w800,
                  height: 1,
                ),
              ),
              const SizedBox(width: AppSpace.sm),
              Padding(
                padding: const EdgeInsets.only(bottom: 5),
                child: Text(
                  l10n.walletCoins,
                  style: theme.textTheme.bodySmall?.copyWith(color: Colors.white.withValues(alpha: 0.7)),
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpace.md),
          Row(
            children: [
              const Icon(Icons.storefront_rounded, size: 16, color: Colors.white70),
              const SizedBox(width: AppSpace.xs),
              Text(
                '$businessCount ${l10n.walletBusinessesSuffix}',
                style: theme.textTheme.labelSmall?.copyWith(color: Colors.white.withValues(alpha: 0.8)),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _OfflineNotice extends StatelessWidget {
  const _OfflineNotice({required this.message, required this.retryLabel, required this.onRetry});

  final String message;
  final String retryLabel;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: AppSpace.md, vertical: AppSpace.md),
      decoration: BoxDecoration(
        color: AppPalette.warning.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(AppRadius.md),
        border: Border.all(color: AppPalette.warning.withValues(alpha: 0.4)),
      ),
      child: Row(
        children: [
          const Icon(Icons.wifi_off_rounded, size: 18, color: AppPalette.warning),
          const SizedBox(width: AppSpace.sm),
          Expanded(child: Text(message, style: const TextStyle(fontSize: 12.5))),
          TextButton(onPressed: onRetry, child: Text(retryLabel)),
        ],
      ),
    );
  }
}
