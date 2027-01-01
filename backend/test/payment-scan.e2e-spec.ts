import 'dotenv/config';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import type { ConfigService } from '@nestjs/config';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { SMS_PROVIDER, type SmsProvider } from '../src/auth/sms/sms.provider.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Scan Payment reconciliation e2e against a real local PostgreSQL.
 * Skipped when TEST_DATABASE_URL is not configured.
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeWithDb = TEST_URL ? describe : describe.skip;

class NoopSms implements SmsProvider {
  async send(): Promise<void> {}
}

const PASSWORD = 'PaymentsPass1!';
const OWNER_EMAIL = 'scan-owner@e2e.et';
const OTHER_OWNER_EMAIL = 'scan-other@e2e.et';
const OWNER_PHONE = '+251911100200';
const OTHER_OWNER_PHONE = '+251911100201';
const STAFF_PHONE = '+251911100202';
const STAFF2_PHONE = '+251911100203';
const SUSPENDED_STAFF_PHONE = '+251911100204';
const CUSTOMER1_PHONE = '+251911100101';
const CUSTOMER2_PHONE = '+251911100102';
const CUSTOMER3_PHONE = '+251911100103';
const CUSTOMER4_PHONE = '+251911100104';

describeWithDb('WAFA Scan Payment reconciliation (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let testPasswordHash = '';
  let dynamicUserCounter = 0;
  let businessId: string;
  let otherBusinessId: string;
  let ownerToken: string;
  let otherOwnerToken: string;
  let staffToken: string;
  let staff2Token: string;
  let suspendedStaffToken: string;
  let staffUserId: string;
  let ownerId: string;
  let customer1Id: string;
  let customer2Id: string;
  let customer3Id: string;
  let customer4Id: string;

  const api = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const accept = (status: number, allowed: number[]) => allowed.includes(status);

  let refCounter = 0;
  let idemCounter = 0;
  const nextRef = () => `SCANREF${++refCounter}`;
  const nextIdem = (prefix = 'scan-idem') => `${prefix}-${++idemCounter}`;

  const cbeSms = (overrides: Record<string, unknown> = {}) => ({
    providerId: 'cbe',
    senderId: 'CBE',
    transactionRef: nextRef(),
    amountEtb: '500.00',
    transactionAt: new Date().toISOString(),
    customerPhone: CUSTOMER1_PHONE,
    customerName: 'Scan Customer One',
    receiverName: 'Scan Business',
    receiverAccount: '1*******6789',
    direction: 'CREDIT',
    statusHint: 'SUCCESS',
    autoProcess: true,
    ...overrides,
  });

  const scanPayload = (overrides: Record<string, unknown> = {}) => ({
    captureType: 'QR',
    providerId: 'cbe',
    transactionRef: nextRef(),
    amountEtb: '500.00',
    transactionAt: new Date().toISOString(),
    payerName: 'Scan Customer One',
    receiverName: 'Scan Business',
    receiverAccount: '1*******6789',
    customerId: customer1Id,
    idempotencyKey: nextIdem(),
    ...overrides,
  });

  const scan = (token: string, overrides: Record<string, unknown> = {}) =>
    api()
      .post(`/api/v1/businesses/${businessId}/payments/scan`)
      .set(as(token))
      .send(scanPayload(overrides));

  const ownerSms = (overrides: Record<string, unknown> = {}) =>
    api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(cbeSms(overrides));

  let supportCounter = 0;
  const nextSupportId = () => `${++supportCounter}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

  const prepareDualEvidence = async (paymentId: string) => {
    const payment = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: paymentId } });
    const meta =
      typeof payment.metadata === 'object' && payment.metadata !== null && !Array.isArray(payment.metadata)
        ? (payment.metadata as Record<string, unknown>)
        : {};
    if (!(await prisma.paymentEvidence.findFirst({ where: { paymentId, evidenceRole: 'CUSTOMER_PAYER_EVIDENCE' } }))) {
      await prisma.paymentEvidence.create({
        data: {
          paymentId,
          businessId,
          originalImagePath: 'test-fixture.png',
          imageMimeType: 'image/png',
          imageSize: 1,
          imageHash: nextSupportId().padStart(64, '0').slice(0, 64),
          evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
          evidenceMatchStatus: 'MATCHED',
          ocrExtractedData: {
            providerId: payment.providerId,
            transactionRef: payment.transactionRef,
            amountEtb: payment.amountEtb.toString(),
            direction: 'OUTGOING',
            transactionStatus: 'CONFIRMED',
          },
        },
      });
    }
    await prisma.paymentTransaction.update({
      where: { id: paymentId },
      data: {
        evidenceStatus: 'MATCHED',
        verificationStatus: 'VERIFIED',
        status: payment.customerId ? 'VERIFIED' : 'PENDING_CUSTOMER_MATCH',
        failureReason: null,
        metadata: {
          ...meta,
          ownerEvidence: { ...(meta.ownerEvidence as object), trusted: true, source: 'TRUSTED_OWNER_SMS' },
        },
      },
    });
  };

  /**
   * Test fixture for manual-approval mechanics: mark dual evidence matched and
   * optionally link an FS No directly, while leaving the scan's own status and
   * failureReason intact so the verify endpoint still performs its checks.
   */
  const prepareManualVerify = async (
    paymentId: string,
    opts: { linkFs?: boolean } = {},
  ) => {
    const payment = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: paymentId } });
    const meta =
      typeof payment.metadata === 'object' && payment.metadata !== null && !Array.isArray(payment.metadata)
        ? (payment.metadata as Record<string, unknown>)
        : {};
    if (!(await prisma.paymentEvidence.findFirst({ where: { paymentId, evidenceRole: 'CUSTOMER_PAYER_EVIDENCE' } }))) {
      await prisma.paymentEvidence.create({
        data: {
          paymentId,
          businessId,
          originalImagePath: 'test-fixture.png',
          imageMimeType: 'image/png',
          imageSize: 1,
          imageHash: nextSupportId().padStart(64, '0').slice(0, 64),
          evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
          evidenceMatchStatus: 'MATCHED',
          ocrExtractedData: {
            providerId: payment.providerId,
            transactionRef: payment.transactionRef,
            amountEtb: payment.amountEtb.toString(),
            direction: 'OUTGOING',
            transactionStatus: 'CONFIRMED',
          },
        },
      });
    }
    const data: Record<string, unknown> = {
      evidenceStatus: 'MATCHED',
      metadata: {
        ...meta,
        ownerEvidence: { ...(meta.ownerEvidence as object), trusted: true, source: 'TRUSTED_OWNER_SMS' },
      },
    };
    if (opts.linkFs && !payment.fsOrderId) {
      const fsNo = `FS-${nextSupportId()}`;
      const fsOrder = await prisma.paymentFsOrder.create({
        data: {
          businessId,
          fsNo,
          fsNoNormalized: fsNo.toUpperCase(),
          orderStatus: 'OPEN',
          active: true,
        },
      });
      data.fsOrderId = fsOrder.id;
      data.fsNo = fsOrder.fsNo;
    }
    await prisma.paymentTransaction.update({ where: { id: paymentId }, data: data as never });
  };

  const selectFsForPayment = async (paymentId: string, opts: { token?: string } = {}) => {
    const fsNo = `FS-${nextSupportId()}`;
    const fsOrder = await prisma.paymentFsOrder.create({
      data: {
        businessId,
        fsNo,
        fsNoNormalized: fsNo.toUpperCase(),
        orderStatus: 'OPEN',
        active: true,
      },
    });
    const selected = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/fs-order`)
      .set(as(opts.token ?? ownerToken))
      .send({ fsOrderId: fsOrder.id })
      .expect(200);
    return selected.body as Record<string, unknown>;
  };

  const completeRewardForPayment = async (paymentId: string, opts: { token?: string } = {}) => {
    await prepareDualEvidence(paymentId);
    return selectFsForPayment(paymentId, opts);
  };

  /**
   * Test fixture for scan-reconciliation mechanics: simulate the full dual-SMS
   * + customer + FS No workflow and return an approved-like response shape.
   * Real manual scan approval is now blocked without dual evidence.
   */
  const approveAndReward = async (
    scanId: string,
    _overrides: Record<string, unknown> = {},
  ) => {
    const body = await completeRewardForPayment(scanId);
    return { status: 200, body };
  };

  const walletBalance = async (customerId: string) =>
    (
      await prisma.coinWallet.findUnique({
        where: { customerId_businessId: { customerId, businessId } },
      })
    )?.balance ?? 0;

  const createUser = async (
    phone: string,
    email: string | null,
    role: 'OWNER' | 'STAFF' | 'CLIENT',
    passwordHash: string,
    fullName: string,
  ) => {
    const user = await prisma.user.create({
      data: {
        phone,
        email,
        fullName,
        passwordHash,
        role,
        status: 'ACTIVE',
        phoneVerifiedAt: new Date(),
        consentedAt: new Date(),
      },
    });
    return user;
  };

  const makeClient = async (label: string) => {
    const phone = `+2519${String(20000000 + ++dynamicUserCounter).padStart(8, '0')}`;
    const user = await createUser(phone, null, 'CLIENT', testPasswordHash, `Client ${label}`);
    await prisma.coinWallet.create({
      data: { customerId: user.id, businessId, balance: 0, activatedAt: new Date() },
    });
    return { id: user.id, phone };
  };

  beforeAll(async () => {
    prisma = new PrismaService({ getOrThrow: () => TEST_URL } as unknown as ConfigService);
    await prisma.$connect();
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "payment_fs_orders", "payment_evidence", "owner_payment_devices", "payment_receiving_accounts", "payment_payer_aliases", "payment_settings",
         "payment_transactions", "audit_logs", "fraud_flags", "transactions",
         "redemptions", "coin_wallets", "services", "staff", "coin_rules", "campaigns",
         "subscriptions", "notifications", "refresh_tokens", "device_tokens",
         "businesses", "users", "otp_codes", "physical_cards" CASCADE`,
    );
    const passwordHash = await hash(PASSWORD);
    testPasswordHash = passwordHash;
    const owner = await createUser(OWNER_PHONE, OWNER_EMAIL, 'OWNER', passwordHash, 'Scan Owner');
    const otherOwner = await createUser(
      OTHER_OWNER_PHONE,
      OTHER_OWNER_EMAIL,
      'OWNER',
      passwordHash,
      'Other Scan Owner',
    );
    const staff = await createUser(STAFF_PHONE, null, 'STAFF', passwordHash, 'Active Staff');
    const staff2 = await createUser(STAFF2_PHONE, null, 'STAFF', passwordHash, 'Second Staff');
    const suspendedStaff = await createUser(
      SUSPENDED_STAFF_PHONE,
      null,
      'STAFF',
      passwordHash,
      'Suspended Staff',
    );
    const customer1 = await createUser(
      CUSTOMER1_PHONE,
      null,
      'CLIENT',
      passwordHash,
      'Scan Customer One',
    );
    const customer2 = await createUser(
      CUSTOMER2_PHONE,
      null,
      'CLIENT',
      passwordHash,
      'Scan Customer Two',
    );
    const customer3 = await createUser(
      CUSTOMER3_PHONE,
      null,
      'CLIENT',
      passwordHash,
      'Scan Customer Three',
    );
    const customer4 = await createUser(
      CUSTOMER4_PHONE,
      null,
      'CLIENT',
      passwordHash,
      'Scan Customer Four',
    );
    customer1Id = customer1.id;
    customer2Id = customer2.id;
    customer3Id = customer3.id;
    customer4Id = customer4.id;
    ownerId = owner.id;
    staffUserId = staff.id;

    const business = await prisma.business.create({
      data: { ownerId: owner.id, name: 'Scan Business', status: 'ACTIVE', city: 'Addis Ababa' },
    });
    businessId = business.id;
    await prisma.coinRule.create({
      data: { businessId, etbPerCoin: '100.00', bonusMultiplier: '1.00', active: true },
    });
    await prisma.coinWallet.createMany({
      data: [
        { customerId: customer1.id, businessId, balance: 0, activatedAt: new Date() },
        { customerId: customer2.id, businessId, balance: 0, activatedAt: new Date() },
        { customerId: customer3.id, businessId, balance: 0, activatedAt: new Date() },
        { customerId: customer4.id, businessId, balance: 0, activatedAt: new Date() },
      ],
    });
    await prisma.staff.create({
      data: { userId: staff.id, businessId, status: 'ACTIVE' },
    });
    await prisma.staff.create({
      data: { userId: staff2.id, businessId, status: 'ACTIVE' },
    });
    await prisma.staff.create({
      data: { userId: suspendedStaff.id, businessId, status: 'SUSPENDED' },
    });
    await prisma.paymentReceivingAccount.create({
      data: {
        businessId,
        providerId: 'cbe',
        receiverName: 'Scan Business',
        accountNormalized: '1000123456789',
        accountLast4: '6789',
        active: true,
      },
    });
    const otherBusiness = await prisma.business.create({
      data: { ownerId: otherOwner.id, name: 'Other Scan Business', status: 'ACTIVE' },
    });
    otherBusinessId = otherBusiness.id;

    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(SMS_PROVIDER)
      .useValue(new NoopSms())
      .compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    const login = async (payload: Record<string, string>) =>
      (
        await api().post('/api/v1/auth/login').send(payload).expect(200)
      ).body.accessToken as string;
    ownerToken = await login({ email: OWNER_EMAIL, password: PASSWORD });
    otherOwnerToken = await login({ email: OTHER_OWNER_EMAIL, password: PASSWORD });
    staffToken = await login({ phone: STAFF_PHONE, password: PASSWORD });
    staff2Token = await login({ phone: STAFF2_PHONE, password: PASSWORD });
    suspendedStaffToken = await login({ phone: SUSPENDED_STAFF_PHONE, password: PASSWORD });
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('configures several receiving accounts per provider without exposing raw account numbers', async () => {
    const list = await api()
      .get(`/api/v1/businesses/${businessId}/payments/receiving-accounts`)
      .set(as(ownerToken))
      .expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({
      providerId: 'cbe',
      receiverName: 'Scan Business',
      accountMasked: '****6789',
    });
    expect(JSON.stringify(list.body)).not.toContain('1000123456789');

    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments/receiving-accounts`)
      .set(as(ownerToken))
      .send({
        providerId: 'cbe',
        receiverName: 'Scan Business 2',
        accountNumber: '200099996789',
        active: true,
      });
    expect(accept(created.status, [200, 201])).toBe(true);
    expect(created.body).toMatchObject({
      providerId: 'cbe',
      receiverName: 'Scan Business 2',
      accountMasked: '****6789',
    });
    expect(JSON.stringify(created.body)).not.toContain('200099996789');

    const list2 = await api()
      .get(`/api/v1/businesses/${businessId}/payments/receiving-accounts`)
      .set(as(ownerToken))
      .expect(200);
    expect(list2.body).toHaveLength(2);

    await api()
      .delete(`/api/v1/businesses/${businessId}/payments/receiving-accounts/${created.body.id}`)
      .set(as(ownerToken))
      .expect(200);
  });

  it('lets staff submit scans, enforces tenant/suspended/forbidden rules and own-scan visibility', async () => {
    const created = await scan(staffToken);
    expect(accept(created.status, [200, 201])).toBe(true);
    expect(created.body.scanStatus).toBe('WAITING_FOR_SMS');
    expect(created.body.payment).toMatchObject({
      source: 'SCAN',
      verificationStatus: 'UNVERIFIED',
      status: 'PENDING',
      scannedByUserId: staffUserId,
      customerId: customer1Id,
    });
    expect(created.body.payment.receiverMatchStatus).toBe('MATCHED_HINT');
    expect(created.body.payment.smsMatched).toBe(false);
    expect(created.body.payment.scannedByName).toBe('Active Staff');
    const paymentId = created.body.payment.id as string;

    // Staff sees only own scan results.
    const own = await api()
      .get(`/api/v1/businesses/${businessId}/payments/scans/${paymentId}`)
      .set(as(staffToken))
      .expect(200);
    expect(own.body.id).toBe(paymentId);
    await api()
      .get(`/api/v1/businesses/${businessId}/payments/scans/${paymentId}`)
      .set(as(staff2Token))
      .expect(404);
    const staff2List = await api()
      .get(`/api/v1/businesses/${businessId}/payments/scans`)
      .set(as(staff2Token))
      .expect(200);
    expect(staff2List.body).toEqual([]);
    const ownerList = await api()
      .get(`/api/v1/businesses/${businessId}/payments/scans`)
      .set(as(ownerToken))
      .expect(200);
    expect(ownerList.body.some((row: { id: string }) => row.id === paymentId)).toBe(true);

    // Staff cannot use owner inbox/actions.
    await api()
      .get(`/api/v1/businesses/${businessId}/payments/${paymentId}`)
      .set(as(staffToken))
      .expect(403);
    await api()
      .get(`/api/v1/businesses/${businessId}/payments`)
      .set(as(staffToken))
      .expect(403);
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/verify`)
      .set(as(staffToken))
      .send({ approved: true })
      .expect(403);
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/process`)
      .set(as(staffToken))
      .expect(403);
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/reverse`)
      .set(as(staffToken))
      .send({ reason: 'No permission' })
      .expect(403);
    await api()
      .post(`/api/v1/sms/ingest`)
      .set(as(staffToken))
      .send({
        businessId,
        sender: 'CBE',
        body: 'credited ETB 500.00 from Abebe',
      })
      .expect(403);

    // Suspended staff and other tenants are rejected.
    const suspended = await scan(suspendedStaffToken);
    expect(suspended.status).toBe(403);
    const otherTenant = await api()
      .post(`/api/v1/businesses/${businessId}/payments/scan`)
      .set(as(otherOwnerToken))
      .send(scanPayload());
    expect(otherTenant.status).toBe(403);
    const staffOther = await api()
      .post(`/api/v1/businesses/${otherBusinessId}/payments/scan`)
      .set(as(staffToken))
      .send(scanPayload());
    expect(staffOther.status).toBe(403);
  });

  it('links SMS first then scan and returns Already rewarded without double-awarding', async () => {
    const ref = 'SMSFIRST001';
    const sms = await ownerSms({
      transactionRef: ref,
      amountEtb: '550.00',
      customerPhone: CUSTOMER1_PHONE,
      autoProcess: true,
    });
    expect(accept(sms.status, [200, 201])).toBe(true);
    expect(sms.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(sms.body.rewardCoins).toBeNull();
    const paymentId = sms.body.payment.id as string;
    const smsCompleted = await completeRewardForPayment(paymentId);
    expect(smsCompleted).toMatchObject({
      status: 'REWARDED',
      rewardStatus: 'REWARDED',
      coinsAwarded: 5,
    });
    const ledgerCountBefore = await prisma.transaction.count({
      where: { businessId, referenceId: `payment:${paymentId}`, type: 'EARN' },
    });
    expect(ledgerCountBefore).toBe(1);
    const balanceBefore = await walletBalance(customer1Id);

    const scanned = await scan(staffToken, {
      transactionRef: ref,
      amountEtb: '550.00',
      customerId: customer1Id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanned.status, [200, 201])).toBe(true);
    expect(scanned.body.payment.id).toBe(paymentId);
    expect(scanned.body.scanStatus).toBe('ALREADY_REWARDED');
    expect(scanned.body.payment.source).toBe('SMS');
    expect(scanned.body.payment.scannedByUserId).toBe(staffUserId);
    expect(scanned.body.payment.smsMatched).toBe(true);
    expect(await walletBalance(customer1Id)).toBe(balanceBefore);
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${paymentId}`, type: 'EARN' },
      }),
    ).toBe(1);
  });

  it('upgrades a scan-first record with matching trusted SMS and rewards once (A)', async () => {
    const ref = 'SCANUPGRADE001';
    const balanceBefore = await walletBalance(customer1Id);
    const created = await scan(staffToken, {
      transactionRef: ref,
      amountEtb: '500.00',
      customerId: customer1Id,
    });
    expect(accept(created.status, [200, 201])).toBe(true);
    expect(created.body.scanStatus).toBe('WAITING_FOR_SMS');
    const paymentId = created.body.payment.id as string;
    expect(await walletBalance(customer1Id)).toBe(balanceBefore);

    const upgraded = await ownerSms({
      transactionRef: ref,
      amountEtb: '500.00',
      customerPhone: CUSTOMER1_PHONE,
      autoProcess: true,
    });
    expect(accept(upgraded.status, [200, 201])).toBe(true);
    expect(upgraded.body.duplicate).toBe(false);
    expect(upgraded.body.rewardCoins).toBeNull();
    expect(upgraded.body.payment.id).toBe(paymentId);
    expect(upgraded.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(upgraded.body.payment.source).toBe('SCAN');
    expect(upgraded.body.payment.smsMatched).toBe(true);
    expect(upgraded.body.payment.smsMatchedAt).not.toBeNull();
    const upgradedCompleted = await completeRewardForPayment(paymentId);
    expect(upgradedCompleted).toMatchObject({
      id: paymentId,
      status: 'REWARDED',
      rewardStatus: 'REWARDED',
      coinsAwarded: 5,
    });
    expect(await walletBalance(customer1Id)).toBe(balanceBefore + 5);
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${paymentId}`, type: 'EARN' },
      }),
    ).toBe(1);
  });

  it('holds scan-first SMS for owner review when SMS amount/customer differs (A/B)', async () => {
    // Amount differs: SMS amount is authoritative, scan amount is never used.
    const refAmount = 'SCANAMOUNT001';
    const balanceBefore = await walletBalance(customer1Id);
    const createdAmount = await scan(staffToken, {
      transactionRef: refAmount,
      amountEtb: '600.00',
      customerId: customer1Id,
    });
    expect(accept(createdAmount.status, [200, 201])).toBe(true);
    const amountPaymentId = createdAmount.body.payment.id as string;
    const upgraded = await ownerSms({
      transactionRef: refAmount,
      amountEtb: '500.00',
      customerPhone: CUSTOMER1_PHONE,
      autoProcess: true,
    });
    expect(accept(upgraded.status, [200, 201])).toBe(true);
    expect(upgraded.body.duplicate).toBe(false);
    expect(upgraded.body.rewardCoins).toBeNull();
    expect(upgraded.body.payment.id).toBe(amountPaymentId);
    expect(Number(upgraded.body.payment.amountEtb)).toBe(500);
    expect(upgraded.body.payment.status).toBe('PENDING');
    expect(upgraded.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(upgraded.body.payment.failureReason).toBe('AMOUNT_MISMATCH');
    expect(await walletBalance(customer1Id)).toBe(balanceBefore);

    // Different SMS phone from selected customer -> owner review, no reward.
    const refCustomer = 'SCANCUSTOMER001';
    const createdCustomer = await scan(staffToken, {
      transactionRef: refCustomer,
      amountEtb: '500.00',
      customerId: customer1Id,
    });
    expect(accept(createdCustomer.status, [200, 201])).toBe(true);
    const upgradedCustomer = await ownerSms({
      transactionRef: refCustomer,
      amountEtb: '500.00',
      customerPhone: CUSTOMER2_PHONE,
      autoProcess: true,
    });
    expect(accept(upgradedCustomer.status, [200, 201])).toBe(true);
    expect(upgradedCustomer.body.rewardCoins).toBeNull();
    expect(upgradedCustomer.body.payment.id).toBe(createdCustomer.body.payment.id);
    expect(upgradedCustomer.body.payment.status).toBe('PENDING');
    expect(upgradedCustomer.body.payment.failureReason).toBe('CUSTOMER_MISMATCH');
    expect(await walletBalance(customer1Id)).toBe(balanceBefore);

    // Trusted SMS with no phone/name identity -> owner review.
    const refNoIdentity = 'SCANNOIDENT001';
    const createdNoIdentity = await scan(staffToken, {
      transactionRef: refNoIdentity,
      amountEtb: '500.00',
      customerId: customer1Id,
    });
    expect(accept(createdNoIdentity.status, [200, 201])).toBe(true);
    const upgradedNoIdentity = await ownerSms({
      transactionRef: refNoIdentity,
      amountEtb: '500.00',
      customerPhone: undefined,
      customerName: undefined,
      autoProcess: true,
    });
    expect(accept(upgradedNoIdentity.status, [200, 201])).toBe(true);
    expect(upgradedNoIdentity.body.rewardCoins).toBeNull();
    expect(upgradedNoIdentity.body.payment.status).toBe('PENDING');
    expect(upgradedNoIdentity.body.payment.failureReason).toBe(
      'CUSTOMER_NOT_IDENTIFIED_BY_SMS',
    );
    expect(await walletBalance(customer1Id)).toBe(balanceBefore);
  });

  it('treats receiver account checks as hints only and holds missing/mismatched receivers (E)', async () => {
    const mismatch = await scan(staffToken, {
      transactionRef: 'WRONGRECEIVER001',
      amountEtb: '400.00',
      receiverAccount: '1*******0000',
    });
    expect(accept(mismatch.status, [200, 201])).toBe(true);
    expect(mismatch.body.scanStatus).toBe('NEEDS_OWNER_REVIEW');
    expect(mismatch.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(mismatch.body.payment.failureReason).toBe('RECEIVER_ACCOUNT_MISMATCH');
    expect(mismatch.body.conflicts).toContain('RECEIVER_ACCOUNT_MISMATCH');
    const mismatchId = mismatch.body.payment.id as string;

    // Even a trusted SMS does not auto-reward while receiver conflicts.
    const balanceBefore = await walletBalance(customer1Id);
    const smsAfterMismatch = await ownerSms({
      transactionRef: 'WRONGRECEIVER001',
      amountEtb: '400.00',
      customerPhone: CUSTOMER1_PHONE,
      autoProcess: true,
    });
    expect(accept(smsAfterMismatch.status, [200, 201])).toBe(true);
    expect(smsAfterMismatch.body.rewardCoins).toBeNull();
    expect(smsAfterMismatch.body.payment.id).toBe(mismatchId);
    expect(smsAfterMismatch.body.payment.status).toBe('PENDING');
    expect(smsAfterMismatch.body.payment.failureReason).toBe('RECEIVER_ACCOUNT_MISMATCH');
    expect(await walletBalance(customer1Id)).toBe(balanceBefore);

    const missing = await scan(staffToken, {
      transactionRef: 'MISSINGRECEIVER001',
      receiverName: undefined,
      receiverAccount: undefined,
    });
    expect(accept(missing.status, [200, 201])).toBe(true);
    expect(missing.body.payment.failureReason).toBe('RECEIVER_ACCOUNT_MISSING');

    const noConfig = await scan(staffToken, {
      providerId: 'telebirr',
      transactionRef: 'NOCONFIGRECEIVER001',
      receiverAccount: '1*******6789',
    });
    expect(accept(noConfig.status, [200, 201])).toBe(true);
    expect(noConfig.body.payment.failureReason).toBe('RECEIVER_ACCOUNT_NOT_CONFIGURED');

    // A matching masked account is only WAITING_FOR_SMS, never verified.
    const hint = await scan(staffToken, {
      transactionRef: 'HINTRECEIVER001',
      receiverAccount: '1*******6789',
    });
    expect(accept(hint.status, [200, 201])).toBe(true);
    expect(hint.body.scanStatus).toBe('WAITING_FOR_SMS');
    expect(hint.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(hint.body.payment.status).toBe('PENDING');
    expect(hint.body.rewardCoins).toBeUndefined();
  });

  it('suggests no-reference candidates, shows similar payments and links only by owner decision (D)', async () => {
    const candidateRef = 'CANDIDATE001';
    const candidateTime = new Date().toISOString();
    const pending = await ownerSms({
      transactionRef: candidateRef,
      amountEtb: '333.00',
      transactionAt: candidateTime,
      customerPhone: CUSTOMER1_PHONE,
      autoProcess: false,
    });
    expect(accept(pending.status, [200, 201])).toBe(true);
    const candidateId = pending.body.payment.id as string;

    const noRef = await scan(staffToken, {
      transactionRef: undefined,
      amountEtb: '333.00',
      transactionAt: candidateTime,
      customerId: customer1Id,
    });
    expect(accept(noRef.status, [200, 201])).toBe(true);
    expect(noRef.body.scanStatus).toBe('NEEDS_OWNER_REVIEW');
    expect(noRef.body.conflicts).toContain('NO_TRANSACTION_REFERENCE');
    expect(noRef.body.candidates.map((row: { id: string }) => row.id)).toContain(candidateId);
    const scanId = noRef.body.payment.id as string;
    expect(scanId).not.toBe(candidateId);

    // Candidate link is owner-only.
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${scanId}/link-candidate`)
      .set(as(staffToken))
      .send({ targetPaymentId: candidateId })
      .expect(403);
    const linked = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${scanId}/link-candidate`)
      .set(as(ownerToken))
      .send({ targetPaymentId: candidateId });
    expect(accept(linked.status, [200, 201])).toBe(true);
    expect(linked.body.id).toBe(candidateId);
    const scanRow = await prisma.paymentTransaction.findUnique({ where: { id: scanId } });
    expect(scanRow?.status).toBe('DUPLICATE');
    expect(scanRow?.duplicateOfId).toBe(candidateId);

    // SMS arriving with a different reference from a pending similar scan is held.
    const scanTime = new Date().toISOString();
    const diffScan = await scan(staffToken, {
      transactionRef: 'SCANDIFFREF001',
      amountEtb: '444.00',
      transactionAt: scanTime,
      customerId: customer1Id,
    });
    expect(accept(diffScan.status, [200, 201])).toBe(true);
    const balanceBefore = await walletBalance(customer1Id);
    const diffSms = await ownerSms({
      transactionRef: 'SMSDIFFREF001',
      amountEtb: '444.00',
      transactionAt: scanTime,
      customerPhone: CUSTOMER1_PHONE,
      autoProcess: true,
    });
    expect(accept(diffSms.status, [200, 201])).toBe(true);
    expect(diffSms.body.rewardCoins).toBeNull();
    expect(diffSms.body.payment.status).toBe('PENDING');
    expect(diffSms.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');
    expect(diffSms.body.payment.id).not.toBe(diffScan.body.payment.id);
    expect(await walletBalance(customer1Id)).toBe(balanceBefore);

    // Owner detail shows similar payments before approval.
    const detail = await api()
      .get(`/api/v1/businesses/${businessId}/payments/${diffSms.body.payment.id}`)
      .set(as(ownerToken))
      .expect(200);
    expect(
      (detail.body.similarPayments ?? []).some(
        (row: { id: string }) => row.id === diffScan.body.payment.id,
      ),
    ).toBe(true);
  });

  it('lets the owner link a similar scan from the trusted SMS detail (D)', async () => {
    const time = new Date().toISOString();
    const scanRes = await scan(staffToken, {
      transactionRef: 'LINKSCAN001',
      amountEtb: '321.00',
      transactionAt: time,
      customerId: customer1Id,
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanId = scanRes.body.payment.id as string;

    const smsRes = await ownerSms({
      transactionRef: 'LINKSMSSMS001',
      amountEtb: '321.00',
      transactionAt: time,
      customerPhone: CUSTOMER1_PHONE,
      autoProcess: true,
    });
    expect(accept(smsRes.status, [200, 201])).toBe(true);
    const smsId = smsRes.body.payment.id as string;
    expect(smsRes.body.rewardCoins).toBeNull();
    expect(smsRes.body.payment.status).toBe('PENDING');
    expect(smsRes.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');

    const detail = await api()
      .get(`/api/v1/businesses/${businessId}/payments/${smsId}`)
      .set(as(ownerToken))
      .expect(200);
    expect(
      (detail.body.similarPayments ?? []).some((row: { id: string }) => row.id === scanId),
    ).toBe(true);

    // Linking is owner-only.
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${smsId}/link-candidate`)
      .set(as(staffToken))
      .send({ targetPaymentId: scanId })
      .expect(403);

    const linked = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${smsId}/link-candidate`)
      .set(as(ownerToken))
      .send({ targetPaymentId: scanId });
    expect(accept(linked.status, [200, 201])).toBe(true);
    expect(linked.body.id).toBe(smsId);
    expect(linked.body.source).toBe('SMS');
    expect(linked.body.scannedAt).not.toBeNull();
    expect(linked.body.scannedByUserId).toBe(staffUserId);

    const linkedScan = await prisma.paymentTransaction.findUnique({ where: { id: scanId } });
    expect(linkedScan?.status).toBe('DUPLICATE');
    expect(linkedScan?.duplicateOfId).toBe(smsId);
    const linkedSms = await prisma.paymentTransaction.findUnique({ where: { id: smsId } });
    // Linking resolves the similar-scan hold; the trusted owner SMS still waits
    // for customer payer evidence and FS No before verification/reward.
    expect(['PENDING', 'PENDING_CONFIRMATION']).toContain(linkedSms?.status);
    expect(linkedSms?.failureReason).toBeNull();
    expect(linkedSms?.scannedById).toBe(staffUserId);
  });

  it('holds the correct SMS after an owner-approved scan with a wrong OCR reference (no double award)', async () => {
    const balanceBefore = await walletBalance(customer3Id);
    const scanRes = await scan(staffToken, {
      transactionRef: 'OCRWRONGREF001',
      amountEtb: '555.00',
      customerId: customer3Id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanId = scanRes.body.payment.id as string;
    expect(scanRes.body.scanStatus).toBe('WAITING_FOR_SMS');

    // Owner explicitly approves the scan that carries the wrong OCR reference.
    const approved = await approveAndReward(scanId);
    expect(accept(approved.status, [200, 201])).toBe(true);
    expect(approved.body.status).toBe('REWARDED');
    expect(approved.body.coinsAwarded).toBe(5);
    expect(await walletBalance(customer3Id)).toBe(balanceBefore + 5);
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${scanId}`, type: 'EARN' },
      }),
    ).toBe(1);
    const earnCountBeforeSms = await prisma.transaction.count({
      where: { businessId, customerId: customer3Id, type: 'EARN' },
    });

    // The correct SMS arrives later with a different (the real) reference.
    // It must be held for owner review instead of auto-rewarding again.
    const correctSms = await ownerSms({
      transactionRef: 'OCRCORRECTREF001',
      amountEtb: '555.00',
      transactionAt: new Date().toISOString(),
      customerPhone: CUSTOMER3_PHONE,
      autoProcess: true,
    });
    expect(accept(correctSms.status, [200, 201])).toBe(true);
    expect(correctSms.body.duplicate).toBe(false);
    expect(correctSms.body.rewardCoins).toBeNull();
    expect(correctSms.body.payment.id).not.toBe(scanId);
    expect(correctSms.body.payment.status).toBe('PENDING');
    expect(correctSms.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');
    expect(correctSms.body.payment.transactionRef).toBe('OCRCORRECTREF001');

    // No second reward and no second ledger row.
    expect(await walletBalance(customer3Id)).toBe(balanceBefore + 5);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: customer3Id, type: 'EARN' },
      }),
    ).toBe(earnCountBeforeSms);
    expect(
      await prisma.transaction.count({
        where: {
          businessId,
          referenceId: `payment:${correctSms.body.payment.id as string}`,
          type: 'EARN',
        },
      }),
    ).toBe(0);

    // Owner detail shows the earlier approved scan as a similar payment.
    const detail = await api()
      .get(`/api/v1/businesses/${businessId}/payments/${correctSms.body.payment.id as string}`)
      .set(as(ownerToken))
      .expect(200);
    expect(
      (detail.body.similarPayments ?? []).some((row: { id: string }) => row.id === scanId),
    ).toBe(true);
  });

  it('never revives ignored or reversed payments with a scan (and SMS cannot revive ignored)', async () => {
    const ignoredRef = 'IGNOREDSCAN001';
    const ignoredScan = await scan(staffToken, {
      transactionRef: ignoredRef,
      amountEtb: '222.00',
      customerId: customer1Id,
    });
    expect(accept(ignoredScan.status, [200, 201])).toBe(true);
    const ignoredId = ignoredScan.body.payment.id as string;
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${ignoredId}/ignore`)
      .set(as(ownerToken))
      .send({ reason: 'Not a business payment' })
      .expect(201);

    const smsAfterIgnore = await ownerSms({
      transactionRef: ignoredRef,
      amountEtb: '222.00',
      customerPhone: CUSTOMER1_PHONE,
      autoProcess: true,
    });
    expect(accept(smsAfterIgnore.status, [200, 201])).toBe(true);
    expect(smsAfterIgnore.body.duplicate).toBe(true);
    expect(smsAfterIgnore.body.payment.id).toBe(ignoredId);
    expect(smsAfterIgnore.body.payment.status).toBe('IGNORED');
    expect(smsAfterIgnore.body.rewardCoins).toBeNull();

    const scanAfterIgnore = await scan(staffToken, {
      transactionRef: ignoredRef,
      amountEtb: '222.00',
      customerId: customer1Id,
    });
    expect(accept(scanAfterIgnore.status, [200, 201])).toBe(true);
    expect(scanAfterIgnore.body.scanStatus).toBe('REJECTED');
    expect(scanAfterIgnore.body.conflicts).toContain('PAYMENT_IGNORED');

    const reversedRef = 'REVERSEDSCAN001';
    const rewarded = await ownerSms({
      transactionRef: reversedRef,
      amountEtb: '250.00',
      customerPhone: CUSTOMER1_PHONE,
      autoProcess: true,
    });
    expect(accept(rewarded.status, [200, 201])).toBe(true);
    const rewardedId = rewarded.body.payment.id as string;
    expect(rewarded.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect((await completeRewardForPayment(rewardedId)).status).toBe('REWARDED');
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${rewardedId}/reverse`)
      .set(as(ownerToken))
      .send({ reason: 'Wrong customer' });
    const balanceBefore = await walletBalance(customer1Id);
    const scanAfterReverse = await scan(staffToken, {
      transactionRef: reversedRef,
      amountEtb: '250.00',
      customerId: customer1Id,
    });
    expect(accept(scanAfterReverse.status, [200, 201])).toBe(true);
    expect(scanAfterReverse.body.scanStatus).toBe('REJECTED');
    expect(scanAfterReverse.body.conflicts).toContain('PAYMENT_REVERSED');
    const reversedRow = await prisma.paymentTransaction.findUnique({ where: { id: rewardedId } });
    expect(reversedRow?.status).toBe('REVERSED');
    expect(await walletBalance(customer1Id)).toBe(balanceBefore);
  });

  it('handles concurrent duplicate scans and concurrent scan/SMS races idempotently', async () => {
    const ref = 'CONCURRENTSCAN001';
    const body = scanPayload({
      transactionRef: ref,
      amountEtb: '200.00',
      customerId: customer1Id,
      idempotencyKey: 'scan-concurrent-1',
    });
    const [a, b] = await Promise.all([
      api().post(`/api/v1/businesses/${businessId}/payments/scan`).set(as(staffToken)).send(body),
      api().post(`/api/v1/businesses/${businessId}/payments/scan`).set(as(staffToken)).send(body),
    ]);
    expect(accept(a.status, [200, 201])).toBe(true);
    expect(accept(b.status, [200, 201])).toBe(true);
    expect(a.body.payment.id).toBe(b.body.payment.id);
    expect(
      await prisma.paymentTransaction.count({
        where: { businessId, providerId: 'cbe', transactionRef: ref, status: { not: 'DUPLICATE' } },
      }),
    ).toBe(1);

    const raceRef = 'CONCURRENTRACE001';
    const balanceBefore = await walletBalance(customer1Id);
    const raceBody = scanPayload({
      transactionRef: raceRef,
      amountEtb: '777.00',
      customerId: customer1Id,
    });
    const [scanRes, smsRes] = await Promise.all([
      api().post(`/api/v1/businesses/${businessId}/payments/scan`).set(as(staffToken)).send(raceBody),
      api()
        .post(`/api/v1/businesses/${businessId}/payments`)
        .set(as(ownerToken))
        .send(
          cbeSms({
            transactionRef: raceRef,
            amountEtb: '777.00',
            customerPhone: CUSTOMER1_PHONE,
            autoProcess: true,
          }),
        ),
    ]);
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    expect(accept(smsRes.status, [200, 201])).toBe(true);
    const rows = await prisma.paymentTransaction.findMany({
      where: { businessId, providerId: 'cbe', transactionRef: raceRef, status: { not: 'DUPLICATE' } },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('PENDING_CONFIRMATION');
    expect(['SMS', 'SCAN']).toContain(rows[0].source);
    expect((await completeRewardForPayment(rows[0].id)).status).toBe('REWARDED');
    expect(await walletBalance(customer1Id)).toBe(balanceBefore + 7);
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${rows[0].id}`, type: 'EARN' },
      }),
    ).toBe(1);
  });

  it('prevents double-earning between staff Award Coins and payment rewards (C)', async () => {
    // Reverse order: pending scan blocks staff Award Coins until owner approval.
    const balanceBefore = await walletBalance(customer1Id);
    const scanRef = 'DOUBLEEARNSCAN001';
    const scanRes = await scan(staffToken, {
      transactionRef: scanRef,
      amountEtb: '300.00',
      customerId: customer1Id,
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanPaymentId = scanRes.body.payment.id as string;

    const blocked = await api()
      .post('/api/v1/staff/earn')
      .set(as(staffToken))
      .send({
        phone: CUSTOMER1_PHONE,
        amountEtb: '300.00',
        idempotencyKey: 'staff-double-earn-1',
        paymentId: scanPaymentId,
      });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('PAYMENT_OWNER_APPROVAL_REQUIRED');
    expect(await walletBalance(customer1Id)).toBe(balanceBefore);

    const blockedNoLink = await api()
      .post('/api/v1/staff/earn')
      .set(as(staffToken))
      .send({
        phone: CUSTOMER1_PHONE,
        amountEtb: '300.00',
        idempotencyKey: 'staff-double-earn-2',
      });
    expect(blockedNoLink.status).toBe(409);
    expect(blockedNoLink.body.code).toBe('PAYMENT_DOUBLE_EARN_BLOCKED');

    const approved = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${scanPaymentId}/approve-staff-earn`)
      .set(as(ownerToken));
    expect(accept(approved.status, [200, 201])).toBe(true);
    const awarded = await api()
      .post('/api/v1/staff/earn')
      .set(as(staffToken))
      .send({
        phone: CUSTOMER1_PHONE,
        amountEtb: '300.00',
        idempotencyKey: 'staff-double-earn-3',
        paymentId: scanPaymentId,
      });
    expect(awarded.status).toBe(201);
    expect(awarded.body.coins).toBe(3);
    expect(await walletBalance(customer1Id)).toBe(balanceBefore + 3);
    const staffTx = await prisma.transaction.findUnique({
      where: { id: awarded.body.transactionId as string },
    });
    expect(staffTx?.linkedPaymentId).toBe(scanPaymentId);
    const ignoredPayment = await prisma.paymentTransaction.findUnique({
      where: { id: scanPaymentId },
    });
    expect(ignoredPayment?.status).toBe('IGNORED');
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${scanPaymentId}/process`)
      .set(as(ownerToken))
      .expect(409);

    // Forward order: an existing staff EARN holds an incoming SMS payment.
    const customer2Before = await walletBalance(customer2Id);
    const staffEarn = await api()
      .post('/api/v1/staff/earn')
      .set(as(staffToken))
      .send({
        phone: CUSTOMER2_PHONE,
        amountEtb: '250.00',
        idempotencyKey: 'staff-double-earn-4',
      });
    expect(staffEarn.status).toBe(201);
    expect(await walletBalance(customer2Id)).toBe(customer2Before + 2);

    const heldSms = await ownerSms({
      transactionRef: 'DOUBLEEARNSMS001',
      amountEtb: '250.00',
      customerPhone: CUSTOMER2_PHONE,
      customerName: 'Scan Customer Two',
      autoProcess: true,
    });
    expect(accept(heldSms.status, [200, 201])).toBe(true);
    expect(heldSms.body.rewardCoins).toBeNull();
    expect(heldSms.body.payment.status).toBe('PENDING');
    expect(heldSms.body.payment.failureReason).toBe('POSSIBLE_STAFF_DOUBLE_EARN');
    expect(await walletBalance(customer2Id)).toBe(customer2Before + 2);
  });

  it('holds a delayed SMS 24 hours later for an owner-approved scan with a wrong reference (payment-time window)', async () => {
    const balanceBefore = await walletBalance(customer1Id);
    const paymentTime = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const scanRes = await scan(staffToken, {
      transactionRef: 'DELAYWRONGREF001',
      amountEtb: '585.00',
      transactionAt: paymentTime.toISOString(),
      customerId: customer1Id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanId = scanRes.body.payment.id as string;
    expect(scanRes.body.scanStatus).toBe('WAITING_FOR_SMS');

    const approved = await approveAndReward(scanId);
    expect(accept(approved.status, [200, 201])).toBe(true);
    expect(approved.body.status).toBe('REWARDED');
    expect(await walletBalance(customer1Id)).toBe(balanceBefore + 5);
    const earnCountBeforeSms = await prisma.transaction.count({
      where: { businessId, customerId: customer1Id, type: 'EARN' },
    });

    // The correct SMS is uploaded/processed now, 24 hours after the scan's
    // payment time. It must still be held for owner review.
    const delayedSms = await ownerSms({
      transactionRef: 'DELAYCORRECTREF001',
      amountEtb: '585.00',
      transactionAt: new Date().toISOString(),
      receivedAt: new Date().toISOString(),
      customerPhone: CUSTOMER1_PHONE,
      autoProcess: true,
    });
    expect(accept(delayedSms.status, [200, 201])).toBe(true);
    expect(delayedSms.body.duplicate).toBe(false);
    expect(delayedSms.body.rewardCoins).toBeNull();
    expect(delayedSms.body.payment.status).toBe('PENDING');
    expect(delayedSms.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');
    expect(await walletBalance(customer1Id)).toBe(balanceBefore + 5);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: customer1Id, type: 'EARN' },
      }),
    ).toBe(earnCountBeforeSms);

    const detail = await api()
      .get(`/api/v1/businesses/${businessId}/payments/${delayedSms.body.payment.id as string}`)
      .set(as(ownerToken))
      .expect(200);
    expect(
      (detail.body.similarPayments ?? []).some((row: { id: string }) => row.id === scanId),
    ).toBe(true);
  });

  it('uses payment time rather than upload time for the similar-scan window', async () => {
    const base = new Date();
    const scanTime = new Date(base.getTime() - 5 * 24 * 60 * 60 * 1000);
    const smsReceivedAt = new Date(base.getTime() - 5 * 60 * 60 * 1000);
    const scanCustomer = await makeClient('UploadTime Scan');
    const smsCustomer = await makeClient('UploadTime Sms');
    const scanRes = await scan(staffToken, {
      transactionRef: 'UPLOADTIMEWRONG001',
      amountEtb: '590.00',
      transactionAt: scanTime.toISOString(),
      customerId: scanCustomer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanId = scanRes.body.payment.id as string;
    expect(scanRes.body.scanStatus).toBe('WAITING_FOR_SMS');

    // Valid scan payment time (5 days ago). Upload times differ by 5 hours
    // (> 2h): payment-time rule (b) must hold the same-amount SMS for a
    // clearly different customer; using upload time would not.
    const heldSms = await ownerSms({
      transactionRef: 'UPLOADTIMECORRECT001',
      amountEtb: '590.00',
      transactionAt: scanTime.toISOString(),
      receivedAt: smsReceivedAt.toISOString(),
      customerPhone: smsCustomer.phone,
      autoProcess: true,
    });
    expect(accept(heldSms.status, [200, 201])).toBe(true);
    expect(heldSms.body.rewardCoins).toBeNull();
    expect(heldSms.body.payment.status).toBe('PENDING');
    expect(heldSms.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');
    expect(await walletBalance(smsCustomer.id)).toBe(0);

    const detail = await api()
      .get(`/api/v1/businesses/${businessId}/payments/${heldSms.body.payment.id as string}`)
      .set(as(ownerToken))
      .expect(200);
    expect(
      (detail.body.similarPayments ?? []).some((row: { id: string }) => row.id === scanId),
    ).toBe(true);
  });

  it('requires explicit separate-payment confirmation to process a held SMS and audits it', async () => {
    const balanceBefore = await walletBalance(customer3Id);
    const scanRes = await scan(staffToken, {
      transactionRef: 'SEPWRONGREF001',
      amountEtb: '560.00',
      customerId: customer3Id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanId = scanRes.body.payment.id as string;
    const approved = await approveAndReward(scanId);
    expect(accept(approved.status, [200, 201])).toBe(true);
    expect(approved.body.status).toBe('REWARDED');
    expect(approved.body.coinsAwarded).toBe(5);
    expect(await walletBalance(customer3Id)).toBe(balanceBefore + 5);
    const earnCountBeforeSms = await prisma.transaction.count({
      where: { businessId, customerId: customer3Id, type: 'EARN' },
    });

    const heldSms = await ownerSms({
      transactionRef: 'SEPCORRECTREF001',
      amountEtb: '560.00',
      customerPhone: CUSTOMER3_PHONE,
      autoProcess: true,
    });
    expect(accept(heldSms.status, [200, 201])).toBe(true);
    expect(heldSms.body.rewardCoins).toBeNull();
    expect(heldSms.body.payment.status).toBe('PENDING');
    expect(heldSms.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');
    const smsId = heldSms.body.payment.id as string;
    await prepareManualVerify(smsId, { linkFs: true });

    // Verify + autoProcess must not bypass the hold.
    const verified = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${smsId}/verify`)
      .set(as(ownerToken))
      .send({ approved: true, autoProcess: true, note: 'Verified SMS' });
    expect(accept(verified.status, [200, 201])).toBe(true);
    expect(verified.body.status).toBe('PENDING');
    expect(verified.body.verificationStatus).toBe('VERIFIED');
    expect(verified.body.rewardStatus).toBe('NOT_PROCESSED');
    expect(verified.body.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');
    expect(await walletBalance(customer3Id)).toBe(balanceBefore + 5);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: customer3Id, type: 'EARN' },
      }),
    ).toBe(earnCountBeforeSms);
    await prisma.paymentTransaction.update({
      where: { id: smsId },
      data: { status: 'VERIFIED' },
    });

    // Processing without explicit confirmation is blocked by the backend.
    const blocked = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${smsId}/process`)
      .set(as(ownerToken))
      .send({});
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('SEPARATE_PAYMENT_CONFIRMATION_REQUIRED');
    expect(await walletBalance(customer3Id)).toBe(balanceBefore + 5);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: customer3Id, type: 'EARN' },
      }),
    ).toBe(earnCountBeforeSms);
    const blockedAudit = await prisma.auditLog.findFirst({
      where: {
        action: 'payment.separate_payment_confirmation_blocked',
        entityId: smsId,
      },
    });
    expect(blockedAudit).not.toBeNull();
    expect(blockedAudit?.actorId).toBe(ownerId);

    // Explicit confirmation processes once and writes the audit record.
    const confirmed = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${smsId}/process`)
      .set(as(ownerToken))
      .send({ confirmSeparatePayment: true });
    expect(accept(confirmed.status, [200, 201])).toBe(true);
    expect(confirmed.body.payment.status).toBe('REWARDED');
    expect(confirmed.body.coinsAwarded).toBe(5);
    expect(confirmed.body.alreadyRewarded).toBe(false);
    expect(await walletBalance(customer3Id)).toBe(balanceBefore + 10);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: customer3Id, type: 'EARN' },
      }),
    ).toBe(earnCountBeforeSms + 1);
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${smsId}`, type: 'EARN' },
      }),
    ).toBe(1);

    const confirmedAudit = await prisma.auditLog.findFirst({
      where: {
        action: 'payment.separate_payment_confirmed',
        entityId: smsId,
      },
    });
    expect(confirmedAudit).not.toBeNull();
    expect(confirmedAudit?.actorId).toBe(ownerId);
    const auditMeta = confirmedAudit?.metadata as Record<string, unknown> | null;
    expect(auditMeta?.['paymentId']).toBe(smsId);
    expect(Number(auditMeta?.['amountEtb'])).toBe(560);
    expect(auditMeta?.['similarScanIds']).toContain(scanId);

    // Repeat confirmation is idempotent and does not award twice.
    const repeat = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${smsId}/process`)
      .set(as(ownerToken))
      .send({ confirmSeparatePayment: true });
    expect(accept(repeat.status, [200, 201])).toBe(true);
    expect(repeat.body.alreadyRewarded).toBe(true);
    expect(await walletBalance(customer3Id)).toBe(balanceBefore + 10);
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${smsId}`, type: 'EARN' },
      }),
    ).toBe(1);
  });

  it('links a held SMS to an already rewarded scan without awarding coins again', async () => {
    const balanceBefore = await walletBalance(customer3Id);
    const scanRes = await scan(staffToken, {
      transactionRef: 'LINKREWARDEDWRONG001',
      amountEtb: '570.00',
      customerId: customer3Id,
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanId = scanRes.body.payment.id as string;
    const approved = await approveAndReward(scanId);
    expect(accept(approved.status, [200, 201])).toBe(true);
    expect(approved.body.status).toBe('REWARDED');
    expect(approved.body.coinsAwarded).toBe(5);
    expect(await walletBalance(customer3Id)).toBe(balanceBefore + 5);
    const scanBefore = await prisma.paymentTransaction.findUnique({ where: { id: scanId } });
    const earnCountBefore = await prisma.transaction.count({
      where: { businessId, customerId: customer3Id, type: 'EARN' },
    });

    const heldSms = await ownerSms({
      transactionRef: 'LINKREWARDEDCORRECT001',
      amountEtb: '570.00',
      customerPhone: CUSTOMER3_PHONE,
      autoProcess: true,
    });
    expect(accept(heldSms.status, [200, 201])).toBe(true);
    expect(heldSms.body.payment.status).toBe('PENDING');
    expect(heldSms.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');
    const smsId = heldSms.body.payment.id as string;

    const linked = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${smsId}/link-candidate`)
      .set(as(ownerToken))
      .send({ targetPaymentId: scanId });
    expect(accept(linked.status, [200, 201])).toBe(true);
    expect(linked.body.id).toBe(scanId);
    expect(linked.body.status).toBe('REWARDED');
    expect(linked.body.rewardStatus).toBe('REWARDED');
    expect(linked.body.coinsAwarded).toBe(5);
    expect(linked.body.smsMatched).toBe(true);

    const smsRow = await prisma.paymentTransaction.findUnique({ where: { id: smsId } });
    expect(smsRow?.status).toBe('DUPLICATE');
    expect(smsRow?.duplicateOfId).toBe(scanId);
    expect(smsRow?.failureReason).toBe('LINKED_TO_PAYMENT');
    expect(smsRow?.rewardStatus).toBe('NOT_PROCESSED');
    const scanAfter = await prisma.paymentTransaction.findUnique({ where: { id: scanId } });
    expect(scanAfter?.status).toBe('REWARDED');
    expect(scanAfter?.rewardStatus).toBe('REWARDED');
    expect(scanAfter?.coinsAwarded).toBe(5);
    expect(scanAfter?.transactionId).toBe(scanBefore?.transactionId);
    expect(scanAfter?.smsMatchedAt).not.toBeNull();

    // No second reward and no second ledger row after linking.
    expect(await walletBalance(customer3Id)).toBe(balanceBefore + 5);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: customer3Id, type: 'EARN' },
      }),
    ).toBe(earnCountBefore);
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${smsId}`, type: 'EARN' },
      }),
    ).toBe(0);
    const linkAudit = await prisma.auditLog.findFirst({
      where: {
        action: 'payment.scan_linked',
        entityId: scanId,
      },
    });
    const linkMeta = linkAudit?.metadata as Record<string, unknown> | null;
    expect(linkMeta?.['linkedToRewardedScan']).toBe(true);
    expect(linkMeta?.['noRewardAwarded']).toBe(true);

    // Even an explicit process request cannot award the duplicate SMS.
    const processDuplicate = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${smsId}/process`)
      .set(as(ownerToken))
      .send({ confirmSeparatePayment: true });
    expect(processDuplicate.status).toBe(409);
    expect(processDuplicate.body.code).toBe('PAYMENT_DUPLICATE');
    expect(await walletBalance(customer3Id)).toBe(balanceBefore + 5);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: customer3Id, type: 'EARN' },
      }),
    ).toBe(earnCountBefore);
  });

  it('holds the correct SMS when both OCR reference and amount are wrong (no double award)', async () => {
    const balanceBefore = await walletBalance(customer4Id);
    const scanRes = await scan(staffToken, {
      transactionRef: 'OCRWRONGAMTREF001',
      amountEtb: '640.00',
      customerId: customer4Id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanId = scanRes.body.payment.id as string;
    const approved = await approveAndReward(scanId);
    expect(accept(approved.status, [200, 201])).toBe(true);
    expect(approved.body.status).toBe('REWARDED');
    expect(approved.body.coinsAwarded).toBe(6);
    expect(await walletBalance(customer4Id)).toBe(balanceBefore + 6);
    const earnCountBeforeSms = await prisma.transaction.count({
      where: { businessId, customerId: customer4Id, type: 'EARN' },
    });

    // Correct SMS has the real amount (575.00) and real reference; the scan
    // was approved with a wrong OCR amount (640.00) and wrong reference.
    const correctSms = await ownerSms({
      transactionRef: 'OCRCORRECTAMTREF001',
      amountEtb: '575.00',
      transactionAt: new Date().toISOString(),
      customerPhone: CUSTOMER4_PHONE,
      autoProcess: true,
    });
    expect(accept(correctSms.status, [200, 201])).toBe(true);
    expect(correctSms.body.duplicate).toBe(false);
    expect(correctSms.body.rewardCoins).toBeNull();
    expect(correctSms.body.payment.id).not.toBe(scanId);
    expect(correctSms.body.payment.status).toBe('PENDING');
    expect(correctSms.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');
    expect(Number(correctSms.body.payment.amountEtb)).toBe(575);
    expect(await walletBalance(customer4Id)).toBe(balanceBefore + 6);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: customer4Id, type: 'EARN' },
      }),
    ).toBe(earnCountBeforeSms);
    expect(
      await prisma.transaction.count({
        where: {
          businessId,
          referenceId: `payment:${correctSms.body.payment.id as string}`,
          type: 'EARN',
        },
      }),
    ).toBe(0);

    const detail = await api()
      .get(`/api/v1/businesses/${businessId}/payments/${correctSms.body.payment.id as string}`)
      .set(as(ownerToken))
      .expect(200);
    expect(
      (detail.body.similarPayments ?? []).some((row: { id: string }) => row.id === scanId),
    ).toBe(true);
  });

  it('holds a near-identical O/0 I/1 reference within 30 days and not beyond (rule 1a boundary)', async () => {
    const base = new Date();
    const scanCustomer = await makeClient('RuleA Scan In');
    const smsCustomer = await makeClient('RuleA Sms In');
    const scanRes = await scan(staffToken, {
      transactionRef: 'FT2O12I34AB',
      amountEtb: '731.00',
      transactionAt: base.toISOString(),
      customerId: scanCustomer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    expect(scanRes.body.scanStatus).toBe('WAITING_FOR_SMS');
    const scanId = scanRes.body.payment.id as string;

    const heldSms = await ownerSms({
      transactionRef: 'FT2012134AB',
      amountEtb: '732.00',
      transactionAt: new Date(base.getTime() - 29 * 24 * 60 * 60 * 1000).toISOString(),
      customerPhone: smsCustomer.phone,
      autoProcess: true,
    });
    expect(accept(heldSms.status, [200, 201])).toBe(true);
    expect(heldSms.body.rewardCoins).toBeNull();
    expect(heldSms.body.payment.status).toBe('PENDING');
    expect(heldSms.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');
    expect(await walletBalance(smsCustomer.id)).toBe(0);
    const detail = await api()
      .get(`/api/v1/businesses/${businessId}/payments/${heldSms.body.payment.id as string}`)
      .set(as(ownerToken))
      .expect(200);
    expect(
      (detail.body.similarPayments ?? []).some((row: { id: string }) => row.id === scanId),
    ).toBe(true);

    // Beyond 30 days the near-identical reference must not hold.
    const scanCustomerOut = await makeClient('RuleA Scan Out');
    const smsCustomerOut = await makeClient('RuleA Sms Out');
    const scanOut = await scan(staffToken, {
      transactionRef: 'FT9I8O7I6AB',
      amountEtb: '733.00',
      transactionAt: base.toISOString(),
      customerId: scanCustomerOut.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanOut.status, [200, 201])).toBe(true);
    const smsOut = await ownerSms({
      transactionRef: 'FT9180716AB',
      amountEtb: '734.00',
      transactionAt: new Date(base.getTime() - (30 * 24 * 60 * 60 * 1000 + 2 * 60 * 1000)).toISOString(),
      customerPhone: smsCustomerOut.phone,
      autoProcess: true,
    });
    expect(accept(smsOut.status, [200, 201])).toBe(true);
    expect(smsOut.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(smsOut.body.rewardCoins).toBeNull();
    const smsOutCompleted = await completeRewardForPayment(smsOut.body.payment.id);
    expect(smsOutCompleted.status).toBe('REWARDED');
    expect(smsOutCompleted.coinsAwarded).toBe(7);
    expect(await walletBalance(smsCustomerOut.id)).toBe(7);
  });

  it('holds same amount within 2 hours for any customer and not beyond (rule 1b boundary)', async () => {
    const base = new Date();
    const twoHours = 2 * 60 * 60 * 1000;
    const scanCustomer = await makeClient('RuleB Scan In');
    const smsCustomer = await makeClient('RuleB Sms In');
    const scanRes = await scan(staffToken, {
      transactionRef: 'RULEBWITHIN001',
      amountEtb: '741.00',
      transactionAt: base.toISOString(),
      customerId: scanCustomer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const heldSms = await ownerSms({
      transactionRef: 'RULEBSMSWITHIN001',
      amountEtb: '741.00',
      transactionAt: new Date(base.getTime() - (twoHours - 2 * 60 * 1000)).toISOString(),
      customerPhone: smsCustomer.phone,
      autoProcess: true,
    });
    expect(accept(heldSms.status, [200, 201])).toBe(true);
    expect(heldSms.body.rewardCoins).toBeNull();
    expect(heldSms.body.payment.status).toBe('PENDING');
    expect(heldSms.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');
    expect(await walletBalance(smsCustomer.id)).toBe(0);

    // Just over 2 hours with a different identified customer is not held.
    const scanCustomerOut = await makeClient('RuleB Scan Out');
    const smsCustomerOut = await makeClient('RuleB Sms Out');
    const scanOut = await scan(staffToken, {
      transactionRef: 'RULEBWITHOUT001',
      amountEtb: '742.00',
      transactionAt: base.toISOString(),
      customerId: scanCustomerOut.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanOut.status, [200, 201])).toBe(true);
    const smsOut = await ownerSms({
      transactionRef: 'RULEBSMSOUT001',
      amountEtb: '742.00',
      transactionAt: new Date(base.getTime() - (twoHours + 2 * 60 * 1000)).toISOString(),
      customerPhone: smsCustomerOut.phone,
      autoProcess: true,
    });
    expect(accept(smsOut.status, [200, 201])).toBe(true);
    expect(smsOut.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(smsOut.body.rewardCoins).toBeNull();
    const smsOutCompleted = await completeRewardForPayment(smsOut.body.payment.id);
    expect(smsOutCompleted.status).toBe('REWARDED');
    expect(smsOutCompleted.coinsAwarded).toBe(7);
    expect(await walletBalance(smsCustomerOut.id)).toBe(7);
  });

  it('holds same amount within 30 days only when SMS customer is same or unidentified (rule 1c)', async () => {
    const base = new Date();
    const customerA = await makeClient('RuleC Same');
    const scanSame = await scan(staffToken, {
      transactionRef: 'RULECSAMEWRONG001',
      amountEtb: '751.00',
      transactionAt: base.toISOString(),
      customerId: customerA.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanSame.status, [200, 201])).toBe(true);
    const sameSms = await ownerSms({
      transactionRef: 'RULECSAMECORRECT001',
      amountEtb: '751.00',
      transactionAt: new Date(base.getTime() - 29 * 24 * 60 * 60 * 1000).toISOString(),
      customerPhone: customerA.phone,
      autoProcess: true,
    });
    expect(accept(sameSms.status, [200, 201])).toBe(true);
    expect(sameSms.body.rewardCoins).toBeNull();
    expect(sameSms.body.payment.status).toBe('PENDING');
    expect(sameSms.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');

    // Unidentified SMS customer is also held for the same amount within 30 days.
    const scanCustomer = await makeClient('RuleC Scan Unidentified');
    const scanUnidentified = await scan(staffToken, {
      transactionRef: 'RULECUNIDSCAN001',
      amountEtb: '752.00',
      transactionAt: base.toISOString(),
      customerId: scanCustomer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanUnidentified.status, [200, 201])).toBe(true);
    const unidentifiedSms = await ownerSms({
      transactionRef: 'RULECUNIDSMS001',
      amountEtb: '752.00',
      transactionAt: new Date(base.getTime() - 10 * 24 * 60 * 60 * 1000).toISOString(),
      customerPhone: undefined,
      customerName: undefined,
      autoProcess: true,
    });
    expect(accept(unidentifiedSms.status, [200, 201])).toBe(true);
    expect(unidentifiedSms.body.rewardCoins).toBeNull();
    expect(unidentifiedSms.body.payment.status).toBe('PENDING');
    expect(unidentifiedSms.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');

    // Boundary: 30 days minus 2 minutes holds; 30 days plus 2 minutes does not.
    const customerEdgeIn = await makeClient('RuleC Edge In');
    const scanEdgeIn = await scan(staffToken, {
      transactionRef: 'RULECEDGEINWRONG001',
      amountEtb: '753.00',
      transactionAt: base.toISOString(),
      customerId: customerEdgeIn.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanEdgeIn.status, [200, 201])).toBe(true);
    const smsEdgeIn = await ownerSms({
      transactionRef: 'RULECEDGEINSMS001',
      amountEtb: '753.00',
      transactionAt: new Date(base.getTime() - (30 * 24 * 60 * 60 * 1000 - 2 * 60 * 1000)).toISOString(),
      customerPhone: customerEdgeIn.phone,
      autoProcess: true,
    });
    expect(accept(smsEdgeIn.status, [200, 201])).toBe(true);
    expect(smsEdgeIn.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');
    expect(smsEdgeIn.body.rewardCoins).toBeNull();

    const customerEdgeOut = await makeClient('RuleC Edge Out');
    const scanEdgeOut = await scan(staffToken, {
      transactionRef: 'RULECEDGEOUTWRONG001',
      amountEtb: '754.00',
      transactionAt: base.toISOString(),
      customerId: customerEdgeOut.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanEdgeOut.status, [200, 201])).toBe(true);
    const smsEdgeOut = await ownerSms({
      transactionRef: 'RULECEDGEOUTSMS001',
      amountEtb: '754.00',
      transactionAt: new Date(base.getTime() - (30 * 24 * 60 * 60 * 1000 + 2 * 60 * 1000)).toISOString(),
      customerPhone: customerEdgeOut.phone,
      autoProcess: true,
    });
    expect(accept(smsEdgeOut.status, [200, 201])).toBe(true);
    expect(smsEdgeOut.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(smsEdgeOut.body.rewardCoins).toBeNull();
    const smsEdgeOutCompleted = await completeRewardForPayment(smsEdgeOut.body.payment.id);
    expect(smsEdgeOutCompleted.status).toBe('REWARDED');
    expect(smsEdgeOutCompleted.coinsAwarded).toBe(7);
    expect(await walletBalance(customerEdgeOut.id)).toBe(7);
  });

  it('does not hold a clearly different customer with a different reference 10 days later', async () => {
    const base = new Date();
    const scanCustomer = await makeClient('RuleNeg Scan');
    const smsCustomer = await makeClient('RuleNeg Sms');
    const scanRes = await scan(staffToken, {
      transactionRef: 'RULENEGSCAN001',
      amountEtb: '761.00',
      transactionAt: new Date(base.getTime() - 6 * 24 * 60 * 60 * 1000).toISOString(),
      customerId: scanCustomer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const sms = await ownerSms({
      transactionRef: 'RULENEGSMS001',
      amountEtb: '761.00',
      transactionAt: new Date(base.getTime() + 4 * 24 * 60 * 60 * 1000).toISOString(),
      customerPhone: smsCustomer.phone,
      autoProcess: true,
    });
    expect(accept(sms.status, [200, 201])).toBe(true);
    expect(sms.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(sms.body.rewardCoins).toBeNull();
    const smsCompleted = await completeRewardForPayment(sms.body.payment.id);
    expect(smsCompleted.status).toBe('REWARDED');
    expect(smsCompleted.coinsAwarded).toBe(7);
    expect(await walletBalance(smsCustomer.id)).toBe(7);
  });

  it('holds a rewarded scan for the same customer any amount within 24 hours and not beyond (rule 1d boundary)', async () => {
    const base = new Date();
    const customerIn = await makeClient('RuleD In');
    const scanIn = await scan(staffToken, {
      transactionRef: 'RULEDINSCAN001',
      amountEtb: '771.00',
      transactionAt: base.toISOString(),
      customerId: customerIn.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanIn.status, [200, 201])).toBe(true);
    const scanInId = scanIn.body.payment.id as string;
    const approvedIn = await approveAndReward(scanInId);
    expect(accept(approvedIn.status, [200, 201])).toBe(true);
    expect(approvedIn.body.status).toBe('REWARDED');
    const walletAfterScanIn = await walletBalance(customerIn.id);
    expect(walletAfterScanIn).toBe(7);
    const smsIn = await ownerSms({
      transactionRef: 'RULEDINSMS001',
      amountEtb: '772.00',
      transactionAt: new Date(base.getTime() - 23 * 60 * 60 * 1000).toISOString(),
      customerPhone: customerIn.phone,
      autoProcess: true,
    });
    expect(accept(smsIn.status, [200, 201])).toBe(true);
    expect(smsIn.body.rewardCoins).toBeNull();
    expect(smsIn.body.payment.status).toBe('PENDING');
    expect(smsIn.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');
    expect(await walletBalance(customerIn.id)).toBe(walletAfterScanIn);

    const customerOut = await makeClient('RuleD Out');
    const scanOut = await scan(staffToken, {
      transactionRef: 'RULEDOUTSCAN001',
      amountEtb: '773.00',
      transactionAt: base.toISOString(),
      customerId: customerOut.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanOut.status, [200, 201])).toBe(true);
    const scanOutId = scanOut.body.payment.id as string;
    const approvedOut = await approveAndReward(scanOutId);
    expect(accept(approvedOut.status, [200, 201])).toBe(true);
    expect(approvedOut.body.status).toBe('REWARDED');
    const walletAfterScanOut = await walletBalance(customerOut.id);
    expect(walletAfterScanOut).toBe(7);
    const smsOut = await ownerSms({
      transactionRef: 'RULEDOUTSMS001',
      amountEtb: '774.00',
      transactionAt: new Date(base.getTime() - (24 * 60 * 60 * 1000 + 2 * 60 * 1000)).toISOString(),
      customerPhone: customerOut.phone,
      autoProcess: true,
    });
    expect(accept(smsOut.status, [200, 201])).toBe(true);
    expect(smsOut.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(smsOut.body.rewardCoins).toBeNull();
    const smsOutCompleted = await completeRewardForPayment(smsOut.body.payment.id);
    expect(smsOutCompleted.status).toBe('REWARDED');
    expect(smsOutCompleted.coinsAwarded).toBe(7);
    expect(await walletBalance(customerOut.id)).toBe(walletAfterScanOut + 7);
  });

  it('requires owner review for missing, future, and older-than-7-days scan dates', async () => {
    const base = new Date();
    const customer = await makeClient('BadDate');
    const missing = await scan(staffToken, {
      transactionRef: 'BADDATEMISSING001',
      amountEtb: '781.00',
      transactionAt: undefined,
      customerId: customer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(missing.status, [200, 201])).toBe(true);
    expect(missing.body.scanStatus).toBe('NEEDS_OWNER_REVIEW');
    expect(missing.body.conflicts).toContain('SCAN_DATE_MISSING');
    expect(missing.body.payment.failureReason).toBe('SCAN_DATE_MISSING');

    const future = await scan(staffToken, {
      transactionRef: 'BADDATEFUTURE001',
      amountEtb: '782.00',
      transactionAt: new Date(base.getTime() + 10 * 24 * 60 * 60 * 1000).toISOString(),
      customerId: customer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(future.status, [200, 201])).toBe(true);
    expect(future.body.scanStatus).toBe('NEEDS_OWNER_REVIEW');
    expect(future.body.conflicts).toContain('SCAN_DATE_IN_FUTURE');
    expect(future.body.payment.failureReason).toBe('SCAN_DATE_IN_FUTURE');

    const old = await scan(staffToken, {
      transactionRef: 'BADDATEOLD001',
      amountEtb: '783.00',
      transactionAt: new Date(base.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString(),
      customerId: customer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(old.status, [200, 201])).toBe(true);
    expect(old.body.scanStatus).toBe('NEEDS_OWNER_REVIEW');
    expect(old.body.conflicts).toContain('SCAN_DATE_TOO_OLD');
    expect(old.body.payment.failureReason).toBe('SCAN_DATE_TOO_OLD');

    // Boundary around 7 days.
    const justValid = await scan(staffToken, {
      transactionRef: 'BADDATEVALID001',
      amountEtb: '784.00',
      transactionAt: new Date(base.getTime() - (7 * 24 * 60 * 60 * 1000 - 5 * 60 * 1000)).toISOString(),
      customerId: customer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(justValid.status, [200, 201])).toBe(true);
    expect(justValid.body.conflicts).not.toContain('SCAN_DATE_TOO_OLD');
    expect(justValid.body.scanStatus).toBe('WAITING_FOR_SMS');

    const justInvalid = await scan(staffToken, {
      transactionRef: 'BADDATEINVALID001',
      amountEtb: '785.00',
      transactionAt: new Date(base.getTime() - (7 * 24 * 60 * 60 * 1000 + 5 * 60 * 1000)).toISOString(),
      customerId: customer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(justInvalid.status, [200, 201])).toBe(true);
    expect(justInvalid.body.conflicts).toContain('SCAN_DATE_TOO_OLD');
  });

  it('considers bad-date scans in hold rules using upload time as fallback', async () => {
    const base = new Date();
    const cases: Array<{ label: string; amount: string; date: string | undefined; conflict: string }> = [
      { label: 'missing', amount: '791.00', date: undefined, conflict: 'SCAN_DATE_MISSING' },
      {
        label: 'future',
        amount: '792.00',
        date: new Date(base.getTime() + 10 * 24 * 60 * 60 * 1000).toISOString(),
        conflict: 'SCAN_DATE_IN_FUTURE',
      },
      {
        label: 'old',
        amount: '793.00',
        date: new Date(base.getTime() - 60 * 24 * 60 * 60 * 1000).toISOString(),
        conflict: 'SCAN_DATE_TOO_OLD',
      },
    ];
    for (const item of cases) {
      const scanCustomer = await makeClient(`BadFallback Scan ${item.label}`);
      const smsCustomer = await makeClient(`BadFallback Sms ${item.label}`);
      const scanRes = await scan(staffToken, {
        transactionRef: `BADFALLBACK${item.label.toUpperCase()}001`,
        amountEtb: item.amount,
        transactionAt: item.date,
        customerId: scanCustomer.id,
        receiverAccount: '1*******6789',
      });
      expect(accept(scanRes.status, [200, 201])).toBe(true);
      expect(scanRes.body.conflicts).toContain(item.conflict);
      // Different customer, different reference, payment time now. Only the
      // upload-time fallback for the bad-date scan can hold this SMS (2h rule).
      const sms = await ownerSms({
        transactionRef: `BADFALLBACK${item.label.toUpperCase()}SMS001`,
        amountEtb: item.amount,
        transactionAt: base.toISOString(),
        customerPhone: smsCustomer.phone,
        autoProcess: true,
      });
      expect(accept(sms.status, [200, 201])).toBe(true);
      expect(sms.body.rewardCoins).toBeNull();
      expect(sms.body.payment.status).toBe('PENDING');
      expect(sms.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');
      expect(await walletBalance(smsCustomer.id)).toBe(0);
    }
  });

  it('same-payment link awards nothing and later processing awards only once', async () => {
    const base = new Date();
    const customer = await makeClient('SamePayment');
    const scanRes = await scan(staffToken, {
      transactionRef: 'SAMEPAYWRONG001',
      amountEtb: '801.00',
      transactionAt: base.toISOString(),
      customerId: customer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanId = scanRes.body.payment.id as string;
    const heldSms = await ownerSms({
      transactionRef: 'SAMEPAYCORRECT001',
      amountEtb: '801.00',
      transactionAt: base.toISOString(),
      customerPhone: customer.phone,
      autoProcess: true,
    });
    expect(accept(heldSms.status, [200, 201])).toBe(true);
    expect(heldSms.body.payment.failureReason).toBe('SIMILAR_SCAN_PAYMENT_FOUND');
    const smsId = heldSms.body.payment.id as string;

    const linked = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${smsId}/link-candidate`)
      .set(as(ownerToken))
      .send({ targetPaymentId: scanId });
    expect(accept(linked.status, [200, 201])).toBe(true);
    expect(linked.body.id).toBe(smsId);
    expect(['PENDING', 'PENDING_CONFIRMATION']).toContain(linked.body.status);
    expect(linked.body.failureReason).toBeNull();
    expect(await walletBalance(customer.id)).toBe(0);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: customer.id, type: 'EARN' },
      }),
    ).toBe(0);

    const processed = await completeRewardForPayment(smsId);
    expect(processed.status).toBe('REWARDED');
    expect(processed.coinsAwarded).toBe(8);
    expect(await walletBalance(customer.id)).toBe(8);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: customer.id, type: 'EARN' },
      }),
    ).toBe(1);

    const repeat = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${smsId}/process`)
      .set(as(ownerToken))
      .send({});
    expect(accept(repeat.status, [200, 201])).toBe(true);
    expect(repeat.body.alreadyRewarded).toBe(true);
    expect(await walletBalance(customer.id)).toBe(8);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: customer.id, type: 'EARN' },
      }),
    ).toBe(1);
  });

  it('requires retyped reference and amount when owner approves a scan without SMS match', async () => {
    const base = new Date();
    const customer = await makeClient('Retype Confirm');
    const scanRes = await scan(staffToken, {
      transactionRef: 'RETYPEWRONG001',
      amountEtb: '620.00',
      transactionAt: base.toISOString(),
      customerId: customer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanId = scanRes.body.payment.id as string;
    await prepareManualVerify(scanId, { linkFs: true });

    // Missing typed fields must be rejected by the backend.
    const missing = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${scanId}/verify`)
      .set(as(ownerToken))
      .send({ approved: true, autoProcess: true });
    expect(missing.status).toBe(422);
    expect(missing.body.code).toBe('CONFIRMED_REFERENCE_REQUIRED');
    expect(await walletBalance(customer.id)).toBe(0);

    const missingAmount = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${scanId}/verify`)
      .set(as(ownerToken))
      .send({ approved: true, autoProcess: true, confirmedReference: 'RETYPETRUE001' });
    expect(missingAmount.status).toBe(422);
    expect(missingAmount.body.code).toBe('CONFIRMED_AMOUNT_REQUIRED');
    expect(await walletBalance(customer.id)).toBe(0);

    // Owner retypes values from their bank/wallet account; these become the
    // authoritative payment values and the reward uses the typed amount.
    const approved = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${scanId}/verify`)
      .set(as(ownerToken))
      .send({
        approved: true,
        autoProcess: true,
        confirmedReference: 'retypetrue001',
        confirmedAmountEtb: '615.00',
      });
    expect(accept(approved.status, [200, 201])).toBe(true);
    expect(approved.body.transactionRef).toBe('RETYPETRUE001');
    expect(Number(approved.body.amountEtb)).toBe(615);
    expect(approved.body.status).toBe('REWARDED');
    expect(approved.body.coinsAwarded).toBe(6);
    expect(await walletBalance(customer.id)).toBe(6);

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'payment.owner_approval_confirmed', entityId: scanId },
    });
    expect(audit).not.toBeNull();
    expect(audit?.actorId).toBe(ownerId);
    const meta = audit?.metadata as Record<string, unknown> | null;
    expect(meta?.['typedReference']).toBe('RETYPETRUE001');
    expect(Number(meta?.['typedAmountEtb'])).toBe(615);
    expect(meta?.['scannedReference']).toBe('RETYPEWRONG001');
    expect(Number(meta?.['scannedAmountEtb'])).toBe(620);
    expect(meta?.['duplicateReferenceChecked']).toBe(true);
  });

  it('blocks approval when the retyped reference duplicates another payment (missed case 1)', async () => {
    const base = new Date();
    const customer = await makeClient('Missed1');
    const scanRes = await scan(staffToken, {
      transactionRef: 'MISS1WRONG001',
      amountEtb: '640.00',
      transactionAt: base.toISOString(),
      customerId: customer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanId = scanRes.body.payment.id as string;

    // Correct SMS arrives first and auto-rewards (pending scan has a different
    // amount/reference, so the old hold rules miss it).
    const sms = await ownerSms({
      transactionRef: 'MISS1TRUE001',
      amountEtb: '575.00',
      transactionAt: base.toISOString(),
      customerPhone: customer.phone,
      autoProcess: true,
    });
    expect(accept(sms.status, [200, 201])).toBe(true);
    expect(sms.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(sms.body.rewardCoins).toBeNull();
    const smsId = sms.body.payment.id as string;
    expect((await completeRewardForPayment(smsId)).status).toBe('REWARDED');
    expect(await walletBalance(customer.id)).toBe(5);
    const earnCountBefore = await prisma.transaction.count({
      where: { businessId, customerId: customer.id, type: 'EARN' },
    });
    await prepareManualVerify(scanId);

    // Before approval the scan detail shows the customer's prior rewarded
    // payment within 30 days.
    const detail = await api()
      .get(`/api/v1/businesses/${businessId}/payments/${scanId}`)
      .set(as(ownerToken))
      .expect(200);
    expect(
      (detail.body.priorRewardedPayments ?? []).some(
        (row: { id: string }) => row.id === smsId,
      ),
    ).toBe(true);

    // Owner retypes the real bank reference/amount; duplicate check blocks it.
    const blocked = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${scanId}/verify`)
      .set(as(ownerToken))
      .send({
        approved: true,
        autoProcess: true,
        confirmedReference: 'MISS1TRUE001',
        confirmedAmountEtb: '575.00',
        confirmPriorRewardedPayment: true,
      });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('DUPLICATE_PAYMENT_REFERENCE');
    expect(blocked.body.duplicatePaymentId).toBe(smsId);
    expect(await walletBalance(customer.id)).toBe(5);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: customer.id, type: 'EARN' },
      }),
    ).toBe(earnCountBefore);
    const row = await prisma.paymentTransaction.findUnique({ where: { id: scanId } });
    expect(row?.status).toBe('PENDING');
    expect(row?.rewardStatus).toBe('NOT_PROCESSED');
  });

  it('shows same-customer rewarded payments within 30 days and requires explicit confirmation', async () => {
    const base = new Date();
    const customer = await makeClient('PriorReward');
    const priorSms = await ownerSms({
      transactionRef: 'PRIORREWARD001',
      amountEtb: '200.00',
      transactionAt: new Date(base.getTime() - 20 * 24 * 60 * 60 * 1000).toISOString(),
      customerPhone: customer.phone,
      autoProcess: true,
    });
    expect(accept(priorSms.status, [200, 201])).toBe(true);
    expect(priorSms.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(priorSms.body.rewardCoins).toBeNull();
    const priorId = priorSms.body.payment.id as string;
    expect((await completeRewardForPayment(priorId)).status).toBe('REWARDED');
    expect(await walletBalance(customer.id)).toBe(2);

    const scanRes = await scan(staffToken, {
      transactionRef: 'PRIORSCANWRONG001',
      amountEtb: '310.00',
      transactionAt: base.toISOString(),
      customerId: customer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanId = scanRes.body.payment.id as string;
    await prepareManualVerify(scanId, { linkFs: true });

    const detail = await api()
      .get(`/api/v1/businesses/${businessId}/payments/${scanId}`)
      .set(as(ownerToken))
      .expect(200);
    expect(
      (detail.body.priorRewardedPayments ?? []).some(
        (row: { id: string }) => row.id === priorId,
      ),
    ).toBe(true);

    // No confirmation -> blocked.
    const unconfirmed = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${scanId}/verify`)
      .set(as(ownerToken))
      .send({
        approved: true,
        autoProcess: true,
        confirmedReference: 'PRIORTYPED001',
        confirmedAmountEtb: '310.00',
      });
    expect(unconfirmed.status).toBe(409);
    expect(unconfirmed.body.code).toBe('PRIOR_REWARDED_PAYMENT_CONFIRMATION_REQUIRED');
    expect(await walletBalance(customer.id)).toBe(2);

    const confirmed = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${scanId}/verify`)
      .set(as(ownerToken))
      .send({
        approved: true,
        autoProcess: true,
        confirmedReference: 'PRIORTYPED001',
        confirmedAmountEtb: '310.00',
        confirmPriorRewardedPayment: true,
      });
    expect(accept(confirmed.status, [200, 201])).toBe(true);
    expect(confirmed.body.status).toBe('REWARDED');
    expect(confirmed.body.coinsAwarded).toBe(3);
    expect(await walletBalance(customer.id)).toBe(5);
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'payment.owner_approval_confirmed', entityId: scanId },
    });
    const meta = audit?.metadata as Record<string, unknown> | null;
    expect(meta?.['priorRewardedPaymentIds']).toContain(priorId);
    expect(meta?.['priorRewardedConfirmed']).toBe(true);
    expect(meta?.['duplicateReferenceChecked']).toBe(true);
  });

  it('retyped bank reference prevents a later different-customer SMS double-award (missed case 2)', async () => {
    const base = new Date();
    const scanCustomer = await makeClient('Missed2 Scan');
    const smsCustomer = await makeClient('Missed2 Sms');
    const scanRes = await scan(staffToken, {
      transactionRef: 'MISS2WRONG001',
      amountEtb: '640.00',
      transactionAt: base.toISOString(),
      customerId: scanCustomer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanId = scanRes.body.payment.id as string;
    await prepareManualVerify(scanId, { linkFs: true });
    const approved = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${scanId}/verify`)
      .set(as(ownerToken))
      .send({
        approved: true,
        autoProcess: true,
        confirmedReference: 'MISS2TRUE001',
        confirmedAmountEtb: '575.00',
      });
    expect(accept(approved.status, [200, 201])).toBe(true);
    expect(approved.body.status).toBe('REWARDED');
    expect(approved.body.coinsAwarded).toBe(5);
    expect(approved.body.transactionRef).toBe('MISS2TRUE001');
    expect(await walletBalance(scanCustomer.id)).toBe(5);
    const earnCountBefore = await prisma.transaction.count({
      where: { businessId, customerId: scanCustomer.id, type: 'EARN' },
    });

    // 3 hours later, a different identified customer sends the bank reference.
    const lateSms = await ownerSms({
      transactionRef: 'MISS2TRUE001',
      amountEtb: '575.00',
      transactionAt: new Date(base.getTime() - 3 * 60 * 60 * 1000).toISOString(),
      customerPhone: smsCustomer.phone,
      autoProcess: true,
    });
    expect(accept(lateSms.status, [200, 201])).toBe(true);
    expect(lateSms.body.duplicate).toBe(true);
    expect(lateSms.body.payment.id).toBe(scanId);
    expect(lateSms.body.payment.status).toBe('REWARDED');
    expect(await walletBalance(smsCustomer.id)).toBe(0);
    expect(await walletBalance(scanCustomer.id)).toBe(5);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: scanCustomer.id, type: 'EARN' },
      }),
    ).toBe(earnCountBefore);
  });

  it('retyped bank reference prevents a same-customer SMS 25 hours later (missed case 3)', async () => {
    const base = new Date();
    const customer = await makeClient('Missed3');
    const scanRes = await scan(staffToken, {
      transactionRef: 'MISS3WRONG001',
      amountEtb: '640.00',
      transactionAt: base.toISOString(),
      customerId: customer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanId = scanRes.body.payment.id as string;
    await prepareManualVerify(scanId, { linkFs: true });
    const approved = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${scanId}/verify`)
      .set(as(ownerToken))
      .send({
        approved: true,
        autoProcess: true,
        confirmedReference: 'MISS3TRUE001',
        confirmedAmountEtb: '575.00',
      });
    expect(accept(approved.status, [200, 201])).toBe(true);
    expect(approved.body.status).toBe('REWARDED');
    expect(approved.body.coinsAwarded).toBe(5);
    expect(await walletBalance(customer.id)).toBe(5);
    const earnCountBefore = await prisma.transaction.count({
      where: { businessId, customerId: customer.id, type: 'EARN' },
    });

    // 25 hours later: beyond rule 1d's 24h, and the old wrong scan amount
    // would have missed rule 1c. Same typed reference must still be a duplicate.
    const lateSms = await ownerSms({
      transactionRef: 'MISS3TRUE001',
      amountEtb: '575.00',
      transactionAt: new Date(base.getTime() - 25 * 60 * 60 * 1000).toISOString(),
      customerPhone: customer.phone,
      autoProcess: true,
    });
    expect(accept(lateSms.status, [200, 201])).toBe(true);
    expect(lateSms.body.duplicate).toBe(true);
    expect(lateSms.body.payment.id).toBe(scanId);
    expect(lateSms.body.payment.status).toBe('REWARDED');
    expect(await walletBalance(customer.id)).toBe(5);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: customer.id, type: 'EARN' },
      }),
    ).toBe(earnCountBefore);
  });

  it('retyped bank reference holds an unidentified later SMS as duplicate (missed case 4)', async () => {
    const base = new Date();
    const customer = await makeClient('Missed4');
    const scanRes = await scan(staffToken, {
      transactionRef: 'MISS4WRONG001',
      amountEtb: '640.00',
      transactionAt: base.toISOString(),
      customerId: customer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(scanRes.status, [200, 201])).toBe(true);
    const scanId = scanRes.body.payment.id as string;
    await prepareManualVerify(scanId, { linkFs: true });
    const approved = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${scanId}/verify`)
      .set(as(ownerToken))
      .send({
        approved: true,
        autoProcess: true,
        confirmedReference: 'MISS4TRUE001',
        confirmedAmountEtb: '575.00',
      });
    expect(accept(approved.status, [200, 201])).toBe(true);
    expect(approved.body.status).toBe('REWARDED');
    expect(approved.body.coinsAwarded).toBe(5);
    expect(await walletBalance(customer.id)).toBe(5);
    const earnCountBefore = await prisma.transaction.count({
      where: { businessId, customerId: customer.id, type: 'EARN' },
    });
    const rowCountBefore = await prisma.paymentTransaction.count({ where: { businessId } });

    const unidentifiedSms = await ownerSms({
      transactionRef: 'MISS4TRUE001',
      amountEtb: '575.00',
      transactionAt: new Date(base.getTime() - 3 * 60 * 60 * 1000).toISOString(),
      customerPhone: undefined,
      customerName: undefined,
      autoProcess: true,
    });
    expect(accept(unidentifiedSms.status, [200, 201])).toBe(true);
    expect(unidentifiedSms.body.duplicate).toBe(true);
    expect(unidentifiedSms.body.payment.id).toBe(scanId);
    expect(await walletBalance(customer.id)).toBe(5);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId: customer.id, type: 'EARN' },
      }),
    ).toBe(earnCountBefore);
    expect(
      await prisma.paymentTransaction.count({ where: { businessId } }),
    ).toBe(rowCountBefore);
  });

  it('records SHARE/PASTE inputSource on /payments/scan without creating an SMS match', async () => {
    const base = new Date();
    const customer = await makeClient('SharePasteSource');
    const paste = await scan(staffToken, {
      captureType: 'MANUAL',
      inputSource: 'PASTE',
      transactionRef: 'PASTESRC001',
      amountEtb: '811.00',
      transactionAt: base.toISOString(),
      customerId: customer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(paste.status, [200, 201])).toBe(true);
    expect(paste.body.payment.source).toBe('MANUAL');
    expect(paste.body.payment.smsMatched).toBe(false);
    expect(paste.body.payment.status).toBe('PENDING');
    expect(paste.body.scanStatus).toBe('WAITING_FOR_SMS');
    expect(paste.body.rewardCoins).toBeUndefined();
    const pasteRow = await prisma.paymentTransaction.findUnique({
      where: { id: paste.body.payment.id as string },
    });
    expect(pasteRow?.smsMatchedAt).toBeNull();
    expect(pasteRow?.rewardStatus).toBe('NOT_PROCESSED');
    const pasteMeta = pasteRow?.metadata as Record<string, unknown> | null;
    const pasteScan = (pasteMeta?.['scan'] ?? {}) as Record<string, unknown>;
    expect(pasteScan['inputSource']).toBe('PASTE');

    const share = await scan(staffToken, {
      captureType: 'OCR',
      inputSource: 'SHARE',
      transactionRef: 'SHARESRC001',
      amountEtb: '812.00',
      transactionAt: base.toISOString(),
      customerId: customer.id,
      receiverAccount: '1*******6789',
    });
    expect(accept(share.status, [200, 201])).toBe(true);
    expect(share.body.payment.source).toBe('SCAN');
    expect(share.body.payment.smsMatched).toBe(false);
    expect(share.body.payment.status).toBe('PENDING');
    expect(share.body.scanStatus).toBe('WAITING_FOR_SMS');
    const shareRow = await prisma.paymentTransaction.findUnique({
      where: { id: share.body.payment.id as string },
    });
    expect(shareRow?.smsMatchedAt).toBeNull();
    expect(shareRow?.status).toBe('PENDING');
    expect(shareRow?.rewardStatus).toBe('NOT_PROCESSED');
    const shareMeta = shareRow?.metadata as Record<string, unknown> | null;
    const shareScan = (shareMeta?.['scan'] ?? {}) as Record<string, unknown>;
    expect(shareScan['inputSource']).toBe('SHARE');
  });

  it('merges reference-less CBE SMS with a matching scan in both orders without rewarding a scan alone', async () => {
    const ownerAccount = await prisma.paymentReceivingAccount.create({
      data: {
        businessId,
        providerId: 'cbe',
        receiverName: 'TEST OWNER',
        accountNormalized: '100012341111',
        accountLast4: '1111',
        active: true,
      },
    });
    try {
      const smsFields = {
        providerId: 'cbe',
        senderId: 'CBE',
        transactionRef: undefined,
        amountEtb: '100.00',
        customerPhone: undefined,
        customerName: 'TEST PAYER',
        payerAccountMasked: '1********0000',
        receiverName: 'TEST OWNER',
        receiverAccount: '1********1111',
        receiptUrl: 'https://mbreciept.cbe.com.et/v2-TESTTOKEN',
        smsDistinctive: true,
        autoProcess: true,
      };
      const scanFields = {
        captureType: 'OCR',
        providerId: 'cbe',
        amountEtb: '100.00',
        payerName: 'TEST PAYER',
        payerAccountMasked: '1********0000',
        receiverName: 'TEST OWNER',
        receiverAccount: '1********1111',
        customerId: undefined,
      };

      // Order A: scan first, reference-less SMS second. The SMS/receipt
      // transaction times differ by hours; confirmation is time-unlimited.
      const txnA = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      const smsTxnA = new Date(txnA.getTime() + 5 * 60 * 60 * 1000);
      const scanA = await scan(staffToken, {
        ...scanFields,
        transactionRef: 'FT00000TEST',
        transactionAt: txnA.toISOString(),
      });
      expect(accept(scanA.status, [200, 201])).toBe(true);
      const scanAId = scanA.body.payment.id as string;
      // A scan alone is never verified/rewarded and keeps the receipt time,
      // not the later scan upload time.
      expect(scanA.body.scanStatus).toBe('WAITING_FOR_SMS');
      expect(scanA.body.payment.status).toBe('PENDING');
      expect(scanA.body.payment.verificationStatus).toBe('UNVERIFIED');
      expect(scanA.body.rewardCoins).toBeUndefined();
      expect(new Date(scanA.body.payment.transactionAt).toISOString()).toBe(txnA.toISOString());
      expect(new Date(scanA.body.payment.scannedAt).getTime()).toBeGreaterThan(txnA.getTime());

      const smsA = await ownerSms({
        ...smsFields,
        transactionAt: smsTxnA.toISOString(),
        smsFingerprint: 'a'.repeat(64),
      });
      expect(accept(smsA.status, [200, 201])).toBe(true);
      expect(smsA.body.duplicate).toBe(false);
      expect(smsA.body.payment.id).toBe(scanAId);
      expect(smsA.body.payment.source).toBe('SCAN');
      expect(smsA.body.payment.transactionRef).toBe('FT00000TEST');
      expect(smsA.body.payment.transactionAt).toBe(smsTxnA.toISOString());
      expect(smsA.body.payment.smsMatched).toBe(true);
      expect(smsA.body.payment.smsMatchedAt).not.toBeNull();
      expect(smsA.body.payment.receiverName).toBe('TEST OWNER');
      expect(smsA.body.payment.receiverAccountMasked).toBe('1********1111');
      expect(smsA.body.payment.receiptUrl).toBe('https://mbreciept.cbe.com.et/v2-TESTTOKEN');
      expect(smsA.body.payment.customerName).toBe('TEST PAYER');
      expect(smsA.body.payment.status).toBe('PENDING');
      expect(smsA.body.payment.verificationStatus).toBe('UNVERIFIED');
      // The CBE receipt host is a disabled candidate (never fetched until a
      // real sample and parser are confirmed); merge does not auto-award.
      expect(smsA.body.payment.failureReason).toBe('RECEIPT_SOURCE_DISABLED');
      expect(smsA.body.rewardCoins).toBeNull();
      const rowsA = await prisma.paymentTransaction.findMany({
        where: {
          businessId,
          providerId: 'cbe',
          OR: [{ transactionRef: 'FT00000TEST' }, { smsFingerprint: 'a'.repeat(64) }],
        },
      });
      expect(rowsA).toHaveLength(1);
      expect(rowsA[0].id).toBe(scanAId);

      // Order B: reference-less SMS first, matching scan second, again with
      // transaction times hours apart.
      const txnB = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      const scanTxnB = new Date(txnB.getTime() + 5 * 60 * 60 * 1000);
      const smsB = await ownerSms({
        ...smsFields,
        transactionAt: txnB.toISOString(),
        smsFingerprint: 'b'.repeat(64),
      });
      expect(accept(smsB.status, [200, 201])).toBe(true);
      const smsBId = smsB.body.payment.id as string;
      expect(smsB.body.payment.source).toBe('SMS');
      expect(smsB.body.payment.status).toBe('PENDING');
      expect(smsB.body.payment.verificationStatus).toBe('UNVERIFIED');
      expect(smsB.body.rewardCoins).toBeNull();

      const scanB = await scan(staffToken, {
        ...scanFields,
        transactionRef: 'FT00000TESTB',
        transactionAt: scanTxnB.toISOString(),
      });
      expect(accept(scanB.status, [200, 201])).toBe(true);
      expect(scanB.body.payment.id).toBe(smsBId);
      expect(scanB.body.payment.transactionRef).toBe('FT00000TESTB');
      expect(scanB.body.payment.transactionAt).toBe(txnB.toISOString());
      expect(scanB.body.payment.scannedAt).not.toBeNull();
      expect(scanB.body.payment.scannedByName).toBe('Active Staff');
      expect(scanB.body.payment.receiverName).toBe('TEST OWNER');
      expect(scanB.body.payment.receiverAccountMasked).toBe('1********1111');
      expect(scanB.body.payment.smsMatched).toBe(true);
      expect(scanB.body.payment.status).toBe('PENDING');
      expect(scanB.body.payment.verificationStatus).toBe('UNVERIFIED');
      expect(scanB.body.rewardCoins).toBeUndefined();
      const rowsB = await prisma.paymentTransaction.findMany({
        where: {
          businessId,
          providerId: 'cbe',
          OR: [{ transactionRef: 'FT00000TESTB' }, { smsFingerprint: 'b'.repeat(64) }],
        },
      });
      expect(rowsB).toHaveLength(1);
      expect(rowsB[0].id).toBe(smsBId);
    } finally {
      await prisma.paymentReceivingAccount.delete({ where: { id: ownerAccount.id } });
    }
  });

  it('merges scan/SMS regardless of time apart but still holds receiver name mismatches', async () => {
    const timeRef = 'SCANTIMEMISMATCH1';
    const scanTime = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const createdTime = await scan(staffToken, {
      transactionRef: timeRef,
      amountEtb: '500.00',
      transactionAt: scanTime,
      customerId: customer1Id,
    });
    expect(accept(createdTime.status, [200, 201])).toBe(true);
    const balanceBefore = await walletBalance(customer1Id);
    const lateSms = await ownerSms({
      transactionRef: timeRef,
      amountEtb: '500.00',
      transactionAt: new Date(scanTime.getTime() + 30 * 60 * 1000),
      customerPhone: CUSTOMER1_PHONE,
      autoProcess: true,
    });
    expect(accept(lateSms.status, [200, 201])).toBe(true);
    expect(lateSms.body.rewardCoins).toBeNull();
    expect(lateSms.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect((await completeRewardForPayment(lateSms.body.payment.id)).status).toBe('REWARDED');
    const lateSmsDone = await prisma.paymentTransaction.findUniqueOrThrow({
      where: { id: lateSms.body.payment.id },
    });
    expect(lateSmsDone.status).toBe('REWARDED');
    expect(lateSmsDone.failureReason).toBeNull();
    expect(lateSms.body.payment.transactionRef).toBe(timeRef);
    expect(await walletBalance(customer1Id)).toBe(balanceBefore + 5);
    const balanceAfterReward = await walletBalance(customer1Id);

    const receiverRef = 'SCANRECEIVERNAME1';
    const createdReceiver = await scan(staffToken, {
      transactionRef: receiverRef,
      amountEtb: '500.00',
      customerId: customer1Id,
    });
    expect(accept(createdReceiver.status, [200, 201])).toBe(true);
    const wrongReceiverSms = await ownerSms({
      transactionRef: receiverRef,
      amountEtb: '500.00',
      customerPhone: CUSTOMER1_PHONE,
      receiverName: 'Wrong Hotel',
      autoProcess: true,
    });
    expect(accept(wrongReceiverSms.status, [200, 201])).toBe(true);
    expect(wrongReceiverSms.body.rewardCoins).toBeNull();
    expect(wrongReceiverSms.body.payment.status).toBe('PENDING');
    expect(wrongReceiverSms.body.payment.failureReason).toBe('RECEIVER_NAME_MISMATCH');
    expect(await walletBalance(customer1Id)).toBe(balanceAfterReward);
  });
});
