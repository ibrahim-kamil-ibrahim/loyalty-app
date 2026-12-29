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

class OwnerCoinRulesScreen extends ConsumerWidget {
  const OwnerCoinRulesScreen({super.key});

  Future<void> _openEditor(
    BuildContext context,
    WidgetRef ref,
    String businessId,
    CoinRule? existing,
  ) async {
    final changed = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _CoinRuleEditorSheet(businessId: businessId, existing: existing),
    );
    if (changed == true) {
      ref.read(ownerRefreshProvider.notifier).state++;
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    final async = businessId == null ? null : ref.watch(ownerCoinRulesProvider(businessId));

    return Scaffold(
      appBar: AppBar(title: Text(l10n.ownerCoinRulesTitle)),
      body: businessId == null
          ? OwnerEmptyState(icon: Icons.storefront_outlined, title: l10n.ownerNoBusiness)
          : OwnerAsync<List<CoinRule>>(
              value: async!,
              onRetry: () => ref.read(ownerRefreshProvider.notifier).state++,
              builder: (context, rules) {
                if (rules.isEmpty) {
                  return OwnerEmptyState(
                    icon: Icons.tune_rounded,
                    title: l10n.ownerNoCoinRule,
                    body: l10n.ownerCalculatorHint,
                    action: FilledButton.icon(
                      style: FilledButton.styleFrom(minimumSize: const Size(0, 46)),
                      onPressed: () => _openEditor(context, ref, businessId, null),
                      icon: const Icon(Icons.add_rounded),
                      label: Text(l10n.ownerCreateRule),
                    ),
                  );
                }
                final rule = rules.first;
                return RefreshIndicator(
                  onRefresh: () async => ref.read(ownerRefreshProvider.notifier).state++,
                  child: ListView(
                    padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
                    children: [
                      OwnerCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    l10n.businessCoinRuleTitle,
                                    style: theme.textTheme.titleMedium?.copyWith(
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                ),
                                OwnerBadge(
                                  rule.active ? l10n.ownerRuleActive : l10n.ownerNotSupported,
                                  color: rule.active ? AppPalette.success : AppPalette.danger,
                                ),
                              ],
                            ),
                            const SizedBox(height: 12),
                            _RuleRow(l10n.ownerRuleEtbPerCoin, rule.etbPerCoin),
                            _RuleRow(l10n.ownerRuleBonusMultiplier, '× ${rule.bonusMultiplier}'),
                            _RuleRow(
                              l10n.ownerRuleExpiryDays,
                              rule.coinExpiryDays == 0
                                  ? l10n.coinRuleNoExpiry
                                  : '${rule.coinExpiryDays} days',
                            ),
                            _RuleRow(
                              l10n.ownerRuleDailyLimit,
                              rule.dailyLimitPerCustomer == 0
                                  ? l10n.coinRuleNoDailyLimit
                                  : '${rule.dailyLimitPerCustomer}',
                            ),
                            _RuleRow(
                              l10n.ownerRuleMinPurchase,
                              rule.minPurchaseEtb ?? l10n.coinRuleNoMinPurchase,
                            ),
                            _RuleRow(
                              l10n.ownerRuleMaxCoinsPerTx,
                              rule.maxCoinsPerTransaction?.toString() ?? l10n.coinRuleNoMaxPerTransaction,
                            ),
                            _RuleRow(
                              l10n.ownerRuleMaxWallet,
                              rule.maxWalletBalance?.toString() ?? l10n.ownerNotAvailable,
                            ),
                            _RuleRow(
                              l10n.ownerRuleActivation,
                              rule.redeemActivationCoins?.toString() ??
                                  l10n.coinRuleNoRedeemRequirement,
                            ),
                            _RuleRow(
                              l10n.ownerRuleJoinBonus,
                              rule.joinBonusCoins == 0
                                  ? l10n.coinRuleNoJoinBonus
                                  : '${rule.joinBonusCoins}',
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 14),
                      FilledButton.icon(
                        onPressed: () => _openEditor(context, ref, businessId, rule),
                        icon: const Icon(Icons.edit_outlined),
                        label: Text(l10n.ownerEdit),
                      ),
                    ],
                  ),
                );
              },
            ),
    );
  }
}

class _RuleRow extends StatelessWidget {
  const _RuleRow(this.label, this.value);

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.58),
              ),
            ),
          ),
          Text(
            value,
            style: theme.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w700),
          ),
        ],
      ),
    );
  }
}

class _CoinRuleEditorSheet extends ConsumerStatefulWidget {
  const _CoinRuleEditorSheet({required this.businessId, this.existing});

  final String businessId;
  final CoinRule? existing;

  @override
  ConsumerState<_CoinRuleEditorSheet> createState() => _CoinRuleEditorSheetState();
}

