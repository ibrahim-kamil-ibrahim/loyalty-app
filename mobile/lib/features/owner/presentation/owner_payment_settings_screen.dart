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
import '../domain/payment_providers.dart';
import 'widgets/owner_widgets.dart';

class OwnerPaymentSettingsScreen extends ConsumerWidget {
  const OwnerPaymentSettingsScreen({super.key});

  Future<void> _toggleMonitoring(
    BuildContext context,
    WidgetRef ref,
    OwnerPaymentState state,
  ) async {
    final l10n = AppLocalizations.of(context);
    final controller = ref.read(ownerPaymentControllerProvider.notifier);
    if (state.settings.monitoringEnabled) {
      final ok = await ownerConfirm(
        context,
        title: l10n.ownerDisableMonitoring,
        message: l10n.ownerMonitoringExplainBody,
        confirmLabel: l10n.ownerDisableMonitoring,
        cancelLabel: l10n.commonCancel,
      );
      if (ok) await controller.disableMonitoring();
      return;
    }

    final explained = await ownerConfirm(
      context,
      title: l10n.ownerMonitoringExplainTitle,
      message: l10n.ownerMonitoringExplainBody,
      confirmLabel: l10n.ownerEnableMonitoring,
      cancelLabel: l10n.commonCancel,
    );
    if (!explained || !context.mounted) return;
    final enabled = await controller.enableMonitoring();
    if (!context.mounted) return;
    if (!enabled) {
      final permission = ref.read(ownerPaymentControllerProvider).value?.status.permissionStatus;
      ownerSnack(
        context,
        permission == 'unsupported'
            ? l10n.ownerPermissionUnsupported
            : permission == 'permanentlyDenied'
                ? l10n.ownerPaymentPermissionPermanentlyDenied
                : l10n.ownerPaymentPermissionDenied,
        error: true,
      );
    } else {
      ownerSnack(context, l10n.ownerMonitoringActive);
    }
  }

