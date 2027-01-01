import 'dotenv/config';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type { ConfigService } from '@nestjs/config';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { SMS_PROVIDER, type SmsProvider } from '../src/auth/sms/sms.provider.js';
import {
  PAYMENT_EVIDENCE_OCR,
  type OcrRecognitionResult,
  type PaymentEvidenceOcr,
} from '../src/payments/payment-evidence-ocr.js';
import {
  RECEIPT_LINK_VERIFIER,
  ReceiptLinkVerifier,
  type ReceiptEvidence,
  type ReceiptPageParser,
} from '../src/payments/receipt-link-verifier.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Verify a payment from a photo of a payment SMS / receipt.
 * Skipped when TEST_DATABASE_URL is not configured.
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeWithDb = TEST_URL ? describe : describe.skip;

class NoopSms implements SmsProvider {
  async send(): Promise<void> {}
}

class FakeOcr implements PaymentEvidenceOcr {
  result: OcrRecognitionResult = { text: '', confidence: 0 };
  error: Error | null = null;

  async recognize(): Promise<OcrRecognitionResult> {
    if (this.error) throw this.error;
    return this.result;
  }
}

const PASSWORD = 'ReceiptVerify1!';
const OWNER_EMAIL = 'receipt-verify-owner@e2e.et';
const OTHER_OWNER_EMAIL = 'receipt-verify-other@e2e.et';
const CUSTOMER_PHONE = '+251911000301';
const STAFF_EMAIL = 'receipt-verify-staff@e2e.et';
const TEST_HOST = 'transactioninfo.ethiotelecom.et';
const CUSTOMER_NAME = 'Abebe Kebede';
const RECEIVER_NAME = 'Payment Hotel';
const RECEIVER_ACCOUNT = '1000123456789';

const png = (marker = 1) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(64, marker),
  ]);

// Offline test-only receipt parser/source; production ships all hosts disabled
// and no parsers until real anonymized samples are reviewed.
const receiptParser: ReceiptPageParser = {
  providerId: 'telebirr',
  parse({ body }): ReceiptEvidence | null {
    const tag = (name: string) =>
      new RegExp(`<${name}>(.*?)</${name}>`, 'is').exec(body)?.[1]?.trim() ?? null;
    const transactionRef = tag('ref');
    const amountEtb = tag('amount');
    const transactionAt = tag('time');
    if (!transactionRef || !amountEtb || !transactionAt) return null;
    return {
      transactionRef,
      amountEtb,
      transactionAt: new Date(transactionAt),
      payerName: tag('payer'),
      payerPhone: tag('phone'),
      receiverName: tag('receiver'),
      receiverAccount: tag('receiverAccount'),
    };
  },
};

const testReceiptVerifier = new ReceiptLinkVerifier({
  sources: [
    {
      providerId: 'telebirr',
      host: TEST_HOST,
      port: 443,
      enabled: true,
      allowedContentTypes: ['text/html'],
    },
    {
      providerId: 'zamzam',
      host: 'receipt.zamzambank.com.et',
      port: 443,
      enabled: false,
      allowedContentTypes: ['text/html'],
    },
  ],
  parsers: [receiptParser],
  resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
  transport: async (req) => {
    if (req.url.pathname.startsWith('/unreachable')) {
      throw Object.assign(new Error('receipt unreachable'), { code: 'RECEIPT_FETCH_FAILED' });
    }
    const q = req.url.searchParams;
    const body =
      `<html><ref>${q.get('ref') ?? ''}</ref><amount>${q.get('amount') ?? ''}</amount>` +
      `<time>${q.get('time') ?? ''}</time><payer>${q.get('payer') ?? ''}</payer>` +
      `<phone>${q.get('phone') ?? ''}</phone><receiver>${q.get('receiver') ?? ''}</receiver>` +
      `<receiverAccount>${q.get('receiverAccount') ?? ''}</receiverAccount></html>`;
    return {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body,
      bytes: Buffer.byteLength(body),
    };
  },
});