class _CoinRuleEditorSheetState extends ConsumerState<_CoinRuleEditorSheet> {
  late final TextEditingController _etbPerCoin;
  late final TextEditingController _multiplier;
  late final TextEditingController _expiry;
  late final TextEditingController _dailyLimit;
  late final TextEditingController _minPurchase;
  late final TextEditingController _maxCoins;
  late final TextEditingController _maxWallet;
  late final TextEditingController _activation;
  late final TextEditingController _joinBonus;
  final _calculatorInput = TextEditingController(text: '500');
  late bool _active;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final r = widget.existing;
    _etbPerCoin = TextEditingController(text: r?.etbPerCoin ?? '100.00');
    _multiplier = TextEditingController(text: r?.bonusMultiplier ?? '1.00');
    _expiry = TextEditingController(text: '${r?.coinExpiryDays ?? 0}');
    _dailyLimit = TextEditingController(text: '${r?.dailyLimitPerCustomer ?? 0}');
    _minPurchase = TextEditingController(text: r?.minPurchaseEtb ?? '');
    _maxCoins = TextEditingController(text: r?.maxCoinsPerTransaction?.toString() ?? '');
    _maxWallet = TextEditingController(text: r?.maxWalletBalance?.toString() ?? '');
    _activation = TextEditingController(text: r?.redeemActivationCoins?.toString() ?? '');
    _joinBonus = TextEditingController(text: '${r?.joinBonusCoins ?? 0}');
    _active = r?.active ?? true;
    for (final c in [
      _etbPerCoin,
      _multiplier,
      _minPurchase,
      _maxCoins,
      _maxWallet,
      _activation,
    ]) {
      c.addListener(() => setState(() {}));
    }
  }

  @override
  void dispose() {
    for (final c in [
      _etbPerCoin,
      _multiplier,
      _expiry,
      _dailyLimit,
      _minPurchase,
      _maxCoins,
      _maxWallet,
      _activation,
      _joinBonus,
      _calculatorInput,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  /// Preview only — mirrors the backend pure function with integer santim.
  String? _preview() {
    final amountText = _calculatorInput.text.trim();
    final perCoin = double.tryParse(_etbPerCoin.text.trim());
    final multiplier = double.tryParse(_multiplier.text.trim());
    final amount = double.tryParse(amountText);
    if (perCoin == null || perCoin <= 0 || multiplier == null || multiplier <= 0 || amount == null || amount <= 0) {
      return null;
    }
    final amountSantim = (amount * 100).round();
    final perCoinSantim = (perCoin * 100).round();
    final multiplierHundredths = (multiplier * 100).round();
    var coins = (amountSantim * multiplierHundredths) ~/ (perCoinSantim * 100);
    final minPurchase = double.tryParse(_minPurchase.text.trim());
    if (minPurchase != null && amount < minPurchase) coins = 0;
    final maxCoins = int.tryParse(_maxCoins.text.trim());
    if (maxCoins != null && coins > maxCoins) coins = maxCoins;
    final daily = int.tryParse(_dailyLimit.text.trim());
    if (daily != null && daily > 0 && coins > daily) coins = daily;
    return '$coins';
  }

  Map<String, dynamic>? _validate() {
    final etb = double.tryParse(_etbPerCoin.text.trim());
    final mult = double.tryParse(_multiplier.text.trim());
    final expiry = int.tryParse(_expiry.text.trim());
    final daily = int.tryParse(_dailyLimit.text.trim());
    final join = int.tryParse(_joinBonus.text.trim());
    if (etb == null || etb <= 0 || mult == null || mult <= 0 || expiry == null || expiry < 0 ||
        daily == null || daily < 0 || join == null || join < 0) {
      return null;
    }
    int? optionalInt(TextEditingController c) =>
        c.text.trim().isEmpty ? null : int.tryParse(c.text.trim());
    final maxCoins = optionalInt(_maxCoins);
    final maxWallet = optionalInt(_maxWallet);
    final activation = optionalInt(_activation);
    if ((_maxCoins.text.trim().isNotEmpty && (maxCoins == null || maxCoins < 1)) ||
        (_maxWallet.text.trim().isNotEmpty && (maxWallet == null || maxWallet < 1)) ||
        (_activation.text.trim().isNotEmpty && (activation == null || activation < 1))) {
      return null;
    }
    if (maxWallet != null && activation != null && maxWallet < activation) return null;
    final minPurchaseText = _minPurchase.text.trim();
    if (minPurchaseText.isNotEmpty) {
      final min = double.tryParse(minPurchaseText);
      if (min == null || min <= 0) return null;
    }
    return {
      'etbPerCoin': etb.toStringAsFixed(2),
      'bonusMultiplier': mult.toStringAsFixed(2),
      'coinExpiryDays': expiry,
      'dailyLimitPerCustomer': daily,
      'minPurchaseEtb': minPurchaseText.isEmpty ? null : double.parse(minPurchaseText).toStringAsFixed(2),
      'maxCoinsPerTransaction': maxCoins,
      'maxWalletBalance': maxWallet,
      'redeemActivationCoins': activation,
      'joinBonusCoins': join,
      'active': _active,
    };
  }

  Future<void> _save() async {
    final l10n = AppLocalizations.of(context);
    final body = _validate();
    if (body == null) {
      setState(() => _error = l10n.ownerRuleValidation);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final api = ref.read(ownerApiProvider);
      if (widget.existing == null) {
        await api.createCoinRule(widget.businessId, body);
      } else {
        await api.updateCoinRule(widget.businessId, widget.existing!.id, body);
      }
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _delete() async {
    final l10n = AppLocalizations.of(context);
    final ok = await ownerConfirm(
      context,
      title: l10n.ownerDelete,
      message: l10n.ownerRuleDeleteConfirm,
      confirmLabel: l10n.ownerDelete,
      cancelLabel: l10n.commonCancel,
    );
    if (!ok || !mounted || widget.existing == null) return;
    setState(() => _busy = true);
    try {
      await ref.read(ownerApiProvider).deleteCoinRule(widget.businessId, widget.existing!.id);
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _field(TextEditingController controller, String label,
      {TextInputType? keyboardType}) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: TextField(
        controller: controller,
        keyboardType: keyboardType,
        decoration: InputDecoration(labelText: label),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final preview = _preview();
    final bottomInset = MediaQuery.of(context).viewInsets.bottom;

    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(20, 16, 20, 16 + bottomInset),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    widget.existing == null ? l10n.ownerCreateRule : l10n.ownerEdit,
                    style: theme.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800),
                  ),
                ),
                IconButton(
                  onPressed: () => Navigator.of(context).pop(false),
                  icon: const Icon(Icons.close_rounded),
                ),
              ],
            ),
            Flexible(
              child: SingleChildScrollView(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _field(_etbPerCoin, l10n.ownerRuleEtbPerCoin, keyboardType: TextInputType.number),
                    _field(_multiplier, l10n.ownerRuleBonusMultiplier, keyboardType: TextInputType.number),
                    Row(
                      children: [
                        Expanded(
                          child: _field(_expiry, l10n.ownerRuleExpiryDays, keyboardType: TextInputType.number),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: _field(_dailyLimit, l10n.ownerRuleDailyLimit, keyboardType: TextInputType.number),
                        ),
                      ],
                    ),
                    Row(
                      children: [
                        Expanded(
                          child: _field(_minPurchase, l10n.ownerRuleMinPurchase, keyboardType: TextInputType.number),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: _field(_maxCoins, l10n.ownerRuleMaxCoinsPerTx, keyboardType: TextInputType.number),
                        ),
                      ],
                    ),
                    Row(
                      children: [
                        Expanded(
                          child: _field(_maxWallet, l10n.ownerRuleMaxWallet, keyboardType: TextInputType.number),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: _field(_activation, l10n.ownerRuleActivation, keyboardType: TextInputType.number),
                        ),
                      ],
                    ),
                    _field(_joinBonus, l10n.ownerRuleJoinBonus, keyboardType: TextInputType.number),
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(l10n.ownerRuleActive),
                      value: _active,
                      onChanged: (value) => setState(() => _active = value),
                    ),
                    const Divider(),
                    Text(l10n.ownerCalculatorTitle,
                        style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800)),
                    const SizedBox(height: 4),
                    Text(
                      l10n.ownerCalculatorHint,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                      ),
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: _calculatorInput,
                      keyboardType: TextInputType.number,
                      onChanged: (_) => setState(() {}),
                      decoration: const InputDecoration(labelText: 'ETB', prefixText: 'ETB '),
                    ),
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: AppPalette.lavender.withValues(
                          alpha: theme.brightness == Brightness.dark ? 0.14 : 1,
                        ),
                        borderRadius: BorderRadius.circular(AppRadius.md),
                      ),
                      child: Text(
                        '${l10n.ownerCalculatorResult}: ${preview ?? '—'} ${l10n.commonCoins}',
                        style: theme.textTheme.titleSmall?.copyWith(
                          color: theme.colorScheme.primary,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                    if (_error != null) ...[
                      const SizedBox(height: 10),
                      Text(
                        _error!,
                        style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.error),
                      ),
                    ],
                    const SizedBox(height: 14),
                    FilledButton(
                      onPressed: _busy ? null : _save,
                      child: Text(_busy ? l10n.ownerSaving : l10n.ownerSave),
                    ),
                    if (widget.existing != null) ...[
                      const SizedBox(height: 8),
                      TextButton(
                        onPressed: _busy ? null : _delete,
                        style: TextButton.styleFrom(foregroundColor: AppPalette.danger),
                        child: Text(l10n.ownerDelete),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
