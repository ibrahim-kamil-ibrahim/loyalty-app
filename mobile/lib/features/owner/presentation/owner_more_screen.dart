import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../l10n/generated/app_localizations.dart';
import 'widgets/owner_widgets.dart';

class OwnerMoreScreen extends ConsumerWidget {
  const OwnerMoreScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final items = <(IconData, String, String)>[
      (Icons.badge_outlined, l10n.ownerStaff, '/owner/staff'),
      (Icons.tune_rounded, l10n.ownerCoinRulesTitle, '/owner/coin-rules'),
      (Icons.design_services_outlined, l10n.ownerServicesTitle, '/owner/services'),
      (Icons.campaign_outlined, l10n.ownerCampaignsTitle, '/owner/campaigns'),
      (Icons.credit_card_rounded, l10n.ownerCardsTitle, '/owner/cards'),
      (Icons.receipt_long_outlined, l10n.ownerTransactionsTitle, '/owner/transactions'),
      (Icons.account_balance_wallet_outlined, l10n.ownerIncomeExpenseTitle, '/owner/income-expense'),
      (Icons.storefront_outlined, l10n.ownerBusinessProfileTitle, '/owner/business-profile'),
      (Icons.workspace_premium_outlined, l10n.ownerSubscriptionTitle, '/owner/subscription'),
      (Icons.dashboard_customize_outlined, l10n.ownerPaymentManagement, '/owner/payment-management'),
      (Icons.confirmation_number_outlined, l10n.ownerFsNoRegistryTitle, '/owner/fs-orders'),
      (Icons.auto_awesome_rounded, l10n.ownerPaymentSettings, '/owner/payment-settings'),
      (Icons.notifications_none_rounded, l10n.ownerNotificationsTitle, '/owner/notifications'),
      (Icons.settings_outlined, l10n.ownerSettingsTitle, '/owner/settings'),
    ];

    return Scaffold(
      body: Column(
        children: [
          OwnerTopBar(title: l10n.ownerMoreTitle, showBusiness: false),
          Expanded(
            child: ListView.separated(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 32),
              itemCount: items.length,
              separatorBuilder: (_, _) => const SizedBox(height: 8),
              itemBuilder: (context, index) {
                final item = items[index];
                return OwnerActionTile(
                  icon: item.$1,
                  title: item.$2,
                  onTap: () => context.push(item.$3),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}
