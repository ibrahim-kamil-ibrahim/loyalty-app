import 'dotenv/config';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import { ExpiryService } from './expiry.service.js';
import { RedemptionService } from './redemption.service.js';
import type { PushService } from '../push/push.service.js';
import type { AuthUser } from '../common/auth.types.js';

/**
 * Real-Postgres tests for the race conditions that mocks cannot prove.
 *
 * They run against TEST_DATABASE_URL (a dedicated database, never the dev one)
 * and are skipped when it is not configured. Setup:
 *
 *   createdb loyalty_test
 *   DATABASE_URL=<test url> npx prisma migrate deploy
 *   npm run test:int
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

describeWithDb('coin engine (integration, real PostgreSQL)', () => {
  let prisma: PrismaService;
  let redemptions: RedemptionService;
  let expiry: ExpiryService;

  let businessId: string;
  let serviceId: string;
  let staffUserId: string;
  let clientUserId: string;

  const staff = (): AuthUser => ({ sub: staffUserId, role: 'STAFF', phone: '+251900000002' });
  const client = (): AuthUser => ({ sub: clientUserId, role: 'CLIENT', phone: '+251900000003' });

  const walletOf = () =>
    prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId: clientUserId, businessId } },
    });

  beforeAll(async () => {
    prisma = new PrismaService({
      getOrThrow: () => TEST_DATABASE_URL,
    } as unknown as ConfigService);
    await prisma.$connect();
    const push = { notifyUser: async () => undefined, notifyUsers: async () => undefined } as unknown as PushService;
    redemptions = new RedemptionService(prisma, push);
    expiry = new ExpiryService(prisma, push);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "audit_logs", "fraud_flags", "transactions", "redemptions",
         "coin_wallets", "services", "staff", "coin_rules", "campaigns",
         "subscriptions", "notifications", "refresh_tokens", "businesses",
         "users", "otp_codes" CASCADE`,
    );

    const owner = await prisma.user.create({
      data: { phone: '+251900000001', passwordHash: 'not-a-real-hash', role: 'OWNER' },
    });
    const business = await prisma.business.create({
      data: { ownerId: owner.id, name: 'Test Hotel', status: 'ACTIVE' },
    });
    businessId = business.id;

    const staffUser = await prisma.user.create({
      data: { phone: '+251900000002', role: 'STAFF' },
    });
    staffUserId = staffUser.id;
    await prisma.staff.create({ data: { userId: staffUser.id, businessId } });

    const clientUser = await prisma.user.create({
      data: { phone: '+251900000003', role: 'CLIENT' },
    });
    clientUserId = clientUser.id;

    const service = await prisma.service.create({
      data: { businessId, name: 'Standard Room Night', priceCoins: 25, stock: 10 },
    });
    serviceId = service.id;

    await prisma.coinRule.create({
      data: { businessId, etbPerCoin: '100.00', coinExpiryDays: 30 },
    });

    await prisma.coinWallet.create({
      data: { customerId: clientUserId, businessId, balance: 30 },
    });
    // The wallet cache starts in sync with the ledger.
    await prisma.transaction.create({
      data: { type: 'EARN', customerId: clientUserId, businessId, coins: 30 },
    });
  });

  it('two simultaneous redeems cannot overdraw the same balance', async () => {
    const first = await redemptions.request(client(), { serviceId, idempotencyKey: 'race-1' });
    const second = await redemptions.request(client(), { serviceId, idempotencyKey: 'race-2' });

    const results = await Promise.allSettled([
      redemptions.confirm(staff(), { code: first.code }),
      redemptions.confirm(staff(), { code: second.code }),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const reason = (rejected[0] as PromiseRejectedResult).reason as {
      getResponse: () => { code: string };
    };
    expect(reason.getResponse().code).toBe('INSUFFICIENT_BALANCE');

    const wallet = await walletOf();
    expect(wallet?.balance).toBe(5); // 30 - 25, never negative

    expect(await prisma.transaction.count({ where: { type: 'REDEEM' } })).toBe(1);

    const service = await prisma.service.findUnique({ where: { id: serviceId } });
    expect(service?.stock).toBe(9); // stock decremented exactly once

    // The cache still equals the ledger.
    const ledger = await prisma.transaction.aggregate({
      _sum: { coins: true },
      where: { customerId: clientUserId, businessId },
    });
    expect(ledger._sum.coins).toBe(wallet?.balance);
  });

  it('two simultaneous confirms of the same code deduct once', async () => {
    const request = await redemptions.request(client(), { serviceId, idempotencyKey: 'race-3' });

    const results = await Promise.allSettled([
      redemptions.confirm(staff(), { code: request.code }),
      redemptions.confirm(staff(), { code: request.code }),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);

    const reason = (results.find((result) => result.status === 'rejected') as PromiseRejectedResult)
      .reason as { getResponse: () => { code: string } };
    expect(reason.getResponse().code).toBe('REDEMPTION_ALREADY_USED');

    expect((await walletOf())?.balance).toBe(5);
    expect(await prisma.transaction.count({ where: { type: 'REDEEM' } })).toBe(1);

    const redemption = await prisma.redemption.findUnique({ where: { code: request.code } });
    expect(redemption?.status).toBe('USED');
  });

  it('expires old coin lots once, writing EXPIRE and keeping the cache in sync', async () => {
    // Age the earn beyond the 30-day expiry window.
    await prisma.transaction.updateMany({
      data: { createdAt: new Date(Date.now() - 40 * 86_400_000) },
    });

    await expect(expiry.expireAll(new Date())).resolves.toEqual({
      expiredCoins: 30,
      walletsTouched: 1,
    });

    expect((await walletOf())?.balance).toBe(0);
    expect(await prisma.transaction.count({ where: { type: 'EXPIRE' } })).toBe(1);

    // Re-running is a no-op: the EXPIRE row consumed the expired lots.
    await expect(expiry.expireAll(new Date())).resolves.toEqual({
      expiredCoins: 0,
      walletsTouched: 0,
    });
  });

  it('a redeem of coins that later expire cannot resurrect them', async () => {
    // Redeem 25 first: FIFO leaves 5 coins in the old lot.
    const request = await redemptions.request(client(), { serviceId, idempotencyKey: 'race-4' });
    await redemptions.confirm(staff(), { code: request.code });

    await prisma.transaction.updateMany({
      where: { type: 'EARN' },
      data: { createdAt: new Date(Date.now() - 40 * 86_400_000) },
    });

    await expect(expiry.expireAll(new Date())).resolves.toEqual({
      expiredCoins: 5,
      walletsTouched: 1,
    });
    expect((await walletOf())?.balance).toBe(0);
  });
});
