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
import {
  RECEIPT_LINK_VERIFIER,
  ReceiptLinkVerifier,
  type ReceiptEvidence,
  type ReceiptPageParser,
} from '../src/payments/receipt-link-verifier.js';

/**
 * WAFA Smart Payment Rewards end-to-end against a real PostgreSQL.
 * Skipped when TEST_DATABASE_URL is not configured.
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeWithDb = TEST_URL ? describe : describe.skip;

class NoopSms implements SmsProvider {
  async send(): Promise<void> {}
}

const PASSWORD = 'PaymentsPass1!';
const OWNER_EMAIL = 'payments-owner@e2e.et';
const OTHER_OWNER_EMAIL = 'payments-other@e2e.et';
const CUSTOMER_PHONE = '+251911000201';
const SECOND_CUSTOMER_PHONE = '+251911000202';
const EBIRR_DEVICE_ID = 'payments-e2e-ebirr-device-01';
const TELEBIRR_DEVICE_ID = 'payments-e2e-telebirr-device-01';

// Offline test-only receipt source/parser. Production ships no enabled hosts or
// parsers until operations confirms official samples.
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
      host: 'receipts.tele.test',
      port: 443,
      enabled: true,
      allowedContentTypes: ['text/html'],
    },
  ],
  parsers: [receiptParser],
  resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
  transport: async (request) => {
    if (request.url.pathname === '/redirect') {
      return {
        status: 302,
        headers: { location: 'https://receipts.tele.test/ok' },
        body: '',
        bytes: 0,
      };
    }
    if (request.url.pathname === '/unreadable') {
      const body = '<html><body>not a receipt</body></html>';
      return {
        status: 200,
        headers: { 'content-type': 'text/html' },
        body,
        bytes: Buffer.byteLength(body),
      };
    }
    const q = request.url.searchParams;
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

describeWithDb('WAFA Smart Payment Rewards (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let businessId: string;
  let otherBusinessId: string;
  let ownerToken: string;
  let otherOwnerToken: string;
  let customerId: string;

  const api = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const payload = (overrides: Record<string, unknown> = {}) => ({
    providerId: 'telebirr',
    senderId: 'Telebirr',
    transactionRef: `TB${Math.floor(Math.random() * 1e9)}`,
    amountEtb: '500.00',
    transactionAt: new Date().toISOString(),
    customerPhone: CUSTOMER_PHONE,
    customerName: 'Abebe Kebede',
    receiverName: 'Payment Hotel',
    receiverAccount: '1000123456789',
    direction: 'CREDIT',
    statusHint: 'SUCCESS',
    deviceId: TELEBIRR_DEVICE_ID,
    ...overrides,
  });

  const receiptUrl = (
    ref: string,
    overrides: Record<string, string> = {},
  ) => {
    const url = new URL(`https://receipts.tele.test${overrides.path ?? '/ok'}`);
    const params: Record<string, string | undefined> = {
      ref,
      amount: '500.00',
      time: '2026-12-29T09:00:00.000Z',
      payer: 'Abebe Kebede',
      phone: CUSTOMER_PHONE,
      receiver: 'Payment Hotel',
      receiverAccount: '1000123456789',
      ...overrides,
    };
    for (const [key, value] of Object.entries(params)) {
      if (key !== 'path' && value != null) url.searchParams.set(key, value);
    }
    return url.toString();
  };

  let fingerprintCounter = 0;
  const nextFingerprint = () =>
    (++fingerprintCounter).toString(16).padStart(64, '0');

  const cbeNoRef = (overrides: Record<string, unknown> = {}) =>
    payload({
      providerId: 'cbe',
      senderId: 'CBE',
      transactionRef: undefined,
      customerPhone: undefined,
      autoProcess: true,
      smsDistinctive: true,
      smsFingerprint: nextFingerprint(),
      ...overrides,
    });

  const createCustomerWithWallet = async (phone: string, fullName: string) => {
    const user = await prisma.user.create({
      data: { phone, fullName, role: 'CLIENT', status: 'ACTIVE' },
    });
    await prisma.coinWallet.create({
      data: { customerId: user.id, businessId, balance: 0, activatedAt: new Date() },
    });
    return user;
  };

  let supportCounter = 0;
  const nextSupportId = () => `${++supportCounter}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

  /**
   * Test-only fixture: simulate the trusted-owner + matched-customer dual
   * evidence state so legacy reward-ledger, reversal, concurrency and settings
   * mechanics can be exercised. The real upload/OCR dual-evidence paths are
   * covered by dual-sms-verification and payment-evidence E2E suites.
   */
  const prepareDualEvidence = async (paymentId: string) => {
    const payment = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: paymentId } });
    const meta =
      typeof payment.metadata === 'object' && payment.metadata !== null && !Array.isArray(payment.metadata)
        ? (payment.metadata as Record<string, unknown>)
        : {};
    const existing = await prisma.paymentEvidence.findFirst({
      where: { paymentId, evidenceRole: 'CUSTOMER_PAYER_EVIDENCE' },
    });
    if (!existing) {
      await prisma.paymentEvidence.create({
        data: {
          paymentId,
          businessId,
          originalImagePath: 'test-fixture.png',
          imageMimeType: 'image/png',
          imageSize: 1,
          imageHash: `${nextSupportId()}`.padStart(64, '0').slice(0, 64),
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
        metadata: {
          ...meta,
          ownerEvidence: {
            trusted: true,
            source: 'TRUSTED_OWNER_SMS',
            transactionRef: payment.transactionRef,
            amountEtb: payment.amountEtb.toString(),
          },
        },
      },
    });
  };

  const createFsOrder = async (overrides: Partial<{ fsNo: string; orderStatus: string; active: boolean }> = {}) => {
    const fsNo = overrides.fsNo ?? `FS-${nextSupportId()}`;
    return prisma.paymentFsOrder.create({
      data: {
        businessId,
        fsNo,
        fsNoNormalized: fsNo.toUpperCase(),
        guestName: 'Test Guest',
        orderStatus: overrides.orderStatus ?? 'OPEN',
        active: overrides.active ?? true,
      },
    });
  };

  const selectFsOrder = (paymentId: string, fsOrderId: string) =>
    api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/fs-order`)
      .set(as(ownerToken))
      .send({ fsOrderId });

  const completeWithFs = async (paymentId: string) => {
    await prepareDualEvidence(paymentId);
    const fsOrder = await createFsOrder();
    return selectFsOrder(paymentId, fsOrder.id);
  };

  const learnPayerAlias = async (
    payerName: string,
    customerIdForAlias: string,
    overrides: Record<string, unknown> = {},
  ) => {
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(cbeNoRef({ customerName: payerName, ...overrides }));
    expect([200, 201]).toContain(created.status);
    expect(created.body.payment.failureReason).toBe('PAYER_ALIAS_NOT_FOUND');
    const paymentId = created.body.payment.id as string;
    await prepareDualEvidence(paymentId);

    const matched = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/match`)
      .set(as(ownerToken))
      .send({ customerId: customerIdForAlias });
    expect([200, 201]).toContain(matched.status);
    expect(matched.body.matchStatus).toBe('MANUAL');
    expect(matched.body.rewardStatus).toBe('NOT_PROCESSED');

    const aliases = await api()
      .get(`/api/v1/businesses/${businessId}/payments/payer-aliases`)
      .set(as(ownerToken))
      .expect(200);
    const alias = aliases.body.data.find(
      (row: { normalizedName: string }) => row.normalizedName === payerName.toLowerCase(),
    );
    expect(alias).toBeTruthy();
    return alias as { id: string; status: string; customerId: string };
  };

  beforeAll(async () => {
    prisma = new PrismaService({ getOrThrow: () => TEST_URL } as unknown as ConfigService);
    await prisma.$connect();
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "payment_payer_aliases", "payment_settings", "payment_transactions",
         "audit_logs", "fraud_flags", "transactions",
         "redemptions", "coin_wallets", "services", "staff", "coin_rules", "campaigns",
         "subscriptions", "notifications", "refresh_tokens", "device_tokens",
         "businesses", "users", "otp_codes", "physical_cards" CASCADE`,
    );

    const passwordHash = await hash(PASSWORD);
    const owner = await prisma.user.create({
      data: { phone: '+251911000203', email: OWNER_EMAIL, passwordHash, role: 'OWNER' },
    });
    const otherOwner = await prisma.user.create({
      data: { phone: '+251911000204', email: OTHER_OWNER_EMAIL, passwordHash, role: 'OWNER' },
    });
    const customer = await prisma.user.create({
      data: { phone: CUSTOMER_PHONE, fullName: 'Abebe Kebede', role: 'CLIENT' },
    });
    customerId = customer.id;

    const business = await prisma.business.create({
      data: { ownerId: owner.id, name: 'Payment Hotel', status: 'ACTIVE', city: 'Addis Ababa' },
    });
    businessId = business.id;
    await prisma.coinRule.create({
      data: { businessId, etbPerCoin: '100.00', bonusMultiplier: '1.00', active: true },
    });
    await prisma.coinWallet.create({
      data: { customerId: customer.id, businessId, balance: 0, activatedAt: new Date() },
    });
    await prisma.paymentReceivingAccount.createMany({
      data: [
        {
          businessId,
          providerId: 'telebirr',
          receiverName: 'Payment Hotel',
          accountNormalized: '1000123456789',
          accountLast4: '6789',
          active: true,
        },
        {
          businessId,
          providerId: 'cbe',
          receiverName: 'Payment Hotel',
          accountNormalized: '1000123456789',
          accountLast4: '6789',
          active: true,
        },
        {
          businessId,
          providerId: 'telebirr',
          receiverName: 'TEST HOTEL',
          accountNormalized: '999900001234',
          accountLast4: '1234',
          active: true,
        },
        {
          businessId,
          providerId: 'awash',
          receiverName: 'TEST HOTEL',
          accountNormalized: '777700001234',
          accountLast4: '1234',
          active: true,
        },
        {
          businessId,
          providerId: 'dashen',
          receiverName: 'TEST HOTEL',
          accountNormalized: '1234******000',
          accountLast4: '000',
          active: true,
        },
        {
          businessId,
          providerId: 'zamzam',
          receiverName: 'TEST HOTEL',
          accountNormalized: '888800000000',
          accountLast4: '0000',
          active: true,
        },
        {
          businessId,
          providerId: 'ebirr',
          receiverName: 'Payment Hotel',
          accountNormalized: '1000123456789',
          accountLast4: '6789',
          active: true,
        },
      ],
    });

    const otherBusiness = await prisma.business.create({
      data: { ownerId: otherOwner.id, name: 'Other Hotel', status: 'ACTIVE' },
    });
    otherBusinessId = otherBusiness.id;

    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(SMS_PROVIDER)
      .useValue(new NoopSms())
      .overrideProvider(RECEIPT_LINK_VERIFIER)
      .useValue(testReceiptVerifier)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    ownerToken = (
      await api().post('/api/v1/auth/login').send({ email: OWNER_EMAIL, password: PASSWORD }).expect(200)
    ).body.accessToken;
    otherOwnerToken = (
      await api()
        .post('/api/v1/auth/login')
        .send({ email: OTHER_OWNER_EMAIL, password: PASSWORD })
        .expect(200)
    ).body.accessToken;
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/devices`)
      .set(as(ownerToken))
      .send({ providerId: 'ebirr', deviceId: EBIRR_DEVICE_ID })
      .expect(201);
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/devices`)
      .set(as(ownerToken))
      .send({ providerId: 'telebirr', deviceId: TELEBIRR_DEVICE_ID })
      .expect(201);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('rejects unsupported providers and non-credit / failed notifications', async () => {
    await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ providerId: 'unknown-bank' }))
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('UNSUPPORTED_PAYMENT_PROVIDER'));

    await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ direction: 'DEBIT' }))
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('PAYMENT_NOT_CREDIT'));

    await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ statusHint: 'FAILED' }))
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('PAYMENT_NOT_SUCCESSFUL'));
  });

  it('enforces owner tenant isolation on payments', async () => {
    const ref = 'ISOLATE12345';
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: ref }))
      .expect(201);
    const paymentId = created.body.payment.id as string;

    await api()
      .get(`/api/v1/businesses/${businessId}/payments/${paymentId}`)
      .set(as(otherOwnerToken))
      .expect(403)
      .expect((res) => expect(res.body.code).toBe('TENANT_ISOLATION'));

    await api()
      .get(`/api/v1/businesses/${businessId}/payments`)
      .set(as(otherOwnerToken))
      .expect(403);

    await api()
      .post(`/api/v1/businesses/${otherBusinessId}/payments/${paymentId}/process`)
      .set(as(otherOwnerToken))
      .expect(404);
  });

  it('verifies + rewards a matched payment using server coin rules, idempotently', async () => {
    const ref = 'REWARD12345';
    const first = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: ref, autoProcess: true }))
      .expect(201);

    expect(first.body.duplicate).toBe(false);
    expect(first.body.rewardCoins).toBeNull(); // owner SMS alone cannot reward
    expect(first.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(first.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(first.body.payment.matchStatus).toBe('MATCHED');
    expect(first.body.payment.rewardStatus).toBe('NOT_PROCESSED');
    expect(first.body.payment.coinsAwarded).toBe(0);
    expect(first.body.payment.customerId).toBe(customerId);

    const rewarded = await completeWithFs(first.body.payment.id);
    expect(rewarded.body.status).toBe('REWARDED');
    expect(rewarded.body.verificationStatus).toBe('VERIFIED');
    expect(rewarded.body.rewardStatus).toBe('REWARDED');
    expect(rewarded.body.coinsAwarded).toBe(5);
    expect(rewarded.body.customerId).toBe(customerId);

    // Duplicate SMS (same provider reference) never awards coins twice.
    const duplicate = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: ref, autoProcess: true, idempotencyKey: undefined }))
      .expect(201);
    expect(duplicate.body.duplicate).toBe(true);

    // Re-running process returns the original reward.
    const replay = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${first.body.payment.id}/process`)
      .set(as(ownerToken))
      .expect(201);
    expect(replay.body.alreadyRewarded).toBe(true);
    expect(replay.body.coinsAwarded).toBe(5);

    const ledger = await prisma.transaction.findMany({
      where: { businessId, customerId, type: 'EARN', referenceId: `payment:${first.body.payment.id}` },
    });
    expect(ledger).toHaveLength(1);
    expect(ledger[0].coins).toBe(5);
    expect(ledger[0].amountEtb?.toString()).toBe('500');

    const wallet = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
    });
    expect(wallet?.balance).toBe(5);

    const audits = await prisma.auditLog.findMany({
      where: { entityId: first.body.payment.id, action: 'payment.rewarded' },
    });
    expect(audits).toHaveLength(1);
  });

  it('marks untrusted senders and missing references UNVERIFIED (manual review, no auto reward)', async () => {
    const untrusted = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ senderId: 'random-sender', autoProcess: true }))
      .expect(201);
    expect(untrusted.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(untrusted.body.payment.status).toBe('PENDING');
    expect(untrusted.body.rewardCoins).toBeNull();

    const noRef = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: undefined, clientKey: 'sms-no-ref-1', autoProcess: true }))
      .expect(201);
    expect(noRef.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(noRef.body.payment.rewardStatus).toBe('NOT_PROCESSED');

    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${noRef.body.payment.id}/process`)
      .set(as(ownerToken))
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('PAYMENT_REWARD_WORKFLOW_INCOMPLETE'));
  });

  it('leaves unknown customers unmatched, then supports manual match and process', async () => {
    const ref = 'UNMATCH12345';
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: ref, customerPhone: SECOND_CUSTOMER_PHONE, customerName: 'New Person' }))
      .expect(201);
    expect(created.body.payment.matchStatus).toBe('UNMATCHED');
    expect(created.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(created.body.payment.rewardStatus).toBe('NOT_PROCESSED');

    // Add the customer using the existing customer API, then match and reward.
    const added = await api()
      .post(`/api/v1/businesses/${businessId}/customers`)
      .set(as(ownerToken))
      .send({ phone: SECOND_CUSTOMER_PHONE, fullName: 'New Person' })
      .expect(201);
    await prepareDualEvidence(created.body.payment.id);

    const matched = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${created.body.payment.id}/match`)
      .set(as(ownerToken))
      .send({ customerId: added.body.customer.id })
      .expect(201);
    expect(matched.body.matchStatus).toBe('MANUAL');
    expect(matched.body.status).toBe('VERIFIED');

    const fsOrder = await createFsOrder();
    const rewarded = await selectFsOrder(created.body.payment.id, fsOrder.id).expect(200);
    expect(rewarded.body.coinsAwarded).toBe(5);
    expect(rewarded.body.status).toBe('REWARDED');
  });

  it('never auto-matches by name alone', async () => {
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          transactionRef: 'NAMEONLY12345',
          customerPhone: undefined,
          customerName: 'Abebe Kebede',
        }),
      )
      .expect(201);
    expect(created.body.payment.matchStatus).toBe('UNMATCHED');
    expect(created.body.payment.customerId).toBeNull();
    expect(created.body.payment.status).toBe('PENDING_CONFIRMATION');
  });

  it('handles manual verification and ignore decisions with audits', async () => {
    const verify = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ senderId: 'random-sender', customerPhone: CUSTOMER_PHONE }))
      .expect(201);
    expect(verify.body.payment.verificationStatus).toBe('UNVERIFIED');

    // Manual verification cannot bypass trusted owner SMS + matched customer
    // evidence, even with a note.
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${verify.body.payment.id}/verify`)
      .set(as(ownerToken))
      .send({ approved: true, note: 'Checked bank statement' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('PAYMENT_REWARD_WORKFLOW_INCOMPLETE'));

    const ignored = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${verify.body.payment.id}/ignore`)
      .set(as(ownerToken))
      .send({ reason: 'Duplicate personal transfer' })
      .expect(201);
    expect(ignored.body.status).toBe('IGNORED');

    const audit = await prisma.auditLog.findFirst({
      where: { entityId: verify.body.payment.id, action: 'payment.ignored' },
    });
    expect(audit).not.toBeNull();
  });

  it('auto-rewards after manual customer match once dual evidence and FS No are complete', async () => {
    const phone = '+251911000205';
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: 'AUTOMATCH12345', customerPhone: '+251911000299', customerName: 'Auto Match' }))
      .expect(201);
    expect(created.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(created.body.payment.matchStatus).toBe('UNMATCHED');

    const added = await api()
      .post(`/api/v1/businesses/${businessId}/customers`)
      .set(as(ownerToken))
      .send({ phone, fullName: 'Auto Match' })
      .expect(201);
    await prepareDualEvidence(created.body.payment.id);
    const fsOrder = await createFsOrder();
    const selected = await selectFsOrder(created.body.payment.id, fsOrder.id).expect(200);
    expect(selected.body.status).toBe('PENDING_CUSTOMER_MATCH');
    expect(selected.body.rewardStatus).toBe('NOT_PROCESSED');

    const matched = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${created.body.payment.id}/match`)
      .set(as(ownerToken))
      .send({ customerId: added.body.customer.id })
      .expect(201);
    expect(matched.body.status).toBe('REWARDED');
    expect(matched.body.rewardStatus).toBe('REWARDED');
    expect(matched.body.coinsAwarded).toBe(5);

    // Manual verification still cannot bypass missing dual evidence.
    const verified = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          transactionRef: 'VERIFYAUTO12345',
          senderId: 'random-sender',
          customerPhone: CUSTOMER_PHONE,
        }),
      )
      .expect(201);
    expect(verified.body.payment.verificationStatus).toBe('UNVERIFIED');
    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${verified.body.payment.id}/verify`)
      .set(as(ownerToken))
      .send({ approved: true, autoProcess: true, note: 'Verified statement' })
      .expect(409);
  });

  it('matches equivalent Ethiopian phone formats and treats wallet-less clients as unmatched', async () => {
    const formatted = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: 'PHONEFMT12345', customerPhone: '0911000201' }))
      .expect(201);
    expect(formatted.body.payment.matchStatus).toBe('MATCHED');
    expect(formatted.body.payment.customerId).toBe(customerId);

    const walletlessPhone = '+251911000206';
    await prisma.user.create({
      data: { phone: walletlessPhone, fullName: 'No Wallet', role: 'CLIENT' },
    });
    const walletless = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: 'NOWALLET12345', customerPhone: walletlessPhone }))
      .expect(201);
    expect(walletless.body.payment.matchStatus).toBe('UNMATCHED');
    expect(walletless.body.payment.status).toBe('PENDING_CONFIRMATION');
  });

  it('never rewards a payment for an inactive business', async () => {
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: 'SUSPENDED12345' }))
      .expect(201);
    expect(created.body.payment.status).toBe('PENDING_CONFIRMATION');
    await prepareDualEvidence(created.body.payment.id);
    const fsOrder = await createFsOrder();

    await prisma.business.update({ where: { id: businessId }, data: { status: 'SUSPENDED' } });
    try {
      const selected = await selectFsOrder(created.body.payment.id, fsOrder.id).expect(200);
      expect(selected.body.status).toBe('VERIFIED');
      expect(selected.body.rewardStatus).toBe('REWARD_FAILED');
      const failed = await prisma.paymentTransaction.findUnique({
        where: { id: created.body.payment.id as string },
      });
      expect(failed?.status).toBe('VERIFIED');
      expect(failed?.verificationStatus).toBe('VERIFIED');
      expect(failed?.rewardStatus).toBe('REWARD_FAILED');
      expect(failed?.rewardReason).toBe('BUSINESS_NOT_ACTIVE');
    } finally {
      await prisma.business.update({ where: { id: businessId }, data: { status: 'ACTIVE' } });
    }
  });

  it('protects concurrent duplicate processing with the append-only ledger', async () => {
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: 'CONCURRENT12345' }))
      .expect(201);
    const id = created.body.payment.id as string;
    await prepareDualEvidence(id);
    const fsOrder = await createFsOrder();
    await prisma.paymentTransaction.update({
      where: { id },
      data: { fsOrderId: fsOrder.id, fsNo: fsOrder.fsNo, status: 'VERIFIED' },
    });

    const results = await Promise.all([
      api().post(`/api/v1/businesses/${businessId}/payments/${id}/process`).set(as(ownerToken)),
      api().post(`/api/v1/businesses/${businessId}/payments/${id}/process`).set(as(ownerToken)),
    ]);
    for (const result of results) {
      expect([200, 201, 409]).toContain(result.status);
      if (result.status !== 409) expect(result.body.coinsAwarded).toBe(5);
    }

    const ledger = await prisma.transaction.findMany({
      where: { businessId, customerId, referenceId: `payment:${id}`, type: 'EARN' },
    });
    expect(ledger).toHaveLength(1);
    const payment = await prisma.paymentTransaction.findUnique({ where: { id } });
    expect(payment?.rewardStatus).toBe('REWARDED');
    expect(payment?.coinsAwarded).toBe(5);
  });

  it('returns inbox summary and tab filtering', async () => {
    const summary = await api()
      .get(`/api/v1/businesses/${businessId}/payments/summary`)
      .set(as(ownerToken))
      .expect(200);
    expect(summary.body.todayDetected).toBeGreaterThan(0);
    expect(summary.body.todayCoinsAwarded).toBeGreaterThanOrEqual(10);

    const ignored = await api()
      .get(`/api/v1/businesses/${businessId}/payments?tab=IGNORED`)
      .set(as(ownerToken))
      .expect(200);
    expect(ignored.body.data.every((row: { status: string }) => row.status === 'IGNORED')).toBe(true);

    const notFound = await api()
      .get(`/api/v1/businesses/${businessId}/payments/00000000-0000-0000-0000-000000000000`)
      .set(as(ownerToken))
      .expect(404);
    expect(notFound.body.code).toBe('PAYMENT_NOT_FOUND');

    const providers = await api()
      .get(`/api/v1/businesses/${businessId}/payments/providers`)
      .set(as(ownerToken))
      .expect(200);
    expect(providers.body.data.length).toBeGreaterThan(5);
  });

  it('learns a full CBE payer name on manual verify+match and auto-rewards later reference-less payments', async () => {
    const payerName = 'Learned Payer One';
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(cbeNoRef({ customerName: payerName }));
    expect([200, 201]).toContain(created.status);
    expect(created.body.payment.status).toBe('PENDING');
    expect(created.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(created.body.payment.matchStatus).toBe('UNMATCHED');
    expect(created.body.payment.failureReason).toBe('PAYER_ALIAS_NOT_FOUND');
    expect(created.body.rewardCoins).toBeNull();
    const paymentId = created.body.payment.id as string;

    await prepareDualEvidence(paymentId);
    const matched = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/match`)
      .set(as(ownerToken))
      .send({ customerId });
    expect([200, 201]).toContain(matched.status);
    expect(matched.body.status).toBe('VERIFIED');
    expect(matched.body.rewardStatus).toBe('NOT_PROCESSED');
    expect(matched.body.matchStatus).toBe('MANUAL');

    const aliases = await api()
      .get(`/api/v1/businesses/${businessId}/payments/payer-aliases`)
      .set(as(ownerToken))
      .expect(200);
    const alias = aliases.body.data.find(
      (row: { normalizedName: string }) => row.normalizedName === payerName.toLowerCase(),
    );
    expect(alias).toMatchObject({
      displayName: payerName,
      status: 'ACTIVE',
      customerId,
      providerId: 'cbe',
    });

    const learnedAudit = await prisma.auditLog.findFirst({
      where: { action: 'payment.payer_alias_learned', entityId: alias.id },
    });
    expect(learnedAudit).not.toBeNull();

    const next = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(cbeNoRef({ customerName: '  LEARNED   PAYER ONE ', amountEtb: '500.00' }));
    expect([200, 201]).toContain(next.status);
    expect(next.body.rewardCoins).toBeNull();
    expect(next.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(next.body.payment.matchStatus).toBe('LEARNED_NAME');
    expect(next.body.payment.autoMatchedByName).toBe(true);
    expect(next.body.payment.payerAliasId).toBe(alias.id);
    expect(next.body.payment.customerId).toBe(customerId);
    expect(next.body.payment.coinsAwarded).toBe(0);

    const nextId = next.body.payment.id as string;
    const rewardedNext = await completeWithFs(nextId);
    expect(rewardedNext.body.status).toBe('REWARDED');
    expect(rewardedNext.body.verificationStatus).toBe('VERIFIED');
    expect(rewardedNext.body.coinsAwarded).toBe(5);
    const ledger = await prisma.transaction.findMany({
      where: { businessId, customerId, referenceId: `payment:${nextId}`, type: 'EARN' },
    });
    expect(ledger).toHaveLength(1);
    expect(ledger[0].coins).toBe(5);
  });

  it('matches every joined customer by normalized name and rechecks ambiguity at payment time', async () => {
    const payerName = 'Joined Name Payer';
    const customerA = await createCustomerWithWallet('+251911000401', 'joined name payer');
    const first = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(cbeNoRef({ customerName: payerName }));
    expect([200, 201]).toContain(first.status);
    expect(first.body.rewardCoins).toBeNull();
    expect(first.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(first.body.payment.matchStatus).toBe('LEARNED_NAME');
    expect(first.body.payment.customerId).toBe(customerA.id);
    expect((await completeWithFs(first.body.payment.id)).body.status).toBe('REWARDED');

    // A new customer joins later with the same normalized full name. The next
    // payment must stay pending instead of auto-matching the old alias.
    const customerB = await createCustomerWithWallet('+251911000402', '  JOINED   NAME   PAYER ');
    const walletBefore = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId: customerA.id, businessId } },
    });
    const blocked = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(cbeNoRef({ customerName: payerName, amountEtb: '500.00' }));
    expect([200, 201]).toContain(blocked.status);
    expect(blocked.body.rewardCoins).toBeNull();
    expect(blocked.body.payment.status).toBe('PENDING');
    expect(blocked.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(blocked.body.payment.matchStatus).toBe('UNMATCHED');
    expect(blocked.body.payment.customerId).toBeNull();
    expect(blocked.body.payment.failureReason).toBe('PAYER_ALIAS_AMBIGUOUS');

    const walletAfter = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId: customerA.id, businessId } },
    });
    expect(walletAfter?.balance).toBe(walletBefore?.balance);

    // The owner can still choose the correct customer manually.
    const paymentId = blocked.body.payment.id as string;
    await prepareDualEvidence(paymentId);
    const chosen = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/match`)
      .set(as(ownerToken))
      .send({ customerId: customerB.id });
    expect([200, 201]).toContain(chosen.status);
    expect(chosen.body.matchStatus).toBe('MANUAL');
    expect(chosen.body.customerId).toBe(customerB.id);
  });

  it('stores masked payer account digits with the alias and keeps differing digits pending', async () => {
    const payerName = 'Digits Match Payer';
    const alias = await learnPayerAlias(payerName, customerId, {
      payerAccountMasked: '1*******1234',
    });
    const aliases = await api()
      .get(`/api/v1/businesses/${businessId}/payments/payer-aliases`)
      .set(as(ownerToken))
      .expect(200);
    const saved = aliases.body.data.find(
      (row: { normalizedName: string }) => row.normalizedName === payerName.toLowerCase(),
    );
    expect(saved).toMatchObject({
      id: alias.id,
      payerAccountMasked: '1*******1234',
    });

    const walletBefore = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
    });
    const mismatch = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        cbeNoRef({
          customerName: payerName,
          payerAccountMasked: '1*******9999',
          amountEtb: '500.00',
        }),
      );
    expect([200, 201]).toContain(mismatch.status);
    expect(mismatch.body.rewardCoins).toBeNull();
    expect(mismatch.body.payment.status).toBe('PENDING');
    expect(mismatch.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(mismatch.body.payment.failureReason).toBe('PAYER_ACCOUNT_MISMATCH');

    const walletAfter = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
    });
    expect(walletAfter?.balance).toBe(walletBefore?.balance);

    const matching = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        cbeNoRef({
          customerName: payerName,
          payerAccountMasked: '1*******1234',
          amountEtb: '500.00',
        }),
      );
    expect([200, 201]).toContain(matching.status);
    expect(matching.body.rewardCoins).toBeNull();
    expect(matching.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(matching.body.payment.matchStatus).toBe('LEARNED_NAME');
    const matchingRewarded = await completeWithFs(matching.body.payment.id);
    expect(matchingRewarded.body.status).toBe('REWARDED');
    expect(matchingRewarded.body.coinsAwarded).toBe(5);
  });

  it('keeps transaction_ref payments on the existing path and does not learn aliases from phone matches', async () => {
    const before = await prisma.paymentPayerAlias.count({ where: { businessId } });
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          providerId: 'cbe',
          senderId: 'CBE',
          transactionRef: 'FT261229REF1',
          customerPhone: CUSTOMER_PHONE,
          customerName: 'Ref Payer Name',
          autoProcess: true,
        }),
      );
    expect([200, 201]).toContain(created.status);
    expect(created.body.rewardCoins).toBeNull();
    expect(created.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(created.body.payment.matchStatus).toBe('MATCHED');
    expect(created.body.payment.autoMatchedByName).toBe(false);
    expect(created.body.payment.payerAliasId).toBeNull();
    const createdRewarded = await completeWithFs(created.body.payment.id);
    expect(createdRewarded.body.status).toBe('REWARDED');
    expect(createdRewarded.body.coinsAwarded).toBe(5);

    expect(await prisma.paymentPayerAlias.count({ where: { businessId } })).toBe(before);
    expect(
      await prisma.paymentPayerAlias.findFirst({
        where: { businessId, normalizedName: 'ref payer name' },
      }),
    ).toBeNull();
  });

  it('keeps reference-less CBE payments pending with clear reasons when learned-name rules fail', async () => {
    const alias = await learnPayerAlias('Rule Check Payer', customerId);
    expect(alias.status).toBe('ACTIVE');
    const walletBefore = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
    });

    const overLimit = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(cbeNoRef({ customerName: 'Rule Check Payer', amountEtb: '1000.01' }));
    expect(overLimit.body.payment.status).toBe('PENDING');
    expect(overLimit.body.rewardCoins).toBeNull();
    expect(overLimit.body.payment.failureReason).toBe('NAME_MATCH_AMOUNT_LIMIT_EXCEEDED');

    const unofficial = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        cbeNoRef({
          customerName: 'Rule Check Payer',
          senderId: 'Commercial Bank of Ethiopia',
        }),
      );
    expect(unofficial.body.payment.failureReason).toBe('UNOFFICIAL_CBE_SENDER');

    const badName = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(cbeNoRef({ customerName: 'account' }));
    expect(badName.body.payment.failureReason).toBe('PAYER_NAME_NOT_FULL');

    const nonDistinctive = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(cbeNoRef({ customerName: 'Rule Check Payer', smsDistinctive: false }));
    expect(nonDistinctive.body.payment.failureReason).toBe('SMS_NOT_DISTINCTIVE');

    const noFingerprint = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        cbeNoRef({
          customerName: 'Rule Check Payer',
          smsFingerprint: undefined,
          clientKey: 'legacy-no-fp',
        }),
      );
    expect(noFingerprint.body.payment.failureReason).toBe('MISSING_SMS_FINGERPRINT');

    const unknownName = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(cbeNoRef({ customerName: 'Never Learned Payer' }));
    expect(unknownName.body.payment.failureReason).toBe('PAYER_ALIAS_NOT_FOUND');

    const autoOff = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(cbeNoRef({ customerName: 'Rule Check Payer', autoProcess: false }));
    expect(autoOff.body.payment.failureReason).toBe('AUTO_PROCESS_DISABLED');

    for (const response of [
      overLimit,
      unofficial,
      badName,
      nonDistinctive,
      noFingerprint,
      unknownName,
      autoOff,
    ]) {
      expect(response.body.payment.verificationStatus).toBe('UNVERIFIED');
      expect(response.body.payment.rewardStatus).toBe('NOT_PROCESSED');
      expect(response.body.payment.coinsAwarded).toBe(0);
      expect(response.body.rewardCoins).toBeNull();
    }
    const walletAfter = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
    });
    expect(walletAfter?.balance).toBe(walletBefore?.balance);
  });

  it('allows the owner to configure the learned-name amount limit', async () => {
    await learnPayerAlias('Limit Config Payer', customerId);
    const defaults = await api()
      .get(`/api/v1/businesses/${businessId}/payments/settings`)
      .set(as(ownerToken))
      .expect(200);
    expect(defaults.body.maxNameMatchAmountEtb).toBe('1000.00');

    const updated = await api()
      .patch(`/api/v1/businesses/${businessId}/payments/settings`)
      .set(as(ownerToken))
      .send({ maxNameMatchAmountEtb: '2000.00' })
      .expect(200);
    expect(updated.body.maxNameMatchAmountEtb).toBe('2000.00');

    try {
      const higher = await api()
        .post(`/api/v1/businesses/${businessId}/payments`)
        .set(as(ownerToken))
        .send(cbeNoRef({ customerName: 'Limit Config Payer', amountEtb: '1500.00' }));
      expect([200, 201]).toContain(higher.status);
      expect(higher.body.rewardCoins).toBeNull();
      expect(higher.body.payment.status).toBe('PENDING_CONFIRMATION');
      expect(higher.body.payment.matchStatus).toBe('LEARNED_NAME');
      const higherRewarded = await completeWithFs(higher.body.payment.id);
      expect(higherRewarded.body.status).toBe('REWARDED');
      expect(higherRewarded.body.coinsAwarded).toBe(15);

      const audit = await prisma.auditLog.findFirst({
        where: { action: 'payment.settings_updated', entityId: businessId },
      });
      expect(audit).not.toBeNull();
    } finally {
      await api()
        .patch(`/api/v1/businesses/${businessId}/payments/settings`)
        .set(as(ownerToken))
        .send({ maxNameMatchAmountEtb: '1000.00' })
        .expect(200);
    }
  });

  it('marks a name alias ambiguous on a second customer and never auto-matches it, then supports removal', async () => {
    const payerName = 'Ambiguous Payer Name';
    const customerA = await createCustomerWithWallet('+251911000301', 'Ambig Customer A');
    const customerB = await createCustomerWithWallet('+251911000302', 'Ambig Customer B');
    const alias = await learnPayerAlias(payerName, customerA.id);

    const refPayment = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          providerId: 'cbe',
          senderId: 'CBE',
          transactionRef: 'FT261229AMB1',
          customerPhone: undefined,
          customerName: payerName,
        }),
      );
    expect([200, 201]).toContain(refPayment.status);
    expect(refPayment.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(refPayment.body.payment.status).toBe('PENDING_CONFIRMATION');
    await prepareDualEvidence(refPayment.body.payment.id);

    const matched = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${refPayment.body.payment.id}/match`)
      .set(as(ownerToken))
      .send({ customerId: customerB.id });
    expect([200, 201]).toContain(matched.status);
    expect(matched.body.matchStatus).toBe('MANUAL');

    const aliases = await api()
      .get(`/api/v1/businesses/${businessId}/payments/payer-aliases`)
      .set(as(ownerToken))
      .expect(200);
    const ambiguous = aliases.body.data.find(
      (row: { normalizedName: string }) => row.normalizedName === payerName.toLowerCase(),
    );
    expect(ambiguous).toMatchObject({ id: alias.id, status: 'AMBIGUOUS', customerId: null });
    const ambiguousAudit = await prisma.auditLog.findFirst({
      where: { action: 'payment.payer_alias_ambiguous', entityId: alias.id },
    });
    expect(ambiguousAudit).not.toBeNull();

    const blocked = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(cbeNoRef({ customerName: payerName }));
    expect(blocked.body.payment.status).toBe('PENDING');
    expect(blocked.body.payment.failureReason).toBe('PAYER_ALIAS_AMBIGUOUS');
    expect(blocked.body.rewardCoins).toBeNull();

    const removed = await api()
      .delete(`/api/v1/businesses/${businessId}/payments/payer-aliases/${alias.id}`)
      .set(as(ownerToken))
      .expect(200);
    expect(removed.body.removed).toBe(true);
    const removedAudit = await prisma.auditLog.findFirst({
      where: { action: 'payment.payer_alias_removed', entityId: alias.id },
    });
    expect(removedAudit).not.toBeNull();

    const afterRemoval = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(cbeNoRef({ customerName: payerName }));
    expect(afterRemoval.body.payment.failureReason).toBe('PAYER_ALIAS_NOT_FOUND');
  });

  it('deduplicates reference-less rewards by SMS fingerprint across retries and phones', async () => {
    await learnPayerAlias('Fingerprint Payer', customerId);
    const fp = nextFingerprint();
    const first = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        cbeNoRef({
          customerName: 'Fingerprint Payer',
          smsFingerprint: fp,
          clientKey: 'phone-a',
        }),
      );
    expect([200, 201]).toContain(first.status);
    expect(first.body.rewardCoins).toBeNull();
    expect(first.body.payment.status).toBe('PENDING_CONFIRMATION');
    const paymentId = first.body.payment.id as string;
    const firstRewarded = await completeWithFs(paymentId);
    expect(firstRewarded.body.status).toBe('REWARDED');
    expect(firstRewarded.body.coinsAwarded).toBe(5);

    const walletAfterFirst = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
    });

    const second = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        cbeNoRef({
          customerName: 'Fingerprint Payer',
          smsFingerprint: fp,
          clientKey: 'phone-b',
          parserVersion: 'cbe-3',
        }),
      );
    expect([200, 201]).toContain(second.status);
    expect(second.body.duplicate).toBe(true);
    expect(second.body.payment.id).toBe(paymentId);
    expect(second.body.rewardCoins).toBe(5);

    const walletAfterSecond = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
    });
    expect(walletAfterSecond?.balance).toBe(walletAfterFirst?.balance);
    expect(
      await prisma.paymentTransaction.count({ where: { businessId, smsFingerprint: fp } }),
    ).toBe(1);
    expect(
      await prisma.transaction.findMany({
        where: { businessId, customerId, referenceId: `payment:${paymentId}`, type: 'EARN' },
      }),
    ).toHaveLength(1);

    // Two phones uploading the same SMS at the same time still award once.
    const concurrentFp = nextFingerprint();
    const walletBeforeConcurrent = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
    });
    const concurrent = await Promise.all([
      api()
        .post(`/api/v1/businesses/${businessId}/payments`)
        .set(as(ownerToken))
        .send(
          cbeNoRef({
            customerName: 'Fingerprint Payer',
            smsFingerprint: concurrentFp,
            clientKey: 'phone-c',
          }),
        ),
      api()
        .post(`/api/v1/businesses/${businessId}/payments`)
        .set(as(ownerToken))
        .send(
          cbeNoRef({
            customerName: 'Fingerprint Payer',
            smsFingerprint: concurrentFp,
            clientKey: 'phone-d',
          }),
        ),
    ]);
    for (const response of concurrent) {
      expect([200, 201]).toContain(response.status);
    }
    expect(concurrent.filter((response) => response.body.duplicate === false)).toHaveLength(1);
    expect(concurrent.filter((response) => response.body.duplicate === true)).toHaveLength(1);
    const concurrentPayment = concurrent.find((response) => response.body.duplicate === false)!;
    const concurrentId = concurrentPayment.body.payment.id as string;
    expect((await completeWithFs(concurrentId)).body.status).toBe('REWARDED');
    expect(
      await prisma.transaction.findMany({
        where: {
          businessId,
          customerId,
          referenceId: `payment:${concurrentId}`,
          type: 'EARN',
        },
      }),
    ).toHaveLength(1);
    const walletAfterConcurrent = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
    });
    expect(walletAfterConcurrent?.balance).toBe(
      (walletBeforeConcurrent?.balance ?? 0) + 5,
    );
  });

  it('reverses a wrong award with an append-only ledger adjustment, audit trail and idempotency', async () => {
    await learnPayerAlias('Reversal Payer', customerId);
    const before = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
    });
    const paid = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(cbeNoRef({ customerName: 'Reversal Payer', amountEtb: '500.00' }));
    expect([200, 201]).toContain(paid.status);
    expect(paid.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(paid.body.payment.matchStatus).toBe('LEARNED_NAME');
    const paymentId = paid.body.payment.id as string;
    const paidRewarded = await completeWithFs(paymentId);
    expect(paidRewarded.body.status).toBe('REWARDED');
    expect(paidRewarded.body.coinsAwarded).toBe(5);

    const reversed = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/reverse`)
      .set(as(ownerToken))
      .send({ reason: 'Matched to wrong customer' });
    expect([200, 201]).toContain(reversed.status);
    expect(reversed.body.status).toBe('REVERSED');
    expect(reversed.body.rewardStatus).toBe('REVERSED');
    expect(reversed.body.resolutionNote).toBe('Matched to wrong customer');

    const wallet = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
    });
    expect(wallet?.balance).toBe((before?.balance ?? 0) + 5 - 5);

    const reversalRows = await prisma.transaction.findMany({
      where: {
        businessId,
        customerId,
        referenceId: `payment-reversal:${paymentId}`,
        type: 'ADJUST',
      },
    });
    expect(reversalRows).toHaveLength(1);
    expect(reversalRows[0].coins).toBe(-5);
    expect(reversalRows[0].idempotencyKey).toBe(`payment-reversal:${paymentId}`);

    const reverseAudit = await prisma.auditLog.findFirst({
      where: { action: 'payment.reward_reversed', entityId: paymentId },
    });
    const coinsAudit = await prisma.auditLog.findFirst({
      where: { action: 'coins.reversed', entityId: reversalRows[0].id },
    });
    expect(reverseAudit).not.toBeNull();
    expect(coinsAudit).not.toBeNull();

    const repeat = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/reverse`)
      .set(as(ownerToken))
      .send({ reason: 'Matched to wrong customer' });
    expect([200, 201]).toContain(repeat.status);
    expect(repeat.body.status).toBe('REVERSED');
    const walletAfterRepeat = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
    });
    expect(walletAfterRepeat?.balance).toBe(wallet?.balance);
    expect(
      await prisma.transaction.count({
        where: { businessId, customerId, referenceId: `payment-reversal:${paymentId}` },
      }),
    ).toBe(1);

    const processAfterReverse = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${paymentId}/process`)
      .set(as(ownerToken));
    expect(processAfterReverse.status).toBe(409);
    expect(processAfterReverse.body.code).toBe('PAYMENT_REVERSED');
  });

  it('enforces tenant isolation on payment settings, aliases and reversal', async () => {
    await api()
      .get(`/api/v1/businesses/${businessId}/payments/settings`)
      .set(as(otherOwnerToken))
      .expect(403);
    await api()
      .patch(`/api/v1/businesses/${businessId}/payments/settings`)
      .set(as(otherOwnerToken))
      .send({ maxNameMatchAmountEtb: '2000.00' })
      .expect(403);
    await api()
      .get(`/api/v1/businesses/${businessId}/payments/payer-aliases`)
      .set(as(otherOwnerToken))
      .expect(403);
    await api()
      .delete(
        `/api/v1/businesses/${businessId}/payments/payer-aliases/00000000-0000-0000-0000-000000000000`,
      )
      .set(as(otherOwnerToken))
      .expect(403);
    await api()
      .post(
        `/api/v1/businesses/${businessId}/payments/00000000-0000-0000-0000-000000000000/reverse`,
      )
      .set(as(otherOwnerToken))
      .send({ reason: 'Not allowed' })
      .expect(403);
  });

  it('stores older payloads without direction/statusHint as PENDING and never auto-rewards them', async () => {
    const ref = 'LEGACYOMIT0001';
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          transactionRef: ref,
          direction: undefined,
          statusHint: undefined,
          autoProcess: true,
        }),
      )
      .expect(201);
    expect(created.body.payment.status).toBe('PENDING');
    expect(created.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(created.body.payment.failureReason).toBe('LEGACY_PAYLOAD_OWNER_REVIEW');
    expect(created.body.rewardCoins).toBeNull();
    const row = await prisma.paymentTransaction.findUniqueOrThrow({
      where: { id: created.body.payment.id },
    });
    expect(row.rewardStatus).toBe('NOT_PROCESSED');
    expect((row.metadata as Record<string, unknown>).legacyPayload).toBe(true);
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${row.id}`, type: 'EARN' },
      }),
    ).toBe(0);
  });

  it('reports deterministic ingest outcomes for the four anonymized real-SMS fixtures', async () => {
    const fixtures = [
      {
        name: 'Telebirr',
        body: payload({
          providerId: 'telebirr',
          senderId: '127',
          transactionRef: 'TST4A1AA1A',
          amountEtb: '1250.00',
          transactionAt: '2026-12-28T11:59:35.000Z',
          customerPhone: undefined,
          customerName: undefined,
          payerAccountMasked: '25191****000',
          receiverName: 'TEST HOTEL',
          receiverAccount: undefined,
          senderName: undefined,
          receiptUrl: undefined,
          autoProcess: true,
        }),
        status: 'PENDING_CONFIRMATION',
        verification: 'UNVERIFIED',
        reason: 'CUSTOMER_EVIDENCE_PENDING',
      },
      {
        name: 'Awash',
        body: payload({
          providerId: 'awash',
          senderId: 'Awash Bank',
          transactionRef: '261227000000000',
          amountEtb: '2100.00',
          transactionAt: '2026-12-27T18:45:26.000Z',
          customerPhone: undefined,
          customerName: 'TEST PAYER NAME',
          payerAccountMasked: undefined,
          receiverName: undefined,
          receiverAccount: undefined,
          senderName: undefined,
          receiptUrl: 'https://awashpay.awashbank.com:8225/-TESTTOKEN-000000',
          autoProcess: true,
        }),
        status: 'PENDING',
        verification: 'UNVERIFIED',
        reason: 'RECEIVER_NOT_IDENTIFIED',
      },
      {
        name: 'Dashen',
        body: payload({
          providerId: 'dashen',
          senderId: 'DashenBank',
          transactionRef: undefined,
          amountEtb: '19000.00',
          transactionAt: '2026-12-28T07:09:44.000Z',
          customerPhone: undefined,
          customerName: undefined,
          payerAccountMasked: undefined,
          receiverName: undefined,
          receiverAccount: '1234******000',
          senderName: undefined,
          receiptUrl: undefined,
          autoProcess: true,
        }),
        status: 'PENDING',
        verification: 'UNVERIFIED',
        reason: 'RECEIVER_MATCH_UNVERIFIED',
      },
      {
        name: 'ZamZam',
        body: payload({
          providerId: 'zamzam',
          senderId: 'ZamZam Bank',
          transactionRef: '000000000',
          amountEtb: '4930.00',
          transactionAt: '2026-12-28T08:00:00.000Z',
          transactionDate: '2026-12-28',
          transactionTimeUnknown: true,
          customerPhone: undefined,
          customerName: undefined,
          payerAccountMasked: undefined,
          receiverName: 'TEST HOTEL',
          receiverAccount: '*******000000',
          senderName: 'TEST HOTEL',
          receiptUrl: 'https://receipt.zamzambank.com.et/receipt/000000000',
          autoProcess: true,
        }),
        status: 'PENDING',
        verification: 'UNVERIFIED',
        reason: 'BUSINESS_NAME_PAYER_NOT_CUSTOMER',
      },
    ];

    for (const fixture of fixtures) {
      const res = await api()
        .post(`/api/v1/businesses/${businessId}/payments`)
        .set(as(ownerToken))
        .send(fixture.body);
      expect([200, 201]).toContain(res.status);
      expect(res.body.payment.status).toBe(fixture.status);
      expect(res.body.payment.verificationStatus).toBe(fixture.verification);
      expect(res.body.payment.failureReason).toBe(fixture.reason);
      expect(res.body.rewardCoins).toBeNull();
    }

    const zam = await prisma.paymentTransaction.findFirstOrThrow({
      where: { businessId, providerId: 'zamzam', transactionRef: '000000000' },
    });
    const zamMeta = zam.metadata as Record<string, unknown>;
    expect(zamMeta.transactionTimeUnknown).toBe(true);
    expect(zamMeta.transactionDate).toBe('2026-12-28');
    expect(zamMeta.businessNamePayer).toBe(true);
  });

  it('requires receiver evidence to match the business before auto-rewarding', async () => {
    const wrongName = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          transactionRef: 'WRONGRECEIVERNAME1',
          receiverName: 'Other Hotel',
          receiverAccount: '1000123456789',
          autoProcess: true,
        }),
      )
      .expect(201);
    expect(wrongName.body.payment.status).toBe('PENDING');
    expect(wrongName.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(wrongName.body.payment.failureReason).toBe('TELEBIRR_RECEIVER_ACCOUNT_MISMATCH');
    expect(wrongName.body.rewardCoins).toBeNull();

    const missing = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          transactionRef: 'MISSINGRECEIVERINFO1',
          receiverName: undefined,
          receiverAccount: undefined,
          autoProcess: true,
        }),
      )
      .expect(201);
    expect(missing.body.payment.status).toBe('PENDING');
    expect(missing.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(missing.body.payment.failureReason).toBe('TELEBIRR_RECEIVER_ACCOUNT_AMBIGUOUS');
    expect(missing.body.rewardCoins).toBeNull();

    const hintOnly = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          transactionRef: 'MASKEDONLYRECEIVER1',
          receiverName: undefined,
          receiverAccount: '1*******6789',
          autoProcess: true,
        }),
      )
      .expect(201);
    expect(hintOnly.body.payment.status).toBe('PENDING');
    expect(hintOnly.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(hintOnly.body.payment.failureReason).toBe('TELEBIRR_RECEIVER_ACCOUNT_AMBIGUOUS');
    expect(hintOnly.body.rewardCoins).toBeNull();
  });

  it('verifies an official receipt link server-side and rewards only when SMS fields match', async () => {
    const ref = 'RECEIPTOK0001';
    const link = receiptUrl(ref);
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          transactionRef: ref,
          amountEtb: '500.00',
          transactionAt: '2026-12-29T09:00:00.000Z',
          receiptUrl: link,
          autoProcess: true,
        }),
      )
      .expect(201);
    expect(created.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(created.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(created.body.rewardCoins).toBeNull();
    expect(created.body.payment.receiptUrl).toBe(link);
    const row = await prisma.paymentTransaction.findUniqueOrThrow({
      where: { id: created.body.payment.id },
    });
    const metadata = row.metadata as Record<string, unknown>;
    expect(metadata.receiptUrl).toBe(link);
    expect(metadata.receipt).toMatchObject({
      status: 'PARSED',
      host: 'receipts.tele.test',
      conflicts: [],
    });
    const rewarded = await completeWithFs(created.body.payment.id);
    expect(rewarded.body.status).toBe('REWARDED');
    expect(rewarded.body.coinsAwarded).toBe(5);
  });

  it('keeps receipt fetch/parse failures and receipt field mismatches pending, never verified', async () => {
    const cases: Array<{ ref: string; url: string; code: string }> = [
      {
        ref: 'RECEIPTAMOUNT01',
        url: receiptUrl('RECEIPTAMOUNT01', { amount: '999.00' }),
        code: 'RECEIPT_AMOUNT_MISMATCH',
      },
      {
        ref: 'RECEIPTREFMISM1',
        url: receiptUrl('DIFFERENTREF001'),
        code: 'RECEIPT_REFERENCE_MISMATCH',
      },
      {
        ref: 'RECEIPTTIMEMIS1',
        url: receiptUrl('RECEIPTTIMEMIS1', { time: '2026-12-29T07:00:00.000Z' }),
        code: 'RECEIPT_TIME_MISMATCH',
      },
      {
        ref: 'RECEIPTRECEIVER1',
        url: receiptUrl('RECEIPTRECEIVER1', { receiver: 'Other Hotel', receiverAccount: '1000123456789' }),
        code: 'RECEIPT_RECEIVER_MISMATCH',
      },
      {
        ref: 'RECEIPTUNREAD1',
        url: receiptUrl('RECEIPTUNREAD1', { path: '/unreadable' }),
        code: 'RECEIPT_UNREADABLE',
      },
      {
        ref: 'RECEIPTREDIR001',
        url: receiptUrl('RECEIPTREDIR001', { path: '/redirect' }),
        code: 'RECEIPT_REDIRECT_BLOCKED',
      },
      {
        ref: 'RECEIPTEVIL0001',
        url: 'https://receipts.tele.test.evil.test/ok?ref=RECEIPTEVIL0001',
        code: 'RECEIPT_HOST_NOT_ALLOWED',
      },
    ];
    for (const item of cases) {
      const response = await api()
        .post(`/api/v1/businesses/${businessId}/payments`)
        .set(as(ownerToken))
        .send(
          payload({
            transactionRef: item.ref,
            transactionAt: '2026-12-29T09:00:00.000Z',
            receiptUrl: item.url,
            autoProcess: true,
          }),
        )
        .expect(201);
      expect(response.body.payment.status).toBe('PENDING');
      expect(response.body.payment.verificationStatus).toBe('UNVERIFIED');
      expect(response.body.payment.failureReason).toBe(item.code);
      expect(response.body.rewardCoins).toBeNull();
    }
  });

  it('stores EBirr parser classification/template/confidence and keeps missing receiver evidence pending', async () => {
    const ref = '803054471133';
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          providerId: 'ebirr',
          senderId: '-EBIRR-KAAFI-',
          transactionRef: ref,
          amountEtb: '5',
          transactionAt: '2026-12-30T15:14:35.000Z',
          customerPhone: '+251980030903',
          customerName: 'Ibrahim kamil Ibrahim',
          receiverName: undefined,
          receiverAccount: undefined,
          receiptUrl: undefined,
          direction: 'CREDIT',
          statusHint: 'SUCCESS',
          classification: 'INCOMING_PAYMENT',
          parserTemplate: 'ebirr-kaafi-ref-confirmed-v1',
          parserConfidence: 0.99,
          currency: 'ETB',
          autoProcess: true,
        }),
      )
      .expect(201);
    expect(created.body.payment).toMatchObject({
      providerId: 'ebirr',
      transactionRef: ref,
      customerName: 'Ibrahim kamil Ibrahim',
      customerPhone: '+251980030903',
      receiverName: null,
      receiverAccountMasked: null,
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'RECEIVER_NOT_IDENTIFIED',
      classification: 'INCOMING_PAYMENT',
      parserTemplate: 'ebirr-kaafi-ref-confirmed-v1',
      parserConfidence: 0.99,
      currency: 'ETB',
    });
    expect(created.body.rewardCoins).toBeNull();

    const row = await prisma.paymentTransaction.findUniqueOrThrow({
      where: { id: created.body.payment.id },
    });
    const meta = row.metadata as Record<string, unknown>;
    expect(meta.classification).toBe('INCOMING_PAYMENT');
    expect(meta.parserTemplate).toBe('ebirr-kaafi-ref-confirmed-v1');
    expect(meta.parserConfidence).toBe(0.99);
    expect(meta.currency).toBe('ETB');

    // Outgoing/failed/reversal classifications never enter the reward flow.
    const rejected = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          providerId: 'ebirr',
          senderId: 'EBIRR',
          transactionRef: 'EBOUTGOING01',
          classification: 'OUTGOING_PAYMENT',
          direction: 'CREDIT',
          statusHint: 'SUCCESS',
        }),
      )
      .expect(422);
    expect(rejected.body.code).toBe('SMS_NOT_INCOMING_PAYMENT');

    // Low parser confidence is held for owner review even when reference
    // and receiver evidence otherwise look valid.
    const lowConfidence = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          providerId: 'ebirr',
          senderId: 'EBIRR',
          transactionRef: 'EBLOWCONF0001',
          classification: 'INCOMING_PAYMENT',
          parserTemplate: 'ebirr-generic-incoming-v1',
          parserConfidence: 0.4,
          autoProcess: true,
        }),
      )
      .expect(201);
    expect(lowConfidence.body.payment.status).toBe('PENDING');
    expect(lowConfidence.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(lowConfidence.body.payment.failureReason).toBe('LOW_PARSER_CONFIDENCE');
    expect(lowConfidence.body.rewardCoins).toBeNull();
  });

  it('verifies EBirr payments only when receiver evidence matches the registered receiving account', async () => {
    const verified = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          providerId: 'ebirr',
          senderId: 'EBIRR',
          transactionRef: '803054471150',
          amountEtb: '5.00',
          transactionAt: '2026-12-30T15:14:35.000Z',
          customerPhone: '+251980030903',
          customerName: 'Ibrahim Kamil',
          receiverName: 'Payment Hotel',
          receiverAccount: '1000123456789',
          direction: 'CREDIT',
          statusHint: 'SUCCESS',
          classification: 'INCOMING_PAYMENT',
          parserTemplate: 'ebirr-credited-account-v1',
          parserConfidence: 0.95,
          currency: 'ETB',
          deviceId: EBIRR_DEVICE_ID,
          autoProcess: true,
        }),
      )
      .expect(201);
    expect(verified.body.payment.status).toBe('PENDING_CONFIRMATION');
    expect(verified.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(verified.body.payment.receiverMatchStatus).toBe('VERIFIED');
    expect(verified.body.payment.failureReason).toBe('CUSTOMER_EVIDENCE_PENDING');

    const duplicate = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          providerId: 'ebirr',
          senderId: 'EBIRR',
          transactionRef: '803054471150',
          amountEtb: '5.00',
          transactionAt: '2026-12-30T15:14:35.000Z',
          customerPhone: '+251980030903',
          customerName: 'Ibrahim Kamil',
          receiverName: 'Payment Hotel',
          receiverAccount: '1000123456789',
          direction: 'CREDIT',
          statusHint: 'SUCCESS',
          classification: 'INCOMING_PAYMENT',
          parserTemplate: 'ebirr-credited-account-v1',
          parserConfidence: 0.95,
          currency: 'ETB',
          deviceId: EBIRR_DEVICE_ID,
          autoProcess: true,
        }),
      );
    expect([200, 201]).toContain(duplicate.status);
    expect(duplicate.body.duplicate).toBe(true);

    const mismatched = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(
        payload({
          providerId: 'ebirr',
          senderId: 'EBIRR',
          transactionRef: '803054471151',
          amountEtb: '5.00',
          transactionAt: '2026-12-30T15:14:35.000Z',
          customerPhone: '+251980030903',
          customerName: 'Ibrahim Kamil',
          receiverName: 'Someone Else',
          receiverAccount: '9999999999999',
          direction: 'CREDIT',
          statusHint: 'SUCCESS',
          classification: 'INCOMING_PAYMENT',
          parserTemplate: 'ebirr-credited-account-v1',
          parserConfidence: 0.95,
          currency: 'ETB',
          deviceId: EBIRR_DEVICE_ID,
          autoProcess: true,
        }),
      )
      .expect(201);
    expect(mismatched.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(mismatched.body.payment.failureReason).toBe('RECEIVER_ACCOUNT_MISMATCH');
    expect(mismatched.body.rewardCoins).toBeNull();
  });

  it('parses the real EBirr KAAFI SMS through legacy /sms/ingest', async () => {
    const response = await api()
      .post('/api/v1/sms/ingest')
      .set(as(ownerToken))
      .send({
        businessId,
        sender: '-EBIRR-KAAFI-',
        body:
          '[–EBIRR-KAAFI–] Ref:803054471140\n' +
          'Confirmed. ETB5 Received from Ibrahim kamil Ibrahim (980030903), Date: 30/12/26 18:14:35',
        receivedAt: '2026-12-30T15:14:35.000Z',
        deviceId: EBIRR_DEVICE_ID,
      })
      .expect(200);
    expect(response.body.payment).toMatchObject({
      providerId: 'ebirr',
      transactionRef: '803054471140',
      customerName: 'Ibrahim kamil Ibrahim',
      customerPhone: '+251980030903',
      classification: 'INCOMING_PAYMENT',
      parserTemplate: 'ebirr-kaafi-ref-confirmed-v1',
      currency: 'ETB',
      hasRawSms: true,
    });
    expect(new Date(response.body.payment.transactionAt).toISOString()).toBe(
      '2026-12-30T15:14:35.000Z',
    );
    expect(Number(response.body.payment.amountEtb)).toBe(5);

    const withReceiver = await api()
      .post('/api/v1/sms/ingest')
      .set(as(ownerToken))
      .send({
        businessId,
        sender: 'EBIRR',
        body:
          'EBIRR: ETB 12.50 credited to Payment Hotel account 1000123456789 ' +
          'from Ibrahim Kamil (980030903) on 30/12/26 18:14:35 Ref: 803054471141',
        receivedAt: '2026-12-30T15:14:35.000Z',
        deviceId: EBIRR_DEVICE_ID,
      })
      .expect(200);
    expect(withReceiver.body.payment).toMatchObject({
      providerId: 'ebirr',
      transactionRef: '803054471141',
      receiverName: 'Payment Hotel',
      receiverAccountMasked: '****6789',
      receiverMatchStatus: 'VERIFIED',
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      classification: 'INCOMING_PAYMENT',
      parserTemplate: 'ebirr-credited-account-v1',
      currency: 'ETB',
    });
    expect(withReceiver.body.payment.failureReason).toBe('CUSTOMER_EVIDENCE_PENDING');
    expect(withReceiver.body.rewardCoins).toBeNull();

    const missingDate = await api()
      .post('/api/v1/sms/ingest')
      .set(as(ownerToken))
      .send({
        businessId,
        sender: 'EBIRR',
        body:
          'EBIRR: ETB 7.00 credited to Payment Hotel account 1000123456789 ' +
          'from Ibrahim Kamil (980030903) Ref: 803054471142',
        receivedAt: '2026-12-30T15:14:35.000Z',
        deviceId: EBIRR_DEVICE_ID,
      })
      .expect(200);
    expect(missingDate.body.payment).toMatchObject({
      providerId: 'ebirr',
      transactionRef: '803054471142',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'MISSING_DATE',
      parserReason: 'MISSING_DATE',
    });
    expect(missingDate.body.rewardCoins).toBeNull();
  });

  it('queues unknown EBirr SMS for owner review without creating a payment or reward', async () => {
    const before = await prisma.paymentTransaction.count({ where: { businessId } });
    const queued = await api()
      .post(`/api/v1/businesses/${businessId}/payments/sms-reviews`)
      .set(as(ownerToken))
      .send({
        senderId: 'EBIRR',
        rawSms: 'EBIRR: Your EBirr balance is ETB 500.00. Visit our app for offers.',
        receivedAt: '2026-12-30T15:20:00.000Z',
      });
    expect([200, 201]).toContain(queued.status);
    expect(queued.body).toMatchObject({
      providerId: 'ebirr',
      classification: 'UNKNOWN',
      matchedTemplate: 'ebirr-unknown-v1',
      status: 'PENDING',
      rawSms: 'EBIRR: Your EBirr balance is ETB 500.00. Visit our app for offers.',
    });
    expect(queued.body.parserConfidence).toBe(0);

    const duplicate = await api()
      .post(`/api/v1/businesses/${businessId}/payments/sms-reviews`)
      .set(as(ownerToken))
      .send({
        senderId: 'EBIRR',
        rawSms: 'EBIRR: Your EBirr balance is ETB 500.00. Visit our app for offers.',
        receivedAt: '2026-12-30T15:20:00.000Z',
      });
    expect([200, 201]).toContain(duplicate.status);
    expect(duplicate.body.id).toBe(queued.body.id);

    const list = await api()
      .get(`/api/v1/businesses/${businessId}/payments/sms-reviews?status=PENDING`)
      .set(as(ownerToken))
      .expect(200);
    expect(list.body.data.some((row: { id: string }) => row.id === queued.body.id)).toBe(true);

    const resolved = await api()
      .patch(`/api/v1/businesses/${businessId}/payments/sms-reviews/${queued.body.id}`)
      .set(as(ownerToken))
      .send({ status: 'REVIEWED', note: 'Checked; not a payment.' })
      .expect(200);
    expect(resolved.body).toMatchObject({
      status: 'REVIEWED',
      resolutionNote: 'Checked; not a payment.',
    });

    await api()
      .get(`/api/v1/businesses/${businessId}/payments/sms-reviews`)
      .set(as(otherOwnerToken))
      .expect(403);

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'payment.sms_review_resolved', entityId: queued.body.id },
    });
    expect(audit).not.toBeNull();
    expect(await prisma.paymentTransaction.count({ where: { businessId } })).toBe(before);

    // Legacy ingest of an unknown EBirr message queues it and is rejected.
    const legacyUnknown = await api()
      .post('/api/v1/sms/ingest')
      .set(as(ownerToken))
      .send({
        businessId,
        sender: 'EBIRR',
        body: 'EBIRR: Welcome to EBirr. Download our app today.',
        receivedAt: '2026-12-30T15:21:00.000Z',
      })
      .expect(422);
    expect(legacyUnknown.body.code).toBe('SMS_NOT_INCOMING_PAYMENT');
    const queuedList = await api()
      .get(`/api/v1/businesses/${businessId}/payments/sms-reviews`)
      .set(as(ownerToken))
      .expect(200);
    expect(
      queuedList.body.data.some(
        (row: { rawSms: string }) => row.rawSms === 'EBIRR: Welcome to EBirr. Download our app today.',
      ),
    ).toBe(true);
  });

  it('rewards only once when two requests submit the same receipt payment concurrently', async () => {
    const ref = 'RECEIPTCONC001';
    const body = payload({
      transactionRef: ref,
      transactionAt: '2026-12-29T09:00:00.000Z',
      receiptUrl: receiptUrl(ref),
      autoProcess: true,
    });
    const responses = await Promise.all([
      api().post(`/api/v1/businesses/${businessId}/payments`).set(as(ownerToken)).send(body),
      api().post(`/api/v1/businesses/${businessId}/payments`).set(as(ownerToken)).send(body),
    ]);
    for (const response of responses) expect([200, 201]).toContain(response.status);
    const rows = await prisma.paymentTransaction.findMany({
      where: { businessId, providerId: 'telebirr', transactionRef: ref },
    });
    const payment = rows.find((row) => row.status !== 'DUPLICATE');
    expect(payment).toBeTruthy();
    const completed = await completeWithFs(payment!.id);
    expect(completed.body.status).toBe('REWARDED');
    expect(
      await prisma.transaction.count({
        where: { businessId, referenceId: `payment:${payment!.id}`, type: 'EARN' },
      }),
    ).toBe(1);
    const fresh = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: payment!.id } });
    expect(fresh.rewardStatus).toBe('REWARDED');
    expect(fresh.coinsAwarded).toBe(5);
  });
});
