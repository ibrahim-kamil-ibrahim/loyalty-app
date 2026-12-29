import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_design.dart';
import '../../../core/widgets/async_view.dart';
import '../../../core/widgets/ui_kit.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../../security/transfer_auth.dart';
import '../application/wallets_controller.dart';
import '../data/wallet_repository.dart';

/// Client → client coin transfer within a single business wallet.
///
/// All server-side rules are preserved: the recipient must be in the same
/// business, the sender needs an activated wallet with sufficient balance, and
/// self-transfer is rejected. This screen only shapes the input + feedback.
class TransferScreen extends ConsumerStatefulWidget {
  const TransferScreen({super.key, this.initialBusinessId});

  final String? initialBusinessId;

  @override
  ConsumerState<TransferScreen> createState() => _TransferScreenState();
}

class _TransferScreenState extends ConsumerState<TransferScreen> {
  final _phoneCtrl = TextEditingController();
  final _coinsCtrl = TextEditingController();
  final _coinsFocus = FocusNode();
  String? _businessId;
  bool _submitting = false;

  @override
  void dispose() {
    _phoneCtrl.dispose();
    _coinsCtrl.dispose();
    _coinsFocus.dispose();
    super.dispose();
  }

  void _onCoinsChanged(String value) {
    // Keep the controller numeric and within the selected wallet's balance.
    final cleaned = value.replaceAll(RegExp(r'[^0-9]'), '');
    if (cleaned != value) {
      _coinsCtrl.value = TextEditingValue(
        text: cleaned,
        selection: TextSelection.collapsed(offset: cleaned.length),
      );
    }
    setState(() {});
  }

