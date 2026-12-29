import { describe, expect, it } from 'vitest';
import { findPaymentProvider, isTrustedSender, PAYMENT_PROVIDERS } from './payment-providers.js';
import {
  buildPaymentIdempotencyKey,
  normalizeCustomerPhone,
  normalizePaymentAmount,
  normalizeTransactionRef,
  verifyPaymentPayload,
} from './payment-utils.js';

describe('payment providers', () => {
  it('exposes unique provider ids with a name and aliases', () => {
    const ids = PAYMENT_PROVIDERS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(findPaymentProvider('TELEBIRR')?.id).toBe('telebirr');
    expect(findPaymentProvider('EBIRR')?.id).toBe('ebirr');
    expect(findPaymentProvider('unknown-bank')).toBeUndefined();
  });

  it('matches trusted senders case-insensitively by alias fragment', () => {
    const telebirr = findPaymentProvider('telebirr')!;
    expect(isTrustedSender(telebirr, 'Telebirr')).toBe(true);
    expect(isTrustedSender(telebirr, '127')).toBe(true);
    expect(isTrustedSender(telebirr, 'CBE')).toBe(false);
  });
});

describe('payment parsing helpers', () => {
  it('validates and uppercase transaction references', () => {
    expect(normalizeTransactionRef(' tb-123456 ')).toBe('TB-123456');
    expect(normalizeTransactionRef('abc')).toBeNull();
    expect(normalizeTransactionRef('')).toBeNull();
    expect(normalizeTransactionRef(null)).toBeNull();
  });

  it('validates exact ETB amounts without float math', () => {
    expect(normalizePaymentAmount('500')).toEqual({ ok: true, amount: '500', santim: 50000n });
    expect(normalizePaymentAmount('500.50')).toMatchObject({ ok: true, santim: 50050n });
    expect(normalizePaymentAmount('0')).toEqual({ ok: false });
    expect(normalizePaymentAmount('-5')).toEqual({ ok: false });
    expect(normalizePaymentAmount('12.345')).toEqual({ ok: false });
  });

  it('normalizes Ethiopian customer phones and rejects invalid ones', () => {
    expect(normalizeCustomerPhone('0911223344')).toBe('+251911223344');
    expect(normalizeCustomerPhone('+251 711 223 344')).toBe('+251711223344');
    expect(normalizeCustomerPhone('12345')).toBeNull();
    expect(normalizeCustomerPhone('')).toBeNull();
    expect(normalizeCustomerPhone(null)).toBeNull();
  });

  it('resolves all equivalent Ethiopian phone formats identically', () => {
    for (const input of [
      '0912345678',
      '+251912345678',
      '251912345678',
      '+251 912 345 678',
      '0912 345 678',
    ]) {
      expect(normalizeCustomerPhone(input), input).toBe('+251912345678');
    }
    for (const bad of ['091234567', '09123456789', '+251112345678', 'abc', '0000000000']) {
      expect(normalizeCustomerPhone(bad), bad).toBeNull();
    }
  });

  it('builds deterministic idempotency keys per provider reference', () => {
    expect(
      buildPaymentIdempotencyKey({ providerId: 'telebirr', transactionRef: 'TB123' }),
    ).toBe('pay:telebirr:TB123');
    expect(
      buildPaymentIdempotencyKey({
        providerId: 'CBE',
        transactionRef: null,
        clientKey: 'sms-1',
      }),
    ).toBe('pay:cbe:key:sms-1');
    const random = buildPaymentIdempotencyKey({ providerId: 'cbe', transactionRef: null });
    expect(random).toMatch(/^pay:cbe:noref:/);
  });
});

describe('verifyPaymentPayload', () => {
  const base = {
    providerId: 'telebirr',
    senderId: 'Telebirr',
    transactionRef: 'TB123456',
    amountEtb: '500.00',
    transactionAt: '2026-12-28T10:00:00.000Z',
  } as const;

  it('verifies a trusted credit with a reference', () => {
    const decision = verifyPaymentPayload(base);
    expect(decision).toMatchObject({
      providerName: 'Telebirr',
      verification: 'VERIFIED',
      needsManualReview: false,
    });
  });

  it('marks untrusted senders for manual review instead of verifying', () => {
    const decision = verifyPaymentPayload({ ...base, senderId: 'random-number' });
    expect(decision).toMatchObject({
      verification: 'UNVERIFIED',
      reason: 'UNTRUSTED_SENDER',
      needsManualReview: true,
    });
  });

  it('marks missing references for manual review', () => {
    const decision = verifyPaymentPayload({ ...base, transactionRef: null });
    expect(decision).toMatchObject({
      verification: 'UNVERIFIED',
      reason: 'MISSING_TRANSACTION_REFERENCE',
      needsManualReview: true,
    });
  });

  it('rejects unknown providers and non-credit or failed notifications', () => {
    expect(verifyPaymentPayload({ ...base, providerId: 'nope' })).toEqual({
      error: 'UNSUPPORTED_PAYMENT_PROVIDER',
    });
    expect(verifyPaymentPayload({ ...base, direction: 'DEBIT' })).toEqual({
      error: 'PAYMENT_NOT_CREDIT',
    });
    expect(verifyPaymentPayload({ ...base, statusHint: 'FAILED' })).toEqual({
      error: 'PAYMENT_NOT_SUCCESSFUL',
    });
    expect(verifyPaymentPayload({ ...base, amountEtb: '0' })).toEqual({
      error: 'INVALID_PAYMENT_AMOUNT',
    });
    expect(verifyPaymentPayload({ ...base, transactionAt: 'not-a-date' })).toEqual({
      error: 'INVALID_TRANSACTION_DATE',
    });
  });
});
