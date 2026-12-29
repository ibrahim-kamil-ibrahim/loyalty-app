import { randomUUID } from 'node:crypto';
import { decimalToScaled } from '../coin-engine/coin-math.js';
import { normalizeEthiopianPhone } from '../common/phone.js';
import { findPaymentProvider, isTrustedSender } from './payment-providers.js';

export const PAYMENT_REF_PATTERN = /^[A-Z0-9][A-Z0-9_-]{3,39}$/;
export const PAYMENT_AMOUNT_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;
export const ETHIOPIAN_MOBILE_PATTERN = /^\+251[79]\d{8}$/;

/** Uppercase and validate a provider transaction reference. Returns null if invalid. */
export function normalizeTransactionRef(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const value = raw.trim().toUpperCase();
  if (!value) return null;
  return PAYMENT_REF_PATTERN.test(value) ? value : null;
}

/** Validate an exact decimal ETB amount string and return it normalized for Prisma. */
export function normalizePaymentAmount(raw: string): { ok: true; amount: string; santim: bigint } | { ok: false } {
  const value = raw.trim();
  if (!PAYMENT_AMOUNT_PATTERN.test(value)) return { ok: false };
  try {
    const santim = decimalToScaled(value, 2);
    if (santim <= 0n) return { ok: false };
    return { ok: true, amount: value, santim };
  } catch {
    return { ok: false };
  }
}

export function normalizeCustomerPhone(raw: string | null | undefined): string | null {
  const value = normalizeEthiopianPhone(raw ?? '');
  return ETHIOPIAN_MOBILE_PATTERN.test(value) ? value : null;
}

/**
 * Stable deduplication key. With a trusted provider reference the key is
 * deterministic; without one the caller must supply a per-notification key
 * (and the payment stays in manual review, never auto-rewarded).
 */
export function buildPaymentIdempotencyKey(params: {
  providerId: string;
  transactionRef: string | null;
  clientKey?: string | null;
}): string {
  const provider = params.providerId.trim().toLowerCase();
  if (params.transactionRef) return `pay:${provider}:${params.transactionRef}`.slice(0, 140);
  const supplied = params.clientKey?.trim();
  if (supplied) return `pay:${provider}:key:${supplied}`.slice(0, 140);
  return `pay:${provider}:noref:${randomUUID()}`.slice(0, 140);
}

export type PaymentVerificationInput = {
  providerId: string;
  senderId: string;
  transactionRef: string | null;
  amountEtb: string;
  direction?: 'CREDIT' | 'DEBIT';
  statusHint?: 'SUCCESS' | 'FAILED' | 'REVERSED' | 'PENDING';
  transactionAt: string;
};

export type PaymentVerificationDecision = {
  providerName: string;
  verification: 'VERIFIED' | 'UNVERIFIED' | 'REJECTED';
  reason: string | null;
  needsManualReview: boolean;
};

/**
 * Deterministic server-side verification of the structured payment payload.
 *
 * SMS is a detection signal, not cryptographic proof: the sender id must match
 * a known alias for the provider, the message must describe a successful
 * incoming credit, a valid reference and a positive exact amount. Anything
 * uncertain becomes UNVERIFIED (manual review), never auto-rewarded.
 */
export function verifyPaymentPayload(input: PaymentVerificationInput): PaymentVerificationDecision | { error: string } {
  const provider = findPaymentProvider(input.providerId);
  if (!provider) return { error: 'UNSUPPORTED_PAYMENT_PROVIDER' };
  if (input.direction && input.direction !== 'CREDIT') return { error: 'PAYMENT_NOT_CREDIT' };
  if (input.statusHint && input.statusHint !== 'SUCCESS') return { error: 'PAYMENT_NOT_SUCCESSFUL' };
  if (!input.senderId.trim()) return { error: 'MISSING_SENDER_ID' };
  const amount = normalizePaymentAmount(input.amountEtb);
  if (!amount.ok) return { error: 'INVALID_PAYMENT_AMOUNT' };
  const at = new Date(input.transactionAt);
  if (Number.isNaN(at.getTime())) return { error: 'INVALID_TRANSACTION_DATE' };
  if (!isTrustedSender(provider, input.senderId)) {
    return {
      providerName: provider.name,
      verification: 'UNVERIFIED',
      reason: 'UNTRUSTED_SENDER',
      needsManualReview: true,
    };
  }
  if (!input.transactionRef) {
    return {
      providerName: provider.name,
      verification: 'UNVERIFIED',
      reason: 'MISSING_TRANSACTION_REFERENCE',
      needsManualReview: true,
    };
  }
  return {
    providerName: provider.name,
    verification: 'VERIFIED',
    reason: null,
    needsManualReview: false,
  };
}
