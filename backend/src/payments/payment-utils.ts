import { randomUUID } from 'node:crypto';
import { decimalToScaled } from '../coin-engine/coin-math.js';
import { normalizeEthiopianPhone } from '../common/phone.js';
import { findPaymentProvider, isTrustedSender } from './payment-providers.js';

export const PAYMENT_REF_PATTERN = /^[A-Z0-9][A-Z0-9_-]{3,39}$/;
export const PAYMENT_AMOUNT_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;
export const ETHIOPIAN_MOBILE_PATTERN = /^\+251[79]\d{8}$/;
export const SMS_FINGERPRINT_PATTERN = /^[a-f0-9]{64}$/;
export const DEFAULT_NAME_MATCH_MAX_AMOUNT_ETB = '1000.00';

const CBE_PROVIDER_ID = 'cbe';
const CBE_OFFICIAL_SENDER_IDS = new Set(['CBE']);

const PAYER_NAME_STOP_WORDS = new Set([
  'account',
  'accounts',
  'atm',
  'bank',
  'business',
  'card',
  'cbe',
  'client',
  'commercial',
  'company',
  'customer',
  'ethiopia',
  'ethiopian',
  'merchant',
  'mobile',
  'number',
  'payment',
  'plc',
  'receiver',
  'sc',
  'sender',
  'share',
  'transfer',
  'unknown',
  'wallet',
]);

/** Official CBE SMS sender id only; fuzzy aliases are not enough for auto-match. */
export function isOfficialCbeSender(senderId: string | null | undefined): boolean {
  if (typeof senderId !== 'string') return false;
  return CBE_OFFICIAL_SENDER_IDS.has(senderId.trim().toUpperCase());
}

/** Lowercase SHA-256 hex from the phone; anything else is rejected. */
export function normalizeSmsFingerprint(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase();
  return SMS_FINGERPRINT_PATTERN.test(value) ? value : null;
}

/**
 * Normalize a payer name for alias storage and require a real full name.
 * Rejects single words, generic labels ("account", "customer"), masked account
 * numbers, digits, URLs and punctuation-only names.
 */
