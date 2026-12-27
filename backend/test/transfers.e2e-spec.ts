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
      senderBalance: 70,
    });
    expect(res.body.transferId).toMatch(/^xfer-/);

    // Sender debited; recipient credited through a wallet created for the phone.
    expect((await walletOf(clientAId))?.balance).toBe(70);
    const recipient = await prisma.user.findUnique({ where: { phone: RECIPIENT_PHONE } });
    expect(recipient).not.toBeNull();
    recipientId = recipient!.id;
    expect((await walletOf(recipientId))?.balance).toBe(30);

    // Two balanced ADJUST rows share the transfer id and nothing else moved.
    const rows = await prisma.transaction.findMany({
      where: { referenceId: res.body.transferId as string },
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.coins).sort((a, b) => a - b)).toEqual([-30, 30]);
    expect(rows.every((row) => row.type === 'ADJUST' && row.businessId === businessId)).toBe(true);
    expect(await adjustRowCount()).toBe(3); // seed row + these two
    await expectLedgerToMatchWallets();
  });

  it('insufficient balance is rejected without touching balances or the ledger', async () => {
    const before = await adjustRowCount();

    const res = await transfer(clientToken, '0911000102', 1000).expect(422);
    expect(res.body.code).toBe('INSUFFICIENT_BALANCE');

    expect((await walletOf(clientAId))?.balance).toBe(70);
    expect((await walletOf(recipientId!))?.balance).toBe(30);
    expect(await adjustRowCount()).toBe(before);
    await expectLedgerToMatchWallets();
  });

  it('self-transfer is rejected', async () => {
    const before = await adjustRowCount();

    const res = await transfer(clientToken, '0911000101', 10).expect(400);
    expect(res.body.code).toBe('SELF_TRANSFER_NOT_ALLOWED');

    expect((await walletOf(clientAId))?.balance).toBe(70);
    expect(await adjustRowCount()).toBe(before);
    await expectLedgerToMatchWallets();
  });

  it('non-client roles are rejected by @Roles(Role.CLIENT)', async () => {
    for (const token of [ownerToken, staffToken]) {
      const res = await transfer(token, '0911000102', 10).expect(403);
      expect(res.body.code).toBe('ROLE_NOT_ALLOWED');
    }
    expect((await walletOf(clientAId))?.balance).toBe(70);
    await expectLedgerToMatchWallets();
  });

  it('a client without a wallet at the business is still scoped out', async () => {
    // @SkipTenant() only skips the business-ownership check: the service still
    // addresses every wallet by user.sub, so a stranger cannot move coins.
    const res = await transfer(outsiderToken, '0911000102', 10).expect(422);
    expect(res.body.code).toBe('INSUFFICIENT_BALANCE');
    expect((await walletOf(clientAId))?.balance).toBe(70);
    await expectLedgerToMatchWallets();
  });

  it('two concurrent transfers cannot overdraw the wallet', async () => {
    const before = await adjustRowCount();

    const [first, second] = await Promise.all([
      transfer(clientToken, '0911000102', 50),
      transfer(clientToken, '0911000102', 50),
    ]);

    // Balance is 70: only one of the two 50-coin transfers can ever win. The
    // loser fails either on the conditional debit (no matching rows) or on a
    // SERIALIZABLE conflict — never with a negative balance.
    const results = [first, second];
    const winners = results.filter((r) => r.status === 201);
    expect(winners).toHaveLength(1);
    for (const loser of results.filter((r) => r.status !== 201)) {
      expect(loser.status).toBeGreaterThanOrEqual(400);
    }

    expect((await walletOf(clientAId))?.balance).toBe(20);
    expect((await walletOf(recipientId!))?.balance).toBe(80);
    expect(await adjustRowCount()).toBe(before + 2);

    const rows = await prisma.transaction.findMany({
      where: { referenceId: winners[0].body.transferId as string },
    });
    expect(rows.map((row) => row.coins).sort((a, b) => a - b)).toEqual([-50, 50]);
    await expectLedgerToMatchWallets();
  });

  it('maxWalletBalance is respected on the recipient credit', async () => {
    // Sender has 20 and the recipient sits at 80; cap 90.
    await prisma.coinRule.update({ where: { businessId }, data: { maxWalletBalance: 90 } });

    // Sender can afford 20, but 80 + 20 = 100 > cap 90 -> rejected inside the
    // transaction, so nothing moves.
    const over = await transfer(clientToken, '0911000102', 20).expect(422);
    expect(over.body.code).toBe('TRANSFER_WALLET_FULL');
    expect((await walletOf(clientAId))?.balance).toBe(20);
    expect((await walletOf(recipientId!))?.balance).toBe(80);
    await expectLedgerToMatchWallets();

    // 80 + 10 = 90 = cap: the boundary is inclusive, so this one goes through.
    const atCap = await transfer(clientToken, '0911000102', 10).expect(201);
    expect(atCap.body).toMatchObject({ senderBalance: 10 });
    expect((await walletOf(clientAId))?.balance).toBe(10);
    expect((await walletOf(recipientId!))?.balance).toBe(90);
    await expectLedgerToMatchWallets();
  });
});
