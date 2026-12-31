import { formatAddisDate } from '../coin-engine/addis-time.js';
import { decimalToScaled } from '../coin-engine/coin-math.js';
import { parseEbirrSms } from './ebirr-sms-parser.js';
import { parseTelebirrSms } from './telebirr-sms-parser.js';
import {
  evaluateReceiverMatch,
  normalizeCustomerPhone,
  normalizePaymentAmount,
  normalizeReceiverName,
  normalizeTransactionRef,
  type ConfiguredReceivingAccount,
} from './payment-utils.js';

export const EVIDENCE_OCR_MIN_CONFIDENCE = 0.6;

export type EvidenceExtractedData = {
  transactionRef: string | null;
  amountEtb: string | null;
  senderName: string | null;
  senderPhone: string | null;
  receiverName: string | null;
  receiverAccount: string | null;
  receiverPhone: string | null;
  transactionAt: string | null;
  transactionDate: string | null;
  transactionTimeUnknown: boolean;
  transactionStatus: 'CONFIRMED' | 'FAILED' | 'REVERSED' | 'UNKNOWN';
  direction: 'RECEIVED' | 'OUTGOING' | 'UNKNOWN';
  classification: string;
  parserTemplate: string | null;
  parserConfidence: number | null;
  parserReason: string | null;
  currency: string | null;
};

export type EvidenceComparisonField = {
  field: string;
  expected: string | null;
  actual: string | null;
  matched: boolean | null;
  reason: string | null;
};

export type EvidenceMatchResult = {
  status: 'MATCHED' | 'MISMATCHED' | 'MANUAL_REVIEW';
  mismatchReasons: string[];
  missingFields: string[];
  comparisonResults: EvidenceComparisonField[];
};

export type EvidencePaymentInput = {
  transactionRef: string | null;
  amountEtb: string;
  customerPhone: string | null;
  customerName: string | null;
  receiverName: string | null;
  receiverAccountMasked: string | null;
  transactionAt: Date;
  metadata: unknown;
};

function extractReceiverPhone(text: string): string | null {
  const match = /\breceiver(?:\s+(?:phone|mobile|number))?\s*[:#-]?\s*(\+?251[79]\d{8}|0[79]\d{8}|[79]\d{8})\b/i.exec(
    text,
  );
  if (!match) return null;
  return normalizeCustomerPhone(match[1]);
}

/**
 * Parse OCR text with the same untrusted parser for the payment's provider.
 * OCR output is advisory evidence only and never authoritative proof.
 */
export function extractEvidenceFromOcr(
  text: string,
  providerId: string = 'ebirr',
): EvidenceExtractedData {
  const parsed =
    providerId === 'telebirr'
      ? parseTelebirrSms('TELEBIRR', text, new Date().toISOString())
      : parseEbirrSms('EBIRR', text, new Date().toISOString());
  let transactionStatus: EvidenceExtractedData['transactionStatus'] = 'UNKNOWN';
  let direction: EvidenceExtractedData['direction'] = 'UNKNOWN';
  if (parsed.classification === 'INCOMING_PAYMENT') {
    transactionStatus = 'CONFIRMED';
    direction = 'RECEIVED';
  } else if (parsed.classification === 'OUTGOING_PAYMENT') {
    transactionStatus = 'CONFIRMED';
    direction = 'OUTGOING';
  } else if (parsed.classification === 'PAYMENT_FAILED') {
    transactionStatus = 'FAILED';
  } else if (parsed.classification === 'PAYMENT_REVERSAL') {
    transactionStatus = 'REVERSED';
  }
  return {
    transactionRef: parsed.transactionRef ? normalizeTransactionRef(parsed.transactionRef) : null,
    amountEtb: parsed.amountEtb,
    senderName: parsed.customerName?.trim() || null,
    senderPhone: parsed.customerPhone ? normalizeCustomerPhone(parsed.customerPhone) : null,
    receiverName: parsed.receiverName?.trim() || null,
    receiverAccount: parsed.receiverAccount?.trim() || null,
    receiverPhone: extractReceiverPhone(text),
    transactionAt: parsed.transactionAt,
    transactionDate: parsed.transactionDate,
    transactionTimeUnknown: parsed.transactionTimeUnknown,
    transactionStatus,
    direction,
    classification: parsed.classification,
    parserTemplate: parsed.parserTemplate,
    parserConfidence: parsed.parserConfidence,
    parserReason: parsed.reason,
    currency: parsed.currency,
  };
}

