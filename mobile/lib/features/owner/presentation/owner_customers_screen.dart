import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_design.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_providers.dart';
import '../data/owner_api.dart';
import '../domain/owner_models.dart';
import 'widgets/owner_widgets.dart';

class OwnerCustomersScreen extends ConsumerStatefulWidget {
  const OwnerCustomersScreen({super.key});

  @override
  ConsumerState<OwnerCustomersScreen> createState() => _OwnerCustomersScreenState();
}

class _OwnerCustomersScreenState extends ConsumerState<OwnerCustomersScreen> {
  final _search = TextEditingController();
  Timer? _debounce;
  OwnerCustomerQuery _query = const OwnerCustomerQuery();

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  void _showFilters() {
    final l10n = AppLocalizations.of(context);
    showModalBottomSheet<void>(
      context: context,
      builder: (sheetContext) => StatefulBuilder(
        builder: (sheetContext, setSheetState) {
          Widget chip(String label, bool selected, VoidCallback onTap) => ChoiceChip(
                label: Text(label),
                selected: selected,
                onSelected: (_) => onTap(),
              );
          return SafeArea(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(l10n.ownerFilterStatus,
                      style: Theme.of(sheetContext).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      chip(l10n.ownerAll, _query.status == null, () {
                        setState(() => _query = OwnerCustomerQuery(
                              search: _query.search,
                              claimed: _query.claimed,
                              sort: _query.sort,
                            ));
                        setSheetState(() {});
                      }),
                      chip(l10n.ownerStatusActive, _query.status == 'ACTIVE', () {
                        setState(() => _query = OwnerCustomerQuery(
                              search: _query.search,
                              status: 'ACTIVE',
                              claimed: _query.claimed,
                              sort: _query.sort,
                            ));
                        setSheetState(() {});
                      }),
                      chip(l10n.ownerLocked, _query.status == 'LOCKED', () {
                        setState(() => _query = OwnerCustomerQuery(
                              search: _query.search,
                              status: 'LOCKED',
                              claimed: _query.claimed,
                              sort: _query.sort,
                            ));
                        setSheetState(() {});
                      }),
                    ],
                  ),
                  const SizedBox(height: 14),
                  Text(l10n.ownerFilterClaimed,
                      style: Theme.of(sheetContext).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      chip(l10n.ownerAll, _query.claimed == null, () {
                        setState(() => _query = OwnerCustomerQuery(
                              search: _query.search,
                              status: _query.status,
                              sort: _query.sort,
                            ));
                        setSheetState(() {});
                      }),
                      chip(l10n.ownerClaimed, _query.claimed == 'CLAIMED', () {
                        setState(() => _query = OwnerCustomerQuery(
                              search: _query.search,
                              status: _query.status,
                              claimed: 'CLAIMED',
                              sort: _query.sort,
                            ));
                        setSheetState(() {});
                      }),
                      chip(l10n.ownerUnclaimed, _query.claimed == 'UNCLAIMED', () {
                        setState(() => _query = OwnerCustomerQuery(
                              search: _query.search,
                              status: _query.status,
                              claimed: 'UNCLAIMED',
                              sort: _query.sort,
                            ));
                        setSheetState(() {});
                      }),
                    ],
                  ),
                  const SizedBox(height: 14),
                  Text(l10n.discoverSortBy,
                      style: Theme.of(sheetContext).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      chip(l10n.ownerSortNewest, _query.sort == 'newest', () {
                        setState(() => _query = OwnerCustomerQuery(
                              search: _query.search,
                              status: _query.status,
                              claimed: _query.claimed,
                              sort: 'newest',
                            ));
                        setSheetState(() {});
                      }),
                      chip(l10n.ownerSortHighBalance, _query.sort == 'highest_balance', () {
                        setState(() => _query = OwnerCustomerQuery(
                              search: _query.search,
                              status: _query.status,
                              claimed: _query.claimed,
                              sort: 'highest_balance',
                            ));
                        setSheetState(() {});
                      }),
                      chip(l10n.ownerSortLowBalance, _query.sort == 'lowest_balance', () {
                        setState(() => _query = OwnerCustomerQuery(
                              search: _query.search,
                              status: _query.status,
                              claimed: _query.claimed,
                              sort: 'lowest_balance',
                            ));
                        setSheetState(() {});
                      }),
                      chip(l10n.ownerSortName, _query.sort == 'name_asc', () {
                        setState(() => _query = OwnerCustomerQuery(
                              search: _query.search,
                              status: _query.status,
                              claimed: _query.claimed,
                              sort: 'name_asc',
                            ));
                        setSheetState(() {});
                      }),
                    ],
                  ),
                  const SizedBox(height: 16),
                  FilledButton(
                    onPressed: () => Navigator.of(sheetContext).pop(),
                    child: Text(l10n.commonContinue),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Future<void> _addCustomer() async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final phone = TextEditingController();
    final name = TextEditingController();
    var language = 'EN';
    final submitted = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setDialogState) => AlertDialog(
          title: Text(l10n.ownerAddCustomer),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: phone,
                  keyboardType: TextInputType.phone,
                  autofocus: true,
                  decoration: InputDecoration(labelText: l10n.phoneLabel),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: name,
                  decoration: InputDecoration(labelText: l10n.ownerCardName),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: language,
                  decoration: InputDecoration(labelText: l10n.ownerLanguageField),
                  items: const ['EN', 'AM', 'OM', 'SO']
                      .map((code) => DropdownMenuItem(value: code, child: Text(code)))
                      .toList(),
                  onChanged: (value) => setDialogState(() => language = value ?? 'EN'),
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
              child: Text(l10n.ownerAdd),
            ),
          ],
        ),
      ),
    );
    final phoneValue = phone.text.trim();
    final nameValue = name.text.trim();
    phone.dispose();
    name.dispose();
    if (submitted != true || !mounted || phoneValue.isEmpty) return;
    try {
      await ref.read(ownerApiProvider).addCustomer(businessId, {
        'phone': phoneValue,
        if (nameValue.isNotEmpty) 'fullName': nameValue,
        'language': language,
      });
      if (mounted) {
        ownerSnack(context, l10n.ownerCustomerAdded);
        ref.read(ownerRefreshProvider.notifier).state++;
      }
    } on ApiException catch (error) {
      if (mounted) ownerSnack(context, error.message, error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    final async = businessId == null
        ? null
        : ref.watch(ownerCustomersProvider((businessId: businessId, query: _query)));

    return Scaffold(
      floatingActionButton: businessId == null
          ? null
          : FloatingActionButton.extended(
              onPressed: _addCustomer,
              icon: const Icon(Icons.person_add_alt_1_rounded),
              label: Text(l10n.ownerAddCustomer),
            ),
      body: Column(
        children: [
          const OwnerTopBar(),
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 10),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _search,
                    onChanged: (value) {
                      _debounce?.cancel();
                      _debounce = Timer(const Duration(milliseconds: 400), () {
                        setState(() => _query = OwnerCustomerQuery(
                              search: value.trim(),
                              status: _query.status,
                              claimed: _query.claimed,
                              sort: _query.sort,
                            ));
                      });
                    },
                    decoration: InputDecoration(
                      hintText: l10n.ownerSearchCustomerHint,
                      prefixIcon: const Icon(Icons.search_rounded, size: 20),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                IconButton.filledTonal(
                  tooltip: l10n.ownerFilterStatus,
                  onPressed: _showFilters,
                  icon: const Icon(Icons.tune_rounded),
                ),
              ],
            ),
          ),
          Expanded(
            child: businessId == null
                ? OwnerEmptyState(icon: Icons.storefront_outlined, title: l10n.ownerNoBusiness, body: l10n.ownerNoBusinessBody)
                : OwnerAsync<OwnerCustomerPage>(
                    value: async!,
                    onRetry: () => ref.read(ownerRefreshProvider.notifier).state++,
                    builder: (context, data) => RefreshIndicator(
                      onRefresh: () async {
                        ref.read(ownerRefreshProvider.notifier).state++;
                        try {
                          await ref.read(
                            ownerCustomersProvider((businessId: businessId, query: _query)).future,
                          );
                        } catch (_) {}
                      },
                      child: ListView(
                        padding: const EdgeInsets.fromLTRB(20, 4, 20, 96),
                        children: [
                          _AnalyticsStrip(analytics: data.analytics),
                          const SizedBox(height: 14),
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  '${l10n.ownerCustomersTitle} · ${data.page.data.length}',
                                  style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 8),
                          if (data.page.data.isEmpty)
                            Padding(
                              padding: const EdgeInsets.only(top: 40),
                              child: OwnerEmptyState(
                                icon: Icons.people_outline_rounded,
                                title: l10n.ownerNoCustomers,
                                body: l10n.ownerNoCustomersBody,
                              ),
                            )
                          else
                            ...data.page.data.map(
                              (customer) => Padding(
                                padding: const EdgeInsets.only(bottom: 10),
                                child: _CustomerTile(customer: customer),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
          ),
        ],
      ),
    );
  }
}

class _AnalyticsStrip extends StatelessWidget {
  const _AnalyticsStrip({required this.analytics});

  final CustomerAnalytics analytics;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return OwnerCard(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.insights_rounded, size: 18, color: AppPalette.primary),
              const SizedBox(width: 6),
              Text(
                l10n.ownerAnalyticsTitle,
                style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 16,
            runSpacing: 8,
            children: [
              _MiniMetric(label: l10n.ownerNewLast7, value: '${analytics.newLast7Days}'),
              _MiniMetric(label: l10n.ownerNewLast30, value: '${analytics.newLast30Days}'),
              _MiniMetric(label: l10n.ownerTotalCoins, value: OwnerFormat.intNumber(analytics.totalCoins)),
              _MiniMetric(label: l10n.ownerAvgBalance, value: analytics.avgBalance.toStringAsFixed(1)),
              _MiniMetric(label: l10n.ownerUnclaimed, value: '${analytics.unclaimedCustomers}'),
              _MiniMetric(label: l10n.ownerWalletLocked, value: '${analytics.lockedWallets}'),
            ],
          ),
        ],
      ),
    );
  }
}

