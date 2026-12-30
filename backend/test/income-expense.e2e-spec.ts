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

const TEST_URL = process.env.TEST_DATABASE_URL;
const describeWithDb = TEST_URL ? describe : describe.skip;

class NoopSms implements SmsProvider {
  async send(): Promise<void> {}
}

const PASSWORD = 'IncomePass1!';

describeWithDb('Owner income/expense manager (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let owner1Token: string;
  let owner2Token: string;
  let owner3Token: string;
  let staffToken: string;
  let clientToken: string;
  let superAdminToken: string;
  let owner1PersonalId: string;
  let owner1BusinessId: string;
  let owner2PersonalId: string;
  let owner2BusinessId: string;

  const api = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const base = '/api/v1/owner/income-expense';

  const entry = (accountId: string, overrides: Record<string, unknown> = {}) => ({
    accountId,
    type: 'INCOME',
    amountEtb: '100.00',
    category: 'Sales',
    note: 'Test entry',
    entryDate: '2026-12-15',
    ...overrides,
  });

  beforeAll(async () => {
    prisma = new PrismaService({ getOrThrow: () => TEST_URL } as unknown as ConfigService);
    await prisma.$connect();
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "income_expense_entry_history", "income_expense_entries",
         "income_expense_accounts", "payment_receiving_accounts", "payment_payer_aliases",
         "payment_settings", "payment_transactions", "audit_logs", "fraud_flags",
         "transactions", "redemptions", "coin_wallets", "services", "staff", "coin_rules",
         "campaigns", "subscriptions", "notifications", "refresh_tokens", "device_tokens",
         "businesses", "users", "otp_codes", "physical_cards" CASCADE`,
    );
    const passwordHash = await hash(PASSWORD);
    const makeUser = (phone: string, email: string, role: 'OWNER' | 'STAFF' | 'CLIENT' | 'SUPER_ADMIN') =>
      prisma.user.create({
        data: { phone, email, fullName: `${role} User`, passwordHash, role, status: 'ACTIVE' },
      });

    const owner1 = await makeUser('+251911300001', 'ie-owner1@e2e.et', 'OWNER');
    const owner2 = await makeUser('+251911300002', 'ie-owner2@e2e.et', 'OWNER');
    await makeUser('+251911300003', 'ie-owner3@e2e.et', 'OWNER');
    const staff = await makeUser('+251911300004', 'ie-staff@e2e.et', 'STAFF');
    await makeUser('+251911300005', 'ie-client@e2e.et', 'CLIENT');
    await makeUser('+251911300006', 'ie-admin@e2e.et', 'SUPER_ADMIN');

    const businessA = await prisma.business.create({
      data: { ownerId: owner1.id, name: 'Income Business A', status: 'ACTIVE' },
    });
    await prisma.business.create({
      data: { ownerId: owner2.id, name: 'Income Business B', status: 'ACTIVE' },
    });
    await prisma.staff.create({
      data: { userId: staff.id, businessId: businessA.id, status: 'ACTIVE' },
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

    const login = async (email: string) =>
      (await api().post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200)).body
        .accessToken as string;
    owner1Token = await login('ie-owner1@e2e.et');
    owner2Token = await login('ie-owner2@e2e.et');
    owner3Token = await login('ie-owner3@e2e.et');
    staffToken = await login('ie-staff@e2e.et');
    clientToken = await login('ie-client@e2e.et');
    superAdminToken = await login('ie-admin@e2e.et');
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('provisions exactly one personal and one business account visible to the owner', async () => {
    const first = await api().get(`${base}/accounts`).set(as(owner1Token)).expect(200);
    expect(first.body).toHaveLength(2);
    const personal = first.body.find((a: { scope: string }) => a.scope === 'PERSONAL');
    const business = first.body.find((a: { scope: string }) => a.scope === 'BUSINESS');
    expect(personal).toMatchObject({ name: 'Personal', businessId: null });
    expect(business.name).toBe('Income Business A');
    owner1PersonalId = personal.id;
    owner1BusinessId = business.id;

    const second = await api().get(`${base}/accounts`).set(as(owner1Token)).expect(200);
    expect(second.body.map((a: { id: string }) => a.id).sort()).toEqual(
      first.body.map((a: { id: string }) => a.id).sort(),
    );

    const other = await api().get(`${base}/accounts`).set(as(owner2Token)).expect(200);
    owner2PersonalId = other.body.find((a: { scope: string }) => a.scope === 'PERSONAL').id;
    owner2BusinessId = other.body.find((a: { scope: string }) => a.scope === 'BUSINESS').id;
    expect(other.body.some((a: { name: string }) => a.name === 'Income Business A')).toBe(false);
  });

  it('rejects staff, client and super admin on every manager route', async () => {
    for (const token of [staffToken, clientToken, superAdminToken]) {
      await api().get(`${base}/accounts`).set(as(token)).expect(403);
      await api().get(`${base}/entries?accountId=${owner1PersonalId}`).set(as(token)).expect(403);
      await api()
        .get(`${base}/summary?accountId=${owner1PersonalId}&month=2026-12`)
        .set(as(token))
        .expect(403);
      await api()
        .post(`${base}/entries`)
        .set(as(token))
        .send(entry(owner1PersonalId))
        .expect(403);
      await api()
        .get(`${base}/entries/export.csv?accountId=${owner1PersonalId}`)
        .set(as(token))
        .expect(403);
    }
  });

  it('isolates personal and business entries between owners', async () => {
    const personal = await api()
      .post(`${base}/entries`)
      .set(as(owner1Token))
      .send(entry(owner1PersonalId, { note: 'OWNER1_PERSONAL_SECRET' }))
      .expect(201);
    const business = await api()
      .post(`${base}/entries`)
      .set(as(owner1Token))
      .send(entry(owner1BusinessId, { note: 'OWNER1_BUSINESS' }))
      .expect(201);

    await api().get(`${base}/entries?accountId=${owner1PersonalId}`).set(as(owner2Token)).expect(403);
    await api().get(`${base}/entries?accountId=${owner1BusinessId}`).set(as(owner2Token)).expect(403);
    await api()
      .get(`${base}/summary?accountId=${owner1PersonalId}&month=2026-12`)
      .set(as(owner2Token))
      .expect(403);
    await api()
      .get(`${base}/entries/export.csv?accountId=${owner1PersonalId}`)
      .set(as(owner2Token))
      .expect(403);
    await api()
      .patch(`${base}/entries/${personal.body.id}`)
      .set(as(owner2Token))
      .send(entry(owner1PersonalId))
      .expect(403);
    await api().delete(`${base}/entries/${personal.body.id}`).set(as(owner2Token)).expect(403);
    await api()
      .get(`${base}/entries/${business.body.id}/history`)
      .set(as(owner2Token))
      .expect(403);
    await api().get(`${base}/entries?accountId=${owner2BusinessId}`).set(as(owner1Token)).expect(403);

    // Owner 2 can create in their own accounts and only sees those.
    await api().post(`${base}/entries`).set(as(owner2Token)).send(entry(owner2PersonalId)).expect(201);
    const own = await api().get(`${base}/entries?accountId=${owner2PersonalId}`).set(as(owner2Token)).expect(200);
    expect(own.body.data.every((row: { accountId: string }) => row.accountId === owner2PersonalId)).toBe(true);
  });

  it('computes exact monthly totals, category breakdowns and filters', async () => {
    const add = (overrides: Record<string, unknown>) =>
      api().post(`${base}/entries`).set(as(owner1Token)).send(entry(owner1PersonalId, overrides));

    await add({ type: 'INCOME', amountEtb: '0.10', category: 'Sales' }).expect(201);
    await add({ type: 'INCOME', amountEtb: '0.20', category: 'Sales' }).expect(201);
    await add({ type: 'EXPENSE', amountEtb: '0.05', category: 'Rent' }).expect(201);
    await add({ type: 'INCOME', amountEtb: '999999.99', category: 'Other income' }).expect(201);
    await add({ type: 'EXPENSE', amountEtb: '0.01', category: 'Rent' }).expect(201);
    // Outside December must not count in the December summary.
    await add({ type: 'INCOME', amountEtb: '500.00', entryDate: '2026-11-30' }).expect(201);

    const summary = await api()
      .get(`${base}/summary?accountId=${owner1PersonalId}&month=2026-12`)
      .set(as(owner1Token))
      .expect(200);
    expect(summary.body).toMatchObject({
      accountId: owner1PersonalId,
      month: '2026-12',
      // Includes the 100.00 entry created by the isolation test.
      incomeEtb: '1000100.29',
      expenseEtb: '0.06',
      netEtb: '1000100.23',
    });
    const rent = summary.body.categories.find(
      (c: { type: string; category: string }) => c.type === 'EXPENSE' && c.category === 'Rent',
    );
    expect(rent).toMatchObject({ totalEtb: '0.06', count: 2 });

    const filtered = await api()
      .get(`${base}/entries?accountId=${owner1PersonalId}&month=2026-12&type=EXPENSE&category=Rent`)
      .set(as(owner1Token))
      .expect(200);
    expect(filtered.body.data).toHaveLength(2);
    expect(filtered.body.data.every((r: { type: string; category: string }) => r.type === 'EXPENSE' && r.category === 'Rent')).toBe(true);

    const searched = await api()
      .get(`${base}/entries?accountId=${owner1PersonalId}&search=OWNER1_PERSONAL`)
      .set(as(owner1Token))
      .expect(200);
    expect(searched.body.data).toHaveLength(1);

    await add({ amountEtb: '0' }).expect(422);
    await add({ amountEtb: '-1.00' }).expect(400);
    await add({ amountEtb: '1.234' }).expect(400);
    await add({ entryDate: '2026-02-30' }).expect(422);
  });

  it('keeps correction/deletion history privately and avoids admin audit views', async () => {
    const created = await api()
      .post(`${base}/entries`)
      .set(as(owner2Token))
      .send(
        entry(owner2PersonalId, {
          note: 'PRIVATE_NOTE_NEVER_ADMIN',
          category: 'PrivateCategory',
          amountEtb: '77.00',
        }),
      )
      .expect(201);
    const id = created.body.id as string;

    const updated = await api()
      .patch(`${base}/entries/${id}`)
      .set(as(owner2Token))
      .send(
        entry(owner2PersonalId, {
          note: 'PRIVATE_NOTE_UPDATED',
          category: 'PrivateCategory',
          amountEtb: '88.25',
          type: 'EXPENSE',
        }),
      )
      .expect(200);
    expect(updated.body).toMatchObject({ amountEtb: '88.25', type: 'EXPENSE' });

    const historyBeforeDelete = await api()
      .get(`${base}/entries/${id}/history`)
      .set(as(owner2Token))
      .expect(200);
    expect(historyBeforeDelete.body.map((h: { action: string }) => h.action)).toEqual([
      'CREATE',
      'UPDATE',
    ]);

    await api().delete(`${base}/entries/${id}`).set(as(owner2Token)).expect(200);
    const listAfter = await api()
      .get(`${base}/entries?accountId=${owner2PersonalId}`)
      .set(as(owner2Token))
      .expect(200);
    expect(listAfter.body.data.some((r: { id: string }) => r.id === id)).toBe(false);

    const history = await api()
      .get(`${base}/entries/${id}/history`)
      .set(as(owner2Token))
      .expect(200);
    expect(history.body.map((h: { action: string }) => h.action)).toEqual([
      'CREATE',
      'UPDATE',
      'DELETE',
    ]);

    // Neither the generic audit table nor the admin audit endpoint exposes it.
    expect(
      await prisma.auditLog.count({
        where: { OR: [{ entityId: id }, { entityId: owner2PersonalId }] },
      }),
    ).toBe(0);
    const adminLogs = await api()
      .get('/api/v1/admin/audit-logs?limit=100')
      .set(as(superAdminToken))
      .expect(200);
    const body = JSON.stringify(adminLogs.body);
    expect(body).not.toContain('PRIVATE_NOTE');
    expect(body).not.toContain('PrivateCategory');
  });

  it('exports CSV with exact values and safe spreadsheet cells', async () => {
    await api()
      .post(`${base}/entries`)
      .set(as(owner1Token))
      .send(
        entry(owner1BusinessId, {
          type: 'EXPENSE',
          amountEtb: '12.30',
          category: '+Danger',
          note: '=SUM(A1:A2)',
          entryDate: '2026-12-20',
        }),
      )
      .expect(201);
    const csv = await api()
      .get(`${base}/entries/export.csv?accountId=${owner1BusinessId}&month=2026-12`)
      .set(as(owner1Token))
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('type,amount_etb,category,note,entry_date');
    expect(csv.text).toContain("'=SUM");
    expect(csv.text).toContain("'+Danger");
    expect(csv.text).toContain('12.30');
  });

  it('deletes personal manager data on account deletion while leaving business data', async () => {
    const accounts = await api().get(`${base}/accounts`).set(as(owner3Token)).expect(200);
    const personalId = accounts.body.find((a: { scope: string }) => a.scope === 'PERSONAL').id as string;
    await api()
      .post(`${base}/entries`)
      .set(as(owner3Token))
      .send(entry(personalId, { note: 'DELETE_ME' }))
      .expect(201);
    expect(
      await prisma.incomeExpenseAccount.count({ where: { id: personalId } }),
    ).toBe(1);

    await api()
      .post('/api/v1/me/delete')
      .set(as(owner3Token))
      .send({ confirmation: 'DELETE', password: PASSWORD })
      .expect(200);

    expect(await prisma.incomeExpenseAccount.count({ where: { id: personalId } })).toBe(0);
    expect(await prisma.incomeExpenseEntry.count({ where: { accountId: personalId } })).toBe(0);
    expect(await prisma.incomeExpenseEntryHistory.count({ where: { accountId: personalId } })).toBe(0);
    // Business accounts for other owners are unaffected.
    expect(await prisma.incomeExpenseAccount.count({ where: { id: owner1BusinessId } })).toBe(1);
  });
});
