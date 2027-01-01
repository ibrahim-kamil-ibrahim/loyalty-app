import 'package:flutter/material.dart';

import '../../../core/theme/app_design.dart';
import '../../../l10n/generated/app_localizations.dart';
import '../domain/payment_models.dart';

/// Localized labels for the five Scan Payment result states.
String scanStatusLabel(AppLocalizations l10n, String status) =>
    switch (status.toUpperCase()) {
      'WAITING_FOR_SMS' => l10n.scanStatusWaiting,
      'NEEDS_OWNER_REVIEW' => l10n.scanStatusNeedsReview,
      'REWARDED' => l10n.scanStatusRewarded,
      'ALREADY_REWARDED' => l10n.scanStatusAlreadyRewarded,
      'REJECTED' => l10n.scanStatusRejected,
      _ => l10n.scanStatusNeedsReview,
    };

Color scanStatusColor(String status) => switch (status.toUpperCase()) {
      'WAITING_FOR_SMS' => AppPalette.info,
      'NEEDS_OWNER_REVIEW' => AppPalette.warning,
      'REWARDED' => AppPalette.success,
      'ALREADY_REWARDED' => AppPalette.primary,
      'REJECTED' => AppPalette.danger,
      _ => AppPalette.warning,
    };

/// Localized labels for the single official-receipt verification result.
String receiptOutcomeLabel(AppLocalizations l10n, String outcome) =>
    switch (outcome.toUpperCase()) {
      'VERIFIED' => l10n.receiptOutcomeVerified,
      'MISMATCH' => l10n.receiptOutcomeMismatch,
      'DUPLICATE' => l10n.receiptOutcomeDuplicate,
      'MANUAL_REVIEW' => l10n.receiptOutcomeManualReview,
      _ => l10n.receiptOutcomeManualReview,
    };

Color receiptOutcomeColor(String outcome) => switch (outcome.toUpperCase()) {
      'VERIFIED' => AppPalette.success,
      'MISMATCH' => AppPalette.danger,
      'DUPLICATE' => AppPalette.primary,
      'MANUAL_REVIEW' => AppPalette.warning,
      _ => AppPalette.warning,
    };

