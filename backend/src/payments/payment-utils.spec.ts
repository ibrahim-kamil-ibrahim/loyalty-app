import { describe, expect, it } from 'vitest';
import { findPaymentProvider, isTrustedSender, PAYMENT_PROVIDERS } from './payment-providers.js';
import {
  buildPaymentIdempotencyKey,
  compareReceivingAccount,
  evaluateLearnedNameMatch,
  evaluateReceiverMatch,
  isOfficialCbeSender,
  normalizeAccountIdentifier,
  normalizeCustomerPhone,
  normalizeFullPayerName,
  normalizePaymentAmount,
  normalizePayerAccountMasked,
  normalizeReceiptUrl,
  normalizeSmsFingerprint,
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

  it('never silently corrects visually ambiguous O/0 references', () => {
    expect(normalizeTransactionRef('FT26357MOMZ8')).toBe('FT26357MOMZ8');
    expect(normalizeTransactionRef('ft26357m0mz8')).toBe('FT26357M0MZ8');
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

  it('preserves only valid http(s) receipt links for display and rejects unsafe schemes', () => {
    expect(normalizeReceiptUrl(' https://receipt.ebirr.com/abc?ref=1 ')).toBe(
      'https://receipt.ebirr.com/abc?ref=1',
    );
    expect(normalizeReceiptUrl('http://example.test/receipt')).toBe('http://example.test/receipt');
    expect(normalizeReceiptUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeReceiptUrl('https://receipt.ebirr.com/a b')).toBeNull();
    expect(normalizeReceiptUrl('https://receipt.ebirr.com\\evil')).toBeNull();
    expect(normalizeReceiptUrl('')).toBeNull();
    expect(normalizeReceiptUrl(null)).toBeNull();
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

  it('prefers a deterministic SMS fingerprint when there is no reference', () => {
    const fingerprint = 'a'.repeat(64);
    expect(
      buildPaymentIdempotencyKey({
        providerId: 'CBE',
        transactionRef: null,
        smsFingerprint: fingerprint,
        clientKey: 'other-phone-key',
      }),
    ).toBe(`pay:cbe:fp:${fingerprint}`);
    expect(normalizeSmsFingerprint(fingerprint.toUpperCase())).toBe(fingerprint);
    expect(normalizeSmsFingerprint('not-a-hash')).toBeNull();
    expect(normalizeSmsFingerprint('a'.repeat(63))).toBeNull();
  });
});

describe('learned payer-name matching helpers', () => {
  const fingerprint = 'b'.repeat(64);
  const base = {
    providerId: 'cbe',
    senderId: 'CBE',
    transactionRef: null,
    amountEtb: '500.00',
    maxAmountEtb: '1000.00',
    smsFingerprint: fingerprint,
    smsDistinctive: true,
    autoProcess: true,
    payerName: 'Abebe Kebede',
    alias: {
      id: 'alias-1',
      status: 'ACTIVE' as const,
      customerId: 'customer-1',
      customerActive: true,
      walletExists: true,
    },
  };

  it('accepts only the official CBE sender id', () => {
    expect(isOfficialCbeSender('CBE')).toBe(true);
    expect(isOfficialCbeSender(' cbe ')).toBe(true);
    expect(isOfficialCbeSender('Commercial Bank of Ethiopia')).toBe(false);
    expect(isOfficialCbeSender('CBEFake')).toBe(false);
    expect(isOfficialCbeSender('random-sender')).toBe(false);
  });

  it('normalizes real full payer names and rejects account/masked values', () => {
    expect(normalizeFullPayerName('  Abebe   Kebede ')).toEqual({
      normalized: 'abebe kebede',
      displayName: 'Abebe Kebede',
    });
    expect(normalizeFullPayerName('ABEBE KEBEDE')?.normalized).toBe('abebe kebede');
    expect(normalizeFullPayerName('አበበ ከበደ')?.normalized).toBe('አበበ ከበደ');
    for (const bad of [
      'account',
      'ACCOUNT',
      'account 1234',
      '1*******2276',
      '****2276',
      'Abebe',
      'CBE',
      'Customer',
      'Abebe 123',
      'Commercial Bank of Ethiopia',
      'Abebe @ Kebede',
      '',
      null,
      undefined,
    ]) {
      expect(normalizeFullPayerName(bad), String(bad)).toBeNull();
    }
  });

  it('matches when every learned-name rule passes', () => {
    expect(evaluateLearnedNameMatch(base)).toEqual({
      matched: true,
      aliasId: 'alias-1',
      customerId: 'customer-1',
      normalizedName: 'abebe kebede',
      displayName: 'Abebe Kebede',
    });
  });

  it('rejects non-CBE, unofficial sender, and disabled auto-process', () => {
    expect(evaluateLearnedNameMatch({ ...base, providerId: 'telebirr' })).toMatchObject({
      matched: false,
      reason: 'MISSING_TRANSACTION_REFERENCE',
    });
    expect(evaluateLearnedNameMatch({ ...base, senderId: 'Commercial Bank of Ethiopia' })).toMatchObject({
      matched: false,
      reason: 'UNOFFICIAL_CBE_SENDER',
    });
    expect(evaluateLearnedNameMatch({ ...base, autoProcess: false })).toMatchObject({
      matched: false,
      reason: 'AUTO_PROCESS_DISABLED',
    });
  });

  it('enforces the configurable amount limit inclusively', () => {
    expect(evaluateLearnedNameMatch({ ...base, amountEtb: '1000.00' }).matched).toBe(true);
    expect(evaluateLearnedNameMatch({ ...base, amountEtb: '1000.01' })).toMatchObject({
      matched: false,
      reason: 'NAME_MATCH_AMOUNT_LIMIT_EXCEEDED',
    });
    expect(
      evaluateLearnedNameMatch({
        ...base,
        amountEtb: '1500.00',
        maxAmountEtb: '2000.00',
      }).matched,
    ).toBe(true);
  });

  it('requires a fingerprint and a distinctive SMS body', () => {
    expect(evaluateLearnedNameMatch({ ...base, smsFingerprint: null })).toMatchObject({
      matched: false,
      reason: 'MISSING_SMS_FINGERPRINT',
    });
    expect(evaluateLearnedNameMatch({ ...base, smsDistinctive: false })).toMatchObject({
      matched: false,
      reason: 'SMS_NOT_DISTINCTIVE',
    });
  });

  it('rejects invalid payer names even when an alias exists', () => {
    for (const payerName of ['account', '1*******2276', 'Abebe', null]) {
      expect(evaluateLearnedNameMatch({ ...base, payerName }), String(payerName)).toMatchObject({
        matched: false,
        reason: 'PAYER_NAME_NOT_FULL',
      });
    }
  });

  it('requires exactly one active alias mapping to an active customer wallet', () => {
    expect(evaluateLearnedNameMatch({ ...base, alias: null })).toMatchObject({
      matched: false,
      reason: 'PAYER_ALIAS_NOT_FOUND',
    });
    expect(
      evaluateLearnedNameMatch({
        ...base,
        alias: { ...base.alias, status: 'AMBIGUOUS', customerId: null },
      }),
    ).toMatchObject({ matched: false, reason: 'PAYER_ALIAS_AMBIGUOUS' });
    expect(
      evaluateLearnedNameMatch({
        ...base,
        alias: { ...base.alias, customerActive: false },
      }),
    ).toMatchObject({ matched: false, reason: 'PAYER_CUSTOMER_NOT_ACTIVE' });
    expect(
      evaluateLearnedNameMatch({
        ...base,
        alias: { ...base.alias, walletExists: false },
      }),
    ).toMatchObject({ matched: false, reason: 'PAYER_CUSTOMER_NOT_IN_BUSINESS' });
  });

  it('never handles payments that already have a transaction reference', () => {
    expect(evaluateLearnedNameMatch({ ...base, transactionRef: 'FT123456' })).toMatchObject({
      matched: false,
      reason: 'HAS_TRANSACTION_REFERENCE',
    });
  });

  it('normalizes masked payer account digits and rejects unmasked accounts', () => {
    expect(normalizePayerAccountMasked(' 1*******9123 ')).toBe('1*******9123');
    expect(normalizePayerAccountMasked('1-XXXXXXX-9123')).toBe('1*******9123');
    for (const bad of ['1000123456789', '****', '12**', 'account', '', null]) {
      expect(normalizePayerAccountMasked(bad), String(bad)).toBeNull();
    }
  });

  it('matches a joined customer by normalized full name even without a saved alias', () => {
    expect(
      evaluateLearnedNameMatch({
        ...base,
        alias: null,
        payerName: '  NEW   JOINED PAYER ',
        joinedCustomerMatches: [
          {
            customerId: 'joined-customer-1',
            customerActive: true,
            walletExists: true,
          },
        ],
      }),
    ).toMatchObject({
      matched: true,
      aliasId: null,
      customerId: 'joined-customer-1',
      normalizedName: 'new joined payer',
    });
  });

  it('keeps the payment pending when two or more joined customers share the name', () => {
    expect(
      evaluateLearnedNameMatch({
        ...base,
        alias: null,
        joinedCustomerMatches: [
          { customerId: 'customer-1', customerActive: true, walletExists: true },
          { customerId: 'customer-2', customerActive: true, walletExists: true },
        ],
      }),
    ).toMatchObject({ matched: false, reason: 'PAYER_ALIAS_AMBIGUOUS' });

    // Even a saved alias to one customer cannot override a new same-name joiner.
    expect(
      evaluateLearnedNameMatch({
        ...base,
        alias: {
          id: 'alias-1',
          status: 'ACTIVE',
          customerId: 'customer-1',
          customerActive: true,
          walletExists: true,
        },
        joinedCustomerMatches: [
          { customerId: 'customer-1', customerActive: true, walletExists: true },
          { customerId: 'customer-2', customerActive: true, walletExists: true },
        ],
      }),
    ).toMatchObject({ matched: false, reason: 'PAYER_ALIAS_AMBIGUOUS' });
  });

  it('rejects a payment when the masked payer account differs from the saved alias', () => {
    expect(
      evaluateLearnedNameMatch({
        ...base,
        payerAccountMasked: '1*******9999',
        alias: {
          id: 'alias-1',
          status: 'ACTIVE',
          customerId: 'customer-1',
          customerActive: true,
          walletExists: true,
          payerAccountMasked: '1*******1234',
        },
      }),
    ).toMatchObject({ matched: false, reason: 'PAYER_ACCOUNT_MISMATCH' });

    expect(
      evaluateLearnedNameMatch({
        ...base,
        payerAccountMasked: '1*******1234',
        alias: {
          id: 'alias-1',
          status: 'ACTIVE',
          customerId: 'customer-1',
          customerActive: true,
          walletExists: true,
          payerAccountMasked: '1*******1234',
        },
      }).matched,
    ).toBe(true);

    // If either side has no masked account, there is nothing to compare.
    expect(
      evaluateLearnedNameMatch({
        ...base,
        payerAccountMasked: '1*******1234',
        alias: {
          id: 'alias-1',
          status: 'ACTIVE',
          customerId: 'customer-1',
          customerActive: true,
          walletExists: true,
          payerAccountMasked: null,
        },
      }).matched,
    ).toBe(true);
  });
});

describe('receiving account hint comparison', () => {
  it('normalizes full and masked accounts to a safe masked form', () => {
    expect(normalizeAccountIdentifier('1000-1234-56789')).toEqual({
      normalized: '1000123456789',
      last4: '6789',
      masked: '****6789',
    });
    expect(normalizeAccountIdentifier('1*******6789')).toEqual({
      normalized: '1*******6789',
      last4: '6789',
      masked: '1*******6789',
    });
    expect(normalizeAccountIdentifier('123')).toBeNull();
  });

  it('compares full accounts exactly and masked/partial only as a last-4 hint', () => {
    expect(compareReceivingAccount('1000123456789', '1000123456789')).toBe('MATCHED_HINT');
    expect(compareReceivingAccount('1000123456789', '100099996789')).toBe('MISMATCH');
    expect(compareReceivingAccount('1000123456789', '100099990000')).toBe('MISMATCH');
    expect(compareReceivingAccount('1*******6789', '1000123456789')).toBe('MATCHED_HINT');
    expect(compareReceivingAccount('1*******0000', '1000123456789')).toBe('MISMATCH');
    expect(compareReceivingAccount(null, '1000123456789')).toBe('MISSING_ACCOUNT');
  });
});

describe('verifyPaymentPayload', () => {
  const base = {
    providerId: 'telebirr',
    senderId: 'Telebirr',
    transactionRef: 'TB123456',
    amountEtb: '500.00',
    transactionAt: '2026-12-28T10:00:00.000Z',
    direction: 'CREDIT',
    statusHint: 'SUCCESS',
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

describe('evaluateReceiverMatch', () => {
  const configured = [
    { receiverName: 'History Hotel PLC', accountNormalized: '1000123456789' },
    { receiverName: 'History Hotel', accountNormalized: '100099996789' },
  ];

  it('verifies an exact normalized full account or exact receiver name', () => {
    expect(
      evaluateReceiverMatch({
        receiverAccount: '1000-123-456-789',
        configured,
      }),
    ).toMatchObject({ status: 'VERIFIED', verified: true, conflicts: [] });

    expect(
      evaluateReceiverMatch({
        receiverName: '  history   hotel plc ',
        configured,
      }),
    ).toMatchObject({ status: 'VERIFIED', verified: true, conflicts: [] });
  });

  it('never verifies from a masked or last-4 account hint alone', () => {
    expect(
      evaluateReceiverMatch({
        receiverAccount: '1*******6789',
        configured,
      }),
    ).toEqual({
      status: 'MATCHED_HINT',
      verified: false,
      conflicts: ['RECEIVER_MATCH_UNVERIFIED'],
      accountHint: true,
    });
  });

  it('blocks when any provided receiver identifier mismatches', () => {
    expect(
      evaluateReceiverMatch({
        receiverAccount: '1*******0000',
        configured,
      }),
    ).toMatchObject({
      status: 'MISMATCH',
      verified: false,
      conflicts: ['RECEIVER_ACCOUNT_MISMATCH'],
    });
    expect(
      evaluateReceiverMatch({
        receiverName: 'Other Business',
        receiverAccount: '1000123456789',
        configured,
      }),
    ).toMatchObject({
      status: 'MISMATCH',
      verified: false,
      conflicts: ['RECEIVER_NAME_MISMATCH'],
    });
    expect(
      evaluateReceiverMatch({
        receiverName: 'Other Business',
        configured,
      }),
    ).toMatchObject({
      status: 'MISMATCH',
      verified: false,
      conflicts: ['RECEIVER_NAME_MISMATCH'],
    });
  });

  it('requires configured accounts and receiver evidence', () => {
    expect(
      evaluateReceiverMatch({ receiverName: 'History Hotel', configured: [] }),
    ).toMatchObject({ status: 'NOT_CONFIGURED', verified: false });
    expect(evaluateReceiverMatch({ configured })).toMatchObject({
      status: 'MISSING',
      verified: false,
    });
  });
});