describeWithDb('Verify payment from photo / SMS receipt (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ocr: FakeOcr;
  let businessId: string;
  let otherBusinessId: string;
  let ownerToken: string;
  let otherOwnerToken: string;
  let staffToken: string;
  let customerId: string;

  const api = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const recentTime = (minutesAgo = 10) => {
    const utc = new Date(Date.now() - minutesAgo * 60 * 1000);
    const addis = new Date(utc.getTime() + 3 * 60 * 60 * 1000);
    const pad = (value: number) => String(value).padStart(2, '0');
    return {
      iso: utc.toISOString(),
      display:
        `${pad(addis.getUTCDate())}/${pad(addis.getUTCMonth() + 1)}/${addis.getUTCFullYear()} ` +
        `${pad(addis.getUTCHours())}:${pad(addis.getUTCMinutes())}:${pad(addis.getUTCSeconds())}`,
    };
  };

  const receiptUrl = (ref: string, overrides: Record<string, string> = {}, host = TEST_HOST) => {
    const url = new URL(`https://${host}/r`);
    const params: Record<string, string | undefined> = {
      ref,
      amount: '500.00',
      time: recentTime().iso,
      payer: CUSTOMER_NAME,
      phone: CUSTOMER_PHONE,
      receiver: RECEIVER_NAME,
      receiverAccount: RECEIVER_ACCOUNT,
      ...overrides,
    };
    for (const [key, value] of Object.entries(params)) {
      if (value != null) url.searchParams.set(key, value);
    }
    return url.toString();
  };

  const jsonPayload = (overrides: Record<string, unknown> = {}) => ({
    providerId: 'telebirr',
    captureType: 'MANUAL',
    transactionRef: `TST${Math.floor(Math.random() * 1e8)}`,
    amountEtb: '500.00',
    transactionAt: recentTime().iso,
    payerName: CUSTOMER_NAME,
    payerPhone: CUSTOMER_PHONE,
    receiverName: RECEIVER_NAME,
    receiverAccount: RECEIVER_ACCOUNT,
    customerPhone: CUSTOMER_PHONE,
    inputSource: 'SHARE',
    idempotencyKey: `verify-${Math.random().toString(36).slice(2)}-${Date.now()}`,
    ...overrides,
  });

  const tokenFor = async (email: string) =>
    (
      await api().post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200)
    ).body.accessToken as string;

  beforeAll(async () => {
    prisma = new PrismaService({ getOrThrow: () => TEST_URL } as unknown as ConfigService);
    await prisma.$connect();
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "payment_evidence", "payment_receiving_accounts", "payment_payer_aliases",
         "payment_settings", "payment_transactions", "payment_sms_reviews",
         "audit_logs", "fraud_flags", "transactions",
         "redemptions", "coin_wallets", "services", "staff", "coin_rules", "campaigns",
         "subscriptions", "notifications", "refresh_tokens", "device_tokens",
         "businesses", "users", "otp_codes", "physical_cards" CASCADE`,
    );

    const passwordHash = await hash(PASSWORD);
    const owner = await prisma.user.create({
      data: { phone: '+251911000302', email: OWNER_EMAIL, passwordHash, role: 'OWNER' },
    });
    const otherOwner = await prisma.user.create({
      data: { phone: '+251911000303', email: OTHER_OWNER_EMAIL, passwordHash, role: 'OWNER' },
    });
    const customer = await prisma.user.create({
      data: { phone: CUSTOMER_PHONE, fullName: CUSTOMER_NAME, role: 'CLIENT' },
    });
    customerId = customer.id;
    const staffUser = await prisma.user.create({
      data: { phone: '+251911000304', email: STAFF_EMAIL, passwordHash, role: 'STAFF', fullName: 'Staff' },
    });

    const business = await prisma.business.create({
      data: { ownerId: owner.id, name: RECEIVER_NAME, status: 'ACTIVE', city: 'Addis Ababa' },
    });
    businessId = business.id;
    await prisma.staff.create({ data: { userId: staffUser.id, businessId, status: 'ACTIVE' } });
    await prisma.coinRule.create({
      data: { businessId, etbPerCoin: '100.00', bonusMultiplier: '1.00', active: true },
    });
    await prisma.coinWallet.create({
      data: { customerId: customer.id, businessId, balance: 0, activatedAt: new Date() },
    });
    await prisma.paymentReceivingAccount.create({
      data: {
        businessId,
        providerId: 'telebirr',
        receiverName: RECEIVER_NAME,
        accountNormalized: RECEIVER_ACCOUNT,
        accountLast4: '6789',
        active: true,
      },
    });
    await prisma.paymentReceivingAccount.create({
      data: {
        businessId,
        providerId: 'coopay',
        receiverName: RECEIVER_NAME,
        accountNormalized: RECEIVER_ACCOUNT,
        accountLast4: '6789',
        active: true,
      },
    });

    const otherBusiness = await prisma.business.create({
      data: { ownerId: otherOwner.id, name: 'Other Hotel', status: 'ACTIVE' },
    });
    otherBusinessId = otherBusiness.id;

    ocr = new FakeOcr();
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(SMS_PROVIDER)
      .useValue(new NoopSms())
      .overrideProvider(RECEIPT_LINK_VERIFIER)
      .useValue(testReceiptVerifier)
      .overrideProvider(PAYMENT_EVIDENCE_OCR)
      .useValue(ocr)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    ownerToken = await tokenFor(OWNER_EMAIL);
    otherOwnerToken = await tokenFor(OTHER_OWNER_EMAIL);
    staffToken = await tokenFor(STAFF_EMAIL);
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/devices`)
      .set(as(ownerToken))
      .send({ providerId: 'telebirr', deviceId: 'receipt-device-telebirr-0001' })
      .expect(201);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('holds a receipt photo without trusted owner SMS for review and never verifies or rewards', async () => {
    const ref = 'TSTPHOTO01';
    const time = recentTime();
    const link = receiptUrl(ref, { time: time.iso });
    ocr.result = {
      confidence: 0.95,
      text:
        `Telebirr: You have received ETB 500.00 from ${CUSTOMER_NAME} (0911000301) ` +
        `on ${time.display}. Credited to ${RECEIVER_NAME}. ` +
        `Receiver Account: ${RECEIVER_ACCOUNT}. Ref: ${ref}. Receipt: ${link}`,
    };
    ocr.error = null;

    const response = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'telebirr')
      .field('amountEtb', '500.00')
      .field('inputSource', 'PHOTO')
      .field('customerPhone', CUSTOMER_PHONE)
      .field('idempotencyKey', 'verify-photo-valid-0001')
      .attach('file', png(1), { filename: 'receipt.png', contentType: 'image/png' })
      .expect(201);

    expect(response.body.receiptVerification.outcome).toBe('MANUAL_REVIEW');
    expect(response.body.receiptVerification.reasonCode).toBe('OWNER_RECEIVER_EVIDENCE_PENDING');
    expect(response.body.receiptVerification.receipt).toMatchObject({
      status: 'PARSED',
      host: TEST_HOST,
    });
    expect(response.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(response.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(response.body.payment.coinsAwarded).toBe(0);
    expect(response.body.payment.rewardStatus).toBe('NOT_PROCESSED');
    expect(response.body.payment.failureReason).toBe('OWNER_RECEIVER_EVIDENCE_PENDING');
    expect(response.body.payment.receiptUrl).toBe(link);

    const paymentId = response.body.payment.id as string;
    expect(await prisma.transaction.count({ where: { businessId } })).toBe(0);

    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('PAYMENT_REWARD_WORKFLOW_INCOMPLETE'));
    expect(await prisma.transaction.count({ where: { businessId, type: 'EARN' } })).toBe(0);

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'payment.receipt_manual_review', entityId: paymentId },
    });
    expect(audit).toBeTruthy();
  }, 30_000);

  it('flags an edited amount as Mismatch and never verifies or rewards it', async () => {
    const ref = 'TSTAMT02';
    const response = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify`)
      .set(as(ownerToken))
      .send(
        jsonPayload({
          transactionRef: ref,
          amountEtb: '499.99',
          receiptUrl: receiptUrl(ref, { amount: '500.00' }),
        }),
      )
      .expect(201);

    expect(response.body.receiptVerification.outcome).toBe('MISMATCH');
    expect(response.body.receiptVerification.reasonCode).toBe('RECEIPT_AMOUNT_MISMATCH');
    expect(response.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(response.body.payment.coinsAwarded).toBe(0);

    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${response.body.payment.id}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(409);
  });

  it('flags a wrong receiver as Mismatch against registered receiving accounts', async () => {
    const ref = 'TSTRCV03';
    const response = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify`)
      .set(as(ownerToken))
      .send(
        jsonPayload({
          transactionRef: ref,
          receiverName: 'Wrong Hotel',
          receiverAccount: '9999999999999',
          receiptUrl: receiptUrl(ref, {
            receiver: 'Wrong Hotel',
            receiverAccount: '9999999999999',
          }),
        }),
      )
      .expect(201);

    expect(response.body.receiptVerification.outcome).toBe('MISMATCH');
    expect(response.body.receiptVerification.reasons).toEqual(
      expect.arrayContaining(['RECEIVER_ACCOUNT_MISMATCH', 'RECEIVER_NAME_MISMATCH']),
    );
    expect(response.body.payment.verificationStatus).toBe('UNVERIFIED');
  });

  it('returns Duplicate when a reference has already been verified/rewarded', async () => {
    const response = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify`)
      .set(as(ownerToken))
      .send(
        jsonPayload({
          transactionRef: 'TSTPHOTO01',
          amountEtb: '900.00',
          receiptUrl: receiptUrl('TSTPHOTO01', { amount: '900.00' }),
        }),
      )
      .expect(201);

    expect(response.body.receiptVerification.outcome).toBe('DUPLICATE');
    expect(response.body.receiptVerification.reasonCode).toBe('DUPLICATE_REFERENCE');
    expect(await prisma.transaction.count({ where: { businessId, type: 'EARN' } })).toBe(0);
  });

  it('holds customer outgoing SMS/photo as untrusted payer evidence and never verifies or rewards it', async () => {
    const ref = 'TSTDEBIT07';
    const jsonResponse = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify`)
      .set(as(ownerToken))
      .send(
        jsonPayload({
          transactionRef: ref,
          direction: 'OUTGOING',
          receiptUrl: receiptUrl(ref),
        }),
      )
      .expect(201);
    expect(jsonResponse.body.payment).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
    });
    expect(jsonResponse.body.receiptVerification).toMatchObject({
      outcome: 'MANUAL_REVIEW',
      reasonCode: 'OWNER_RECEIVER_EVIDENCE_PENDING',
    });
    expect(
      await prisma.paymentTransaction.count({ where: { businessId, transactionRef: ref } }),
    ).toBe(1);

    ocr.result = {
      confidence: 0.95,
      text:
        'Telebirr: You have transferred ETB 500.00 to Abebe Kebede (0911223344). ' +
        'Transaction ID: TSTDEBIT08.',
    };
    ocr.error = null;
    const before = await prisma.paymentTransaction.count({ where: { businessId } });
    const photoResponse = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'telebirr')
      .field('amountEtb', '500.00')
      .field('idempotencyKey', 'verify-photo-debit-0001')
      .attach('file', png(2), { filename: 'debit.png', contentType: 'image/png' })
      .expect(201);
    expect(['MANUAL_REVIEW', 'MISMATCHED']).toContain(photoResponse.body.payment.status);
    expect(photoResponse.body.payment).toMatchObject({
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
    });
    expect(await prisma.paymentTransaction.count({ where: { businessId } })).toBe(before + 1);
    expect(await prisma.transaction.count({ where: { businessId, type: 'EARN' } })).toBe(0);
  });

  it('holds a look-alike receipt domain for Manual review without fetching it', async () => {
    const ref = 'TSTEVIL04';
    const lookAlike = receiptUrl(ref, {}, `${TEST_HOST}.evil.test`);
    const response = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify`)
      .set(as(ownerToken))
      .send(
        jsonPayload({
          transactionRef: ref,
          receiptUrl: lookAlike,
        }),
      )
      .expect(201);

    expect(response.body.receiptVerification.outcome).toBe('MANUAL_REVIEW');
    expect(response.body.receiptVerification.reasonCode).toBe('RECEIPT_HOST_NOT_ALLOWED');
    expect(response.body.receiptVerification.receipt.status).toBe('FAILED');
    expect(response.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(response.body.payment.receiptUrl).toBe(lookAlike);
  });

  it('holds an unreachable receipt link for Manual review', async () => {
    const ref = 'TSTDOWN05';
    const url = new URL(`https://${TEST_HOST}/unreachable`);
    url.searchParams.set('ref', ref);
    const response = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify`)
      .set(as(ownerToken))
      .send(jsonPayload({ transactionRef: ref, receiptUrl: url.toString() }))
      .expect(201);

    expect(response.body.receiptVerification.outcome).toBe('MANUAL_REVIEW');
    expect(response.body.receiptVerification.reasonCode).toBe('RECEIPT_FETCH_FAILED');
    expect(response.body.payment.verificationStatus).toBe('UNVERIFIED');
  });

  it('holds bad OCR confidence for Manual review and never verifies or rewards', async () => {
    const ref = 'TSTBAD06';
    ocr.result = {
      confidence: 0.25,
      text: 'Telebirr received ETB 500.00 maybe ref TSTBAD06 unclear',
    };
    ocr.error = null;
    const response = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'telebirr')
      .field('amountEtb', '500.00')
      .field('transactionRef', ref)
      .field('customerPhone', CUSTOMER_PHONE)
      .field('idempotencyKey', 'verify-photo-badocr-0001')
      .attach('file', png(3), { filename: 'blurry.png', contentType: 'image/png' })
      .expect(201);

    expect(response.body.receiptVerification.outcome).toBe('MANUAL_REVIEW');
    expect(response.body.receiptVerification.reasonCode).toBe('LOW_OCR_CONFIDENCE');
    expect(response.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(response.body.payment.coinsAwarded).toBe(0);
    expect(await prisma.transaction.count({ where: { businessId, type: 'EARN' } })).toBe(0);
  });

  it('keeps a ZamZam date-only OCR SMS as date-only and Manual review (host disabled), never scan-date-missing', async () => {
    ocr.result = {
      confidence: 0.95,
      text:
        `Dear ${RECEIVER_NAME}, your account *******000000 has been credited with ETB 4,930.00 ` +
        'on 28/12/2026 by TEST HOTEL. Your current balance is ETB 20,000.00.\n' +
        'https://receipt.zamzambank.com.et/receipt/000000000\n' +
        'Make your transactions faster, safer, and easier with the ZamZam Digital App.\n' +
        'Download the app and activate your account. Link:\n' +
        'https://onelink.to/vr2rfd\n' +
        'Thank you for banking with us!',
    };
    ocr.error = null;
    const response = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'zamzam')
      .field('amountEtb', '4930.00')
      .field('idempotencyKey', 'verify-photo-zamzam-0001')
      .attach('file', png(4), { filename: 'zamzam.png', contentType: 'image/png' })
      .expect(201);

    expect(response.body.receiptVerification.outcome).toBe('MANUAL_REVIEW');
    expect(response.body.receiptVerification.reasonCode).toBe('RECEIPT_SOURCE_DISABLED');
    expect(response.body.payment.failureReason).toBe('RECEIPT_SOURCE_DISABLED');
    expect(response.body.payment.transactionRef).toBe('000000000');
    expect(response.body.payment.transactionDate).toBe('2026-12-28');
    expect(response.body.payment.transactionTimeUnknown).toBe(true);
    expect(response.body.payment.scanDateIssue).toBeNull();
    expect(response.body.payment.receiverName).toBe(RECEIVER_NAME);
    expect(response.body.payment.receiverAccountMasked).toBe('*******000000');
    expect(response.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(response.body.payment.coinsAwarded).toBe(0);
    expect(await prisma.transaction.count({ where: { businessId, type: 'EARN' } })).toBe(0);
  }, 30_000);

  it('lets staff submit receipt evidence but cannot verify or reward it, with tenant isolation', async () => {
    const ref = 'TSTSTAFF09';
    const verified = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify`)
      .set(as(staffToken))
      .send(
        jsonPayload({
          transactionRef: ref,
          receiptUrl: receiptUrl(ref),
        }),
      )
      .expect(201);
    expect(verified.body.receiptVerification.outcome).toBe('MANUAL_REVIEW');
    expect(verified.body.receiptVerification.reasonCode).toBe('OWNER_RECEIVER_EVIDENCE_PENDING');
    expect(verified.body.payment.coinsAwarded).toBe(0);
    expect(verified.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(verified.body.payment.verificationStatus).toBe('UNVERIFIED');

    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${verified.body.payment.id}/process`)
      .set(as(staffToken))
      .send({})
      .expect(403);

    await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify`)
      .set(as(otherOwnerToken))
      .send(
        jsonPayload({
          transactionRef: 'TSTCROSS10',
          receiptUrl: receiptUrl('TSTCROSS10'),
        }),
      )
      .expect(403);

    await api()
      .post(`/api/v1/businesses/${otherBusinessId}/payments/receipt-verify`)
      .set(as(ownerToken))
      .send(
        jsonPayload({
          transactionRef: 'TSTCROSS11',
          receiptUrl: receiptUrl('TSTCROSS11'),
        }),
      )
      .expect(403);
  }, 30_000);

  it('holds a photo without owner SMS as untrusted evidence and links a late owner SMS without rewarding', async () => {
    const ref = 'TSTAUTOPHOTO1';
    const time = recentTime(5);
    const link = receiptUrl(ref, { time: time.iso });
    const walletBefore = await prisma.coinWallet.findUniqueOrThrow({
      where: { customerId_businessId: { customerId, businessId } },
    });
    ocr.result = {
      confidence: 0.95,
      text:
        `Telebirr: You have received ETB 500.00 from ${CUSTOMER_NAME} (0911000301) ` +
        `on ${time.display}. Credited to ${RECEIVER_NAME}. ` +
        `Receiver Account: ${RECEIVER_ACCOUNT}. Ref: ${ref}. Receipt: ${link}`,
    };
    ocr.error = null;

    const response = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'telebirr')
      .field('amountEtb', '500.00')
      .field('inputSource', 'PHOTO')
      .field('idempotencyKey', 'verify-photo-auto-0001')
      .attach('file', png(5), { filename: 'auto.png', contentType: 'image/png' })
      .expect(201);

    expect(response.body.receiptVerification.outcome).toBe('MANUAL_REVIEW');
    expect(response.body.receiptVerification.reasonCode).toBe('OWNER_RECEIVER_EVIDENCE_PENDING');
    expect(response.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(response.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(response.body.payment.rewardStatus).toBe('NOT_PROCESSED');
    expect(response.body.payment.customerId).toBeNull();
    expect(response.body.payment.smsMatched).toBe(false);
    expect(response.body.payment.coinsAwarded).toBe(0);

    const paymentId = response.body.payment.id as string;
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${paymentId}`, type: 'EARN' },
      }),
    ).toBe(0);
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(409);

    // A later owner SMS with the same reference links to the same payment but
    // still waits for customer payer evidence and a valid FS No.
    const lateSms = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send({
        providerId: 'telebirr',
        senderId: 'Telebirr',
        transactionRef: ref,
        amountEtb: '500.00',
        transactionAt: time.iso,
        customerPhone: CUSTOMER_PHONE,
        customerName: CUSTOMER_NAME,
        receiverName: RECEIVER_NAME,
        receiverAccount: RECEIVER_ACCOUNT,
        direction: 'CREDIT',
        statusHint: 'SUCCESS',
        classification: 'INCOMING_PAYMENT',
        parserTemplate: 'telebirr-merchant-received-v1',
        parserConfidence: 0.99,
        currency: 'ETB',
        deviceId: 'receipt-device-telebirr-0001',
      })
      .expect(201);

    expect(lateSms.body.payment.id).toBe(paymentId);
    expect(lateSms.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(lateSms.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(lateSms.body.payment.rewardStatus).toBe('NOT_PROCESSED');
    expect(lateSms.body.payment.smsMatched).toBe(true);
    expect(lateSms.body.payment.smsMatchedAt).not.toBeNull();
    expect(lateSms.body.payment.coinsAwarded).toBe(0);
    expect(await prisma.paymentTransaction.count({
      where: { businessId, providerId: 'telebirr', transactionRef: ref },
    })).toBe(1);
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${paymentId}`, type: 'EARN' },
      }),
    ).toBe(0);
    const walletFinal = await prisma.coinWallet.findUniqueOrThrow({
      where: { customerId_businessId: { customerId, businessId } },
    });
    expect(walletFinal.balance).toBe(walletBefore.balance);
  }, 30_000);

  it('holds a photo for review when the payer does not match the customer and never rewards', async () => {
    const ref = 'TSTPAYERMISMATCH1';
    const time = recentTime(5);
    const link = receiptUrl(ref, {
      time: time.iso,
      payer: 'Other Person',
      phone: '+251911000399',
    });
    ocr.result = {
      confidence: 0.95,
      text:
        `Telebirr: You have received ETB 500.00 from Other Person (0911000399) ` +
        `on ${time.display}. Credited to ${RECEIVER_NAME}. ` +
        `Receiver Account: ${RECEIVER_ACCOUNT}. Ref: ${ref}. Receipt: ${link}`,
    };
    ocr.error = null;

    const response = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'telebirr')
      .field('amountEtb', '500.00')
      .field('inputSource', 'PHOTO')
      .field('idempotencyKey', 'verify-photo-payer-mismatch-0001')
      .attach('file', png(6), { filename: 'payer-mismatch.png', contentType: 'image/png' })
      .expect(201);

    expect(response.body.receiptVerification.outcome).toBe('MANUAL_REVIEW');
    expect(response.body.receiptVerification.reasonCode).toBe('OWNER_RECEIVER_EVIDENCE_PENDING');
    expect(response.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(response.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(response.body.payment.customerId).toBeNull();
    expect(response.body.payment.rewardStatus).toBe('NOT_PROCESSED');
    expect(response.body.payment.coinsAwarded).toBe(0);
    expect(response.body.payment.failureReason).toBe('OWNER_RECEIVER_EVIDENCE_PENDING');
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${response.body.payment.id}` },
      }),
    ).toBe(0);
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${response.body.payment.id}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(409);
  }, 30_000);

  it('keeps a photo older than 24 hours in owner manual review and never auto-rewards', async () => {
    const ref = 'TSTOLD24H001';
    const time = recentTime(25 * 60);
    const link = receiptUrl(ref, { time: time.iso });
    ocr.result = {
      confidence: 0.95,
      text:
        `Telebirr: You have received ETB 500.00 from ${CUSTOMER_NAME} (0911000301) ` +
        `on ${time.display}. Credited to ${RECEIVER_NAME}. ` +
        `Receiver Account: ${RECEIVER_ACCOUNT}. Ref: ${ref}. Receipt: ${link}`,
    };
    ocr.error = null;

    const response = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'telebirr')
      .field('amountEtb', '500.00')
      .field('inputSource', 'PHOTO')
      .field('idempotencyKey', 'verify-photo-old-0001')
      .attach('file', png(7), { filename: 'old.png', contentType: 'image/png' })
      .expect(201);

    expect(response.body.receiptVerification.outcome).toBe('MANUAL_REVIEW');
    expect(response.body.receiptVerification.reasonCode).toBe('PAYMENT_TOO_OLD');
    expect(response.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(response.body.payment.status).toBe('PENDING');
    expect(response.body.payment.coinsAwarded).toBe(0);
  }, 30_000);

  it('keeps a photo with no receipt link in owner manual review and never auto-rewards', async () => {
    const ref = 'TSTNOLINK001';
    const time = recentTime(5);
    ocr.result = {
      confidence: 0.95,
      text:
        `Telebirr: You have received ETB 500.00 from ${CUSTOMER_NAME} (0911000301) ` +
        `on ${time.display}. Credited to ${RECEIVER_NAME}. ` +
        `Receiver Account: ${RECEIVER_ACCOUNT}. Ref: ${ref}.`,
    };
    ocr.error = null;

    const response = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'telebirr')
      .field('amountEtb', '500.00')
      .field('inputSource', 'PHOTO')
      .field('idempotencyKey', 'verify-photo-no-link-0001')
      .attach('file', png(8), { filename: 'no-link.png', contentType: 'image/png' })
      .expect(201);

    expect(response.body.receiptVerification.outcome).toBe('MANUAL_REVIEW');
    expect(response.body.receiptVerification.reasonCode).toBe('RECEIPT_LINK_MISSING');
    expect(response.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(response.body.payment.status).toBe('PENDING');
    expect(response.body.payment.rewardStatus).toBe('NOT_PROCESSED');
    expect(response.body.payment.coinsAwarded).toBe(0);
  }, 30_000);

  it('links a COOPay trusted SMS and an EBirr receipt scan of the same rail, never duplicating the payment', async () => {
    const ref = '3074678811';
    const time = recentTime(5);
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send({
        providerId: 'coopay',
        senderId: 'COOPayEBIRR',
        transactionRef: ref,
        amountEtb: '100.00',
        transactionAt: time.iso,
        customerPhone: CUSTOMER_PHONE,
        customerName: CUSTOMER_NAME,
        receiverName: RECEIVER_NAME,
        receiverAccount: RECEIVER_ACCOUNT,
        direction: 'CREDIT',
        statusHint: 'SUCCESS',
        classification: 'INCOMING_PAYMENT',
        parserTemplate: 'ebirr-credited-account-v1',
        parserConfidence: 0.95,
        currency: 'ETB',
      })
      .expect(201);
    const trustedId = created.body.payment.id as string;
    expect(created.body.payment.source).toBe('SMS');
    expect(created.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(created.body.payment.verificationStatus).toBe('UNVERIFIED');

    ocr.result = {
      confidence: 0.95,
      text:
        '[–EBIRR–COOPay–] Ref:3074678811 Confirmed. ETB100 Received from Firomsa ' +
        `Abdi Kasim (0911000301), Date: ${time.display}, your new A/C balance is ` +
        'ETB4,960.73 https://receipt.ebirr.com/coopay/4HldjicrHuLFflodT4crAg',
    };
    ocr.error = null;
    // Deliberately pass the wrong app hint (ebirr): server OCR must pick COOPay
    // and reconcile within the EBirr/COOPay family without creating a new row.
    const linked = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'ebirr')
      .field('amountEtb', '100.00')
      .field('idempotencyKey', 'verify-coopay-link-0001')
      .attach('file', png(9), { filename: 'coopay.png', contentType: 'image/png' })
      .expect(201);
    expect(linked.body.payment.id).toBe(trustedId);
    expect(linked.body.payment.providerId).toBe('coopay');
    expect(linked.body.receiptVerification.outcome).toBe('MANUAL_REVIEW');
    expect(linked.body.receiptVerification.reasonCode).toBe('CUSTOMER_EVIDENCE_PENDING');
    expect(
      await prisma.paymentTransaction.count({
        where: { businessId, transactionRef: ref },
      }),
    ).toBe(1);

    // Same receipt scanned twice: idempotent attachment, no duplicate payment.
    const linkedAgain = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'ebirr')
      .field('amountEtb', '100.00')
      .field('idempotencyKey', 'verify-coopay-link-0002')
      .attach('file', png(9), { filename: 'coopay.png', contentType: 'image/png' })
      .expect(201);
    expect(linkedAgain.body.payment.id).toBe(trustedId);
    expect(
      await prisma.paymentTransaction.count({
        where: { businessId, transactionRef: ref },
      }),
    ).toBe(1);
    const trustedRow = await prisma.paymentTransaction.findUniqueOrThrow({
      where: { id: trustedId },
    });
    const meta = trustedRow.metadata as {
      receiptAttachments?: unknown[];
    };
    expect(meta.receiptAttachments).toHaveLength(1);

    // Same reference but different amount: MISMATCH, no merge, no new row.
    const wrongAmount = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify`)
      .set(as(ownerToken))
      .send(
        jsonPayload({
          providerId: 'coopay',
          transactionRef: ref,
          amountEtb: '999.00',
          transactionAt: time.iso,
          customerPhone: CUSTOMER_PHONE,
          receiptUrl: 'https://receipt.ebirr.com/coopay/4HldjicrHuLFflodT4crAg',
        }),
      )
      .expect(201);
    expect(wrongAmount.body.receiptVerification.outcome).toBe('MISMATCH');
    expect(wrongAmount.body.receiptVerification.reasonCode).toBe('RECEIPT_AMOUNT_MISMATCH');
    expect(wrongAmount.body.payment.id).toBe(trustedId);
    expect(
      await prisma.paymentTransaction.count({
        where: { businessId, transactionRef: ref },
      }),
    ).toBe(1);

    // Payer-side (outgoing) COOPay screenshot is linked as supplementary
    // customer payer evidence to the same trusted payment; no duplicate row.
    ocr.result = {
      confidence: 0.95,
      text:
        '[–EBIRR–COOPay–] Ref: 3074678811 Sent ETB100 to adem omer yusuf(251928078282), ' +
        `date: ${time.display}`,
    };
    ocr.error = null;
    const outgoingLinked = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'coopay')
      .field('amountEtb', '100.00')
      .field('idempotencyKey', 'verify-coopay-outgoing-0001')
      .attach('file', png(10), { filename: 'outgoing.png', contentType: 'image/png' })
      .expect(201);
    expect(outgoingLinked.body.payment.id).toBe(trustedId);
    expect(
      await prisma.paymentTransaction.count({
        where: { businessId, transactionRef: ref },
      }),
    ).toBe(1);
    const customerEvidence = await api()
      .get(`/api/v1/businesses/${businessId}/payments/${trustedId}/evidence`)
      .set(as(ownerToken))
      .expect(200);
    expect(
      customerEvidence.body.data.some(
        (row: { evidenceRole?: string }) => row.evidenceRole === 'CUSTOMER_PAYER_EVIDENCE',
      ),
    ).toBe(true);
  }, 30_000);

  it('holds payer-side Telebirr/Ebirr/COOPay confirmations as untrusted evidence without verifying or rewarding', async () => {
    const before = await prisma.paymentTransaction.count({ where: { businessId } });
    const earnBefore = await prisma.transaction.count({ where: { businessId, type: 'EARN' } });

    ocr.result = {
      confidence: 0.95,
      text:
        'Telebirr Successful -101.00 (ETB) Transaction Time: 2027/01/01 10:47:39 ' +
        'Transaction Type: Transfer Money Transaction To: Adam ' +
        'Transaction Number: EA15GGT9FP Service Fee: -1.00 ETB ethio telecom',
    };
    ocr.error = null;
    const telebirrOut = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'telebirr')
      .field('amountEtb', '101.00')
      .field('idempotencyKey', 'verify-outgoing-app-receipt-0001')
      .attach('file', png(11), { filename: 'telebirr-app.png', contentType: 'image/png' })
      .expect(201);
    expect(telebirrOut.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(telebirrOut.body.payment.rewardStatus).toBe('NOT_PROCESSED');
    expect(telebirrOut.body.payment.coinsAwarded).toBe(0);
    expect(['MANUAL_REVIEW', 'MISMATCHED', 'PENDING_CONFIRMATION']).toContain(
      telebirrOut.body.payment.status,
    );

    ocr.result = {
      confidence: 0.95,
      text:
        'EBIRR-KAAFI-> Id: 803064047510, You sent ETB100, Charges:ETB1 with VAT:ETB0.20 ' +
        'to adam omar yusuf(928078282) at 01/01/27 10:43:48, Your Balance is ETB8,370.24. ' +
        'https://receipt.ebirr.com/kaafimf/wHU3vzBEOAJ1DVCfpTk6Wg',
    };
    ocr.error = null;
    const ebirrOut = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'ebirr')
      .field('amountEtb', '100.00')
      .field('idempotencyKey', 'verify-outgoing-ebirr-0001')
      .attach('file', png(12), { filename: 'ebirr-outgoing.png', contentType: 'image/png' })
      .expect(201);
    expect(ebirrOut.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(ebirrOut.body.payment.rewardStatus).toBe('NOT_PROCESSED');
    expect(['MANUAL_REVIEW', 'MISMATCHED', 'PENDING_CONFIRMATION']).toContain(
      ebirrOut.body.payment.status,
    );

    // Low-confidence outgoing OCR is held for manual review as customer payer
    // evidence, never classified as outgoing/debit or auto-verified.
    ocr.result = {
      confidence: 0.22,
      text:
        '[–EBIRR–COOPay–] Ref: 3074678899 Sent ETB100 to adem omer yusuf(251928078282), ' +
        'date: 01/01/27 10:44:33',
    };
    ocr.error = null;
    const lowConfidence = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'coopay')
      .field('amountEtb', '100.00')
      .field('idempotencyKey', 'verify-low-confidence-outgoing-0001')
      .attach('file', png(15), { filename: 'low-outgoing.png', contentType: 'image/png' })
      .expect(201);
    expect(lowConfidence.body.payment.status).toBe('MANUAL_REVIEW');
    expect(lowConfidence.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(lowConfidence.body.payment.rewardStatus).toBe('NOT_PROCESSED');
    expect(lowConfidence.body.receiptVerification.reasonCode).toBe('LOW_OCR_CONFIDENCE');
    expect(await prisma.paymentTransaction.count({ where: { businessId } })).toBe(before + 3);
    expect(await prisma.transaction.count({ where: { businessId, type: 'EARN' } })).toBe(earnBefore);

    // Different reference with the same amount never merges with another payment.
    const beforeDifferent = await prisma.paymentTransaction.count({ where: { businessId } });
    const differentRef = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify`)
      .set(as(ownerToken))
      .send(
        jsonPayload({
          providerId: 'coopay',
          transactionRef: '999888777',
          amountEtb: '100.00',
          receiptUrl: 'https://receipt.ebirr.com/coopay/anotherToken',
        }),
      )
      .expect(201);
    expect(differentRef.body.payment.transactionRef).toBe('999888777');
    expect(await prisma.paymentTransaction.count({ where: { businessId } })).toBe(
      beforeDifferent + 1,
    );
  }, 30_000);

  it('flags outgoing customer evidence with provider/reference mismatches instead of a direction rejection', async () => {
    const time = recentTime(3);
    const ref = 'TSTEVIDENCE01';
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send({
        providerId: 'telebirr',
        senderId: '127',
        transactionRef: ref,
        amountEtb: '100.00',
        transactionAt: time.iso,
        customerPhone: CUSTOMER_PHONE,
        customerName: CUSTOMER_NAME,
        receiverName: RECEIVER_NAME,
        receiverAccount: RECEIVER_ACCOUNT,
        direction: 'CREDIT',
        statusHint: 'SUCCESS',
        classification: 'INCOMING_PAYMENT',
        parserTemplate: 'telebirr-merchant-received-v1',
        parserConfidence: 0.99,
        currency: 'ETB',
      })
      .expect(201);
    const paymentId = created.body.payment.id as string;

    ocr.result = {
      confidence: 0.95,
      text:
        'EBIRR-KAAFI-> Id: 803064047508, You sent ETB100, Charges:ETB1 with VAT:ETB0.20 ' +
        'to adam omar yusuf(928078282) at 01/01/27 10:43:48, Your Balance is ETB8,370.24. ' +
        'https://receipt.ebirr.com/kaafimf/wHU3vzBEOAJ1DVCfpTk6Wg',
    };
    ocr.error = null;
    const uploaded = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/evidence`)
      .set(as(ownerToken))
      .attach('file', png(13), { filename: 'wrong-side.png', contentType: 'image/png' })
      .expect(201);
    const evidenceId = uploaded.body.evidence.id as string;
    const processed = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/evidence/process`)
      .set(as(ownerToken))
      .send({ evidenceId })
      .expect(200);
    expect(processed.body.evidenceMatchStatus).toBe('MISMATCHED');
    expect(processed.body.evidenceRole).toBe('CUSTOMER_PAYER_EVIDENCE');
    expect(processed.body.mismatchReasons).toEqual(
      expect.arrayContaining(['PROVIDER_MISMATCH', 'TRANSACTION_REFERENCE_MISMATCH']),
    );
    expect(processed.body.mismatchReasons).not.toContain('DIRECTION_NOT_RECEIVED');
    const alert = await prisma.auditLog.findFirst({
      where: { action: 'payment.evidence_mismatch_alert', entityId: paymentId },
    });
    expect(alert).toBeTruthy();
    expect(
      await prisma.auditLog.findFirst({
        where: { action: 'payment.evidence_outgoing_rejected', entityId: paymentId },
      }),
    ).toBeNull();
  }, 30_000);

  it('requires receiving-account configuration and never auto-verifies a missing account', async () => {
    await prisma.paymentReceivingAccount.updateMany({
      where: { businessId, providerId: 'telebirr' },
      data: { active: false },
    });
    try {
      const ref = 'TSTNORECEIVER1';
      const time = recentTime(5);
      const link = receiptUrl(ref, { time: time.iso });
      ocr.result = {
        confidence: 0.95,
        text:
          `Telebirr: You have received ETB 500.00 from ${CUSTOMER_NAME} (0911000301) ` +
          `on ${time.display}. Credited to ${RECEIVER_NAME}. ` +
          `Receiver Account: ${RECEIVER_ACCOUNT}. Ref: ${ref}. Receipt: ${link}`,
      };
      ocr.error = null;
      const response = await api()
        .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
        .set(as(ownerToken))
        .field('captureType', 'OCR')
        .field('providerId', 'telebirr')
        .field('amountEtb', '500.00')
        .field('idempotencyKey', 'verify-no-receiver-0001')
        .attach('file', png(14), { filename: 'no-receiver.png', contentType: 'image/png' })
        .expect(201);
      expect(response.body.receiptVerification.outcome).toBe('MANUAL_REVIEW');
      expect(response.body.receiptVerification.reasonCode).toBe('RECEIVER_ACCOUNT_NOT_CONFIGURED');
      expect(response.body.payment.verificationStatus).toBe('UNVERIFIED');
      expect(response.body.payment.coinsAwarded).toBe(0);
    } finally {
      await prisma.paymentReceivingAccount.updateMany({
        where: { businessId, providerId: 'telebirr' },
        data: { active: true },
      });
    }
  }, 30_000);
});
