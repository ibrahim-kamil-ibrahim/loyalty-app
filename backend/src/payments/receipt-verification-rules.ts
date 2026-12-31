import { Prisma } from '../generated/prisma/client.js';
import { formatAddisDate } from '../coin-engine/addis-time.js';
import {
  compareReceivingAccount,
  evaluateReceiverMatch,
  normalizeAccountIdentifier,
  normalizeCustomerPhone,
  normalizeFullPayerName,
  normalizeReceiverName,
  normalizeTransactionRef,
  type ConfiguredReceivingAccount,
} from './payment-utils.js';
import type { ReceiptEvidence, ReceiptLinkVerification } from './receipt-link-verifier.js';
import type { ReceiptVerificationOutcome } from './dto/receipt-verification.dto.js';

const RECEIPT_TIME_TOLERANCE_MS = 15 * 60 * 1000;
const RECEIPT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const SUCCESS_STATUSES = new Set([
  'SUCCESS',
  'SUCCESSFUL',
  'COMPLETED',
  'CONFIRMED',
  'PAID',
  'RECEIVED',
]);

export type ReceiptVerificationExtracted = {
  providerId: string;
  transactionRef: string | null;
  amountEtb: string;
  transactionAt: Date | null;
  transactionDate: string | null;
  transactionTimeUnknown: boolean;
  payerName: string | null;
  payerPhone: string | null;
  receiverName: string | null;
  receiverAccount: string | null;
  receiptUrl: string | null;
};

export type ReceiptComparisonDecision = {
  outcome: ReceiptVerificationOutcome;
  reasonCode: string | null;
  reasons: string[];
};

export type ReceiptComparisonInput = {
  extracted: ReceiptVerificationExtracted;
  receipt: ReceiptLinkVerification;
  configuredAccounts: readonly ConfiguredReceivingAccount[];
  /** Another non-duplicate payment in this business already owns the receipt reference. */
  duplicateReference?: boolean;
  /** Clock override for deterministic tests. */
  now?: Date;
};

function first(reasons: string[]): string | null {
  return reasons.length > 0 ? reasons[0] : null;
}

/**
 * Pure comparison of untrusted extracted data against official receipt
 * evidence and the business's registered receiving accounts.
 *
 * Rules:
 * - receipt fetch/parse failure, missing receiver config/evidence -> MANUAL_REVIEW
 * - wrong reference, amount, receiver or payer -> MISMATCH
 * - all checks pass -> VERIFIED
 * - a reference already used by another payment -> DUPLICATE
 */
