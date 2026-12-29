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
    direction: 'CREDIT',
    statusHint: 'SUCCESS',
    ...overrides,
  });

  beforeAll(async () => {
    prisma = new PrismaService({ getOrThrow: () => TEST_URL } as unknown as ConfigService);
    await prisma.$connect();
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "payment_transactions", "audit_logs", "fraud_flags", "transactions",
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

    const otherBusiness = await prisma.business.create({
      data: { ownerId: otherOwner.id, name: 'Other Hotel', status: 'ACTIVE' },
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

    ownerToken = (
      await api().post('/api/v1/auth/login').send({ email: OWNER_EMAIL, password: PASSWORD }).expect(200)
    ).body.accessToken;
    otherOwnerToken = (
      await api()
        .post('/api/v1/auth/login')
        .send({ email: OTHER_OWNER_EMAIL, password: PASSWORD })
        .expect(200)
    ).body.accessToken;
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
      .expect(200);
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
      .expect(403);
  });

  it('verifies + rewards a matched payment using server coin rules, idempotently', async () => {
    const ref = 'REWARD12345';
    const first = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: ref, autoProcess: true }))
      .expect(200);

    expect(first.body.duplicate).toBe(false);
    expect(first.body.rewardCoins).toBe(5); // 500 ETB / 100 ETB-per-coin
    expect(first.body.payment.status).toBe('REWARDED');
    expect(first.body.payment.verificationStatus).toBe('VERIFIED');
    expect(first.body.payment.matchStatus).toBe('MATCHED');
    expect(first.body.payment.rewardStatus).toBe('AWARDED');
    expect(first.body.payment.coinsAwarded).toBe(5);
    expect(first.body.payment.customerId).toBe(customerId);

    // Duplicate SMS (same provider reference) never awards coins twice.
    const duplicate = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: ref, autoProcess: true, idempotencyKey: undefined }))
      .expect(200);
    expect(duplicate.body.duplicate).toBe(true);

    // Re-running process returns the original reward.
    const replay = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${first.body.payment.id}/process`)
      .set(as(ownerToken))
      .expect(200);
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
      .expect(200);
    expect(untrusted.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(untrusted.body.payment.status).toBe('PENDING');
    expect(untrusted.body.rewardCoins).toBeNull();

    const noRef = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: undefined, clientKey: 'sms-no-ref-1', autoProcess: true }))
      .expect(200);
    expect(noRef.body.payment.verificationStatus).toBe('UNVERIFIED');
    expect(noRef.body.payment.rewardStatus).toBe('NOT_AWARDED');

    await api()
      .post(`/api/v1/businesses/${businessId}/payments/${noRef.body.payment.id}/process`)
      .set(as(ownerToken))
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('PAYMENT_NOT_VERIFIED'));
  });

  it('leaves unknown customers unmatched, then supports manual match and process', async () => {
    const ref = 'UNMATCH12345';
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: ref, customerPhone: SECOND_CUSTOMER_PHONE, customerName: 'New Person' }))
      .expect(200);
    expect(created.body.payment.matchStatus).toBe('UNMATCHED');
    expect(created.body.payment.status).toBe('PENDING_CUSTOMER_MATCH');
    expect(created.body.payment.rewardStatus).toBe('NOT_AWARDED');

    // Add the customer using the existing customer API, then match and reward.
    const added = await api()
      .post(`/api/v1/businesses/${businessId}/customers`)
      .set(as(ownerToken))
      .send({ phone: SECOND_CUSTOMER_PHONE, fullName: 'New Person' })
      .expect(200);

    const matched = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${created.body.payment.id}/match`)
      .set(as(ownerToken))
      .send({ customerId: added.body.customer.id })
      .expect(200);
    expect(matched.body.matchStatus).toBe('MANUAL');
    expect(matched.body.status).toBe('VERIFIED');

    const rewarded = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${created.body.payment.id}/process`)
      .set(as(ownerToken))
      .expect(200);
    expect(rewarded.body.coinsAwarded).toBe(5);
    expect(rewarded.body.payment.status).toBe('REWARDED');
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
      .expect(200);
    expect(created.body.payment.matchStatus).toBe('UNMATCHED');
    expect(created.body.payment.customerId).toBeNull();
    expect(created.body.payment.status).toBe('PENDING_CUSTOMER_MATCH');
  });

  it('handles manual verification and ignore decisions with audits', async () => {
    const verify = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ senderId: 'random-sender', customerPhone: CUSTOMER_PHONE }))
      .expect(200);
    expect(verify.body.payment.verificationStatus).toBe('UNVERIFIED');

    const approved = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${verify.body.payment.id}/verify`)
      .set(as(ownerToken))
      .send({ approved: true, note: 'Checked bank statement' })
      .expect(200);
    expect(approved.body.verificationStatus).toBe('VERIFIED');
    expect(approved.body.status).toBe('VERIFIED');

    const ignored = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${verify.body.payment.id}/ignore`)
      .set(as(ownerToken))
      .send({ reason: 'Duplicate personal transfer' })
      .expect(200);
    expect(ignored.body.status).toBe('IGNORED');

    const audit = await prisma.auditLog.findFirst({
      where: { entityId: verify.body.payment.id, action: 'payment.ignored' },
    });
    expect(audit).not.toBeNull();
  });

  it('auto-processes after manual match and after manual verify when requested', async () => {
    const phone = '+251911000205';
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: 'AUTOMATCH12345', customerPhone: phone, customerName: 'Auto Match' }))
      .expect(200);
    expect(created.body.payment.status).toBe('PENDING_CUSTOMER_MATCH');

    const added = await api()
      .post(`/api/v1/businesses/${businessId}/customers`)
      .set(as(ownerToken))
      .send({ phone, fullName: 'Auto Match' })
      .expect(200);

    const matched = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${created.body.payment.id}/match`)
      .set(as(ownerToken))
      .send({ customerId: added.body.customer.id, autoProcess: true })
      .expect(200);
    expect(matched.body.status).toBe('REWARDED');
    expect(matched.body.rewardStatus).toBe('AWARDED');
    expect(matched.body.coinsAwarded).toBe(5);

    // Manual verification with autoProcess rewards an already-matched payment.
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
      .expect(200);
    expect(verified.body.payment.verificationStatus).toBe('UNVERIFIED');

    const approved = await api()
      .post(`/api/v1/businesses/${businessId}/payments/${verified.body.payment.id}/verify`)
      .set(as(ownerToken))
      .send({ approved: true, autoProcess: true, note: 'Verified statement' })
      .expect(200);
    expect(approved.body.verificationStatus).toBe('VERIFIED');
    expect(approved.body.status).toBe('REWARDED');
    expect(approved.body.coinsAwarded).toBe(5);
  });

  it('matches equivalent Ethiopian phone formats and treats wallet-less clients as unmatched', async () => {
    const formatted = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: 'PHONEFMT12345', customerPhone: '0911000201' }))
      .expect(200);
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
      .expect(200);
    expect(walletless.body.payment.matchStatus).toBe('UNMATCHED');
    expect(walletless.body.payment.status).toBe('PENDING_CUSTOMER_MATCH');
  });

  it('never rewards a payment for an inactive business', async () => {
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: 'SUSPENDED12345' }))
      .expect(200);
    expect(created.body.payment.status).toBe('VERIFIED');

    await prisma.business.update({ where: { id: businessId }, data: { status: 'SUSPENDED' } });
    try {
      await api()
        .post(`/api/v1/businesses/${businessId}/payments/${created.body.payment.id}/process`)
        .set(as(ownerToken))
        .expect(422)
        .expect((res) => expect(res.body.code).toBe('BUSINESS_NOT_ACTIVE'));
      const failed = await prisma.paymentTransaction.findUnique({
        where: { id: created.body.payment.id as string },
      });
      expect(failed?.status).toBe('FAILED');
      expect(failed?.failureReason).toBe('BUSINESS_NOT_ACTIVE');
    } finally {
      await prisma.business.update({ where: { id: businessId }, data: { status: 'ACTIVE' } });
    }
  });

  it('protects concurrent duplicate processing with the append-only ledger', async () => {
    const created = await api()
      .post(`/api/v1/businesses/${businessId}/payments`)
      .set(as(ownerToken))
      .send(payload({ transactionRef: 'CONCURRENT12345' }))
      .expect(200);
    const id = created.body.payment.id as string;

    const results = await Promise.all([
      api().post(`/api/v1/businesses/${businessId}/payments/${id}/process`).set(as(ownerToken)),
      api().post(`/api/v1/businesses/${businessId}/payments/${id}/process`).set(as(ownerToken)),
    ]);
    for (const result of results) {
      expect([200, 409]).toContain(result.status);
      if (result.status === 200) expect(result.body.coinsAwarded).toBe(5);
    }

    const ledger = await prisma.transaction.findMany({
      where: { businessId, customerId, referenceId: `payment:${id}`, type: 'EARN' },
    });
    expect(ledger).toHaveLength(1);
    const payment = await prisma.paymentTransaction.findUnique({ where: { id } });
    expect(payment?.rewardStatus).toBe('AWARDED');
    expect(payment?.coinsAwarded).toBe(5);
  });

  it('returns inbox summary and tab filtering', async () => {
    const summary = await api()
      .get(`/api/v1/businesses/${businessId}/payments/summary`)
      .set(as(ownerToken))
      .expect(200);
    expect(summary.body.todayDetected).toBeGreaterThan(0);
    expect(summary.body.todayCoinsAwarded).toBeGreaterThanOrEqual(15);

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
});
