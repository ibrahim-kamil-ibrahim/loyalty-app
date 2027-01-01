import { describe, expect, it } from 'vitest';
import {
  compareReceiptEvidence,
  type ReceiptComparisonInput,
  type ReceiptVerificationExtracted,
} from './receipt-verification-rules.js';
import type { ReceiptEvidence, ReceiptLinkVerification } from './receipt-link-verifier.js';
import { isSameProviderFamily, providerFamilyIds } from './payment-providers.js';

const NOW = new Date('2026-12-29T10:30:00.000Z');

const EXTRACTED: ReceiptVerificationExtracted = {
  providerId: 'telebirr',
  transactionRef: 'TST4A1AA1A',
  amountEtb: '500.00',
  transactionAt: new Date('2026-12-29T10:28:00.000Z'),
  transactionDate: '2026-12-29',
  transactionTimeUnknown: false,
  payerName: 'TEST PAYER',
  payerPhone: '+251911223344',
  receiverName: 'History Hotel',
  receiverAccount: '1*******6789',
  receiptUrl: 'https://transactioninfo.ethiotelecom.et/receipt/TST4A1AA1A',
};

const EVIDENCE: ReceiptEvidence = {
  transactionRef: 'TST4A1AA1A',
  amountEtb: '500.00',
  transactionAt: new Date('2026-12-29T10:28:00.000Z'),
  payerName: 'Test Payer',
  payerPhone: '+251911223344',
  receiverName: 'History Hotel',
  receiverAccount: '1000123456789',
};

const CONFIGURED = [{ receiverName: 'History Hotel', accountNormalized: '1000123456789' }];

const parsed = (overrides: Partial<ReceiptEvidence> = {}): ReceiptLinkVerification => ({
  status: 'PARSED',
  host: 'transactioninfo.ethiotelecom.et',
  urlHash: 'a'.repeat(64),
  sourceKey: 'telebirr:transactioninfo.ethiotelecom.et:443',
  evidence: { ...EVIDENCE, ...overrides },
});

const compare = (overrides: Partial<ReceiptComparisonInput>) =>
  compareReceiptEvidence({
    extracted: EXTRACTED,
    receipt: parsed(),
    configuredAccounts: CONFIGURED,
    now: NOW,
    ...overrides,
  });

describe('receipt verification comparison', () => {
  it('verifies when official receipt matches extracted data, registered receiver and is <24h old', () => {
    const result = compare({});
    expect(result).toEqual({ outcome: 'VERIFIED', reasonCode: null, reasons: [] });
  });

  it('flags an edited amount as Mismatch', () => {
    const result = compare({
      extracted: { ...EXTRACTED, amountEtb: '499.99' },
    });
    expect(result.outcome).toBe('MISMATCH');
    expect(result.reasonCode).toBe('RECEIPT_AMOUNT_MISMATCH');
  });

  it('flags a wrong receiver as Mismatch against registered receiving accounts', () => {
    const result = compare({
      extracted: { ...EXTRACTED, receiverName: 'Other Hotel', receiverAccount: '9*******0000' },
      receipt: parsed({
        receiverName: 'Other Hotel',
        receiverAccount: '9999999999999',
      }),
    });
    expect(result.outcome).toBe('MISMATCH');
    expect(result.reasons).toEqual(
      expect.arrayContaining(['RECEIVER_ACCOUNT_MISMATCH', 'RECEIVER_NAME_MISMATCH']),
    );
  });

  it('flags a wrong reference as Mismatch', () => {
    const result = compare({
      extracted: { ...EXTRACTED, transactionRef: 'TST4A1AA1B' },
    });
    expect(result.outcome).toBe('MISMATCH');
    expect(result.reasonCode).toBe('RECEIPT_REFERENCE_MISMATCH');
  });

  it('holds for Manual review when the extracted reference is missing', () => {
    const result = compare({
      extracted: { ...EXTRACTED, transactionRef: null },
    });
    expect(result.outcome).toBe('MANUAL_REVIEW');
    expect(result.reasonCode).toBe('MISSING_REFERENCE');
  });

  it('returns Duplicate when the receipt reference is already used', () => {
    const result = compare({ duplicateReference: true });
    expect(result.outcome).toBe('DUPLICATE');
    expect(result.reasonCode).toBe('DUPLICATE_REFERENCE');
  });

  it('holds for Manual review when the link is unreachable or unparsed', () => {
    const result = compare({
      receipt: { status: 'FAILED', code: 'RECEIPT_FETCH_FAILED', host: null, urlHash: null },
    });
    expect(result.outcome).toBe('MANUAL_REVIEW');
    expect(result.reasonCode).toBe('RECEIPT_FETCH_FAILED');
  });

  it('holds for Manual review when the date is missing', () => {
    const result = compare({
      extracted: { ...EXTRACTED, transactionAt: null, transactionDate: null },
    });
    expect(result.outcome).toBe('MANUAL_REVIEW');
    expect(result.reasonCode).toBe('MISSING_DATE');
  });

  it('holds for Manual review when the payment is 24 hours old or older', () => {
    const old = new Date(NOW.getTime() - 24 * 60 * 60 * 1000);
    const result = compare({
      extracted: { ...EXTRACTED, transactionAt: old },
      receipt: parsed({ transactionAt: old }),
    });
    expect(result.outcome).toBe('MANUAL_REVIEW');
    expect(result.reasonCode).toBe('PAYMENT_TOO_OLD');
  });

  it('holds for Manual review when the payment date is in the future', () => {
    const future = new Date(NOW.getTime() + 60 * 60 * 1000);
    const result = compare({
      extracted: { ...EXTRACTED, transactionAt: future },
      receipt: parsed({ transactionAt: future }),
    });
    expect(result.outcome).toBe('MANUAL_REVIEW');
    expect(result.reasonCode).toBe('PAYMENT_DATE_IN_FUTURE');
  });

  it('flags a failed receipt status as not successful', () => {
    const result = compare({
      receipt: parsed({ status: 'FAILED' }),
    });
    expect(result.outcome).toBe('MISMATCH');
    expect(result.reasonCode).toBe('PAYMENT_NOT_SUCCESSFUL');
  });

  it('does not auto-approve a similar-but-different receiver name', () => {
    const result = compareReceiptEvidence({
      extracted: { ...EXTRACTED, receiverName: 'Payment Hotel Branch', receiverAccount: null },
      receipt: parsed({
        receiverName: 'Payment Hotel Branch',
        receiverAccount: null,
      }),
      configuredAccounts: CONFIGURED,
    });
    expect(result.outcome).toBe('MISMATCH');
    expect(result.reasons).toContain('RECEIVER_NAME_MISMATCH');
  });

  it('groups EBirr and COOPay into one reconciliation family while keeping other providers separate', () => {
    expect(providerFamilyIds('coopay')).toEqual(['ebirr', 'coopay']);
    expect(providerFamilyIds('ebirr')).toEqual(['ebirr', 'coopay']);
    expect(providerFamilyIds('telebirr')).toEqual(['telebirr']);
    expect(isSameProviderFamily('coopay', 'ebirr')).toBe(true);
    expect(isSameProviderFamily('coopay', 'telebirr')).toBe(false);
  });

  it('holds for Manual review when no receiving account is configured', () => {
    const result = compare({ configuredAccounts: [] });
    expect(result.outcome).toBe('MANUAL_REVIEW');
    expect(result.reasonCode).toBe('RECEIVER_ACCOUNT_NOT_CONFIGURED');
  });
});
