import {
  classifyTelebirrSms,
  extractTelebirrAmount,
  extractTelebirrDateInfo,
  extractTelebirrReference,
  parseTelebirrSms,
  TELEBIRR_PARSER_VERSION,
} from './telebirr-sms-parser.js';

const MERCHANT_BODY =
  'Dear NEW HISTORY HOTEL You have received ETB 1,250.00 payment from ' +
  '25191*****546 mobile number on 28/12/2026 14:59:35.Your transaction ' +
  'number is DLS4A1FF6C. Your current balance is ETB 86,467.65. ' +
  'Thank you for using telebirr Ethio telecom';

describe('Telebirr dedicated SMS parser', () => {
  it('parses the real-style merchant credit template', () => {
    const parsed = parseTelebirrSms('127', MERCHANT_BODY, '2026-12-28T12:00:00.000Z');
    expect(parsed.providerId).toBe('telebirr');
    expect(parsed.senderTrusted).toBe(true);
    expect(parsed.classification).toBe('INCOMING_PAYMENT');
    expect(parsed.parserVersion).toBe(TELEBIRR_PARSER_VERSION);
    expect(parsed.parserTemplate).toBe('telebirr-merchant-received-v1');
    expect(parsed.parserConfidence).toBeGreaterThanOrEqual(0.75);
    expect(parsed.transactionRef).toBe('DLS4A1FF6C');
    expect(parsed.amountEtb).toBe('1250.00');
    expect(parsed.currency).toBe('ETB');
    expect(parsed.payerAccountMasked).toBe('25191*****546');
    expect(parsed.customerPhone).toBeNull();
    expect(parsed.customerName).toBeNull();
    expect(parsed.receiverName).toBe('NEW HISTORY HOTEL');
    expect(parsed.transactionAt).toBe('2026-12-28T11:59:35.000Z');
    expect(parsed.reason).toBeNull();
    expect(parsed.rawSmsHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('parses generic incoming credit with full phone and reference', () => {
    const parsed = parseTelebirrSms(
      'Telebirr',
      'You have received 500.00 ETB from 0911223344 on 28/12/2026 15:00:01. ' +
        'Transaction ID: TB12345678.',
    );
    expect(parsed.classification).toBe('INCOMING_PAYMENT');
    expect(parsed.amountEtb).toBe('500.00');
    expect(parsed.customerPhone).toBe('+251911223344');
    expect(parsed.transactionRef).toBe('TB12345678');
    expect(parsed.transactionAt).toBe('2026-12-28T12:00:01.000Z');
    expect(parsed.parserTemplate).toBe('telebirr-received-from-v1');
  });

  it('extracts labelled receiver fields and receipt URL', () => {
    const parsed = parseTelebirrSms(
      'Telebirr',
      'You have received ETB 500.00 from Abebe Kebede. Credited to History Hotel. ' +
        'Receiver Account: 1*******6789. Ref: TB12345678. ' +
        'Receipt: https://receipts.example.test/r/TB12345678.',
    );
    expect(parsed.customerName).toBe('Abebe Kebede');
    expect(parsed.receiverName).toBe('History Hotel');
    expect(parsed.receiverAccount).toBe('1*******6789');
    expect(parsed.receiptUrl).toBe('https://receipts.example.test/r/TB12345678');
  });

  it('classifies outgoing, failed, reversed, OTP-only and unknown messages', () => {
    expect(
      classifyTelebirrSms(
        'You have transferred ETB 500.00 to Abebe Kebede (0911223344). Transaction ID: TB12345678.',
      ),
    ).toBe('OUTGOING_PAYMENT');
    expect(
      classifyTelebirrSms(
        'Your Telebirr transfer of ETB 500.00 to Abebe has failed. Transaction ID: TB12345679.',
      ),
    ).toBe('PAYMENT_FAILED');
    expect(
      classifyTelebirrSms(
        'Your Telebirr transaction ETB 500.00 from Abebe was reversed. Transaction ID: TB12345680.',
      ),
    ).toBe('PAYMENT_REVERSAL');
    expect(
      classifyTelebirrSms(
        'Telebirr verification code for payment of ETB 500 is 123456. Transaction ID: TB12345678.',
      ),
    ).toBe('OTP_ONLY');
    expect(classifyTelebirrSms('Telebirr: Your account balance is ETB 500.00.')).toBe('UNKNOWN');
  });

  it('allows a genuine payment that includes an OTP/PIN disclaimer', () => {
    const parsed = parseTelebirrSms(
      'Telebirr',
      'You have received ETB 500.00 from Abebe Kebede (0911223344). ' +
        'Transaction Ref No: TB12345678. Do not share your OTP or PIN with anyone.',
    );
    expect(parsed.classification).toBe('INCOMING_PAYMENT');
    expect(parsed.transactionRef).toBe('TB12345678');
    expect(parsed.customerPhone).toBe('+251911223344');
  });

  it('explicitly marks missing date, missing reference and low confidence', () => {
    const noDate = parseTelebirrSms(
      '127',
      'You have received 500.00 ETB from 0911223344. Transaction ID: TB12345678.',
    );
    expect(noDate.classification).toBe('INCOMING_PAYMENT');
    expect(noDate.reason).toBe('MISSING_DATE');
    expect(noDate.transactionAt).toBeNull();
    expect(noDate.parserConfidence).toBeLessThan(0.75);

    const noRef = parseTelebirrSms(
      '127',
      'You have received ETB 250.00 from Abebe Kebede (0911223344) on 28/12/2026 15:00:01.',
    );
    expect(noRef.reason).toBe('MISSING_TRANSACTION_REFERENCE');
    expect(noRef.transactionRef).toBeNull();
  });

  it('does not mistake balances, fees or the word SUCCESS for transaction fields', () => {
    expect(
      extractTelebirrAmount(
        'You have received ETB 1,000.00 payment from 0911223344. Service charge ETB 5.00. ' +
          'Your current balance is ETB 9,995.00.',
      )?.amountEtb,
    ).toBe('1000.00');
    expect(extractTelebirrReference('Transaction successful.')).toBeNull();
    expect(extractTelebirrReference('Your transaction number is TST4A1AA1A.')).toBe('TST4A1AA1A');
    expect(extractTelebirrDateInfo('on 28/12/2026 14:59:35').instant?.toISOString()).toBe(
      '2026-12-28T11:59:35.000Z',
    );
  });

  it('returns UNKNOWN with UNTRUSTED_SENDER for spoofed sender ids', () => {
    const parsed = parseTelebirrSms(
      '+251900000000',
      'You have received ETB 500.00 from Abebe. Transaction ID: TB12345678.',
    );
    expect(parsed.senderTrusted).toBe(false);
    expect(parsed.classification).toBe('UNKNOWN');
    expect(parsed.reason).toBe('UNTRUSTED_SENDER');
    expect(parsed.parserConfidence).toBe(0);
  });
});
