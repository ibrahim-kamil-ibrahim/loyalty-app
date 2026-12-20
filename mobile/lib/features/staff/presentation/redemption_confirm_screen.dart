import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/idempotency.dart';
import '../../../core/widgets/async_view.dart';
import '../../../core/widgets/brand.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/staff_controllers.dart';
import '../data/staff_repository.dart';
import '../domain/staff_models.dart';
import 'staff_widgets.dart';

/// Shows service + customer before the staff commits the redeem.
class RedemptionConfirmScreen extends ConsumerStatefulWidget {
  const RedemptionConfirmScreen({super.key, required this.code});

  final String code;

  @override
  ConsumerState<RedemptionConfirmScreen> createState() => _RedemptionConfirmScreenState();
}

class _RedemptionConfirmScreenState extends ConsumerState<RedemptionConfirmScreen> {
  bool _busy = false;
  String? _error;

  Future<void> _confirm() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    HapticFeedback.mediumImpact();

    try {
      final result = await ref.read(staffRepositoryProvider).confirm(
            widget.code,
            newIdempotencyKey(),
          );
      if (!mounted) return;
      HapticFeedback.heavyImpact();
      SystemSound.play(SystemSoundType.alert);
      ref.invalidate(staffShiftControllerProvider);
      context.pushReplacement('/staff/redemption-success', extra: result);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = messageForError(context, error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final online = ref.watch(onlineProvider).value ?? true;
    final lookup = ref.watch(redemptionLookupProvider(widget.code));

    return Scaffold(
      appBar: AppBar(title: Text(l10n.staffRedeemTitle)),
      body: AsyncView<RedemptionLookup>(
        value: lookup,
        onRetry: () => ref.invalidate(redemptionLookupProvider(widget.code)),
        builder: (context, data) {
          final blocked = !online || !data.isPending || data.isExpired || data.locked;

          return ListView(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
            children: [
              if (data.locked) ...[
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFDECEC),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: AppColors.danger.withValues(alpha: 0.3)),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.lock_outline_rounded, size: 20, color: AppColors.danger),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          l10n.staffRedeemLocked(data.coinsNeeded ?? 0),
                          style: const TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                            color: AppColors.danger,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
              ],
              if (!online) ...[
                OfflineBanner(message: l10n.staffRedeemOfflineTitle),
                const SizedBox(height: 10),
                Text(
                  l10n.staffRedeemOfflineBody,
                  style: TextStyle(
                    fontSize: 13,
                    color: AppColors.ink.withValues(alpha: 0.6),
                    height: 1.45,
                  ),
                ),
                const SizedBox(height: 14),
              ],
              HeroPanel(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      l10n.staffRedeemService,
                      style: theme.textTheme.bodySmall
                          ?.copyWith(color: Colors.white.withValues(alpha: 0.6)),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      data.serviceName,
                      style: theme.textTheme.headlineSmall?.copyWith(
                        color: Colors.white,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: 12),
                    CoinPill(coins: data.priceCoins, label: l10n.walletCoins),
                  ],
                ),
              ),
              const SizedBox(height: 14),
              AppCard(
                child: Column(
                  children: [
                    _Row(label: l10n.staffRedeemCustomer, value: data.customerPhone),
                    const Divider(height: 18),
                    _Row(label: l10n.staffRedeemPrice, value: '${data.priceCoins} ${l10n.walletCoins}'),
                    const Divider(height: 18),
                    _Row(
                      label: l10n.staffRedeemExpires,
                      value: _time(data.expiresAt),
                    ),
                    const Divider(height: 18),
                    _Row(label: l10n.staffRedeemStatus, value: data.status),
                  ],
                ),
              ),
              if (_error != null) ...[
                const SizedBox(height: 12),
                Text(_error!, style: const TextStyle(color: AppColors.danger)),
              ],
              const SizedBox(height: 22),
              SizedBox(
                height: 64,
                child: FilledButton.icon(
                  onPressed: blocked || _busy ? null : _confirm,
                  icon: _busy
                      ? const SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white),
                        )
                      : const Icon(Icons.verified_rounded, size: 26),
                  label: Text(
                    _busy ? l10n.staffRedeemConfirming : l10n.staffRedeemConfirm,
                    style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
                  ),
                ),
              ),
            ],
          );
        },
      ),
    );
  }

  static String _time(DateTime value) {
    final local = value.toLocal();
    return '${local.hour.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')}';
  }
}

class _Row extends StatelessWidget {
  const _Row({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(label, style: theme.textTheme.bodyMedium),
        Text(
          value,
          style: theme.textTheme.bodyMedium?.copyWith(
            fontWeight: FontWeight.w700,
            color: AppColors.navy,
          ),
        ),
      ],
    );
  }
}
