import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/config/app_env.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/async_view.dart';
import '../../../core/widgets/brand.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../auth/application/auth_controller.dart';
import '../../wallet/application/wallets_controller.dart';
import '../../wallet/data/wallet_repository.dart';

/// Client home: a card per business wallet plus the QR shortcut.
class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final wallets = ref.watch(walletsControllerProvider);
    final user = ref.watch(authControllerProvider).value;

    return Scaffold(
      appBar: AppBar(
        title: Row(
          children: [
            const BrandMark(size: 34),
            const SizedBox(width: 10),
            Text(l10n.appTitle, style: const TextStyle(fontWeight: FontWeight.w800)),
          ],
        ),
        actions: [
          IconButton(
            tooltip: l10n.qrTitle,
            onPressed: () => context.push('/qr'),
            icon: const Icon(Icons.qr_code_2_rounded),
          ),
          const SizedBox(width: 8),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: () => ref.read(walletsControllerProvider.notifier).refresh(),
        child: ListView(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 28),
          children: [
            Row(
              children: [
                _UserAvatar(
                  avatarUrl: user?.avatarUrl,
                  fullName: user?.fullName,
                  phone: user?.phone,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    _greetingText(l10n, user?.fullName, user == null),
                    style: theme.textTheme.titleMedium?.copyWith(
                      color: AppColors.ink.withValues(alpha: 0.7),
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),
            HeroPanel(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              l10n.qrTitle,
                              style: theme.textTheme.titleMedium?.copyWith(
                                color: Colors.white,
                                fontWeight: FontWeight.w800,
                                letterSpacing: -0.2,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              l10n.qrHint,
                              style: theme.textTheme.bodySmall?.copyWith(
                                color: Colors.white.withValues(alpha: 0.72),
                                height: 1.4,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 14),
                      Material(
                        color: AppColors.gold,
                        elevation: 4,
                        shadowColor: Colors.black.withValues(alpha: 0.25),
                        borderRadius: BorderRadius.circular(18),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(18),
                          onTap: () => context.push('/qr'),
                          child: const Padding(
                            padding: EdgeInsets.all(14),
                            child: Icon(Icons.qr_code_2_rounded, size: 34, color: AppColors.navy),
                          ),
                        ),
                      ),
                    ],
                  ),
                  if (wallets.value != null && wallets.value!.wallets.isNotEmpty) ...[
                    const SizedBox(height: 16),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                      decoration: BoxDecoration(
                        color: Colors.white.withValues(alpha: 0.08),
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: Colors.white.withValues(alpha: 0.10)),
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.monetization_on_rounded, color: AppColors.gold, size: 18),
                          const SizedBox(width: 8),
                          Text(
                            '${wallets.value!.wallets.fold<int>(0, (sum, w) => sum + w.balance)} ${l10n.walletCoins}',
                            style: const TextStyle(
                              color: Colors.white,
                              fontWeight: FontWeight.w800,
                              fontSize: 14,
                            ),
                          ),
                          const Spacer(),
                          Text(
                            '${wallets.value!.wallets.length}',
                            style: TextStyle(
                              color: AppColors.gold.withValues(alpha: 0.95),
                              fontWeight: FontWeight.w800,
                              fontSize: 13,
                            ),
                          ),
                          const SizedBox(width: 4),
                          Icon(
                            Icons.storefront_rounded,
                            size: 15,
                            color: AppColors.gold.withValues(alpha: 0.9),
                          ),
                        ],
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 22),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  l10n.homeTitle,
                  style: theme.textTheme.titleLarge?.copyWith(
                    color: AppColors.navy,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                TextButton(
                  onPressed: () => context.go('/discover'),
                  child: Text(l10n.discoverBusinessesCta),
                ),
              ],
            ),
            const SizedBox(height: 6),
            AsyncView<WalletSnapshot>(
              value: wallets,
              onRetry: () => ref.read(walletsControllerProvider.notifier).refresh(),
              builder: (context, snapshot) {
                if (snapshot.wallets.isEmpty) {
                  return EmptyState(
                    icon: Icons.account_balance_wallet_outlined,
                    title: l10n.walletEmpty,
                    body: l10n.walletEmptyBody,
                    action: FilledButton.tonal(
                      onPressed: () => context.go('/discover'),
                      child: Text(l10n.discoverBusinessesCta),
                    ),
                  );
                }

                return Column(
                  children: [
                    if (snapshot.fromCache) ...[
                      _OfflineBanner(
                        message: l10n.walletOffline,
                        retryLabel: l10n.commonRetry,
                        onRetry: () => ref.read(walletsControllerProvider.notifier).refresh(),
                      ),
                      const SizedBox(height: 10),
                    ],
                    for (final wallet in snapshot.wallets) ...[
                      _WalletCard(wallet: wallet),
                      const SizedBox(height: 10),
                    ],
                  ],
                );
              },
            ),
          ],
        ),
      ),
    );
  }
}

