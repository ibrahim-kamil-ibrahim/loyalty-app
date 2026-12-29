import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_design.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_providers.dart';
import '../data/owner_api.dart';
import '../domain/owner_models.dart';
import 'widgets/owner_widgets.dart';

class OwnerCardsScreen extends ConsumerStatefulWidget {
  const OwnerCardsScreen({super.key});

  @override
  ConsumerState<OwnerCardsScreen> createState() => _OwnerCardsScreenState();
}

class _OwnerCardsScreenState extends ConsumerState<OwnerCardsScreen> {
  bool _busy = false;

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    final l10n = AppLocalizations.of(context);
    setState(() => _busy = true);
    try {
      await action();
      ref.read(ownerRefreshProvider.notifier).state++;
    } on ApiException catch (error) {
      if (mounted) ownerSnack(context, error.message, error: true);
    } catch (_) {
      if (mounted) ownerSnack(context, l10n.errorUnexpected, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _assign(PhysicalCardItem card) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final phone = TextEditingController();
    final name = TextEditingController();
    final amount = TextEditingController(text: '500.00');
    final submitted = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text('${l10n.ownerCardAssign} · ${card.cardCode}'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: phone,
                keyboardType: TextInputType.phone,
                autofocus: true,
                decoration: InputDecoration(labelText: l10n.ownerCardPhone),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: name,
                decoration: InputDecoration(labelText: l10n.ownerCardName),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: amount,
                keyboardType: TextInputType.number,
                decoration: InputDecoration(labelText: l10n.ownerCardAmount),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(l10n.commonCancel),
          ),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(0, 44)),
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(l10n.ownerCardAssign),
          ),
        ],
      ),
    );
    final phoneValue = phone.text.trim();
    final nameValue = name.text.trim();
    final amountValue = amount.text.trim();
    phone.dispose();
    name.dispose();
    amount.dispose();
    if (submitted != true || !mounted) return;
    if (phoneValue.isEmpty || nameValue.isEmpty || !RegExp(r'^\d+(\.\d{1,2})?$').hasMatch(amountValue)) {
      ownerSnack(context, l10n.ownerRuleValidation, error: true);
      return;
    }
    await _run(() async {
      await ref.read(ownerApiProvider).assignCard(businessId, {
        'cardCode': card.cardCode,
        'phone': phoneValue,
        'fullName': nameValue,
        'amountEtb': amountValue,
      });
      if (mounted) ownerSnack(context, l10n.ownerCardAssigned);
    });
  }

  Future<void> _editAmount(PhysicalCardItem card) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final amount = await ownerPromptText(
      context,
      title: l10n.ownerCardEditAmount,
      label: l10n.ownerCardAmount,
      initialValue: card.loadedAmountEtb ?? '0.00',
    );
    if (amount == null || !mounted) return;
    if (!RegExp(r'^\d+(\.\d{1,2})?$').hasMatch(amount.trim())) {
      ownerSnack(context, l10n.ownerRuleValidation, error: true);
      return;
    }
    await _run(() async {
      await ref.read(ownerApiProvider).updateCardAmount(businessId, card.id, amount.trim());
      if (mounted) ownerSnack(context, l10n.ownerCardSaved);
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    final async = businessId == null ? null : ref.watch(ownerCardsProvider(businessId));

    return Scaffold(
      appBar: AppBar(title: Text(l10n.ownerCardsTitle)),
      body: businessId == null
          ? OwnerEmptyState(icon: Icons.storefront_outlined, title: l10n.ownerNoBusiness)
          : OwnerAsync<List<PhysicalCardItem>>(
              value: async!,
              onRetry: () => ref.read(ownerRefreshProvider.notifier).state++,
              builder: (context, cards) {
                if (cards.isEmpty) {
                  return OwnerEmptyState(
                    icon: Icons.credit_card_off_outlined,
                    title: l10n.ownerCardsEmpty,
                  );
                }
                return RefreshIndicator(
                  onRefresh: () async => ref.read(ownerRefreshProvider.notifier).state++,
                  child: ListView.separated(
                    padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
                    itemCount: cards.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 10),
                    itemBuilder: (context, index) {
                      final card = cards[index];
                      return OwnerCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Container(
                                  width: 42,
                                  height: 42,
                                  decoration: BoxDecoration(
                                    gradient: AppGradients.primaryLinear,
                                    borderRadius: BorderRadius.circular(12),
                                  ),
                                  child: const Icon(Icons.credit_card_rounded, color: Colors.white),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        card.cardCode,
                                        style: theme.textTheme.titleSmall?.copyWith(
                                          fontWeight: FontWeight.w800,
                                          letterSpacing: 1,
                                        ),
                                      ),
                                      Text(
                                        '${l10n.coinRuleEtbPerCoin}: ${card.etbPerCoin} · ×${card.bonusMultiplier}',
                                        style: theme.textTheme.bodySmall?.copyWith(
                                          color: theme.colorScheme.onSurface.withValues(alpha: 0.58),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                OwnerBadge(card.status),
                              ],
                            ),
                            const SizedBox(height: 10),
                            if (card.isAssigned) ...[
                              Text(
                                '${card.customerName ?? l10n.ownerUnknownCustomer} · ${OwnerFormat.phone(card.customerPhone)}',
                                style: theme.textTheme.bodySmall,
                              ),
                              const SizedBox(height: 2),
                              Text(
                                '${l10n.ownerCardLoaded}: ${OwnerFormat.etb(card.loadedAmountEtb)} · '
                                '${l10n.ownerBalanceCoins}: ${OwnerFormat.coins(card.walletBalance ?? 0)}',
                                style: theme.textTheme.labelSmall?.copyWith(
                                  color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                                ),
                              ),
                            ],
                            const SizedBox(height: 10),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: [
                                if (card.status == 'GENERATED')
                                  FilledButton(
                                    style: FilledButton.styleFrom(
                                      minimumSize: const Size(0, 38),
                                      padding: const EdgeInsets.symmetric(horizontal: 14),
                                    ),
                                    onPressed: _busy ? null : () => _assign(card),
                                    child: Text(l10n.ownerCardAssign),
                                  ),
                                if (card.isAssigned)
                                  OutlinedButton(
                                    style: OutlinedButton.styleFrom(
                                      minimumSize: const Size(0, 38),
                                      padding: const EdgeInsets.symmetric(horizontal: 14),
                                    ),
                                    onPressed: _busy ? null : () => _editAmount(card),
                                    child: Text(l10n.ownerCardEditAmount),
                                  ),
                                if (card.status == 'ACTIVE')
                                  OutlinedButton(
                                    style: OutlinedButton.styleFrom(
                                      minimumSize: const Size(0, 38),
                                      padding: const EdgeInsets.symmetric(horizontal: 14),
                                    ),
                                    onPressed: _busy
                                        ? null
                                        : () => _run(() async {
                                              await ref
                                                  .read(ownerApiProvider)
                                                  .updateCardStatus(businessId, card.id, 'DISABLED');
                                              if (context.mounted) ownerSnack(context, l10n.ownerCardSaved);
                                            }),
                                    child: Text(l10n.ownerCardDisabled),
                                  ),
                                if (card.status == 'DISABLED')
                                  OutlinedButton(
                                    style: OutlinedButton.styleFrom(
                                      minimumSize: const Size(0, 38),
                                      padding: const EdgeInsets.symmetric(horizontal: 14),
                                    ),
                                    onPressed: _busy
                                        ? null
                                        : () => _run(() async {
                                              await ref
                                                  .read(ownerApiProvider)
                                                  .updateCardStatus(businessId, card.id, 'ACTIVE');
                                              if (context.mounted) ownerSnack(context, l10n.ownerCardSaved);
                                            }),
                                    child: Text(l10n.ownerCardActive),
                                  ),
                              ],
                            ),
                          ],
                        ),
                      );
                    },
                  ),
                );
              },
            ),
    );
  }
}
