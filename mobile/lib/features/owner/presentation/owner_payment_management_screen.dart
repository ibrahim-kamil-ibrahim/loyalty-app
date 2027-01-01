import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../l10n/generated/app_localizations.dart';
import 'widgets/owner_widgets.dart';

/// Dedicated owner payment navigation grouped by provider and evidence.
class OwnerPaymentManagementScreen extends ConsumerWidget {
  const OwnerPaymentManagementScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final items = <(IconData, String, String, String)>[
      (
        Icons.account_balance_wallet_outlined,
        l10n.ownerEbirrPayments,
        l10n.ownerPaymentInbox,
        '/owner/payments?provider=ebirr',
      ),
      (
        Icons.phone_android_outlined,
        l10n.ownerTelebirrPayments,
        l10n.ownerPaymentInbox,
        '/owner/payments?provider=telebirr',
      ),
      (
        Icons.photo_library_outlined,
        l10n.ownerPaymentEvidence,
        l10n.ownerPaymentEvidenceHint,
        '/owner/payment-evidence',
      ),
      (
        Icons.confirmation_number_outlined,
        l10n.ownerFsNoRegistryTitle,
        l10n.ownerFsNoRegistryHint,
        '/owner/fs-orders',
      ),
      (
        Icons.account_balance_outlined,
        l10n.ownerReceivingAccounts,
        l10n.ownerReceivingAccountsHint,
        '/owner/receiving-accounts',
      ),
      (
        Icons.tune_rounded,
        l10n.ownerPaymentSettings,
        l10n.ownerPaymentMonitoring,
        '/owner/payment-settings',
      ),
    ];

    return Scaffold(
      appBar: AppBar(title: Text(l10n.ownerPaymentManagement)),
      body: ListView.separated(
        padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
        itemCount: items.length,
        separatorBuilder: (_, _) => const SizedBox(height: 10),
        itemBuilder: (context, index) {
          final item = items[index];
          return OwnerCard(
            padding: const EdgeInsets.all(4),
            child: ListTile(
              leading: Icon(item.$1),
              title: Text(item.$2, style: const TextStyle(fontWeight: FontWeight.w700)),
              subtitle: Text(item.$3, maxLines: 2, overflow: TextOverflow.ellipsis),
              trailing: const Icon(Icons.chevron_right_rounded),
              onTap: () => item.$4.startsWith('/owner/payments')
                  ? context.go(item.$4)
                  : context.push(item.$4),
            ),
          );
        },
      ),
    );
  }
}