class _MiniMetric extends StatelessWidget {
  const _MiniMetric({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(value, style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800)),
        Text(
          label,
          style: theme.textTheme.labelSmall?.copyWith(
            color: theme.colorScheme.onSurface.withValues(alpha: 0.58),
          ),
        ),
      ],
    );
  }
}

class _CustomerTile extends StatelessWidget {
  const _CustomerTile({required this.customer});

  final OwnerCustomer customer;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return OwnerCard(
      onTap: () => context.push('/owner/customers/${customer.id}', extra: customer),
      padding: const EdgeInsets.all(14),
      child: Row(
        children: [
          Container(
            width: 42,
            height: 42,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: AppPalette.lavender.withValues(
                alpha: theme.brightness == Brightness.dark ? 0.16 : 1,
              ),
              shape: BoxShape.circle,
            ),
            child: Text(
              customer.displayName.isEmpty ? '?' : customer.displayName[0].toUpperCase(),
              style: theme.textTheme.titleMedium?.copyWith(
                color: theme.colorScheme.primary,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  customer.displayName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 2),
                Text(
                  '${OwnerFormat.phone(customer.phone)}${customer.customerCode != null ? ' · ${customer.customerCode}' : ''}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.58),
                  ),
                ),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  children: [
                    OwnerBadge(
                      customer.claimed ? l10n.ownerAppInstalled : l10n.ownerAppNotInstalled,
                      color: customer.claimed ? AppPalette.success : AppPalette.warning,
                    ),
                    OwnerBadge(
                      customer.wallet.activated ? l10n.ownerStatusActive : l10n.ownerWalletLocked,
                      color: customer.wallet.activated ? AppPalette.success : AppPalette.warning,
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                OwnerFormat.intNumber(customer.balance),
                style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
              ),
              Text(
                l10n.commonCoins,
                style: theme.textTheme.labelSmall?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.5),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
