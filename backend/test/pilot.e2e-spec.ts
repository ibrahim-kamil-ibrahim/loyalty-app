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
 * Pilot rehearsal for History Hotel:
 *
 *   owner creates the business rules -> staff awards coins -> client redeems
 *   -> staff confirms -> the reports match the ledger.
 *
 * Runs against TEST_DATABASE_URL (the same database as the other e2e specs;
 * files run one at a time). Skipped when it is not configured.
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeWithDb = TEST_URL ? describe : describe.skip;

class CaptureSms implements SmsProvider {
  messages: { to: string; message: string }[] = [];

  async send(to: string, message: string): Promise<void> {
    this.messages.push({ to, message });
  }

  lastCode(phone: string): string {
    const message = [...this.messages].reverse().find((entry) => entry.to === phone)?.message;
    const code = /code is (\d{6})/.exec(message ?? '')?.[1];
    if (!code) throw new Error(`no OTP was sent to ${phone}`);
    return code;
  }
}

describeWithDb('pilot: History Hotel end-to-end', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const sms = new CaptureSms();

  const api = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  let businessId: string;
  let ownerToken: string;
  let staffToken: string;
  let clientToken: string;
  let clientId: string;
  let serviceId: string;

  beforeAll(async () => {
    prisma = new PrismaService({ getOrThrow: () => TEST_URL } as unknown as ConfigService);
    await prisma.$connect();

    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "audit_logs", "fraud_flags", "transactions", "redemptions",
         "coin_wallets", "services", "staff", "coin_rules", "campaigns",
         "subscriptions", "notifications", "refresh_tokens", "device_tokens",
         "businesses", "users", "otp_codes" CASCADE`,
    );

    const passwordHash = await hash('PilotPass1!');

    await prisma.user.create({
      data: { phone: '+251900000001', email: 'pilot-admin@e2e.et', passwordHash, role: 'SUPER_ADMIN' },
    });
    const owner = await prisma.user.create({
      data: { phone: '+251900000002', email: 'pilot-owner@e2e.et', passwordHash, role: 'OWNER' },
    });
    // Provisioned staff accounts are claimed (OTP login rejects unclaimed
    // non-CLIENT accounts; nothing in production ever claims staff).
    const staff = await prisma.user.create({
      data: { phone: '+251900000003', role: 'STAFF', claimedAt: new Date() },
    });
    const client = await prisma.user.create({ data: { phone: '+251900000011', role: 'CLIENT' } });
    clientId = client.id;

    const business = await prisma.business.create({
      data: { ownerId: owner.id, name: 'History Hotel', status: 'ACTIVE', city: 'Addis Ababa' },
    });
    businessId = business.id;
    await prisma.staff.create({ data: { userId: staff.id, businessId } });

    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(SMS_PROVIDER)
      .useValue(sms)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('owner signs in and creates the coin rule, service and campaign', async () => {
    ownerToken = (
      await api()
        .post('/api/v1/auth/login')
        .send({ email: 'pilot-owner@e2e.et', password: 'PilotPass1!' })
        .expect(200)
    ).body.accessToken;

    const rule = await api()
      .post(`/api/v1/businesses/${businessId}/coin-rules`)
      .set(as(ownerToken))
      .send({ etbPerCoin: '100.00', bonusMultiplier: '1.00', coinExpiryDays: 0 })
      .expect(201);
    expect(String(rule.body.etbPerCoin)).toMatch(/^100(\.0+)?$/);

    const service = await api()
      .post(`/api/v1/businesses/${businessId}/services`)
      .set(as(ownerToken))
      .send({ name: 'Standard Room Night', priceCoins: 30, stock: 5 })
      .expect(201);
    serviceId = service.body.id;

    const campaign = await api()
      .post(`/api/v1/businesses/${businessId}/campaigns`)
      .set(as(ownerToken))
      .send({
        type: 'MULTIPLIER',
        multiplier: '2.00',
        startsAt: new Date(Date.now() - 3_600_000).toISOString(),
        endsAt: new Date(Date.now() + 3_600_000).toISOString(),
        status: 'ACTIVE',
      })
      .expect(201);
    expect(campaign.body.status).toBe('ACTIVE');
  });

  it('client joins the business', async () => {
    await api().post('/api/v1/auth/otp/request').send({ phone: '+251900000011' }).expect(202);
    clientToken = (
      await api()
        .post('/api/v1/auth/otp/verify')
        .send({
          phone: '+251900000011',
          code: sms.lastCode('+251900000011'),
          acceptedTerms: true, // unclaimed CLIENT: OTP login claims the account
        })
        .expect(200)
    ).body.accessToken;
    clientId = (
      await api().get('/api/v1/me').set(as(clientToken)).expect(200)
    ).body.id;

    await api()
      .post(`/api/v1/client/businesses/${businessId}/join`)
      .set(as(clientToken))
      .expect(201);

    const wallets = await api().get('/api/v1/client/wallets').set(as(clientToken)).expect(200);
    expect(wallets.body).toHaveLength(1);
    expect(wallets.body[0].balance).toBe(0);
  });

  it('staff awards coins (campaign multiplier applied)', async () => {
    await api().post('/api/v1/auth/otp/request').send({ phone: '+251900000003' }).expect(202);
    staffToken = (
      await api()
        .post('/api/v1/auth/otp/verify')
        .send({ phone: '+251900000003', code: sms.lastCode('+251900000003') })
        .expect(200)
    ).body.accessToken;

    const qr = await api().get('/api/v1/client/qr').set(as(clientToken)).expect(200);

    const earn = await api()
      .post('/api/v1/staff/earn')
      .set(as(staffToken))
      .send({
        clientToken: qr.body.token,
        amountEtb: '1500.00',
        idempotencyKey: 'pilot-earn-1',
      })
      .expect(201);

    // 1500 ETB / 100 x 2.00 campaign = 30 coins
    expect(earn.body).toMatchObject({ coins: 30, balanceAfter: 30 });
    expect(String(earn.body.multiplier)).toMatch(/^2/);

    const shift = await api().get('/api/v1/staff/shift').set(as(staffToken)).expect(200);
    expect(shift.body.business.name).toBe('History Hotel');
    expect(shift.body.totals).toMatchObject({ earnedCoins: 30, earnCount: 1 });
  });

  it('client requests the redemption; staff confirms it', async () => {
    const requested = await api()
      .post('/api/v1/client/redemptions')
      .set(as(clientToken))
      .send({ serviceId, idempotencyKey: 'pilot-redeem-1' })
      .expect(201);
    expect(requested.body).toMatchObject({ priceCoins: 30, balance: 30 });

    const lookup = await api()
      .get(`/api/v1/staff/redemptions/lookup?code=${requested.body.code}`)
      .set(as(staffToken))
      .expect(200);
    expect(lookup.body).toMatchObject({
      serviceName: 'Standard Room Night',
      customerPhone: '+251900000011',
      priceCoins: 30,
      status: 'PENDING',
    });

    const confirmed = await api()
      .post('/api/v1/staff/redemptions/confirm')
      .set(as(staffToken))
      .send({ code: requested.body.code, idempotencyKey: 'pilot-confirm-1' })
      .expect(200);
    expect(confirmed.body).toMatchObject({ coins: -30, balanceAfter: 0 });

    // Single use.
    await api()
      .post('/api/v1/staff/redemptions/confirm')
      .set(as(staffToken))
      .send({ code: requested.body.code })
      .expect(409);
  });

  it('reports match the ledger', async () => {
    const report = await api()
      .get(`/api/v1/businesses/${businessId}/reports?period=daily`)
      .set(as(ownerToken))
      .expect(200);

    expect(report.body.totals).toMatchObject({
      coinsIssued: 30,
      coinsRedeemed: 30,
      activeCustomers: 1,
      amountEtb: '1500.00',
    });
    expect(report.body.topServices[0]).toMatchObject({
      serviceId,
      name: 'Standard Room Night',
      redemptions: 1,
      coins: 30,
    });

    // The wallet cache equals the append-only ledger.
    const wallet = await prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId: clientId, businessId } },
    });
    const ledger = await prisma.transaction.aggregate({
      _sum: { coins: true },
      where: { customerId: clientId, businessId },
    });
    expect(wallet?.balance).toBe(0);
    expect(ledger._sum.coins).toBe(0);

    // And the admin-side global report sees the same coins.
    const adminToken = (
      await api()
        .post('/api/v1/auth/login')
        .send({ email: 'pilot-admin@e2e.et', password: 'PilotPass1!' })
        .expect(200)
    ).body.accessToken;
    const adminReport = await api()
      .get('/api/v1/admin/reports?period=daily')
      .set(as(adminToken))
      .expect(200);
    expect(adminReport.body.totals).toMatchObject({ coinsIssued: 30, coinsRedeemed: 30 });

    // Every important action wrote an audit row.
    const actions = (
      await prisma.auditLog.findMany({ select: { action: true } })
    ).map((row) => row.action);
    for (const action of [
      'coin_rule.created',
      'service.created',
      'campaign.created',
      'coins.earned',
      'redemption.confirmed',
    ]) {
      expect(actions).toContain(action);
    }
  });
});
