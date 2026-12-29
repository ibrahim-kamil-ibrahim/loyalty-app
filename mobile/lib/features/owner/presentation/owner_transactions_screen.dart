import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_design.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_providers.dart';
import '../data/owner_api.dart';
import '../domain/owner_models.dart';
import 'widgets/owner_widgets.dart';

class OwnerTransactionsScreen extends ConsumerStatefulWidget {
  const OwnerTransactionsScreen({super.key});

  @override
  ConsumerState<OwnerTransactionsScreen> createState() => _OwnerTransactionsScreenState();
}

class _OwnerTransactionsScreenState extends ConsumerState<OwnerTransactionsScreen> {
  String _type = 'ALL';
  DateTime? _from;
  DateTime? _to;
  bool _exporting = false;

  Future<void> _pickDate({required bool from}) async {
    final now = OwnerFormat.addis(DateTime.now().toUtc());
    final picked = await showDatePicker(
      context: context,
      initialDate: OwnerFormat.addis((from ? _from : _to) ?? DateTime.now().toUtc()),
      firstDate: DateTime(now.year - 2),
      lastDate: DateTime(now.year + 1),
    );
    if (picked == null || !mounted) return;
    final utc = DateTime.utc(picked.year, picked.month, picked.day).subtract(const Duration(hours: 3));
    setState(() {
      if (from) {
        _from = utc;
      } else {
        _to = utc.add(const Duration(days: 1)).subtract(const Duration(seconds: 1));
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    final query = OwnerTxQuery(type: _type, from: _from, to: _to);
    final async = businessId == null
        ? null
        : ref.watch(ownerTransactionsProvider((businessId: businessId, query: query)));

    Future<void> exportCsv() async {
      if (businessId == null || _exporting) return;
      setState(() => _exporting = true);
      try {
        final csv = await ref.read(ownerApiProvider).transactionsCsv(
              businessId,
              type: _type,
              from: _from,
              to: _to,
            );
        if (!context.mounted) return;
        await copyToClipboard(context, csv, l10n.ownerCopied);
      } catch (_) {
        if (context.mounted) ownerSnack(context, l10n.errorUnexpected, error: true);
      } finally {
        if (mounted) setState(() => _exporting = false);
      }
    }

    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.ownerTransactionsTitle),
        actions: [
          IconButton(
            tooltip: l10n.ownerTxExport,
            onPressed: _exporting ? null : exportCsv,
            icon: const Icon(Icons.download_outlined),
          ),
        ],
      ),
      body: businessId == null
          ? OwnerEmptyState(icon: Icons.storefront_outlined, title: l10n.ownerNoBusiness)
          : Column(
              children: [
                SizedBox(
                  height: 44,
                  child: ListView(
                    scrollDirection: Axis.horizontal,
                    padding: const EdgeInsets.symmetric(horizontal: 20),
                    children: [
                      for (final option in [
                        ('ALL', l10n.ownerAll),
                        ('EARN', l10n.ownerTxEarn),
                        ('REDEEM', l10n.ownerTxRedeem),
                        ('EXPIRE', l10n.ownerTxExpire),
                        ('ADJUST', l10n.ownerTxAdjust),
                      ])
                        Padding(
                          padding: const EdgeInsets.only(right: 8),
                          child: ChoiceChip(
                            label: Text(option.$2),
                            selected: _type == option.$1,
                            onSelected: (_) => setState(() => _type = option.$1),
                          ),
                        ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 8, 20, 4),
                  child: Row(
                    children: [
                      Expanded(
                        child: OutlinedButton(
                          style: OutlinedButton.styleFrom(minimumSize: const Size(0, 40)),
                          onPressed: () => _pickDate(from: true),
                          child: Text(
                            '${l10n.ownerTxFrom}: ${_from == null ? l10n.ownerAll : OwnerFormat.date(_from)}',
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: OutlinedButton(
                          style: OutlinedButton.styleFrom(minimumSize: const Size(0, 40)),
                          onPressed: () => _pickDate(from: false),
                          child: Text(
                            '${l10n.ownerTxTo}: ${_to == null ? l10n.ownerAll : OwnerFormat.date(_to)}',
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                Expanded(
                  child: OwnerAsync<Paged<TransactionItem>>(
                    value: async!,
                    onRetry: () => ref.read(ownerRefreshProvider.notifier).state++,
                    builder: (context, page) {
                      if (page.data.isEmpty) {
                        return OwnerEmptyState(
                          icon: Icons.receipt_long_outlined,
                          title: l10n.ownerTxEmpty,
                        );
                      }
                      return RefreshIndicator(
                        onRefresh: () async => ref.read(ownerRefreshProvider.notifier).state++,
                        child: ListView.separated(
                          padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
                          itemCount: page.data.length,
                          separatorBuilder: (_, _) => const SizedBox(height: 8),
                          itemBuilder: (context, index) {
                            final tx = page.data[index];
                            final positive = tx.coins >= 0;
                            return OwnerCard(
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                              child: Row(
                                children: [
                                  Container(
                                    width: 36,
                                    height: 36,
                                    decoration: BoxDecoration(
                                      color: (positive ? AppPalette.success : AppPalette.info)
                                          .withValues(alpha: 0.12),
                                      borderRadius: BorderRadius.circular(10),
                                    ),
                                    child: Icon(
                                      positive ? Icons.add_rounded : Icons.remove_rounded,
                                      color: positive ? AppPalette.success : AppPalette.info,
                                      size: 19,
                                    ),
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            OwnerBadge(tx.type),
                                            const SizedBox(width: 6),
                                            if (tx.amountEtb != null)
                                              Text(
                                                OwnerFormat.etb(tx.amountEtb),
                                                style: theme.textTheme.labelSmall?.copyWith(
                                                  color: theme.colorScheme.onSurface
                                                      .withValues(alpha: 0.6),
                                                ),
                                              ),
                                          ],
                                        ),
                                        const SizedBox(height: 3),
                                        Text(
                                          '${OwnerFormat.phone(tx.customerPhone)} · ${OwnerFormat.dateTime(tx.createdAt)}',
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: theme.textTheme.bodySmall?.copyWith(
                                            color: theme.colorScheme.onSurface.withValues(alpha: 0.58),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  Text(
                                    '${positive ? '+' : ''}${tx.coins}',
                                    style: theme.textTheme.titleSmall?.copyWith(
                                      fontWeight: FontWeight.w800,
                                      color: positive ? AppPalette.success : AppPalette.info,
                                    ),
                                  ),
                                ],
                              ),
                            );
                          },
                        ),
                      );
                    },
                  ),
                ),
              ],
            ),
    );
  }
}