String receiptReasonLabel(AppLocalizations l10n, String code) =>
    switch (code.toUpperCase()) {
      'RECEIPT_REFERENCE_MISMATCH' => l10n.receiptReasonReferenceMismatch,
      'RECEIPT_AMOUNT_MISMATCH' => l10n.receiptReasonAmountMismatch,
      'RECEIPT_TIME_MISMATCH' || 'RECEIPT_DATE_MISMATCH' => l10n.receiptReasonDateMismatch,
      'RECEIPT_PAYER_MISMATCH' => l10n.receiptReasonPayerMismatch,
      'RECEIPT_RECEIVER_MISMATCH' ||
      'RECEIVER_ACCOUNT_MISMATCH' ||
      'RECEIVER_NAME_MISMATCH' ||
      'RECEIVER_MISMATCH' =>
        l10n.receiptReasonReceiverMismatch,
      'RECEIVER_ACCOUNT_NOT_CONFIGURED' => l10n.receiptReasonReceiverNotConfigured,
      'RECEIVER_NOT_IDENTIFIED' || 'RECEIVER_MATCH_UNVERIFIED' =>
        l10n.receiptReasonReceiverUnclear,
      'RECEIPT_LINK_MISSING' => l10n.receiptReasonLinkMissing,
      'MISSING_DATE' => l10n.receiptReasonDateMissing,
      'MISSING_REFERENCE' => l10n.receiptReasonReferenceMissing,
      'PAYMENT_TOO_OLD' => l10n.receiptReasonPaymentOld,
      'PAYMENT_DATE_IN_FUTURE' => l10n.receiptReasonPaymentFuture,
      'PAYMENT_NOT_SUCCESSFUL' => l10n.receiptReasonPaymentNotSuccessful,
      'PAYER_NOT_IDENTIFIED' ||
      'PAYER_NOT_MATCHED' ||
      'PAYER_AMBIGUOUS' =>
        l10n.receiptReasonPayerReview,
      'DUPLICATE_REFERENCE' => l10n.receiptReasonDuplicateReference,
      'RECEIPT_HOST_NOT_ALLOWED' ||
      'RECEIPT_URL_INVALID' ||
      'RECEIPT_URL_UNSUPPORTED_SCHEME' ||
      'RECEIPT_URL_USERINFO_NOT_ALLOWED' ||
      'RECEIPT_URL_IP_OR_LOCALHOST_NOT_ALLOWED' ||
      'RECEIPT_URL_PATH_NOT_ALLOWED' =>
        l10n.receiptReasonLinkNotOfficial,
      'RECEIPT_SOURCE_DISABLED' || 'RECEIPT_PAGE_PARSER_NOT_CONFIGURED' =>
        l10n.receiptReasonProviderNotEnabled,
      'RECEIPT_FETCH_FAILED' ||
      'RECEIPT_FETCH_TIMEOUT' ||
      'RECEIPT_DNS_FAILED' ||
      'RECEIPT_ADDRESS_NOT_ALLOWED' ||
      'RECEIPT_REDIRECT_BLOCKED' ||
      'RECEIPT_RESPONSE_TOO_LARGE' ||
      'RECEIPT_CONTENT_TYPE_NOT_ALLOWED' ||
      'RECEIPT_UNREADABLE' ||
      'RECEIPT_FETCH_RATE_LIMITED' =>
        l10n.receiptReasonUnreachable,
      'OCR_FAILED' || 'OCR_UNREADABLE' => l10n.receiptReasonOcrFailed,
      'LOW_OCR_CONFIDENCE' => l10n.receiptReasonLowConfidence,
      'OCR_PROVIDER_UNSUPPORTED' || 'OCR_PROVIDER_UNKNOWN' => l10n.receiptReasonProviderUnsupported,
      'PROVIDER_MISMATCH' => l10n.receiptReasonProviderMismatch,
      'OWNER_RECEIVER_EVIDENCE_PENDING' ||
      'OWNER_RECEIVER_EVIDENCE' ||
      'OWNER_RECEIVER_EVIDENCE_REQUIRED' =>
        l10n.evidenceReasonOwnerReceiverPending,
      'DIRECTION_NOT_OUTGOING' => l10n.evidenceReasonDirectionNotOutgoing,
      'PROVIDER_MISSING' || 'PAYMENT_PROVIDER_MISSING' => l10n.evidenceReasonProviderMissing,
      _ => l10n.receiptReasonGeneric,
    };

