import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/async_view.dart';
import '../../../core/widgets/brand.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../history/application/history_controller.dart';
import '../../discover/domain/business.dart';
import '../../wallet/application/wallets_controller.dart';
import '../../wallet/data/wallet_repository.dart';
import '../data/redeem_repository.dart';

enum _Step { confirm, code, success, expired }

/// Select service -> confirm -> 5-minute code with countdown -> success.
///
/// The code screen polls the redemption status so it flips to success as soon
/// as staff confirms the redeem.
class RedeemFlowScreen extends ConsumerStatefulWidget {
  const RedeemFlowScreen({super.key, required this.service});

  final Service? service;

  @override
  ConsumerState<RedeemFlowScreen> createState() => _RedeemFlowScreenState();
}

class _RedeemFlowScreenState extends ConsumerState<RedeemFlowScreen> {
  _Step _step = _Step.confirm;
  Redemption? _redemption;
  bool _requesting = false;
  String? _error;
  Duration _left = Duration.zero;
  Timer? _tick;
  Timer? _poll;

  @override
  void dispose() {
    _tick?.cancel();
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _requestCode() async {
    final service = widget.service;
    if (service == null) return;

    setState(() {
      _requesting = true;
      _error = null;
    });

    try {
      final redemption = await ref
          .read(redeemRepositoryProvider)
          .request(service.id);
      if (!mounted) return;
      setState(() {
        _redemption = redemption;
        _step = _Step.code;
        _left = redemption.expiresAt.difference(DateTime.now());
      });
      _startTimers();
    } catch (error) {
      if (error is ApiException && error.code == 'REDEEM_WALLET_LOCKED') {
        ref.invalidate(walletsControllerProvider);
      }
      if (mounted) setState(() => _error = messageForError(context, error));
    } finally {
      if (mounted) setState(() => _requesting = false);
    }
  }

  void _startTimers() {
    _tick?.cancel();
    _poll?.cancel();

    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      final redemption = _redemption;
      if (redemption == null) return;
      final left = redemption.expiresAt.difference(DateTime.now());
      if (left <= Duration.zero) {
        _tick?.cancel();
        _poll?.cancel();
        if (mounted && _step == _Step.code) {
          setState(() {
            _left = Duration.zero;
            _step = _Step.expired;
          });
        }
        return;
      }
      if (mounted) setState(() => _left = left);
    });

    _poll = Timer.periodic(const Duration(seconds: 4), (_) async {
      final redemption = _redemption;
      if (redemption == null) return;
      try {
        final status = await ref
            .read(redeemRepositoryProvider)
            .statusOf(redemption.id);
        if (status == 'USED' && mounted && _step == _Step.code) {
          _tick?.cancel();
          _poll?.cancel();
          setState(() => _step = _Step.success);
          ref.invalidate(walletsControllerProvider);
          ref.invalidate(historyControllerProvider);
        }
      } catch (_) {
        // Keep polling: a transient network error must not kill the flow.
      }
    });
  }

  String _format(Duration duration) {
    final minutes = duration.inMinutes.toString().padLeft(2, '0');
    final seconds = (duration.inSeconds % 60).toString().padLeft(2, '0');
    return '$minutes:$seconds';
  }

  Wallet? _walletOf(WidgetRef ref, String businessId) {
    final wallets = ref.watch(walletsControllerProvider).value?.wallets;
    if (wallets == null) return null;
    for (final wallet in wallets) {
      if (wallet.businessId == businessId) return wallet;
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final service = widget.service;

    if (service == null) {
      return Scaffold(
        appBar: AppBar(),
        body: ErrorView(message: l10n.commonError),
      );
    }

    final name = service.name;
    final price = service.priceCoins;
    final businessId = service.businessId;
    final wallet = _walletOf(ref, businessId);

    return Scaffold(
      appBar: AppBar(title: Text(l10n.redeemTitle)),
      body: SafeArea(
        top: false,
        child: AnimatedSwitcher(
          duration: const Duration(milliseconds: 260),
          child: switch (_step) {
            _Step.confirm => _ConfirmView(
              key: const ValueKey('confirm'),
              serviceName: name,
              priceCoins: price,
              balance: wallet?.balance,
              locked: wallet?.isLocked ?? false,
              coinsToActivate: wallet?.remainingToActivate ?? 0,
              requesting: _requesting,
              error: _error,
              onConfirm: _requestCode,
            ),
            _Step.code => _CodeView(
              key: const ValueKey('code'),
              code: _redemption?.code ?? '',
              secondsLeft: _left,
              totalSeconds: 300,
              formatted: _format(_left),
            ),
            _Step.expired => _ExpiredView(
              key: const ValueKey('expired'),
              requesting: _requesting,
              error: _error,
              onRetry: _requestCode,
            ),
            _Step.success => _SuccessView(
              key: const ValueKey('success'),
              serviceName: name,
              onDone: () => Navigator.of(context).pop(),
            ),
          },
        ),
      ),
      // Keeps the theme reference meaningful for switch branches.
      backgroundColor: theme.scaffoldBackgroundColor,
    );
  }
}

