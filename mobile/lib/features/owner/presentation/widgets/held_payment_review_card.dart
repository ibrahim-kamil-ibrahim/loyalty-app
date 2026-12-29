import 'package:flutter/material.dart';

import '../../../../core/theme/app_design.dart';
import '../../../../l10n/generated/app_localizations.dart';
import '../../domain/payment_models.dart';
import 'owner_widgets.dart';

/// Side-by-side comparison of a held SMS and a similar scanned/manual payment.
///
/// "Same payment" only links the records and never awards coins twice.
/// "Separate payment" requires backend-confirmed separate-payment processing.
class HeldPaymentReviewCard extends StatelessWidget {
  const HeldPaymentReviewCard({
    super.key,
    required this.payment,
    required this.candidate,
    this.busy = false,
    this.onSamePayment,
    this.onSeparatePayment,
  });

  final PaymentItem payment;
  final PaymentCandidate candidate;
  final bool busy;
  final VoidCallback? onSamePayment;
  final VoidCallback? onSeparatePayment;

  String _heldCustomer(AppLocalizations l10n) {
    final parts = <String>[
      if (payment.customerName != null && payment.customerName!.trim().isNotEmpty)
        payment.customerName!.trim(),
      if (payment.customerPhone != null && payment.customerPhone!.trim().isNotEmpty)
        OwnerFormat.phone(payment.customerPhone),
      if (payment.customerCode != null && payment.customerCode!.trim().isNotEmpty)
        payment.customerCode!.trim(),
    ];
    return parts.isEmpty ? l10n.ownerUnknownCustomer : parts.join('\n');
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final divider = theme.colorScheme.outline.withValues(alpha: 0.25);

    Widget cell(String text, {bool header = false}) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 7, horizontal: 4),
          child: Text(
            text,
            style: header
                ? theme.textTheme.labelMedium?.copyWith(fontWeight: FontWeight.w800)
                : theme.textTheme.bodySmall?.copyWith(height: 1.3),
          ),
        );

    TableRow row(
      String label,
      String held,
      String other, {
      bool header = false,
    }) =>
        TableRow(
          children: [
            cell(label, header: header),
            cell(held, header: header),
            cell(other, header: header),
          ],
        );

    return OwnerCard(
      color: AppPalette.warning.withValues(alpha: 0.05),
      borderColor: AppPalette.warning.withValues(alpha: 0.35),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            l10n.reviewHeldTitle,
            style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 4),
          Text(
            l10n.reviewHeldHint,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
            ),
          ),
          const SizedBox(height: 10),
          Table(
            columnWidths: const {
              0: FlexColumnWidth(0.8),
              1: FlexColumnWidth(1.4),
              2: FlexColumnWidth(1.4),
            },
            defaultVerticalAlignment: TableCellVerticalAlignment.top,
            border: TableBorder(horizontalInside: BorderSide(color: divider)),
            children: [
              row(
                '',
                l10n.reviewThisPayment,
                l10n.reviewScannedPayment,
                header: true,
              ),
              row(
                l10n.ownerPaymentAmount,
                OwnerFormat.etb(payment.amountEtb),
                OwnerFormat.etb(candidate.amountEtb),
              ),
              row(
                l10n.ownerTransactionRef,
                payment.transactionRef ?? l10n.scanNoReference,
                candidate.transactionRef ?? l10n.scanNoReference,
              ),
              row(
                l10n.scanTimeLabel,
                OwnerFormat.dateTime(payment.transactionAt),
                OwnerFormat.dateTime(candidate.transactionAt),
              ),
              row(
                l10n.ownerCustomerInfo,
                _heldCustomer(l10n),
                candidate.customerName ?? l10n.ownerUnknownCustomer,
              ),
            ],
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              OutlinedButton.icon(
                onPressed: busy ? null : onSamePayment,
                icon: const Icon(Icons.link_rounded, size: 18),
                label: Text(l10n.reviewSamePayment),
              ),
              FilledButton.icon(
                onPressed: busy ? null : onSeparatePayment,
                icon: const Icon(Icons.call_split_rounded, size: 18),
                label: Text(l10n.reviewSeparatePayment),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
