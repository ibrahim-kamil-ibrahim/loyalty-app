import 'dotenv/config';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import sharp from 'sharp';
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

class FakeEvidenceOcr implements PaymentEvidenceOcr {
  result: OcrRecognitionResult = {
    text:
      'EBIRR: ETB 5.00 credited to KAAFI account 1000123456789 from Ibrahim Kamil Ibrahim ' +
      '(0980030903) on 30/12/26 18:14:35 Ref: 803054471401',
    confidence: 0.95,
  };
  error: Error | null = null;

  async recognize(): Promise<OcrRecognitionResult> {
    if (this.error) throw this.error;
    return this.result;
  }
}

const PASSWORD = 'EvidencePass1!';
const OWNER1_EMAIL = 'evidence-owner1@e2e.et';
const OWNER2_EMAIL = 'evidence-owner2@e2e.et';
const ADMIN_EMAIL = 'evidence-admin@e2e.et';
const CLIENT_EMAIL = 'evidence-client@e2e.et';
const CLIENT_PHONE = '+251980030903';
const DEVICE_ID = 'evidence-device-ebirr-0001';
const TELEBIRR_DEVICE_ID = 'evidence-device-telebirr-0001';
const ACCOUNT = '1000123456789';
const TELEBIRR_ACCOUNT = '7000123456789';
const STAFF_EMAIL = 'evidence-staff@e2e.et';

const png = (marker = 1) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(48, marker),
  ]);

const smsFor = (ref: string, overrides: Partial<Record<string, string>> = {}) =>
  `EBIRR: ETB ${overrides.amount ?? '5.00'} credited to ${overrides.receiverName ?? 'KAAFI'} ` +
  `account ${overrides.receiverAccount ?? ACCOUNT} from ${overrides.senderName ?? 'Ibrahim Kamil Ibrahim'} ` +
  `(${overrides.senderPhone ?? '0980030903'}) on ${overrides.date ?? '30/12/26 18:14:35'} Ref: ${ref}`;