export function compareReceiptEvidence(
  input: ReceiptComparisonInput,
): ReceiptComparisonDecision {
  const { extracted, receipt, configuredAccounts } = input;

  if (receipt.status !== 'PARSED') {
    return {
      outcome: 'MANUAL_REVIEW',
      reasonCode: receipt.code,
      reasons: [receipt.code],
    };
  }

  const evidence: ReceiptEvidence = receipt.evidence;

  if (input.duplicateReference) {
    return {
      outcome: 'DUPLICATE',
      reasonCode: 'DUPLICATE_REFERENCE',
      reasons: ['DUPLICATE_REFERENCE'],
    };
  }

  const mismatchReasons: string[] = [];
  const manualReasons: string[] = [];

  const receiptStatus = evidence.status?.trim().toUpperCase();
  if (receiptStatus && !SUCCESS_STATUSES.has(receiptStatus)) {
    mismatchReasons.push('PAYMENT_NOT_SUCCESSFUL');
  }

  const extractedRef = normalizeTransactionRef(extracted.transactionRef);
  if (!extractedRef) {
    manualReasons.push('MISSING_REFERENCE');
  } else if (evidence.transactionRef !== extractedRef) {
    mismatchReasons.push('RECEIPT_REFERENCE_MISMATCH');
  }

  if (!new Prisma.Decimal(evidence.amountEtb).equals(extracted.amountEtb)) {
    mismatchReasons.push('RECEIPT_AMOUNT_MISMATCH');
  }

  if (!extracted.transactionAt && !(extracted.transactionTimeUnknown && extracted.transactionDate)) {
    manualReasons.push('MISSING_DATE');
  } else if (extracted.transactionTimeUnknown && extracted.transactionDate) {
    if (formatAddisDate(evidence.transactionAt) !== extracted.transactionDate) {
      mismatchReasons.push('RECEIPT_DATE_MISMATCH');
    }
  } else if (extracted.transactionAt) {
    if (
      Math.abs(evidence.transactionAt.getTime() - extracted.transactionAt.getTime()) >
      RECEIPT_TIME_TOLERANCE_MS
    ) {
      mismatchReasons.push('RECEIPT_TIME_MISMATCH');
    }
  }

  const now = input.now ?? new Date();
  const ageMs = now.getTime() - evidence.transactionAt.getTime();
  if (ageMs >= RECEIPT_MAX_AGE_MS) {
    manualReasons.push('PAYMENT_TOO_OLD');
  } else if (ageMs < -RECEIPT_TIME_TOLERANCE_MS) {
    manualReasons.push('PAYMENT_DATE_IN_FUTURE');
  }

  const extractedPayerName = normalizeFullPayerName(extracted.payerName);
  const receiptPayerName = normalizeFullPayerName(evidence.payerName);
  if (
    extractedPayerName &&
    receiptPayerName &&
    extractedPayerName.normalized !== receiptPayerName.normalized
  ) {
    mismatchReasons.push('RECEIPT_PAYER_MISMATCH');
  }
  const extractedPhone = normalizeCustomerPhone(extracted.payerPhone);
  if (extractedPhone && evidence.payerPhone && extractedPhone !== evidence.payerPhone) {
    mismatchReasons.push('RECEIPT_PAYER_MISMATCH');
  }

  const extractedReceiverName = normalizeReceiverName(extracted.receiverName);
  const receiptReceiverName = normalizeReceiverName(evidence.receiverName);
  if (
    extractedReceiverName &&
    receiptReceiverName &&
    extractedReceiverName !== receiptReceiverName
  ) {
    mismatchReasons.push('RECEIPT_RECEIVER_MISMATCH');
  }
  const extractedReceiverAccount = normalizeAccountIdentifier(extracted.receiverAccount);
  const receiptReceiverAccount = normalizeAccountIdentifier(evidence.receiverAccount);
  if (
    extractedReceiverAccount &&
    receiptReceiverAccount &&
    compareReceivingAccount(
      extractedReceiverAccount.normalized,
      receiptReceiverAccount.normalized,
    ) === 'MISMATCH'
  ) {
    mismatchReasons.push('RECEIPT_RECEIVER_MISMATCH');
  }

  const receiptReceiver = evaluateReceiverMatch({
    receiverName: evidence.receiverName,
    receiverAccount: evidence.receiverAccount,
    configured: configuredAccounts,
  });
  if (!receiptReceiver.verified) {
    if (receiptReceiver.status === 'MISMATCH') {
      mismatchReasons.push(...receiptReceiver.conflicts);
    } else if (receiptReceiver.status === 'NOT_CONFIGURED') {
      manualReasons.push('RECEIVER_ACCOUNT_NOT_CONFIGURED');
    } else if (receiptReceiver.status === 'MATCHED_HINT') {
      manualReasons.push('RECEIVER_MATCH_UNVERIFIED');
    } else {
      manualReasons.push('RECEIVER_NOT_IDENTIFIED');
    }
  }

  const mismatch = [...new Set(mismatchReasons)];
  const manual = [...new Set(manualReasons)];
  if (mismatch.length > 0) {
    return { outcome: 'MISMATCH', reasonCode: first(mismatch), reasons: mismatch };
  }
  if (manual.length > 0) {
    return { outcome: 'MANUAL_REVIEW', reasonCode: first(manual), reasons: manual };
  }
  return { outcome: 'VERIFIED', reasonCode: null, reasons: [] };
}