function paymentCalendarDate(payment: EvidencePaymentInput): string | null {
  const meta =
    typeof payment.metadata === 'object' && payment.metadata !== null && !Array.isArray(payment.metadata)
      ? (payment.metadata as Record<string, unknown>)
      : {};
  const transactionDate =
    typeof meta.transactionDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(meta.transactionDate)
      ? meta.transactionDate
      : null;
  if (meta.transactionTimeUnknown === true && transactionDate) return transactionDate;
  return formatAddisDate(payment.transactionAt);
}

function extractedCalendarDate(extracted: EvidenceExtractedData): string | null {
  if (extracted.transactionDate && /^\d{4}-\d{2}-\d{2}$/.test(extracted.transactionDate)) {
    return extracted.transactionDate;
  }
  if (!extracted.transactionAt) return null;
  const parsed = new Date(extracted.transactionAt);
  if (Number.isNaN(parsed.getTime())) return null;
  return formatAddisDate(parsed);
}

/**
 * Compare optional customer screenshot fields with the existing owner-SMS
 * payment. OCR output is advisory evidence only and never changes payment or
 * reward status.
 */
export function evaluatePaymentEvidence(params: {
  extracted: EvidenceExtractedData;
  ocrConfidence: number;
  payment: EvidencePaymentInput;
  configuredAccounts: readonly ConfiguredReceivingAccount[];
}): EvidenceMatchResult {
  const { extracted, payment, configuredAccounts } = params;
  const mismatches = new Set<string>();
  const missing = new Set<string>();
  const fields: EvidenceComparisonField[] = [];

  const add = (
    field: string,
    expected: string | null,
    actual: string | null,
    matched: boolean | null,
    reason: string | null,
  ) => {
    fields.push({ field, expected, actual, matched, reason });
    if (matched === false && reason) mismatches.add(reason);
  };

  const paymentRef = payment.transactionRef ? normalizeTransactionRef(payment.transactionRef) : null;
  const actualRef = extracted.transactionRef ? normalizeTransactionRef(extracted.transactionRef) : null;
  if (!actualRef) {
    missing.add('TRANSACTION_REFERENCE');
    add('transactionRef', paymentRef, extracted.transactionRef, null, 'TRANSACTION_REFERENCE_MISSING');
  } else if (!paymentRef) {
    missing.add('PAYMENT_TRANSACTION_REFERENCE');
    add('transactionRef', null, actualRef, null, 'PAYMENT_TRANSACTION_REFERENCE_MISSING');
  } else if (paymentRef !== actualRef) {
    add('transactionRef', paymentRef, actualRef, false, 'TRANSACTION_REFERENCE_MISMATCH');
  } else {
    add('transactionRef', paymentRef, actualRef, true, null);
  }

  const actualAmount = extracted.amountEtb ? normalizePaymentAmount(extracted.amountEtb) : null;
  if (!actualAmount || !actualAmount.ok) {
    missing.add('AMOUNT');
    add('amountEtb', payment.amountEtb, extracted.amountEtb, null, 'AMOUNT_MISSING');
  } else {
    let matched = false;
    try {
      matched =
        decimalToScaled(payment.amountEtb, 2) === decimalToScaled(actualAmount.amount, 2);
    } catch {
      matched = false;
    }
    add('amountEtb', payment.amountEtb, actualAmount.amount, matched, matched ? null : 'AMOUNT_MISMATCH');
  }

  const expectedPhone = payment.customerPhone ? normalizeCustomerPhone(payment.customerPhone) : null;
  const actualPhone = extracted.senderPhone ? normalizeCustomerPhone(extracted.senderPhone) : null;
  if (!actualPhone) {
    missing.add('SENDER_PHONE');
    add('senderPhone', expectedPhone, extracted.senderPhone, null, 'SENDER_PHONE_MISSING');
  } else if (!expectedPhone) {
    missing.add('PAYMENT_SENDER_PHONE');
    add('senderPhone', null, actualPhone, null, 'PAYMENT_SENDER_PHONE_MISSING');
  } else if (expectedPhone !== actualPhone) {
    add('senderPhone', expectedPhone, actualPhone, false, 'SENDER_PHONE_MISMATCH');
  } else {
    add('senderPhone', expectedPhone, actualPhone, true, null);
  }

  const expectedName = normalizeReceiverName(payment.customerName);
  const actualName = normalizeReceiverName(extracted.senderName);
  if (!expectedName || !actualName) {
    missing.add('SENDER_NAME');
    add('senderName', payment.customerName, extracted.senderName, null, 'SENDER_NAME_MISSING');
  } else if (expectedName !== actualName) {
    add('senderName', payment.customerName, extracted.senderName, false, 'SENDER_NAME_MISMATCH');
  } else {
    add('senderName', payment.customerName, extracted.senderName, true, null);
  }

  const receiverEvaluation = evaluateReceiverMatch({
    receiverName: extracted.receiverName,
    receiverAccount: extracted.receiverAccount,
    configured: configuredAccounts,
  });
  if (receiverEvaluation.status === 'MISMATCH') {
    add(
      'receiver',
      payment.receiverName ?? payment.receiverAccountMasked,
      extracted.receiverAccount ?? extracted.receiverName,
      false,
      receiverEvaluation.conflicts[0] ?? 'RECEIVER_MISMATCH',
    );
    for (const conflict of receiverEvaluation.conflicts) mismatches.add(conflict);
  } else if (receiverEvaluation.status === 'NOT_CONFIGURED') {
    missing.add('RECEIVER_ACCOUNT_NOT_CONFIGURED');
    add(
      'receiver',
      payment.receiverName ?? payment.receiverAccountMasked,
      extracted.receiverAccount ?? extracted.receiverName,
      null,
      'RECEIVER_ACCOUNT_NOT_CONFIGURED',
    );
  } else if (receiverEvaluation.status === 'MISSING') {
    missing.add('RECEIVER_EVIDENCE');
    add(
      'receiver',
      payment.receiverName ?? payment.receiverAccountMasked,
      null,
      null,
      'RECEIVER_EVIDENCE_MISSING',
    );
  } else if (receiverEvaluation.status === 'MATCHED_HINT') {
    add(
      'receiver',
      payment.receiverName ?? payment.receiverAccountMasked,
      extracted.receiverAccount ?? extracted.receiverName,
      true,
      null,
    );
  } else {
    add(
      'receiver',
      payment.receiverName ?? payment.receiverAccountMasked,
      extracted.receiverAccount ?? extracted.receiverName,
      true,
      null,
    );
  }

  if (extracted.transactionStatus === 'UNKNOWN') {
    missing.add('TRANSACTION_STATUS');
    add('transactionStatus', 'CONFIRMED', null, null, 'TRANSACTION_STATUS_MISSING');
  } else if (extracted.transactionStatus !== 'CONFIRMED') {
    add(
      'transactionStatus',
      'CONFIRMED',
      extracted.transactionStatus,
      false,
      'TRANSACTION_STATUS_NOT_CONFIRMED',
    );
  } else {
    add('transactionStatus', 'CONFIRMED', 'CONFIRMED', true, null);
  }

  if (extracted.direction === 'UNKNOWN') {
    missing.add('DIRECTION');
    add('direction', 'RECEIVED', null, null, 'DIRECTION_MISSING');
  } else if (extracted.direction !== 'RECEIVED') {
    add('direction', 'RECEIVED', extracted.direction, false, 'DIRECTION_NOT_RECEIVED');
  } else {
    add('direction', 'RECEIVED', 'RECEIVED', true, null);
  }

  const expectedDate = paymentCalendarDate(payment);
  const actualDate = extractedCalendarDate(extracted);
  if (!actualDate) {
    missing.add('TRANSACTION_DATE');
    add('transactionDate', expectedDate, null, null, 'TRANSACTION_DATE_MISSING');
  } else if (!expectedDate) {
    missing.add('PAYMENT_TRANSACTION_DATE');
    add('transactionDate', null, actualDate, null, 'PAYMENT_TRANSACTION_DATE_MISSING');
  } else if (actualDate !== expectedDate) {
    add('transactionDate', expectedDate, actualDate, false, 'TRANSACTION_DATE_MISMATCH');
  } else {
    add('transactionDate', expectedDate, actualDate, true, null);
  }

  const senderIdentityMatched =
    fields.some((field) => field.field === 'senderPhone' && field.matched === true) ||
    fields.some((field) => field.field === 'senderName' && field.matched === true);

  const criticalMissing =
    missing.has('TRANSACTION_REFERENCE') ||
    missing.has('PAYMENT_TRANSACTION_REFERENCE') ||
    missing.has('AMOUNT') ||
    missing.has('RECEIVER_EVIDENCE') ||
    missing.has('RECEIVER_ACCOUNT_NOT_CONFIGURED') ||
    missing.has('TRANSACTION_STATUS') ||
    missing.has('DIRECTION') ||
    missing.has('TRANSACTION_DATE') ||
    missing.has('PAYMENT_TRANSACTION_DATE') ||
    !senderIdentityMatched;

  let status: EvidenceMatchResult['status'];
  if (mismatches.size > 0) {
    status = 'MISMATCHED';
  } else if (params.ocrConfidence < EVIDENCE_OCR_MIN_CONFIDENCE || criticalMissing) {
    status = 'MANUAL_REVIEW';
  } else {
    status = 'MATCHED';
  }

  return {
    status,
    mismatchReasons: [...mismatches].sort(),
    missingFields: [...missing].sort(),
    comparisonResults: fields,
  };
}
