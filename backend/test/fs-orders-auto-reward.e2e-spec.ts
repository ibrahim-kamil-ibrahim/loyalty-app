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
  result: OcrRecognitionResult = { text: '', confidence: 0.95 };
  error: Error | null = null;
  async recognize(): Promise<OcrRecognitionResult> {
    if (this.error) throw this.error;
    return this.result;
  }
}

const PASSWORD = 'FsOrderPass1!';
const OWNER_EMAIL = 'fs-order-owner@e2e.et';
const OTHER_OWNER_EMAIL = 'fs-order-other@e2e.et';
const ADMIN_EMAIL = 'fs-order-admin@e2e.et';
const CUSTOMER_A_PHONE = '+251911880101';
const CUSTOMER_B_PHONE = '+251911880102';
const RECEIVER_NAME = 'Adam';
const RECEIVER_ACCOUNT = '1000123456789';
const DEVICE_ID = 'fs-order-telebirr-device';
const png = (marker = 1) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(64, marker),
  ]);

describeWithDb('FS No registry, automatic customer identification and automatic reward (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ocr: FakeOcr;
  let businessId: string;
  let otherBusinessId: string;
  let ownerToken: string;
  let otherOwnerToken: string;
  let adminToken: string;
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

  const outgoingText = (
    ref: string,
    opts: { name?: string; phone?: string; time?: string; amount?: string } = {},
  ) =>
    `Dear ${opts.name ?? 'Bekele'}\n` +
    `You have transferred ETB ${opts.amount ?? '100.00'} to ${RECEIVER_NAME} (0911223344) ` +
    `from ${opts.name ?? 'Bekele'} (${opts.phone ?? '0911000206'}) on ${opts.time ?? recentTime().display}. ` +
    `Your transaction number is ${ref}. The service fee is ETB 0.87. ` +
    `Your current E-Money Account balance is ETB 127.25.\nThank you for using telebirr\nEthio telecom`;

  const ownerSmsPayload = (overrides: Record<string, unknown> = {}) => ({
    providerId: 'telebirr',
    senderId: 'Telebirr',
    transactionRef: 'FSAUTO0001',
    amountEtb: '100.00',
    transactionAt: recentTime().iso,
    customerName: 'Bekele',
    receiverName: RECEIVER_NAME,
    receiverAccount: RECEIVER_ACCOUNT,
    direction: 'CREDIT',
    statusHint: 'SUCCESS',
    classification: 'INCOMING_PAYMENT',
    parserTemplate: 'telebirr-received-from-v1',
    parserConfidence: 0.99,
    currency: 'ETB',
    deviceId: DEVICE_ID,
    autoProcess: false,
    ...overrides,
  });

  const createDualPayment = async (
    ref: string,
    opts: { name?: string; customerPhoneForOwner?: string; evidencePhone?: string; amount?: string } = {},
  ) => {
    const time = recentTime(7);
    ocr.result = {
      confidence: 0.95,
      text: outgoingText(ref, {
        name: opts.name ?? 'Bekele',
        phone: opts.evidencePhone ?? '0911000206',
        time: time.display,
        amount: opts.amount ?? '100.00',
      }),
    };
    const photo = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receipt-verify/photo`)
      .set(as(ownerToken))
      .field('captureType', 'OCR')
      .field('providerId', 'telebirr')
      .field('amountEtb', opts.amount ?? '100.00')
      .field('inputSource', 'PHOTO')
      .field('idempotencyKey', `dual-${ref}`)
      .attach('file', png(ref.length), { filename: `${ref}.png`, contentType: 'image/png' })
      .expect(201);
    const paymentId = photo.body.payment.id as string;
    const sms = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        ownerSmsPayload({
          transactionRef: ref,
          amountEtb: opts.amount ?? '100.00',
          transactionAt: time.iso,
          customerName: opts.name ?? 'Bekele',
          customerPhone: opts.customerPhoneForOwner,
        }),
      )
      .expect(201);
    expect(sms.body.payment.id).toBe(paymentId);
    return { paymentId, sms: sms.body };
  };

  const createFs = (
    fsNo: string,
    extra: Record<string, unknown> = {},
    token = ownerToken,
  ) =>
    api()
      .post(`/api/v1/businesses/${businessId}/fs-orders`)
      .set(as(token))
      .send({ fsNo, guestName: 'Bekele', orderStatus: 'OPEN', ...extra });

  beforeAll(async () => {
    prisma = new PrismaService({ getOrThrow: () => TEST_URL } as unknown as ConfigService);
    await prisma.$connect();
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "payment_fs_orders", "payment_evidence", "owner_payment_devices",
         "income_expense_entry_history", "income_expense_entries", "income_expense_accounts",
         "payment_sms_reviews", "payment_receiving_accounts", "payment_payer_aliases",
         "payment_settings", "payment_transactions", "audit_logs", "fraud_flags",
         "transactions", "redemptions", "coin_wallets", "services", "staff", "coin_rules",
         "campaigns", "subscriptions", "notifications", "refresh_tokens", "device_tokens",
         "businesses", "users", "otp_codes", "physical_cards" CASCADE`,
    );
    const passwordHash = await hash(PASSWORD);
    const owner = await prisma.user.create({
      data: { phone: '+251911880001', email: OWNER_EMAIL, passwordHash, role: 'OWNER', fullName: 'Owner Adam' },
    });
    const otherOwner = await prisma.user.create({
      data: { phone: '+251911880002', email: OTHER_OWNER_EMAIL, passwordHash, role: 'OWNER', fullName: 'Other Owner' },
    });
    await prisma.user.create({
      data: { phone: '+251911880003', email: ADMIN_EMAIL, passwordHash, role: 'SUPER_ADMIN', fullName: 'Admin' },
    });
    const customerA = await prisma.user.create({
      data: { phone: CUSTOMER_A_PHONE, fullName: 'Bekele', role: 'CLIENT', status: 'ACTIVE' },
    });
    const customerB = await prisma.user.create({
      data: { phone: CUSTOMER_B_PHONE, fullName: 'Bekele', role: 'CLIENT', status: 'ACTIVE' },
    });
    customerAId = customerA.id;
    customerBId = customerB.id;
    const business = await prisma.business.create({
      data: { ownerId: owner.id, name: RECEIVER_NAME, status: 'ACTIVE' },
    });
    businessId = business.id;
    const otherBusiness = await prisma.business.create({
      data: { ownerId: otherOwner.id, name: 'Other Adam', status: 'ACTIVE' },
    });
    otherBusinessId = otherBusiness.id;
    await prisma.coinRule.create({
      data: { businessId, etbPerCoin: '100.00', bonusMultiplier: '1.00', active: true },
    });
    await prisma.coinRule.create({
      data: { businessId: otherBusinessId, etbPerCoin: '100.00', bonusMultiplier: '1.00', active: true },
    });
    await prisma.coinWallet.createMany({
      data: [
        { customerId: customerA.id, businessId, balance: 0, activatedAt: new Date() },
        { customerId: customerB.id, businessId, balance: 0, activatedAt: new Date() },
      ],
    });
    await prisma.paymentReceivingAccount.create({
      data: {
        businessId,
        providerId: 'telebirr',
        receiverName: RECEIVER_NAME,
        accountNormalized: RECEIVER_ACCOUNT,
        accountLast4: RECEIVER_ACCOUNT.slice(-4),
        active: true,
      },
    });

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

    const login = async (email: string) =>
      (
        await api().post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200)
      ).body.accessToken as string;
    ownerToken = await login(OWNER_EMAIL);
    otherOwnerToken = await login(OTHER_OWNER_EMAIL);
    adminToken = await login(ADMIN_EMAIL);
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/devices`)
      .set(as(ownerToken))
      .send({ providerId: 'telebirr', deviceId: DEVICE_ID })
      .expect(201);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('requires FS No selection, validates ownership/eligibility and rewards automatically exactly once', async () => {
    const { paymentId } = await createDualPayment('FSAUTO0001', {
      customerPhoneForOwner: CUSTOMER_A_PHONE,
      evidencePhone: '0911880101',
    });
    const before = await api()
      .get(`/api/v1/businesses/${businessId}/payments/${paymentId}`)
      .set(as(ownerToken))
      .expect(200);
    expect(before.body).toMatchObject({
      status: 'VERIFIED',
      verificationStatus: 'VERIFIED',
      workflowStage: 'WAITING_FS_NO',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
    });

    // Mandatory: no FS No -> no reward, even via direct process endpoint.
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('PAYMENT_REWARD_WORKFLOW_INCOMPLETE'));

    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/fs-order`)
      .set(as(ownerToken))
      .send({ fsOrderId: '00000000-0000-4000-8000-000000000000' })
      .expect(404)
      .expect((res) => expect(res.body.code).toBe('FS_ORDER_NOT_FOUND'));

    const inactive = await createFs('FS-INACTIVE-1', { active: false }).expect(201);
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/fs-order`)
      .set(as(ownerToken))
      .send({ fsOrderId: inactive.body.id })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('FS_ORDER_NOT_ELIGIBLE'));

    const otherFs = await prisma.paymentFsOrder.create({
      data: {
        businessId: otherBusinessId,
        fsNo: 'FS-OTHER-1',
        fsNoNormalized: 'FS-OTHER-1',
        active: true,
        orderStatus: 'OPEN',
      },
    });
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/fs-order`)
      .set(as(ownerToken))
      .send({ fsOrderId: otherFs.id })
      .expect(404);

    const fs = await createFs('FS-AUTO-0001', { orderInfo: 'Room 101 / 2 nights' }).expect(201);
    const selected = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/fs-order`)
      .set(as(ownerToken))
      .send({ fsOrderId: fs.body.id })
      .expect(200);
    expect(selected.body).toMatchObject({
      status: 'REWARDED',
      verificationStatus: 'VERIFIED',
      rewardStatus: 'REWARDED',
      coinsAwarded: 1,
      fsNo: 'FS-AUTO-0001',
      fsOrderId: fs.body.id,
    });
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${paymentId}`, type: 'EARN' },
      }),
    ).toBe(1);

    // Selecting the same FS again and processing again are idempotent.
    const again = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/fs-order`)
      .set(as(ownerToken))
      .send({ fsOrderId: fs.body.id })
      .expect(200);
    expect(again.body.coinsAwarded).toBe(1);
    const processAgain = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(201);
    expect(processAgain.body.alreadyRewarded).toBe(true);
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${paymentId}`, type: 'EARN' },
      }),
    ).toBe(1);
  }, 30_000);

  it('automatically identifies a unique customer from payer phone in matched evidence and records audit', async () => {
    const { paymentId, sms } = await createDualPayment('FSAUTO0002', {
      name: 'Bekele',
      customerPhoneForOwner: undefined,
      evidencePhone: '0911880102',
    });
    expect(sms.payment.status).toBe('VERIFIED');
    expect(sms.payment.customerId).toBe(customerBId);
    expect(sms.payment.matchStatus).toBe('MATCHED');
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: paymentId, action: 'payment.customer_auto_identified' },
    });
    expect(audit).not.toBeNull();
    expect(['CUSTOMER_PAYER_PHONE', 'OWNER_SMS_PHONE']).toContain(
      (audit?.metadata as Record<string, unknown>).matchedBy,
    );
    expect((audit?.metadata as Record<string, unknown>).customerId).toBe(customerBId);

    const fs = await createFs('FS-AUTO-0002').expect(201);
    const rewarded = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/fs-order`)
      .set(as(ownerToken))
      .send({ fsOrderId: fs.body.id })
      .expect(200);
    expect(rewarded.body).toMatchObject({
      status: 'REWARDED',
      customerId: customerBId,
      coinsAwarded: 1,
    });
  }, 30_000);

  it('keeps an unidentified customer pending until the owner selects the customer, then rewards automatically', async () => {
    const { paymentId, sms } = await createDualPayment('FSAUTO0003', {
      name: 'Unknown Payer',
      customerPhoneForOwner: undefined,
      evidencePhone: '0911999999',
    });
    expect(sms.payment.status).toBe('PENDING_CUSTOMER_MATCH');
    expect(sms.payment.customerId).toBeNull();
    const fs = await createFs('FS-AUTO-0003').expect(201);
    const selected = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/fs-order`)
      .set(as(ownerToken))
      .send({ fsOrderId: fs.body.id })
      .expect(200);
    expect(selected.body.status).toBe('PENDING_CUSTOMER_MATCH');
    expect(selected.body.rewardStatus).toBe('NOT_PROCESSED');
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(409);
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${paymentId}`, type: 'EARN' },
      }),
    ).toBe(0);

    const selectedCustomer = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/match`)
      .set(as(ownerToken))
      .send({ customerId: customerBId })
      .expect(201);
    expect(selectedCustomer.body).toMatchObject({
      status: 'REWARDED',
      verificationStatus: 'VERIFIED',
      rewardStatus: 'REWARDED',
      customerId: customerBId,
      coinsAwarded: 1,
      fsNo: 'FS-AUTO-0003',
    });
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${paymentId}`, type: 'EARN' },
      }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { entityId: paymentId, action: 'payment.customer_selected' },
      }),
    ).toBeGreaterThanOrEqual(1);
  }, 30_000);

  it('provides tenant-isolated FS No CRUD/import/search plus super-admin registry endpoints', async () => {
    const created = await createFs('FS-REG-0001', {
      guestName: 'Registry Guest',
      orderInfo: 'Suite 5',
    }).expect(201);
    expect(created.body).toMatchObject({
      fsNo: 'FS-REG-0001',
      guestName: 'Registry Guest',
      active: true,
      eligible: true,
      externalSource: 'MANUAL',
    });
    expect(created.body.audit).toBeUndefined();
    await createFs('fs-reg-0001').expect(409);
    await createFs('FS-REG-0002', {}, otherOwnerToken).expect(403);

    // A customer from another business cannot be linked to this business's FS.
    const foreignCustomer = await prisma.user.create({
      data: { phone: '+251911880099', fullName: 'Foreign Customer', role: 'CLIENT', status: 'ACTIVE' },
    });
    await prisma.coinWallet.create({
      data: { customerId: foreignCustomer.id, businessId: otherBusinessId, balance: 0 },
    });
    await createFs('FS-FOREIGN-CUSTOMER', { customerId: foreignCustomer.id }).expect(422);
    await api()
      .post('/api/v1/admin/fs-orders')
      .set(as(adminToken))
      .send({
        businessId,
        fsNo: 'FS-FOREIGN-CUSTOMER',
        customerId: foreignCustomer.id,
      })
      .expect(422);

    // Linked FS No records cannot be renamed or reassigned to another customer.
    const linkedFs = await prisma.paymentFsOrder.findFirstOrThrow({
      where: { businessId, fsNo: 'FS-AUTO-0001' },
    });
    await api()
      .patch(`/api/v1/businesses/${businessId}/fs-orders/${linkedFs.id}`)
      .set(as(ownerToken))
      .send({ fsNo: 'FS-RENAMED' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('FS_ORDER_LINKED_IMMUTABLE'));
    await api()
      .patch(`/api/v1/businesses/${businessId}/fs-orders/${linkedFs.id}`)
      .set(as(ownerToken))
      .send({ customerId: customerBId })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('FS_ORDER_CUSTOMER_MISMATCH'));

    const search = await api()
      .get(`/api/v1/businesses/${businessId}/fs-orders?search=Registry`)
      .set(as(ownerToken))
      .expect(200);
    expect(search.body.data.some((row: { fsNo: string }) => row.fsNo === 'FS-REG-0001')).toBe(true);
    await api()
      .get(`/api/v1/businesses/${businessId}/fs-orders`)
      .set(as(otherOwnerToken))
      .expect(403);

    const updated = await api()
      .patch(`/api/v1/businesses/${businessId}/fs-orders/${created.body.id}`)
      .set(as(ownerToken))
      .send({ active: false, orderStatus: 'CLOSED', orderInfo: 'Suite 5 / closed' })
      .expect(200);
    expect(updated.body).toMatchObject({ active: false, eligible: false, orderStatus: 'CLOSED' });
    const detail = await api()
      .get(`/api/v1/businesses/${businessId}/fs-orders/${created.body.id}`)
      .set(as(ownerToken))
      .expect(200);
    expect(detail.body.audit.length).toBeGreaterThanOrEqual(2);

    const imported = await api()
      .post(`/api/v1/businesses/${businessId}/fs-orders/import`)
      .set(as(ownerToken))
      .send({
        orders: [
          { fsNo: 'FS-IMP-0001', guestName: 'Import One', orderStatus: 'OPEN' },
          { fsNo: 'FS-IMP-0002', guestName: 'Import Two', orderStatus: 'OPEN' },
        ],
      })
      .expect(200);
    expect(imported.body).toMatchObject({ created: 2, updated: 0, total: 2 });
    const reimport = await api()
      .post(`/api/v1/businesses/${businessId}/fs-orders/import`)
      .set(as(ownerToken))
      .send({
        orders: [{ fsNo: 'FS-IMP-0001', guestName: 'Import One Updated', orderStatus: 'CONFIRMED' }],
      })
      .expect(200);
    expect(reimport.body).toMatchObject({ created: 0, updated: 1, total: 1 });

    // Super Admin registry endpoints.
    const adminList = await api()
      .get(`/api/v1/admin/fs-orders?search=FS-IMP`)
      .set(as(adminToken))
      .expect(200);
    expect(adminList.body.data).toHaveLength(2);
    const adminCreate = await api()
      .post('/api/v1/admin/fs-orders')
      .set(as(adminToken))
      .send({
        businessId: otherBusinessId,
        fsNo: 'FS-ADMIN-0001',
        guestName: 'Admin Created',
        orderStatus: 'OPEN',
      })
      .expect(201);
    const adminDetail = await api()
      .get(`/api/v1/admin/fs-orders/${adminCreate.body.id}`)
      .set(as(adminToken))
      .expect(200);
    expect(adminDetail.body.fsNo).toBe('FS-ADMIN-0001');
    const adminUpdated = await api()
      .patch(`/api/v1/admin/fs-orders/${adminCreate.body.id}`)
      .set(as(adminToken))
      .send({ active: false })
      .expect(200);
    expect(adminUpdated.body.active).toBe(false);
    await api()
      .get('/api/v1/admin/fs-orders')
      .set(as(ownerToken))
      .expect(403);
  }, 30_000);

  it('legacy SMS ingest cannot bypass dual evidence/FS No and classifies COOPay correctly', async () => {
    const ledgerBefore = await prisma.transaction.count({ where: { businessId } });
    const legacy = await api()
      .post('/api/v1/sms/ingest')
      .set(as(ownerToken))
      .send({
        businessId,
        sender: 'Telebirr',
        body:
          'You have received 500.00 ETB from 0911880101 on 28/12/2026 15:00:01. ' +
          'Transaction ID: FSLEGACY001.',
        receivedAt: new Date().toISOString(),
        deviceId: DEVICE_ID,
      })
      .expect(200);
    expect(legacy.body.payment).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
    });
    expect(legacy.body.rewardCoins).toBeNull();
    expect(await prisma.transaction.count({ where: { businessId } })).toBe(ledgerBefore);
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${legacy.body.payment.id}/process`)
      .set(as(ownerToken))
      .send({})
      .expect(409);

    const coopay = await api()
      .post('/api/v1/sms/ingest')
      .set(as(ownerToken))
      .send({
        businessId,
        sender: 'COOPayEBIRR',
        body:
          '[-EBIRR-COOPay-] Ref:3074678899 Confirmed. ETB100 Received from Bekele ' +
          '(0911880102), Date: 30/12/26 18:14:35',
        receivedAt: new Date().toISOString(),
      })
      .expect(200);
    expect(coopay.body.payment.providerId).toBe('coopay');
    expect(coopay.body.payment.status).toBe('PENDING');
    expect(coopay.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(coopay.body.rewardCoins).toBeNull();
    expect(await prisma.transaction.count({ where: { businessId } })).toBe(ledgerBefore);
  }, 30_000);

  it('never awards coins through concurrent FS selection requests', async () => {
    const { paymentId } = await createDualPayment('FSAUTO0004', {
      customerPhoneForOwner: CUSTOMER_A_PHONE,
      evidencePhone: '0911880101',
    });
    const fs = await createFs('FS-CONC-0001').expect(201);
    const results = await Promise.all([
      api()
        .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/fs-order`)
        .set(as(ownerToken))
        .send({ fsOrderId: fs.body.id }),
      api()
        .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/fs-order`)
        .set(as(ownerToken))
        .send({ fsOrderId: fs.body.id }),
    ]);
    for (const result of results) expect([200, 409]).toContain(result.status);
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${paymentId}`, type: 'EARN' },
      }),
    ).toBe(1);
    const wallet = await prisma.coinWallet.findUniqueOrThrow({
      where: { customerId_businessId: { customerId: customerAId, businessId } },
    });
    expect(wallet.balance).toBe(2);
  }, 30_000);
});