/// Maps backend conflict/failure codes to localized owner/staff text.
String scanConflictLabel(AppLocalizations l10n, String code) =>
    switch (code.toUpperCase()) {
      'RECEIVER_ACCOUNT_MISSING' => l10n.scanConflictReceiverMissing,
      'RECEIVER_ACCOUNT_NOT_CONFIGURED' => l10n.scanConflictReceiverNotConfigured,
      'RECEIVER_ACCOUNT_MISMATCH' => l10n.scanConflictReceiverMismatch,
      'NO_TRANSACTION_REFERENCE' => l10n.scanConflictNoReference,
      'AMOUNT_MISMATCH' => l10n.scanConflictAmountMismatch,
      'CUSTOMER_MISMATCH' => l10n.scanConflictCustomerMismatch,
      'CUSTOMER_NOT_IDENTIFIED_BY_SMS' => l10n.scanConflictCustomerNotIdentified,
      'POSSIBLE_STAFF_DOUBLE_EARN' => l10n.scanConflictStaffDoubleEarn,
      'SIMILAR_SCAN_PAYMENT_FOUND' => l10n.scanConflictSimilarScan,
      'PAYMENT_IGNORED' => l10n.scanConflictIgnored,
      'PAYMENT_REVERSED' => l10n.scanConflictReversed,
      'PAYMENT_DUPLICATE' => l10n.scanConflictDuplicate,
      'PAYMENT_REJECTED' => l10n.scanConflictRejected,
      'LINKED_TO_PAYMENT' => l10n.scanConflictLinked,
      'REJECTED_BY_OWNER' => l10n.scanConflictRejected,
      'SCAN_DATE_MISSING' => l10n.scanConflictDateMissing,
      'SCAN_DATE_IN_FUTURE' => l10n.scanConflictDateInFuture,
      'SCAN_DATE_TOO_OLD' => l10n.scanConflictDateTooOld,
      'AMOUNT_TOO_SMALL' ||
      'EARN_BELOW_MIN_PURCHASE' =>
        l10n.ownerRewardBelowMinimum,
      'EARN_WALLET_FULL' => l10n.ownerRewardWalletFull,
      'DAILY_LIMIT_REACHED' => l10n.ownerRewardDailyLimit,
      'COIN_RULE_NOT_CONFIGURED' => l10n.ownerRewardRuleMissing,
      'BUSINESS_NOT_ACTIVE' => l10n.ownerRewardBusinessInactive,
      'CLIENT_NOT_ACTIVE' => l10n.ownerRewardCustomerInactive,
      'CUSTOMER_NOT_IN_BUSINESS' => l10n.ownerRewardNoWallet,
      'REWARD_PROCESSING_ERROR' => l10n.ownerRewardTechnicalFailure,
      'EBIRR_DEVICE_NOT_TRUSTED' || 'TELEBIRR_DEVICE_NOT_TRUSTED' =>
        l10n.scanConflictDeviceNotTrusted,
      'EBIRR_RECEIVER_ACCOUNT_NOT_CONFIGURED' => l10n.scanConflictReceiverNotConfigured,
      'EBIRR_RECEIVER_ACCOUNT_AMBIGUOUS' || 'TELEBIRR_RECEIVER_ACCOUNT_AMBIGUOUS' =>
        l10n.scanConflictTelebirrAmbiguousAccount,
      'TELEBIRR_RECEIVER_ACCOUNT_MISSING' => l10n.scanConflictTelebirrAccountMissing,
      'TELEBIRR_RECEIVER_ACCOUNT_MISMATCH' => l10n.scanConflictReceiverMismatch,
      'TELEBIRR_LOW_PARSER_CONFIDENCE' || 'LOW_PARSER_CONFIDENCE' =>
        l10n.scanConflictTelebirrLowConfidence,
      'TELEBIRR_MISSING_DATE' || 'MISSING_DATE' => l10n.scanConflictTelebirrDateMissing,
      'TELEBIRR_MISSING_TRANSACTION_REFERENCE' =>
        l10n.scanConflictTelebirrRefMissing,
      'TELEBIRR_CUSTOMER_NOT_IDENTIFIED' => l10n.scanConflictTelebirrCustomer,
      'TELEBIRR_UNKNOWN_SMS_TEMPLATE' => l10n.scanConflictTelebirrUnknownTemplate,
      'TELEBIRR_REQUIRES_MANUAL_REVIEW' => l10n.scanConflictTelebirrManualReview,
      'TELEBIRR_DUPLICATE_TRANSACTION' => l10n.scanConflictTelebirrDuplicate,
      'TELEBIRR_AMOUNT_MISMATCH' => l10n.scanConflictTelebirrAmount,
      'PAYER_NOT_IDENTIFIED' ||
      'PAYER_NOT_MATCHED' ||
      'PAYER_AMBIGUOUS' =>
        l10n.receiptReasonPayerReview,
      'PAYMENT_TOO_OLD' => l10n.receiptReasonPaymentOld,
      'PAYMENT_DATE_IN_FUTURE' => l10n.receiptReasonPaymentFuture,
      'PAYMENT_NOT_SUCCESSFUL' => l10n.receiptReasonPaymentNotSuccessful,
      'MISSING_REFERENCE' => l10n.receiptReasonReferenceMissing,
      'OWNER_RECEIVER_EVIDENCE_PENDING' ||
      'OWNER_RECEIVER_EVIDENCE' ||
      'OWNER_RECEIVER_EVIDENCE_REQUIRED' =>
        l10n.evidenceReasonOwnerReceiverPending,
      'PROVIDER_MISMATCH' => l10n.receiptReasonProviderMismatch,
      'PROVIDER_MISSING' || 'PAYMENT_PROVIDER_MISSING' => l10n.evidenceReasonProviderMissing,
      _ => l10n.scanConflictGeneric,
    };