  Future<void> _review(Wallet wallet) async {
    final l10n = AppLocalizations.of(context);
    final phone = _phoneCtrl.text.trim();
    final coins = int.tryParse(_coinsCtrl.text.trim()) ?? 0;
    final fee = (coins * 10 + 99) ~/ 100;
    final totalDebited = coins + fee;

    if (phone.isEmpty || coins <= 0 || totalDebited > wallet.balance) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(l10n.transferInvalidInput)));
      return;
    }

    final confirmed = await showModalBottomSheet<bool>(
      context: context,
      builder: (sheetCtx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(AppSpace.xl),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                l10n.transferReviewTitle,
                style: Theme.of(sheetCtx).textTheme.titleLarge,
              ),
              const SizedBox(height: AppSpace.lg),
              _ReviewRow(
                label: l10n.transferSelectBusiness,
                value: wallet.businessName,
              ),
              _ReviewRow(label: l10n.transferPhoneLabel, value: phone),
              _ReviewRow(
                label: l10n.transferAmountLabel,
                value: '$coins ${l10n.walletCoins}',
              ),
              _ReviewRow(
                label: l10n.transferFeeLabel,
                value: '$fee ${l10n.walletCoins}',
              ),
              _ReviewRow(
                label: l10n.transferTotalLabel,
                value: '$totalDebited ${l10n.walletCoins}',
              ),
              _ReviewRow(
                label: l10n.transferRemainingLabel,
                value: '${wallet.balance - totalDebited} ${l10n.walletCoins}',
              ),
              const SizedBox(height: AppSpace.lg),
              Row(
                children: [
                  Expanded(
                    child: SecondaryButton(
                      label: l10n.commonCancel,
                      onPressed: () => Navigator.of(sheetCtx).pop(false),
                    ),
                  ),
                  const SizedBox(width: AppSpace.md),
                  Expanded(
                    child: PrimaryButton(
                      label: l10n.transferConfirmButton,
                      onPressed: () => Navigator.of(sheetCtx).pop(true),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );

    if (confirmed != true || !mounted) return;

    // Step-up security: after tapping Confirm, require the user's 4-digit PIN
    // or fingerprint before the coins leave the wallet.
    final authorized = await authorizeCoinTransfer(context, ref);
    if (!authorized || !mounted) return;

    await _submit(wallet, phone, coins);
  }

  Future<void> _submit(Wallet wallet, String phone, int coins) async {
    final l10n = AppLocalizations.of(context);
    setState(() => _submitting = true);
    try {
      await ref
          .read(walletRepositoryProvider)
          .transferCoins(
            businessId: wallet.businessId,
            recipientPhone: phone,
            coins: coins,
          );
      ref.invalidate(walletsControllerProvider);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.transferSuccess(coins, phone))),
      );
      context.pop();
    } catch (error) {
      if (!mounted) return;
      setState(() => _submitting = false);
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(messageForError(context, error))));
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final walletsAsync = ref.watch(walletsControllerProvider);

    return Scaffold(
      appBar: AppHeader(title: l10n.transferCoinsTitle),
      body: walletsAsync.when(
        loading: () => const Padding(
          padding: EdgeInsets.all(AppSpace.gutter),
          child: SkeletonList(count: 3, height: 72),
        ),
        error: (error, _) => AppErrorState(
          message: messageForError(context, error),
          onRetry: () => ref.invalidate(walletsControllerProvider),
          retryLabel: l10n.commonRetry,
        ),
        data: (snapshot) {
          final wallets = snapshot.wallets;
          if (wallets.isEmpty) {
            return AppEmptyState(
              icon: Icons.swap_horiz_rounded,
              title: l10n.transferNoCoinsTitle,
              body: l10n.transferNoCoinsBody,
            );
          }

          _businessId ??= wallets.first.businessId;
          if (!wallets.any((w) => w.businessId == _businessId)) {
            _businessId = wallets.first.businessId;
          }
          final wallet = wallets.firstWhere((w) => w.businessId == _businessId);

          return ListView(
            padding: const EdgeInsets.fromLTRB(
              AppSpace.gutter,
              AppSpace.sm,
              AppSpace.gutter,
              90,
            ),
            children: [
              Text(
                l10n.transferCoinsSubtitle(wallet.balance),
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: Theme.of(context).colorScheme.onSurface
                      .withValues(alpha: 0.6),
                ),
              ),
              const SizedBox(height: AppSpace.lg),
              SectionHeader(
                title: l10n.transferSelectBusiness,
                icon: Icons.account_balance_wallet_rounded,
              ),
              DropdownButtonFormField<String>(
                initialValue: _businessId,
                decoration: InputDecoration(
                  labelText: l10n.transferSelectBusiness,
                ),
                items: [
                  for (final w in wallets)
                    DropdownMenuItem(
                      value: w.businessId,
                      child: Text('${w.businessName} · ${w.balance}'),
                    ),
                ],
                onChanged: (value) => setState(() => _businessId = value),
              ),
              const SizedBox(height: AppSpace.lg),
              AppTextField(
                controller: _phoneCtrl,
                label: l10n.transferPhoneLabel,
                hint: '+2519...',
                icon: Icons.person_outline_rounded,
                keyboardType: TextInputType.phone,
                textInputAction: TextInputAction.next,
                onSubmitted: (_) => _coinsFocus.requestFocus(),
              ),
              const SizedBox(height: AppSpace.md),
              AppTextField(
                controller: _coinsCtrl,
                focusNode: _coinsFocus,
                label: l10n.transferAmountLabel,
                hint: '10',
                icon: Icons.monetization_on_outlined,
                keyboardType: TextInputType.number,
                onChanged: _onCoinsChanged,
                textInputAction: TextInputAction.done,
                onSubmitted: (_) {
                  // Enter submits like a computer form: review the transfer.
                  if (!_submitting) _review(wallet);
                },
              ),
              const SizedBox(height: AppSpace.sm),
              Text(
                '${l10n.transferMaxLabel}: ${wallet.balance} ${l10n.walletCoins} · ${l10n.transferFeeHint}',
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: Theme.of(context).colorScheme.onSurface
                      .withValues(alpha: 0.5),
                ),
              ),
              const SizedBox(height: AppSpace.xl),
              PrimaryButton(
                label: l10n.transferSendButton,
                icon: Icons.send_rounded,
                busy: _submitting,
                onPressed: _submitting ? null : () => _review(wallet),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _ReviewRow extends StatelessWidget {
  const _ReviewRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpace.xs),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(
            label,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
            ),
          ),
          const SizedBox(width: AppSpace.md),
          Flexible(
            child: Text(
              value,
              textAlign: TextAlign.right,
              style: theme.textTheme.titleSmall,
            ),
          ),
        ],
      ),
    );
  }
}