class _ConfirmView extends StatelessWidget {
  const _ConfirmView({
    super.key,
    required this.serviceName,
    required this.priceCoins,
    required this.balance,
    required this.locked,
    required this.coinsToActivate,
    required this.requesting,
    required this.error,
    required this.onConfirm,
  });

  final String serviceName;
  final int priceCoins;
  final int? balance;
  final bool locked;
  final int coinsToActivate;
  final bool requesting;
  final String? error;
  final VoidCallback onConfirm;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final after = balance == null ? null : balance! - priceCoins;

    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        HeroPanel(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                serviceName,
                style: theme.textTheme.titleLarge?.copyWith(
                  color: Colors.white,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 10),
              CoinPill(coins: priceCoins, label: l10n.walletCoins),
            ],
          ),
        ),
        const SizedBox(height: 18),
        AppCard(
          child: Column(
            children: [
              _row(
                theme,
                l10n.redeemYourBalance,
                balance == null ? '—' : '$balance',
              ),
              const Divider(height: 20),
              _row(
                theme,
                l10n.redeemBalanceAfter,
                after == null ? '—' : '$after',
                color: after != null && after < 0 ? AppColors.danger : null,
              ),
            ],
          ),
        ),
        const SizedBox(height: 20),
        Text(
          l10n.redeemConfirmTitle,
          style: theme.textTheme.titleMedium?.copyWith(
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 4),
        Text(
          l10n.redeemConfirmBody(serviceName, priceCoins),
          style: theme.textTheme.bodyMedium?.copyWith(
            color: AppColors.ink.withValues(alpha: 0.6),
          ),
        ),
        if (locked) ...[
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(
              color: AppColors.goldSoft,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: AppColors.gold.withValues(alpha: 0.5)),
            ),
            child: Row(
              children: [
                const Icon(
                  Icons.lock_outline_rounded,
                  size: 18,
                  color: Color(0xFF6B4C00),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    l10n.redeemLockedExplanation(coinsToActivate),
                    style: const TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFF6B4C00),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
        if (error != null) ...[
          const SizedBox(height: 12),
          Text(error!, style: const TextStyle(color: AppColors.danger)),
        ],
        const SizedBox(height: 20),
        FilledButton(
          onPressed: requesting || locked || (after != null && after < 0)
              ? null
              : onConfirm,
          child: requesting
              ? const SizedBox(
                  width: 22,
                  height: 22,
                  child: CircularProgressIndicator(
                    strokeWidth: 2.4,
                    color: Colors.white,
                  ),
                )
              : Text(l10n.redeemConfirm),
        ),
      ],
    );
  }

  Widget _row(ThemeData theme, String label, String value, {Color? color}) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(label, style: theme.textTheme.bodyMedium),
        Text(
          value,
          style: theme.textTheme.titleMedium?.copyWith(
            fontWeight: FontWeight.w800,
            color: color ?? AppColors.navy,
          ),
        ),
      ],
    );
  }
}

class _CodeView extends StatelessWidget {
  const _CodeView({
    super.key,
    required this.code,
    required this.secondsLeft,
    required this.totalSeconds,
    required this.formatted,
  });

