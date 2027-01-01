import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_design.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_payment_controller.dart';
import '../application/owner_providers.dart';
import '../data/owner_api.dart';
import '../domain/payment_models.dart';
import 'widgets/owner_widgets.dart';

/// Dedicated owner receiving-account configuration, including Telebirr.
class OwnerReceivingAccountsScreen extends ConsumerStatefulWidget {
  const OwnerReceivingAccountsScreen({super.key, this.initialProviderId});

  final String? initialProviderId;

  @override
  ConsumerState<OwnerReceivingAccountsScreen> createState() =>
      _OwnerReceivingAccountsScreenState();
}

class _OwnerReceivingAccountsScreenState extends ConsumerState<OwnerReceivingAccountsScreen> {
  late String? _providerFilter;

  @override
  void initState() {
    super.initState();
    final initial = widget.initialProviderId?.trim().toLowerCase();
    _providerFilter = (initial == 'telebirr' ||
            initial == 'ebirr' ||
            initial == 'coopay')
        ? initial
        : 'telebirr';
  }

  Future<void> _add() async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final registry = ref.read(paymentProviderRegistryProvider);
    final providers = registry.providers
        .where((p) => p.id == 'ebirr' || p.id == 'telebirr' || p.id == 'coopay')
        .toList();
    if (providers.isEmpty) return;
    final nameCtrl = TextEditingController();
    final accountCtrl = TextEditingController();
    var providerId = _providerFilter != null && providers.any((p) => p.id == _providerFilter)
        ? _providerFilter!
        : 'telebirr';

