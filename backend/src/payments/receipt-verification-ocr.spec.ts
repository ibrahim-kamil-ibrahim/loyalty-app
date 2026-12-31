import { describe, expect, it } from 'vitest';
import { extractReceiptFieldsFromOcr } from './receipt-verification-ocr.js';

const TELEBIRR_SMS =
  'Dear NEW HISTORY HOTEL You have received ETB 1,250.00 payment from ' +
  '25191*****546 mobile number on 28/12/2026 14:59:35.Your transaction ' +
  'number is DLS4A1FF6C. Receipt: https://transactioninfo.ethiotelecom.et/receipt/DLS4A1FF6C. ' +
  'Thank you for using telebirr Ethio telecom';

const CBE_SMS =
  'Dear TEST OWNER, your account 1*******2276 has been credited with ETB 1,000.00 ' +
  'from Abebe Kebede account 1*******9123 on 2026-12-29 10:28:00. ' +
  'Transfer code FT261229ABCD. Receipt: https://mbreciept.cbe.com.et/v2-TESTTOKEN';

describe('receipt verification OCR extraction', () => {
  it('extracts a valid Telebirr incoming SMS screenshot', () => {
    const result = extractReceiptFieldsFromOcr(TELEBIRR_SMS);
    expect(result.providerId).toBe('telebirr');
    expect(result.classification).toBe('INCOMING_PAYMENT');
    expect(result.amountEtb).toBe('1250.00');
    expect(result.transactionRef).toBe('DLS4A1FF6C');
    expect(result.transactionAt).toBe('2026-12-28T11:59:35.000Z');
    expect(result.receiverName).toBe('NEW HISTORY HOTEL');
    expect(result.payerAccountMasked).toBe('25191*****546');
    expect(result.receiptUrl).toBe(
      'https://transactioninfo.ethiotelecom.et/receipt/DLS4A1FF6C',
    );
  });

  it('extracts a valid CBE incoming SMS screenshot with fake data', () => {
    const result = extractReceiptFieldsFromOcr(CBE_SMS);
    expect(result.providerId).toBe('cbe');
    expect(result.classification).toBe('INCOMING_PAYMENT');
    expect(result.amountEtb).toBe('1000.00');
    expect(result.transactionRef).toBe('FT261229ABCD');
    expect(result.transactionAt).toBe('2026-12-29T07:28:00.000Z');
    expect(result.payerName).toBe('Abebe Kebede');
    expect(result.payerAccountMasked).toBe('1*******9123');
    expect(result.receiverAccount).toBe('1*******2276');
    expect(result.receiptUrl).toBe('https://mbreciept.cbe.com.et/v2-TESTTOKEN');
  });

  it('does not invent a date when the SMS only has a receipt link', () => {
    const result = extractReceiptFieldsFromOcr(
      'Dear TEST OWNER You have received ETB 100.00 from account 1********0000 ' +
        '(TEST PAYER) to your account 1********1111. ' +
        'Thanks for Banking with CBE. https://mbreciept.cbe.com.et/v2-TESTTOKEN',
    );
    expect(result.classification).toBe('INCOMING_PAYMENT');
    expect(result.transactionAt).toBeNull();
    expect(result.transactionDate).toBeNull();
    expect(result.receiptUrl).toBe('https://mbreciept.cbe.com.et/v2-TESTTOKEN');
  });

  it('extracts a ZamZam date-only SMS with receiver, reference, account and receipt link', () => {
    const result = extractReceiptFieldsFromOcr(
      'Dear TEST HOTEL, your account *******000000 has been credited with ETB 4,930.00 ' +
        'on 28/12/2026 by TEST HOTEL. Your current balance is ETB 20,000.00.\n' +
        'https://receipt.zamzambank.com.et/receipt/000000000\n' +
        'Make your transactions faster, safer, and easier with the ZamZam Digital App.\n' +
        'Download the app and activate your account. Link:\n' +
        'https://onelink.to/vr2rfd\n' +
        'Thank you for banking with us!',
    );
    expect(result.providerId).toBe('zamzam');
    expect(result.classification).toBe('INCOMING_PAYMENT');
    expect(result.amountEtb).toBe('4930.00');
    expect(result.transactionRef).toBe('000000000');
    expect(result.transactionAt).toBeNull();
    expect(result.transactionDate).toBe('2026-12-28');
    expect(result.transactionTimeUnknown).toBe(true);
    expect(result.receiverName).toBe('TEST HOTEL');
    expect(result.receiverAccount).toBe('*******000000');
    expect(result.receiptUrl).toBe('https://receipt.zamzambank.com.et/receipt/000000000');
    expect(result.reason).toBeNull();
  });

  it('never treats marketing text as the receiver name', () => {
    const result = extractReceiptFieldsFromOcr(
      'ZamZam Bank: ETB 4,930.00 has been credited to your account on 28/12/2026. ' +
        'Thank you for banking with us!',
    );
    expect(result.providerId).toBe('zamzam');
    expect(result.classification).toBe('INCOMING_PAYMENT');
    expect(result.receiverName).toBeNull();
  });

  it('classifies debit/outgoing messages so they never earn coins', () => {
    const cbeDebit = extractReceiptFieldsFromOcr(
      'CBE: Dear TEST OWNER your Account 1*******4375 has been Debited with ETB700.00 ' +
        'Service Charge of ETB0 Ref: FT26362NXT9S on 28/12/2026 14:04 TO COOPay Deposit.',
    );
    expect(cbeDebit.providerId).toBe('cbe');
    expect(cbeDebit.classification).toBe('OUTGOING_PAYMENT');

    const telebirrDebit = extractReceiptFieldsFromOcr(
      'Telebirr: You have transferred ETB 500.00 to Abebe Kebede (0911223344). ' +
        'Transaction ID: TB12345678.',
    );
    expect(telebirrDebit.providerId).toBe('telebirr');
    expect(telebirrDebit.classification).toBe('OUTGOING_PAYMENT');
  });

  it('extracts EBirr Id reference and wrapped link from an outgoing screenshot but classifies it outgoing', () => {
    const result = extractReceiptFieldsFromOcr(
      'EBIRR-KAAFI->\n' +
        'Id:803059335437\n' +
        'ETB25,Charges:ETB0.15\n' +
        'VAT:ETB0 sent to TEST RECIPIENT(901234567)\n' +
        'at 31/12/26 14:50:12, Your\n' +
        'balance is ETB401.11.\n' +
        'https://receipt\n' +
        '.ebirr.com/kaafimf\n' +
        '/TESTTOKEN123',
    );
    expect(result.providerId).toBe('ebirr');
    expect(result.classification).toBe('OUTGOING_PAYMENT');
    expect(result.transactionRef).toBe('803059335437');
    expect(result.amountEtb).toBe('25');
    expect(result.transactionAt).toBe('2026-12-31T11:50:12.000Z');
    expect(result.receiptUrl).toBe('https://receipt.ebirr.com/kaafimf/TESTTOKEN123');
  });

  it('marks empty or unreadable OCR as unknown/unreadable, never incoming', () => {
    expect(extractReceiptFieldsFromOcr('   ').classification).toBe('UNKNOWN');
    const garbage = extractReceiptFieldsFromOcr('lorem ipsum dolor sit amet');
    expect(garbage.classification).toBe('UNKNOWN');
    expect(garbage.amountEtb).toBeNull();
  });
});
