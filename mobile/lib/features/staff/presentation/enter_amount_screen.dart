import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/idempotency.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/staff_controllers.dart';
import '../data/staff_repository.dart';
import '../domain/staff_models.dart';

/// ETB entry with a live coin preview.
///
/// Online: calls EARN and shows the server's coins. Offline (or a network
/// failure): stores the earn with its idempotency key and shows "pending sync".
class EnterAmountScreen extends ConsumerStatefulWidget {
  const EnterAmountScreen({super.key, required this.clientToken});

  final String clientToken;

  @override
  ConsumerState<EnterAmountScreen> createState() => _EnterAmountScreenState();
}

class _EnterAmountScreenState extends ConsumerState<EnterAmountScreen> {
  static const _quickAmounts = [50, 100, 200, 500, 1000];

  final _amount = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  /// Same formula as the API, for the estimate only; the server decides.
  int? _preview(StaffCoinRule? rule) {
    final value = double.tryParse(_amount.text);
    if (value == null || value <= 0 || rule == null) return null;
    final rate = double.tryParse(rule.etbPerCoin);
    final multiplier = double.tryParse(rule.bonusMultiplier);
    if (rate == null || rate <= 0 || multiplier == null || multiplier <= 0) return null;
    return (value / rate * multiplier).floor();
  }

  Future<void> _award() async {
    final value = double.tryParse(_amount.text);
    if (value == null || value <= 0) {
      setState(() => _error = AppLocalizations.of(context).staffAmountInvalid);
      return;
    }

    final amountEtb = value.toStringAsFixed(2);
    setState(() {
      _busy = true;
      _error = null;
    });
    HapticFeedback.mediumImpact();

    try {
      final result = await ref.read(staffRepositoryProvider).earn(
            clientToken: widget.clientToken,
            amountEtb: amountEtb,
            idempotencyKey: newIdempotencyKey(),
          );
      if (!mounted) return;
      HapticFeedback.heavyImpact();
      SystemSound.play(SystemSoundType.alert);
      ref.invalidate(staffShiftControllerProvider);
      context.pushReplacement('/staff/success', extra: EarnOutcome.awarded(result));
    } on ApiException catch (error) {
      if (!mounted) return;
      if (error.isNetworkError) {
        await ref.read(pendingSyncControllerProvider.notifier).enqueue(
              clientToken: widget.clientToken,
              amountEtb: amountEtb,
            );
        if (!mounted) return;
        HapticFeedback.heavyImpact();
        context.pushReplacement('/staff/success', extra: EarnOutcome.queued(amountEtb));
      } else {
        setState(() => _error = error.message);
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final rule = ref.watch(staffShiftControllerProvider).value?.coinRule;
    final preview = _preview(rule);

    return Scaffold(
      appBar: AppBar(title: Text(l10n.staffAmountTitle)),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
        children: [
          Text(
            l10n.staffAmountLabel,
            style: theme.textTheme.labelLarge?.copyWith(
              color: AppColors.navy,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _amount,
            autofocus: true,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
            style: const TextStyle(fontSize: 40, fontWeight: FontWeight.w800, color: AppColors.navy),
            onChanged: (_) => setState(() {}),
            decoration: InputDecoration(
              hintText: '0.00',
              prefixText: 'ETB ',
              prefixStyle: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700),
              errorText: _error,
            ),
          ),
          const SizedBox(height: 16),
          Text(
            l10n.staffQuickAmount,
            style: theme.textTheme.labelMedium?.copyWith(
              color: AppColors.ink.withValues(alpha: 0.45),
            ),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final amount in _quickAmounts)
                ActionChip(
                  label: Text('$amount'),
                  onPressed: () {
                    HapticFeedback.selectionClick();
                    setState(() => _amount.text = '$amount');
                  },
                ),
            ],
          ),
          const SizedBox(height: 20),
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: AppColors.gold.withValues(alpha: 0.5)),
            ),
            child: Column(
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    const Icon(Icons.monetization_on_rounded,
                        size: 30, color: AppColors.gold),
                    const SizedBox(width: 10),
                    AnimatedSwitcher(
                      duration: const Duration(milliseconds: 200),
                      child: Text(
                        preview == null ? '≈ 0' : l10n.staffCoinPreview(preview),
                        key: ValueKey(preview),
                        style: theme.textTheme.headlineSmall?.copyWith(
                          color: AppColors.navy,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  l10n.staffPreviewHint,
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: AppColors.ink.withValues(alpha: 0.45),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),
          SizedBox(
            height: 64,
            child: FilledButton.icon(
              onPressed: _busy ? null : _award,
              icon: _busy
                  ? const SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white),
                    )
                  : const Icon(Icons.check_circle_rounded, size: 26),
              label: Text(
                l10n.staffAwardCoins,
                style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