  final String code;
  final Duration secondsLeft;
  final int totalSeconds;
  final String formatted;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final progress = totalSeconds == 0
        ? 0.0
        : (secondsLeft.inSeconds / totalSeconds).clamp(0.0, 1.0);

    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        Text(
          l10n.redeemCodeTitle,
          textAlign: TextAlign.center,
          style: theme.textTheme.titleLarge?.copyWith(
            color: AppColors.navy,
            fontWeight: FontWeight.w800,
          ),
        ),
        const SizedBox(height: 6),
        Text(
          l10n.redeemCodeHint,
          textAlign: TextAlign.center,
          style: theme.textTheme.bodySmall?.copyWith(
            color: AppColors.ink.withValues(alpha: 0.55),
          ),
        ),
        const SizedBox(height: 18),
        Center(
          child: Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: AppColors.navy.withValues(alpha: 0.08)),
            ),
            child: QrImageView(
              data: code,
              size: 190,
              backgroundColor: Colors.white,
              eyeStyle: const QrEyeStyle(
                eyeShape: QrEyeShape.square,
                color: AppColors.navy,
              ),
              dataModuleStyle: const QrDataModuleStyle(
                dataModuleShape: QrDataModuleShape.square,
                color: AppColors.navy,
              ),
            ),
          ),
        ),
        const SizedBox(height: 14),
        Container(
          alignment: Alignment.center,
          padding: const EdgeInsets.symmetric(vertical: 12),
          decoration: BoxDecoration(
            color: AppColors.goldSoft,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: AppColors.gold.withValues(alpha: 0.5)),
          ),
          child: Text(
            code,
            style: const TextStyle(
              fontSize: 26,
              letterSpacing: 6,
              fontWeight: FontWeight.w800,
              color: Color(0xFF6B4C00),
            ),
          ),
        ),
        const SizedBox(height: 16),
        ClipRRect(
          borderRadius: BorderRadius.circular(999),
          child: LinearProgressIndicator(
            value: progress,
            minHeight: 8,
            backgroundColor: AppColors.navy.withValues(alpha: 0.08),
            color: progress < 0.25 ? AppColors.danger : AppColors.navy,
          ),
        ),
        const SizedBox(height: 8),
        Text(
          l10n.redeemCodeExpires(formatted),
          textAlign: TextAlign.center,
          style: theme.textTheme.bodyMedium?.copyWith(
            fontWeight: FontWeight.w600,
            color: progress < 0.25 ? AppColors.danger : AppColors.navy,
          ),
        ),
        const SizedBox(height: 18),
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const SizedBox(
              width: 16,
              height: 16,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
            const SizedBox(width: 10),
            Text(
              l10n.redeemWaiting,
              style: theme.textTheme.bodySmall?.copyWith(
                color: AppColors.ink.withValues(alpha: 0.55),
              ),
            ),
          ],
        ),
      ],
    );
  }
}

class _ExpiredView extends StatelessWidget {
  const _ExpiredView({
    super.key,
    required this.requesting,
    required this.error,
    required this.onRetry,
  });

  final bool requesting;
  final String? error;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);

    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        const SizedBox(height: 40),
        const Icon(Icons.timer_off_outlined, size: 64, color: AppColors.danger),
        const SizedBox(height: 16),
        Text(
          l10n.redeemExpiredTitle,
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.titleLarge
              ?.copyWith(fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 8),
        Text(l10n.redeemExpiredBody, textAlign: TextAlign.center),
        if (error != null) ...[
          const SizedBox(height: 12),
          Text(
            error!,
            textAlign: TextAlign.center,
            style: const TextStyle(color: AppColors.danger),
          ),
        ],
        const SizedBox(height: 24),
        FilledButton(
          onPressed: requesting ? null : onRetry,
          child: requesting
              ? const SizedBox(
                  width: 22,
                  height: 22,
                  child: CircularProgressIndicator(
                    strokeWidth: 2.4,
                    color: Colors.white,
                  ),
                )
              : Text(l10n.redeemNewCode),
        ),
      ],
    );
  }
}

class _SuccessView extends StatelessWidget {
  const _SuccessView({
    super.key,
    required this.serviceName,
    required this.onDone,
  });

  final String serviceName;
  final VoidCallback onDone;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);

    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        const SizedBox(height: 36),
        Center(
          child: TweenAnimationBuilder<double>(
            tween: Tween(begin: 0.4, end: 1),
            duration: const Duration(milliseconds: 500),
            curve: Curves.elasticOut,
            builder: (context, value, child) =>
                Transform.scale(scale: value, child: child),
            child: Container(
              width: 108,
              height: 108,
              decoration: const BoxDecoration(
                shape: BoxShape.circle,
                color: AppColors.goldSoft,
              ),
              child: const Icon(
                Icons.check_rounded,
                size: 64,
                color: AppColors.success,
              ),
            ),
          ),
        ),
        const SizedBox(height: 24),
        Text(
          l10n.redeemSuccessTitle,
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.headlineSmall
              ?.copyWith(color: AppColors.navy, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 8),
        Text(
          l10n.redeemSuccessBody(serviceName),
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.bodyLarge,
        ),
        const SizedBox(height: 32),
        FilledButton(onPressed: onDone, child: Text(l10n.redeemDone)),
      ],
    );
  }
}
