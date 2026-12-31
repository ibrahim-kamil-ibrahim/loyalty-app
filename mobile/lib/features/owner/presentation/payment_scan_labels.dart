import 'package:flutter/material.dart';

import '../../../core/theme/app_design.dart';
import '../../../l10n/generated/app_localizations.dart';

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
      _ => l10n.scanConflictGeneric,
    };

String paymentStatusLabel(AppLocalizations l10n, String status) =>
    switch (status.toUpperCase()) {
      'VERIFIED' => l10n.ownerPaymentVerified,
      'REWARDED' => l10n.ownerPaymentVerified,
      'FAILED' => l10n.ownerTabFailed,
      'REVERSED' => l10n.ownerPaymentReversedStatus,
      'IGNORED' => l10n.scanConflictIgnored,
      'DUPLICATE' => l10n.scanConflictDuplicate,
      _ => status,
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
      'TRANSACTION_REFERENCE_MISSING' ||
      'PAYMENT_TRANSACTION_REFERENCE_MISSING' =>
        l10n.evidenceReasonReferenceMissing,
      'AMOUNT_MISMATCH' => l10n.evidenceReasonAmountMismatch,
      'AMOUNT_MISSING' => l10n.evidenceReasonAmountMissing,
      'SENDER_PHONE_MISMATCH' => l10n.evidenceReasonSenderPhoneMismatch,
      'SENDER_NAME_MISMATCH' => l10n.evidenceReasonSenderNameMismatch,
      'RECEIVER_ACCOUNT_MISMATCH' ||
      'RECEIVER_NAME_MISMATCH' ||
      'RECEIVER_MISMATCH' =>
        l10n.evidenceReasonReceiverMismatch,
      'DIRECTION_NOT_RECEIVED' => l10n.evidenceReasonDirection,
      'TRANSACTION_STATUS_NOT_CONFIRMED' => l10n.evidenceReasonStatus,
      'TRANSACTION_DATE_MISMATCH' => l10n.evidenceReasonDateMismatch,
      'RECEIVER_EVIDENCE' ||
      'RECEIVER_EVIDENCE_MISSING' =>
        l10n.evidenceReasonReceiverMissing,
      'SENDER_PHONE' ||
      'SENDER_NAME' ||
      'SENDER_PHONE_MISSING' ||
      'SENDER_NAME_MISSING' ||
      'PAYMENT_SENDER_PHONE_MISSING' =>
        l10n.evidenceReasonSenderMissing,
      'TRANSACTION_DATE' ||
      'TRANSACTION_DATE_MISSING' ||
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
