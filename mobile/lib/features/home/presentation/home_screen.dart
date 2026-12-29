import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/config/app_env.dart';
import '../../../core/theme/app_design.dart';
import '../../../core/utils/ledger_format.dart';
import '../../../core/widgets/brand.dart';
import '../../../core/widgets/ui_kit.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../auth/application/auth_controller.dart';
import '../../auth/domain/app_user.dart';
import '../../history/data/history_repository.dart';
import '../../history/domain/ledger_entry.dart';
import '../../notifications/application/notifications_controller.dart';
import '../../wallet/application/wallets_controller.dart';
import '../../wallet/data/wallet_repository.dart';

/// Recent ledger rows for the home dashboard (first five).
final _homeRecentTransactionsProvider = FutureProvider<List<LedgerEntry>>((ref) async {
  final page = await ref.read(historyRepositoryProvider).page();
  return page.items.take(5).toList();
});

/// Client home: personalised greeting, total-loyalty hero, quick actions,
/// per-business wallet cards, a promo band and recent activity.
///
/// Balances stay separate per business; the hero total is a convenience sum.
class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final wallets = ref.watch(walletsControllerProvider);
    final user = ref.watch(authControllerProvider).value;
    final unread = ref.watch(notificationsUnreadCountProvider).value ?? 0;

    return Scaffold(
      body: RefreshIndicator(
        onRefresh: () => ref.read(walletsControllerProvider.notifier).refresh(),
        child: ListView(
          padding: EdgeInsets.fromLTRB(
            AppSpace.gutter,
            MediaQuery.of(context).padding.top + AppSpace.md,
            AppSpace.gutter,
            96,
          ),
          children: [
            _HomeHeader(
              user: user,
              unreadCount: unread,
              onNotifications: () => context.push('/notifications'),
            ),
            const SizedBox(height: AppSpace.xl),
            wallets.when(
              data: (snapshot) => _WalletsSection(snapshot: snapshot),
              loading: () => const SkeletonList(count: 2, height: 96),
              error: (error, _) => AppErrorState(
                message: l10n.errorUnexpected,
                onRetry: () => ref.read(walletsControllerProvider.notifier).refresh(),
                retryLabel: l10n.commonRetry,
              ),
            ),
            const SizedBox(height: AppSpace.xl),
            _QuickActions(onDiscover: () => context.go('/discover')),
            const SizedBox(height: AppSpace.xl),
            const _PromoBand(),
            const SizedBox(height: AppSpace.xl),
            _RecentActivity(
              onSeeAll: () => context.go('/history'),
            ),
          ],
        ),
      ),
    );
  }
}

class _HomeHeader extends StatelessWidget {
  const _HomeHeader({required this.user, required this.unreadCount, required this.onNotifications});

  final AppUser? user;
  final int unreadCount;
  final VoidCallback onNotifications;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final fullName = user?.fullName;
    final phone = user?.phone;
    final avatarUrl = user?.avatarUrl;

    return Row(
      children: [
        _UserAvatar(avatarUrl: avatarUrl, fullName: fullName, phone: phone),
        const SizedBox(width: AppSpace.md),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                _greetingText(l10n, fullName, user == null),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 2),
              Row(
                children: [
                  const BrandMark(size: 22),
                  const SizedBox(width: 5),
                  Text(
                    l10n.appTitle,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
        Badge(
          isLabelVisible: unreadCount > 0,
          label: Text('$unreadCount'),
          backgroundColor: AppPalette.primary,
          child: IconButton(
            tooltip: l10n.notificationsTooltip,
            onPressed: onNotifications,
            icon: const Icon(Icons.notifications_none_rounded, size: 26),
          ),
        ),
      ],
    );
  }
}

class _WalletsSection extends StatelessWidget {
  const _WalletsSection({required this.snapshot});

  final WalletSnapshot snapshot;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);

    if (snapshot.wallets.isEmpty) {
      return AppEmptyState(
        icon: Icons.account_balance_wallet_outlined,
        title: l10n.walletEmpty,
        body: l10n.walletEmptyBody,
        action: PrimaryButton(
          label: l10n.discoverBusinessesCta,
          onPressed: () => context.go('/discover'),
        ),
      );
    }

    final total = snapshot.wallets.fold<int>(0, (sum, w) => sum + w.balance);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _TotalHero(total: total, businessCount: snapshot.wallets.length),
        if (snapshot.fromCache) ...[
          const SizedBox(height: AppSpace.md),
          _OfflineBanner(
            message: l10n.walletOffline,
            retryLabel: l10n.commonRetry,
          ),
        ],
        const SizedBox(height: AppSpace.xl),
        SectionHeader(
          title: l10n.homeTitle,
          icon: Icons.account_balance_wallet_rounded,
          actionLabel: l10n.discoverBusinessesCta,
          onAction: () => context.go('/discover'),
        ),
        for (final wallet in snapshot.wallets) ...[
          WalletCard(
            businessName: wallet.businessName,
            balance: wallet.balance,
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
  }
}

class _TotalHero extends StatelessWidget {
  const _TotalHero({required this.total, required this.businessCount});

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
          colors: [AppPalette.primaryDark, AppPalette.primary, AppPalette.success],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        boxShadow: [
          BoxShadow(
            color: AppPalette.success.withValues(alpha: 0.30),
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

class _OfflineBanner extends StatelessWidget {
  const _OfflineBanner({required this.message, required this.retryLabel});

  final String message;
  final String retryLabel;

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
        ],
      ),
    );
  }
}

