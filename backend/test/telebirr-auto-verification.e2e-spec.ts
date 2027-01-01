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

const PASSWORD = 'TelebirrPass1!';
const OWNER1_PHONE = '+251911700001';
const OWNER2_PHONE = '+251911700002';
const ADMIN_PHONE = '+251911700003';
const CLIENT_PHONE = '+251911223344';
const NO_WALLET_PHONE = '+251911700004';
const UNKNOWN_PHONE = '+251911999999';
const DEVICE_A = 'device-owner1-telebirr-0001';
const DEVICE_B = 'device-owner2-telebirr-0002';
const ACCOUNT_A = '7000123456789';
const ACCOUNT_B1 = '700099991111';
const ACCOUNT_B2 = '700099992222';

describeWithDb('Telebirr automatic verification and reward (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let businessA: string;
  let businessB: string;
  let owner1Token: string;
  let owner2Token: string;
  let superAdminToken: string;
  let clientId: string;
  let noWalletClientId: string;

  const api = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  const payload = (overrides: Record<string, unknown> = {}) => ({
    providerId: 'telebirr',
    senderId: '127',
    transactionRef: 'TBLR00000001',
    amountEtb: '500.00',
    transactionAt: '2026-12-28T11:59:35.000Z',
    customerPhone: CLIENT_PHONE,
    customerName: 'Telebirr Client',
    receiverName: 'NEW HISTORY HOTEL',
    receiverAccount: ACCOUNT_A,
    direction: 'CREDIT',
    statusHint: 'SUCCESS',
    classification: 'INCOMING_PAYMENT',
    parserTemplate: 'telebirr-merchant-received-v1',
    parserConfidence: 0.95,
    currency: 'ETB',
    deviceId: DEVICE_A,
    autoProcess: true,
    ...overrides,
  });

  const ingest = (
    overrides: Record<string, unknown> = {},
    token = owner1Token,
    business = businessA,
  ) =>
    api()
      .post(`/api/v1/businesses/${business}/payments`)
      .set(as(token))
      .send(payload(overrides));

  let supportCounter = 0;
  const nextSupportId = () => `${++supportCounter}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

  const prepareDualEvidence = async (paymentId: string, business = businessA) => {
    const payment = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: paymentId } });
    const meta =
      typeof payment.metadata === 'object' && payment.metadata !== null && !Array.isArray(payment.metadata)
        ? (payment.metadata as Record<string, unknown>)
        : {};
    if (!(await prisma.paymentEvidence.findFirst({ where: { paymentId, evidenceRole: 'CUSTOMER_PAYER_EVIDENCE' } }))) {
      await prisma.paymentEvidence.create({
        data: {
          paymentId,
          businessId: business,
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

  const selectFsForPayment = async (
    paymentId: string,
    opts: { token?: string; business?: string } = {},
  ) => {
    const token = opts.token ?? owner1Token;
    const business = opts.business ?? businessA;
    const fsNo = `FS-${nextSupportId()}`;
    const fsOrder = await prisma.paymentFsOrder.create({
      data: {
        businessId: business,
        fsNo,
        fsNoNormalized: fsNo.toUpperCase(),
        orderStatus: 'OPEN',
        active: true,
      },
    });
    const selected = await api()
      .post(`/api/v1/businesses/${business}/payments/${paymentId}/fs-order`)
      .set(as(token))
      .send({ fsOrderId: fsOrder.id })
      .expect(200);
    return selected.body as Record<string, unknown>;
  };

  const completeReward = async (
    paymentId: string,
    opts: { token?: string; business?: string } = {},
  ) => {
    await prepareDualEvidence(paymentId, opts.business ?? businessA);
    return selectFsForPayment(paymentId, opts);
  };

  const walletBalance = async (customerId: string, businessId = businessA) =>
    (
      await prisma.coinWallet.findUniqueOrThrow({
        where: { customerId_businessId: { customerId, businessId } },
      })
    ).balance;

  const ledgerCount = (paymentId: string, businessId = businessA) =>
    prisma.transaction.count({
      where: { businessId, referenceId: `payment:${paymentId}`, type: 'EARN' },
    });

  beforeAll(async () => {
    prisma = new PrismaService({ getOrThrow: () => TEST_URL } as unknown as ConfigService);
    await prisma.$connect();
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "payment_fs_orders", "payment_evidence", "owner_payment_devices",
         "income_expense_entry_history", "income_expense_entries",
         "income_expense_accounts", "payment_sms_reviews", "payment_receiving_accounts",
         "payment_payer_aliases", "payment_settings", "payment_transactions", "audit_logs",
         "fraud_flags", "transactions", "redemptions", "coin_wallets", "services", "staff",
         "coin_rules", "campaigns", "subscriptions", "notifications", "refresh_tokens",
         "device_tokens", "businesses", "users", "otp_codes", "physical_cards" CASCADE`,
    );
    const passwordHash = await hash(PASSWORD);
    const makeUser = (
      phone: string,
      email: string,
      role: 'OWNER' | 'CLIENT' | 'SUPER_ADMIN',
      fullName: string,
    ) =>
      prisma.user.create({
        data: { phone, email, fullName, passwordHash, role, status: 'ACTIVE' },
      });

    const owner1 = await makeUser(OWNER1_PHONE, 'telebirr-owner1@e2e.et', 'OWNER', 'Owner One');
    const owner2 = await makeUser(OWNER2_PHONE, 'telebirr-owner2@e2e.et', 'OWNER', 'Owner Two');
    await makeUser(ADMIN_PHONE, 'telebirr-admin@e2e.et', 'SUPER_ADMIN', 'Admin User');
    const client = await makeUser(
      CLIENT_PHONE,
      'telebirr-client@e2e.et',
      'CLIENT',
      'Telebirr Client',
    );
    const noWallet = await makeUser(
      NO_WALLET_PHONE,
      'telebirr-nowallet@e2e.et',
      'CLIENT',
      'No Wallet Client',
    );
    clientId = client.id;
    noWalletClientId = noWallet.id;

    const bizA = await prisma.business.create({
      data: { ownerId: owner1.id, name: 'Telebirr Business A', status: 'ACTIVE' },
    });
    businessA = bizA.id;
    const bizB = await prisma.business.create({
      data: { ownerId: owner2.id, name: 'Telebirr Business B', status: 'ACTIVE' },
    });
    businessB = bizB.id;

    for (const businessId of [businessA, businessB]) {
      await prisma.coinRule.create({
        data: { businessId, etbPerCoin: '100.00', bonusMultiplier: '1.00', active: true },
      });
    }
    await prisma.paymentReceivingAccount.create({
      data: {
        businessId: businessA,
        providerId: 'telebirr',
        receiverName: 'NEW HISTORY HOTEL',
        accountNormalized: ACCOUNT_A,
        accountLast4: '6789',
        active: true,
      },
    });
    await prisma.coinWallet.create({
      data: { customerId: clientId, businessId: businessA, balance: 0, activatedAt: new Date() },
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
    owner1Token = await login('telebirr-owner1@e2e.et');
    owner2Token = await login('telebirr-owner2@e2e.et');
    superAdminToken = await login('telebirr-admin@e2e.et');

    await api()
      .post(`/api/v1/businesses/${businessA}/payments/devices`)
      .set(as(owner1Token))
      .send({ providerId: 'telebirr', deviceId: DEVICE_A })
      .expect(201);
    await api()
      .post(`/api/v1/businesses/${businessB}/payments/devices`)
      .set(as(owner2Token))
      .send({ providerId: 'telebirr', deviceId: DEVICE_B })
      .expect(201);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('automatically verifies, matches and rewards a valid Telebirr transaction exactly once', async () => {
    const before = await walletBalance(clientId);
    const res = await ingest({ transactionRef: 'TBLR00000001' }).expect(201);
    expect(res.body.payment).toMatchObject({
      providerId: 'telebirr',
      transactionRef: 'TBLR00000001',
      amountEtb: '500',
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      matchStatus: 'MATCHED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
      customerId: clientId,
    });
    expect(res.body.rewardCoins).toBeNull();
    expect(await walletBalance(clientId)).toBe(before);

    const completed = await completeReward(res.body.payment.id);
    expect(completed).toMatchObject({
      status: 'REWARDED',
      verificationStatus: 'VERIFIED',
      matchStatus: 'MATCHED',
      rewardStatus: 'REWARDED',
      coinsAwarded: 5,
      customerId: clientId,
    });
    const row = await prisma.paymentTransaction.findUniqueOrThrow({
      where: { id: res.body.payment.id },
    });
    const metadata = row.metadata as Record<string, Record<string, unknown>>;
    expect(metadata.telebirr).toMatchObject({
      workflowStage: 'REWARDED',
      autoVerified: true,
      autoRewarded: true,
      deviceTrusted: true,
      receiverEvidence: 'EXPLICIT_MATCH',
      verificationReason: 'TELEBIRR_TRUSTED_OWNER_DEVICE_REGISTERED_ACCOUNT',
    });
    expect(metadata.telebirr.workflowStages).toEqual([
      'RECEIVED',
      'PARSED',
      'VALIDATED',
      'CUSTOMER_MATCHED',
      'VERIFIED',
      'REWARDED',
    ]);
    expect(await ledgerCount(row.id)).toBe(1);
    expect(await walletBalance(clientId)).toBe(before + 5);

    const replay = await ingest({ transactionRef: 'TBLR00000001' }).expect(201);
    expect(replay.body.duplicate).toBe(true);
    expect(replay.body.rewardCoins).toBe(5);
    expect(await ledgerCount(row.id)).toBe(1);
    expect(await walletBalance(clientId)).toBe(before + 5);
  });

  it('rejects duplicate concurrent submissions but rewards at most once', async () => {
    const ref = 'TBLR00000002';
    const body = payload({ transactionRef: ref });
    const before = await walletBalance(clientId);
    const responses = await Promise.all([
      api().post(`/api/v1/businesses/${businessA}/payments`).set(as(owner1Token)).send(body),
      api().post(`/api/v1/businesses/${businessA}/payments`).set(as(owner1Token)).send(body),
    ]);
    for (const response of responses) expect([200, 201]).toContain(response.status);
    const rows = await prisma.paymentTransaction.findMany({
      where: { businessId: businessA, providerId: 'telebirr', transactionRef: ref },
    });
    const primary = rows.find((row) => row.status !== 'DUPLICATE');
    expect(primary).toBeTruthy();
    const completed = await completeReward(primary!.id);
    expect(completed.status).toBe('REWARDED');
    expect(await ledgerCount(primary!.id)).toBe(1);
    expect(await walletBalance(clientId)).toBe(before + 5);
    expect(
      responses.filter((response) => response.body.duplicate === false).length,
    ).toBeLessThanOrEqual(2);
    expect(
      await prisma.transaction.count({
        where: { businessId: businessA, referenceId: `payment:${primary!.id}`, type: 'EARN' },
      }),
    ).toBe(1);
  });

  it('rejects untrusted devices, cross-tenant owners and unsupported device providers', async () => {
    const noDevice = await ingest({
      transactionRef: 'TBLR00000003',
      deviceId: undefined,
    }).expect(201);
    expect(noDevice.body.payment).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'TELEBIRR_DEVICE_NOT_TRUSTED',
    });
    expect(noDevice.body.rewardCoins).toBeNull();

    const wrongDevice = await ingest({
      transactionRef: 'TBLR00000004',
      deviceId: DEVICE_B,
    }).expect(201);
    expect(wrongDevice.body.payment.failureReason).toBe('TELEBIRR_DEVICE_NOT_TRUSTED');
    expect(wrongDevice.body.rewardCoins).toBeNull();

    await ingest({}, owner2Token, businessA).expect(403);
    await ingest({ deviceId: DEVICE_A }, owner1Token, businessB).expect(403);

    await api()
      .post(`/api/v1/businesses/${businessA}/payments/devices`)
      .set(as(owner1Token))
      .send({ providerId: 'cbe', deviceId: 'device-unsupported-0001' })
      .expect(400);
  });

  it('requires an unambiguous registered Telebirr receiving account', async () => {
    // businessB deliberately starts with no Telebirr receiving account.
    const missingAccount = await api()
      .post(`/api/v1/businesses/${businessB}/payments`)
      .set(as(owner2Token))
      .send(payload({ transactionRef: 'TBLR00000010', deviceId: DEVICE_B, receiverName: undefined, receiverAccount: undefined }))
      .expect(201);
    expect(missingAccount.body.payment).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'TELEBIRR_RECEIVER_ACCOUNT_MISSING',
    });
    expect(missingAccount.body.rewardCoins).toBeNull();

    await prisma.paymentReceivingAccount.createMany({
      data: [
        {
          businessId: businessB,
          providerId: 'telebirr',
          receiverName: 'Telebirr B One',
          accountNormalized: ACCOUNT_B1,
          accountLast4: '1111',
          active: true,
        },
        {
          businessId: businessB,
          providerId: 'telebirr',
          receiverName: 'Telebirr B Two',
          accountNormalized: ACCOUNT_B2,
          accountLast4: '2222',
          active: true,
        },
      ],
    });
    const ambiguous = await api()
      .post(`/api/v1/businesses/${businessB}/payments`)
      .set(as(owner2Token))
      .send(payload({ transactionRef: 'TBLR00000011', deviceId: DEVICE_B, receiverName: undefined, receiverAccount: undefined }))
      .expect(201);
    expect(ambiguous.body.payment).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'TELEBIRR_RECEIVER_ACCOUNT_AMBIGUOUS',
    });
    expect(ambiguous.body.rewardCoins).toBeNull();

    const mismatch = await api()
      .post(`/api/v1/businesses/${businessB}/payments`)
      .set(as(owner2Token))
      .send(
        payload({
          transactionRef: 'TBLR00000012',
          deviceId: DEVICE_B,
          receiverName: 'Wrong Receiver',
          receiverAccount: '7000000000000',
        }),
      )
      .expect(201);
    expect(mismatch.body.payment).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'TELEBIRR_RECEIVER_ACCOUNT_MISMATCH',
    });
    expect(mismatch.body.rewardCoins).toBeNull();

    // Deactivate one of the two accounts: trusted device + single account now
    // allows verification even when the SMS does not repeat receiver details.
    await prisma.paymentReceivingAccount.updateMany({
      where: { businessId: businessB, accountNormalized: ACCOUNT_B2 },
      data: { active: false },
    });
    const single = await api()
      .post(`/api/v1/businesses/${businessB}/payments`)
      .set(as(owner2Token))
      .send(
        payload({
          transactionRef: 'TBLR00000013',
          deviceId: DEVICE_B,
          receiverName: undefined,
          receiverAccount: undefined,
          customerPhone: undefined,
          customerName: undefined,
          autoProcess: false,
        }),
      )
      .expect(201);
    expect(single.body.payment).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'CUSTOMER_EVIDENCE_PENDING',
    });
    const row = await prisma.paymentTransaction.findUniqueOrThrow({
      where: { id: single.body.payment.id },
    });
    const metadata = row.metadata as Record<string, Record<string, unknown>>;
    expect(metadata.telebirr.receiverEvidence).toBe('TRUSTED_OWNER_DEVICE_SINGLE_ACCOUNT');
    expect(metadata.receiver).toMatchObject({
      status: 'VERIFIED',
      evidence: 'TRUSTED_OWNER_DEVICE_SINGLE_ACCOUNT',
    });
  });

  it('holds missing reference/date, low parser confidence and unknown templates explicitly', async () => {
    const missingRef = await ingest({
      transactionRef: undefined,
      clientKey: 'telebirr-missing-ref-1',
      parserReason: 'MISSING_TRANSACTION_REFERENCE',
    }).expect(201);
    expect(missingRef.body.payment).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'TELEBIRR_MISSING_TRANSACTION_REFERENCE',
    });
    expect(missingRef.body.rewardCoins).toBeNull();

    const missingDate = await ingest({
      transactionRef: 'TBLR00000021',
      parserReason: 'MISSING_DATE',
    }).expect(201);
    expect(missingDate.body.payment).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'TELEBIRR_MISSING_DATE',
    });
    expect(missingDate.body.rewardCoins).toBeNull();

    const lowConfidence = await ingest({
      transactionRef: 'TBLR00000022',
      parserTemplate: 'telebirr-generic-incoming-v1',
      parserConfidence: 0.4,
    }).expect(201);
    expect(lowConfidence.body.payment).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'TELEBIRR_LOW_PARSER_CONFIDENCE',
    });
    expect(lowConfidence.body.rewardCoins).toBeNull();

    const unknownTemplate = await ingest({
      transactionRef: 'TBLR00000023',
      parserTemplate: 'telebirr-unknown-v1',
      parserReason: 'UNKNOWN_TEMPLATE',
      parserConfidence: 0.9,
    }).expect(201);
    expect(unknownTemplate.body.payment).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'TELEBIRR_UNKNOWN_SMS_TEMPLATE',
    });
    expect(unknownTemplate.body.rewardCoins).toBeNull();
  });

  it('rejects outgoing, failed and reversed classifications before creating a payment', async () => {
    for (const classification of ['OUTGOING_PAYMENT', 'PAYMENT_FAILED', 'PAYMENT_REVERSAL', 'UNKNOWN']) {
      const countBefore = await prisma.paymentTransaction.count({ where: { businessId: businessA } });
      await ingest({
        transactionRef: `TBLRCLASS${classification.length}`,
        classification,
      })
        .expect(422)
        .expect((res) => expect(res.body.code).toBe('SMS_NOT_INCOMING_PAYMENT'));
      expect(await prisma.paymentTransaction.count({ where: { businessId: businessA } })).toBe(
        countBefore,
      );
    }
  });

  it('parses the real Telebirr SMS through legacy /sms/ingest and rejects unsafe messages', async () => {
    const real = await api()
      .post('/api/v1/sms/ingest')
      .set(as(owner1Token))
      .send({
        businessId: businessA,
        sender: '127',
        body:
          'Dear NEW HISTORY HOTEL You have received ETB 1,250.00 payment from ' +
          '25191*****546 mobile number on 28/12/2026 14:59:35.Your transaction ' +
          'number is DLS4A1FF6C. Your current balance is ETB 86,467.65. ' +
          'Thank you for using telebirr Ethio telecom',
        receivedAt: '2026-12-28T12:00:00.000Z',
        deviceId: DEVICE_A,
      })
      .expect(200);
    expect(real.body.payment).toMatchObject({
      providerId: 'telebirr',
      transactionRef: 'DLS4A1FF6C',
      amountEtb: '1250',
      receiverName: 'NEW HISTORY HOTEL',
      payerAccountMasked: '25191*****546',
      classification: 'INCOMING_PAYMENT',
      parserTemplate: 'telebirr-merchant-received-v1',
      parserVersion: 'telebirr-2',
      currency: 'ETB',
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'CUSTOMER_EVIDENCE_PENDING',
    });
    expect(new Date(real.body.payment.transactionAt).toISOString()).toBe(
      '2026-12-28T11:59:35.000Z',
    );
    expect(real.body.rewardCoins).toBeNull();

    const before = await walletBalance(clientId);
    const generic = await api()
      .post('/api/v1/sms/ingest')
      .set(as(owner1Token))
      .send({
        businessId: businessA,
        sender: 'Telebirr',
        body:
          'You have received 500.00 ETB from 0911223344 on 28/12/2026 15:00:01. ' +
          'Transaction ID: TB12345678.',
        receivedAt: '2026-12-28T12:00:05.000Z',
        deviceId: DEVICE_A,
      })
      .expect(200);
    expect(generic.body.payment).toMatchObject({
      providerId: 'telebirr',
      transactionRef: 'TB12345678',
      customerPhone: CLIENT_PHONE,
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
      parserTemplate: 'telebirr-received-from-v1',
    });
    expect(await walletBalance(clientId)).toBe(before);
    expect((await completeReward(generic.body.payment.id)).status).toBe('REWARDED');
    expect(await walletBalance(clientId)).toBe(before + 5);

    for (const body of [
      'You have transferred ETB 500.00 to Abebe Kebede. Transaction ID: TB12345679.',
      'Your Telebirr transfer of ETB 500.00 to Abebe has failed. Transaction ID: TB12345680.',
      'Your Telebirr transaction ETB 500.00 from Abebe was reversed. Transaction ID: TB12345681.',
      'Telebirr verification code for payment of ETB 500 is 123456. Transaction ID: TB12345682.',
    ]) {
      await api()
        .post('/api/v1/sms/ingest')
        .set(as(owner1Token))
        .send({
          businessId: businessA,
          sender: '127',
          body,
          receivedAt: '2026-12-28T12:00:10.000Z',
          deviceId: DEVICE_A,
        })
        .expect(422)
        .expect((res) => expect(res.body.code).toBe('SMS_NOT_INCOMING_PAYMENT'));
    }

    const unknownBody = 'Telebirr: Your account balance is ETB 500.00. Download the app today.';
    await api()
      .post('/api/v1/sms/ingest')
      .set(as(owner1Token))
      .send({
        businessId: businessA,
        sender: '127',
        body: unknownBody,
        receivedAt: '2026-12-28T12:00:20.000Z',
        deviceId: DEVICE_A,
      })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('SMS_NOT_INCOMING_PAYMENT'));
    const queue = await api()
      .get(`/api/v1/businesses/${businessA}/payments/sms-reviews`)
      .set(as(owner1Token))
      .expect(200);
    expect(
      queue.body.data.some(
        (row: { rawSms: string; providerId: string; matchedTemplate: string }) =>
          row.rawSms === unknownBody &&
          row.providerId === 'telebirr' &&
          row.matchedTemplate === 'telebirr-unknown-v1',
      ),
    ).toBe(true);
  });

  it('keeps unknown customers pending and supports manual match then reward', async () => {
    const created = await ingest({
      transactionRef: 'TBLR00000031',
      customerPhone: UNKNOWN_PHONE,
      customerName: 'Unknown Telebirr Customer',
      autoProcess: true,
    }).expect(201);
    expect(created.body.payment).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      matchStatus: 'UNMATCHED',
      failureReason: 'CUSTOMER_EVIDENCE_PENDING',
    });
    expect(created.body.rewardCoins).toBeNull();
    const paymentId = created.body.payment.id as string;

    const added = await api()
      .post(`/api/v1/businesses/${businessA}/customers`)
      .set(as(owner1Token))
      .send({ phone: UNKNOWN_PHONE, fullName: 'Unknown Telebirr Customer' })
      .expect(201);
    await prepareDualEvidence(paymentId);
    const matched = await api()
      .post(`/api/v1/businesses/${businessA}/payments/${paymentId}/match`)
      .set(as(owner1Token))
      .send({ customerId: added.body.customer.id })
      .expect(201);
    expect(matched.body).toMatchObject({
      matchStatus: 'MANUAL',
      status: 'VERIFIED',
      rewardStatus: 'NOT_PROCESSED',
    });
    expect(await ledgerCount(paymentId)).toBe(0);
    const rewarded = await selectFsForPayment(paymentId);
    expect(rewarded).toMatchObject({
      status: 'REWARDED',
      rewardStatus: 'REWARDED',
      coinsAwarded: 5,
    });
    expect(await ledgerCount(paymentId)).toBe(1);
  });

  it('does not auto-create a wallet or reward for an unjoined Telebirr client', async () => {
    const res = await ingest({
      transactionRef: 'TBLR00000032',
      customerPhone: NO_WALLET_PHONE,
      customerName: 'No Wallet Client',
    }).expect(201);
    expect(res.body.payment).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      matchStatus: 'UNMATCHED',
      customerId: null,
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
    });
    expect(await ledgerCount(res.body.payment.id)).toBe(0);
    expect(
      await prisma.coinWallet.count({
        where: { customerId: noWalletClientId, businessId: businessA },
      }),
    ).toBe(0);
    const replay = await ingest({
      transactionRef: 'TBLR00000032',
      customerPhone: NO_WALLET_PHONE,
      customerName: 'No Wallet Client',
    }).expect(201);
    expect(replay.body.duplicate).toBe(true);
  });

  it('reconciles a scan-first Telebirr payment on matching SMS and rewards once', async () => {
    const ref = 'TBLRSCAN0001';
    const transactionAt = '2026-12-30T15:14:35.000Z';
    const scan = await api()
      .post(`/api/v1/businesses/${businessA}/payments/scan`)
      .set(as(owner1Token))
      .send({
        captureType: 'MANUAL',
        providerId: 'telebirr',
        transactionRef: ref,
        amountEtb: '300.00',
        transactionAt,
        payerName: 'Telebirr Client',
        receiverName: 'NEW HISTORY HOTEL',
        receiverAccount: ACCOUNT_A,
        customerId: clientId,
        idempotencyKey: 'telebirr-scan-auto-1',
      })
      .expect(201);
    expect(scan.body.payment).toMatchObject({ source: 'MANUAL', status: 'PENDING' });
    const scanId = scan.body.payment.id as string;
    const before = await walletBalance(clientId);

    const reconciled = await ingest({
      transactionRef: ref,
      amountEtb: '300.00',
      transactionAt,
    }).expect(201);
    expect(reconciled.body.payment).toMatchObject({
      id: scanId,
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
      transactionRef: ref,
    });
    expect(reconciled.body.rewardCoins).toBeNull();
    expect(await walletBalance(clientId)).toBe(before);
    const scanCompleted = await completeReward(scanId);
    expect(scanCompleted).toMatchObject({
      id: scanId,
      status: 'REWARDED',
      verificationStatus: 'VERIFIED',
      rewardStatus: 'REWARDED',
      coinsAwarded: 3,
    });
    const row = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: scanId } });
    const metadata = row.metadata as Record<string, Record<string, unknown>>;
    expect(metadata.telebirr).toMatchObject({
      workflowStage: 'REWARDED',
      autoVerified: true,
      autoRewarded: true,
      deviceTrusted: true,
    });
    expect(await ledgerCount(scanId)).toBe(1);
    expect(await walletBalance(clientId)).toBe(before + 3);

    const replay = await ingest({
      transactionRef: ref,
      amountEtb: '300.00',
      transactionAt,
    }).expect(201);
    expect(replay.body.duplicate).toBe(true);
    expect(await ledgerCount(scanId)).toBe(1);
  });

  it('verifies and rewards a late-arriving Telebirr SMS exactly once', async () => {
    const ref = 'TBLRLATE0001';
    const before = await walletBalance(clientId);
    const res = await ingest({
      transactionRef: ref,
      transactionAt: '2026-12-20T15:14:35.000Z',
      receivedAt: '2026-12-31T06:00:00.000Z',
    }).expect(201);
    expect(res.body.payment).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
    });
    expect(await walletBalance(clientId)).toBe(before);
    const lateCompleted = await completeReward(res.body.payment.id);
    expect(lateCompleted).toMatchObject({
      status: 'REWARDED',
      verificationStatus: 'VERIFIED',
      rewardStatus: 'REWARDED',
      coinsAwarded: 5,
    });
    expect(await walletBalance(clientId)).toBe(before + 5);
    const replay = await ingest({
      transactionRef: ref,
      transactionAt: '2026-12-20T15:14:35.000Z',
      receivedAt: '2026-12-31T06:01:00.000Z',
    }).expect(201);
    expect(replay.body.duplicate).toBe(true);
    const row = await prisma.paymentTransaction.findFirstOrThrow({
      where: { businessId: businessA, providerId: 'telebirr', transactionRef: ref, status: { not: 'DUPLICATE' } },
    });
    expect(await ledgerCount(row.id)).toBe(1);
  });

  it('keeps payment VERIFIED with NO_REWARD or REWARD_FAILED and supports safe retry', async () => {
    const ruleBefore = await prisma.coinRule.findUniqueOrThrow({ where: { businessId: businessA } });
    await prisma.coinRule.update({
      where: { businessId: businessA },
      data: { bonusMultiplier: '0.05' },
    });
    let noRewardId = '';
    try {
      const noReward = await ingest({
        transactionRef: 'TBLRNOREWARD1',
        amountEtb: '5.00',
      }).expect(201);
      noRewardId = noReward.body.payment.id as string;
      expect(noReward.body.payment.status).toBe('PENDING_CONFIRMATION');
      const noRewardCompleted = await completeReward(noRewardId);
      expect(noRewardCompleted).toMatchObject({
        status: 'VERIFIED',
        verificationStatus: 'VERIFIED',
        matchStatus: 'MATCHED',
        rewardStatus: 'NO_REWARD',
        coinsAwarded: 0,
      });
      expect(['AMOUNT_TOO_SMALL', 'EARN_BELOW_MIN_PURCHASE']).toContain(
        noRewardCompleted.rewardReason,
      );
      expect(noRewardCompleted.status).not.toBe('FAILED');
      expect(await ledgerCount(noRewardId)).toBe(0);
    } finally {
      await prisma.coinRule.update({
        where: { businessId: businessA },
        data: { bonusMultiplier: ruleBefore.bonusMultiplier },
      });
    }

    await prisma.coinRule.update({
      where: { businessId: businessA },
      data: { active: false },
    });
    let failedId = '';
    try {
      const failed = await ingest({
        transactionRef: 'TBLRFAILED001',
        amountEtb: '500.00',
      }).expect(201);
      failedId = failed.body.payment.id as string;
      expect(failed.body.payment.status).toBe('PENDING_CONFIRMATION');
      const failedCompleted = await completeReward(failedId);
      expect(failedCompleted).toMatchObject({
        status: 'VERIFIED',
        verificationStatus: 'VERIFIED',
        matchStatus: 'MATCHED',
        rewardStatus: 'REWARD_FAILED',
        failureReason: null,
      });
      expect(failedCompleted.rewardReason).toBe('COIN_RULE_NOT_CONFIGURED');
      expect(failedCompleted.status).not.toBe('FAILED');
      expect(await ledgerCount(failedId)).toBe(0);
    } finally {
      await prisma.coinRule.update({
        where: { businessId: businessA },
        data: { active: true },
      });
    }

    const retried = await api()
      .post(`/api/v1/businesses/${businessA}/payments/${failedId}/process`)
      .set(as(owner1Token))
      .expect(201);
    expect(retried.body).toMatchObject({
      coinsAwarded: 5,
      alreadyRewarded: false,
    });
    const fresh = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: failedId } });
    expect(fresh).toMatchObject({
      status: 'REWARDED',
      verificationStatus: 'VERIFIED',
      rewardStatus: 'REWARDED',
      coinsAwarded: 5,
    });
    expect(await ledgerCount(failedId)).toBe(1);
    const retryAgain = await api()
      .post(`/api/v1/businesses/${businessA}/payments/${failedId}/process`)
      .set(as(owner1Token))
      .expect(201);
    expect(retryAgain.body.alreadyRewarded).toBe(true);
    expect(await ledgerCount(failedId)).toBe(1);
  });

  it('reverses a Telebirr reward with an append-only adjustment and never re-rewards duplicates', async () => {
    const ref = 'TBLRREVERSE1';
    const before = await walletBalance(clientId);
    const created = await ingest({ transactionRef: ref }).expect(201);
    expect(created.body.payment.status).toBe('PENDING_CONFIRMATION');
    const paymentId = created.body.payment.id as string;
    expect(await walletBalance(clientId)).toBe(before);
    expect((await completeReward(paymentId)).status).toBe('REWARDED');
    expect(await walletBalance(clientId)).toBe(before + 5);

    const reversed = await api()
      .post(`/api/v1/businesses/${businessA}/payments/${paymentId}/reverse`)
      .set(as(owner1Token))
      .send({ reason: 'Wrong customer for Telebirr reward' })
      .expect(201);
    expect(reversed.body).toMatchObject({ status: 'REVERSED', rewardStatus: 'REVERSED' });
    expect(await walletBalance(clientId)).toBe(before);
    expect(
      await prisma.transaction.count({
        where: { businessId: businessA, referenceId: `payment-reversal:${paymentId}`, type: 'ADJUST' },
      }),
    ).toBe(1);
    const row = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: paymentId } });
    const metadata = row.metadata as Record<string, Record<string, unknown>>;
    expect(metadata.telebirr.workflowStage).toBe('REVERSED');

    const replay = await ingest({ transactionRef: ref }).expect(201);
    expect(replay.body.duplicate).toBe(true);
    expect(replay.body.payment.status).toBe('REVERSED');
    expect(await ledgerCount(paymentId)).toBe(1);
    expect(await walletBalance(clientId)).toBe(before);
  });

  it('configures a business-specific Telebirr receiving account and toggles active status safely', async () => {
    const created = await api()
      .post(`/api/v1/businesses/${businessA}/payments/receiving-accounts`)
      .set(as(owner1Token))
      .send({
        providerId: 'telebirr',
        receiverName: 'Telebirr Config Hotel',
        accountNumber: '700055556666',
        active: true,
      })
      .expect(201);
    expect(created.body).toMatchObject({
      providerId: 'telebirr',
      receiverName: 'Telebirr Config Hotel',
      accountMasked: '****6666',
      active: true,
    });
    expect(JSON.stringify(created.body)).not.toContain('700055556666');

    const disabled = await api()
      .patch(`/api/v1/businesses/${businessA}/payments/receiving-accounts/${created.body.id}`)
      .set(as(owner1Token))
      .send({ active: false })
      .expect(200);
    expect(disabled.body).toMatchObject({
      id: created.body.id,
      providerId: 'telebirr',
      receiverName: 'Telebirr Config Hotel',
      accountMasked: '****6666',
      active: false,
    });

    const enabled = await api()
      .patch(`/api/v1/businesses/${businessA}/payments/receiving-accounts/${created.body.id}`)
      .set(as(owner1Token))
      .send({ active: true })
      .expect(200);
    expect(enabled.body.active).toBe(true);

    await api()
      .delete(`/api/v1/businesses/${businessA}/payments/receiving-accounts/${created.body.id}`)
      .set(as(owner1Token))
      .expect(200);
  });

  it('exposes admin Telebirr monitoring endpoints to super admin only', async () => {
    const summary = await api()
      .get('/api/v1/admin/telebirr-payments/summary')
      .set(as(superAdminToken))
      .expect(200);
    expect(summary.body).toMatchObject({
      autoVerified: expect.any(Number),
      autoRewarded: expect.any(Number),
      pendingReview: expect.any(Number),
      unmatchedCustomers: expect.any(Number),
      duplicates: expect.any(Number),
      failed: expect.any(Number),
      noReward: expect.any(Number),
      rewardFailed: expect.any(Number),
      totalCoinsDistributed: expect.any(Number),
    });
    expect(summary.body.autoVerified).toBeGreaterThanOrEqual(1);
    expect(summary.body.autoRewarded).toBeGreaterThanOrEqual(1);

    const list = await api()
      .get('/api/v1/admin/telebirr-payments?tab=AUTO_VERIFIED&limit=50')
      .set(as(superAdminToken))
      .expect(200);
    expect(list.body.data.length).toBeGreaterThanOrEqual(1);
    const refs = list.body.data.map((row: { transactionRef: string }) => row.transactionRef);
    expect(refs).toContain('TBLR00000001');

    const first = await prisma.paymentTransaction.findFirstOrThrow({
      where: { businessId: businessA, providerId: 'telebirr', transactionRef: 'TBLR00000001' },
    });
    const detail = await api()
      .get(`/api/v1/admin/telebirr-payments/${first.id}`)
      .set(as(superAdminToken))
      .expect(200);
    expect(detail.body.payment).toMatchObject({
      id: first.id,
      status: 'REWARDED',
      verificationStatus: 'VERIFIED',
      rewardStatus: 'REWARDED',
    });
    expect(detail.body.payment.ownerSms.transactionRef).toBe('TBLR00000001');
    expect(detail.body.auditHistory.length).toBeGreaterThan(0);

    await api()
      .get('/api/v1/admin/telebirr-payments/summary')
      .set(as(owner1Token))
      .expect(403);
    await api()
      .get(`/api/v1/admin/telebirr-payments/${first.id}`)
      .set(as(owner1Token))
      .expect(403);
  });
});
