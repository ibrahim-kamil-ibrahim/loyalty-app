import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/app_design.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_providers.dart';
import '../data/owner_api.dart';
import '../domain/owner_models.dart';
import 'widgets/owner_widgets.dart';

class OwnerReportsScreen extends ConsumerStatefulWidget {
  const OwnerReportsScreen({super.key});

  @override
  ConsumerState<OwnerReportsScreen> createState() => _OwnerReportsScreenState();
}

class _OwnerReportsScreenState extends ConsumerState<OwnerReportsScreen> {
  String _period = 'daily';
  late DateTime _from;
  late DateTime _to;
  bool _exporting = false;

  @override
  void initState() {
    super.initState();
    _setRange('daily');
  }

  void _setRange(String period) {
    _to = DateTime.now().toUtc();
    _from = _to.subtract(Duration(days: period == 'daily' ? 30 : period == 'weekly' ? 90 : 180));
  }

  void _selectPeriod(String period) {
    if (period == _period) return;
    setState(() {
      _period = period;
      _setRange(period);
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    final paymentSummary = ref.watch(ownerPaymentSummaryProvider);
    final now = _to;
    final from = _from;
    final reportAsync = businessId == null
        ? null
        : ref.watch(ownerReportProvider((
            businessId: businessId,
            period: _period,
            from: from,
            to: now,
          )));

    Future<void> exportCsv() async {
      if (businessId == null || _exporting) return;
      setState(() => _exporting = true);
      try {
        final csv = await ref
            .read(ownerApiProvider)
            .reportCsv(businessId, period: _period, from: from, to: now);
        if (context.mounted) {
          await copyToClipboard(context, csv, l10n.ownerReportCsv);
        }
      } catch (_) {
        if (context.mounted) ownerSnack(context, l10n.errorUnexpected, error: true);
      } finally {
        if (mounted) setState(() => _exporting = false);
      }
    }

    return Scaffold(
      body: Column(
        children: [
          OwnerTopBar(
            title: l10n.ownerReportsTitle,
            showBusiness: false,
            actions: [
              IconButton(
                tooltip: l10n.ownerReportCsv,
                onPressed: _exporting ? null : exportCsv,
                icon: const Icon(Icons.download_outlined),
              ),
            ],
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
            child: Row(
              children: [
                for (final option in [
                  ('daily', l10n.ownerPeriodDaily),
                  ('weekly', l10n.ownerPeriodWeekly),
                  ('monthly', l10n.ownerPeriodMonthly),
                ])
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: ChoiceChip(
                        label: SizedBox(
                          width: double.infinity,
                          child: Text(option.$2, textAlign: TextAlign.center),
                        ),
                        selected: _period == option.$1,
                        onSelected: (_) => _selectPeriod(option.$1),
                      ),
                    ),
                  ),
              ],
            ),
          ),
          Expanded(
            child: businessId == null
                ? OwnerEmptyState(
                    icon: Icons.storefront_outlined,
                    title: l10n.ownerNoBusiness,
                    body: l10n.ownerNoBusinessBody,
                  )
                : OwnerAsync<OwnerReport>(
                    value: reportAsync!,
                    onRetry: () => ref.read(ownerRefreshProvider.notifier).state++,
                    builder: (context, report) => RefreshIndicator(
                      onRefresh: () async {
                        ref.read(ownerRefreshProvider.notifier).state++;
                        try {
                          await ref.read(ownerReportProvider((
                            businessId: businessId,
                            period: _period,
                            from: from,
                            to: now,
                          )).future);
                        } catch (_) {}
                      },
                      child: ListView(
                        padding: const EdgeInsets.fromLTRB(20, 4, 20, 32),
                        children: [
                          OwnerStatGrid(
                            items: [
                              StatTileData(
                                label: l10n.ownerReportIssued,
                                value: OwnerFormat.intNumber(report.coinsIssued),
                                icon: Icons.add_circle_outline_rounded,
                                color: AppPalette.success,
                              ),
                              StatTileData(
                                label: l10n.ownerReportRedeemed,
                                value: OwnerFormat.intNumber(report.coinsRedeemed),
                                icon: Icons.redeem_outlined,
                                color: AppPalette.info,
                              ),
                              StatTileData(
                                label: l10n.ownerRevenueInfluenced,
                                value: OwnerFormat.etb(report.amountEtb),
                                icon: Icons.trending_up_rounded,
                                color: AppPalette.warning,
                              ),
                              StatTileData(
                                label: l10n.ownerReportActive,
                                value: OwnerFormat.intNumber(report.activeCustomers),
                                icon: Icons.people_outline_rounded,
                              ),
                            ],
                          ),
                          const SizedBox(height: 14),
                          OwnerCard(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  l10n.ownerCoinsChart,
                                  style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                                ),
                                const SizedBox(height: 10),
                                OwnerBarChart(
                                  points: report.buckets
                                      .map((b) => OwnerBarPoint(
                                            OwnerFormat.shortDate(DateTime.tryParse(b.bucket)),
                                            b.coinsIssued,
                                            b.coinsRedeemed,
                                          ))
                                      .toList(),
                                  primaryLabel: l10n.ownerReportIssued,
                                  secondaryLabel: l10n.ownerReportRedeemed,
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 14),
                          OwnerCard(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  l10n.ownerCustomerChart,
                                  style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                                ),
                                const SizedBox(height: 10),
                                OwnerBarChart(
                                  points: report.buckets
                                      .map((b) => OwnerBarPoint(
                                            OwnerFormat.shortDate(DateTime.tryParse(b.bucket)),
                                            b.activeCustomers,
                                          ))
                                      .toList(),
                                  primaryLabel: l10n.ownerReportActive,
                                  secondaryLabel: l10n.ownerReportIssued,
                                  height: 120,
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 14),
                          OwnerSectionTitle(l10n.ownerReportBuckets),
                          if (report.buckets.isEmpty)
                            OwnerCard(child: Text(l10n.ownerReportNoData))
                          else
                            OwnerCard(
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                              child: Column(
                                children: [
                                  for (final bucket in report.buckets.reversed.take(14))
                                    Padding(
                                      padding: const EdgeInsets.symmetric(vertical: 7),
                                      child: Row(
                                        children: [
                                          Expanded(
                                            child: Text(
                                              bucket.bucket,
                                              style: theme.textTheme.bodySmall?.copyWith(
                                                fontWeight: FontWeight.w600,
                                              ),
                                            ),
                                          ),
                                          Text(
                                            '+${bucket.coinsIssued}',
                                            style: theme.textTheme.labelMedium?.copyWith(
                                              color: AppPalette.success,
                                              fontWeight: FontWeight.w800,
                                            ),
                                          ),
                                          const SizedBox(width: 12),
                                          Text(
                                            '-${bucket.coinsRedeemed}',
                                            style: theme.textTheme.labelMedium?.copyWith(
                                              color: AppPalette.info,
                                              fontWeight: FontWeight.w800,
                                            ),
                                          ),
                                          const SizedBox(width: 12),
                                          SizedBox(
                                            width: 34,
                                            child: Text(
                                              '${bucket.activeCustomers}',
                                              textAlign: TextAlign.right,
                                              style: theme.textTheme.labelMedium,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                ],
                              ),
                            ),
                          const SizedBox(height: 16),
                          OwnerSectionTitle(l10n.ownerReportTop),
                          if (report.topServices.isEmpty)
                            OwnerCard(child: Text(l10n.ownerReportNoData))
                          else
                            OwnerCard(
                              child: Column(
                                children: report.topServices
                                    .map(
                                      (service) => Padding(
                                        padding: const EdgeInsets.symmetric(vertical: 6),
                                        child: Row(
                                          children: [
                                            Expanded(
                                              child: Text(
                                                service.name,
                                                style: theme.textTheme.bodyMedium?.copyWith(
                                                  fontWeight: FontWeight.w600,
                                                ),
                                              ),
                                            ),
                                            Text(
                                              '${service.redemptions}x · ${OwnerFormat.coins(service.coins)}',
                                              style: theme.textTheme.labelSmall?.copyWith(
                                                color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                    )
                                    .toList(),
                              ),
                            ),
                          const SizedBox(height: 16),
                          OwnerSectionTitle(l10n.ownerSmartPaymentRewards),
                          paymentSummary.when(
                            data: (summary) => OwnerCard(
                              child: Wrap(
                                spacing: 18,
                                runSpacing: 10,
                                children: [
                                  _ReportMetric(label: l10n.ownerPaymentsToday, value: '${summary.todayDetected}'),
                                  _ReportMetric(label: l10n.ownerVerifiedToday, value: '${summary.todayVerified}'),
                                  _ReportMetric(label: l10n.ownerCoinsAwardedToday, value: '${summary.todayCoinsAwarded}'),
                                  _ReportMetric(label: l10n.ownerPendingReview, value: '${summary.pendingReview}'),
                                ],
                              ),
                            ),
                            loading: () => const OwnerCard(
                              child: Center(child: CircularProgressIndicator(strokeWidth: 2)),
                            ),
                            error: (_, _) => const SizedBox.shrink(),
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

class _ReportMetric extends StatelessWidget {
  const _ReportMetric({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(value, style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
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
