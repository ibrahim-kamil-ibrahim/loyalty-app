import 'dotenv/config';
import { mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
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
 * End-to-end flows against a real PostgreSQL (TEST_DATABASE_URL).
 * Skipped when the test database is not configured:
 *
 *   npm run --prefix backend test:e2e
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

describeWithDb('platform flows (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const sms = new CaptureSms();

  // Shared across the ordered flow.
  let businessId: string;
  let otherBusinessId: string;
  let ownerId: string;
  let otherOwnerId: string;
  let serviceId: string;
  let clientUserId: string;
  let clientToken: string;
  let staffToken: string;
  let ownerToken: string;
  let adminToken: string;

  const api = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    // main.ts creates this folder on boot; the test builds the app itself, so
    // the service-image upload test needs it here (see services.controller).
    mkdirSync(join(process.cwd(), 'uploads'), { recursive: true });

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

    const passwordHash = await hash('DevPass1!');

    await prisma.user.create({
      data: {
        phone: '+251900000001',
        email: 'admin@e2e.et',
        passwordHash,
        role: 'SUPER_ADMIN',
      },
    });

    const owner = await prisma.user.create({
      data: { phone: '+251900000002', email: 'owner@e2e.et', passwordHash, role: 'OWNER' },
    });
    ownerId = owner.id;

    const otherOwner = await prisma.user.create({
      data: { phone: '+251900000003', email: 'owner2@e2e.et', passwordHash, role: 'OWNER' },
    });
    otherOwnerId = otherOwner.id;

    const business = await prisma.business.create({
      data: { ownerId, name: 'E2E Hotel', status: 'ACTIVE', city: 'Addis Ababa' },
    });
    businessId = business.id;

    const otherBusiness = await prisma.business.create({
      data: { ownerId: otherOwnerId, name: 'Other Hotel', status: 'ACTIVE' },
    });
    otherBusinessId = otherBusiness.id;

    await prisma.coinRule.create({ data: { businessId, etbPerCoin: '100.00' } });
    const service = await prisma.service.create({
      data: { businessId, name: 'E2E Room', priceCoins: 5, stock: 10 },
    });
    serviceId = service.id;

    // Provisioned staff accounts are claimed (OTP login rejects unclaimed
    // non-CLIENT accounts; nothing in production ever claims staff).
    const staffUser = await prisma.user.create({
      data: { phone: '+251911000003', role: 'STAFF', claimedAt: new Date() },
    });
    await prisma.staff.create({ data: { userId: staffUser.id, businessId } });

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

  it('client: register -> password + OTP login -> browse -> join -> catalog -> profile', async () => {
    await api()
      .post('/api/v1/auth/register')
      .send({
        fullName: 'New Client',
        phone: '+251911000099',
        password: '123456',
        language: 'AM',
        acceptedTerms: true,
      })
      .expect(201);

    // Consent is recorded, not just validated.
    const registeredUser = await prisma.user.findUnique({ where: { phone: '+251911000099' } });
    expect(registeredUser?.consentedAt).toBeTruthy();
    expect(registeredUser?.consentVersion).toBeTruthy();
    expect(registeredUser?.fullName).toBe('New Client');
    expect(registeredUser?.passwordHash).toMatch(/^\$argon2id\$/);

    // The password is never returned, only the profile.
    const passwordLogin = await api()
      .post('/api/v1/auth/login')
      .send({ phone: '+251911000099', password: '123456' })
      .expect(200);
    expect(passwordLogin.body.user.role).toBe('CLIENT');
    expect(passwordLogin.body.user.fullName).toBe('New Client');
    expect(passwordLogin.body.user).not.toHaveProperty('passwordHash');

    await api()
      .post('/api/v1/auth/login')
      .send({ phone: '+251911000099', password: '654321' })
      .expect(401);

    await api().post('/api/v1/auth/otp/request').send({ phone: '+251911000099' }).expect(202);
    const login = await api()
      .post('/api/v1/auth/otp/verify')
      .send({
        phone: '+251911000099',
        code: sms.lastCode('+251911000099'),
        acceptedTerms: true, // register left the user unclaimed; OTP login claims it
      })
      .expect(200);

    clientToken = login.body.accessToken;
    clientUserId = login.body.user.id;

    const businesses = await api()
      .get('/api/v1/client/businesses?search=E2E')
      .set(as(clientToken))
      .expect(200);
    expect(businesses.body.data.map((row: { id: string }) => row.id)).toContain(businessId);

    // Join is idempotent: the second call returns the same wallet.
    await api()
      .post(`/api/v1/client/businesses/${businessId}/join`)
      .set(as(clientToken))
      .expect(201);
    await api()
      .post(`/api/v1/client/businesses/${businessId}/join`)
      .set(as(clientToken))
      .expect(201);

    const wallets = await api().get('/api/v1/client/wallets').set(as(clientToken)).expect(200);
    expect(wallets.body).toHaveLength(1);
    expect(wallets.body[0]).toMatchObject({ businessId, balance: 0 });

    const catalog = await api()
      .get(`/api/v1/client/businesses/${businessId}/services`)
      .set(as(clientToken))
      .expect(200);
    expect(catalog.body.data.map((row: { id: string }) => row.id)).toContain(serviceId);

    const profile = await api()
      .patch('/api/v1/client/profile')
      .set(as(clientToken))
      .send({ language: 'OM' })
      .expect(200);
    expect(profile.body.language).toBe('OM');
  });

  it('staff: OTP login -> client QR -> earn (idempotent retry)', async () => {
    await api().post('/api/v1/auth/otp/request').send({ phone: '+251911000003' }).expect(202);
    const staffLogin = await api()
      .post('/api/v1/auth/otp/verify')
      .send({ phone: '+251911000003', code: sms.lastCode('+251911000003') })
      .expect(200);
    staffToken = staffLogin.body.accessToken;

    const qr = await api().get('/api/v1/client/qr').set(as(clientToken)).expect(200);
    expect(qr.body).toMatchObject({ expiresIn: 120 });
    expect(qr.body.token.split('.')).toHaveLength(3);

    const body = {
      clientToken: qr.body.token,
      amountEtb: '1000.00',
      idempotencyKey: 'e2e-earn-1',
    };
    const earn = await api().post('/api/v1/staff/earn').set(as(staffToken)).send(body).expect(201);
    expect(earn.body).toMatchObject({ coins: 10, balanceAfter: 10 });

    const retry = await api().post('/api/v1/staff/earn').set(as(staffToken)).send(body).expect(201);
    expect(retry.body.transactionId).toBe(earn.body.transactionId);
    expect(retry.body.coins).toBe(10);

    // The QR is only good for 2 minutes: a garbage token is rejected.
    await api()
      .post('/api/v1/staff/earn')
      .set(as(staffToken))
      .send({
        ...body,
        clientToken: `not.a.jwt.${'x'.repeat(40)}`,
        idempotencyKey: 'e2e-earn-2',
      })
      .expect(401);
  });

  it('client requests a redemption; staff confirms exactly once', async () => {
    const requested = await api()
      .post('/api/v1/client/redemptions')
      .set(as(clientToken))
      .send({ serviceId, idempotencyKey: 'e2e-redeem-1' })
      .expect(201);
    expect(requested.body).toMatchObject({ priceCoins: 5, balance: 10 });

    const confirmed = await api()
      .post('/api/v1/staff/redemptions/confirm')
      .set(as(staffToken))
      .send({ code: requested.body.code, idempotencyKey: 'e2e-confirm-1' })
      .expect(200);
    expect(confirmed.body).toMatchObject({ coins: -5, balanceAfter: 5 });

    // Same code again: single use.
    await api()
      .post('/api/v1/staff/redemptions/confirm')
      .set(as(staffToken))
      .send({ code: requested.body.code })
      .expect(409);

    const wallets = await api().get('/api/v1/client/wallets').set(as(clientToken)).expect(200);
    expect(wallets.body[0].balance).toBe(5);
  });

  it('owner: profile, service CRUD + image, staff onboarding, customers, ledger, report CSV', async () => {
    ownerToken = (
      await api()
        .post('/api/v1/auth/login')
        .send({ email: 'owner@e2e.et', password: 'DevPass1!' })
        .expect(200)
    ).body.accessToken;

    const patched = await api()
      .patch(`/api/v1/businesses/${businessId}`)
      .set(as(ownerToken))
      .send({ city: 'Adama' })
      .expect(200);
    expect(patched.body.city).toBe('Adama');

    const created = await api()
      .post(`/api/v1/businesses/${businessId}/services`)
      .set(as(ownerToken))
      .send({ name: 'Spa', priceCoins: 8 })
      .expect(201);

    const upload = await api()
      .post(`/api/v1/businesses/${businessId}/services/${created.body.id}/image`)
      .set(as(ownerToken))
      // A real 1x1 PNG: the API checks the file signature, not just the name.
      .attach(
        'file',
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          'base64',
        ),
        'logo.png',
      )
      .expect(200);
    expect(upload.body.imageUrl).toMatch(/^\/uploads\/.+\.png$/);
    await unlink(join(process.cwd(), 'uploads', basename(upload.body.imageUrl))).catch(
      () => undefined,
    );

    const staff = await api()
      .post(`/api/v1/businesses/${businessId}/staff`)
      .set(as(ownerToken))
      .send({ phone: '0911000088' }) // local format: normalized to E.164
      .expect(201);
    expect(staff.body.temporaryPassword).toBeTruthy();
    expect(staff.body.user.phone).toBe('+251911000088');

    const deactivated = await api()
      .patch(`/api/v1/businesses/${businessId}/staff/${staff.body.id}`)
      .set(as(ownerToken))
      .send({ status: 'SUSPENDED' })
      .expect(200);
    expect(deactivated.body.status).toBe('SUSPENDED');

    const reset = await api()
      .post(`/api/v1/businesses/${businessId}/staff/${staff.body.id}/reset-password`)
      .set(as(ownerToken))
      .expect(200);
    expect(reset.body.temporaryPassword).toBeTruthy();

    // Owner subscription read (empty until the admin assigns one later).
    const ownerSubscriptions = await api()
      .get(`/api/v1/businesses/${businessId}/subscriptions`)
      .set(as(ownerToken))
      .expect(200);
    expect(Array.isArray(ownerSubscriptions.body)).toBe(true);

    const customers = await api()
      .get(`/api/v1/businesses/${businessId}/customers`)
      .set(as(ownerToken))
      .expect(200);
    expect(customers.body.data.map((row: { customer: { id: string } }) => row.customer.id)).toContain(
      clientUserId,
    );

    const firstPage = await api()
      .get(`/api/v1/businesses/${businessId}/transactions?limit=1`)
      .set(as(ownerToken))
      .expect(200);
    expect(firstPage.body.data).toHaveLength(1);
    expect(firstPage.body.nextCursor).toBeTruthy();

    const earnOnly = await api()
      .get(`/api/v1/businesses/${businessId}/transactions?type=EARN`)
      .set(as(ownerToken))
      .expect(200);
    expect(earnOnly.body.data.length).toBeGreaterThan(0);
    expect(
      earnOnly.body.data.every((row: { type: string }) => row.type === 'EARN'),
    ).toBe(true);

    const txCsv = await api()
      .get(`/api/v1/businesses/${businessId}/transactions?format=csv`)
      .set(as(ownerToken))
      .expect(200);
    expect(txCsv.headers['content-type']).toContain('text/csv');
    expect(txCsv.text.split('\r\n')[0]).toContain('id,type,coins,amount_etb');

    const csv = await api()
      .get(`/api/v1/businesses/${businessId}/reports?period=daily&format=csv`)
      .set(as(ownerToken))
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('section,bucket');

    const json = await api()
      .get(`/api/v1/businesses/${businessId}/reports?period=daily`)
      .set(as(ownerToken))
      .expect(200);
    expect(json.body.totals).toMatchObject({ coinsIssued: 10, coinsRedeemed: 5 });
    expect(json.body.topServices[0]).toMatchObject({ serviceId, redemptions: 1 });
  });

  it('tenant isolation: owner A cannot touch business B; clients cannot call owner endpoints', async () => {
    await api()
      .patch(`/api/v1/businesses/${otherBusinessId}`)
      .set(as(ownerToken))
      .send({ city: 'X' })
      .expect(403);

    await api()
      .get(`/api/v1/businesses/${otherBusinessId}/transactions`)
      .set(as(ownerToken))
      .expect(403);

    await api()
      .get(`/api/v1/businesses/${otherBusinessId}/subscriptions`)
      .set(as(ownerToken))
      .expect(403);

    await api()
      .get(`/api/v1/businesses/${businessId}/customers`)
      .set(as(clientToken))
      .expect(403);

    await api()
      .post(`/api/v1/businesses/${businessId}/staff`)
      .set(as(clientToken))
      .send({ phone: '+251911000077' })
      .expect(403);
  });

  it('super admin: business lifecycle, subscriptions, fraud flags, audit logs, broadcast', async () => {
    adminToken = (
      await api()
        .post('/api/v1/auth/login')
        .send({ email: 'admin@e2e.et', password: 'DevPass1!' })
        .expect(200)
    ).body.accessToken;

    const registered = await api()
      .post('/api/v1/admin/businesses')
      .set(as(adminToken))
      .send({ ownerId: otherOwnerId, name: 'New Biz' })
      .expect(201);
    expect(registered.body.status).toBe('PENDING');

    const approved = await api()
      .post(`/api/v1/admin/businesses/${registered.body.id}/approve`)
      .set(as(adminToken))
      .expect(200);
    expect(approved.body.status).toBe('ACTIVE');

    await api()
      .post(`/api/v1/admin/businesses/${registered.body.id}/suspend`)
      .set(as(adminToken))
      .expect(200);

    const list = await api()
      .get('/api/v1/admin/businesses?status=SUSPENDED')
      .set(as(adminToken))
      .expect(200);
    expect(list.body.data.map((row: { id: string }) => row.id)).toContain(registered.body.id);

    const stats = await api().get('/api/v1/admin/stats').set(as(adminToken)).expect(200);
    expect(stats.body.businesses.total).toBeGreaterThanOrEqual(3);
    expect(stats.body.coins).toMatchObject({ issued: 10, redeemed: 5 });

    // Super admin edits the business profile.
    const renamed = await api()
      .patch(`/api/v1/admin/businesses/${registered.body.id}`)
      .set(as(adminToken))
      .send({ name: 'New Biz Renamed', city: 'Dire Dawa' })
      .expect(200);
    expect(renamed.body).toMatchObject({ name: 'New Biz Renamed', city: 'Dire Dawa' });

    // A business with no coin history can be deleted…
    await api()
      .delete(`/api/v1/admin/businesses/${registered.body.id}`)
      .set(as(adminToken))
      .expect(204);

    // …and a business with a ledger is deleted too: the delete cascades over
    // its transactions and redemptions (d7c17e7 replaced the old
    // BUSINESS_HAS_HISTORY 409 guard). Use a throwaway business so the shared
    // fixture keeps the history every later test depends on.
    const throwaway = await prisma.business.create({
      data: { ownerId: otherOwnerId, name: 'Ledger Biz', status: 'ACTIVE' },
    });
    await prisma.transaction.create({
      data: {
        type: 'EARN',
        customerId: clientUserId,
        businessId: throwaway.id,
        coins: 5,
        referenceId: 'e2e-cascade-delete',
      },
    });
    await api()
      .delete(`/api/v1/admin/businesses/${throwaway.id}`)
      .set(as(adminToken))
      .expect(204);
    expect(await prisma.transaction.count({ where: { businessId: throwaway.id } })).toBe(0);

    const customers = await api()
      .get('/api/v1/admin/customers')
      .set(as(adminToken))
      .expect(200);
    expect(customers.body.data.map((row: { id: string }) => row.id)).toContain(clientUserId);

    const subscription = await api()
      .post(`/api/v1/admin/businesses/${businessId}/subscriptions`)
      .set(as(adminToken))
      .send({
        plan: 'PREMIUM',
        startsAt: '2026-12-01T00:00:00.000Z',
        endsAt: '2027-12-01T00:00:00.000Z',
      })
      .expect(201);
    const cancelled = await api()
      .patch(`/api/v1/admin/subscriptions/${subscription.body.id}`)
      .set(as(adminToken))
      .send({ status: 'CANCELLED' })
      .expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');

    // The owner sees their own subscription, and nobody else's.
    const ownerView = await api()
      .get(`/api/v1/businesses/${businessId}/subscriptions`)
      .set(as(ownerToken))
      .expect(200);
    expect(ownerView.body.map((row: { id: string }) => row.id)).toContain(subscription.body.id);

    const flag = await prisma.fraudFlag.create({
      data: {
        businessId,
        customerId: clientUserId,
        type: 'EARN_VELOCITY',
        metadata: { earnCount: 9 },
      },
    });

    const openFlags = await api()
      .get('/api/v1/admin/fraud-flags?resolved=false')
      .set(as(adminToken))
      .expect(200);
    expect(openFlags.body.data.map((row: { id: string }) => row.id)).toContain(flag.id);

    const resolved = await api()
      .patch(`/api/v1/admin/fraud-flags/${flag.id}/resolve`)
      .set(as(adminToken))
      .send({ resolution: 'Checked with the owner; legitimate.' })
      .expect(200);
    expect(resolved.body.resolvedAt).toBeTruthy();
    expect(resolved.body.resolvedBy).toBeTruthy();

    const auditLogs = await api()
      .get('/api/v1/admin/audit-logs')
      .set(as(adminToken))
      .expect(200);
    expect(auditLogs.body.data.length).toBeGreaterThan(0);

    const broadcast = await api()
      .post('/api/v1/admin/notifications/broadcast')
      .set(as(adminToken))
      .send({ title: 'Hello', body: 'All active users' })
      .expect(201);
    expect(broadcast.body.sent).toBeGreaterThan(0);

    const notifications = await api()
      .get('/api/v1/client/notifications')
      .set(as(clientToken))
      .expect(200);
    expect(notifications.body.data.map((row: { title: string }) => row.title)).toContain('Hello');
  });

  it('super admin: registers an owner account that can sign in', async () => {
    const created = await api()
      .post('/api/v1/admin/owners')
      .set(as(adminToken))
      .send({
        fullName: 'New Owner',
        phone: '+251900000077',
        email: 'new-owner@e2e.et',
      })
      .expect(201);

    expect(created.body).toMatchObject({
      role: 'OWNER',
      fullName: 'New Owner',
      phone: '+251900000077',
      email: 'new-owner@e2e.et',
    });
    expect(created.body).not.toHaveProperty('passwordHash');
    // No password sent: one is generated and returned exactly once.
    expect(created.body.temporaryPassword).toMatch(/^[\w-]{12}$/);

    // It shows up in the owner list the admin business form reads.
    const owners = await api()
      .get('/api/v1/admin/customers?role=OWNER')
      .set(as(adminToken))
      .expect(200);
    expect(owners.body.data.map((row: { id: string }) => row.id)).toContain(created.body.id);

    // Owners sign in on the web with email + the generated password.
    await api()
      .post('/api/v1/auth/login')
      .send({ email: 'new-owner@e2e.et', password: created.body.temporaryPassword })
      .expect(200);

    // Update profile + password.
    const updated = await api()
      .patch(`/api/v1/admin/owners/${created.body.id}`)
      .set(as(adminToken))
      .send({ fullName: 'Renamed Owner', password: 'NewPass1!' })
      .expect(200);
    expect(updated.body).toMatchObject({ fullName: 'Renamed Owner' });

    await api()
      .post('/api/v1/auth/login')
      .send({ email: 'new-owner@e2e.et', password: created.body.temporaryPassword })
      .expect(401);
    await api()
      .post('/api/v1/auth/login')
      .send({ email: 'new-owner@e2e.et', password: 'NewPass1!' })
      .expect(200);

    // Admin reset: a new password is generated and shown once.
    const reset = await api()
      .post(`/api/v1/admin/owners/${created.body.id}/reset-password`)
      .set(as(adminToken))
      .expect(200);
    expect(reset.body.temporaryPassword).toMatch(/^[\w-]{12}$/);

    await api()
      .post('/api/v1/auth/login')
      .send({ email: 'new-owner@e2e.et', password: 'NewPass1!' })
      .expect(401);
    await api()
      .post('/api/v1/auth/login')
      .send({ email: 'new-owner@e2e.et', password: reset.body.temporaryPassword })
      .expect(200);

    // An owner who still has a business cannot be deleted.
    await api().delete(`/api/v1/admin/owners/${ownerId}`).set(as(adminToken)).expect(409);

    // Phone and email are unique.
    await api()
      .post('/api/v1/admin/owners')
      .set(as(adminToken))
      .send({
        fullName: 'New Owner',
        phone: '+251900000077',
        email: 'other-owner@e2e.et',
        password: 'OwnerPass1!',
      })
      .expect(409);

    // Without a business the owner can be deleted.
    await api()
      .delete(`/api/v1/admin/owners/${created.body.id}`)
      .set(as(adminToken))
      .expect(204);

    await api()
      .patch(`/api/v1/admin/owners/${created.body.id}`)
      .set(as(adminToken))
      .send({ fullName: 'Gone' })
      .expect(404);
  });

  it('super admin: customer CRUD is guarded by the ledger', async () => {
    const created = await api()
      .post('/api/v1/admin/customers')
      .set(as(adminToken))
      .send({ fullName: 'Managed Client', phone: '+251900000076', email: 'managed-client@e2e.et' })
      .expect(201);
    expect(created.body.role).toBe('CLIENT');
    // Customers are OTP-only: no password is generated or returned.
    expect(created.body.temporaryPassword).toBeUndefined();

    // The customer signs in with a phone + OTP code, never a password.
    await api()
      .post('/api/v1/auth/otp/request')
      .send({ phone: '+251900000076' })
      .expect(202);
    const session = await api()
      .post('/api/v1/auth/otp/verify')
      .send({
        phone: '+251900000076',
        code: sms.lastCode('+251900000076'),
        acceptedTerms: true,
      })
      .expect(200);

    const updated = await api()
      .patch(`/api/v1/admin/customers/${created.body.id}`)
      .set(as(adminToken))
      .send({ fullName: 'Managed Client 2' })
      .expect(200);
    expect(updated.body.fullName).toBe('Managed Client 2');

    const reset = await api()
      .post(`/api/v1/admin/customers/${created.body.id}/reset-password`)
      .set(as(adminToken))
      .expect(200);
    expect(reset.body.temporaryPassword).toMatch(/^[\w-]{12}$/);

    // Suspending blocks sign-in but keeps the account and its data.
    const suspended = await api()
      .patch(`/api/v1/admin/customers/${created.body.id}`)
      .set(as(adminToken))
      .send({ status: 'SUSPENDED' })
      .expect(200);
    expect(suspended.body.status).toBe('SUSPENDED');
    // A suspended account can no longer refresh its session (login is throttled).
    await api()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: session.body.refreshToken })
      .expect(401);
    await api()
      .patch(`/api/v1/admin/customers/${created.body.id}`)
      .set(as(adminToken))
      .send({ status: 'ACTIVE' })
      .expect(200);

    await api()
      .delete(`/api/v1/admin/customers/${created.body.id}`)
      .set(as(adminToken))
      .expect(204);

    // A client with coin history cannot be deleted.
    await api()
      .delete(`/api/v1/admin/customers/${clientUserId}`)
      .set(as(adminToken))
      .expect(409);
  });

  it('owner: coin-rule earn limits (min purchase, per-transaction cap, wallet cap)', async () => {
    const ruleId = (
      await api()
        .get(`/api/v1/businesses/${businessId}/coin-rules`)
        .set(as(ownerToken))
        .expect(200)
    ).body[0].id as string;
    const ruleUrl = `/api/v1/businesses/${businessId}/coin-rules/${ruleId}`;

    // The wallet starts wherever the earlier earn/redeem flow left it; read it so
    // the wallet-cap assertions below are independent of that shared state.
    const startBalance = (
      await api().get('/api/v1/client/wallets').set(as(clientToken)).expect(200)
    ).body[0].balance as number;

    // One QR is reused for every earn below (verification is stateless).
    const clientQr = (
      await api().get('/api/v1/client/qr').set(as(clientToken)).expect(200)
    ).body.token as string;
    const earn = (amountEtb: string, idempotencyKey: string) =>
      api()
        .post('/api/v1/staff/earn')
        .set(as(staffToken))
        .send({ clientToken: clientQr, amountEtb, idempotencyKey });

    // Validation: the three fields must be positive, and the coin caps integers.
    await api().patch(ruleUrl).set(as(ownerToken)).send({ minPurchaseEtb: '0' }).expect(400);
    await api().patch(ruleUrl).set(as(ownerToken)).send({ maxCoinsPerTransaction: 0 }).expect(400);
    await api().patch(ruleUrl).set(as(ownerToken)).send({ maxWalletBalance: 1.5 }).expect(400);

    // Set: min 500 ETB, cap 5 coins per earn, wallet capped just above the start.
    const walletMax = startBalance + 5;
    const limited = await api()
      .patch(ruleUrl)
      .set(as(ownerToken))
      .send({ minPurchaseEtb: '500.00', maxCoinsPerTransaction: 5, maxWalletBalance: walletMax })
      .expect(200);
    // minPurchaseEtb comes back as a Decimal string (trailing zeros dropped, like
    // etbPerCoin), so compare it numerically.
    expect(Number(limited.body.minPurchaseEtb)).toBe(500);
    expect(limited.body.maxCoinsPerTransaction).toBe(5);
    expect(limited.body.maxWalletBalance).toBe(walletMax);

    // (a) below the minimum purchase -> rejected, no ledger row.
    const belowMin = await earn('100.00', 'e2e-limits-below-min').expect(422);
    expect(belowMin.body.code).toBe('EARN_BELOW_MIN_PURCHASE');

    // (b,c) above the minimum but the 10-coin award is capped to maxCoinsPerTransaction.
    const capped = await earn('1000.00', 'e2e-limits-capped').expect(201);
    expect(capped.body).toMatchObject({
      coins: 5,
      cappedBy: 'maxCoinsPerTransaction',
      balanceAfter: startBalance + 5,
    });

    // An idempotent retry returns the original capped result and never double-awards.
    const retry = await earn('1000.00', 'e2e-limits-capped').expect(201);
    expect(retry.body.transactionId).toBe(capped.body.transactionId);
    expect(retry.body.coins).toBe(5);
    expect(retry.body.cappedBy).toBe('maxCoinsPerTransaction');

    // (d) the wallet is now at its cap: a further earn is rejected EARN_WALLET_FULL.
    const full = await earn('1000.00', 'e2e-limits-full').expect(422);
    expect(full.body.code).toBe('EARN_WALLET_FULL');

    // Clearing the limits restores today's behaviour (null = no limit).
    const cleared = await api()
      .patch(ruleUrl)
      .set(as(ownerToken))
      .send({ minPurchaseEtb: null, maxCoinsPerTransaction: null, maxWalletBalance: null })
      .expect(200);
    expect(cleared.body).toMatchObject({
      minPurchaseEtb: null,
      maxCoinsPerTransaction: null,
      maxWalletBalance: null,
    });

    // With the caps removed, the same earn is awarded in full again.
    const uncapped = await earn('1000.00', 'e2e-limits-uncapped').expect(201);
    expect(uncapped.body).toMatchObject({ coins: 10, cappedBy: null });
  });

  it('redeem activation threshold: lock -> earn -> unlock -> redeem (sticky)', async () => {
    // Register a fresh client so their wallet starts with activatedAt = null.
    await api()
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Threshold Client',
        phone: '+251900000088',
        password: '123456',
        acceptedTerms: true,
      })
      .expect(201);
    // register returns the profile only. Use OTP to get the token: /auth/login
    // is throttled to 10/min and this suite is already near the budget.
    await api().post('/api/v1/auth/otp/request').send({ phone: '+251900000088' }).expect(202);
    const lockedToken = (
      await api()
        .post('/api/v1/auth/otp/verify')
        .send({
          phone: '+251900000088',
          code: sms.lastCode('+251900000088'),
          acceptedTerms: true,
        })
        .expect(200)
    ).body.accessToken as string;

    const ruleId = (
      await api()
        .get(`/api/v1/businesses/${businessId}/coin-rules`)
        .set(as(ownerToken))
        .expect(200)
    ).body[0].id as string;
    const ruleUrl = `/api/v1/businesses/${businessId}/coin-rules/${ruleId}`;

    // Set threshold = 15 coins (etbPerCoin = 100.00).
    await api()
      .patch(ruleUrl)
      .set(as(ownerToken))
      .send({ redeemActivationCoins: 15 })
      .expect(200);

    await api().post(`/api/v1/client/businesses/${businessId}/join`).set(as(lockedToken)).expect(201);

    const qr = (await api().get('/api/v1/client/qr').set(as(lockedToken)).expect(200)).body
      .token as string;

    // Earn 10 coins (< 15): wallet remains locked.
    const earn1 = await api()
      .post('/api/v1/staff/earn')
      .set(as(staffToken))
      .send({ clientToken: qr, amountEtb: '1000.00', idempotencyKey: 'e2e-thresh-1' })
      .expect(201);
    expect(earn1.body).toMatchObject({ coins: 10, balanceAfter: 10, activatedNow: false });

    // Client wallets endpoint reports locked + coinsToActivate = 5.
    const walletsBefore = await api()
      .get('/api/v1/client/wallets')
      .set(as(lockedToken))
      .expect(200);
    expect(walletsBefore.body[0]).toMatchObject({
      balance: 10,
      activated: false,
      threshold: 15,
      coinsToActivate: 5,
    });

    // Redeem request is rejected while locked (assuming a 5-coin service exists or created).
    const service = await api()
      .post(`/api/v1/businesses/${businessId}/services`)
      .set(as(ownerToken))
      .send({ name: 'Threshold Espresso', priceCoins: 5 })
      .expect(201);

    const lockedRedeem = await api()
      .post('/api/v1/client/redemptions')
      .set(as(lockedToken))
      .send({ serviceId: service.body.id, idempotencyKey: 'e2e-thresh-redeem-locked' })
      .expect(422);
    expect(lockedRedeem.body).toMatchObject({
      code: 'REDEEM_WALLET_LOCKED',
      coinsNeeded: 5,
    });

    // Earn 5 more coins -> crosses threshold (15) -> unlocks!
    const earn2 = await api()
      .post('/api/v1/staff/earn')
      .set(as(staffToken))
      .send({ clientToken: qr, amountEtb: '500.00', idempotencyKey: 'e2e-thresh-2' })
      .expect(201);
    expect(earn2.body).toMatchObject({ coins: 5, balanceAfter: 15, activatedNow: true });

    // Redeem now succeeds and confirms!
    const req = await api()
      .post('/api/v1/client/redemptions')
      .set(as(lockedToken))
      .send({ serviceId: service.body.id, idempotencyKey: 'e2e-thresh-redeem-ok' })
      .expect(201);

    const lookup = await api()
      .get(`/api/v1/staff/redemptions/lookup?code=${req.body.code}`)
      .set(as(staffToken))
      .expect(200);
    expect(lookup.body).toMatchObject({ locked: false, coinsNeeded: null });

    await api()
      .post('/api/v1/staff/redemptions/confirm')
      .set(as(staffToken))
      .send({ code: req.body.code, idempotencyKey: 'e2e-thresh-confirm-ok' })
      .expect(200);

    // Clear threshold for subsequent tests.
    await api()
      .patch(ruleUrl)
      .set(as(ownerToken))
      .send({ redeemActivationCoins: null })
      .expect(200);
  });

  it('privacy: device registration and account deletion anonymize the user', async () => {
    const deviceToken = 'e2e-device-token-1234567890';

    await api()
      .post('/api/v1/notifications/devices')
      .set(as(clientToken))
      .send({ token: deviceToken, platform: 'android' })
      .expect(201);
    expect(await prisma.deviceToken.count({ where: { token: deviceToken } })).toBe(1);

    // The confirmation must be explicit.
    await api()
      .post('/api/v1/me/delete')
      .set(as(clientToken))
      .send({ confirmation: 'NO' })
      .expect(400);

    // A password account must re-prove ownership before deletion.
    await api()
      .post('/api/v1/me/delete')
      .set(as(clientToken))
      .send({ confirmation: 'DELETE', password: 'wrong1' })
      .expect(401);

    const deleted = await api()
      .post('/api/v1/me/delete')
      .set(as(clientToken))
      .send({ confirmation: 'DELETE', password: '123456' })
      .expect(200);
    expect(deleted.body).toEqual({ deleted: true });

    const row = await prisma.user.findUnique({ where: { id: clientUserId } });
    expect(row?.status).toBe('DELETED');
    expect(row?.phone).toBe(`deleted:${clientUserId}`);
    expect(row?.email).toBeNull();
    expect(row?.passwordHash).toBeNull();

    // Sessions and device tokens are gone with it.
    expect(await prisma.deviceToken.count({ where: { userId: clientUserId } })).toBe(0);
    expect(await prisma.refreshToken.count({ where: { userId: clientUserId } })).toBe(0);
  });

  it('rejects unauthenticated and unvalidated requests', async () => {
    await api().get('/api/v1/client/wallets').expect(401);

    await api()
      .post('/api/v1/admin/owners')
      .send({
        fullName: 'No Token',
        phone: '+251900000078',
        email: 'no-token@e2e.et',
        password: 'OwnerPass1!',
      })
      .expect(401);

    await api()
      .post('/api/v1/auth/register')
      .send({ phone: '0911000099' })
      .expect(400);

    await api()
      .post('/api/v1/auth/register')
      .send({
        fullName: 'New Client',
        phone: '+251911000099',
        password: '12345',
        acceptedTerms: true,
      })
      .expect(400); // password must be exactly 6 digits

    await api()
      .post('/api/v1/auth/register')
      .send({ phone: '+251911000099', role: 'SUPER_ADMIN' })
      .expect(400); // forbidNonWhitelisted: role is not part of the DTO
  });

  it('unclaimed customer: earn by phone -> claim via OTP -> see balance -> redeem', async () => {
    const unclaimedPhone = '+251911887766';

    // Staff awards coins by phone before the customer has the app.
    const earnRes = await api()
      .post('/api/v1/staff/earn')
      .set(as(staffToken))
      .send({
        phone: unclaimedPhone,
        amountEtb: '3000.00',
        idempotencyKey: 'e2e-unclaimed-earn-1',
      })
      .expect(201);
    expect(earnRes.body.coins).toBe(30);

    // Customer later installs the app, requests OTP, and claims their account (no name required).
    await api().post('/api/v1/auth/otp/request').send({ phone: unclaimedPhone }).expect(202);
    const code = sms.lastCode(unclaimedPhone);

    const claimRes = await api()
      .post('/api/v1/auth/otp/verify')
      .send({ phone: unclaimedPhone, code, acceptedTerms: true, language: 'EN' })
      .expect(200);

    expect(claimRes.body.user.fullName).toBeNull();
    const claimedToken = claimRes.body.accessToken as string;

    // Customer sees their previously earned balance.
    const walletsRes = await api()
      .get('/api/v1/client/wallets')
      .set(as(claimedToken))
      .expect(200);
    expect(walletsRes.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ businessId, balance: 30 }),
      ]),
    );

    // Customer redeems a service.
    const redeemRes = await api()
      .post('/api/v1/client/redemptions')
      .set(as(claimedToken))
      .send({ serviceId, idempotencyKey: 'e2e-unclaimed-redeem-1' })
      .expect(201);
    expect(redeemRes.body.code).toBeTruthy();

    await api()
      .post('/api/v1/staff/redemptions/confirm')
      .set(as(staffToken))
      .send({ code: redeemRes.body.code, idempotencyKey: 'e2e-unclaimed-confirm-1' })
      .expect(200);
  });
});