class _QuickActions extends StatelessWidget {
  const _QuickActions({required this.onDiscover});

  final VoidCallback onDiscover;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SectionHeader(title: l10n.homeQuickActions, icon: Icons.bolt_rounded),
        Row(
          children: [
            _QuickAction(
              icon: Icons.explore_rounded,
              label: l10n.navDiscover,
              onTap: onDiscover,
            ),
            _QuickAction(
              icon: Icons.qr_code_2_rounded,
              label: l10n.qrTitle,
              onTap: () => context.push('/qr'),
            ),
            _QuickAction(
              icon: Icons.redeem_rounded,
              label: l10n.quickRedeem,
              onTap: onDiscover,
            ),
            _QuickAction(
              icon: Icons.swap_horiz_rounded,
              label: l10n.quickTransfer,
              onTap: () => context.push('/transfer'),
            ),
          ],
        ),
      ],
    );
  }
}

class _QuickAction extends StatelessWidget {
  const _QuickAction({required this.icon, required this.label, required this.onTap});

  final IconData icon;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Expanded(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: AppSpace.xs / 2),
        child: InkWell(
          borderRadius: BorderRadius.circular(AppRadius.md),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: AppSpace.md),
            child: Column(
              children: [
                Container(
                  width: 52,
                  height: 52,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: theme.colorScheme.primary.withValues(alpha: 0.10),
                    borderRadius: BorderRadius.circular(AppRadius.md),
                  ),
                  child: Icon(icon, size: 24, color: theme.colorScheme.primary),
                ),
                const SizedBox(height: AppSpace.sm),
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  textAlign: TextAlign.center,
                  style: theme.textTheme.labelSmall,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _PromoBand extends StatelessWidget {
  const _PromoBand();

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return Container(
      padding: const EdgeInsets.all(AppSpace.lg + 2),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(AppRadius.lg),
        color: theme.colorScheme.primaryContainer.withValues(alpha: 0.5),
        border: Border.all(color: theme.colorScheme.primary.withValues(alpha: 0.2)),
      ),
      child: Row(
        children: [
          Container(
            width: 46,
            height: 46,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: theme.colorScheme.primary.withValues(alpha: 0.15),
              borderRadius: BorderRadius.circular(AppRadius.sm + 2),
            ),
            child: Icon(Icons.local_offer_rounded, color: theme.colorScheme.primary),
          ),
          const SizedBox(width: AppSpace.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(l10n.homePromoTitle, style: theme.textTheme.titleSmall),
                const SizedBox(height: 2),
                Text(
                  l10n.homePromoBody,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _RecentActivity extends ConsumerWidget {
  const _RecentActivity({required this.onSeeAll});

  final VoidCallback onSeeAll;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final recent = ref.watch(_homeRecentTransactionsProvider);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SectionHeader(
          title: l10n.homeRecentTitle,
          icon: Icons.receipt_long_rounded,
          actionLabel: l10n.homeSeeAll,
          onAction: onSeeAll,
        ),
        recent.when(
          loading: () => const SkeletonList(count: 3, height: 68),
          error: (_, _) => const SizedBox.shrink(),
          data: (items) {
            if (items.isEmpty) {
              return AppEmptyState(
                icon: Icons.receipt_long_outlined,
                title: l10n.historyEmpty,
                body: l10n.historyEmptyBody,
              );
            }
            return Column(
              children: [
                for (final entry in items) ...[
                  TransactionTile(
                    kind: ledgerTxKind(entry.type),
                    title: entry.businessName,
                    subtitle: formatShortDateTime(entry.createdAt),
                    coins: entry.coins,
                    coinsLabel: l10n.walletCoins,
                    onTap: onSeeAll,
                  ),
                  const SizedBox(height: AppSpace.sm),
                ],
              ],
            );
          },
        ),
      ],
    );
  }
}

class _UserAvatar extends StatelessWidget {
  const _UserAvatar({this.avatarUrl, this.fullName, this.phone});

  final String? avatarUrl;
  final String? fullName;
  final String? phone;

  @override
  Widget build(BuildContext context) {
    final trimmed = fullName?.trim();
    final initial = (trimmed != null && trimmed.isNotEmpty ? trimmed : (phone ?? '?'))
        .substring(0, 1)
        .toUpperCase();
    final resolved = avatarUrl != null && avatarUrl!.isNotEmpty
        ? (avatarUrl!.startsWith('http') ? avatarUrl! : '${AppEnv.apiBaseUrl}$avatarUrl')
        : null;

    return MonogramAvatar(letter: initial, imageUrl: resolved, size: 44);
  }
}

String _greetingText(AppLocalizations l10n, String? fullName, bool isSignedOut) {
  final trimmed = fullName?.trim();
  if (trimmed != null && trimmed.isNotEmpty) {
    return '${l10n.homeGreetingNamed(trimmed)} 👋';
  }
  return '${l10n.homeGreeting}${isSignedOut ? '' : ' 👋'}';
}
