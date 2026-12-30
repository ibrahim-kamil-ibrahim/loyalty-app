import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/theme/app_design.dart';
import '../../../core/widgets/async_view.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../application/owner_business_controller.dart';
import '../application/owner_payment_controller.dart';
import '../application/owner_providers.dart';
import '../data/owner_api.dart';
import '../domain/owner_models.dart';
import '../domain/payment_models.dart';
import '../domain/payment_scan.dart';
import 'payment_scan_labels.dart';
import 'widgets/held_payment_review_card.dart';
import 'widgets/owner_widgets.dart';

class OwnerPaymentDetailScreen extends ConsumerStatefulWidget {
  const OwnerPaymentDetailScreen({super.key, required this.paymentId});

  final String paymentId;

  @override
  ConsumerState<OwnerPaymentDetailScreen> createState() => _OwnerPaymentDetailScreenState();
}

class _OwnerPaymentDetailScreenState extends ConsumerState<OwnerPaymentDetailScreen> {
  bool _busy = false;
  String? _removedAliasId;

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    final l10n = AppLocalizations.of(context);
    setState(() => _busy = true);
    try {
      await action();
      ref.read(ownerPaymentsRefreshProvider.notifier).state++;
      ref.invalidate(ownerPaymentDetailProvider);
    } on ApiException catch (error) {
      if (mounted) ownerSnack(context, _paymentErrorText(l10n, error), error: true);
    } catch (_) {
      if (mounted) ownerSnack(context, l10n.errorUnexpected, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _paymentErrorText(AppLocalizations l10n, ApiException error) {
    if (error.isNetworkError) return l10n.commonOffline;
    return switch (error.code) {
      'DUPLICATE_PAYMENT_REFERENCE' => l10n.approvalDuplicateReference,
      'PRIOR_REWARDED_PAYMENT_CONFIRMATION_REQUIRED' =>
        l10n.approvalPriorConfirmationRequired,
      'CONFIRMED_REFERENCE_REQUIRED' ||
      'INVALID_CONFIRMED_REFERENCE' =>
        l10n.approvalReferenceRequired,
      'CONFIRMED_AMOUNT_REQUIRED' ||
      'INVALID_CONFIRMED_AMOUNT' =>
        l10n.approvalAmountRequired,
      _ => error.message,
    };
  }

  Future<void> _process(PaymentItem item) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final needsSeparatePaymentConfirm =
        item.failureReason == 'SIMILAR_SCAN_PAYMENT_FOUND';
    final ok = await ownerConfirm(
      context,
      title: needsSeparatePaymentConfirm
          ? l10n.ownerSeparatePaymentTitle
          : l10n.ownerProcessReward,
      message: needsSeparatePaymentConfirm
          ? l10n.ownerSeparatePaymentPrompt
          : l10n.ownerProcessPrompt,
      confirmLabel: needsSeparatePaymentConfirm
          ? l10n.ownerSeparatePaymentConfirm
          : l10n.ownerProcessReward,
      cancelLabel: l10n.commonCancel,
    );
    if (!ok || !mounted) return;
    await _run(() async {
      final updated = await ref.read(ownerApiProvider).processPayment(
            businessId,
            item.id,
            confirmSeparatePayment: needsSeparatePaymentConfirm,
          );
      if (mounted) {
        ownerSnack(
          context,
          updated.isNoReward
              ? l10n.ownerPaymentNoRewardMessage
              : updated.isRewardFailed
                  ? l10n.ownerRewardTechnicalFailure
                  : '${l10n.ownerPaymentRewardSuccess} (+${updated.coinsAwarded})',
        );
      }
    });
  }

  Future<void> _verify(PaymentItem item) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final note = TextEditingController();
    final decision = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.ownerVerifyPayment),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(l10n.ownerVerifyPrompt),
            const SizedBox(height: 12),
            TextField(
              controller: note,
              maxLines: 2,
              decoration: InputDecoration(labelText: l10n.ownerNoteOptional),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(l10n.ownerReject),
          ),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(0, 44)),
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(l10n.ownerApprove),
          ),
        ],
      ),
    );
    final noteText = note.text.trim();
    note.dispose();
    if (decision == null || !mounted) return;

    String? confirmedReference;
    String? confirmedAmountEtb;
    var confirmPriorRewardedPayment = false;
    // SCAN/MANUAL approval without a trusted SMS match requires retyping the
    // bank/wallet reference and amount (fields intentionally start empty) and
    // explicit confirmation of any same-customer rewarded payment in 30 days.
    if (decision && item.source != 'SMS' && !item.smsMatched) {
      final confirmation = await _showManualApprovalDialog(item);
      if (confirmation == null || !mounted) return;
      confirmedReference = confirmation.reference;
      confirmedAmountEtb = confirmation.amount;
      confirmPriorRewardedPayment = confirmation.priorConfirmed;
    }

    final autoProcess =
        ref.read(ownerPaymentControllerProvider).value?.settings.autoProcessTrusted ?? false;
    await _run(() async {
      await ref.read(ownerApiProvider).verifyPayment(
            businessId,
            item.id,
            approved: decision,
            note: noteText,
            autoProcess: autoProcess,
            confirmedReference: confirmedReference,
            confirmedAmountEtb: confirmedAmountEtb,
            confirmPriorRewardedPayment: confirmPriorRewardedPayment,
          );
      if (mounted) ownerSnack(context, l10n.ownerPaymentUpdated);
    });
  }

  Future<({String reference, String amount, bool priorConfirmed})?>
      _showManualApprovalDialog(PaymentItem item) async {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final refCtrl = TextEditingController();
    final amountCtrl = TextEditingController();
    var priorConfirmed = false;
    var errorText = '';

    final result = await showDialog<({String reference, String amount, bool priorConfirmed})>(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setDialogState) => AlertDialog(
          title: Text(l10n.approvalConfirmTitle),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(l10n.approvalConfirmHint),
                const SizedBox(height: 12),
                TextField(
                  controller: refCtrl,
                  textCapitalization: TextCapitalization.characters,
                  decoration: InputDecoration(labelText: l10n.approvalReferenceLabel),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: amountCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: InputDecoration(labelText: l10n.approvalAmountLabel),
                ),
                if (item.priorRewardedPayments.isNotEmpty) ...[
                  const SizedBox(height: 14),
                  Text(
                    l10n.approvalPriorRewardedWarning,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: AppPalette.warning,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 6),
                  ...item.priorRewardedPayments.map(
                    (prior) => Container(
                      margin: const EdgeInsets.only(bottom: 6),
                      padding: const EdgeInsets.all(8),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(AppRadius.md),
                        border: Border.all(
                          color: theme.colorScheme.outline.withValues(alpha: 0.35),
                        ),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '${OwnerFormat.etb(prior.amountEtb)} - ${prior.transactionRef ?? l10n.scanNoReference}',
                            style: theme.textTheme.bodySmall
                                ?.copyWith(fontWeight: FontWeight.w700),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            '${prior.customerName ?? l10n.ownerUnknownCustomer} - ${OwnerFormat.dateTime(prior.transactionAt)}',
                            style: theme.textTheme.labelSmall?.copyWith(
                              color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    value: priorConfirmed,
                    onChanged: (value) =>
                        setDialogState(() => priorConfirmed = value ?? false),
                    title: Text(l10n.approvalPriorConfirmCheckbox),
                  ),
                ],
                if (errorText.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  Text(
                    errorText,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: AppPalette.danger,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: Text(l10n.commonCancel),
            ),
            FilledButton(
              style: FilledButton.styleFrom(minimumSize: const Size(0, 44)),
              onPressed: () {
                final rawReference = refCtrl.text.trim();
                final reference = normalizeScanReference(rawReference);
                final rawAmount = amountCtrl.text.trim();
                final whole = rawAmount.split('.').first.replaceFirst(RegExp(r'^0+'), '');
                final amountValid = paymentAmountPattern.hasMatch(rawAmount) &&
                    (whole.isEmpty ? '0' : whole) != '0';
                if (reference == null) {
                  setDialogState(() => errorText = l10n.approvalReferenceRequired);
                  return;
                }
                if (!amountValid) {
                  setDialogState(() => errorText = l10n.approvalAmountRequired);
                  return;
                }
                if (item.priorRewardedPayments.isNotEmpty && !priorConfirmed) {
                  setDialogState(
                    () => errorText = l10n.approvalPriorConfirmationRequired,
                  );
                  return;
                }
                Navigator.of(dialogContext).pop(
                  (
                    reference: reference,
                    amount: rawAmount,
                    priorConfirmed: priorConfirmed,
                  ),
                );
              },
              child: Text(l10n.ownerApprove),
            ),
          ],
        ),
      ),
    );
    refCtrl.dispose();
    amountCtrl.dispose();
    return result;
  }

  Future<void> _reverse(PaymentItem item) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final reason = await ownerPromptText(
      context,
      title: l10n.ownerReverseAward,
      label: l10n.ownerReverseReason,
      maxLines: 2,
    );
    if (reason == null || reason.trim().length < 3 || !mounted) return;
    final ok = await ownerConfirm(
      context,
      title: l10n.ownerReverseAward,
      message: l10n.ownerReverseAwardPrompt,
      confirmLabel: l10n.ownerReverseAward,
      cancelLabel: l10n.commonCancel,
    );
    if (!ok || !mounted) return;
    await _run(() async {
      await ref.read(ownerApiProvider).reversePayment(
            businessId,
            item.id,
            reason: reason.trim(),
          );
      if (mounted) ownerSnack(context, l10n.ownerRewardReversed);
    });
  }

  Future<void> _removeAlias(PaymentItem item) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    final aliasId = item.payerAliasId;
    if (businessId == null || aliasId == null) return;
    final ok = await ownerConfirm(
      context,
      title: l10n.ownerRemoveAlias,
      message: l10n.ownerRemoveAliasPrompt,
      confirmLabel: l10n.ownerRemoveAlias,
      cancelLabel: l10n.commonCancel,
    );
    if (!ok || !mounted) return;
    await _run(() async {
      await ref.read(ownerApiProvider).removePayerAlias(businessId, aliasId);
      if (mounted) {
        setState(() => _removedAliasId = aliasId);
        ownerSnack(context, l10n.ownerAliasRemoved);
      }
    });
  }

  Future<void> _linkCandidate(PaymentItem item, PaymentCandidate candidate) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final ok = await ownerConfirm(
      context,
      title: l10n.scanLinkConfirmTitle,
      message: l10n.scanLinkConfirmBody,
      confirmLabel: l10n.reviewSamePayment,
      cancelLabel: l10n.commonCancel,
    );
    if (!ok || !mounted) return;
    await _run(() async {
      await ref.read(ownerApiProvider).linkPaymentCandidate(
            businessId,
            item.id,
            targetPaymentId: candidate.id,
          );
      if (mounted) ownerSnack(context, l10n.scanLinked);
    });
  }

  Future<void> _separatePayment(PaymentItem item) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    if (item.customerId == null || item.matchStatus == 'UNMATCHED') {
      ownerSnack(context, l10n.reviewMatchCustomerFirst, error: true);
      return;
    }
    final ok = await ownerConfirm(
      context,
      title: l10n.ownerSeparatePaymentTitle,
      message: l10n.ownerSeparatePaymentPrompt,
      confirmLabel: l10n.ownerSeparatePaymentConfirm,
      cancelLabel: l10n.commonCancel,
    );
    if (!ok || !mounted) return;
    await _run(() async {
      if (item.verificationStatus != 'VERIFIED') {
        await ref.read(ownerApiProvider).verifyPayment(
              businessId,
              item.id,
              approved: true,
              autoProcess: false,
            );
      }
      final updated = await ref.read(ownerApiProvider).processPayment(
            businessId,
            item.id,
            confirmSeparatePayment: true,
          );
      if (mounted) {
        ownerSnack(
          context,
          updated.isNoReward
              ? l10n.ownerPaymentNoRewardMessage
              : updated.isRewardFailed
                  ? l10n.ownerRewardTechnicalFailure
                  : '${l10n.ownerPaymentRewardSuccess} (+${updated.coinsAwarded})',
        );
      }
    });
  }

  Future<void> _approveStaffEarn(PaymentItem item) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final ok = await ownerConfirm(
      context,
      title: l10n.scanApprovedStaffEarn,
      message: l10n.scanApprovedStaffEarnPrompt,
      confirmLabel: l10n.scanApprovedStaffEarn,
      cancelLabel: l10n.commonCancel,
    );
    if (!ok || !mounted) return;
    await _run(() async {
      await ref.read(ownerApiProvider).approveStaffEarn(businessId, item.id);
      if (mounted) ownerSnack(context, l10n.scanApprovedStaffEarnDone);
    });
  }

  Future<void> _ignore(PaymentItem item) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final reason = await ownerPromptText(
      context,
      title: l10n.ownerIgnorePayment,
      label: l10n.ownerIgnoreReason,
      maxLines: 2,
    );
    if (reason == null || reason.length < 3 || !mounted) return;
    await _run(() async {
      await ref.read(ownerApiProvider).ignorePayment(businessId, item.id, reason);
      if (mounted) ownerSnack(context, l10n.ownerPaymentIgnored);
    });
  }

  Future<void> _match(PaymentItem item) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final customer = await _pickCustomer(businessId);
    if (customer == null || !mounted) return;
    final autoProcess =
        ref.read(ownerPaymentControllerProvider).value?.settings.autoProcessTrusted ?? false;
    await _run(() async {
      await ref.read(ownerApiProvider).matchPaymentCustomer(
            businessId,
            item.id,
            customerId: customer.id,
            autoProcess: autoProcess,
          );
      if (mounted) ownerSnack(context, l10n.ownerPaymentUpdated);
    });
  }

  Future<void> _register(PaymentItem item) async {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return;
    final phone = TextEditingController(text: item.customerPhone ?? '');
    final name = TextEditingController(text: item.customerName ?? '');
    final initial = TextEditingController(text: '0');
    var language = 'EN';
    final submitted = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setDialogState) => AlertDialog(
          title: Text(l10n.ownerRegisterCustomerTitle),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: phone,
                  keyboardType: TextInputType.phone,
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
                const SizedBox(height: 10),
                TextField(
                  controller: initial,
                  keyboardType: TextInputType.number,
                  decoration: InputDecoration(labelText: l10n.ownerInitialCoins),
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
              child: Text(l10n.ownerRegisterAndMatch),
            ),
          ],
        ),
      ),
    );
    final phoneValue = phone.text.trim();
    final nameValue = name.text.trim();
    final initialValue = int.tryParse(initial.text.trim()) ?? 0;
    phone.dispose();
    name.dispose();
    initial.dispose();
    if (submitted != true || !mounted) return;
    if (phoneValue.isEmpty) {
      ownerSnack(context, l10n.ownerNotAvailable, error: true);
      return;
    }
    final autoProcess =
        ref.read(ownerPaymentControllerProvider).value?.settings.autoProcessTrusted ?? false;
    await _run(() async {
      final customer = await ref.read(ownerApiProvider).addCustomer(businessId, {
        'phone': phoneValue,
        if (nameValue.isNotEmpty) 'fullName': nameValue,
        'language': language,
        'initialCoins': initialValue < 0 ? 0 : initialValue,
      });
      await ref.read(ownerApiProvider).matchPaymentCustomer(
            businessId,
            item.id,
            customerId: customer.id,
            autoProcess: autoProcess,
          );
      if (mounted) ownerSnack(context, l10n.ownerPaymentUpdated);
    });
  }

  Future<OwnerCustomer?> _pickCustomer(String businessId) async {
    final l10n = AppLocalizations.of(context);
    final search = TextEditingController();
    return showModalBottomSheet<OwnerCustomer>(
      context: context,
      isScrollControlled: true,
      builder: (sheetContext) => StatefulBuilder(
        builder: (sheetContext, setSheetState) {
          Future<List<OwnerCustomer>>? future;
          future ??= ref
              .read(ownerApiProvider)
              .customers(businessId, limit: 50, search: search.text.trim())
              .then((page) => page.data);
          return SizedBox(
            height: MediaQuery.of(sheetContext).size.height * 0.72,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    l10n.ownerSelectCustomer,
                    style: Theme.of(sheetContext).textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: search,
                    decoration: InputDecoration(
                      hintText: l10n.ownerSearchCustomers,
                      prefixIcon: const Icon(Icons.search_rounded, size: 20),
                    ),
                    onChanged: (_) => setSheetState(() => future = null),
                  ),
                  const SizedBox(height: 10),
                  Expanded(
                    child: FutureBuilder<List<OwnerCustomer>>(
                      future: future,
                      builder: (context, snapshot) {
                        if (snapshot.connectionState == ConnectionState.waiting) {
                          return const Center(child: CircularProgressIndicator());
                        }
                        if (snapshot.hasError) {
                          return ErrorView(
                            message: messageForError(context, snapshot.error!),
                            onRetry: () => setSheetState(() => future = null),
                          );
                        }
                        final customers = snapshot.data ?? const [];
                        if (customers.isEmpty) {
                          return OwnerEmptyState(
                            icon: Icons.people_outline_rounded,
                            title: l10n.ownerNoCustomersFound,
                          );
                        }
                        return ListView.separated(
                          itemCount: customers.length,
                          separatorBuilder: (_, _) => const Divider(height: 1),
                          itemBuilder: (_, index) {
                            final customer = customers[index];
                            return ListTile(
                              contentPadding: EdgeInsets.zero,
                              title: Text(customer.displayName),
                              subtitle: Text(
                                '${OwnerFormat.phone(customer.phone)} · ${OwnerFormat.coins(customer.balance)}',
                              ),
                              trailing: customer.customerCode == null
                                  ? null
                                  : Text(customer.customerCode!),
                              onTap: () => Navigator.of(sheetContext).pop(customer),
                            );
                          },
                        );
                      },
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final businessId = ref.watch(activeOwnerBusinessIdProvider);
    if (businessId == null) {
      return Scaffold(
        appBar: AppBar(title: Text(l10n.ownerPaymentDetails)),
        body: OwnerEmptyState(icon: Icons.storefront_outlined, title: l10n.ownerNoBusiness),
      );
    }
    final payment = ref.watch(
      ownerPaymentDetailProvider((businessId: businessId, paymentId: widget.paymentId)),
    );

    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.ownerPaymentDetails),
        actions: [
          IconButton(
            onPressed: _busy
                ? null
                : () => ref.read(ownerPaymentsRefreshProvider.notifier).state++,
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: OwnerAsync<PaymentItem>(
        value: payment,
        onRetry: () => ref.read(ownerPaymentsRefreshProvider.notifier).state++,
        builder: (context, item) => RefreshIndicator(
          onRefresh: () async {
            ref.read(ownerPaymentsRefreshProvider.notifier).state++;
            await ref
                .read(ownerPaymentDetailProvider(
                  (businessId: businessId, paymentId: widget.paymentId),
                ).future)
                .catchError((_) => item);
          },
          child: ListView(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
            children: [
              OwnerCard(
                color: theme.colorScheme.primary.withValues(alpha: 0.06),
                borderColor: theme.colorScheme.primary.withValues(alpha: 0.25),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      OwnerFormat.etb(item.amountEtb),
                      style: theme.textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w800),
                    ),
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        OwnerBadge(
                          '${l10n.ownerPaymentStatus}: ${paymentStatusLabel(l10n, item.status)}',
                          color: item.isRewarded
                              ? AppPalette.success
                              : OwnerBadge.colorFor(item.status),
                        ),
                        OwnerBadge(
                          '${l10n.ownerVerificationStatus}: ${item.verificationStatus}',
                        ),
                        OwnerBadge(
                          '${l10n.ownerMatchStatus}: ${item.matchStatus}',
                        ),
                        OwnerBadge(
                          '${l10n.ownerRewardStatus}: ${rewardStatusLabel(l10n, item.rewardStatus)}',
                          color: OwnerBadge.colorFor(item.rewardStatus),
                        ),
                        if (item.autoMatchedByName)
                          OwnerBadge(l10n.ownerAutoMatchedByName, color: AppPalette.info),
                        if (item.source != 'SMS' || item.scannedAt != null) ...[
                          OwnerBadge(
                            paymentSourceLabel(l10n, item.source),
                            color: AppPalette.info,
                          ),
                          OwnerBadge(
                            scanStatusLabel(l10n, item.scanStatus),
                            color: scanStatusColor(item.scanStatus),
                          ),
                        ],
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
              OwnerCard(
                child: Column(
                  children: [
                    _Row(label: l10n.ownerPaymentProvider, value: item.providerName),
                    _Row(
                      label: l10n.scanSourceLabel,
                      value: paymentSourceLabel(l10n, item.source),
                    ),
                    _Row(
                      label: l10n.ownerTransactionRef,
                      value: item.transactionRef ?? l10n.scanNoReference,
                    ),
                    _Row(label: l10n.ownerTransactionDate, value: OwnerFormat.dateTime(item.transactionAt)),
                    _Row(label: l10n.ownerReceivedDate, value: OwnerFormat.dateTime(item.receivedAt)),
                    if (item.scannedByName != null)
                      _Row(label: l10n.scanScannedBy, value: item.scannedByName!),
                    if (item.scannedAt != null)
                      _Row(
                        label: l10n.scanScannedAt,
                        value: OwnerFormat.dateTime(item.scannedAt),
                      ),
                    if (item.receiverName != null)
                      _Row(label: l10n.scanReceiverName, value: item.receiverName!),
                    if (item.receiverAccountMasked != null)
                      _Row(
                        label: l10n.scanReceiverAccount,
                        value: item.receiverAccountMasked!,
                      ),
                    if (item.receiverMatchStatus != null)
                      _Row(
                        label: l10n.scanReceiverCheck,
                        value: receiverMatchLabel(l10n, item.receiverMatchStatus),
                      ),
                    if (item.source != 'SMS' || item.scannedAt != null)
                      _Row(
                        label: l10n.scanSmsMatched,
                        value: item.smsMatched
                            ? l10n.scanNotMatchedYes
                            : l10n.scanNotMatchedNo,
                      ),
                    _Row(
                      label: l10n.ownerCustomerInfo,
                      value: [
                        if (item.customerName != null) item.customerName!,
                        if (item.customerPhone != null) OwnerFormat.phone(item.customerPhone),
                        if (item.customerCode != null) item.customerCode!,
                      ].join('\n').trim().isEmpty
                          ? l10n.ownerUnknownCustomer
                          : [
                              if (item.customerName != null) item.customerName!,
                              if (item.customerPhone != null) OwnerFormat.phone(item.customerPhone),
                              if (item.customerCode != null) item.customerCode!,
                            ].join('\n'),
                    ),
                    if (item.walletBalance != null)
                      _Row(
                        label: l10n.ownerBalanceCoins,
                        value: OwnerFormat.coins(item.walletBalance!),
                      ),
                    if (item.isRewarded ||
                        item.isNoReward ||
                        item.isRewardFailed ||
                        item.isReversed) ...[
                      _Row(
                        label: l10n.ownerRewardStatus,
                        value: item.rewardStatus,
                      ),
                      _Row(
                        label: l10n.ownerCoinsAwardedLabel,
                        value: OwnerFormat.coins(item.coinsAwarded),
                      ),
                      if (item.rewardReason != null)
                        _Row(
                          label: l10n.ownerRewardReason,
                          value: scanConflictLabel(l10n, item.rewardReason!),
                        ),
                    ],
                    if (item.autoMatchedByName)
                      _Row(
                        label: l10n.ownerPaymentMatchedBy,
                        value: l10n.ownerAutoMatchedByName,
                      ),
                    if (item.transactionRef == null)
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text(
                          l10n.ownerPaymentNoteSecure,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: AppPalette.warning,
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              if (item.source != 'SMS' &&
                  !item.smsMatched &&
                  !item.isRewarded &&
                  !item.isVerified &&
                  item.priorRewardedPayments.isNotEmpty) ...[
                const SizedBox(height: 14),
                OwnerSectionTitle(l10n.approvalPriorRewardedTitle),
                OwnerCard(
                  color: AppPalette.warning.withValues(alpha: 0.08),
                  borderColor: AppPalette.warning.withValues(alpha: 0.35),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        l10n.approvalPriorRewardedWarning,
                        style: theme.textTheme.bodySmall?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 8),
                      ...item.priorRewardedPayments.map(
                        (prior) => Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                '${OwnerFormat.etb(prior.amountEtb)} - ${prior.transactionRef ?? l10n.scanNoReference}',
                                style: theme.textTheme.bodyMedium
                                    ?.copyWith(fontWeight: FontWeight.w700),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                '${prior.customerName ?? l10n.ownerUnknownCustomer} - ${OwnerFormat.dateTime(prior.transactionAt)}',
                                style: theme.textTheme.bodySmall?.copyWith(
                                  color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
              if (item.similarPayments.isNotEmpty) ...[
                const SizedBox(height: 14),
                if (item.failureReason == 'SIMILAR_SCAN_PAYMENT_FOUND') ...[
                  OwnerSectionTitle(l10n.reviewHeldTitle),
                  ...item.similarPayments.map(
                    (candidate) => Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: HeldPaymentReviewCard(
                        payment: item,
                        candidate: candidate,
                        busy: _busy,
                        onSamePayment: () => _linkCandidate(item, candidate),
                        onSeparatePayment: () => _separatePayment(item),
                      ),
                    ),
                  ),
                ] else ...[
                  OwnerSectionTitle(l10n.scanCandidatesTitle),
                  OwnerCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          l10n.scanCandidatesHint,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
                          ),
                        ),
                        const SizedBox(height: 8),
                        ...item.similarPayments.map(
                          (candidate) => Padding(
                            padding: const EdgeInsets.only(bottom: 10),
                            child: Container(
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                borderRadius: BorderRadius.circular(AppRadius.md),
                                border: Border.all(
                                  color: theme.colorScheme.outline.withValues(alpha: 0.4),
                                ),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Expanded(
                                        child: Text(
                                          '${OwnerFormat.etb(candidate.amountEtb)} - ${candidate.providerName}',
                                          style: theme.textTheme.bodyMedium
                                              ?.copyWith(fontWeight: FontWeight.w700),
                                        ),
                                      ),
                                      Text(
                                        OwnerFormat.dateTime(candidate.transactionAt),
                                        style: theme.textTheme.labelSmall?.copyWith(
                                          color: theme.colorScheme.onSurface
                                              .withValues(alpha: 0.5),
                                        ),
                                      ),
                                    ],
                                  ),
                                  const SizedBox(height: 4),
                                  Text(
                                    '${candidate.transactionRef ?? l10n.scanNoReference}'
                                    '${candidate.customerName != null ? ' - ${candidate.customerName}' : ''}',
                                    style: theme.textTheme.bodySmall?.copyWith(
                                      color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
                                    ),
                                  ),
                                  const SizedBox(height: 6),
                                  Wrap(
                                    spacing: 6,
                                    runSpacing: 4,
                                    crossAxisAlignment: WrapCrossAlignment.center,
                                    children: [
                                      OwnerBadge(
                                        paymentSourceLabel(l10n, candidate.source),
                                        color: AppPalette.info,
                                      ),
                                      if (candidate.smsMatched)
                                        OwnerBadge(l10n.scanSmsMatched, color: AppPalette.success),
                                      if (!item.isRewarded && !item.isReversed)
                                        TextButton(
                                          onPressed: _busy
                                              ? null
                                              : () => _linkCandidate(item, candidate),
                                          child: Text(l10n.scanLinkCandidate),
                                        ),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ],
              const SizedBox(height: 14),
              OwnerSectionTitle(l10n.ownerProcessingHistory),
              OwnerCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _HistoryLine(
                      time: item.createdAt,
                      text:
                          '${l10n.ownerPaymentDetails} · ${paymentStatusLabel(l10n, item.status)}',
                    ),
                    if (item.autoMatchedByName)
                      _HistoryLine(
                        time: item.createdAt,
                        text: l10n.ownerAutoMatchedByName,
                        color: AppPalette.info,
                      ),
                    if (item.failureReason != null)
                      _HistoryLine(
                        time: item.updatedAt,
                        text: scanConflictLabel(l10n, item.failureReason!),
                        color: AppPalette.danger,
                      ),
                    if (item.rewardReason != null &&
                        item.rewardReason != item.failureReason)
                      _HistoryLine(
                        time: item.updatedAt,
                        text:
                            '${rewardStatusLabel(l10n, item.rewardStatus)} · ${scanConflictLabel(l10n, item.rewardReason!)}',
                        color: item.isRewardFailed
                            ? AppPalette.danger
                            : AppPalette.warning,
                      ),
                    if (item.resolutionNote != null)
                      _HistoryLine(time: item.updatedAt, text: item.resolutionNote!),
                    if (item.updatedAt != item.createdAt)
                      _HistoryLine(time: item.updatedAt, text: l10n.ownerPaymentUpdated),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              Text(
                l10n.ownerPaymentNoteSecure,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
                ),
              ),
              const SizedBox(height: 16),
              if (_busy)
                const Padding(
                  padding: EdgeInsets.only(bottom: 12),
                  child: LinearProgressIndicator(),
                ),
              if (!item.isIgnored && !item.isDuplicate) ...[
                if (!item.isReversed) ...[
                  if (!item.isRewarded && !item.isVerified)
                    FilledButton.icon(
                      onPressed: _busy ? null : () => _verify(item),
                      icon: const Icon(Icons.verified_outlined),
                      label: Text(l10n.ownerVerifyPayment),
                    ),
                  if (!item.isRewarded && item.needsCustomer) ...[
                    const SizedBox(height: 10),
                    OutlinedButton.icon(
                      onPressed: _busy ? null : () => _match(item),
                      icon: const Icon(Icons.link_rounded),
                      label: Text(l10n.ownerMatchCustomer),
                    ),
                    const SizedBox(height: 10),
                    OutlinedButton.icon(
                      onPressed: _busy ? null : () => _register(item),
                      icon: const Icon(Icons.person_add_alt_rounded),
                      label: Text(l10n.ownerRegisterCustomer),
                    ),
                  ],
                  if (!item.isRewarded &&
                      !item.isNoReward &&
                      item.isVerified &&
                      item.isMatched &&
                      !(item.failureReason == 'SIMILAR_SCAN_PAYMENT_FOUND' &&
                          item.similarPayments.isNotEmpty)) ...[
                    const SizedBox(height: 10),
                    FilledButton.icon(
                      onPressed: _busy ? null : () => _process(item),
                      icon: const Icon(Icons.auto_awesome_rounded),
                      label: Text(
                        item.isRewardFailed
                            ? l10n.ownerRetryProcessing
                            : l10n.ownerProcessReward,
                      ),
                    ),
                  ],
                  if (item.isRewarded) ...[
                    const SizedBox(height: 10),
                    OutlinedButton.icon(
                      onPressed: _busy ? null : () => _reverse(item),
                      icon: const Icon(Icons.undo_rounded),
                      label: Text(l10n.ownerReverseAward),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: AppPalette.danger,
                      ),
                    ),
                  ],
                  if (item.customerId != null) ...[
                    const SizedBox(height: 10),
                    OutlinedButton.icon(
                      onPressed: () => context.push('/owner/customers/${item.customerId}'),
                      icon: const Icon(Icons.account_balance_wallet_outlined),
                      label: Text(l10n.ownerViewWallet),
                    ),
                  ],
                  if (!item.isRewarded &&
                      !item.isNoReward &&
                      item.status != 'FAILED') ...[
                    const SizedBox(height: 10),
                    OutlinedButton.icon(
                      onPressed: _busy ? null : () => _approveStaffEarn(item),
                      icon: const Icon(Icons.how_to_reg_outlined),
                      label: Text(l10n.scanApprovedStaffEarn),
                    ),
                  ],
                  if (!item.isRewarded && !item.isNoReward) ...[
                    const SizedBox(height: 10),
                    TextButton.icon(
                      onPressed: _busy ? null : () => _ignore(item),
                      icon: const Icon(Icons.block_rounded),
                      label: Text(l10n.ownerIgnorePayment),
                    ),
                  ],
                ],
                if (item.autoMatchedByName &&
                    item.payerAliasId != null &&
                    item.payerAliasId != _removedAliasId) ...[
                  const SizedBox(height: 10),
                  OutlinedButton.icon(
                    onPressed: _busy ? null : () => _removeAlias(item),
                    icon: const Icon(Icons.person_remove_alt_1_outlined),
                    label: Text(l10n.ownerRemoveAlias),
                  ),
                ],
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 7),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 118,
            child: Text(
              label,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.55),
              ),
            ),
          ),
          Expanded(
            child: Text(
              value,
              textAlign: TextAlign.right,
              style: theme.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );
  }
}

class _HistoryLine extends StatelessWidget {
  const _HistoryLine({required this.time, required this.text, this.color});

  final DateTime time;
  final String text;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 7,
            height: 7,
            margin: const EdgeInsets.only(top: 5),
            decoration: BoxDecoration(
              color: color ?? theme.colorScheme.primary,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              style: theme.textTheme.bodySmall?.copyWith(color: color),
            ),
          ),
          const SizedBox(width: 8),
          Text(
            OwnerFormat.dateTime(time),
            style: theme.textTheme.labelSmall?.copyWith(
              color: theme.colorScheme.onSurface.withValues(alpha: 0.45),
            ),
          ),
        ],
      ),
    );
  }
}
