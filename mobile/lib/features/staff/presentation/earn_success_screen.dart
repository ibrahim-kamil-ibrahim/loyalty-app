import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_theme.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../domain/staff_models.dart';

/// Big confirmation after an earn; returns to the hub automatically.
class EarnSuccessScreen extends StatefulWidget {
  const EarnSuccessScreen({super.key, this.outcome});

  final EarnOutcome? outcome;

  @override
  State<EarnSuccessScreen> createState() => _EarnSuccessScreenState();
}

class _EarnSuccessScreenState extends State<EarnSuccessScreen> {
  Timer? _autoReturn;

  @override
  void initState() {
    super.initState();
    // Keep the screen visible long enough to read, then go back to the hub.
    _autoReturn = Timer(const Duration(seconds: 3), () {
      if (mounted) context.go('/staff');
    });
  }

  @override
  void dispose() {
    _autoReturn?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final outcome = widget.outcome;
    final queued = outcome?.queued ?? false;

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
                  child: Icon(
                    queued ? Icons.cloud_upload_rounded : Icons.check_rounded,
                    size: 68,
                    color: queued ? AppColors.navy : AppColors.success,
                  ),
                ),
              ),
              const SizedBox(height: 24),
              Text(
                queued ? l10n.staffEarnQueuedTitle : l10n.staffEarnSuccessTitle,
                textAlign: TextAlign.center,
                style: theme.textTheme.headlineSmall?.copyWith(
                  color: AppColors.navy,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 8),
              if (outcome != null)
                Text(
                  queued
                      ? l10n.staffEarnQueuedBody
                      : outcome.cappedBy != null
                          ? l10n.staffEarnSuccessBodyCapped(
                              outcome.coins ?? 0,
                              outcome.amountEtb,
                            )
                          : l10n.staffEarnSuccessBody(outcome.coins ?? 0, outcome.amountEtb),
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodyLarge,
                ),
              if (queued) ...[
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  decoration: BoxDecoration(
                    color: AppColors.goldSoft,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.sync_rounded, size: 15, color: Color(0xFF6B4C00)),
                      const SizedBox(width: 5),
                      Text(
                        l10n.staffEarnPendingBadge,
                        style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: Color(0xFF6B4C00),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
              if (!queued && outcome?.activatedNow == true) ...[
                const SizedBox(height: 14),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                  decoration: BoxDecoration(
                    color: AppColors.success.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(color: AppColors.success.withValues(alpha: 0.35)),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.lock_open_rounded, size: 16, color: AppColors.success),
                      const SizedBox(width: 6),
                      Text(
                        l10n.staffCustomerUnlocked,
                        style: const TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w700,
                          color: AppColors.success,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
              if (!queued && outcome?.balanceAfter != null) ...[
                const SizedBox(height: 10),
                Text(
                  '${l10n.redeemYourBalance}: ${outcome!.balanceAfter} ${l10n.walletCoins}',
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
