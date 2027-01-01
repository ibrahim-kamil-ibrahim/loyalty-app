import { formatAddisDate } from '../coin-engine/addis-time.js';
import { decimalToScaled } from '../coin-engine/coin-math.js';
import { extractReceiptFieldsFromOcr } from './receipt-verification-ocr.js';
import { isSameProviderFamily } from './payment-providers.js';
import {
  evaluateReceiverMatch,
  normalizeCustomerPhone,
  normalizePaymentAmount,
  normalizeReceiverName,
  normalizeTransactionRef,
  type ConfiguredReceivingAccount,
} from './payment-utils.js';

export const EVIDENCE_OCR_MIN_CONFIDENCE = 0.6;

/**
 * Never store or return bank PINs, passwords or OTP codes extracted from OCR
 * text. Only the secret-looking token after a sensitive label is redacted.
 */
export function redactSensitivePaymentText(text: string | null | undefined): string | null {
  if (text == null) return null;
  return text.replace(
    /\b(?:one[-\s]?time\s+(?:password|code)|verification\s+code|otp|pin|password|passcode)\b\s*(?:is|[:=#-])?\s*(?=[A-Za-z0-9*#-]*\d)[A-Za-z0-9*#-]{3,}\b/gi,
    '[REDACTED]',
  );
}

export const EVIDENCE_ROLES = [
  'CUSTOMER_PAYER_EVIDENCE',
  'OWNER_RECEIVER_EVIDENCE',
] as const;
export type EvidenceRole = (typeof EVIDENCE_ROLES)[number];

const DEFAULT_MATCH_WINDOW_MINUTES = 30;

function configuredMatchWindowMinutes(): number {
  const raw = Number(process.env.PAYMENT_EVIDENCE_MATCH_WINDOW_MINUTES);
  if (Number.isFinite(raw) && raw > 0) return Math.min(raw, 24 * 60);
  return DEFAULT_MATCH_WINDOW_MINUTES;
}

export type EvidenceExtractedData = {
  providerId: string | null;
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
  evidenceRole?: EvidenceRole;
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
  evidenceRole: EvidenceRole;
  mismatchReasons: string[];
  missingFields: string[];
  comparisonResults: EvidenceComparisonField[];
};

export type EvidencePaymentInput = {
  providerId?: string | null;
  transactionRef: string | null;
  amountEtb: string;
  customerPhone: string | null;
  customerName: string | null;
  receiverName: string | null;
  receiverAccountMasked: string | null;
  transactionAt: Date;
  metadata: unknown;
};

/**
 * Infer the evidence role from OCR when the caller did not state one.
 * Confirmed outgoing customer messages are CUSTOMER_PAYER_EVIDENCE; incoming
 * receipt screenshots are untrusted OWNER_RECEIVER_EVIDENCE (only trusted owner
 * SMS ingestion can be authoritative).
 */
export function inferEvidenceRole(
  extracted: Pick<EvidenceExtractedData, 'direction' | 'classification'>,
): EvidenceRole {
  if (extracted.direction === 'OUTGOING' || extracted.classification === 'OUTGOING_PAYMENT') {
    return 'CUSTOMER_PAYER_EVIDENCE';
  }
  if (extracted.direction === 'RECEIVED' || extracted.classification === 'INCOMING_PAYMENT') {
    return 'OWNER_RECEIVER_EVIDENCE';
  }
  return 'CUSTOMER_PAYER_EVIDENCE';
}

/**
 * Parse OCR text with the same untrusted parser for the payment's provider.
 * OCR output is advisory evidence only and never authoritative proof.
 */
export function extractEvidenceFromOcr(
  text: string,
  providerId: string = 'ebirr',
): EvidenceExtractedData {
  const parsed = extractReceiptFieldsFromOcr(text, providerId);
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
    providerId: parsed.providerId ?? null,
    transactionRef: parsed.transactionRef ? normalizeTransactionRef(parsed.transactionRef) : null,
    amountEtb: parsed.amountEtb,
    senderName: parsed.payerName?.trim() || null,
    senderPhone: parsed.payerPhone ? normalizeCustomerPhone(parsed.payerPhone) : null,
    receiverName: parsed.receiverName?.trim() || null,
    receiverAccount: parsed.receiverAccount?.trim() || null,
    receiverPhone: parsed.receiverPhone
      ? normalizeCustomerPhone(parsed.receiverPhone)
      : extractReceiverPhone(text),
    transactionAt: parsed.transactionAt,
    transactionDate: parsed.transactionDate,
    transactionTimeUnknown: parsed.transactionTimeUnknown,
    transactionStatus,
    direction,
    classification: parsed.classification,
    parserTemplate: parsed.parserTemplate,
    parserConfidence: parsed.parserConfidence,
    parserReason: parsed.reason,
    currency: parsed.amountEtb ? 'ETB' : null,
  };
}

function extractReceiverPhone(text: string): string | null {
  const match =
    /\breceiver(?:\s+(?:phone|mobile|number))?\s*[:#-]?\s*(\+?251[79]\d{8}|0[79]\d{8}|[79]\d{8})\b/i.exec(
      text,
    );
  if (!match) return null;
  return normalizeCustomerPhone(match[1]);
}

function paymentMetadata(payment: EvidencePaymentInput): Record<string, unknown> {
  return typeof payment.metadata === 'object' &&
    payment.metadata !== null &&
    !Array.isArray(payment.metadata)
    ? (payment.metadata as Record<string, unknown>)
    : {};
}

function paymentCalendarDate(payment: EvidencePaymentInput): string | null {
  const meta = paymentMetadata(payment);
  const transactionDate =
    typeof meta.transactionDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(meta.transactionDate)
      ? meta.transactionDate
      : null;
  if (meta.transactionTimeUnknown === true && transactionDate) return transactionDate;
  return formatAddisDate(payment.transactionAt);
}

function paymentTimeIsDateOnly(payment: EvidencePaymentInput): boolean {
  const meta = paymentMetadata(payment);
  return meta.transactionTimeUnknown === true;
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

function extractedInstant(extracted: EvidenceExtractedData): Date | null {
  if (!extracted.transactionAt) return null;
  const parsed = new Date(extracted.transactionAt);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Compare untrusted screenshot/photo evidence against the payment's fields
 * (the trusted owner-SMS payment when one exists). Evidence role controls the
 * expected direction: a customer payer screenshot is OUTGOING, while an owner
 * receiver screenshot is RECEIVED. OCR output never changes verification or
 * reward status by itself.
 */
export function evaluatePaymentEvidence(params: {
  extracted: EvidenceExtractedData;
  ocrConfidence: number;
  payment: EvidencePaymentInput;
  configuredAccounts: readonly ConfiguredReceivingAccount[];
  evidenceRole?: EvidenceRole;
  timeWindowMinutes?: number;
}): EvidenceMatchResult {
  const { extracted, payment, configuredAccounts } = params;
  const evidenceRole = params.evidenceRole ?? inferEvidenceRole(extracted);
  const timeWindowMinutes = params.timeWindowMinutes ?? configuredMatchWindowMinutes();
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

  // Provider-specific check: EBirr KAAFI / COOPay / Telebirr remain distinct.
  // The EBirr rail family can reconcile only when both sides carry the exact
  // same reference proving it is the same transaction.
  const expectedProvider = payment.providerId?.trim().toLowerCase() || null;
  const actualProvider = extracted.providerId?.trim().toLowerCase() || null;
  if (!actualProvider) {
    missing.add('PROVIDER');
    add('providerId', expectedProvider, null, null, 'PROVIDER_MISSING');
  } else if (!expectedProvider) {
    missing.add('PAYMENT_PROVIDER');
    add('providerId', null, actualProvider, null, 'PAYMENT_PROVIDER_MISSING');
  } else if (expectedProvider === actualProvider) {
    add('providerId', expectedProvider, actualProvider, true, null);
  } else if (
    isSameProviderFamily(expectedProvider, actualProvider) &&
    paymentRef != null &&
    actualRef != null &&
    paymentRef === actualRef
  ) {
    add('providerId', expectedProvider, actualProvider, true, null);
  } else {
    add('providerId', expectedProvider, actualProvider, false, 'PROVIDER_MISMATCH');
  }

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

  const expectedDirection = evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' ? 'OUTGOING' : 'RECEIVED';
  if (extracted.direction === 'UNKNOWN') {
    missing.add('DIRECTION');
    add('direction', expectedDirection, null, null, 'DIRECTION_MISSING');
  } else if (extracted.direction !== expectedDirection) {
    add(
      'direction',
      expectedDirection,
      extracted.direction,
      false,
      evidenceRole === 'CUSTOMER_PAYER_EVIDENCE'
        ? 'DIRECTION_NOT_OUTGOING'
        : 'DIRECTION_NOT_RECEIVED',
    );
  } else {
    add('direction', expectedDirection, extracted.direction, true, null);
  }

  const expectedDate = paymentCalendarDate(payment);
  const actualDate = extractedCalendarDate(extracted);
  if (!actualDate) {
    missing.add('TRANSACTION_DATE');
    add('transactionDate', expectedDate, null, null, 'TRANSACTION_DATE_MISSING');
  } else if (!expectedDate) {
    missing.add('PAYMENT_TRANSACTION_DATE');
    add('transactionDate', null, actualDate, null, 'PAYMENT_TRANSACTION_DATE_MISSING');
  } else {
    const actualInstant = extractedInstant(extracted);
    const bothHaveClock = actualInstant != null && !paymentTimeIsDateOnly(payment);
    const matched = bothHaveClock
      ? Math.abs(actualInstant.getTime() - payment.transactionAt.getTime()) <=
        timeWindowMinutes * 60 * 1000
      : actualDate === expectedDate;
    add(
      'transactionDate',
      expectedDate,
      actualDate,
      matched,
      matched ? null : 'TRANSACTION_DATE_MISMATCH',
    );
  }

  const senderIdentityMatched =
    fields.some((field) => field.field === 'senderPhone' && field.matched === true) ||
    fields.some((field) => field.field === 'senderName' && field.matched === true);

  const criticalMissing =
    missing.has('PROVIDER') ||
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
    evidenceRole,
    mismatchReasons: [...mismatches].sort(),
    missingFields: [...missing].sort(),
    comparisonResults: fields,
  };
}