    final submitted = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setDialogState) => AlertDialog(
          title: Text(l10n.ownerReceivingAccountAdd),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: providerId,
                  decoration: InputDecoration(labelText: l10n.ownerReceivingAccountProvider),
                  items: providers
                      .map((provider) => DropdownMenuItem(
                            value: provider.id,
                            child: Text(provider.name),
                          ))
                      .toList(growable: false),
                  onChanged: (value) {
                    if (value != null) setDialogState(() => providerId = value);
                  },
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: nameCtrl,
                  textCapitalization: TextCapitalization.words,
                  decoration: InputDecoration(labelText: l10n.ownerReceivingAccountName),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: accountCtrl,
                  keyboardType: TextInputType.text,
                  decoration: InputDecoration(
                    labelText: l10n.ownerReceivingAccountNumber,
                    helperText: l10n.ownerReceivingAccountMaskedHint,
                  ),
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
              child: Text(l10n.ownerSave),
            ),
          ],
        ),
      ),
    );

    final receiverName = nameCtrl.text.trim();
    final accountNumber = accountCtrl.text.trim();
    nameCtrl.dispose();
    accountCtrl.dispose();
    if (submitted != true || !mounted) return;
    if (receiverName.isEmpty || accountNumber.isEmpty) {
      ownerSnack(context, l10n.ownerReceivingAccountRequired, error: true);
      return;
    }
    try {
      await ref.read(ownerApiProvider).createReceivingAccount(
            businessId,
            providerId: providerId,
            receiverName: receiverName,
            accountNumber: accountNumber,
          );
      ref.read(ownerPaymentsRefreshProvider.notifier).state++;
      ref.invalidate(ownerReceivingAccountsProvider(businessId));
      if (mounted) ownerSnack(context, l10n.ownerReceivingAccountSaved);
    } on ApiException catch (error) {
      if (mounted) ownerSnack(context, error.message, error: true);
    } catch (_) {
      if (mounted) ownerSnack(context, l10n.errorUnexpected, error: true);
    }
  }

  Future<void> _toggleActive(PaymentReceivingAccount account, bool active) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    try {
      await ref.read(ownerApiProvider).setReceivingAccountActive(
            businessId,
            account.id,
            active: active,
          );
      ref.read(ownerPaymentsRefreshProvider.notifier).state++;
      ref.invalidate(ownerReceivingAccountsProvider(businessId));
      if (mounted) ownerSnack(context, l10n.ownerPaymentUpdated);
    } on ApiException catch (error) {
      if (mounted) ownerSnack(context, error.message, error: true);
    } catch (_) {
      if (mounted) ownerSnack(context, l10n.errorUnexpected, error: true);
    }
  }

  Future<void> _remove(PaymentReceivingAccount account) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final ok = await ownerConfirm(
      context,
      title: l10n.ownerReceivingAccountRemoveTitle,
      message: l10n.ownerReceivingAccountRemoveBody,
      confirmLabel: l10n.ownerDelete,
      cancelLabel: l10n.commonCancel,
    );
    if (!ok || !mounted) return;
    try {
      await ref.read(ownerApiProvider).removeReceivingAccount(businessId, account.id);
      ref.read(ownerPaymentsRefreshProvider.notifier).state++;
      ref.invalidate(ownerReceivingAccountsProvider(businessId));
      if (mounted) ownerSnack(context, l10n.ownerReceivingAccountRemoved);
    } on ApiException catch (error) {
      if (mounted) ownerSnack(context, error.message, error: true);
    } catch (_) {
      if (mounted) ownerSnack(context, l10n.errorUnexpected, error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    final registry = ref.watch(paymentProviderRegistryProvider);
    final async = businessId == null
        ? const AsyncValue<List<PaymentReceivingAccount>>.data([])
        : ref.watch(ownerReceivingAccountsProvider(businessId));
    String providerName(String id) => registry.parserById(id)?.info.name ?? id.toUpperCase();

    return Scaffold(
      appBar: AppBar(title: Text(l10n.ownerReceivingAccounts)),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 4),
            child: Text(
              l10n.ownerReceivingAccountsHint,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
              ),
            ),
          ),
          SizedBox(
            height: 46,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
              children: [
                for (final entry in <(String?, String)>[
                  ('telebirr', 'Telebirr'),
                  ('ebirr', 'EBirr'),
                  ('coopay', 'COOPay'),
                  (null, l10n.ownerAll),
                ])
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: Text(entry.$2),
                      selected: _providerFilter == entry.$1,
                      onSelected: (_) => setState(() => _providerFilter = entry.$1),
                    ),
                  ),
              ],
            ),
          ),
          Expanded(
            child: async.when(
              loading: () => const Padding(
                padding: EdgeInsets.symmetric(vertical: 24),
                child: LinearProgressIndicator(),
              ),
              error: (_, _) => OwnerCard(
                child: Text(
                  l10n.errorUnexpected,
                  style: theme.textTheme.bodySmall?.copyWith(color: AppPalette.danger),
                ),
              ),
              data: (all) {
                final accounts = _providerFilter == null
                    ? all
                    : all.where((account) => account.providerId == _providerFilter).toList();
                return ListView(
                  padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
                  children: [
                    if (accounts.isEmpty)
                      OwnerCard(
                        child: Text(
                          l10n.ownerReceivingAccountEmpty,
                          style: theme.textTheme.bodyMedium?.copyWith(
                            color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                          ),
                        ),
                      )
                    else
                      ...accounts.map(
                        (account) => Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: OwnerCard(
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        providerName(account.providerId),
                                        style: theme.textTheme.titleSmall
                                            ?.copyWith(fontWeight: FontWeight.w800),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        '${account.receiverName} - ${account.accountMasked}'
                                        '${account.active ? '' : ' - ${l10n.ownerReceivingAccountInactive}'}',
                                        style: theme.textTheme.bodySmall?.copyWith(
                                          color:
                                              theme.colorScheme.onSurface.withValues(alpha: 0.6),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                Switch(
                                  value: account.active,
                                  onChanged: (value) => _toggleActive(account, value),
                                ),
                                IconButton(
                                  tooltip: l10n.ownerDelete,
                                  onPressed: () => _remove(account),
                                  icon: const Icon(Icons.delete_outline_rounded, size: 20),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    const SizedBox(height: 8),
                    FilledButton.icon(
                      onPressed: _add,
                      icon: const Icon(Icons.add_rounded, size: 18),
                      label: Text(l10n.ownerReceivingAccountAdd),
                    ),
                  ],
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}