export function normalizeFullPayerName(
  raw: string | null | undefined,
): { normalized: string; displayName: string } | null {
  if (typeof raw !== 'string') return null;
  const displayName = raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (displayName.length < 3 || displayName.length > 160) return null;
  if (/[\d*#@_/\\]/.test(displayName)) return null;
  if (!/^[\p{L}\p{M}][\p{L}\p{M}'’.\- ]*$/u.test(displayName)) return null;

  const tokens = displayName.split(' ').filter(Boolean);
  if (tokens.length < 2) return null;
  for (const token of tokens) {
    if (!/\p{L}/u.test(token)) return null;
    const bare = token.toLowerCase().replace(/[.'’\-]/g, '');
    if (!bare || PAYER_NAME_STOP_WORDS.has(bare)) return null;
  }

  return {
    normalized: displayName.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim(),
    displayName,
  };
}

/** Normalize a masked account token like "1*******9123"; returns null if not masked. */
export function normalizePayerAccountMasked(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw
    .trim()
    .replace(/[\s-]/g, '')
    .replace(/[xX]/g, '*');
  if (!/^[0-9*]{4,32}$/.test(value)) return null;
  if (!value.includes('*')) return null;
  const digits = value.replace(/\*/g, '');
  if (digits.length < 4) return null;
  return value;
}

export type PayerAliasResolution =
  | {
      id: string;
      status: 'ACTIVE' | 'AMBIGUOUS';
      customerId: string | null;
      customerActive: boolean;
      walletExists: boolean;
      payerAccountMasked?: string | null;
    }
  | null;

export type PayerJoinedCustomerMatch = {
  customerId: string;
  customerActive: boolean;
  walletExists?: boolean;
};

export type LearnedNameMatchInput = {
  providerId: string;
  senderId: string;
  transactionRef: string | null;
  amountEtb: string;
  maxAmountEtb: string;
  smsFingerprint: string | null;
  smsDistinctive: boolean;
  autoProcess: boolean;
  payerName: string | null;
  alias: PayerAliasResolution;
  /** Every customer who has joined this business and has the same normalized full name. */
  joinedCustomerMatches?: PayerJoinedCustomerMatch[];
  /** Masked payer account digits parsed from the SMS, if present. */
  payerAccountMasked?: string | null;
};

export type LearnedNameMatchDecision =
  | {
      matched: true;
      aliasId: string | null;
      customerId: string;
      normalizedName: string;
      displayName: string;
    }
  | {
      matched: false;
      reason: string;
      normalizedName?: string;
    };

/**
 * The single gate for reference-less CBE learned-name matching. Every rule must
 * pass; any failure returns a clear manual-review reason.
 */
export function evaluateLearnedNameMatch(
  input: LearnedNameMatchInput,
): LearnedNameMatchDecision {
  if (input.transactionRef) {
    return { matched: false, reason: 'HAS_TRANSACTION_REFERENCE' };
  }
  if (!input.autoProcess) {
    return { matched: false, reason: 'AUTO_PROCESS_DISABLED' };
  }
  if (input.providerId.trim().toLowerCase() !== CBE_PROVIDER_ID) {
    return { matched: false, reason: 'MISSING_TRANSACTION_REFERENCE' };
  }
  if (!isOfficialCbeSender(input.senderId)) {
    return { matched: false, reason: 'UNOFFICIAL_CBE_SENDER' };
  }
  if (
    decimalToScaled(input.amountEtb, 2) > decimalToScaled(input.maxAmountEtb, 2)
  ) {
    return { matched: false, reason: 'NAME_MATCH_AMOUNT_LIMIT_EXCEEDED' };
  }
  if (!input.smsFingerprint) {
    return { matched: false, reason: 'MISSING_SMS_FINGERPRINT' };
  }
  if (!input.smsDistinctive) {
    return { matched: false, reason: 'SMS_NOT_DISTINCTIVE' };
  }
  const payerName = normalizeFullPayerName(input.payerName);
  if (!payerName) {
    return { matched: false, reason: 'PAYER_NAME_NOT_FULL' };
  }
  if (input.alias?.status === 'AMBIGUOUS' || (input.alias && !input.alias.customerId)) {
    return {
      matched: false,
      reason: 'PAYER_ALIAS_AMBIGUOUS',
      normalizedName: payerName.normalized,
    };
  }

  const payerAccount = normalizePayerAccountMasked(input.payerAccountMasked);
  const storedAccount = normalizePayerAccountMasked(input.alias?.payerAccountMasked);
  if (payerAccount && storedAccount && payerAccount !== storedAccount) {
    return {
      matched: false,
      reason: 'PAYER_ACCOUNT_MISMATCH',
      normalizedName: payerName.normalized,
    };
  }

  // Recheck all joined customers at payment time (a new same-name customer may
  // have joined since the alias was learned) and include the saved alias.
  const candidates = new Map<string, { active: boolean; walletExists: boolean }>();
  for (const joined of input.joinedCustomerMatches ?? []) {
    const current = candidates.get(joined.customerId);
    candidates.set(joined.customerId, {
      active: (current?.active ?? true) && joined.customerActive,
      walletExists: (current?.walletExists ?? false) || (joined.walletExists ?? true),
    });
  }
  if (input.alias?.customerId) {
    const current = candidates.get(input.alias.customerId);
    candidates.set(input.alias.customerId, {
      active: (current?.active ?? true) && input.alias.customerActive,
      walletExists: (current?.walletExists ?? false) || input.alias.walletExists,
    });
  }

  if (candidates.size === 0) {
    return {
      matched: false,
      reason: 'PAYER_ALIAS_NOT_FOUND',
      normalizedName: payerName.normalized,
    };
  }
  if (candidates.size > 1) {
    return {
      matched: false,
      reason: 'PAYER_ALIAS_AMBIGUOUS',
      normalizedName: payerName.normalized,
    };
  }

  const [customerId, state] = [...candidates.entries()][0];
  if (!state.active) {
    return {
      matched: false,
      reason: 'PAYER_CUSTOMER_NOT_ACTIVE',
      normalizedName: payerName.normalized,
    };
  }
  if (!state.walletExists) {
    return {
      matched: false,
      reason: 'PAYER_CUSTOMER_NOT_IN_BUSINESS',
      normalizedName: payerName.normalized,
    };
  }
  return {
    matched: true,
    aliasId: input.alias?.customerId === customerId ? input.alias.id : null,
    customerId,
    normalizedName: payerName.normalized,
    displayName: payerName.displayName,
  };
}

/** Uppercase and validate a provider transaction reference. Returns null if invalid. */
export function normalizeTransactionRef(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const value = raw.trim().toUpperCase();
  if (!value) return null;
  return PAYMENT_REF_PATTERN.test(value) ? value : null;
}

/**
 * Validate and preserve the exact receipt link for owner display. This is only
 * storage validation; it does not authorize the backend to fetch the link or
 * the mobile app to open it. Official-host checks remain separate.
 */
export function normalizeReceiptUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 2048) return null;
  if (/[\u0000-\u0020\u007f<>"'\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.hostname) return null;
    return value;
  } catch {
    return null;
  }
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

/** Normalize a registered/observed receiver name for exact (non-fuzzy) comparison. */
export function normalizeReceiverName(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return value.length > 0 ? value : null;
}

export type ConfiguredReceivingAccount = {
  receiverName: string;
  accountNormalized: string;
};

export type ReceiverMatchEvaluation = {
  status: 'VERIFIED' | 'MATCHED_HINT' | 'MISMATCH' | 'MISSING' | 'NOT_CONFIGURED';
  verified: boolean;
  conflicts: string[];
  accountHint: boolean;
};

/**
 * Receiver verification against the business's active accounts for one provider.
 * A full normalized account match or an exact normalized receiver-name match is
 * strong evidence. A masked/last-4 account match is only a hint and never
 * verifies. Any supplied receiver identifier that conflicts with every configured
 * account blocks the reward, even if another identifier matches.
 */
export function evaluateReceiverMatch(input: {
  receiverName?: string | null;
  receiverAccount?: string | null;
  configured: readonly ConfiguredReceivingAccount[];
}): ReceiverMatchEvaluation {
  const configured = input.configured;
  if (configured.length === 0) {
    return {
      status: 'NOT_CONFIGURED',
      verified: false,
      conflicts: ['RECEIVER_ACCOUNT_NOT_CONFIGURED'],
      accountHint: false,
    };
  }

  const account = normalizeAccountIdentifier(input.receiverAccount);
  const receiverName = normalizeReceiverName(input.receiverName);
  if (!account && !receiverName) {
    return { status: 'MISSING', verified: false, conflicts: [], accountHint: false };
  }

  let accountVerified = false;
  let accountHint = false;
  let accountMismatch = false;
  let nameVerified = false;
  let nameMismatch = false;
  const conflicts: string[] = [];

  if (account) {
    const anyMatch = configured.some(
      (row) => compareReceivingAccount(account.normalized, row.accountNormalized) === 'MATCHED_HINT',
    );
    if (!anyMatch) {
      accountMismatch = true;
      conflicts.push('RECEIVER_ACCOUNT_MISMATCH');
    } else if (account.normalized.includes('*')) {
      accountHint = true;
    } else {
      accountVerified = true;
    }
  }

  if (receiverName) {
    const anyNameMatch = configured.some(
      (row) => normalizeReceiverName(row.receiverName) === receiverName,
    );
    if (!anyNameMatch) {
      nameMismatch = true;
      if (!conflicts.includes('RECEIVER_NAME_MISMATCH')) conflicts.push('RECEIVER_NAME_MISMATCH');
    } else {
      nameVerified = true;
    }
  }

  if (accountMismatch || nameMismatch) {
    return {
      status: 'MISMATCH',
      verified: false,
      conflicts,
      accountHint,
    };
  }
  if (accountVerified || nameVerified) {
    return {
      status: 'VERIFIED',
      verified: true,
      conflicts: [],
      accountHint,
    };
  }
  if (accountHint) {
    conflicts.push('RECEIVER_MATCH_UNVERIFIED');
    return {
      status: 'MATCHED_HINT',
      verified: false,
      conflicts,
      accountHint: true,
    };
  }
  return { status: 'MISSING', verified: false, conflicts: [], accountHint: false };
}

export type NormalizedAccount = {
  normalized: string;
  last4: string;
  masked: string;
};

/** Normalize a configured or scanned payment account. Never log the result. */
export function normalizeAccountIdentifier(
  raw: string | null | undefined,
): NormalizedAccount | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw
    .trim()
    .replace(/[\s-]/g, '')
    .replace(/[xX]/g, '*');
  if (!/^[0-9*]{4,64}$/.test(normalized)) return null;
  const digits = normalized.replace(/\*/g, '');
  if (digits.length < 4) return null;
  return {
    normalized,
    last4: digits.slice(-4),
    masked: normalized.includes('*') ? normalized : `****${digits.slice(-4)}`,
  };
}

/**
 * Receiver account comparison is only a hint and never verifies a payment.
 * Full accounts must match exactly; masked/partial values compare last 4.
 */
export function compareReceivingAccount(
  scannedRaw: string | null | undefined,
  configuredRaw: string | null | undefined,
): 'MATCHED_HINT' | 'MISMATCH' | 'MISSING_ACCOUNT' {
  const scanned = normalizeAccountIdentifier(scannedRaw);
  const configured = normalizeAccountIdentifier(configuredRaw);
  if (!scanned) return 'MISSING_ACCOUNT';
  if (!configured) return 'MISMATCH';
  const scannedMasked = scanned.normalized.includes('*');
  const configuredMasked = configured.normalized.includes('*');
  if (!scannedMasked && !configuredMasked) {
    return scanned.normalized === configured.normalized ? 'MATCHED_HINT' : 'MISMATCH';
  }
  return scanned.last4 === configured.last4 ? 'MATCHED_HINT' : 'MISMATCH';
}

/**
 * Stable deduplication key. With a trusted provider reference the key is
 * deterministic; without one the caller must supply a per-notification key
 * (and the payment stays in manual review, never auto-rewarded).
 */
export function buildPaymentIdempotencyKey(params: {
  providerId: string;
  transactionRef: string | null;
  smsFingerprint?: string | null;
  clientKey?: string | null;
}): string {
  const provider = params.providerId.trim().toLowerCase();
  if (params.transactionRef) return `pay:${provider}:${params.transactionRef}`.slice(0, 140);
  const fingerprint = normalizeSmsFingerprint(params.smsFingerprint);
  if (fingerprint) return `pay:${provider}:fp:${fingerprint}`.slice(0, 140);
  const supplied = params.clientKey?.trim();
  if (supplied) return `pay:${provider}:key:${supplied}`.slice(0, 140);
  return `pay:${provider}:noref:${randomUUID()}`.slice(0, 140);
}

export type PaymentVerificationInput = {
  providerId: string;
  senderId: string;
  transactionRef: string | null;
  amountEtb: string;
  direction: 'CREDIT' | 'DEBIT';
  statusHint: 'SUCCESS' | 'FAILED' | 'REVERSED' | 'PENDING';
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
  if (input.direction !== 'CREDIT') return { error: 'PAYMENT_NOT_CREDIT' };
  if (input.statusHint !== 'SUCCESS') return { error: 'PAYMENT_NOT_SUCCESSFUL' };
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
