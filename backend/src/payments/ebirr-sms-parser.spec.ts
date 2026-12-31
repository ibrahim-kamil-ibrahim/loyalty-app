import {
  classifyEbirrSms,
  EBIRR_PARSER_VERSION,
  EBIRR_TEMPLATE_IDS,
  extractEbirrAmount,
  extractEbirrDateInfo,
  extractEbirrReference,
  parseEbirrSms,
} from './ebirr-sms-parser.js';

const BASELINE =
  '[–EBIRR-KAAFI–] Ref:803054471133\n' +
  'Confirmed. ETB5 Received from Ibrahim kamil Ibrahim (980030903), Date: 30/12/26 18:14:35';

describe('EBirr SMS parser — flexible templates', () => {
  it('parses the supplied real KAAFI format', () => {
    const parsed = parseEbirrSms('-EBIRR-KAAFI-', BASELINE, '2026-12-30T15:14:35.000Z');
    expect(parsed.providerId).toBe('ebirr');
    expect(parsed.providerName).toBe('Ebirr');
    expect(parsed.classification).toBe('INCOMING_PAYMENT');
    expect(parsed.transactionRef).toBe('803054471133');
    expect(parsed.amountEtb).toBe('5');
    expect(parsed.currency).toBe('ETB');
    expect(parsed.customerName).toBe('Ibrahim kamil Ibrahim');
    expect(parsed.customerPhone).toBe('+251980030903');
    expect(parsed.receiverName).toBeNull();
    expect(parsed.receiverAccount).toBeNull();
    expect(parsed.transactionAt).toBe('2026-12-30T15:14:35.000Z');
    expect(parsed.transactionDate).toBeNull();
    expect(parsed.transactionTimeUnknown).toBe(false);
    expect(parsed.originalSms).toBe(BASELINE);
    expect(parsed.parserVersion).toBe(EBIRR_PARSER_VERSION);
    expect(parsed.parserTemplate).toBe('ebirr-kaafi-ref-confirmed-v1');
    expect(parsed.parserConfidence).toBeGreaterThanOrEqual(0.9);
    expect(parsed.reason).toBeNull();
    expect(parsed.senderTrusted).toBe(true);
    expect(EBIRR_TEMPLATE_IDS).toContain(parsed.parserTemplate);
  });

  it('is tolerant of case, punctuation, spacing and compact ETB amount', () => {
    const parsed = parseEbirrSms(
      'ebirr',
      '[ - ebirr - kaafi - ]   REF : 803054471133\n' +
        'confirmed...  etb5   received   from   ibrahim  kamil ibrahim (0980030903),  date: 30/12/2026 6:14:35 pm',
    );
    expect(parsed.classification).toBe('INCOMING_PAYMENT');
    expect(parsed.transactionRef).toBe('803054471133');
    expect(parsed.amountEtb).toBe('5');
    expect(parsed.customerName?.toLowerCase()).toBe('ibrahim kamil ibrahim');
    expect(parsed.customerPhone).toBe('+251980030903');
    expect(parsed.transactionAt).toBe('2026-12-30T15:14:35.000Z');
    expect(parsed.parserTemplate).toBe('ebirr-kaafi-ref-confirmed-v1');
  });

  it('supports generic "You have received" wording with Reference label', () => {
    const parsed = parseEbirrSms(
      'EBIRR',
      '[-EBIRR-] You have received ETB 5.00 from Ibrahim Kamil Ibrahim (980030903) on 30/12/2026 18:14:35. Reference: 803054471133',
    );
    expect(parsed.classification).toBe('INCOMING_PAYMENT');
    expect(parsed.transactionRef).toBe('803054471133');
    expect(parsed.amountEtb).toBe('5.00');
    expect(parsed.customerName).toBe('Ibrahim Kamil Ibrahim');
    expect(parsed.customerPhone).toBe('+251980030903');
    expect(parsed.transactionAt).toBe('2026-12-30T15:14:35.000Z');
    expect(parsed.parserTemplate).toBe('ebirr-received-from-v1');
    expect(parsed.parserConfidence).toBeGreaterThanOrEqual(0.8);
  });

  it('supports "5.00 Birr received" wording and Transaction ID label', () => {
    const parsed = parseEbirrSms(
      'Ebirr',
      'Ebirr: 5.00 Birr received from 0912345678 (Ibrahim Kamil) on 2026-12-30 18:14:35. Transaction ID: 803054471133',
    );
    expect(parsed.classification).toBe('INCOMING_PAYMENT');
    expect(parsed.amountEtb).toBe('5.00');
    expect(parsed.currency).toBe('ETB');
    expect(parsed.transactionRef).toBe('803054471133');
    expect(parsed.customerName).toBe('Ibrahim Kamil');
    expect(parsed.customerPhone).toBe('+251912345678');
    expect(parsed.transactionAt).toBe('2026-12-30T15:14:35.000Z');
  });

  it('supports credited-to-account wording with explicit receiver evidence only', () => {
    const parsed = parseEbirrSms(
      'EBIRR',
      'EBIRR: ETB 100.00 credited to Tofik Abdurahman Muhammed account 1*******6470 ' +
        'from Ibrahim Kamil (980030903) on 30/12/26 18:14:35 Ref: 803054471134',
    );
    expect(parsed.classification).toBe('INCOMING_PAYMENT');
    expect(parsed.amountEtb).toBe('100.00');
    expect(parsed.transactionRef).toBe('803054471134');
    expect(parsed.customerName).toBe('Ibrahim Kamil');
    expect(parsed.receiverName).toBe('Tofik Abdurahman Muhammed');
    expect(parsed.receiverAccount).toBe('1*******6470');
    expect(parsed.parserTemplate).toBe('ebirr-credited-account-v1');
  });

  it('extracts receiver account without inventing a receiver name when only account is present', () => {
    const parsed = parseEbirrSms(
      'EBIRR',
      'You have received ETB 50.00 from Ibrahim Kamil (980030903) to your account 1*******6470. Ref: 803054471135 Date: 30/12/26 18:14:35',
    );
    expect(parsed.classification).toBe('INCOMING_PAYMENT');
    expect(parsed.receiverName).toBeNull();
    expect(parsed.receiverAccount).toBe('1*******6470');
  });

  it('never treats sender information as receiver information', () => {
    const parsed = parseEbirrSms('EBIRR', BASELINE);
    expect(parsed.customerName).toBe('Ibrahim kamil Ibrahim');
    expect(parsed.receiverName).toBeNull();
    expect(parsed.receiverAccount).toBeNull();
  });

  it.each([
    ['ETB5', '5'],
    ['ETB 5', '5'],
    ['ETB5.50', '5.50'],
    ['ETB 5.50', '5.50'],
    ['5.50 Birr', '5.50'],
    ['5,50 Birr', '5.50'],
    ['ETB 1,000.00', '1000.00'],
    ['Birr 1,250.50', '1250.50'],
  ])('normalizes amount %s to %s', (text, expected) => {
    expect(extractEbirrAmount(`You have received ${text} from Ibrahim Kamil (0980030903)`)).toEqual({
      amountEtb: expected,
      currency: 'ETB',
    });
  });

  it('ignores balance/fee amounts and does not parse zero amounts', () => {
    const parsed = parseEbirrSms(
      'EBIRR',
      'ETB 5.00 received from Ibrahim Kamil (980030903). Your current balance is ETB 51,827.57. Service Charge ETB 0.00. Ref: 803054471133',
    );
    expect(parsed.amountEtb).toBe('5.00');
    expect(extractEbirrAmount('Your balance is ETB 500.00')).toBeNull();
    expect(extractEbirrAmount('You have received ETB 0.00 from A B (0980030903)')).toBeNull();
  });

  it('ignores a new A/C balance before the transaction amount and keeps reference exact', () => {
    const parsed = parseEbirrSms(
      'EBIRR',
      'Your new A/C balance is ETB24175.00. Confirmed. ETB1000 Received from ' +
        'Roba Abdala Sanii (251934109489), Date: 30/12/26 18:14:35 Ref:3064671383',
    );
    expect(parsed.amountEtb).toBe('1000');
    expect(parsed.transactionRef).toBe('3064671383');
    expect(parsed.transactionAt).toBe('2026-12-30T15:14:35.000Z');
    expect(extractEbirrAmount('Your new A/C balance is ETB24175.00. ETB1000 Received'))
      .toEqual({ amountEtb: '1000', currency: 'ETB' });
    expect(extractEbirrReference('Transaction Receipt Ref: 3064671383')).toBe('3064671383');
  });

  it.each([
    ['+251980030903', '+251980030903'],
    ['251980030903', '+251980030903'],
    ['0980030903', '+251980030903'],
    ['980030903', '+251980030903'],
    ['+251 980 030 903', '+251980030903'],
  ])('normalizes phone %s to %s', (raw, expected) => {
    const parsed = parseEbirrSms(
      'EBIRR',
      `You have received ETB 5.00 from Ibrahim Kamil (${raw}) on 30/12/26 18:14:35. Ref: 803054471133`,
    );
    expect(parsed.customerPhone).toBe(expected);
  });

  it('supports phone-first sender clauses and numeric reference labels', () => {
    const parsed = parseEbirrSms(
      'EBIRR',
      'Ref : 803054471133 Confirmed. ETB 5 Received from 0980030903 (Ibrahim Kamil), Date: 30/12/26 18:14:35',
    );
    expect(parsed.customerName).toBe('Ibrahim Kamil');
    expect(parsed.customerPhone).toBe('+251980030903');
    expect(parsed.transactionRef).toBe('803054471133');
    expect(parsed.amountEtb).toBe('5');
  });

  it('extracts Id references and classifies KAAFI arrow/sent-to messages as outgoing', () => {
    const body =
      'EBIRR-KAAFI-> Id:803059335437 ETB25,Charges:ETB0.15 VAT:ETB0 sent to ' +
      'TEST RECIPIENT(901234567) at 31/12/26 14:50:12, Your balance is ETB401.11.';
    const parsed = parseEbirrSms('EBIRR', body);
    expect(parsed.classification).toBe('OUTGOING_PAYMENT');
    expect(parsed.transactionRef).toBe('803059335437');
    expect(extractEbirrReference('Id: 803059335437')).toBe('803059335437');
  });

  it('extracts multiple date/time formats as Addis Ababa time', () => {
    const cases: Array<[string, string]> = [
      ['30/12/26 18:14:35', '2026-12-30T15:14:35.000Z'],
      ['30/12/2026 6:14:35 PM', '2026-12-30T15:14:35.000Z'],
      ['2026-12-30 18:14:35', '2026-12-30T15:14:35.000Z'],
      ['Dec 30, 2026 6:14:35 PM', '2026-12-30T15:14:35.000Z'],
      ['30 Dec 2026 18:14:35', '2026-12-30T15:14:35.000Z'],
      ['30/12/2026 at 18:14', '2026-12-30T15:14:00.000Z'],
    ];
    for (const [source, expected] of cases) {
      const parsed = parseEbirrSms(
        'EBIRR',
        `ETB 5 received from Ibrahim Kamil (980030903) on ${source}. Ref: 803054471133`,
      );
      expect(parsed.transactionAt, source).toBe(expected);
    }
  });

  it('flags date-only messages without inventing a time', () => {
    const info = extractEbirrDateInfo('30/12/2026');
    expect(info.instant).toBeNull();
    expect(info.dateOnly).toBe('2026-12-30');
    const parsed = parseEbirrSms(
      'EBIRR',
      'ETB 5 received from Ibrahim Kamil (980030903) on 30/12/2026. Ref: 803054471133',
    );
    expect(parsed.transactionAt).toBeNull();
    expect(parsed.transactionDate).toBe('2026-12-30');
    expect(parsed.transactionTimeUnknown).toBe(true);
  });

  it('flags a missing transaction date instead of fabricating one', () => {
    const parsed = parseEbirrSms(
      'EBIRR',
      'You have received ETB 5.00 from Ibrahim Kamil (980030903). Ref: 803054471133',
    );
    expect(parsed.classification).toBe('INCOMING_PAYMENT');
    expect(parsed.transactionAt).toBeNull();
    expect(parsed.transactionDate).toBeNull();
    expect(parsed.transactionTimeUnknown).toBe(false);
    expect(parsed.reason).toBe('MISSING_DATE');
    expect(parsed.parserConfidence).toBeLessThan(0.75);
  });

  it('never fabricates an invalid date', () => {
    const parsed = parseEbirrSms(
      'EBIRR',
      'ETB 5 received from Ibrahim Kamil (980030903) on 31/02/2026 18:14:35. Ref: 803054471133',
    );
    expect(parsed.transactionAt).toBeNull();
    expect(parsed.reason).toBe('INVALID_DATE');
    expect(parsed.transactionDate).toBeNull();
  });

  it('supports missing reference with manual-review metadata and lower confidence', () => {
    const parsed = parseEbirrSms(
      'EBIRR',
      'You have received ETB 5.00 from Ibrahim Kamil (980030903) on 30/12/2026 18:14:35',
    );
    expect(parsed.classification).toBe('INCOMING_PAYMENT');
    expect(parsed.transactionRef).toBeNull();
    expect(parsed.reason).toBe('MISSING_TRANSACTION_REFERENCE');
    expect(parsed.parserConfidence).toBeLessThan(0.9);
    expect(parsed.amountEtb).toBe('5.00');
  });

  it('supports missing receiver information without fabricating it', () => {
    const parsed = parseEbirrSms('EBIRR', BASELINE);
    expect(parsed.receiverName).toBeNull();
    expect(parsed.receiverAccount).toBeNull();
    expect(parsed.parserConfidence).toBeGreaterThan(0.8);
  });

  it('classifies outgoing transfers separately and never returns incoming', () => {
    for (const body of [
      'EBIRR: You have successfully transferred ETB 5.00 to Ibrahim Kamil (0980030903). Ref: 803054471133',
      'EBIRR: ETB 5.00 has been debited from your account 1*******6470 to Ibrahim Kamil. Transaction ID: 803054471133',
      'EBIRR: You have sent 5.00 Birr to 0912345678. Reference: 803054471133',
    ]) {
      expect(classifyEbirrSms(body), body).toBe('OUTGOING_PAYMENT');
      const parsed = parseEbirrSms('EBIRR', body);
      expect(parsed.classification).toBe('OUTGOING_PAYMENT');
      expect(parsed.parserTemplate).toBe('ebirr-outgoing-transfer-v1');
    }
  });

  it('classifies reversals before incoming/outgoing cues', () => {
    for (const body of [
      'EBIRR: Transaction reversal of ETB 5.00 received from Ibrahim Kamil (980030903). Ref: 803054471133',
      'EBIRR: ETB 5.00 received from Ibrahim Kamil was refunded. Ref: 803054471133',
    ]) {
      expect(classifyEbirrSms(body), body).toBe('PAYMENT_REVERSAL');
      const parsed = parseEbirrSms('EBIRR', body);
      expect(parsed.classification).toBe('PAYMENT_REVERSAL');
      expect(parsed.parserTemplate).toBe('ebirr-payment-reversal-v1');
    }
  });

  it('classifies failed/declined/cancelled messages as PAYMENT_FAILED', () => {
    for (const body of [
      'EBIRR: Payment of ETB 5.00 from Ibrahim Kamil failed. Ref: 803054471133',
      'EBIRR: Transaction declined for ETB 5.00. Ref: 803054471133',
      'EBIRR: Payment cancelled. ETB 5.00 from Ibrahim Kamil (980030903). Transaction ID: 803054471133',
    ]) {
      expect(classifyEbirrSms(body), body).toBe('PAYMENT_FAILED');
      expect(parseEbirrSms('EBIRR', body).parserTemplate).toBe('ebirr-payment-failed-v1');
    }
  });

  it('classifies contradictory incoming+outgoing messages as UNKNOWN', () => {
    const body = 'ETB 5.00 received from Ibrahim Kamil but you have sent ETB 5.00 to Abebe. Transaction ID: 803054471133';
    expect(classifyEbirrSms(body)).toBe('UNKNOWN');
    const parsed = parseEbirrSms('EBIRR', body);
    expect(parsed.classification).toBe('UNKNOWN');
    expect(parsed.reason).toBe('AMBIGUOUS_PAYMENT_CUE');
    expect(parsed.parserTemplate).toBe('ebirr-unknown-v1');
  });

  it('keeps unrelated and malicious/misleading messages UNKNOWN or untrusted', () => {
    const unrelated = parseEbirrSms('EBIRR', 'Your EBirr balance is ETB 500.00.');
    expect(unrelated.classification).toBe('UNKNOWN');

    const noAmount = parseEbirrSms('EBIRR', 'You have received a payment from Ibrahim Kamil (980030903). Ref: 803054471133');
    expect(noAmount.classification).toBe('UNKNOWN');
    expect(noAmount.amountEtb).toBeNull();
    expect(noAmount.reason).toBe('NO_AMOUNT');

    const untrusted = parseEbirrSms('+251900000000', BASELINE);
    expect(untrusted.classification).toBe('UNKNOWN');
    expect(untrusted.customerName).toBeNull();
    expect(untrusted.amountEtb).toBeNull();
    expect(untrusted.reason).toBe('UNTRUSTED_SENDER');
    expect(untrusted.parserConfidence).toBe(0);

    const misleading = parseEbirrSms(
      'EBIRR',
      'ETB 5.00 received from Ibrahim Kamil (980030903) failed. Transaction ID: 803054471133',
    );
    expect(misleading.classification).toBe('PAYMENT_FAILED');
    expect(misleading.parserTemplate).toBe('ebirr-payment-failed-v1');
  });

  it('extracts receipt links as opaque strings without fetching or treating them as proof', () => {
    const parsed = parseEbirrSms(
      'EBIRR',
      'You have received ETB 5.00 from Ibrahim Kamil (980030903). Ref: 803054471133 ' +
        'https://receipt.ebirr.com/abc123',
    );
    expect(parsed.receiptUrl).toBe('https://receipt.ebirr.com/abc123');
    expect(parsed.classification).toBe('INCOMING_PAYMENT');
  });

  it('extracts reference labels flexibly', () => {
    expect(extractEbirrReference('Ref:803054471133')).toBe('803054471133');
    expect(extractEbirrReference('Reference : 803054471133')).toBe('803054471133');
    expect(extractEbirrReference('Transaction ID: 803054471133')).toBe('803054471133');
    expect(extractEbirrReference('Transaction No: 803054471133')).toBe('803054471133');
    expect(extractEbirrReference('No reference in this message')).toBeNull();
    expect(extractEbirrReference('Ref: SUCCESS')).toBeNull();
  });
});