/// New receipt-verification reason codes are localized through
/// [receiptReasonLabel]; legacy SMS/scan codes use [scanConflictLabel].
const _receiptReasonCodes = <String>{
  'RECEIPT_REFERENCE_MISMATCH',
  'RECEIPT_AMOUNT_MISMATCH',
  'RECEIPT_TIME_MISMATCH',
  'RECEIPT_DATE_MISMATCH',
  'RECEIPT_PAYER_MISMATCH',
  'RECEIPT_RECEIVER_MISMATCH',
  'RECEIVER_ACCOUNT_MISMATCH',
  'RECEIVER_NAME_MISMATCH',
  'RECEIVER_MISMATCH',
  'RECEIVER_ACCOUNT_NOT_CONFIGURED',
  'RECEIVER_NOT_IDENTIFIED',
  'RECEIVER_MATCH_UNVERIFIED',
  'RECEIPT_LINK_MISSING',
  'DUPLICATE_REFERENCE',
  'RECEIPT_HOST_NOT_ALLOWED',
  'RECEIPT_URL_INVALID',
  'RECEIPT_URL_UNSUPPORTED_SCHEME',
  'RECEIPT_URL_USERINFO_NOT_ALLOWED',
  'RECEIPT_URL_IP_OR_LOCALHOST_NOT_ALLOWED',
  'RECEIPT_URL_PATH_NOT_ALLOWED',
  'RECEIPT_SOURCE_DISABLED',
  'RECEIPT_PAGE_PARSER_NOT_CONFIGURED',
  'RECEIPT_FETCH_FAILED',
  'RECEIPT_FETCH_TIMEOUT',
  'RECEIPT_DNS_FAILED',
  'RECEIPT_ADDRESS_NOT_ALLOWED',
  'RECEIPT_REDIRECT_BLOCKED',
  'RECEIPT_RESPONSE_TOO_LARGE',
  'RECEIPT_CONTENT_TYPE_NOT_ALLOWED',
  'RECEIPT_UNREADABLE',
  'RECEIPT_FETCH_RATE_LIMITED',
  'OCR_FAILED',
  'OCR_UNREADABLE',
  'LOW_OCR_CONFIDENCE',
  'OCR_PROVIDER_UNSUPPORTED',
  'OCR_PROVIDER_UNKNOWN',
  'PROVIDER_MISMATCH',
  'PAYMENT_TOO_OLD',
  'PAYMENT_DATE_IN_FUTURE',
  'PAYMENT_NOT_SUCCESSFUL',
  'PAYER_NOT_IDENTIFIED',
  'PAYER_NOT_MATCHED',
  'PAYER_AMBIGUOUS',
  'TRUSTED_SMS_PENDING_REVIEW',
  'CUSTOMER_NOT_MATCHED',
  'PAYMENT_NOT_CREDIT',
  'SMS_NOT_INCOMING_PAYMENT',
  'DIRECTION_NOT_RECEIVED',
  'DIRECTION_NOT_OUTGOING',
  'OWNER_RECEIVER_EVIDENCE_PENDING',
  'OWNER_RECEIVER_EVIDENCE',
  'OWNER_RECEIVER_EVIDENCE_REQUIRED',
  'PROVIDER_MISSING',
  'PAYMENT_PROVIDER_MISSING',
  'EVIDENCE_MANUAL_REVIEW',
  'EVIDENCE_MISMATCH',
};

String paymentReasonLabel(AppLocalizations l10n, String code) =>
    _receiptReasonCodes.contains(code.toUpperCase())
        ? receiptReasonLabel(l10n, code)
        : scanConflictLabel(l10n, code);

