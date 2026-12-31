import { describe, expect, it } from 'vitest';
import {
  compareReceiptEvidence,
  type ReceiptVerificationExtracted,
} from './receipt-verification-rules.js';
import type { ReceiptEvidence, ReceiptLinkVerification } from './receipt-link-verifier.js';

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

describe('receipt verification comparison', () => {
  it('verifies when official receipt matches extracted data and registered receiver', () => {
    const result = compareReceiptEvidence({
      extracted: EXTRACTED,
      receipt: parsed(),
      configuredAccounts: CONFIGURED,
    });
    expect(result).toEqual({ outcome: 'VERIFIED', reasonCode: null, reasons: [] });
  });

  it('flags an edited amount as Mismatch', () => {
    const result = compareReceiptEvidence({
      extracted: { ...EXTRACTED, amountEtb: '499.99' },
      receipt: parsed(),
      configuredAccounts: CONFIGURED,
    });
    expect(result.outcome).toBe('MISMATCH');
    expect(result.reasonCode).toBe('RECEIPT_AMOUNT_MISMATCH');
  });

  it('flags a wrong receiver as Mismatch against registered receiving accounts', () => {
    const result = compareReceiptEvidence({
      extracted: { ...EXTRACTED, receiverName: 'Other Hotel', receiverAccount: '9*******0000' },
      receipt: parsed({
        receiverName: 'Other Hotel',
        receiverAccount: '9999999999999',
      }),
      configuredAccounts: CONFIGURED,
    });
    expect(result.outcome).toBe('MISMATCH');
    expect(result.reasons).toEqual(
      expect.arrayContaining(['RECEIVER_ACCOUNT_MISMATCH', 'RECEIVER_NAME_MISMATCH']),
    );
  });

  it('flags a wrong reference as Mismatch', () => {
    const result = compareReceiptEvidence({
      extracted: { ...EXTRACTED, transactionRef: 'TST4A1AA1B' },
      receipt: parsed(),
      configuredAccounts: CONFIGURED,
    });
    expect(result.outcome).toBe('MISMATCH');
    expect(result.reasonCode).toBe('RECEIPT_REFERENCE_MISMATCH');
  });

  it('returns Duplicate when the receipt reference is already used', () => {
    const result = compareReceiptEvidence({
      extracted: EXTRACTED,
      receipt: parsed(),
      configuredAccounts: CONFIGURED,
      duplicateReference: true,
    });
    expect(result.outcome).toBe('DUPLICATE');
    expect(result.reasonCode).toBe('DUPLICATE_REFERENCE');
  });

  it('holds for Manual review when the link is unreachable or unparsed', () => {
    const result = compareReceiptEvidence({
      extracted: EXTRACTED,
      receipt: { status: 'FAILED', code: 'RECEIPT_FETCH_FAILED', host: null, urlHash: null },
      configuredAccounts: CONFIGURED,
    });
    expect(result.outcome).toBe('MANUAL_REVIEW');
    expect(result.reasonCode).toBe('RECEIPT_FETCH_FAILED');
  });

  it('holds for Manual review when the date is missing', () => {
    const result = compareReceiptEvidence({
      extracted: { ...EXTRACTED, transactionAt: null, transactionDate: null },
      receipt: parsed(),
      configuredAccounts: CONFIGURED,
    });
    expect(result.outcome).toBe('MANUAL_REVIEW');
    expect(result.reasonCode).toBe('MISSING_DATE');
  });

  it('holds for Manual review when no receiving account is configured', () => {
    const result = compareReceiptEvidence({
      extracted: EXTRACTED,
      receipt: parsed(),
      configuredAccounts: [],
    });
    expect(result.outcome).toBe('MANUAL_REVIEW');
    expect(result.reasonCode).toBe('RECEIVER_ACCOUNT_NOT_CONFIGURED');
  });
});