describeWithDb('Optional customer EBirr screenshot evidence (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ocr: FakeEvidenceOcr;
  let businessA: string;
  let businessB: string;
  let owner1Token: string;
  let owner2Token: string;
  let adminToken: string;
  let clientToken: string;
  let staffToken: string;
  let clientId: string;

  const api = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const payload = (overrides: Record<string, unknown> = {}) => ({
    providerId: 'ebirr',
    senderId: 'EBIRR',
    transactionRef: '803054471401',
    amountEtb: '5.00',
    transactionAt: '2026-12-30T15:14:35.000Z',
    customerPhone: CLIENT_PHONE,
    customerName: 'Ibrahim Kamil Ibrahim',
    receiverName: 'KAAFI',
    receiverAccount: ACCOUNT,
    direction: 'CREDIT',
    statusHint: 'SUCCESS',
    classification: 'INCOMING_PAYMENT',
    parserTemplate: 'ebirr-credited-account-v1',
    parserConfidence: 0.95,
    deviceId: DEVICE_ID,
    autoProcess: false,
    ...overrides,
  });

  const createPayment = (ref: string, overrides: Record<string, unknown> = {}) =>
    api()
      .post(`/api/v1/businesses/${businessA}/payments`)
      .set(as(owner1Token))
      .send(payload({ transactionRef: ref, ...overrides }));

  const uploadEvidence = (
    paymentId: string,
    options: {
      buffer?: Buffer;
      token?: string;
      businessId?: string;
      contentType?: string;
      filename?: string;
    } = {},
  ) =>
    api()
      .post(`/api/v1/businesses/${options.businessId ?? businessA}/payments/${paymentId}/evidence`)
      .set(as(options.token ?? owner1Token))
      .attach('file', options.buffer ?? png(), {
        filename: options.filename ?? 'evidence.png',
        contentType: options.contentType ?? 'image/png',
      });

  const evidenceFor = (paymentId: string) =>
    api()
      .get(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence`)
      .set(as(owner1Token))
      .expect(200);

  const getPayment = (paymentId: string) =>
    api()
      .get(`/api/v1/businesses/${businessA}/payments/${paymentId}`)
      .set(as(owner1Token))
      .expect(200);

  const processEvidence = (paymentId: string, evidenceId: string) =>
    api()
      .post(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence/process`)
      .set(as(owner1Token))
      .send({ evidenceId });

  beforeAll(async () => {
    prisma = new PrismaService({ getOrThrow: () => TEST_URL } as unknown as ConfigService);
    await prisma.$connect();
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "payment_evidence", "owner_payment_devices", "income_expense_entry_history",
         "income_expense_entries", "income_expense_accounts", "payment_sms_reviews",
         "payment_receiving_accounts", "payment_payer_aliases", "payment_settings",
         "payment_transactions", "audit_logs", "fraud_flags", "transactions", "redemptions",
         "coin_wallets", "services", "staff", "coin_rules", "campaigns", "subscriptions",
         "notifications", "refresh_tokens", "device_tokens", "businesses", "users",
         "otp_codes", "physical_cards" CASCADE`,
    );
    const passwordHash = await hash(PASSWORD);
    const owner1 = await prisma.user.create({
      data: { phone: '+251911600001', email: OWNER1_EMAIL, passwordHash, role: 'OWNER', fullName: 'Owner One' },
    });
    const owner2 = await prisma.user.create({
      data: { phone: '+251911600002', email: OWNER2_EMAIL, passwordHash, role: 'OWNER', fullName: 'Owner Two' },
    });
    await prisma.user.create({
      data: { phone: '+251911600003', email: ADMIN_EMAIL, passwordHash, role: 'SUPER_ADMIN', fullName: 'Admin' },
    });
    await prisma.user.create({
      data: { phone: '+251911600004', email: STAFF_EMAIL, passwordHash, role: 'STAFF', fullName: 'Staff' },
    });
    const client = await prisma.user.create({
      data: {
        phone: CLIENT_PHONE,
        email: CLIENT_EMAIL,
        passwordHash,
        role: 'CLIENT',
        fullName: 'Ibrahim Kamil Ibrahim',
      },
    });
    clientId = client.id;
    const bizA = await prisma.business.create({
      data: { ownerId: owner1.id, name: 'Evidence Hotel', status: 'ACTIVE' },
    });
    businessA = bizA.id;
    const bizB = await prisma.business.create({
      data: { ownerId: owner2.id, name: 'Other Evidence Hotel', status: 'ACTIVE' },
    });
    businessB = bizB.id;
    for (const businessId of [businessA, businessB]) {
      await prisma.coinRule.create({
        data: { businessId, etbPerCoin: '1.00', bonusMultiplier: '1.00', active: true },
      });
      await prisma.paymentReceivingAccount.create({
        data: {
          businessId,
          providerId: 'ebirr',
          receiverName: 'KAAFI',
          accountNormalized: ACCOUNT,
          accountLast4: '6789',
          active: true,
        },
      });
      await prisma.paymentReceivingAccount.create({
        data: {
          businessId,
          providerId: 'telebirr',
          receiverName: 'Telebirr Evidence Hotel',
          accountNormalized: TELEBIRR_ACCOUNT,
          accountLast4: '6789',
          active: true,
        },
      });
    }
    await prisma.coinWallet.create({
      data: { customerId: clientId, businessId: businessA, balance: 0, activatedAt: new Date() },
    });

    ocr = new FakeEvidenceOcr();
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

    const login = async (email: string) =>
      (await api().post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200)).body
        .accessToken as string;
    owner1Token = await login(OWNER1_EMAIL);
    owner2Token = await login(OWNER2_EMAIL);
    adminToken = await login(ADMIN_EMAIL);
    clientToken = await login(CLIENT_EMAIL);
    staffToken = await login(STAFF_EMAIL);

    await api()
      .post(`/api/v1/businesses/${businessA}/payments/devices`)
      .set(as(owner1Token))
      .send({ providerId: 'ebirr', deviceId: DEVICE_ID })
      .expect(201);
    await api()
      .post(`/api/v1/businesses/${businessA}/payments/devices`)
      .set(as(owner1Token))
      .send({ providerId: 'telebirr', deviceId: TELEBIRR_DEVICE_ID })
      .expect(201);
  }, 60_000);

  beforeEach(() => {
    ocr.error = null;
    ocr.result = { text: smsFor('803054471401'), confidence: 0.95 };
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('owner incoming SMS alone waits for customer evidence and awards nothing (NOT_PROVIDED)', async () => {
    const created = await createPayment('803054471401').expect(201);
    expect(created.body.payment).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      matchStatus: 'MATCHED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
      evidenceStatus: 'NOT_PROVIDED',
    });
    const evidence = await evidenceFor(created.body.payment.id);
    expect(evidence.body).toMatchObject({ evidenceStatus: 'NOT_PROVIDED', data: [] });
  });

  it('uploads and matches optional screenshot after verification without changing payment or reward', async () => {
    ocr.result.text = smsFor('803054471402');
    const created = await createPayment('803054471402').expect(201);
    const paymentId = created.body.payment.id as string;
    const walletBefore = await prisma.coinWallet.findUniqueOrThrow({
      where: { customerId_businessId: { customerId: clientId, businessId: businessA } },
    });
    const ledgerBefore = await prisma.transaction.count({ where: { businessId: businessA } });
    const paymentCountBefore = await prisma.paymentTransaction.count();

    const uploaded = await uploadEvidence(paymentId).expect(201);
    expect(uploaded.body.duplicate).toBe(false);
    expect(uploaded.body.evidence).toMatchObject({
      paymentId,
      evidenceMatchStatus: 'PENDING',
      imageMimeType: 'image/png',
    });
    expect((await getPayment(paymentId)).body).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      matchStatus: 'MATCHED',
      rewardStatus: 'NOT_PROCESSED',
      evidenceStatus: 'PENDING',
    });

    const processed = await processEvidence(paymentId, uploaded.body.evidence.id).expect(200);
    expect(processed.body).toMatchObject({
      evidenceMatchStatus: 'MATCHED',
      mismatchReasons: [],
      missingFields: [],
    });
    expect(processed.body.ocrExtractedData).toMatchObject({
      transactionRef: '803054471402',
      senderPhone: CLIENT_PHONE,
      direction: 'RECEIVED',
      transactionStatus: 'CONFIRMED',
    });
    expect(processed.body.comparisonResults.length).toBeGreaterThanOrEqual(6);

    expect((await getPayment(paymentId)).body).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
      evidenceStatus: 'MATCHED',
    });
    expect(
      (await prisma.coinWallet.findUniqueOrThrow({
        where: { customerId_businessId: { customerId: clientId, businessId: businessA } },
      })).balance,
    ).toBe(walletBefore.balance);
    expect(await prisma.transaction.count({ where: { businessId: businessA } })).toBe(
      ledgerBefore,
    );
    expect(await prisma.paymentTransaction.count()).toBe(paymentCountBefore);

    const image = await api()
      .get(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence/${uploaded.body.evidence.id}/image`)
      .set(as(owner1Token))
      .expect(200);
    expect(image.headers['content-type']).toContain('image/png');
    expect(Buffer.from(image.body).length).toBeGreaterThan(8);

    const actions = await prisma.auditLog.findMany({
      where: { entityId: paymentId },
      select: { action: true },
    });
    expect(actions.map((row) => row.action)).toEqual(
      expect.arrayContaining([
        'payment.evidence_uploaded',
        'payment.evidence_processing',
        'payment.evidence_processed',
      ]),
    );
  });

  it('stores evidence for a payment pending verification without bypassing verification', async () => {
    ocr.result.text = smsFor('803054471403');
    const created = await createPayment('803054471403', { deviceId: undefined }).expect(201);
    expect(created.body.payment).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      failureReason: 'EBIRR_DEVICE_NOT_TRUSTED',
    });
    const paymentId = created.body.payment.id as string;
    const uploaded = await uploadEvidence(paymentId, { buffer: png(2) }).expect(201);
    const processed = await processEvidence(paymentId, uploaded.body.evidence.id).expect(200);
    expect(processed.body.evidenceMatchStatus).toBe('MATCHED');
    expect((await getPayment(paymentId)).body).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      evidenceStatus: 'MATCHED',
    });
  });

  it('flags a mismatched reference without changing payment or reward status', async () => {
    const created = await createPayment('803054471404').expect(201);
    const paymentId = created.body.payment.id as string;
    ocr.result.text = smsFor('803054479999');
    const uploaded = await uploadEvidence(paymentId, { buffer: png(3) }).expect(201);
    const processed = await processEvidence(paymentId, uploaded.body.evidence.id).expect(200);
    expect(processed.body.evidenceMatchStatus).toBe('MISMATCHED');
    expect(processed.body.mismatchReasons).toContain('TRANSACTION_REFERENCE_MISMATCH');
    expect((await getPayment(paymentId)).body).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      evidenceStatus: 'MISMATCHED',
    });
    const alerts = await prisma.auditLog.count({
      where: { entityId: paymentId, action: 'payment.evidence_mismatch_alert' },
    });
    expect(alerts).toBe(1);
  });

  it('flags mismatched amount, sender and receiver fields explicitly', async () => {
    const created = await createPayment('803054471405').expect(201);
    const paymentId = created.body.payment.id as string;

    ocr.result.text = smsFor('803054471405', { amount: '7.00' });
    let uploaded = await uploadEvidence(paymentId, { buffer: png(4) }).expect(201);
    let processed = await processEvidence(paymentId, uploaded.body.evidence.id).expect(200);
    expect(processed.body.evidenceMatchStatus).toBe('MISMATCHED');
    expect(processed.body.mismatchReasons).toContain('AMOUNT_MISMATCH');

    ocr.result.text = smsFor('803054471405', {
      senderName: 'Different Person',
      senderPhone: '0911223344',
    });
    uploaded = await uploadEvidence(paymentId, { buffer: png(5) }).expect(201);
    processed = await processEvidence(paymentId, uploaded.body.evidence.id).expect(200);
    expect(processed.body.mismatchReasons).toEqual(
      expect.arrayContaining(['SENDER_PHONE_MISMATCH', 'SENDER_NAME_MISMATCH']),
    );

    ocr.result.text = smsFor('803054471405', {
      receiverName: 'OTHER HOTEL',
      receiverAccount: '9999999999999',
    });
    uploaded = await uploadEvidence(paymentId, { buffer: png(6) }).expect(201);
    processed = await processEvidence(paymentId, uploaded.body.evidence.id).expect(200);
    expect(processed.body.mismatchReasons).toEqual(
      expect.arrayContaining(['RECEIVER_ACCOUNT_MISMATCH', 'RECEIVER_NAME_MISMATCH']),
    );
    expect((await getPayment(paymentId)).body).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      evidenceStatus: 'MISMATCHED',
    });
  });

  it('rejects invalid image uploads before creating evidence', async () => {
    const created = await createPayment('803054471406').expect(201);
    const paymentId = created.body.payment.id as string;
    await uploadEvidence(paymentId, {
      buffer: Buffer.from('<html><script>alert(1)</script></html>'),
    }).expect(400);
    expect(await prisma.paymentEvidence.count({ where: { paymentId } })).toBe(0);
    await uploadEvidence(paymentId, { contentType: 'image/gif' }).expect(400);
  });

  it('records OCR_FAILED and allows a successful OCR retry', async () => {
    ocr.result.text = smsFor('803054471407');
    const created = await createPayment('803054471407').expect(201);
    const paymentId = created.body.payment.id as string;
    const uploaded = await uploadEvidence(paymentId, { buffer: png(7) }).expect(201);
    ocr.error = new Error('OCR_ENGINE_FAILED');
    const failed = await processEvidence(paymentId, uploaded.body.evidence.id).expect(200);
    expect(failed.body.evidenceMatchStatus).toBe('OCR_FAILED');
    expect(failed.body.mismatchReasons).toEqual(['OCR_FAILED']);
    expect((await getPayment(paymentId)).body).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      evidenceStatus: 'OCR_FAILED',
    });

    ocr.error = null;
    const retried = await processEvidence(paymentId, uploaded.body.evidence.id).expect(200);
    expect(retried.body.evidenceMatchStatus).toBe('MATCHED');
    expect((await getPayment(paymentId)).body.evidenceStatus).toBe('MATCHED');
  });

  it('uses MANUAL_REVIEW when OCR confidence is low', async () => {
    ocr.result = { text: smsFor('803054471408'), confidence: 0.3 };
    const created = await createPayment('803054471408').expect(201);
    const uploaded = await uploadEvidence(created.body.payment.id, { buffer: png(8) }).expect(201);
    const processed = await processEvidence(created.body.payment.id, uploaded.body.evidence.id).expect(200);
    expect(processed.body.evidenceMatchStatus).toBe('MANUAL_REVIEW');
    expect(processed.body.mismatchReasons).toEqual([]);
    expect(processed.body.ocrConfidence).toBeCloseTo(0.3);
    expect((await getPayment(created.body.payment.id)).body).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      evidenceStatus: 'MANUAL_REVIEW',
    });
  });

  it('reports missing screenshot fields explicitly and uses MANUAL_REVIEW', async () => {
    const created = await createPayment('803054471411').expect(201);
    const paymentId = created.body.payment.id as string;
    ocr.result = {
      text:
        'You have received ETB 5.00 from Ibrahim Kamil Ibrahim (0980030903). ' +
        'Ref: 803054471411',
      confidence: 0.92,
    };
    const uploaded = await uploadEvidence(paymentId, { buffer: png(11) }).expect(201);
    const processed = await processEvidence(paymentId, uploaded.body.evidence.id).expect(200);
    expect(processed.body.evidenceMatchStatus).toBe('MANUAL_REVIEW');
    expect(processed.body.mismatchReasons).toEqual([]);
    expect(processed.body.missingFields).toEqual(
      expect.arrayContaining(['RECEIVER_EVIDENCE', 'TRANSACTION_DATE']),
    );
    expect((await getPayment(paymentId)).body).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      evidenceStatus: 'MANUAL_REVIEW',
    });
  });

  it('detects duplicate screenshots without creating another payment or reward', async () => {
    ocr.result.text = smsFor('803054471409');
    const created = await createPayment('803054471409').expect(201);
    const paymentId = created.body.payment.id as string;
    const first = await uploadEvidence(paymentId, { buffer: png(9) }).expect(201);
    const second = await uploadEvidence(paymentId, { buffer: png(9) }).expect(201);
    expect(second.body.duplicate).toBe(true);
    expect(second.body.evidence.id).toBe(first.body.evidence.id);
    expect(await prisma.paymentEvidence.count({ where: { paymentId } })).toBe(1);
    expect(await prisma.paymentTransaction.count({ where: { businessId: businessA, transactionRef: '803054471409' } })).toBe(1);
    await processEvidence(paymentId, first.body.evidence.id).expect(200);
    const replay = await processEvidence(paymentId, first.body.evidence.id).expect(200);
    expect(replay.body.evidenceMatchStatus).toBe('MATCHED');
    expect(await prisma.transaction.count({ where: { businessId: businessA, referenceId: `payment:${paymentId}` } })).toBe(0);
  });

  it('serializes concurrent OCR processing of the same screenshot', async () => {
    ocr.result.text = smsFor('803054471414');
    const created = await createPayment('803054471414').expect(201);
    const paymentId = created.body.payment.id as string;
    const uploaded = await uploadEvidence(paymentId, { buffer: png(16) }).expect(201);
    const evidenceId = uploaded.body.evidence.id as string;

    const results = await Promise.all([
      processEvidence(paymentId, evidenceId),
      processEvidence(paymentId, evidenceId),
    ]);
    for (const result of results) expect([200, 409]).toContain(result.status);
    expect(results.some((result) => result.status === 200)).toBe(true);
    expect(
      await prisma.auditLog.count({
        where: { entityId: paymentId, action: 'payment.evidence_processing' },
      }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { entityId: paymentId, action: 'payment.evidence_processed' },
      }),
    ).toBe(1);
    expect(
      (await prisma.paymentEvidence.findUniqueOrThrow({ where: { id: evidenceId } }))
        .evidenceMatchStatus,
    ).toBe('MATCHED');
    expect((await getPayment(paymentId)).body).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      evidenceStatus: 'MATCHED',
    });
  });

  it('enforces business tenancy on evidence list, upload, process and image', async () => {
    ocr.result.text = smsFor('803054471410');
    const created = await createPayment('803054471410').expect(201);
    const paymentId = created.body.payment.id as string;
    await uploadEvidence(paymentId, { token: owner2Token }).expect(403);
    await api()
      .get(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence`)
      .set(as(owner2Token))
      .expect(403);
    const uploaded = await uploadEvidence(paymentId, { buffer: png(10) }).expect(201);
    await api()
      .get(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence/${uploaded.body.evidence.id}/image`)
      .set(as(owner2Token))
      .expect(403);
    await api()
      .post(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence/process`)
      .set(as(owner2Token))
      .send({ evidenceId: uploaded.body.evidence.id })
      .expect(403);
    await uploadEvidence(paymentId, {
      token: owner2Token,
      businessId: businessB,
    }).expect(404);
  });

  it('rejects unauthenticated requests with 401 and customer accounts with 403 on all evidence routes', async () => {
    ocr.result.text = smsFor('803054471412');
    const created = await createPayment('803054471412').expect(201);
    const paymentId = created.body.payment.id as string;
    const ownerUpload = await uploadEvidence(paymentId, { buffer: png(12) }).expect(201);
    const evidenceId = ownerUpload.body.evidence.id as string;

    // No JWT -> 401.
    await api()
      .post(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence`)
      .attach('file', png(13), { filename: 'evidence.png', contentType: 'image/png' })
      .expect(401);
    await api()
      .get(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence`)
      .expect(401);
    await api()
      .post(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence/process`)
      .send({ evidenceId })
      .expect(401);
    await api()
      .get(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence/${evidenceId}/image`)
      .expect(401);

    // Customer JWT -> 403 on upload, list/review, OCR retry/processing, and private image.
    await uploadEvidence(paymentId, { token: clientToken, buffer: png(14) }).expect(403);
    await api()
      .get(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence`)
      .set(as(clientToken))
      .expect(403);
    await api()
      .post(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence/process`)
      .set(as(clientToken))
      .send({ evidenceId })
      .expect(403);
    await api()
      .get(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence/${evidenceId}/image`)
      .set(as(clientToken))
      .expect(403);
    await api()
      .get(`/api/v1/admin/ebirr-payments/${paymentId}`)
      .set(as(clientToken))
      .expect(403);
    await api()
      .get(`/api/v1/admin/payment-evidence/${evidenceId}/image`)
      .set(as(clientToken))
      .expect(403);

    // Nothing changed: one pending evidence row, verified/rewarded payment unchanged.
    expect(await prisma.paymentEvidence.count({ where: { paymentId } })).toBe(1);
    expect((await prisma.paymentEvidence.findUniqueOrThrow({ where: { id: evidenceId } }))
      .evidenceMatchStatus).toBe('PENDING');
    expect((await getPayment(paymentId)).body).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      evidenceStatus: 'PENDING',
    });
  });

  it('supports optional Telebirr screenshot evidence with owner/admin access only and no payment side effects', async () => {
    const body = payload({
      providerId: 'telebirr',
      senderId: '127',
      transactionRef: 'TBLREV00001',
      parserTemplate: 'telebirr-received-from-v1',
      receiverName: 'Telebirr Evidence Hotel',
      receiverAccount: TELEBIRR_ACCOUNT,
      deviceId: TELEBIRR_DEVICE_ID,
      autoProcess: true,
    });
    const created = await api()
      .post(`/api/v1/businesses/${businessA}/payments`)
      .set(as(owner1Token))
      .send(body)
      .expect(201);
    expect(created.body.payment).toMatchObject({
      providerId: 'telebirr',
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      evidenceStatus: 'NOT_PROVIDED',
    });
    const paymentId = created.body.payment.id as string;
    const walletBefore = await prisma.coinWallet.findUniqueOrThrow({
      where: { customerId_businessId: { customerId: clientId, businessId: businessA } },
    });
    const ledgerBefore = await prisma.transaction.count({ where: { businessId: businessA } });
    const paymentCountBefore = await prisma.paymentTransaction.count();

    ocr.result.text =
      'You have received ETB 5.00 from Ibrahim Kamil Ibrahim (0980030903) on 30/12/2026 18:14:35. ' +
      'Credited to Telebirr Evidence Hotel. Receiver Account: 7000123456789. ' +
      'Transaction ID: TBLREV00001.';
    const uploaded = await uploadEvidence(paymentId, { buffer: png(21) }).expect(201);
    const evidenceId = uploaded.body.evidence.id as string;
    expect(uploaded.body.evidence.evidenceMatchStatus).toBe('PENDING');
    const processed = await processEvidence(paymentId, evidenceId).expect(200);
    expect(processed.body).toMatchObject({
      evidenceMatchStatus: 'MATCHED',
      mismatchReasons: [],
    });
    expect(processed.body.ocrExtractedData).toMatchObject({
      transactionRef: 'TBLREV00001',
      senderPhone: CLIENT_PHONE,
      senderName: 'Ibrahim Kamil Ibrahim',
      receiverName: 'Telebirr Evidence Hotel',
      transactionStatus: 'CONFIRMED',
      direction: 'RECEIVED',
      parserTemplate: 'telebirr-received-from-v1',
    });
    expect((await getPayment(paymentId)).body).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
      evidenceStatus: 'MATCHED',
    });
    expect(await prisma.transaction.count({ where: { businessId: businessA } })).toBe(ledgerBefore);
    expect(await prisma.paymentTransaction.count()).toBe(paymentCountBefore);
    expect(
      (await prisma.coinWallet.findUniqueOrThrow({
        where: { customerId_businessId: { customerId: clientId, businessId: businessA } },
      })).balance,
    ).toBe(walletBefore.balance);

    // STAFF and CLIENT are forbidden; unauthenticated requests are 401.
    await uploadEvidence(paymentId, { token: staffToken, buffer: png(22) }).expect(403);
    await api()
      .get(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence`)
      .set(as(staffToken))
      .expect(403);
    await api()
      .post(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence/process`)
      .set(as(staffToken))
      .send({ evidenceId })
      .expect(403);
    await api()
      .get(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence/${evidenceId}/image`)
      .set(as(staffToken))
      .expect(403);
    await api()
      .get(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence`)
      .set(as(clientToken))
      .expect(403);
    await api()
      .get(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence`)
      .expect(401);

    const adminDetail = await api()
      .get(`/api/v1/admin/telebirr-payments/${paymentId}`)
      .set(as(adminToken))
      .expect(200);
    expect(adminDetail.body.evidence).toHaveLength(1);
    expect(adminDetail.body.evidence[0].evidenceMatchStatus).toBe('MATCHED');
    const filter = await api()
      .get('/api/v1/admin/telebirr-payments?evidenceStatus=MATCHED&limit=50')
      .set(as(adminToken))
      .expect(200);
    expect(
      filter.body.data.some(
        (row: { id: string; evidenceStatus: string }) =>
          row.id === paymentId && row.evidenceStatus === 'MATCHED',
      ),
    ).toBe(true);
  });

  it('allows super admin to upload, process and review evidence for a business payment', async () => {
    ocr.result.text = smsFor('803054471413');
    const created = await createPayment('803054471413').expect(201);
    const paymentId = created.body.payment.id as string;
    const uploaded = await uploadEvidence(paymentId, {
      token: adminToken,
      buffer: png(15),
    }).expect(201);
    const evidenceId = uploaded.body.evidence.id as string;
    const processed = await api()
      .post(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence/process`)
      .set(as(adminToken))
      .send({ evidenceId })
      .expect(200);
    expect(processed.body.evidenceMatchStatus).toBe('MATCHED');
    expect((await getPayment(paymentId)).body).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      evidenceStatus: 'MATCHED',
    });
    const detail = await api()
      .get(`/api/v1/admin/ebirr-payments/${paymentId}`)
      .set(as(adminToken))
      .expect(200);
    expect(detail.body.evidence).toHaveLength(1);
    expect(detail.body.evidence[0].evidenceMatchStatus).toBe('MATCHED');
    await api()
      .get(`/api/v1/admin/payment-evidence/${evidenceId}/image`)
      .set(as(adminToken))
      .expect(200);
  });

  it('supports admin evidence filter, detail comparison, image access and audit history', async () => {
    const matched = await prisma.paymentTransaction.findFirstOrThrow({
      where: { businessId: businessA, transactionRef: '803054471402', status: { not: 'DUPLICATE' } },
    });
    const filter = await api()
      .get('/api/v1/admin/ebirr-payments?evidenceStatus=MATCHED&limit=50')
      .set(as(adminToken))
      .expect(200);
    expect(
      filter.body.data.some((row: { id: string; evidenceStatus: string }) => {
        return row.id === matched.id && row.evidenceStatus === 'MATCHED';
      }),
    ).toBe(true);

    const detail = await api()
      .get(`/api/v1/admin/ebirr-payments/${matched.id}`)
      .set(as(adminToken))
      .expect(200);
    expect(detail.body.payment).toMatchObject({
      id: matched.id,
      evidenceStatus: 'MATCHED',
      status: 'PENDING_CONFIRMATION',
      rewardStatus: 'NOT_PROCESSED',
    });
    expect(detail.body.payment.ownerSms.transactionRef).toBe('803054471402');
    expect(detail.body.evidence).toHaveLength(1);
    expect(detail.body.evidence[0]).toMatchObject({
      evidenceMatchStatus: 'MATCHED',
      mismatchReasons: [],
    });
    expect(detail.body.evidence[0].comparisonResults.length).toBeGreaterThan(0);
    expect(detail.body.auditHistory.length).toBeGreaterThan(0);

    const evidenceId = detail.body.evidence[0].id as string;
    const image = await api()
      .get(`/api/v1/admin/payment-evidence/${evidenceId}/image`)
      .set(as(adminToken))
      .expect(200);
    expect(image.headers['content-type']).toContain('image/png');

    await api()
      .get(`/api/v1/admin/ebirr-payments/${matched.id}`)
      .set(as(owner1Token))
      .expect(403);
    await api()
      .get(`/api/v1/admin/payment-evidence/${evidenceId}/image`)
      .set(as(owner1Token))
      .expect(403);
  });

  it('stores OCR text, keeps unreadable evidence as MANUAL_REVIEW, and crops in place without duplicate rows', async () => {
    const cameraPng = await sharp({
      create: {
        width: 240,
        height: 320,
        channels: 3,
        background: { r: 245, g: 245, b: 240 },
      },
    })
      .png()
      .toBuffer();

    // Unreadable/high-confidence junk must stay MANUAL_REVIEW, never outgoing.
    ocr.result = { text: '### @@@ unreadable noise', confidence: 0.94 };
    const unreadableRef = '803054471498';
    const unreadable = await createPayment(unreadableRef).expect(201);
    const unreadableId = unreadable.body.payment.id as string;
    const upUnreadable = await uploadEvidence(unreadableId, { buffer: cameraPng }).expect(201);
    const unreadableEvidenceId = upUnreadable.body.evidence.id as string;
    const processedUnreadable = await processEvidence(unreadableId, unreadableEvidenceId).expect(200);
    expect(processedUnreadable.body.evidenceMatchStatus).toBe('MANUAL_REVIEW');
    expect(processedUnreadable.body.ocrText).toBe('### @@@ unreadable noise');
    expect(processedUnreadable.body.mismatchReasons).not.toContain('DIRECTION_NOT_RECEIVED');
    expect(processedUnreadable.body.missingFields).toEqual(
      expect.arrayContaining(['AMOUNT', 'DIRECTION', 'TRANSACTION_REFERENCE', 'TRANSACTION_STATUS']),
    );
    expect(processedUnreadable.body.ocrExtractedData.direction).toBe('UNKNOWN');

    // Crop uses the same evidence row and reruns OCR without creating a second
    // evidence row or payment.
    const cropRef = '803054471499';
    ocr.result = { text: smsFor(cropRef), confidence: 0.95 };
    const created = await createPayment(cropRef).expect(201);
    const paymentId = created.body.payment.id as string;
    const uploaded = await uploadEvidence(paymentId, { buffer: cameraPng }).expect(201);
    const evidenceId = uploaded.body.evidence.id as string;
    const cropped = await api()
      .post(`/api/v1/businesses/${businessA}/payments/${paymentId}/evidence/${evidenceId}/crop`)
      .set(as(owner1Token))
      .send({ left: 0.1, top: 0.1, width: 0.8, height: 0.6 })
      .expect(200);
    expect(cropped.body.id).toBe(evidenceId);
    expect(cropped.body.evidenceMatchStatus).toBe('MATCHED');
    expect(cropped.body.ocrText).toContain(cropRef);
    const evidenceList = await evidenceFor(paymentId);
    expect(evidenceList.body.data).toHaveLength(1);
    expect(
      await prisma.paymentEvidence.count({ where: { paymentId } }),
    ).toBe(1);
    expect(
      await prisma.paymentTransaction.count({
        where: { businessId: businessA, transactionRef: cropRef },
      }),
    ).toBe(1);
    const cropAudit = await prisma.auditLog.findFirst({
      where: { action: 'payment.evidence_cropped', entityId: paymentId },
    });
    expect(cropAudit).toBeTruthy();

    // Retrying OCR reuses the same evidence row and creates no duplicates.
    const retried = await processEvidence(paymentId, evidenceId).expect(200);
    expect(retried.body.id).toBe(evidenceId);
    expect(await prisma.paymentEvidence.count({ where: { paymentId } })).toBe(1);
    expect(
      await prisma.paymentTransaction.count({
        where: { businessId: businessA, transactionRef: cropRef },
      }),
    ).toBe(1);
  }, 30_000);
});
