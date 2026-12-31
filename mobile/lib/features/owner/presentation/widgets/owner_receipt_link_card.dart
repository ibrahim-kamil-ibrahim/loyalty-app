import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../../core/theme/app_design.dart';
import '../../../../l10n/generated/app_localizations.dart';
import '../../domain/receipt_link_policy.dart';
import 'owner_widgets.dart';

typedef ReceiptLinkOpener = Future<bool> Function(Uri uri);

Future<bool> openReceiptLinkExternally(Uri uri) =>
    launchUrl(uri, mode: LaunchMode.externalApplication);

/// Shows the receipt link stored with a payment. The link is only opened after
/// an explicit tap on "Open receipt", in the phone's external browser, and only
/// when [ReceiptLinkPolicy] accepts the exact HTTPS host and port.
class OwnerReceiptLinkCard extends StatelessWidget {
  const OwnerReceiptLinkCard({
    super.key,
    required this.receiptUrl,
    this.openUrl,
  });

  final String receiptUrl;
  final ReceiptLinkOpener? openUrl;

  Future<void> _open(BuildContext context, ReceiptLinkInspection inspection) async {
    final uri = inspection.uri;
    if (!inspection.canOpen || uri == null) return;
    final l10n = AppLocalizations.of(context);
    try {
      final opened = await (openUrl ?? openReceiptLinkExternally)(uri);
      if (!opened && context.mounted) {
        ownerSnack(context, l10n.ownerReceiptOpenFailed, error: true);
      }
    } catch (_) {
      if (context.mounted) {
        ownerSnack(context, l10n.ownerReceiptOpenFailed, error: true);
      }
    }
  }

  TextSpan _urlSpan(
    BuildContext context,
    ReceiptLinkInspection inspection,
    ThemeData theme,
  ) {
    final raw = inspection.rawUrl;
    if (!inspection.hasDomainRange) return TextSpan(text: raw);
    final highlight = TextStyle(
      fontWeight: FontWeight.w800,
      color: inspection.canOpen ? theme.colorScheme.primary : AppPalette.warning,
    );
    return TextSpan(
      children: [
        TextSpan(text: raw.substring(0, inspection.domainStart!)),
        TextSpan(
          text: raw.substring(inspection.domainStart!, inspection.domainEnd!),
          style: highlight,
        ),
        TextSpan(text: raw.substring(inspection.domainEnd!)),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final inspection = ReceiptLinkPolicy.inspect(receiptUrl);
    if (!inspection.hasLink) return const SizedBox.shrink();

    return OwnerCard(
      color: inspection.canOpen ? null : AppPalette.warning.withValues(alpha: 0.06),
      borderColor: inspection.canOpen ? null : AppPalette.warning.withValues(alpha: 0.4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.receipt_long_outlined, size: 18, color: theme.colorScheme.primary),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  l10n.ownerReceiptLinkTitle,
                  style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Text.rich(
            _urlSpan(context, inspection, theme),
            key: const ValueKey('owner-receipt-link-url'),
            style: theme.textTheme.bodyMedium?.copyWith(height: 1.35),
          ),
          const SizedBox(height: 6),
          Text(
            l10n.ownerReceiptLinkHint,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
            ),
          ),
          if (!inspection.canOpen) ...[
            const SizedBox(height: 10),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: AppPalette.warning.withValues(alpha: 0.1),
                borderRadius: BorderRadius.circular(AppRadius.md),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Icon(Icons.warning_amber_rounded,
                      size: 18, color: AppPalette.warning),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      l10n.ownerReceiptLinkUnsafe,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: AppPalette.warning,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 10),
          FilledButton.icon(
            key: const ValueKey('owner-receipt-open-button'),
            onPressed: inspection.canOpen ? () => _open(context, inspection) : null,
            icon: const Icon(Icons.open_in_new_rounded, size: 18),
            label: Text(l10n.ownerReceiptOpenButton),
          ),
        ],
      ),
    );
  }
}