String verificationStatusLabel(AppLocalizations l10n, String status) =>
    switch (status.toUpperCase()) {
      'VERIFIED' => l10n.verificationVerified,
      'REJECTED' => l10n.verificationRejected,
      'UNVERIFIED' => l10n.verificationUnverified,
      _ => l10n.verificationUnverified,
    };

String matchStatusLabel(AppLocalizations l10n, String status) =>
    switch (status.toUpperCase()) {
      'MATCHED' => l10n.matchMatched,
      'MANUAL' => l10n.matchManual,
      'LEARNED_NAME' => l10n.matchLearned,
      'UNMATCHED' => l10n.matchUnmatched,
      _ => l10n.matchUnmatched,
    };

String paymentStatusLabel(AppLocalizations l10n, String status) =>
    switch (status.toUpperCase()) {
      'PENDING' => l10n.ownerPrimaryPendingReview,
      'PENDING_CUSTOMER_MATCH' => l10n.ownerPrimaryVerifiedNeedsCustomer,
      'PENDING_CONFIRMATION' => l10n.ownerPrimaryPendingConfirmation,
      'MANUAL_REVIEW' => l10n.ownerPrimaryManualReview,
      'MISMATCHED' => l10n.ownerPrimaryMismatched,
      'VERIFIED' => l10n.ownerPaymentVerified,
      'REWARDED' => l10n.ownerPrimaryRewarded,
      'FAILED' => l10n.ownerTabFailed,
      'REVERSED' => l10n.ownerPaymentReversedStatus,
      'IGNORED' => l10n.ownerPrimaryIgnored,
      'DUPLICATE' => l10n.ownerPrimaryDuplicate,
      _ => status,
    };

/// Status text that incorporates the dual-SMS + FS No workflow stage without
/// adding duplicate status enum values to the backend.
String paymentWorkflowStatusLabel(AppLocalizations l10n, PaymentItem item) {
  if (item.isPendingConfirmation) {
    return item.waitingCustomerEvidence
        ? l10n.ownerWorkflowWaitingCustomerEvidence
        : l10n.ownerWorkflowWaitingOwnerSms;
  }
  if (item.waitingCustomerIdentification) return l10n.ownerWorkflowWaitingCustomer;
  if (item.isVerified &&
      item.isMatched &&
      !item.isRewarded &&
      !item.isNoReward &&
      !item.isRewardFailed &&
      !item.hasFsOrder) {
    return l10n.ownerWorkflowWaitingFsNo;
  }
  return paymentStatusLabel(l10n, item.status);
}

/// Semantic colors: never green for unverified/unmatched.
Color verificationStatusColor(String status) => switch (status.toUpperCase()) {
      'VERIFIED' => AppPalette.success,
      'REJECTED' => AppPalette.danger,
      _ => AppPalette.warning,
    };

Color matchStatusColor(String status) => switch (status.toUpperCase()) {
      'MATCHED' || 'MANUAL' || 'LEARNED_NAME' => AppPalette.success,
      _ => AppPalette.warning,
    };

Color ownerPrimaryOutcomeColor(String outcome) => switch (outcome.toUpperCase()) {
      'VERIFIED' || 'REWARDED' => AppPalette.success,
      'MISMATCH' || 'OUTGOING' || 'REJECTED' => AppPalette.danger,
      'DUPLICATE' => AppPalette.info,
      'UNVERIFIED' || 'UNMATCHED' => AppPalette.warning,
      _ => AppPalette.warning,
    };

String rewardStatusLabel(AppLocalizations l10n, String status) =>
    switch (status.toUpperCase()) {
      'REWARDED' => l10n.ownerRewardRewarded,
      'NO_REWARD' => l10n.ownerRewardNoReward,
      'REWARD_FAILED' => l10n.ownerRewardFailed,
      'PROCESSING' => l10n.ownerRewardProcessing,
      'REVERSED' => l10n.ownerRewardReversed,
      'NOT_PROCESSED' => l10n.ownerRewardNotProcessed,
      _ => status,
    };

