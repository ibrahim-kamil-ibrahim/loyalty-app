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
 * Client-to-client coin transfers through the real guard stack
 * (JwtAuthGuard -> RolesGuard -> TenantGuard) against a real PostgreSQL.
 * Skipped when the test database is not configured:
 *
 *   npm run --prefix backend test:e2e
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeWithDb = TEST_URL ? describe : describe.skip;

/** No message ever leaves the host in tests (SmsService also self-disables under Vitest). */
class NoopSms implements SmsProvider {
  async send(): Promise<void> {}
}

const PASSWORD = 'TransferPass1!';
const CLIENT_PHONE = '+251911000101';
const RECIPIENT_PHONE = '+251911000102';
const OWNER_PHONE = '+251911000103';
const STAFF_PHONE = '+251911000104';
/** A second client with no wallet at the business: still scoped out by the service. */
const OUTSIDER_PHONE = '+251911000105';

describeWithDb('client coin transfers (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  let businessId: string;
  let clientAId: string;
  let recipientId: string | null = null;
  let clientToken: string;
  let outsiderToken: string;
  let ownerToken: string;
  let staffToken: string;

  const api = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const login = async (phone: string): Promise<string> =>
    (await api().post('/api/v1/auth/login').send({ phone, password: PASSWORD }).expect(200)).body
      .accessToken as string;

  const walletOf = (customerId: string) =>
    prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
    });

  const adjustRowCount = () =>
    prisma.transaction.count({ where: { businessId, type: 'ADJUST' } });

  /** The schema's core invariant: wallet balances are a cache of the ledger. */
  async function expectLedgerToMatchWallets(): Promise<void> {
    const wallets = await prisma.coinWallet.aggregate({
      where: { businessId },
      _sum: { balance: true },
    });
    const ledger = await prisma.transaction.aggregate({
      where: { businessId },
      _sum: { coins: true },
    });
    expect(ledger._sum.coins ?? 0).toBe(wallets._sum.balance ?? 0);
  }

  const transfer = (token: string, recipientPhone: string, coins: number) =>
    api()
      .post('/api/v1/client/transfers')
      .set(as(token))
      .send({ businessId, recipientPhone, coins });

  beforeAll(async () => {
    prisma = new PrismaService({
      getOrThrow: () => TEST_URL,
    } as unknown as ConfigService);
    await prisma.$connect();

    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "audit_logs", "fraud_flags", "transactions", "redemptions",
         "coin_wallets", "services", "staff", "coin_rules", "campaigns",
         "subscriptions", "notifications", "refresh_tokens", "businesses",
         "users", "otp_codes" CASCADE`,
    );

    const passwordHash = await hash(PASSWORD);

    const owner = await prisma.user.create({
      data: { phone: OWNER_PHONE, passwordHash, role: 'OWNER' },
    });

    const business = await prisma.business.create({
      data: { ownerId: owner.id, name: 'Transfer Hotel', status: 'ACTIVE', city: 'Addis Ababa' },
    });
    businessId = business.id;
    await prisma.coinRule.create({ data: { businessId, etbPerCoin: '100.00' } });

    const staffUser = await prisma.user.create({
      data: { phone: STAFF_PHONE, passwordHash, role: 'STAFF' },
    });
    await prisma.staff.create({
      data: { userId: staffUser.id, businessId, status: 'ACTIVE' },
    });

    const clientA = await prisma.user.create({
      data: {
        phone: CLIENT_PHONE,
        passwordHash,
        role: 'CLIENT',
        consentedAt: new Date(),
        consentVersion: 'e2e',
      },
    });
    clientAId = clientA.id;

    // Seeded wallet comes with its matching ledger row, so SUM(transactions)
    // == SUM(wallets) holds from the very first assertion.
    await prisma.coinWallet.create({
      data: { customerId: clientAId, businessId, balance: 100, activatedAt: new Date() },
    });
    await prisma.transaction.create({
      data: {
        type: 'ADJUST',
        customerId: clientAId,
        businessId,
        coins: 100,
        referenceId: 'seed-wallet-a',
      },
    });

    await prisma.user.create({
      data: {
        phone: OUTSIDER_PHONE,
        passwordHash,
        role: 'CLIENT',
        consentedAt: new Date(),
        consentVersion: 'e2e',
      },
    });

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

    clientToken = await login(CLIENT_PHONE);
    outsiderToken = await login(OUTSIDER_PHONE);
    ownerToken = await login(OWNER_PHONE);
    staffToken = await login(STAFF_PHONE);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('a client transfers coins: balances and ledger rows are correct', async () => {
    const res = await transfer(clientToken, '0911000102', 30).expect(201);

    expect(res.body).toMatchObject({
      businessId,
      recipientPhone: RECIPIENT_PHONE,
      coins: 30,
      fee: 3,
      totalDebited: 33,
      senderBalance: 67,
    });
    expect(res.body.transferId).toMatch(/^xfer-/);

    // Sender is debited 30 + ceil(10%) fee = 33; recipient receives 30.
    expect((await walletOf(clientAId))?.balance).toBe(67);
    const recipient = await prisma.user.findUnique({ where: { phone: RECIPIENT_PHONE } });
    expect(recipient).not.toBeNull();
    recipientId = recipient!.id;
    expect((await walletOf(recipientId))?.balance).toBe(30);

    // Two balanced transfer ADJUST rows plus a separate fee ADJUST row.
    const rows = await prisma.transaction.findMany({
      where: { referenceId: res.body.transferId as string },
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.coins).sort((a, b) => a - b)).toEqual([-30, 30]);
    expect(rows.every((row) => row.type === 'ADJUST' && row.businessId === businessId)).toBe(true);

    const feeRows = await prisma.transaction.findMany({
      where: { businessId, referenceId: `${res.body.transferId as string}-fee` },
    });
    expect(feeRows).toHaveLength(1);
    expect(feeRows[0]).toMatchObject({
      customerId: clientAId,
      type: 'ADJUST',
      coins: -3,
    });

    // Seed row + two transfer rows + one fee row.
    expect(await adjustRowCount()).toBe(4);
    await expectLedgerToMatchWallets();
  });

  it('insufficient balance is rejected without touching balances or the ledger', async () => {
    const before = await adjustRowCount();

    const res = await transfer(clientToken, '0911000102', 1000).expect(422);
    expect(res.body.code).toBe('INSUFFICIENT_BALANCE');

    expect((await walletOf(clientAId))?.balance).toBe(67);
    expect((await walletOf(recipientId!))?.balance).toBe(30);
    expect(await adjustRowCount()).toBe(before);
    await expectLedgerToMatchWallets();
  });

  it('self-transfer is rejected', async () => {
    const before = await adjustRowCount();

    const res = await transfer(clientToken, '0911000101', 10).expect(400);
    expect(res.body.code).toBe('SELF_TRANSFER_NOT_ALLOWED');

    expect((await walletOf(clientAId))?.balance).toBe(67);
    expect(await adjustRowCount()).toBe(before);
    await expectLedgerToMatchWallets();
  });

  it('non-client roles are rejected by @Roles(Role.CLIENT)', async () => {
    for (const token of [ownerToken, staffToken]) {
      const res = await transfer(token, '0911000102', 10).expect(403);
      expect(res.body.code).toBe('ROLE_NOT_ALLOWED');
    }
    expect((await walletOf(clientAId))?.balance).toBe(67);
    await expectLedgerToMatchWallets();
  });

  it('a client without a wallet at the business is still scoped out', async () => {
    // @SkipTenant() only skips the business-ownership check: the service still
    // addresses every wallet by user.sub, so a stranger cannot move coins.
    const res = await transfer(outsiderToken, '0911000102', 10).expect(422);
    expect(res.body.code).toBe('INSUFFICIENT_BALANCE');
    expect((await walletOf(clientAId))?.balance).toBe(67);
    await expectLedgerToMatchWallets();
  });

  it('two concurrent transfers cannot overdraw the wallet', async () => {
    const before = await adjustRowCount();

    const [first, second] = await Promise.all([
      transfer(clientToken, '0911000102', 50),
      transfer(clientToken, '0911000102', 50),
    ]);

    // Balance is 67: a 50-coin transfer costs 50 + 5 fee = 55, so only one of
    // the two concurrent transfers can win. The loser fails either on the
    // conditional debit or on a SERIALIZABLE conflict — never with a negative
    // balance.
    const results = [first, second];
    const winners = results.filter((r) => r.status === 201);
    expect(winners).toHaveLength(1);
    for (const loser of results.filter((r) => r.status !== 201)) {
      expect(loser.status).toBeGreaterThanOrEqual(400);
    }
    expect(winners[0].body).toMatchObject({ coins: 50, fee: 5, totalDebited: 55 });

    expect((await walletOf(clientAId))?.balance).toBe(12);
    expect((await walletOf(recipientId!))?.balance).toBe(80);
    // Two transfer rows + one fee row.
    expect(await adjustRowCount()).toBe(before + 3);

    const rows = await prisma.transaction.findMany({
      where: { referenceId: winners[0].body.transferId as string },
    });
    expect(rows.map((row) => row.coins).sort((a, b) => a - b)).toEqual([-50, 50]);
    const feeRows = await prisma.transaction.findMany({
      where: { businessId, referenceId: `${winners[0].body.transferId as string}-fee` },
    });
    expect(feeRows.map((row) => row.coins)).toEqual([-5]);
    await expectLedgerToMatchWallets();
  });

  it('rejects when the balance covers the amount but not the fee', async () => {
    // Sender has 12; sending 11 costs 11 + ceil(1.1) = 13.
    const before = await adjustRowCount();
    const res = await transfer(clientToken, '0911000102', 11).expect(422);
    expect(res.body.code).toBe('INSUFFICIENT_BALANCE');
    expect((await walletOf(clientAId))?.balance).toBe(12);
    expect((await walletOf(recipientId!))?.balance).toBe(80);
    expect(await adjustRowCount()).toBe(before);
    await expectLedgerToMatchWallets();
  });

  it('rounds the fee up with ceil and records it in the ledger', async () => {
    // Sender has 12; sending 1 costs 1 + ceil(0.1) = 2.
    const before = await adjustRowCount();
    const res = await transfer(clientToken, '0911000102', 1).expect(201);
    expect(res.body).toMatchObject({
      coins: 1,
      fee: 1,
      totalDebited: 2,
      senderBalance: 10,
    });
    expect((await walletOf(clientAId))?.balance).toBe(10);
    expect((await walletOf(recipientId!))?.balance).toBe(81);
    expect(await adjustRowCount()).toBe(before + 3);

    const feeRows = await prisma.transaction.findMany({
      where: { businessId, referenceId: `${res.body.transferId as string}-fee` },
    });
    expect(feeRows).toHaveLength(1);
    expect(feeRows[0]).toMatchObject({ customerId: clientAId, coins: -1, type: 'ADJUST' });
    await expectLedgerToMatchWallets();
  });

  it('maxWalletBalance is respected on the recipient credit', async () => {
    // Sender has 10 and the recipient sits at 81; cap 89.
    await prisma.coinRule.update({ where: { businessId }, data: { maxWalletBalance: 89 } });
    const before = await adjustRowCount();

    // Sender can afford 9 + ceil(0.9) = 10, but 81 + 9 = 90 > cap 89 ->
    // rejected inside the transaction, so nothing moves (including no fee).
    const over = await transfer(clientToken, '0911000102', 9).expect(422);
    expect(over.body.code).toBe('TRANSFER_WALLET_FULL');
    expect((await walletOf(clientAId))?.balance).toBe(10);
    expect((await walletOf(recipientId!))?.balance).toBe(81);
    expect(await adjustRowCount()).toBe(before);
    await expectLedgerToMatchWallets();

    // 81 + 8 = 89 = cap: the boundary is inclusive; sender pays 8 + 1 fee = 9.
    const atCap = await transfer(clientToken, '0911000102', 8).expect(201);
    expect(atCap.body).toMatchObject({
      coins: 8,
      fee: 1,
      totalDebited: 9,
      senderBalance: 1,
    });
    expect((await walletOf(clientAId))?.balance).toBe(1);
    expect((await walletOf(recipientId!))?.balance).toBe(89);
    await expectLedgerToMatchWallets();
  });
});
