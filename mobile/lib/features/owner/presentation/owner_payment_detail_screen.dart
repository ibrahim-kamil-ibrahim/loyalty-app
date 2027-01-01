import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';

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
import 'widgets/evidence_crop_dialog.dart';
import 'widgets/held_payment_review_card.dart';
import 'widgets/owner_receipt_link_card.dart';
import 'widgets/owner_widgets.dart';

class OwnerPaymentDetailScreen extends ConsumerStatefulWidget {
  const OwnerPaymentDetailScreen({super.key, required this.paymentId});

  final String paymentId;

  @override
  ConsumerState<OwnerPaymentDetailScreen> createState() => _OwnerPaymentDetailScreenState();
}

class _OwnerPaymentDetailScreenState extends ConsumerState<OwnerPaymentDetailScreen> {
  bool _busy = false;
  bool _evidenceBusy = false;
  String? _evidenceProgress;
  String? _evidenceError;
  String? _removedAliasId;
  final ImagePicker _evidencePicker = ImagePicker();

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

  bool _isOutgoingItem(PaymentItem item) =>
      item.classification == 'OUTGOING_PAYMENT' ||
      item.failureReason == 'PAYMENT_NOT_CREDIT' ||
      item.failureReason == 'SMS_NOT_INCOMING_PAYMENT' ||
      item.failureReason == 'DIRECTION_NOT_RECEIVED';

  bool _isDuplicateItem(PaymentItem item) =>
      item.isDuplicate || item.receiptVerification?.outcome == 'DUPLICATE';

  String _primaryStatusLabel(AppLocalizations l10n, PaymentItem item) {
    if (_isOutgoingItem(item)) return l10n.ownerPrimaryOutgoing;
    if (item.isIgnored) return l10n.ownerPrimaryIgnored;
    if (_isDuplicateItem(item)) return l10n.ownerPrimaryDuplicate;
    if (item.isReversed) return l10n.ownerPrimaryReversed;
    if (item.isRewarded) return l10n.ownerPrimaryRewarded;
    if (item.receiptVerification?.outcome == 'MISMATCH') return l10n.ownerPrimaryMismatch;
    if (item.isMismatchedStatus) return l10n.ownerPrimaryMismatched;
    if (item.isPendingConfirmation) {
      if (item.waitingCustomerEvidence) return l10n.ownerWorkflowWaitingCustomerEvidence;
      return l10n.ownerWorkflowWaitingOwnerSms;
    }
    if (item.isManualReviewStatus) return l10n.ownerPrimaryManualReview;
    if (item.waitingCustomerIdentification) return l10n.ownerWorkflowWaitingCustomer;
    if (item.isVerified && item.isMatched) {
      if (item.isNoReward || item.isRewardFailed) return l10n.ownerPaymentVerified;
      if (!item.hasFsOrder) return l10n.ownerWorkflowWaitingFsNo;
      return l10n.ownerWorkflowReadyProcessing;
    }
    if (item.isVerified && !item.isMatched) return l10n.ownerWorkflowWaitingCustomer;
    return l10n.ownerPrimaryPendingReview;
  }

  Color _primaryStatusColor(PaymentItem item) {
    if (_isOutgoingItem(item)) return AppPalette.danger;
    if (item.isIgnored) return AppPalette.warning;
    if (_isDuplicateItem(item)) return AppPalette.info;
    if (item.isReversed) return AppPalette.danger;
    if (item.isRewarded) return AppPalette.success;
    if (item.receiptVerification?.outcome == 'MISMATCH') return AppPalette.danger;
    if (item.isMismatchedStatus) return AppPalette.danger;
    if (item.isVerified) return AppPalette.success;
    return AppPalette.warning;
  }

  String? _primaryReasonLabel(AppLocalizations l10n, PaymentItem item) {
    if (_isOutgoingItem(item)) return l10n.scanDebitBlocked;
    if (item.isIgnored) return item.resolutionNote;
    if (_isDuplicateItem(item)) return l10n.ownerDuplicateExplanation;
    final code = item.receiptVerification?.reasonCode ?? item.failureReason;
    if (code != null && code.isNotEmpty) return paymentReasonLabel(l10n, code);
    if (item.isVerified && item.isMatched) {
      if (item.isNoReward) return l10n.ownerRewardNoReward;
      if (item.isRewardFailed) return l10n.ownerRewardFailed;
      if (!item.hasFsOrder) return l10n.ownerFsNoRequiredHint;
      return l10n.ownerWorkflowReadyProcessing;
    }
    if (item.isPendingConfirmation) {
      if (item.waitingCustomerEvidence) return l10n.ownerWorkflowWaitingCustomerEvidence;
      return l10n.ownerWorkflowWaitingOwnerSms;
    }
    if (item.isManualReviewStatus ||
        item.isMismatchedStatus ||
        item.customerPayerEvidenceAwaitingOwner) {
      return l10n.ownerEvidenceDualMissingOwner;
    }
    if (item.isRewarded) return null;
    return null;
  }

  List<PaymentReceivingAccount> _accountsForProvider(
    List<PaymentReceivingAccount> all,
    String providerId,
  ) {
    bool sameFamily(String a) =>
        a == providerId ||
        ((a == 'ebirr' || a == 'coopay') && (providerId == 'ebirr' || providerId == 'coopay'));
    return all.where((account) => account.active && sameFamily(account.providerId)).toList();
  }

