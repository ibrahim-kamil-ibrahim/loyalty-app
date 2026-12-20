import 'package:flutter/material.dart';

import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/brand.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../domain/rejected_earn.dart';
import '../domain/staff_models.dart';
import '../domain/unlocked_earn.dart';

/// Maps a stable server earn-rejection code to a localised reason; returns null
/// for an unknown code so the caller can fall back to the server message.
String? earnLimitMessage(AppLocalizations l10n, String code) {
  switch (code) {
    case 'EARN_BELOW_MIN_PURCHASE':
      return l10n.staffBelowMinPurchase;
    case 'EARN_WALLET_FULL':
      return l10n.staffWalletFull;
    case 'DAILY_LIMIT_REACHED':
      return l10n.staffDailyLimit;
    case 'AMOUNT_TOO_SMALL':
      return l10n.staffAmountTooSmall;
    default:
      return null;
  }
}

/// "N pending sync" banner with a manual retry.
class PendingSyncBanner extends StatelessWidget {
  const PendingSyncBanner({super.key, required this.count, this.onSync});

  final int count;
  final VoidCallback? onSync;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: AppColors.goldSoft,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.gold.withValues(alpha: 0.6)),
      ),
      child: Row(
        children: [
          const Icon(Icons.sync_rounded, size: 18, color: Color(0xFF6B4C00)),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  l10n.staffPendingSync(count),
                  style: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: Color(0xFF6B4C00),
                  ),
                ),
                Text(
                  l10n.staffPendingSyncHint,
                  style: const TextStyle(fontSize: 11.5, color: Color(0xFF6B4C00)),
                ),
              ],
            ),
          ),
          if (onSync != null)
            TextButton(onPressed: onSync, child: Text(l10n.commonRetry)),
        ],
      ),
    );
  }
}

class OfflineBanner extends StatelessWidget {
  const OfflineBanner({super.key, required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: const Color(0xFFFDECEC),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.danger.withValues(alpha: 0.3)),
      ),
      child: Row(
        children: [
          const Icon(Icons.wifi_off_rounded, size: 18, color: AppColors.danger),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message,
              style: const TextStyle(fontSize: 12.5, color: AppColors.danger),
            ),
          ),
        ],
      ),
    );
  }
}

/// Business header + today's numbers.
class ShiftTotalsCard extends StatelessWidget {
  const ShiftTotalsCard({super.key, required this.shift});

  final StaffShift shift;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);

    return HeroPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.storefront_rounded, color: AppColors.gold, size: 20),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  shift.business.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.titleMedium?.copyWith(
                    color: Colors.white,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              if (shift.business.city != null)
                Text(
                  shift.business.city!,
                  style: theme.textTheme.labelSmall?.copyWith(color: Colors.white54),
                ),
            ],
          ),
          const SizedBox(height: 18),
          Text(
            l10n.staffTodayEarned,
            style: theme.textTheme.bodySmall?.copyWith(color: Colors.white.withValues(alpha: 0.65)),
          ),
          const SizedBox(height: 2),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                '${shift.totals.earnedCoins}',
                style: theme.textTheme.displaySmall?.copyWith(
                  color: Colors.white,
                  fontWeight: FontWeight.w800,
                  height: 1,
                ),
              ),
              const SizedBox(width: 6),
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Text(
                  l10n.walletCoins,
                  style: theme.textTheme.bodySmall?.copyWith(color: Colors.white54),
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              _mini(l10n.staffTodayRedeemed, shift.totals.redeemedCoins),
              const SizedBox(width: 18),
              _mini(l10n.staffTodayCount(shift.totals.earnCount + shift.totals.redeemCount)),
            ],
          ),
        ],
      ),
    );
  }

  Widget _mini(String label, [int? value]) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          value == null ? label : '$label: $value',
          style: const TextStyle(fontSize: 12, color: Colors.white70),
        ),
      ],
    );
  }
}

class ShiftTransactionTile extends StatelessWidget {
  const ShiftTransactionTile({super.key, required this.transaction});