String evidenceStatusLabel(AppLocalizations l10n, String status) =>
    switch (status.toUpperCase()) {
      'NOT_PROVIDED' => l10n.ownerEvidenceNotProvided,
      'PENDING' => l10n.ownerEvidencePending,
      'PROCESSING' => l10n.ownerEvidenceProcessingStatus,
      'MATCHED' => l10n.ownerEvidenceMatched,
      'MISMATCHED' => l10n.ownerEvidenceMismatched,
      'MANUAL_REVIEW' => l10n.ownerEvidenceManualReview,
      'OCR_FAILED' => l10n.ownerEvidenceOcrFailed,
      _ => status,
    };

String evidenceReasonLabel(AppLocalizations l10n, String code) =>
    switch (code.toUpperCase()) {
      'OCR_FAILED' || 'OCR_ENGINE_FAILED' || 'OCR_EMPTY_TEXT' || 'OCR_ENGINE_UNAVAILABLE' =>
        l10n.evidenceReasonOcrFailed,
      'LOW_OCR_CONFIDENCE' => l10n.evidenceReasonLowConfidence,
      'TRANSACTION_REFERENCE_MISMATCH' => l10n.evidenceReasonReferenceMismatch,
      'TRANSACTION_REFERENCE' ||
      'TRANSACTION_REFERENCE_MISSING' ||
      'PAYMENT_TRANSACTION_REFERENCE' ||
      'PAYMENT_TRANSACTION_REFERENCE_MISSING' =>
        l10n.evidenceReasonReferenceMissing,
      'AMOUNT_MISMATCH' => l10n.evidenceReasonAmountMismatch,
      'AMOUNT' || 'AMOUNT_MISSING' => l10n.evidenceReasonAmountMissing,
      'SENDER_PHONE_MISMATCH' => l10n.evidenceReasonSenderPhoneMismatch,
      'SENDER_NAME_MISMATCH' => l10n.evidenceReasonSenderNameMismatch,
      'RECEIVER_ACCOUNT_MISMATCH' ||
      'RECEIVER_NAME_MISMATCH' ||
      'RECEIVER_MISMATCH' =>
        l10n.evidenceReasonReceiverMismatch,
      'DIRECTION_NOT_RECEIVED' => l10n.evidenceReasonDirection,
      'DIRECTION_NOT_OUTGOING' => l10n.evidenceReasonDirectionNotOutgoing,
      'OWNER_RECEIVER_EVIDENCE' ||
      'OWNER_RECEIVER_EVIDENCE_PENDING' ||
      'OWNER_RECEIVER_EVIDENCE_REQUIRED' =>
        l10n.evidenceReasonOwnerReceiverPending,
      'PROVIDER_MISMATCH' => l10n.evidenceReasonProviderMismatch,
      'PROVIDER_MISSING' || 'PAYMENT_PROVIDER_MISSING' => l10n.evidenceReasonProviderMissing,
      'EVIDENCE_MANUAL_REVIEW' || 'EVIDENCE_MISMATCH' => l10n.receiptReasonGeneric,
      'TRANSACTION_STATUS_NOT_CONFIRMED' => l10n.evidenceReasonStatus,
      'TRANSACTION_DATE_MISMATCH' => l10n.evidenceReasonDateMismatch,
      'RECEIVER_EVIDENCE' ||
      'RECEIVER_EVIDENCE_MISSING' =>
        l10n.evidenceReasonReceiverMissing,
      'SENDER_PHONE' ||
      'SENDER_NAME' ||
      'SENDER_PHONE_MISSING' ||
      'SENDER_NAME_MISSING' ||
      'PAYMENT_SENDER_NAME' ||
      'PAYMENT_SENDER_NAME_MISSING' ||
      'PAYMENT_SENDER_PHONE' ||
      'PAYMENT_SENDER_PHONE_MISSING' =>
        l10n.evidenceReasonSenderMissing,
      'TRANSACTION_DATE' ||
      'TRANSACTION_DATE_MISSING' ||
      'PAYMENT_TRANSACTION_DATE' ||
      'PAYMENT_TRANSACTION_DATE_MISSING' =>
        l10n.evidenceReasonDateMissing,
      'TRANSACTION_STATUS' ||
      'TRANSACTION_STATUS_MISSING' ||
      'DIRECTION' ||
      'DIRECTION_MISSING' =>
        l10n.evidenceReasonStatusMissing,
      'RECEIVER_ACCOUNT_NOT_CONFIGURED' => l10n.evidenceReasonReceiverNotConfigured,
      _ => code.replaceAll('_', ' '),
    };