  bool _needsReceivingAccountFix(PaymentItem item) {
    final codes = <String>{
      if (item.failureReason != null) item.failureReason!,
      if (item.receiptVerification?.reasonCode != null)
        item.receiptVerification!.reasonCode!,
      ...?item.receiptVerification?.reasons,
    };
    return item.receiverMatchStatus == 'MISMATCH' ||
        item.receiverMatchStatus == 'NOT_CONFIGURED' ||
        item.receiverMatchStatus == 'MISSING_ACCOUNT' ||
        codes.any(
          (code) =>
              code.startsWith('RECEIVER_') ||
              code == 'RECEIPT_RECEIVER_MISMATCH' ||
              code == 'TELEBIRR_RECEIVER_ACCOUNT_MISMATCH' ||
              code == 'TELEBIRR_RECEIVER_ACCOUNT_MISSING' ||
              code == 'TELEBIRR_RECEIVER_ACCOUNT_AMBIGUOUS',
        );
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

  void _invalidateEvidence() {
    ref.read(ownerPaymentsRefreshProvider.notifier).state++;
    ref.invalidate(ownerPaymentDetailProvider);
    ref.invalidate(ownerPaymentEvidenceProvider);
    ref.invalidate(ownerPaymentEvidenceImageProvider);
  }

  bool _isAwaitingOwnerConfirmation(PaymentEvidenceItem evidence) =>
      evidence.evidenceMatchStatus == 'MANUAL_REVIEW' &&
      evidence.mismatchReasons.isEmpty &&
      evidence.missingFields.contains('OWNER_RECEIVER_EVIDENCE');

  bool _evidenceNeedsAttention(PaymentEvidenceItem evidence) =>
      evidence.isMismatched ||
      evidence.isOcrFailed ||
      (evidence.isManualReview && !_isAwaitingOwnerConfirmation(evidence));

  String _evidenceResultMessage(
    AppLocalizations l10n,
    PaymentEvidenceItem evidence,
    bool duplicate,
  ) {
    if (duplicate) return l10n.ownerEvidenceDuplicate;
    if (_isAwaitingOwnerConfirmation(evidence)) {
      return l10n.ownerEvidenceDualAwaitingOwner;
    }
    return switch (evidence.evidenceMatchStatus) {
      'MATCHED' => l10n.ownerEvidenceUploadSuccessMatched,
      'MISMATCHED' => l10n.ownerEvidenceUploadSuccessMismatched,
      'MANUAL_REVIEW' => l10n.ownerEvidenceUploadSuccessReview,
      'OCR_FAILED' => l10n.ownerEvidenceUploadSuccessOcrFailed,
      _ => l10n.ownerEvidencePaymentNotChanged,
    };
  }

  Future<void> _pickEvidence(PaymentItem item, ImageSource source) async {
    if (_evidenceBusy) return;
    final l10n = AppLocalizations.of(context);
    XFile? picked;
    try {
      picked = await _evidencePicker.pickImage(
        source: source,
        maxWidth: 1800,
        imageQuality: 90,
      );
    } catch (_) {
      if (mounted) ownerSnack(context, l10n.ownerEvidenceCaptureFailed, error: true);
      return;
    }
    if (picked == null || !mounted) return;
    final bytes = await picked.readAsBytes();
    if (!mounted) return;
    if (bytes.isEmpty) {
      ownerSnack(context, l10n.ownerEvidenceCaptureFailed, error: true);
      return;
    }
    final confirmed = await _showEvidencePreview(bytes);
    if (confirmed != true || !mounted) return;
    await _uploadEvidence(item, picked.path);
  }

  Future<bool?> _showEvidencePreview(Uint8List bytes) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.ownerEvidenceUploadPreviewTitle),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              ClipRRect(
                borderRadius: BorderRadius.circular(12),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxHeight: 280),
                  child: Image.memory(bytes, fit: BoxFit.contain),
                ),
              ),
              const SizedBox(height: 12),
              Text(
                l10n.ownerEvidenceOptionalNotice,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: AppPalette.info,
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 6),
              Text(l10n.ownerEvidenceUploadPreviewBody, style: theme.textTheme.bodySmall),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(l10n.commonCancel),
          ),
          FilledButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(l10n.ownerEvidenceUploadConfirm),
          ),
        ],
      ),
    );
  }

  Future<void> _uploadEvidence(PaymentItem item, String filePath) async {
    if (_evidenceBusy) return;
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    final l10n = AppLocalizations.of(context);
    if (businessId == null) return;
    setState(() {
      _evidenceBusy = true;
      _evidenceError = null;
      _evidenceProgress = l10n.ownerEvidenceUploading;
    });
    try {
      final api = ref.read(ownerApiProvider);
      final uploaded = await api.uploadPaymentEvidence(businessId, item.id, filePath);
      var result = uploaded.evidence;
      if (!uploaded.duplicate || result.evidenceMatchStatus == 'PENDING') {
        if (mounted) {
          setState(() => _evidenceProgress = l10n.ownerEvidenceProcessingStage);
        }
        result = await api.processPaymentEvidence(businessId, item.id, result.id);
      }
      _invalidateEvidence();
      if (mounted) {
        ownerSnack(
          context,
          _evidenceResultMessage(l10n, result, uploaded.duplicate),
          error: !uploaded.duplicate && _evidenceNeedsAttention(result),
        );
      }
    } on ApiException catch (error) {
      if (mounted) {
        final message = error.isNetworkError ? l10n.commonOffline : error.message;
        setState(() => _evidenceError = message);
        ownerSnack(context, message, error: true);
      }
    } catch (_) {
      if (mounted) {
        setState(() => _evidenceError = l10n.ownerEvidenceUploadFailed);
        ownerSnack(context, l10n.ownerEvidenceUploadFailed, error: true);
      }
    } finally {
      if (mounted) {
        setState(() {
          _evidenceBusy = false;
          _evidenceProgress = null;
        });
      }
    }
  }

  Future<void> _retryEvidenceOcr(PaymentItem item, PaymentEvidenceItem evidence) async {
    if (_evidenceBusy) return;
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    final l10n = AppLocalizations.of(context);
    if (businessId == null) return;
    setState(() {
      _evidenceBusy = true;
      _evidenceError = null;
      _evidenceProgress = l10n.ownerEvidenceProcessingStage;
    });
    try {
      final result = await ref
          .read(ownerApiProvider)
          .processPaymentEvidence(businessId, item.id, evidence.id);
      _invalidateEvidence();
      if (mounted) {
        ownerSnack(
          context,
          _evidenceResultMessage(l10n, result, false),
          error: _evidenceNeedsAttention(result),
        );
      }
    } on ApiException catch (error) {
      if (mounted) {
        final message = error.isNetworkError ? l10n.commonOffline : error.message;
        setState(() => _evidenceError = message);
        ownerSnack(context, message, error: true);
      }
    } catch (_) {
      if (mounted) {
        setState(() => _evidenceError = l10n.ownerEvidenceUploadFailed);
        ownerSnack(context, l10n.ownerEvidenceUploadFailed, error: true);
      }
    } finally {
      if (mounted) {
        setState(() {
          _evidenceBusy = false;
          _evidenceProgress = null;
        });
      }
    }
  }

  Future<void> _cropEvidence(PaymentItem item, PaymentEvidenceItem evidence) async {
    if (_evidenceBusy) return;
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    final l10n = AppLocalizations.of(context);
    if (businessId == null) return;
    final api = ref.read(ownerApiProvider);
    Uint8List bytes;
    try {
      bytes = await api.paymentEvidenceImage(businessId, item.id, evidence.id);
    } on ApiException catch (error) {
      if (mounted) {
        final message = error.isNetworkError ? l10n.commonOffline : error.message;
        setState(() => _evidenceError = message);
        ownerSnack(context, message, error: true);
      }
      return;
    } catch (_) {
      if (mounted) {
        setState(() => _evidenceError = l10n.ownerEvidenceImageFailed);
        ownerSnack(context, l10n.ownerEvidenceImageFailed, error: true);
      }
      return;
    }
    if (!mounted) return;
    final crop = await showDialog<Rect>(
      context: context,
      builder: (_) => EvidenceCropDialog(
        imageBytes: bytes,
        title: l10n.ownerEvidenceCropTitle,
        hint: l10n.ownerEvidenceCropHint,
        applyLabel: l10n.ownerEvidenceCropApply,
      ),
    );
    if (crop == null || !mounted) return;
    setState(() {
      _evidenceBusy = true;
      _evidenceError = null;
      _evidenceProgress = l10n.ownerEvidenceProcessingStage;
    });
    try {
      final result = await api.cropPaymentEvidence(
        businessId,
        item.id,
        evidence.id,
        left: crop.left,
        top: crop.top,
        width: crop.width,
        height: crop.height,
      );
      _invalidateEvidence();
      if (mounted) {
        ownerSnack(
          context,
          _evidenceResultMessage(l10n, result, false),
          error: _evidenceNeedsAttention(result),
        );
      }
    } on ApiException catch (error) {
      if (mounted) {
        final message = error.isNetworkError ? l10n.commonOffline : error.message;
        setState(() => _evidenceError = message);
        ownerSnack(context, message, error: true);
      }
    } catch (_) {
      if (mounted) {
        setState(() => _evidenceError = l10n.ownerEvidenceUploadFailed);
        ownerSnack(context, l10n.ownerEvidenceUploadFailed, error: true);
      }
    } finally {
      if (mounted) {
        setState(() {
          _evidenceBusy = false;
          _evidenceProgress = null;
        });
      }
    }
  }

  Future<void> _viewEvidenceImage(PaymentItem item, PaymentEvidenceItem evidence) {
    final l10n = AppLocalizations.of(context);
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    if (businessId == null) return Future.value();
    return showDialog<void>(
      context: context,
      builder: (dialogContext) => Dialog(
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              _EvidenceImagePreview(
                args: (
                  businessId: businessId,
                  paymentId: item.id,
                  evidenceId: evidence.id,
                ),
                height: 420,
              ),
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerRight,
                child: TextButton(
                  onPressed: () => Navigator.of(dialogContext).pop(),
                  child: Text(l10n.commonClose),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _reviewEvidence(PaymentEvidenceItem evidence) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final extracted = evidence.ocrExtractedData ?? const <String, dynamic>{};
    String? textOf(String key) {
      final value = extracted[key];
      if (value == null) return null;
      final text = '$value'.trim();
      return text.isEmpty ? null : text;
    }

    final comparison = evidence.comparisonResults;
    return showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(l10n.ownerEvidenceReview),
        content: SizedBox(
          width: double.maxFinite,
          child: SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  children: [
                    OwnerBadge(
                      '${l10n.ownerEvidenceStatus}: ${evidenceStatusLabel(l10n, evidence.evidenceMatchStatus)}',
                      color: OwnerBadge.colorFor(evidence.evidenceMatchStatus),
                    ),
                    if (evidence.ocrConfidence != null)
                      OwnerBadge(
                        'OCR ${(evidence.ocrConfidence! * 100).round()}%',
                        color: AppPalette.info,
                      ),
                  ],
                ),
                if (evidence.mismatchReasons.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  Text(l10n.ownerEvidenceMismatchReasons,
                      style: theme.textTheme.labelLarge?.copyWith(fontWeight: FontWeight.w800)),
                  const SizedBox(height: 4),
                  ...uniqueEvidenceReasonLabels(l10n, evidence.mismatchReasons).map(
                    (label) => Text(
                      '• $label',
                      style: theme.textTheme.bodySmall?.copyWith(color: AppPalette.danger),
                    ),
                  ),
                ],
                if (evidence.missingFields.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  Text(l10n.ownerEvidenceMissingFields,
                      style: theme.textTheme.labelLarge?.copyWith(fontWeight: FontWeight.w800)),
                  const SizedBox(height: 4),
                  ...uniqueEvidenceReasonLabels(l10n, evidence.missingFields).map(
                    (label) => Text(
                      '• $label',
                      style: theme.textTheme.bodySmall?.copyWith(color: AppPalette.warning),
                    ),
                  ),
                ],
                if (extracted.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  _EvidenceExtractedSummary(
                    evidence: evidence,
                    textOf: (_, key) => textOf(key),
                  ),
                ],
                if (comparison.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  Text(l10n.ownerEvidenceComparison,
                      style: theme.textTheme.labelLarge?.copyWith(fontWeight: FontWeight.w800)),
                  const SizedBox(height: 4),
                  ...comparison.map((row) {
                    final matched = row['matched'];
                    final reason = row['reason'] as String?;
                    final field = row['field'] as String?;
                    final label = matched == true
                        ? l10n.ownerEvidenceMatched
                        : matched == false
                            ? evidenceReasonLabel(l10n, reason ?? 'MISMATCHED')
                            : l10n.ownerEvidenceNotProvided;
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: Text(
                        '${evidenceComparisonFieldLabel(l10n, field)}: $label',
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: matched == true
                              ? AppPalette.success
                              : matched == false
                                  ? AppPalette.danger
                                  : AppPalette.warning,
                        ),
                      ),
                    );
                  }),
                ],
              ],
            ),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(),
            child: Text(l10n.commonClose),
          ),
        ],
      ),
    );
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

    await _run(() async {
      await ref.read(ownerApiProvider).verifyPayment(
            businessId,
            item.id,
            approved: decision,
            note: noteText,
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
    await _run(() async {
      await ref.read(ownerApiProvider).matchPaymentCustomer(
            businessId,
            item.id,
            customerId: customer.id,
          );
      if (mounted) ownerSnack(context, l10n.ownerPaymentUpdated);
    });
  }

  Future<void> _selectFsOrder(PaymentItem item) async {
    final businessId = ref.read(activeOwnerBusinessIdProvider);
    final l10n = AppLocalizations.of(context);
    if (businessId == null) return;
    final selected = await showModalBottomSheet<PaymentFsOrder>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _FsOrderPickerSheet(
        businessId: businessId,
        api: ref.read(ownerApiProvider),
      ),
    );
    if (selected == null || !mounted) return;
    await _run(() async {
      final updated = await ref.read(ownerApiProvider).selectPaymentFsOrder(
            businessId,
            item.id,
            fsOrderId: selected.id,
          );
      if (mounted) {
        ownerSnack(
          context,
          updated.isRewarded
              ? '${l10n.ownerPaymentRewardSuccess} (+${updated.coinsAwarded})'
              : l10n.ownerFsNoSelected,
        );
      }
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
    final receivingAccounts =
        ref.watch(ownerReceivingAccountsProvider(businessId)).value ??
            const <PaymentReceivingAccount>[];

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
                          '${l10n.ownerRewardStatus}: ${rewardStatusLabel(l10n, item.rewardStatus)}',
                          color: item.isRewarded
                              ? AppPalette.success
                              : item.isRewardFailed
                                  ? AppPalette.danger
                                  : AppPalette.info,
                        ),
                        OwnerBadge(
                          paymentSourceLabel(l10n, item.source),
                          color: AppPalette.info,
                        ),
                        if (item.autoMatchedByName)
                          OwnerBadge(l10n.ownerAutoMatchedByName, color: AppPalette.info),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
              Builder(
                builder: (context) {
                  final outgoing = _isOutgoingItem(item);
                  final duplicate = _isDuplicateItem(item);
                  final reason = _primaryReasonLabel(l10n, item);
                  final canConfigureReceiver =
                      _needsReceivingAccountFix(item) &&
                      !outgoing &&
                      !duplicate &&
                      !item.isRewarded &&
                      !item.isIgnored;
                  final canProcess = !outgoing &&
                      !duplicate &&
                      item.isVerified &&
                      item.isMatched &&
                      item.hasFsOrder &&
                      !item.isRewarded &&
                      !item.isNoReward &&
                      !item.isReversed &&
                      !item.isIgnored &&
                      (item.isRewardFailed ||
                          item.failureReason == 'SIMILAR_SCAN_PAYMENT_FOUND');
                  final canReviewManual = !outgoing &&
                      !duplicate &&
                      !item.isRewarded &&
                      !item.isIgnored &&
                      !(item.isVerified && item.isMatched) &&
                      !item.isReversed;
                  final canIgnore = !outgoing &&
                      !duplicate &&
                      !item.isIgnored &&
                      !item.isRewarded &&
                      !item.isReversed;
                  final actions = <Widget>[
                    if (canConfigureReceiver)
                      FilledButton.icon(
                        onPressed: () => context.push(
                          '/owner/receiving-accounts?provider=${item.providerId}',
                        ),
                        icon: const Icon(Icons.account_balance_outlined, size: 18),
                        label: Text(l10n.ownerActionConfigureReceiving),
                      ),
                    if (item.needsCustomer && !outgoing && !duplicate) ...[
                      OutlinedButton.icon(
                        onPressed: _busy ? null : () => _match(item),
                        icon: const Icon(Icons.link_rounded, size: 18),
                        label: Text(l10n.ownerMatchCustomer),
                      ),
                      OutlinedButton.icon(
                        onPressed: _busy ? null : () => _register(item),
                        icon: const Icon(Icons.person_add_alt_rounded, size: 18),
                        label: Text(l10n.ownerRegisterCustomer),
                      ),
                    ],
                    if (canProcess)
                      FilledButton.icon(
                        onPressed: _busy ? null : () => _process(item),
                        icon: const Icon(Icons.auto_awesome_rounded, size: 18),
                        label: Text(
                          item.isRewardFailed
                              ? l10n.ownerRetryProcessing
                              : l10n.ownerProcessReward,
                        ),
                      ),
                    if (canReviewManual)
                      OutlinedButton.icon(
                        onPressed: () => context.push('/owner/scan-payment'),
                        icon: const Icon(Icons.document_scanner_outlined, size: 18),
                        label: Text(l10n.ownerActionRescan),
                      ),
                    if (canReviewManual && item.source != 'SMS')
                      OutlinedButton.icon(
                        onPressed: _evidenceBusy
                            ? null
                            : () => _pickEvidence(item, ImageSource.gallery),
                        icon: const Icon(Icons.upload_file_rounded, size: 18),
                        label: Text(l10n.ownerActionUploadEvidence),
                      ),
                    if (canIgnore)
                      TextButton.icon(
                        onPressed: _busy ? null : () => _ignore(item),
                        icon: const Icon(Icons.block_rounded, size: 18),
                        label: Text(l10n.ownerIgnorePayment),
                      ),
                  ];
                  return OwnerCard(
                    color: _primaryStatusColor(item).withValues(alpha: 0.05),
                    borderColor: _primaryStatusColor(item).withValues(alpha: 0.4),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Icon(
                              outgoing || duplicate
                                  ? Icons.error_outline_rounded
                                  : item.isVerified
                                      ? Icons.verified_outlined
                                      : Icons.fact_check_outlined,
                              color: _primaryStatusColor(item),
                              size: 20,
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                _primaryStatusLabel(l10n, item),
                                style: theme.textTheme.titleSmall?.copyWith(
                                  fontWeight: FontWeight.w800,
                                  color: _primaryStatusColor(item),
                                ),
                              ),
                            ),
                          ],
                        ),
                        if (reason != null && reason.trim().isNotEmpty) ...[
                          const SizedBox(height: 6),
                          Text(reason, style: theme.textTheme.bodySmall),
                        ],
                        if (actions.isNotEmpty) ...[
                          const SizedBox(height: 10),
                          Text(
                            l10n.ownerNextAction,
                            style: theme.textTheme.labelMedium?.copyWith(
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                          const SizedBox(height: 8),
                          Wrap(spacing: 8, runSpacing: 8, children: actions),
                        ],
                      ],
                    ),
                  );
                },
              ),
              const SizedBox(height: 14),
              OwnerCard(
                child: Column(
                  children: [
                    _Row(label: l10n.ownerPaymentProvider, value: item.providerName),
                    if (item.source == 'SMS' && item.senderId.trim().isNotEmpty)
                      _Row(label: l10n.ownerEvidenceSender, value: item.senderId),
                    _Row(
                      label: l10n.scanSourceLabel,
                      value: paymentSourceLabel(l10n, item.source),
                    ),
                    _Row(
                      label: l10n.ownerTransactionRef,
                      value: item.transactionRef ?? l10n.scanNoReference,
                    ),
                    _Row(
                      label: l10n.ownerTransactionDate,
                      value: item.transactionDate != null && item.transactionTimeUnknown
                          ? l10n.scanDateOnly(item.transactionDate!)
                          : item.scanDateIssue == 'MISSING'
                              ? l10n.scanTimeNotSet
                              : OwnerFormat.dateTime(item.transactionAt),
                    ),
                    _Row(
                      label: item.source == 'SMS'
                          ? l10n.ownerReceivedDate
                          : l10n.scanUploadedAt,
                      value: OwnerFormat.dateTime(item.receivedAt),
                    ),
                    if (item.scannedByName != null)
                      _Row(label: l10n.scanScannedBy, value: item.scannedByName!),
                    if (item.scannedAt != null)
                      _Row(
                        label: l10n.scanScannedAt,
                        value: OwnerFormat.dateTime(item.scannedAt),
                      ),
                    if (item.receiverName != null ||
                        item.receiverAccountMasked != null ||
                        item.receiverMatchStatus != null) ...[
                      _Row(
                        label: l10n.ownerDetectedReceiver,
                        value: [
                          if (item.receiverName != null) item.receiverName!,
                          if (item.receiverAccountMasked != null)
                            item.receiverAccountMasked!,
                        ].join('\n').trim().isEmpty
                            ? l10n.ownerNotMatched
                            : [
                                if (item.receiverName != null) item.receiverName!,
                                if (item.receiverAccountMasked != null)
                                  item.receiverAccountMasked!,
                              ].join('\n'),
                      ),
                      if (item.receiverMatchStatus != null)
                        _Row(
                          label: l10n.scanReceiverCheck,
                          value: receiverMatchLabel(l10n, item.receiverMatchStatus),
                        ),
                    ],
                    _Row(
                      label: l10n.ownerConfiguredAccount,
                      value: () {
                        final accounts = _accountsForProvider(
                          receivingAccounts,
                          item.providerId,
                        );
                        return accounts.isEmpty
                            ? l10n.ownerConfiguredAccountNone
                            : accounts
                                .map(
                                  (account) =>
                                      '${account.receiverName}\n${account.accountMasked}',
                                )
                                .join('\n\n');
                      }(),
                    ),
                    if (item.source != 'SMS' || item.scannedAt != null)
                      _Row(
                        label: l10n.scanSmsMatched,
                        value: item.smsMatched
                            ? l10n.scanNotMatchedYes
                            : l10n.scanNotMatchedNo,
                      ),
                    _Row(
                      label: l10n.ownerPayerDetected,
                      value: [
                        if (item.payerName != null) item.payerName!,
                        if (item.payerPhone != null) item.payerPhone!,
                      ].join('\n').trim().isEmpty
                          ? l10n.ownerUnknownCustomer
                          : [
                              if (item.payerName != null) item.payerName!,
                              if (item.payerPhone != null) item.payerPhone!,
                            ].join('\n'),
                    ),
                    _Row(
                      label: l10n.ownerMatchedCustomer,
                      value: item.matchedCustomerId == null
                          ? l10n.ownerNotMatched
                          : [
                              if (item.matchedCustomerName != null)
                                item.matchedCustomerName!
                              else
                                l10n.ownerUnknownCustomer,
                              if (item.matchedCustomerPhone != null)
                                OwnerFormat.phone(item.matchedCustomerPhone!),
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
                    if (item.failureReason != null)
                      _Row(
                        label: l10n.ownerReason,
                        value: paymentReasonLabel(l10n, item.failureReason!),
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
              if (item.receiptUrl != null && item.receiptUrl!.trim().isNotEmpty) ...[
                const SizedBox(height: 14),
                OwnerReceiptLinkCard(receiptUrl: item.receiptUrl!),
              ],
              const SizedBox(height: 14),
              _FsOrderSection(
                item: item,
                busy: _busy,
                canSelect: !_isOutgoingItem(item) &&
                    !_isDuplicateItem(item) &&
                    !item.isRewarded &&
                    !item.isIgnored &&
                    !item.isReversed,
                onSelect: () => _selectFsOrder(item),
              ),
              ...[
                const SizedBox(height: 14),
                _PaymentEvidenceSection(
                  item: item,
                  businessId: businessId,
                  busy: _evidenceBusy,
                  progress: _evidenceProgress,
                  error: _evidenceError,
                  onPickGallery: () => _pickEvidence(item, ImageSource.gallery),
                  onPickCamera: () => _pickEvidence(item, ImageSource.camera),
                  onRetry: (evidence) => _retryEvidenceOcr(item, evidence),
                  onCrop: (evidence) => _cropEvidence(item, evidence),
                  onViewImage: (evidence) => _viewEvidenceImage(item, evidence),
                  onReview: _reviewEvidence,
                ),
              ],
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
                          '${l10n.ownerPaymentDetails} · ${paymentWorkflowStatusLabel(l10n, item)}',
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
                        text: paymentReasonLabel(l10n, item.failureReason!),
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
              if (!item.isIgnored &&
                  !_isDuplicateItem(item) &&
                  !_isOutgoingItem(item)) ...[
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
                      item.isRewardFailed &&
                      item.hasFsOrder &&
                      item.isVerified &&
                      item.isMatched) ...[
                    const SizedBox(height: 10),
                    FilledButton.icon(
                      onPressed: _busy ? null : () => _process(item),
                      icon: const Icon(Icons.refresh_rounded),
                      label: Text(l10n.ownerRetryProcessing),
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

class _FsOrderSection extends StatelessWidget {
  const _FsOrderSection({
    required this.item,
    required this.busy,
    required this.canSelect,
    required this.onSelect,
  });

  final PaymentItem item;
  final bool busy;
  final bool canSelect;
  final VoidCallback onSelect;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final hasOrder = item.hasFsOrder;
    final guest = {
      if (item.fsOrderGuestName != null && item.fsOrderGuestName!.trim().isNotEmpty)
        item.fsOrderGuestName!,
      if (item.matchedCustomerName != null) item.matchedCustomerName!,
    }.join(' / ');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        OwnerSectionTitle(l10n.ownerFsNoSectionTitle),
        OwnerCard(
          color: AppPalette.info.withValues(alpha: 0.04),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(
                    Icons.confirmation_number_outlined,
                    size: 18,
                    color: theme.colorScheme.primary,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      l10n.ownerFsNoLabel,
                      style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                    ),
                  ),
                  if (hasOrder)
                    OwnerBadge(
                      item.fsOrderStatus ?? 'OPEN',
                      color: AppPalette.info,
                    ),
                ],
              ),
              const SizedBox(height: 6),
              if (hasOrder) ...[
                _Row(label: l10n.ownerFsNoLabel, value: item.fsNo!),
                if (guest.trim().isNotEmpty)
                  _Row(label: l10n.ownerFsNoGuest, value: guest),
                if (item.fsOrderOrderInfo != null && item.fsOrderOrderInfo!.trim().isNotEmpty)
                  _Row(label: l10n.ownerFsNoInfo, value: item.fsOrderOrderInfo!),
                if (item.fsOrderStatus != null)
                  _Row(label: l10n.ownerFsNoStatus, value: item.fsOrderStatus!),
                const SizedBox(height: 4),
                Text(
                  l10n.ownerFsNoSelected,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: AppPalette.success,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ] else ...[
                Text(
                  l10n.ownerFsNoRequiredHint,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: AppPalette.warning,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  l10n.ownerFsNoEmptyHint,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
                  ),
                ),
                if (canSelect) ...[
                  const SizedBox(height: 10),
                  FilledButton.icon(
                    onPressed: busy ? null : onSelect,
                    icon: const Icon(Icons.search_rounded, size: 18),
                    label: Text(l10n.ownerFsNoSelect),
                  ),
                ],
              ],
            ],
          ),
        ),
      ],
    );
  }
}