  final StaffTransaction transaction;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);

    final isEarn = transaction.type == 'EARN';
    final color = isEarn ? AppColors.success : AppColors.danger;
    final date = DateTime.tryParse(transaction.createdAt)?.toLocal();
    final time = date == null
        ? ''
        : '${date.hour.toString().padLeft(2, '0')}:${date.minute.toString().padLeft(2, '0')}';

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.navy.withValues(alpha: 0.06)),
      ),
      child: Row(
        children: [
          Container(
            width: 36,
            height: 36,
            decoration: BoxDecoration(color: color.withValues(alpha: 0.1), shape: BoxShape.circle),
            child: Icon(
              isEarn ? Icons.add_rounded : Icons.remove_rounded,
              color: color,
              size: 20,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  isEarn ? l10n.historyEarned : l10n.historySpent,
                  style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
                ),
                Text(
                  '${transaction.customerPhone} · $time',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: AppColors.ink.withValues(alpha: 0.45),
                  ),
                ),
              ],
            ),
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                '${transaction.coins > 0 ? '+' : ''}${transaction.coins}',
                style: theme.textTheme.titleSmall?.copyWith(
                  fontWeight: FontWeight.w800,
                  color: color,
                ),
              ),
              if (transaction.amountEtb != null)
                Text(
                  '${transaction.amountEtb} ETB',
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: AppColors.ink.withValues(alpha: 0.4),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

/// One large tap target for the two cashier actions.
class BigActionCard extends StatelessWidget {
  const BigActionCard({
    super.key,
    required this.icon,
    required this.label,
    required this.hint,
    required this.onTap,
    this.primary = false,
  });

  final IconData icon;
  final String label;
  final String hint;
  final VoidCallback onTap;
  final bool primary;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Material(
      color: primary ? AppColors.navy : Colors.white,
      borderRadius: BorderRadius.circular(20),
      child: InkWell(
        borderRadius: BorderRadius.circular(20),
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 88),
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 16),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(20),
            border: Border.all(
              color: primary ? Colors.transparent : AppColors.navy.withValues(alpha: 0.12),
            ),
          ),
          child: Row(
            children: [
              Container(
                width: 52,
                height: 52,
                decoration: BoxDecoration(
                  color: primary ? AppColors.gold : AppColors.goldSoft,
                  borderRadius: BorderRadius.circular(16),
                ),
                child: Icon(icon, size: 28, color: AppColors.navy),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      label,
                      style: theme.textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                        color: primary ? Colors.white : AppColors.navy,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      hint,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: primary ? Colors.white60 : AppColors.ink.withValues(alpha: 0.5),
                      ),
                    ),
                  ],
                ),
              ),
              Icon(
                Icons.chevron_right_rounded,
                color: primary ? Colors.white54 : AppColors.navy.withValues(alpha: 0.3),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Offline earns the server rejected at sync time, each with its reason and a
/// dismiss. Shown on the staff hub until acknowledged (never silently dropped).
class RejectedEarnsCard extends StatelessWidget {
  const RejectedEarnsCard({
    super.key,
    required this.rejected,
    required this.onAcknowledge,
    required this.onClear,
  });

  final List<RejectedEarn> rejected;
  final ValueChanged<RejectedEarn> onAcknowledge;
  final VoidCallback onClear;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);

    return Container(
      padding: const EdgeInsets.fromLTRB(14, 10, 8, 10),
      decoration: BoxDecoration(
        color: const Color(0xFFFDECEC),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.danger.withValues(alpha: 0.3)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.report_gmailerrorred_rounded, size: 18, color: AppColors.danger),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  l10n.staffRejectedTitle,
                  style: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: AppColors.danger,
                  ),
                ),
              ),
              TextButton(onPressed: onClear, child: Text(l10n.staffRejectedClear)),
            ],
          ),
          Text(
            l10n.staffRejectedHint,
            style: const TextStyle(fontSize: 11.5, color: AppColors.danger),
          ),
          const SizedBox(height: 4),
          for (final item in rejected) _row(context, l10n, item),
        ],
      ),
    );
  }

  Widget _row(BuildContext context, AppLocalizations l10n, RejectedEarn item) {
    final reason = earnLimitMessage(l10n, item.code) ?? item.message;
    final at = item.rejectedAt.toLocal();
    final time =
        '${at.hour.toString().padLeft(2, '0')}:${at.minute.toString().padLeft(2, '0')}';
    final client = item.clientLabel.isEmpty ? '' : ' · ${l10n.staffClient} ${item.clientLabel}';

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Padding(
            padding: EdgeInsets.only(top: 2),
            child: Icon(Icons.remove_circle_outline_rounded, size: 16, color: AppColors.danger),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '${item.amountEtb} ETB$client',
                  style: const TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                    color: AppColors.ink,
                  ),
                ),
                Text(
                  reason,
                  style: const TextStyle(fontSize: 11.5, color: AppColors.danger),
                ),
                Text(
                  time,
                  style: TextStyle(fontSize: 10.5, color: AppColors.ink.withValues(alpha: 0.4)),
                ),
              ],
            ),
          ),
          IconButton(
            visualDensity: VisualDensity.compact,
            tooltip: l10n.staffRejectedDismiss,
            onPressed: () => onAcknowledge(item),
            icon: const Icon(Icons.close_rounded, size: 18, color: AppColors.danger),
          ),
        ],
      ),
    );
  }
}

/// Offline earns that crossed the customer's redeem activation threshold on sync.
class UnlockedEarnsCard extends StatelessWidget {
  const UnlockedEarnsCard({
    super.key,
    required this.unlocked,
    required this.onAcknowledge,
    required this.onClear,
  });

  final List<UnlockedEarn> unlocked;
  final ValueChanged<UnlockedEarn> onAcknowledge;
  final VoidCallback onClear;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);

    return Container(
      padding: const EdgeInsets.fromLTRB(14, 10, 8, 10),
      decoration: BoxDecoration(
        color: AppColors.success.withValues(alpha: 0.09),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.success.withValues(alpha: 0.35)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.lock_open_rounded, size: 18, color: AppColors.success),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  l10n.staffUnlockedTitle,
                  style: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: AppColors.success,
                  ),
                ),
              ),
              TextButton(onPressed: onClear, child: Text(l10n.staffRejectedClear)),
            ],
          ),
          const SizedBox(height: 2),
          for (final item in unlocked)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      '${l10n.staffUnlockedRow(item.amountEtb)}'
                      '${item.clientLabel.isEmpty ? '' : ' · ${l10n.staffClient} ${item.clientLabel}'}',
                      style: const TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                        color: AppColors.ink,
                      ),
                    ),
                  ),
                  IconButton(
                    visualDensity: VisualDensity.compact,
                    tooltip: l10n.staffRejectedDismiss,
                    onPressed: () => onAcknowledge(item),
                    icon: const Icon(Icons.close_rounded, size: 18, color: AppColors.success),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}