class _WalletCard extends StatelessWidget {
  const _WalletCard({required this.wallet});

  final Wallet wallet;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);

    return AppCard(
      onTap: () => context.push('/business/${wallet.businessId}'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 48,
                height: 48,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  gradient: const LinearGradient(
                    colors: [AppColors.navy, AppColors.navySoft],
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                  ),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Text(
                  wallet.businessName.isEmpty
                      ? '?'
                      : wallet.businessName.substring(0, 1).toUpperCase(),
                  style: const TextStyle(
                    color: AppColors.gold,
                    fontSize: 20,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            wallet.businessName,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: theme.textTheme.titleMedium
                                ?.copyWith(fontWeight: FontWeight.w700),
                          ),
                        ),
                        if (!wallet.isLocked && wallet.threshold != null) ...[
                          const SizedBox(width: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                            decoration: BoxDecoration(
                              color: AppColors.success.withValues(alpha: 0.12),
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              l10n.walletStatusActive,
                              style: const TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.w700,
                                color: AppColors.success,
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 2),
                    Text(
                      l10n.walletJoined(_shortDate(wallet.joinedAt)),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: AppColors.ink.withValues(alpha: 0.45),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(
                    '${wallet.balance}',
                    style: theme.textTheme.titleLarge?.copyWith(
                      color: AppColors.navy,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(
                    l10n.walletCoins,
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: AppColors.ink.withValues(alpha: 0.45),
                    ),
                  ),
                ],
              ),
              const SizedBox(width: 4),
              Icon(Icons.chevron_right_rounded, color: AppColors.navy.withValues(alpha: 0.3)),
            ],
          ),
          if (wallet.isLocked) ...[
            const SizedBox(height: 12),
            ClipRRect(
              borderRadius: BorderRadius.circular(999),
              child: LinearProgressIndicator(
                value: (wallet.balance / wallet.threshold!).clamp(0.0, 1.0),
                minHeight: 7,
                backgroundColor: AppColors.navy.withValues(alpha: 0.08),
                color: AppColors.gold,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              l10n.walletUnlockProgress(wallet.balance, wallet.threshold!),
              style: theme.textTheme.labelSmall?.copyWith(
                color: AppColors.ink.withValues(alpha: 0.65),
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
        ],
      ),
    );
  }

  static String _shortDate(String iso) {
    final date = DateTime.tryParse(iso);
    if (date == null) return iso;
    return '${date.day.toString().padLeft(2, '0')}/${date.month.toString().padLeft(2, '0')}/${date.year}';
  }
}

class _OfflineBanner extends StatelessWidget {
  const _OfflineBanner({required this.message, required this.retryLabel, required this.onRetry});

  final String message;
  final String retryLabel;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: AppColors.goldSoft,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        children: [
          const Icon(Icons.wifi_off_rounded, size: 18, color: Color(0xFF6B4C00)),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message,
              style: const TextStyle(fontSize: 12.5, color: Color(0xFF6B4C00)),
            ),
          ),
          TextButton(onPressed: onRetry, child: Text(retryLabel)),
        ],
      ),
    );
  }
}

String _greetingText(AppLocalizations l10n, String? fullName, bool isSignedOut) {
  final trimmed = fullName?.trim();
  if (trimmed != null && trimmed.isNotEmpty) {
    return '${l10n.homeGreetingNamed(trimmed)} 👋';
  }
  return '${l10n.homeGreeting}${isSignedOut ? '' : ' 👋'}';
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

    if (resolved != null) {
      return CircleAvatar(
        radius: 16,
        backgroundColor: AppColors.navy,
        backgroundImage: NetworkImage(resolved),
      );
    }

    return CircleAvatar(
      radius: 16,
      backgroundColor: AppColors.navy,
      child: Text(
        initial,
        style: const TextStyle(color: AppColors.gold, fontSize: 13, fontWeight: FontWeight.w800),
      ),
    );
  }
}
