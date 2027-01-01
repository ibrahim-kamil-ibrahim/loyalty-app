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
import { PrismaService } from '../src/prisma/prisma.service.js';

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

const PASSWORD = 'DualSmsPass1!';
const OWNER_EMAIL = 'dual-sms-owner@e2e.et';
const OWNER_PHONE = '+251911700001';
const CUSTOMER_PHONE = '+251911000301';
const CUSTOMER_NAME = 'Firomsa';
const RECEIVER_NAME = 'Adam';
const RECEIVER_ACCOUNT = '1000123456789';
const TELEBIRR_DEVICE = 'dual-sms-telebirr-device';
const EBIRR_DEVICE = 'dual-sms-ebirr-device';

const png = (marker = 1) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(64, marker),
  ]);

describeWithDb('Dual-SMS payment verification (customer payer + trusted owner SMS)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ocr: FakeOcr;
  let businessId: string;
  let ownerToken: string;
  let customerAId: string;
  let customerBId: string;

  const api = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const recentTime = (minutesAgo = 5) => {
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

  const telebirrOutgoing = (ref: string, options: { amount?: string; time?: string; receiver?: string; payer?: string } = {}) =>
    `Dear ${options.payer ?? CUSTOMER_NAME}\n` +
    `You have transferred ETB ${options.amount ?? '100.00'} to ${options.receiver ?? `${RECEIVER_NAME} (0911223344)`} ` +
    `on ${options.time ?? recentTime().display}. Your transaction number is ${ref}. ` +
    `The service fee is ETB 0.87 and 15% VAT on the service fee is ETB 0.13. ` +
    `Your current E-Money Account balance is ETB 127.25.\nThank you for using telebirr\nEthio telecom`;

  const ebirrOutgoing = (ref: string, options: { amount?: string; time?: string; receiver?: string; payer?: string } = {}) =>
    `Dear ${options.payer ?? CUSTOMER_NAME}\n` +
    `EBIRR-KAAFI-> Id: ${ref}, You sent ETB${options.amount ?? '100'}, Charges:ETB1 with VAT:ETB0.20 ` +
    `to ${options.receiver ?? `${RECEIVER_NAME} (0911223344)`} at ${options.time ?? recentTime().display}, ` +
    `Your Balance is ETB8,370.24. https://receipt.ebirr.com/kaafimf/wHU3vzBEOAJ1DVCfpTk6Wg`;

  const coopayOutgoing = (ref: string, options: { amount?: string; time?: string; receiver?: string; payer?: string } = {}) =>
    `Dear ${options.payer ?? CUSTOMER_NAME}\n` +
    `[-EBIRR-COOPay-] Ref:${ref} Sent ETB${options.amount ?? '100'} to ${options.receiver ?? `${RECEIVER_NAME} (0911223344)`}, ` +
    `date: ${options.time ?? recentTime().display}`;

  const ownerSmsPayload = (overrides: Record<string, unknown> = {}) => ({
    providerId: 'telebirr',
    senderId: 'Telebirr',
    transactionRef: 'EA15GGT9F0',
    amountEtb: '100.00',
    transactionAt: recentTime().iso,
    customerPhone: CUSTOMER_PHONE,
    customerName: CUSTOMER_NAME,
    receiverName: RECEIVER_NAME,
    receiverAccount: RECEIVER_ACCOUNT,
    direction: 'CREDIT',
    statusHint: 'SUCCESS',
    classification: 'INCOMING_PAYMENT',
    parserTemplate: 'telebirr-received-from-v1',
    parserConfidence: 0.99,
    currency: 'ETB',
    deviceId: TELEBIRR_DEVICE,
    autoProcess: false,
    ...overrides,
  });

  const verifyPhoto = (
    fields: Record<string, string>,
    marker: number,
  ) =>
    api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('idempotencyKey', `dual-${marker}-${Date.now()}`)
      .field(fields)
      .attach('file', png(marker), { filename: `evidence-${marker}.png`, contentType: 'image/png' });

  const uploadEvidence = (paymentId: string, marker: number, role?: string) => {
    let req = api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/evidence`)
      .set(as(ownerToken));
    if (role) req = req.field('evidenceRole', role);
    return req.attach('file', png(marker), {
      filename: `upload-${marker}.png`,
      contentType: 'image/png',
    });
  };

  const evidenceFor = (paymentId: string) =>
    api()
      .get(`/api/v1/businesses/${businessId}/payments/${paymentId}/evidence`)
      .set(as(ownerToken))
      .expect(200);

  const paymentFor = (paymentId: string) =>
    api()
      .get(`/api/v1/businesses/${businessId}/payments/${paymentId}`)
      .set(as(ownerToken))
      .expect(200);

  const createFsNo = async (fsNo: string, extra: Record<string, unknown> = {}) =>
    (
      await api()
        .post(`/api/v1/businesses/${businessId}/fs-orders`)
        .set(as(ownerToken))
        .send({ fsNo, guestName: 'Firomsa', orderStatus: 'OPEN', ...extra })
        .expect(201)
    ).body as { id: string; fsNo: string };

  const selectFsNo = (paymentId: string, fsOrderId: string) =>
    api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/fs-order`)
      .set(as(ownerToken))
      .send({ fsOrderId });

  const rewardLedgerCount = (paymentId: string) =>
    prisma.transaction.count({
      where: { businessId, referenceId: `payment:${paymentId}`, type: 'EARN' },
    });

  const walletBalance = async (customerId: string) =>
    Number(
      (
        await prisma.coinWallet.findUniqueOrThrow({
          where: { customerId_businessId: { customerId, businessId } },
        })
      ).balance,
    );

  beforeAll(async () => {
    prisma = new PrismaService({ getOrThrow: () => TEST_URL } as unknown as ConfigService);
    await prisma.$connect();
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "payment_fs_orders", "payment_evidence", "owner_payment_devices", "income_expense_entry_history",
         "income_expense_entries", "income_expense_accounts", "payment_sms_reviews",
         "payment_receiving_accounts", "payment_payer_aliases", "payment_settings",
         "payment_transactions", "audit_logs", "fraud_flags", "transactions", "redemptions",
         "coin_wallets", "services", "staff", "coin_rules", "campaigns", "subscriptions",
         "notifications", "refresh_tokens", "device_tokens", "businesses", "users",
         "otp_codes", "physical_cards" CASCADE`,
    );
    const passwordHash = await hash(PASSWORD);
    const owner = await prisma.user.create({
      data: { phone: OWNER_PHONE, email: OWNER_EMAIL, passwordHash, role: 'OWNER', fullName: 'Owner Adam' },
    });
    const customerA = await prisma.user.create({
      data: {
        phone: CUSTOMER_PHONE,
        email: 'dual-sms-customer-a@e2e.et',
        role: 'CLIENT',
        fullName: CUSTOMER_NAME,
      },
    });
    const customerB = await prisma.user.create({
      data: {
        phone: '+251911000399',
        email: 'dual-sms-customer-b@e2e.et',
        role: 'CLIENT',
        fullName: 'Other Person',
      },
    });
    customerAId = customerA.id;
    customerBId = customerB.id;
    const business = await prisma.business.create({
      data: { ownerId: owner.id, name: RECEIVER_NAME, status: 'ACTIVE', city: 'Addis Ababa' },
    });
    businessId = business.id;
    await prisma.coinRule.create({
      data: { businessId, etbPerCoin: '100.00', bonusMultiplier: '1.00', active: true },
    });
    await prisma.coinWallet.createMany({
      data: [
        { customerId: customerA.id, businessId, balance: 0, activatedAt: new Date() },
        { customerId: customerB.id, businessId, balance: 0, activatedAt: new Date() },
      ],
    });
    for (const providerId of ['telebirr', 'ebirr', 'coopay']) {
      await prisma.paymentReceivingAccount.create({
        data: {
          businessId,
          providerId,
          receiverName: RECEIVER_NAME,
          accountNormalized: RECEIVER_ACCOUNT,
          accountLast4: RECEIVER_ACCOUNT.slice(-4),
          active: true,
        },
      });
    }

    ocr = new FakeOcr();
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(SMS_PROVIDER)
      .useValue(new NoopSms())
      .overrideProvider(PAYMENT_EVIDENCE_OCR)
      .useValue(ocr)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    ownerToken = (
      await api().post('/api/v1/auth/login').send({ email: OWNER_EMAIL, password: PASSWORD }).expect(200)
    ).body.accessToken as string;

    await api()
      .post(`/api/v1/businesses/${businessId}/payments/devices`)
      .set(as(ownerToken))
      .send({ providerId: 'telebirr', deviceId: TELEBIRR_DEVICE })
      .expect(201);
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/devices`)
      .set(as(ownerToken))
      .send({ providerId: 'ebirr', deviceId: EBIRR_DEVICE })
      .expect(201);
  }, 60_000);

  beforeEach(() => {
    ocr.error = null;
    ocr.result = { text: '', confidence: 0.95 };
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('A: links outgoing customer evidence with owner SMS and rewards automatically exactly once after FS No selection', async () => {
    const ref = 'EA15GGT9F1';
    const time = recentTime(5);
    ocr.result = { confidence: 0.95, text: telebirrOutgoing(ref, { time: time.display }) };

    const customerPhoto = await verifyPhoto(
      {
        providerId: 'telebirr',
        amountEtb: '100.00',
        inputSource: 'PHOTO',
      },
      101,
    ).expect(201);
    expect(customerPhoto.body.payment).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
      smsMatched: false,
    });
    expect(customerPhoto.body.payment.ownerReceiverEvidence.trusted).toBe(false);
    expect(customerPhoto.body.payment.customerPayerEvidence).toMatchObject({
      present: true,
      awaitingOwnerConfirmation: true,
    });
    const paymentId = customerPhoto.body.payment.id as string;
    const customerEvidence = await evidenceFor(paymentId);
    expect(customerEvidence.body.data).toHaveLength(1);
    expect(customerEvidence.body.data[0]).toMatchObject({
      evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
      evidenceMatchStatus: 'MANUAL_REVIEW',
    });
    expect(customerEvidence.body.data[0].missingFields).toContain('OWNER_RECEIVER_EVIDENCE');

    const ownerSms = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        ownerSmsPayload({
          transactionRef: ref,
          transactionAt: time.iso,
          customerPhone: CUSTOMER_PHONE,
          customerName: CUSTOMER_NAME,
        }),
      )
      .expect(201);
    expect(ownerSms.body.payment.id).toBe(paymentId);
    expect(ownerSms.body.payment).toMatchObject({
      providerId: 'telebirr',
      status: 'VERIFIED',
      verificationStatus: 'VERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
      smsMatched: true,
    });
    expect(ownerSms.body.payment.ownerReceiverEvidence).toMatchObject({
      trusted: true,
      source: 'TRUSTED_OWNER_SMS',
      direction: 'RECEIVED',
      status: 'TRUSTED_VERIFIED',
    });
    expect(ownerSms.body.payment.customerPayerEvidence).toMatchObject({
      present: true,
      status: 'MATCHED',
    });
    expect(
      await prisma.paymentTransaction.count({ where: { businessId, transactionRef: ref } }),
    ).toBe(1);
    const linkedEvidence = await evidenceFor(paymentId);
    expect(linkedEvidence.body.data).toHaveLength(1);
    expect(linkedEvidence.body.data[0]).toMatchObject({
      evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
      evidenceMatchStatus: 'MATCHED',
    });
    expect(
      await prisma.auditLog.count({
        where: { entityId: paymentId, action: 'payment.evidence_dual_matched' },
      }),
    ).toBeGreaterThanOrEqual(1);

    expect(ownerSms.body.payment.status).toBe('VERIFIED');
    expect(ownerSms.body.payment.verificationStatus).toBe('VERIFIED');
    expect(ownerSms.body.payment.workflowStage).toBe('WAITING_FS_NO');
    expect(await walletBalance(customerAId)).toBe(0);
    // Missing FS No blocks reward even when both evidence sources match.
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(409);

    const fsOrder = await createFsNo('FS-A-0001', { orderInfo: 'Room 101 / 2 nights' });
    const selected = await selectFsNo(paymentId, fsOrder.id).expect(200);
    expect(selected.body).toMatchObject({
      status: 'REWARDED',
      verificationStatus: 'VERIFIED',
      rewardStatus: 'REWARDED',
      coinsAwarded: 1,
      fsNo: 'FS-A-0001',
      fsOrderId: fsOrder.id,
    });
    expect(await walletBalance(customerAId)).toBe(1);
    expect(await rewardLedgerCount(paymentId)).toBe(1);

    // Repeated process/selection never awards twice.
    const repeat = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/process`)
      .set(as(ownerToken))
      .send({});
    expect([200, 201]).toContain(repeat.status);
    expect(repeat.body.alreadyRewarded).toBe(true);
    const again = await selectFsNo(paymentId, fsOrder.id).expect(200);
    expect(again.body.coinsAwarded).toBe(1);
    expect(await walletBalance(customerAId)).toBe(1);
    expect(await rewardLedgerCount(paymentId)).toBe(1);
    // Same FS No cannot be linked to a second payment.
    const otherRef = 'EA15GGT9FZ';
    const otherTime = recentTime(5);
    ocr.result = { confidence: 0.95, text: telebirrOutgoing(otherRef, { time: otherTime.display }) };
    const otherPhoto = await verifyPhoto(
      { providerId: 'telebirr', amountEtb: '100.00', inputSource: 'PHOTO' },
      191,
    ).expect(201);
    const otherPaymentId = otherPhoto.body.payment.id as string;
    const otherTrusted = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(ownerSmsPayload({ transactionRef: otherRef, transactionAt: otherTime.iso }))
      .expect(201);
    expect(otherTrusted.body.payment.id).toBe(otherPaymentId);
    const conflict = await selectFsNo(otherPaymentId, fsOrder.id).expect(409);
    expect(conflict.body.code ?? conflict.body.error?.code).toBe('FS_ORDER_ALREADY_LINKED');
    expect(await rewardLedgerCount(otherPaymentId)).toBe(0);
  }, 30_000);

  it('A2: owner SMS arrives first, FS No is selected, then matching customer evidence triggers automatic reward', async () => {
    const ref = 'EA15GGT9F2';
    const time = recentTime(5);
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(ownerSmsPayload({ transactionRef: ref, transactionAt: time.iso }))
      .expect(201);
    const paymentId = created.body.payment.id as string;
    expect(created.body.payment).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      workflowStage: 'WAITING_CUSTOMER_EVIDENCE',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
    });
    const fsOrder = await createFsNo('FS-A2-0002');
    const selectedBeforeEvidence = await selectFsNo(paymentId, fsOrder.id).expect(200);
    expect(selectedBeforeEvidence.body.rewardStatus).toBe('NOT_PROCESSED');
    expect(selectedBeforeEvidence.body.fsNo).toBe('FS-A2-0002');

    ocr.result = { confidence: 0.95, text: telebirrOutgoing(ref, { time: time.display }) };
    const uploaded = await uploadEvidence(paymentId, 102).expect(201);
    expect(uploaded.body.evidence.evidenceMatchStatus).toBe('PENDING');
    const processed = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/evidence/process`)
      .set(as(ownerToken))
      .send({ evidenceId: uploaded.body.evidence.id })
      .expect(200);
    expect(processed.body).toMatchObject({
      evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
      evidenceMatchStatus: 'MATCHED',
      mismatchReasons: [],
    });
    const payment = await paymentFor(paymentId);
    expect(payment.body).toMatchObject({
      status: 'REWARDED',
      verificationStatus: 'VERIFIED',
      rewardStatus: 'REWARDED',
      evidenceStatus: 'MATCHED',
      fsNo: 'FS-A2-0002',
      coinsAwarded: 1,
    });
    expect(payment.body.ownerReceiverEvidence.trusted).toBe(true);
    expect(payment.body.customerPayerEvidence.present).toBe(true);
    expect(await rewardLedgerCount(paymentId)).toBe(1);
    // Re-processing the same matched evidence does not award twice.
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/evidence/process`)
      .set(as(ownerToken))
      .send({ evidenceId: uploaded.body.evidence.id })
      .expect(200);
    expect(await rewardLedgerCount(paymentId)).toBe(1);
    expect(await walletBalance(customerAId)).toBe(2);
  }, 30_000);

  it('B: customer outgoing SMS only stays PENDING_CONFIRMATION with zero coins', async () => {
    const ref = 'EA15GGT9F3';
    const time = recentTime(5);
    ocr.result = { confidence: 0.95, text: telebirrOutgoing(ref, { time: time.display }) };
    const response = await verifyPhoto(
      { providerId: 'telebirr', amountEtb: '100.00', inputSource: 'PHOTO' },
      103,
    ).expect(201);
    expect(response.body.payment).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
      customerId: null,
    });
    expect(response.body.receiptVerification).toMatchObject({
      outcome: 'MANUAL_REVIEW',
      reasonCode: 'OWNER_RECEIVER_EVIDENCE_PENDING',
    });
    const paymentId = response.body.payment.id as string;
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(409);
    expect(
      await prisma.transaction.count({ where: { businessId, referenceId: `payment:${paymentId}` } }),
    ).toBe(0);
    expect(await walletBalance(customerAId)).toBe(2);
  }, 30_000);

  it('C: owner incoming SMS only does not unsafe auto-match a customer or reward', async () => {
    const ref = 'EA15GGT9F4';
    const time = recentTime(5);
    const response = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        ownerSmsPayload({
          transactionRef: ref,
          transactionAt: time.iso,
          customerPhone: undefined,
          customerName: undefined,
        }),
      )
      .expect(201);
    expect(['PENDING_CUSTOMER_MATCH', 'PENDING']).toContain(response.body.payment.status);
    expect(response.body.payment).toMatchObject({
      rewardStatus: 'NOT_PROCESSED',
      customerId: null,
      coinsAwarded: 0,
      smsMatched: true,
    });
    const paymentId = response.body.payment.id as string;
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(409);
  }, 30_000);

  it('D: same amount but different reference never matches the customer evidence payment', async () => {
    const refA = 'EA15GGT9F5';
    const refB = 'EA15GGT9F6';
    const time = recentTime(5);
    ocr.result = { confidence: 0.95, text: telebirrOutgoing(refA, { time: time.display }) };
    const customerPhoto = await verifyPhoto(
      { providerId: 'telebirr', amountEtb: '100.00', inputSource: 'PHOTO' },
      104,
    ).expect(201);
    const customerPaymentId = customerPhoto.body.payment.id as string;
    expect(customerPhoto.body.payment.status).toBe('PENDING_CONFIRMATION');

    const sms = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        ownerSmsPayload({
          transactionRef: refB,
          transactionAt: time.iso,
        }),
      )
      .expect(201);
    expect(sms.body.payment.id).not.toBe(customerPaymentId);
    const customerPayment = await paymentFor(customerPaymentId);
    expect(customerPayment.body).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
    });
    expect(
      await prisma.paymentTransaction.count({ where: { businessId, transactionRef: refA } }),
    ).toBe(1);
    expect(
      await prisma.paymentTransaction.count({ where: { businessId, transactionRef: refB } }),
    ).toBe(1);
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${customerPaymentId}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(409);
  }, 30_000);

  it('E: same reference but different amount becomes MISMATCHED with no reward', async () => {
    const ref = 'EA15GGT9F7';
    const time = recentTime(5);
    ocr.result = { confidence: 0.95, text: telebirrOutgoing(ref, { time: time.display }) };
    const customerPhoto = await verifyPhoto(
      { providerId: 'telebirr', amountEtb: '100.00', inputSource: 'PHOTO' },
      105,
    ).expect(201);
    const paymentId = customerPhoto.body.payment.id as string;
    expect(customerPhoto.body.payment.status).toBe('PENDING_CONFIRMATION');

    const sms = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        ownerSmsPayload({
          transactionRef: ref,
          amountEtb: '120.00',
          transactionAt: time.iso,
        }),
      )
      .expect(201);
    expect(sms.body.payment.id).toBe(paymentId);
    expect(sms.body.payment.status).toBe('MISMATCHED');
    expect(sms.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(sms.body.payment.rewardStatus).toBe('NOT_PROCESSED');
    expect(sms.body.payment.coinsAwarded).toBe(0);
    const evidence = await evidenceFor(paymentId);
    expect(evidence.body.data[0].evidenceMatchStatus).toBe('MISMATCHED');
    expect(evidence.body.data[0].mismatchReasons).toContain('AMOUNT_MISMATCH');
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(409);
  }, 30_000);

  it('F: blurry or unreadable customer screenshot becomes MANUAL_REVIEW and never outgoing/mismatched', async () => {
    const ref = 'EA15GGT9F8';
    const time = recentTime(5);
    ocr.result = { confidence: 0.2, text: 'Telebirr payment partially readable' };
    const blurry = await verifyPhoto(
      {
        providerId: 'telebirr',
        amountEtb: '100.00',
        transactionRef: ref,
        transactionAt: time.iso,
        receiverName: RECEIVER_NAME,
        receiverAccount: RECEIVER_ACCOUNT,
        evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
      },
      106,
    ).expect(201);
    expect(blurry.body.payment.status).toBe('MANUAL_REVIEW');
    expect(blurry.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(blurry.body.payment.rewardStatus).toBe('NOT_PROCESSED');
    expect(blurry.body.payment.coinsAwarded).toBe(0);
    expect(blurry.body.receiptVerification.reasonCode).toBe('LOW_OCR_CONFIDENCE');
    const blurryId = blurry.body.payment.id as string;
    const blurryEvidence = await evidenceFor(blurryId);
    expect(blurryEvidence.body.data[0].evidenceMatchStatus).toBe('MANUAL_REVIEW');
    expect(blurryEvidence.body.data[0].mismatchReasons).not.toContain('DIRECTION_NOT_RECEIVED');

    // High-confidence unreadable text still has direction UNKNOWN, never OUTGOING.
    ocr.result = { confidence: 0.94, text: '### @@@ unreadable noise' };
    const unreadable = await verifyPhoto(
      {
        providerId: 'telebirr',
        amountEtb: '100.00',
        transactionRef: 'EA15GGT9F9',
        transactionAt: time.iso,
        receiverName: RECEIVER_NAME,
        receiverAccount: RECEIVER_ACCOUNT,
        evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
      },
      107,
    ).expect(201);
    expect(unreadable.body.payment.status).toBe('MANUAL_REVIEW');
    const unreadableId = unreadable.body.payment.id as string;
    const unreadableEvidence = await evidenceFor(unreadableId);
    expect(unreadableEvidence.body.data[0].ocrExtractedData.direction).toBe('UNKNOWN');
    expect(unreadableEvidence.body.data[0].mismatchReasons).not.toContain('DIRECTION_NOT_RECEIVED');
  }, 30_000);

  it('G: matches EBirr KAAFI customer and owner messages with provider-specific rules', async () => {
    const ref = '803064047509';
    const time = recentTime(5);
    ocr.result = { confidence: 0.95, text: ebirrOutgoing(ref, { time: time.display }) };
    const customerPhoto = await verifyPhoto(
      { providerId: 'ebirr', amountEtb: '100.00', inputSource: 'PHOTO' },
      108,
    ).expect(201);
    expect(customerPhoto.body.payment.providerId).toBe('ebirr');
    expect(customerPhoto.body.payment.status).toBe('PENDING_CONFIRMATION');
    const paymentId = customerPhoto.body.payment.id as string;

    const sms = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        ownerSmsPayload({
          providerId: 'ebirr',
          senderId: 'EBIRR',
          transactionRef: ref,
          transactionAt: time.iso,
          parserTemplate: 'ebirr-credited-account-v1',
          deviceId: EBIRR_DEVICE,
        }),
      )
      .expect(201);
    expect(sms.body.payment.id).toBe(paymentId);
    expect(sms.body.payment).toMatchObject({
      providerId: 'ebirr',
      status: 'VERIFIED',
      verificationStatus: 'VERIFIED',
      rewardStatus: 'NOT_PROCESSED',
    });
    const evidence = await evidenceFor(paymentId);
    expect(evidence.body.data[0]).toMatchObject({
      evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
      evidenceMatchStatus: 'MATCHED',
    });
  }, 30_000);

  it('H: matches EBirr COOPay customer and owner messages separately from KAAFI', async () => {
    const ref = '3074678812';
    const time = recentTime(5);
    ocr.result = { confidence: 0.95, text: coopayOutgoing(ref, { time: time.display }) };
    const customerPhoto = await verifyPhoto(
      { providerId: 'coopay', amountEtb: '100.00', inputSource: 'PHOTO' },
      109,
    ).expect(201);
    expect(customerPhoto.body.payment.providerId).toBe('coopay');
    const paymentId = customerPhoto.body.payment.id as string;

    const sms = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        ownerSmsPayload({
          providerId: 'coopay',
          senderId: 'COOPayEBIRR',
          transactionRef: ref,
          transactionAt: time.iso,
          parserTemplate: 'ebirr-credited-account-v1',
          deviceId: undefined,
        }),
      )
      .expect(201);
    expect(sms.body.payment.id).toBe(paymentId);
    expect(sms.body.payment).toMatchObject({
      providerId: 'coopay',
      status: 'VERIFIED',
      verificationStatus: 'VERIFIED',
      rewardStatus: 'NOT_PROCESSED',
    });
    const evidence = await evidenceFor(paymentId);
    expect(evidence.body.data[0]).toMatchObject({
      evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
      evidenceMatchStatus: 'MATCHED',
    });
  }, 30_000);

  it('I: Telebirr receiving-account validation blocks a wrong owner receiving account', async () => {
    const ref = 'EA15GGT9FA';
    const time = recentTime(5);
    ocr.result = { confidence: 0.95, text: telebirrOutgoing(ref, { time: time.display }) };
    const customerPhoto = await verifyPhoto(
      { providerId: 'telebirr', amountEtb: '100.00', inputSource: 'PHOTO' },
      110,
    ).expect(201);
    const paymentId = customerPhoto.body.payment.id as string;
    const sms = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        ownerSmsPayload({
          transactionRef: ref,
          transactionAt: time.iso,
          receiverName: 'Wrong Receiver',
          receiverAccount: '9999999999999',
        }),
      )
      .expect(201);
    expect(sms.body.payment.id).toBe(paymentId);
    expect(['MANUAL_REVIEW', 'MISMATCHED']).toContain(sms.body.payment.status);
    expect(sms.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(sms.body.payment.rewardStatus).toBe('NOT_PROCESSED');
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(409);
  }, 30_000);

  it('J: repeated screenshot upload creates no duplicate evidence or payment', async () => {
    const ref = 'EA15GGT9FB';
    const time = recentTime(5);
    ocr.result = { confidence: 0.95, text: telebirrOutgoing(ref, { time: time.display }) };
    const first = await verifyPhoto(
      { providerId: 'telebirr', amountEtb: '100.00', inputSource: 'PHOTO' },
      111,
    ).expect(201);
    const paymentId = first.body.payment.id as string;
    const second = await verifyPhoto(
      { providerId: 'telebirr', amountEtb: '100.00', inputSource: 'PHOTO' },
      111,
    ).expect(201);
    expect(second.body.payment.id).toBe(paymentId);
    expect(
      await prisma.paymentTransaction.count({ where: { businessId, transactionRef: ref } }),
    ).toBe(1);
    const evidence = await evidenceFor(paymentId);
    expect(evidence.body.data).toHaveLength(1);
    expect(second.body.payment.status).toBe('PENDING_CONFIRMATION');
  }, 30_000);

  it('L: customer screenshot from another person is not matched to the wrong customer or rewarded', async () => {
    const ref = 'EA15GGT9FC';
    const time = recentTime(5);
    ocr.result = { confidence: 0.95, text: telebirrOutgoing(ref, { time: time.display }) };
    const customerPhoto = await verifyPhoto(
      { providerId: 'telebirr', amountEtb: '100.00', inputSource: 'PHOTO' },
      112,
    ).expect(201);
    const paymentId = customerPhoto.body.payment.id as string;

    const sms = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        ownerSmsPayload({
          transactionRef: ref,
          transactionAt: time.iso,
          customerPhone: '+251911000399',
          customerName: 'Other Person',
        }),
      )
      .expect(201);
    expect(sms.body.payment.id).toBe(paymentId);
    expect(sms.body.payment.status).toBe('MISMATCHED');
    expect(sms.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(sms.body.payment.rewardStatus).toBe('NOT_PROCESSED');
    expect(sms.body.payment.customerId).not.toBe(customerAId);
    expect(sms.body.payment.customerId).not.toBe(customerBId);
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(409);
  }, 30_000);
});