/// Localized, deduplicated messages for evidence mismatch/missing code lists.
List<String> uniqueEvidenceReasonLabels(
  AppLocalizations l10n,
  Iterable<String> codes,
) {
  final seen = <String>{};
  final result = <String>[];
  for (final code in codes) {
    final label = evidenceReasonLabel(l10n, code);
    if (seen.add(label)) result.add(label);
  }
  return result;
}

String evidenceRoleLabel(AppLocalizations l10n, String? role) =>
    switch ((role ?? '').toUpperCase()) {
      'CUSTOMER_PAYER_EVIDENCE' => l10n.evidenceRoleCustomerPayer,
      'OWNER_RECEIVER_EVIDENCE' => l10n.evidenceRoleOwnerReceiver,
      _ => l10n.ownerEvidenceNotProvided,
    };

String evidenceDirectionLabel(AppLocalizations l10n, String? value) =>
    switch ((value ?? '').toUpperCase()) {
      'RECEIVED' => l10n.evidenceDirectionReceived,
      'OUTGOING' => l10n.evidenceDirectionOutgoing,
      _ => l10n.evidenceDirectionUnknown,
    };

String evidenceTransactionStatusLabel(AppLocalizations l10n, String? value) =>
    switch ((value ?? '').toUpperCase()) {
      'CONFIRMED' => l10n.evidenceStatusConfirmed,
      'FAILED' => l10n.evidenceStatusFailed,
      'REVERSED' => l10n.evidenceStatusReversed,
      _ => l10n.evidenceStatusUnknown,
    };

/// User-facing label for a stored evidence comparison field. Internal field
/// names are never shown to operators.
String evidenceComparisonFieldLabel(AppLocalizations l10n, String? field) {
  switch ((field ?? '').trim()) {
    case 'providerId':
      return l10n.ownerEvidenceCustomerProvider;
    case 'transactionRef':
      return l10n.ownerEvidenceCustomerReference;
    case 'amountEtb':
      return l10n.ownerEvidenceCustomerAmount;
    case 'senderPhone':
      return l10n.ownerEvidenceSenderPhone;
    case 'senderName':
      return l10n.ownerEvidenceCustomerName;
    case 'receiver':
      return l10n.ownerEvidenceReceiver;
    case 'transactionStatus':
      return l10n.ownerEvidenceTransactionStatus;
    case 'direction':
      return l10n.ownerEvidenceDirection;
    case 'transactionDate':
      return l10n.ownerTransactionDate;
    default:
      return l10n.ownerEvidenceComparison;
  }
}

String paymentSourceLabel(AppLocalizations l10n, String source) =>
    switch (source.toUpperCase()) {
      'SMS' => l10n.scanSourceSms,
      'SCAN' => l10n.scanSourceScan,
      'MANUAL' => l10n.scanSourceManual,
      _ => l10n.scanSourceSms,
    };

String receiverMatchLabel(AppLocalizations l10n, String? status) =>
    switch ((status ?? '').toUpperCase()) {
      'MATCHED_HINT' => l10n.scanReceiverCheckMatched,
      'MISMATCH' => l10n.scanReceiverCheckMismatch,
      'MISSING_ACCOUNT' => l10n.scanReceiverCheckMissing,
      'NOT_CONFIGURED' => l10n.scanReceiverCheckNotConfigured,
      _ => l10n.scanReceiverCheckMissing,
    };