class _FsOrderPickerSheet extends StatefulWidget {
  const _FsOrderPickerSheet({required this.businessId, required this.api});

  final String businessId;
  final OwnerApi api;

  @override
  State<_FsOrderPickerSheet> createState() => _FsOrderPickerSheetState();
}

class _FsOrderPickerSheetState extends State<_FsOrderPickerSheet> {
  final TextEditingController _search = TextEditingController();
  late Future<List<PaymentFsOrder>> _future;

  @override
  void initState() {
    super.initState();
    _future = _load();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<List<PaymentFsOrder>> _load() =>
      widget.api.fsOrders(widget.businessId, search: _search.text, active: true, limit: 50);

  void _reload() => setState(() => _future = _load());

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return SafeArea(
      child: SizedBox(
        height: MediaQuery.of(context).size.height * 0.78,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                l10n.ownerFsNoSelect,
                style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _search,
                decoration: InputDecoration(
                  hintText: l10n.ownerFsNoSearchHint,
                  prefixIcon: const Icon(Icons.search_rounded, size: 20),
                ),
                onChanged: (_) => _reload(),
              ),
              const SizedBox(height: 10),
              Expanded(
                child: FutureBuilder<List<PaymentFsOrder>>(
                  future: _future,
                  builder: (context, snapshot) {
                    if (snapshot.connectionState == ConnectionState.waiting) {
                      return const Center(child: CircularProgressIndicator());
                    }
                    if (snapshot.hasError) {
                      return ErrorView(
                        message: messageForError(context, snapshot.error!),
                        onRetry: _reload,
                      );
                    }
                    final orders = snapshot.data ?? const <PaymentFsOrder>[];
                    if (orders.isEmpty) {
                      return OwnerEmptyState(
                        icon: Icons.confirmation_number_outlined,
                        title: l10n.ownerFsNoNotFound,
                        body: l10n.ownerFsNoEmptyHint,
                      );
                    }
                    return ListView.separated(
                      itemCount: orders.length,
                      separatorBuilder: (_, _) => const Divider(height: 1),
                      itemBuilder: (_, index) {
                        final order = orders[index];
                        final linked = order.linkedPaymentId != null;
                        final unavailable = !order.eligible || linked;
                        final subtitle = [
                          if ((order.guestName ?? order.customerName ?? '').trim().isNotEmpty)
                            order.guestName ?? order.customerName!,
                          if ((order.customerPhone ?? '').trim().isNotEmpty) order.customerPhone!,
                          if ((order.orderInfo ?? '').trim().isNotEmpty) order.orderInfo!,
                          '${order.orderStatus} · ${order.active ? l10n.ownerFsNoActive : l10n.ownerFsNoInactive}',
                        ].join(' · ');
                        return ListTile(
                          contentPadding: EdgeInsets.zero,
                          enabled: !unavailable,
                          title: Text(
                            order.fsNo,
                            style: const TextStyle(fontWeight: FontWeight.w700),
                          ),
                          subtitle: Text(
                            linked ? '${l10n.ownerFsNoAlreadyLinked} · $subtitle' : subtitle,
                            maxLines: 3,
                            overflow: TextOverflow.ellipsis,
                          ),
                          trailing: unavailable
                              ? Icon(
                                  linked ? Icons.link_off_rounded : Icons.block_rounded,
                                  size: 20,
                                  color: AppPalette.warning,
                                )
                              : const Icon(Icons.chevron_right_rounded),
                          onTap: unavailable
                              ? null
                              : () => Navigator.of(context).pop(order),
                        );
                      },
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _EvidenceImagePreview extends ConsumerWidget {
  const _EvidenceImagePreview({required this.args, this.height = 180});

  final ({String businessId, String paymentId, String evidenceId}) args;
  final double height;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final bytesAsync = ref.watch(ownerPaymentEvidenceImageProvider(args));
    return ClipRRect(
      borderRadius: BorderRadius.circular(AppRadius.md),
      child: Container(
        height: height,
        width: double.infinity,
        color: theme.colorScheme.surfaceContainerHighest.withValues(alpha: 0.35),
        child: bytesAsync.when(
          data: (bytes) => Image.memory(bytes, fit: BoxFit.contain),
          loading: () => const Center(child: CircularProgressIndicator(strokeWidth: 2)),
          error: (_, _) => Center(
            child: Text(
              l10n.ownerEvidenceImageFailed,
              style: theme.textTheme.bodySmall?.copyWith(color: AppPalette.danger),
            ),
          ),
        ),
      ),
    );
  }
}

class _PaymentEvidenceSection extends ConsumerWidget {
  const _PaymentEvidenceSection({
    required this.item,
    required this.businessId,
    required this.busy,
    required this.progress,
    required this.error,
    required this.onPickGallery,
    required this.onPickCamera,
    required this.onRetry,
    required this.onCrop,
    required this.onViewImage,
    required this.onReview,
  });

  final PaymentItem item;
  final String businessId;
  final bool busy;
  final String? progress;
  final String? error;
  final VoidCallback onPickGallery;
  final VoidCallback onPickCamera;
  final void Function(PaymentEvidenceItem evidence) onRetry;
  final void Function(PaymentEvidenceItem evidence) onCrop;
  final void Function(PaymentEvidenceItem evidence) onViewImage;
  final void Function(PaymentEvidenceItem evidence) onReview;

  String? _text(Map<String, dynamic>? data, String key) {
    final value = data?[key];
    if (value == null) return null;
    final text = '$value'.trim();
    return text.isEmpty ? null : text;
  }

  PaymentEvidenceItem? _firstWhere(
    List<PaymentEvidenceItem> items,
    bool Function(PaymentEvidenceItem) test,
  ) {
    for (final item in items) {
      if (test(item)) return item;
    }
    return null;
  }

  String _dualExplanation(
    AppLocalizations l10n,
    PaymentItem item,
    PaymentEvidenceItem? customerEvidence,
  ) {
    final trusted = item.hasTrustedOwnerEvidence;
    if (!trusted && customerEvidence == null) {
      return l10n.ownerEvidenceNoCustomerEvidence;
    }
    final status = customerEvidence?.evidenceMatchStatus ??
        (item.evidenceStatus == 'NOT_PROVIDED' ? null : item.evidenceStatus);
    if (status == 'MISMATCHED') return l10n.ownerEvidenceDualMismatch;
    if (trusted) {
      if (customerEvidence == null) return l10n.ownerEvidenceOwnerOnly;
      if (status == 'MATCHED') return l10n.ownerEvidenceDualMatched;
      return l10n.ownerEvidenceDualMissingOwner;
    }
    final awaitingOwner = customerEvidence != null &&
        status == 'MANUAL_REVIEW' &&
        customerEvidence.mismatchReasons.isEmpty &&
        customerEvidence.missingFields.contains('OWNER_RECEIVER_EVIDENCE');
    if (awaitingOwner ||
        status == 'PENDING' ||
        status == 'PROCESSING' ||
        status == 'MATCHED') {
      return l10n.ownerEvidenceDualAwaitingOwner;
    }
    return l10n.ownerEvidenceDualMissingOwner;
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final evidenceAsync = ref.watch(
      ownerPaymentEvidenceProvider((businessId: businessId, paymentId: item.id)),
    );
    final summary = evidenceAsync.value;
    final items = summary?.items ?? const <PaymentEvidenceItem>[];
    final customerEvidence = _firstWhere(items, (e) => e.isCustomerPayerEvidence) ??
        _firstWhere(
          items,
          (e) => e.evidenceRole == null && !e.isOwnerReceiverEvidence,
        );
    final ownerScreenshotEvidence = _firstWhere(items, (e) => e.isOwnerReceiverEvidence);
    final latest = customerEvidence ?? summary?.latest;
    final trusted = item.hasTrustedOwnerEvidence;
    final sender = [
      if (item.payerName != null)
        item.payerName!
      else if (item.customerName != null)
        item.customerName!,
      if (item.payerPhone != null)
        item.payerPhone!
      else if (item.customerPhone != null)
        OwnerFormat.phone(item.customerPhone!),
    ].join('\n');
    final receiver = [
      if (item.receiverName != null) item.receiverName!,
      if (item.receiverAccountMasked != null) item.receiverAccountMasked!,
    ].join('\n');
    final data = customerEvidence?.ocrExtractedData;
    final customerName = _text(data, 'senderName') ??
        item.payerName ??
        item.customerName ??
        item.matchedCustomerName;
    final customerAmount = _text(data, 'amountEtb') ?? item.amountEtb;
    final customerDirection = _text(data, 'direction') ??
        (customerEvidence == null
            ? null
            : customerEvidence.isCustomerPayerEvidence
                ? 'OUTGOING'
                : null);
    final customerRef = _text(data, 'transactionRef') ?? item.transactionRef;
    final explanation = _dualExplanation(l10n, item, customerEvidence);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        OwnerSectionTitle(l10n.ownerEvidenceSectionTitle),
        OwnerCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(Icons.account_balance_outlined,
                      size: 18, color: theme.colorScheme.primary),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      l10n.evidenceRoleOwnerReceiver,
                      style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  OwnerBadge(
                    trusted
                        ? l10n.ownerEvidenceTrustedSmsVerified
                        : l10n.ownerEvidenceAwaitingOwnerSms,
                    color: trusted ? AppPalette.success : AppPalette.warning,
                  ),
                  if (ownerScreenshotEvidence != null)
                    OwnerBadge(
                      '${l10n.ownerEvidenceStatus}: ${evidenceStatusLabel(l10n, ownerScreenshotEvidence.evidenceMatchStatus)}',
                      color: OwnerBadge.colorFor(ownerScreenshotEvidence.evidenceMatchStatus),
                    ),
                ],
              ),
              const SizedBox(height: 8),
              _Row(
                label: l10n.ownerEvidenceTrustedSmsStatus,
                value: trusted
                    ? l10n.ownerEvidenceTrustedSmsVerified
                    : l10n.ownerEvidenceAwaitingOwnerSms,
              ),
              _Row(
                label: l10n.ownerEvidenceDirection,
                value: trusted
                    ? evidenceDirectionLabel(l10n, 'RECEIVED')
                    : evidenceDirectionLabel(l10n, 'UNKNOWN'),
              ),
              _Row(
                label: l10n.ownerEvidenceSender,
                value: sender.isEmpty ? l10n.ownerUnknownCustomer : sender,
              ),
              _Row(label: l10n.ownerEvidenceCustomerAmount, value: OwnerFormat.etb(item.amountEtb)),
              _Row(
                label: l10n.ownerTransactionRef,
                value: item.transactionRef ?? l10n.scanNoReference,
              ),
              _Row(
                label: l10n.ownerEvidenceReceiverAccount,
                value: receiver.isEmpty ? l10n.ownerEvidenceNotProvided : receiver,
              ),
              _Row(
                label: l10n.ownerPaymentStatus,
                value: paymentWorkflowStatusLabel(l10n, item),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),
        OwnerCard(
          color: AppPalette.info.withValues(alpha: 0.04),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(Icons.person_pin_circle_outlined,
                      size: 18, color: theme.colorScheme.primary),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      l10n.evidenceRoleCustomerPayer,
                      style: theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  OwnerBadge(
                    '${l10n.ownerEvidenceStatus}: ${evidenceStatusLabel(l10n, customerEvidence?.evidenceMatchStatus ?? item.evidenceStatus)}',
                    color: OwnerBadge.colorFor(
                      customerEvidence?.evidenceMatchStatus ?? item.evidenceStatus,
                    ),
                  ),
                  if (customerEvidence?.ocrConfidence != null)
                    OwnerBadge(
                      'OCR ${(customerEvidence!.ocrConfidence! * 100).round()}%',
                      color: AppPalette.info,
                    ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                l10n.ownerEvidenceOptionalNotice,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: AppPalette.info,
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                explanation,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: customerEvidence?.evidenceMatchStatus == 'MATCHED'
                      ? AppPalette.success
                      : customerEvidence?.evidenceMatchStatus == 'MISMATCHED'
                          ? AppPalette.danger
                          : theme.colorScheme.onSurface.withValues(alpha: 0.75),
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 8),
              if (customerEvidence != null) ...[
                _Row(
                  label: l10n.ownerEvidenceCustomerName,
                  value: customerName ?? l10n.ownerUnknownCustomer,
                ),
                _Row(
                  label: l10n.ownerEvidenceCustomerAmount,
                  value: OwnerFormat.etb(customerAmount),
                ),
                _Row(
                  label: l10n.ownerEvidenceCustomerDirection,
                  value: customerDirection == null
                      ? l10n.evidenceDirectionUnknown
                      : evidenceDirectionLabel(l10n, customerDirection),
                ),
                _Row(
                  label: l10n.ownerEvidenceCustomerReference,
                  value: customerRef ?? l10n.scanNoReference,
                ),
                _Row(
                  label: l10n.ownerEvidenceCustomerProvider,
                  value: item.providerName,
                ),
                if (customerEvidence.ocrConfidence != null)
                  _Row(
                    label: l10n.ownerEvidenceCustomerOcrConfidence,
                    value: '${(customerEvidence.ocrConfidence! * 100).round()}%',
                  ),
                _Row(
                  label: l10n.ownerEvidenceCustomerEvidenceStatus,
                  value: evidenceStatusLabel(l10n, customerEvidence.evidenceMatchStatus),
                ),
                const SizedBox(height: 8),
              ],
              if (busy) ...[
                const LinearProgressIndicator(),
                const SizedBox(height: 6),
                Text(
                  progress ?? l10n.ownerEvidenceUploading,
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
                  ),
                ),
                const SizedBox(height: 8),
              ],
              if (error != null) ...[
                Text(
                  error!,
                  style: theme.textTheme.bodySmall?.copyWith(color: AppPalette.danger),
                ),
                const SizedBox(height: 8),
              ],
              if (evidenceAsync.isLoading && summary == null)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 10),
                  child: LinearProgressIndicator(),
                )
              else if (evidenceAsync.hasError && summary == null)
                Text(
                  l10n.ownerEvidenceImageFailed,
                  style: theme.textTheme.bodySmall?.copyWith(color: AppPalette.danger),
                )
              else if (customerEvidence == null)
                Text(
                  trusted
                      ? l10n.ownerEvidenceNoCustomerEvidence
                      : l10n.ownerEvidenceNoCustomerEvidence,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                  ),
                )
              else ...[
                InkWell(
                  borderRadius: BorderRadius.circular(AppRadius.md),
                  onTap: busy ? null : () => onViewImage(customerEvidence),
                  child: _EvidenceImagePreview(
                    args: (
                      businessId: businessId,
                      paymentId: item.id,
                      evidenceId: customerEvidence.id,
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                _EvidenceExtractedSummary(evidence: customerEvidence, textOf: _text),
                if (customerEvidence.mismatchReasons.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  ...uniqueEvidenceReasonLabels(l10n, customerEvidence.mismatchReasons).map(
                    (label) => Padding(
                      padding: const EdgeInsets.only(bottom: 3),
                      child: Text(
                        '• $label',
                        style: theme.textTheme.bodySmall?.copyWith(color: AppPalette.danger),
                      ),
                    ),
                  ),
                ],
                if (customerEvidence.missingFields.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  ...uniqueEvidenceReasonLabels(l10n, customerEvidence.missingFields).map(
                    (label) => Padding(
                      padding: const EdgeInsets.only(bottom: 3),
                      child: Text(
                        '• $label',
                        style: theme.textTheme.bodySmall?.copyWith(color: AppPalette.warning),
                      ),
                    ),
                  ),
                ],
              ],
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  FilledButton.icon(
                    onPressed: busy ? null : onPickGallery,
                    icon: const Icon(Icons.upload_file_rounded, size: 18),
                    label: Text(l10n.ownerEvidenceUploadScreenshot),
                  ),
                  OutlinedButton.icon(
                    onPressed: busy ? null : onPickCamera,
                    icon: const Icon(Icons.photo_camera_outlined, size: 18),
                    label: Text(l10n.ownerEvidenceTakePhoto),
                  ),
                  if (latest != null)
                    OutlinedButton.icon(
                      onPressed: busy ? null : () => onViewImage(latest),
                      icon: const Icon(Icons.image_outlined, size: 18),
                      label: Text(l10n.ownerEvidenceViewUploaded),
                    ),
                  if (latest != null)
                    OutlinedButton.icon(
                      onPressed: busy ? null : () => onCrop(latest),
                      icon: const Icon(Icons.crop_rounded, size: 18),
                      label: Text(l10n.ownerEvidenceCrop),
                    ),
                  if (latest != null && latest.canRetryOcr)
                    OutlinedButton.icon(
                      onPressed: busy ? null : () => onRetry(latest),
                      icon: const Icon(Icons.refresh_rounded, size: 18),
                      label: Text(l10n.ownerEvidenceRetryOcr),
                    ),
                  if (latest != null)
                    TextButton.icon(
                      onPressed: busy ? null : () => onReview(latest),
                      icon: const Icon(Icons.fact_check_outlined, size: 18),
                      label: Text(l10n.ownerEvidenceReview),
                    ),
                ],
              ),
              if (latest != null) ...[
                const SizedBox(height: 6),
                Text(
                  '${OwnerFormat.dateTime(latest.createdAt)} Â· ${evidenceStatusLabel(l10n, latest.evidenceMatchStatus)}',
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: theme.colorScheme.onSurface.withValues(alpha: 0.5),
                  ),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}

class _EvidenceExtractedSummary extends StatelessWidget {
  const _EvidenceExtractedSummary({required this.evidence, required this.textOf});

  final PaymentEvidenceItem evidence;
  final String? Function(Map<String, dynamic>? data, String key) textOf;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final data = evidence.ocrExtractedData;
    final directionValue = textOf(data, 'direction');
    final statusValue = textOf(data, 'transactionStatus');
    final rows = <(String, String?)>[
      (l10n.ownerTransactionRef, textOf(data, 'transactionRef')),
      (l10n.ownerPaymentAmount, textOf(data, 'amountEtb')),
      (l10n.ownerEvidenceSender, textOf(data, 'senderName')),
      (l10n.ownerEvidenceSenderPhone, textOf(data, 'senderPhone')),
      (l10n.ownerEvidenceReceiver, textOf(data, 'receiverName')),
      (l10n.ownerEvidenceReceiverAccount, textOf(data, 'receiverAccount')),
      (l10n.ownerTransactionDate, textOf(data, 'transactionDate') ?? textOf(data, 'transactionAt')),
      (
        l10n.ownerEvidenceDirection,
        directionValue == null ? null : evidenceDirectionLabel(l10n, directionValue),
      ),
      (
        l10n.ownerEvidenceTransactionStatus,
        statusValue == null ? null : evidenceTransactionStatusLabel(l10n, statusValue),
      ),
    ].where((row) => row.$2 != null).toList(growable: false);
    final ocrText = evidence.ocrText?.trim();
    if (rows.isEmpty && (ocrText == null || ocrText.isEmpty)) {
      return const SizedBox.shrink();
    }
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (rows.isNotEmpty) ...[
          Text(
            l10n.ownerEvidenceExtracted,
            style: theme.textTheme.labelLarge?.copyWith(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 4),
          ...rows.map((row) => _Row(label: row.$1, value: row.$2!)),
        ],
        if (ocrText != null && ocrText.isNotEmpty) ...[
          const SizedBox(height: 8),
          Text(
            l10n.ownerEvidenceExtractedText,
            style: theme.textTheme.labelLarge?.copyWith(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 4),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: theme.colorScheme.surfaceContainerHighest.withValues(alpha: 0.35),
              borderRadius: BorderRadius.circular(10),
            ),
            child: SelectableText(
              ocrText,
              style: theme.textTheme.bodySmall?.copyWith(height: 1.35),
            ),
          ),
        ],
      ],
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