  Future<void> _testParser(
    BuildContext context,
    PaymentSmsParser parser,
  ) async {
    final l10n = AppLocalizations.of(context);
    final sample = _sampleFor(parser.info.id);
    final result = parser.parse(PaymentSms(
      sender: parser.info.senderAliases.first,
      body: sample,
      receivedAt: DateTime.now().toUtc(),
    ));
    final statusLabel = switch (result.status) {
      PaymentParseStatus.parsed =>
        '${l10n.ownerTestParser}: ${l10n.ownerTabVerified} → ${result.payment?.amountEtb} ETB · ${result.payment?.transactionRef ?? '—'}',
      PaymentParseStatus.ignored => '${l10n.ownerTestParser}: ${result.reason}',
      PaymentParseStatus.unrecognized => '${l10n.ownerTestParser}: ${l10n.ownerUnknown} (${result.reason})',
    };
    await showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text('${parser.info.name} · ${parser.info.parserVersion}'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(l10n.ownerTestParserHint),
            const SizedBox(height: 10),
            Text(statusLabel, style: const TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            Text(sample, style: Theme.of(dialogContext).textTheme.bodySmall),
          ],
        ),
        actions: [
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(0, 44)),
            onPressed: () => Navigator.of(dialogContext).pop(),
            child: Text(l10n.commonClose),
          ),
        ],
      ),
    );
  }

  String _sampleFor(String providerId) {
    final label = providerId == 'telebirr' ? 'Telebirr' : providerId.toUpperCase();
    return 'Dear customer, you have received ETB 500.00 from Abebe Kebede (0911223344). '
        'Transaction ID: ${providerId.toUpperCase()}12345678. $label';
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final async = ref.watch(ownerPaymentControllerProvider);
    final registry = ref.watch(paymentProviderRegistryProvider);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    ref.listen<int>(ownerPaymentsRefreshProvider, (_, _) {});

    return Scaffold(
      appBar: AppBar(title: Text(l10n.ownerPaymentSettings)),
      body: OwnerAsync<OwnerPaymentState>(
        value: async,
        onRetry: () => ref.invalidate(ownerPaymentControllerProvider),
        builder: (context, state) {
          final status = state.status;
          final settings = state.settings;
          final controller = ref.read(ownerPaymentControllerProvider.notifier);

          return RefreshIndicator(
            onRefresh: () async {
              await controller.refreshPermissionStatus();
              await controller.drainIncoming();
            },
            child: ListView(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
              children: [
                OwnerCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              l10n.ownerPaymentMonitoring,
                              style: theme.textTheme.titleMedium?.copyWith(
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ),
                          Switch(
                            value: settings.monitoringEnabled && status.hasPermission,
                            onChanged: (_) => _toggleMonitoring(context, ref, state),
                          ),
                        ],
                      ),
                      Text(
                        !status.platformSupported
                            ? l10n.ownerMonitoringUnsupportedShort
                            : settings.monitoringEnabled && status.hasPermission
                                ? l10n.ownerMonitoringActive
                                : status.permissionPermanentlyDenied
                                    ? l10n.ownerPaymentPermissionPermanentlyDenied
                                    : status.permissionStatus == 'denied'
                                        ? l10n.ownerPaymentPermissionDenied
                                        : l10n.ownerMonitoringDisabledHint,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
                        ),
                      ),
                      const SizedBox(height: 12),
                      Wrap(
                        spacing: 8,
                        runSpacing: 6,
                        children: [
                          OwnerBadge(
                            status.platformSupported ? l10n.ownerPermissionStatus : l10n.ownerNotSupported,
                            color: AppPalette.info,
                          ),
                          OwnerBadge(
                            status.permissionStatus == 'granted'
                                ? l10n.ownerPermissionGranted
                                : status.permissionStatus == 'unsupported'
                                    ? l10n.ownerPermissionUnsupported
                                    : status.permissionPermanentlyDenied
                                        ? l10n.ownerPermissionPermanentlyDenied
                                        : l10n.ownerPermissionDenied,
                            color: status.permissionStatus == 'granted'
                                ? AppPalette.success
                                : status.permissionPermanentlyDenied
                                    ? AppPalette.danger
                                    : AppPalette.warning,
                          ),
                          if (status.platformSupported)
                            OwnerBadge(
                              status.batteryOptimized
                                  ? l10n.ownerBatteryOptimized
                                  : l10n.ownerBatteryIgnoring,
                              color: status.batteryOptimized ? AppPalette.warning : AppPalette.success,
                            ),
                        ],
                      ),
                      if (status.permissionPermanentlyDenied) ...[
                        const SizedBox(height: 10),
                        SizedBox(
                          width: double.infinity,
                          child: OutlinedButton.icon(
                            onPressed: controller.openPermissionSettings,
                            icon: const Icon(Icons.settings_outlined, size: 18),
                            label: Text(l10n.ownerPermissionOpenSettings),
                            style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(44)),
                          ),
                        ),
                      ],
                      if (state.pendingUploadCount > 0) ...[
                        const SizedBox(height: 10),
                        Text(
                          '${l10n.ownerPendingUploads}: ${state.pendingUploadCount}',
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: AppPalette.warning,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        Text(
                          l10n.ownerPendingUploadsHint,
                          style: theme.textTheme.labelSmall?.copyWith(
                            color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                          ),
                        ),
                      ],
                      const SizedBox(height: 12),
                      Text(
                        '${l10n.ownerNativeLastSms}: ${status.nativeLastSmsAt == null ? l10n.ownerNeverSynced : OwnerFormat.dateTime(status.nativeLastSmsAt)}',
                        style: theme.textTheme.bodySmall,
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '${l10n.ownerLastDetection}: ${status.lastDetectionAt == null ? l10n.ownerNeverSynced : OwnerFormat.dateTime(status.lastDetectionAt)}',
                        style: theme.textTheme.bodySmall,
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '${l10n.ownerLastSync}: ${status.lastSyncAt == null ? l10n.ownerNeverSynced : OwnerFormat.dateTime(status.lastSyncAt)}',
                        style: theme.textTheme.bodySmall,
                      ),
                      if (state.processing) ...[
                        const SizedBox(height: 10),
                        const LinearProgressIndicator(),
                      ],
                      const SizedBox(height: 12),
                      Row(
                        children: [
                          Expanded(
                            child: OutlinedButton.icon(
                              onPressed: state.processing ? null : () => controller.drainIncoming(),
                              icon: const Icon(Icons.sync_rounded, size: 18),
                              label: Text(l10n.ownerDrainNow),
                              style: OutlinedButton.styleFrom(
                                minimumSize: const Size.fromHeight(44),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                if (status.platformSupported && status.batteryOptimized) ...[
                  const SizedBox(height: 14),
                  OwnerCard(
                    color: AppPalette.warning.withValues(alpha: 0.08),
                    borderColor: AppPalette.warning.withValues(alpha: 0.35),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Icon(Icons.battery_alert_outlined,
                                color: AppPalette.warning, size: 20),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Text(
                                l10n.ownerBatteryWarning,
                                style: theme.textTheme.bodySmall?.copyWith(height: 1.4),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 10),
                        SizedBox(
                          width: double.infinity,
                          child: OutlinedButton.icon(
                            onPressed: () async {
                              await controller.openBatterySettings();
                            },
                            icon: const Icon(Icons.battery_saver_outlined, size: 18),
                            label: Text(l10n.ownerBatteryOpenSettings),
                            style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(44)),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
                const SizedBox(height: 14),
                OwnerCard(
                  color: AppPalette.warning.withValues(alpha: 0.08),
                  borderColor: AppPalette.warning.withValues(alpha: 0.35),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Icon(Icons.shield_outlined, color: AppPalette.warning, size: 20),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          l10n.ownerPaymentNoteSecure,
                          style: theme.textTheme.bodySmall?.copyWith(height: 1.4),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 18),
                OwnerSectionTitle(l10n.ownerProviders),
                ...registry.parsers.map((parser) {
                  final info = parser.info;
                  final enabled = settings.enabledProviderIds.contains(info.id);
                  final lastEvent = state.events
                      .where((e) => e.kind != 'ignored')
                      .cast<OwnerPaymentEvent?>()
                      .firstWhere(
                        (e) => e!.providerName.toLowerCase().contains(
                              info.name.toLowerCase().split(' ').first.toLowerCase(),
                            ),
                        orElse: () => null,
                      );
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: OwnerCard(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                      child: Column(
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      info.name,
                                      style: theme.textTheme.titleSmall?.copyWith(
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      '${info.kind} · ${l10n.ownerParserVersion} ${info.parserVersion}',
                                      style: theme.textTheme.bodySmall?.copyWith(
                                        color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              Switch(
                                value: enabled,
                                onChanged: (value) => controller.setProviderEnabled(info.id, value),
                              ),
                            ],
                          ),
                          Row(
                            children: [
                              OwnerBadge(
                                info.supported ? l10n.ownerProviderSupport : l10n.ownerNotSupported,
                                color: info.supported ? AppPalette.success : AppPalette.danger,
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  '${l10n.ownerLastParse}: ${lastEvent == null ? l10n.ownerNeverSynced : OwnerFormat.dateTime(lastEvent.at)}',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: theme.textTheme.labelSmall?.copyWith(
                                    color: theme.colorScheme.onSurface.withValues(alpha: 0.5),
                                  ),
                                ),
                              ),
                              TextButton(
                                onPressed: () => _testParser(context, parser),
                                child: Text(l10n.ownerTestParser),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  );
                }),
                const SizedBox(height: 10),
                OwnerSectionTitle(l10n.ownerPaymentSettings),
                OwnerCard(
                  child: Column(
                    children: [
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(l10n.ownerAutoProcess),
                        subtitle: Text(l10n.ownerAutoProcessHint),
                        value: settings.autoProcessTrusted,
                        onChanged: (value) => controller.updateSettings(
                          settings.copyWith(autoProcessTrusted: value),
                        ),
                      ),
                      const Divider(),
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(l10n.ownerManualReview),
                        subtitle: Text(l10n.ownerManualReviewHint),
                        value: true,
                        onChanged: null,
                      ),
                      const Divider(),
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(l10n.ownerNotificationPreview),
                        subtitle: Text(l10n.ownerNotificationPreviewHint),
                        value: settings.showNotificationPreview,
                        onChanged: (value) => controller.updateSettings(
                          settings.copyWith(showNotificationPreview: value),
                        ),
                      ),
                    ],
                  ),
                ),
                if (businessId != null) ...[
                  const SizedBox(height: 18),
                  OwnerSectionTitle(l10n.ownerReceivingAccounts),
                  _ReceivingAccountsSection(businessId: businessId),
                  const SizedBox(height: 18),
                  OwnerSectionTitle(l10n.ownerSmsReviewQueue),
                  _SmsReviewQueueSection(businessId: businessId),
                  const SizedBox(height: 18),
                  OwnerSectionTitle(l10n.ownerLearnedPayerNames),
                  _NameMatchLimitCard(businessId: businessId),
                  const SizedBox(height: 8),
                  _PayerAliasesSection(businessId: businessId),
                ],
                const SizedBox(height: 18),
                OwnerSectionTitle(
                  l10n.ownerRecentEvents,
                  actionLabel: state.events.isEmpty ? null : l10n.ownerClearEvents,
                  onAction: state.events.isEmpty ? null : () => controller.clearLocalEvents(),
                ),
                if (state.events.isEmpty)
                  OwnerCard(
                    child: Text(
                      l10n.ownerNoEvents,
                      style: theme.textTheme.bodyMedium?.copyWith(
                        color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                      ),
                    ),
                  )
                else
                  ...state.events.map(
                    (event) => Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: OwnerCard(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                        child: Row(
                          children: [
                            Icon(
                              switch (event.kind) {
                                'rewarded' => Icons.auto_awesome_rounded,
                                'duplicate' => Icons.copy_rounded,
                                'error' => Icons.error_outline_rounded,
                                'unrecognized' => Icons.help_outline_rounded,
                                'ignored' => Icons.block_rounded,
                                _ => Icons.payments_outlined,
                              },
                              size: 18,
                              color: switch (event.kind) {
                                'rewarded' => AppPalette.success,
                                'error' => AppPalette.danger,
                                'duplicate' => AppPalette.info,
                                _ => theme.colorScheme.primary,
                              },
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    '${event.providerName.isEmpty ? l10n.ownerUnknown : event.providerName}'
                                    '${event.amountEtb != null ? ' · ${OwnerFormat.etb(event.amountEtb)}' : ''}',
                                    style: theme.textTheme.bodyMedium?.copyWith(
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                  Text(
                                    '${event.kind}${event.detail != null ? ' · ${event.detail}' : ''}',
                                    style: theme.textTheme.labelSmall?.copyWith(
                                      color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            Text(
                              OwnerFormat.dateTime(event.at),
                              style: theme.textTheme.labelSmall?.copyWith(
                                color: theme.colorScheme.onSurface.withValues(alpha: 0.45),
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
        },
      ),
    );
  }
}

class _SmsReviewQueueSection extends ConsumerWidget {
  const _SmsReviewQueueSection({required this.businessId});

  final String businessId;

  Future<void> _resolve(
    BuildContext context,
    WidgetRef ref,
    SmsReviewItem item,
    String status,
  ) async {
    final l10n = AppLocalizations.of(context);
    try {
      await ref.read(ownerApiProvider).resolveSmsReview(
            businessId,
            item.id,
            status: status,
          );
      ref.read(ownerPaymentsRefreshProvider.notifier).state++;
      ref.invalidate(ownerSmsReviewsProvider(businessId));
      if (context.mounted) {
        ownerSnack(
          context,
          status == 'IGNORED' ? l10n.ownerSmsReviewIgnored : l10n.ownerSmsReviewReviewed,
        );
      }
    } on ApiException catch (error) {
      if (context.mounted) ownerSnack(context, error.message, error: true);
    } catch (_) {
      if (context.mounted) ownerSnack(context, l10n.errorUnexpected, error: true);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final async = ref.watch(ownerSmsReviewsProvider(businessId));

    return async.when(
      loading: () => const Padding(
        padding: EdgeInsets.symmetric(vertical: 8),
        child: LinearProgressIndicator(),
      ),
      error: (_, _) => OwnerCard(
        child: Text(
          l10n.errorUnexpected,
          style: theme.textTheme.bodySmall?.copyWith(color: AppPalette.danger),
        ),
      ),
      data: (items) {
        if (items.isEmpty) {
          return OwnerCard(
            child: Text(
              l10n.ownerSmsReviewEmpty,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
              ),
            ),
          );
        }
        return Column(
          children: items.map((item) {
            final detail = [
              if (item.reason != null) item.reason!,
              if (item.matchedTemplate != null) item.matchedTemplate!,
            ].join(' · ');
            return Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: OwnerCard(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            '${item.senderId} · ${OwnerFormat.dateTime(item.receivedAt)}',
                            style: theme.textTheme.labelMedium?.copyWith(
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                        OwnerBadge(item.classification, color: AppPalette.warning),
                      ],
                    ),
                    if (detail.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        detail,
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                        ),
                      ),
                    ],
                    const SizedBox(height: 6),
                    Text(
                      item.rawSms,
                      maxLines: 3,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.bodySmall,
                    ),
                    const SizedBox(height: 6),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        TextButton(
                          onPressed: () => _resolve(context, ref, item, 'IGNORED'),
                          child: Text(l10n.ownerSmsReviewMarkIgnored),
                        ),
                        const SizedBox(width: 6),
                        FilledButton(
                          style: FilledButton.styleFrom(minimumSize: const Size(0, 38)),
                          onPressed: () => _resolve(context, ref, item, 'REVIEWED'),
                          child: Text(l10n.ownerSmsReviewMarkReviewed),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            );
          }).toList(growable: false),
        );
      },
    );
  }
}

class _ReceivingAccountsSection extends ConsumerWidget {
  const _ReceivingAccountsSection({required this.businessId});

  final String businessId;

  Future<void> _add(BuildContext context, WidgetRef ref) async {
    final l10n = AppLocalizations.of(context);
    final registry = ref.read(paymentProviderRegistryProvider);
    final providers = registry.providers;
    if (providers.isEmpty) return;
    final nameCtrl = TextEditingController();
    final accountCtrl = TextEditingController();
    var providerId = providers.first.id;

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
    if (submitted != true || !context.mounted) return;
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
      if (context.mounted) ownerSnack(context, l10n.ownerReceivingAccountSaved);
    } on ApiException catch (error) {
      if (context.mounted) ownerSnack(context, error.message, error: true);
    } catch (_) {
      if (context.mounted) ownerSnack(context, l10n.errorUnexpected, error: true);
    }
  }

  Future<void> _remove(
    BuildContext context,
    WidgetRef ref,
    PaymentReceivingAccount account,
  ) async {
    final l10n = AppLocalizations.of(context);
    final ok = await ownerConfirm(
      context,
      title: l10n.ownerReceivingAccountRemoveTitle,
      message: l10n.ownerReceivingAccountRemoveBody,
      confirmLabel: l10n.ownerDelete,
      cancelLabel: l10n.commonCancel,
    );
    if (!ok || !context.mounted) return;
    try {
      await ref.read(ownerApiProvider).removeReceivingAccount(businessId, account.id);
      ref.read(ownerPaymentsRefreshProvider.notifier).state++;
      ref.invalidate(ownerReceivingAccountsProvider(businessId));
      if (context.mounted) ownerSnack(context, l10n.ownerReceivingAccountRemoved);
    } on ApiException catch (error) {
      if (context.mounted) ownerSnack(context, error.message, error: true);
    } catch (_) {
      if (context.mounted) ownerSnack(context, l10n.errorUnexpected, error: true);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final registry = ref.watch(paymentProviderRegistryProvider);
    final async = ref.watch(ownerReceivingAccountsProvider(businessId));
    String providerName(String id) => registry.parserById(id)?.info.name ?? id.toUpperCase();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          l10n.ownerReceivingAccountsHint,
          style: theme.textTheme.bodySmall?.copyWith(
            color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
          ),
        ),
        const SizedBox(height: 8),
        async.when(
          data: (accounts) {
            if (accounts.isEmpty) {
              return OwnerCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      l10n.ownerReceivingAccountEmpty,
                      style: theme.textTheme.bodyMedium?.copyWith(
                        color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                      ),
                    ),
                    const SizedBox(height: 8),
                    TextButton.icon(
                      onPressed: () => _add(context, ref),
                      icon: const Icon(Icons.add_rounded, size: 18),
                      label: Text(l10n.ownerReceivingAccountAdd),
                    ),
                  ],
                ),
              );
            }
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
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
                                    color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          IconButton(
                            tooltip: l10n.ownerDelete,
                            onPressed: () => _remove(context, ref, account),
                            icon: const Icon(Icons.delete_outline_rounded, size: 20),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                TextButton.icon(
                  onPressed: () => _add(context, ref),
                  icon: const Icon(Icons.add_rounded, size: 18),
                  label: Text(l10n.ownerReceivingAccountAdd),
                ),
              ],
            );
          },
          loading: () => const Padding(
            padding: EdgeInsets.symmetric(vertical: 8),
            child: LinearProgressIndicator(),
          ),
          error: (_, _) => OwnerCard(
            child: Text(
              l10n.errorUnexpected,
              style: theme.textTheme.bodySmall?.copyWith(color: AppPalette.danger),
            ),
          ),
        ),
      ],
    );
  }
}

class _NameMatchLimitCard extends ConsumerWidget {
  const _NameMatchLimitCard({required this.businessId});

  final String businessId;

  Future<void> _edit(
    BuildContext context,
    WidgetRef ref,
    PaymentNameMatchSettings settings,
  ) async {
    final l10n = AppLocalizations.of(context);
    final value = await ownerPromptText(
      context,
      title: l10n.ownerNameMatchLimit,
      label: l10n.ownerNameMatchLimit,
      initialValue: settings.maxNameMatchAmountEtb,
    );
    if (value == null || !context.mounted) return;
    final trimmed = value.trim();
    if (!RegExp(r'^\d{1,10}(\.\d{1,2})?$').hasMatch(trimmed)) {
      ownerSnack(context, l10n.ownerNameMatchLimitInvalid, error: true);
      return;
    }
    try {
      await ref
          .read(ownerApiProvider)
          .updatePaymentNameMatchSettings(businessId, maxNameMatchAmountEtb: trimmed);
      ref.read(ownerPaymentsRefreshProvider.notifier).state++;
      ref.invalidate(ownerPaymentNameMatchSettingsProvider(businessId));
      if (context.mounted) ownerSnack(context, l10n.ownerNameMatchLimitSaved);
    } on ApiException catch (error) {
      if (context.mounted) ownerSnack(context, error.message, error: true);
    } catch (_) {
      if (context.mounted) ownerSnack(context, l10n.errorUnexpected, error: true);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final async = ref.watch(ownerPaymentNameMatchSettingsProvider(businessId));
    return async.when(
      data: (settings) => OwnerCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    l10n.ownerNameMatchLimit,
                    style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                  ),
                ),
                Text(
                  'ETB ${settings.maxNameMatchAmountEtb}',
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w800,
                    color: theme.colorScheme.primary,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 4),
            Text(
              l10n.ownerNameMatchLimitHint,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
              ),
            ),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton.icon(
                onPressed: () => _edit(context, ref, settings),
                icon: const Icon(Icons.edit_outlined, size: 18),
                label: Text(l10n.ownerEdit),
              ),
            ),
          ],
        ),
      ),
      loading: () => const OwnerCard(child: LinearProgressIndicator()),
      error: (_, _) => OwnerCard(
        child: Text(
          l10n.errorUnexpected,
          style: theme.textTheme.bodySmall?.copyWith(color: AppPalette.danger),
        ),
      ),
    );
  }
}

class _PayerAliasesSection extends ConsumerWidget {
  const _PayerAliasesSection({required this.businessId});

  final String businessId;

  Future<void> _remove(
    BuildContext context,
    WidgetRef ref,
    PaymentPayerAlias alias,
  ) async {
    final l10n = AppLocalizations.of(context);
    final ok = await ownerConfirm(
      context,
      title: l10n.ownerRemoveAlias,
      message: l10n.ownerRemoveAliasPrompt,
      confirmLabel: l10n.ownerRemoveAlias,
      cancelLabel: l10n.commonCancel,
    );
    if (!ok || !context.mounted) return;
    try {
      await ref.read(ownerApiProvider).removePayerAlias(businessId, alias.id);
      ref.read(ownerPaymentsRefreshProvider.notifier).state++;
      ref.invalidate(ownerPayerAliasesProvider(businessId));
      if (context.mounted) ownerSnack(context, l10n.ownerAliasRemoved);
    } on ApiException catch (error) {
      if (context.mounted) ownerSnack(context, error.message, error: true);
    } catch (_) {
      if (context.mounted) ownerSnack(context, l10n.errorUnexpected, error: true);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final async = ref.watch(ownerPayerAliasesProvider(businessId));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          l10n.ownerLearnedPayerNamesHint,
          style: theme.textTheme.bodySmall?.copyWith(
            color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
          ),
        ),
        const SizedBox(height: 8),
        async.when(
          data: (aliases) {
            if (aliases.isEmpty) {
              return OwnerCard(
                child: Text(
                  l10n.ownerNoLearnedPayerNames,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                  ),
                ),
              );
            }
            return Column(
              children: aliases
                  .map(
                    (alias) => Padding(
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
                                    alias.displayName,
                                    style: theme.textTheme.titleSmall?.copyWith(
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    '${alias.providerId.toUpperCase()} - '
                                    '${alias.customerName ?? l10n.ownerPayerAliasAmbiguous}'
                                    '${alias.payerAccountMasked != null ? ' - ${alias.payerAccountMasked}' : ''}',
                                    style: theme.textTheme.bodySmall?.copyWith(
                                      color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            OwnerBadge(
                              alias.isAmbiguous
                                  ? l10n.ownerPayerAliasAmbiguous
                                  : l10n.ownerPayerAliasActive,
                              color: alias.isAmbiguous
                                  ? AppPalette.warning
                                  : AppPalette.success,
                            ),
                            IconButton(
                              tooltip: l10n.ownerRemoveAlias,
                              onPressed: () => _remove(context, ref, alias),
                              icon: const Icon(Icons.delete_outline_rounded, size: 20),
                            ),
                          ],
                        ),
                      ),
                    ),
                  )
                  .toList(growable: false),
            );
          },
          loading: () => const Padding(
            padding: EdgeInsets.symmetric(vertical: 8),
            child: LinearProgressIndicator(),
          ),
          error: (_, _) => OwnerCard(
            child: Text(
              l10n.errorUnexpected,
              style: theme.textTheme.bodySmall?.copyWith(color: AppPalette.danger),
            ),
          ),
        ),
      ],
    );
  }
}
