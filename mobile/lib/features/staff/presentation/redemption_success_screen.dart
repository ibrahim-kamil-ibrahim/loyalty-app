import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_theme.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../domain/staff_models.dart';

/// Receipt after a redemption was confirmed by the API.
class RedemptionSuccessScreen extends StatelessWidget {
  const RedemptionSuccessScreen({super.key, this.result});

  final RedemptionResult? result;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);

    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            children: [
              const Spacer(),
              TweenAnimationBuilder<double>(
                tween: Tween(begin: 0.4, end: 1),
                duration: const Duration(milliseconds: 500),
                curve: Curves.elasticOut,
                builder: (context, value, child) => Transform.scale(scale: value, child: child),
                child: Container(
                  width: 120,
                  height: 120,
                  decoration: const BoxDecoration(shape: BoxShape.circle, color: AppColors.goldSoft),
                  child: const Icon(Icons.verified_rounded, size: 68, color: AppColors.success),
                ),
              ),
              const SizedBox(height: 24),
              Text(
                l10n.staffRedeemSuccessTitle,
                textAlign: TextAlign.center,
                style: theme.textTheme.headlineSmall?.copyWith(
                  color: AppColors.navy,
                  fontWeight: FontWeight.w800,
                ),
              ),
              if (result != null) ...[
                const SizedBox(height: 8),
                Text(
                  l10n.staffRedeemSuccessBody(result!.serviceName, -result!.coins),
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodyLarge,
                ),
                const SizedBox(height: 6),
                Text(
                  '${l10n.redeemBalanceAfter}: ${result!.balanceAfter} ${l10n.walletCoins}',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: AppColors.ink.withValues(alpha: 0.5),
                  ),
                ),
              ],
              const Spacer(),
              SizedBox(
                width: double.infinity,
                height: 60,
                child: FilledButton(
                  onPressed: () => context.go('/staff'),
                  child: Text(
                    l10n.staffDone,
                    style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
