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

const PASSWORD = 'EbirrPass1!';
const OWNER1_PHONE = '+251911500001';
const OWNER2_PHONE = '+251911500002';
const CLIENT_PHONE = '+251980030903';
const NO_WALLET_PHONE = '+251911500004';
const UNKNOWN_PHONE = '+251911999999';
const DEVICE_A = 'device-owner1-ebirr-0001';
const DEVICE_B = 'device-owner2-ebirr-0002';

describeWithDb('EBirr automatic verification and reward (e2e)', () => {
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
    providerId: 'ebirr',
    senderId: 'EBIRR',
    transactionRef: '803054471133',
    amountEtb: '5.00',
    transactionAt: '2026-12-30T15:14:35.000Z',
    customerPhone: '+251980030903',
    customerName: 'Ibrahim kamil Ibrahim',
    direction: 'CREDIT',
    statusHint: 'SUCCESS',
    parserVersion: 'ebirr-2',
    deviceId: DEVICE_A,
    autoProcess: false,
    ...overrides,
  });

  const ingest = (overrides: Record<string, unknown> = {}, token = owner1Token, business = businessA) =>
    api()
      .post(`/api/v1/businesses/${business}/payments`)
      .set(as(token))
      .send(payload(overrides));

  let supportCounter = 0;
  const nextSupportId = () => `${++supportCounter}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

  /** Test fixture for the workflow events already covered by dual-SMS E2E. */
  const completeReward = async (
    paymentId: string,
    opts: { token?: string; business?: string } = {},
  ) => {
    const token = opts.token ?? owner1Token;
    const business = opts.business ?? businessA;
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

  beforeAll(async () => {
    prisma = new PrismaService({ getOrThrow: () => TEST_URL } as unknown as ConfigService);
    await prisma.$connect();
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "payment_fs_orders", "payment_evidence", "owner_payment_devices", "income_expense_entry_history",
         "income_expense_entries", "income_expense_accounts", "payment_receiving_accounts",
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

    const owner1 = await makeUser(OWNER1_PHONE, 'ebirr-owner1@e2e.et', 'OWNER', 'Owner One');
    const owner2 = await makeUser(OWNER2_PHONE, 'ebirr-owner2@e2e.et', 'OWNER', 'Owner Two');
    await makeUser('+251911500003', 'ebirr-admin@e2e.et', 'SUPER_ADMIN', 'Admin User');
    const client = await makeUser(CLIENT_PHONE, 'ebirr-client@e2e.et', 'CLIENT', 'Ibrahim kamil Ibrahim');
    const noWallet = await makeUser(
      NO_WALLET_PHONE,
      'ebirr-nowallet@e2e.et',
      'CLIENT',
      'No Wallet Client',
    );
    clientId = client.id;
    noWalletClientId = noWallet.id;

    const bizA = await prisma.business.create({
      data: { ownerId: owner1.id, name: 'EBirr Business A', status: 'ACTIVE' },
    });
    businessA = bizA.id;
    const bizB = await prisma.business.create({
      data: { ownerId: owner2.id, name: 'EBirr Business B', status: 'ACTIVE' },
    });
    businessB = bizB.id;

    for (const businessId of [businessA, businessB]) {
      await prisma.coinRule.create({
        data: { businessId, etbPerCoin: '1.00', bonusMultiplier: '1.00', active: true },
      });
      await prisma.paymentReceivingAccount.create({
        data: {
          businessId,
          providerId: 'ebirr',
          receiverName: 'KAAFI',
          accountNormalized: '1000123456789',
          accountLast4: '6789',
          active: true,
        },
      });
    }
    // Client has wallets at both businesses to verify cross-business isolation.
    await prisma.coinWallet.createMany({
      data: [
        { customerId: clientId, businessId: businessA, balance: 0, activatedAt: new Date() },
        { customerId: clientId, businessId: businessB, balance: 0, activatedAt: new Date() },
      ],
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
    owner1Token = await login('ebirr-owner1@e2e.et');
    owner2Token = await login('ebirr-owner2@e2e.et');
    superAdminToken = await login('ebirr-admin@e2e.et');

    await api()
      .post(`/api/v1/businesses/${businessA}/payments/devices`)
      .set(as(owner1Token))
      .send({ providerId: 'ebirr', deviceId: DEVICE_A })
      .expect(201);
    await api()
      .post(`/api/v1/businesses/${businessB}/payments/devices`)
      .set(as(owner2Token))
      .send({ providerId: 'ebirr', deviceId: DEVICE_B })
      .expect(201);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('automatically verifies, matches and rewards the supplied EBirr SMS transaction', async () => {
    const res = await ingest({
      receiptUrl: 'https://receipt.ebirr.com/KAAFI/803054471133',
    }).expect(201);

    expect(res.body.payment).toMatchObject({
      providerId: 'ebirr',
      transactionRef: '803054471133',
      amountEtb: '5',
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      matchStatus: 'MATCHED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
      customerId: clientId,
    });
    expect(res.body.rewardCoins).toBeNull();
    const pendingRow = await prisma.paymentTransaction.findUniqueOrThrow({
      where: { id: res.body.payment.id },
    });
    const pendingMeta = pendingRow.metadata as Record<string, Record<string, unknown>>;
    expect(pendingMeta.ebirr).toMatchObject({
      workflowStage: 'CUSTOMER_EVIDENCE_REQUIRED',
      autoVerified: true,
      autoRewarded: false,
      deviceTrusted: true,
      receiverEvidence: 'TRUSTED_OWNER_DEVICE_SINGLE_ACCOUNT',
      verificationReason: 'EBIRR_TRUSTED_OWNER_DEVICE_REGISTERED_ACCOUNT',
    });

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
    expect(metadata.ebirr).toMatchObject({
      workflowStage: 'REWARDED',
      autoVerified: true,
      autoRewarded: true,
      deviceTrusted: true,
      receiverEvidence: 'TRUSTED_OWNER_DEVICE_SINGLE_ACCOUNT',
      verificationReason: 'EBIRR_TRUSTED_OWNER_DEVICE_REGISTERED_ACCOUNT',
    });
    expect(metadata.ebirr.workflowStages).toEqual([
      'RECEIVED',
      'PARSED',
      'VALIDATED',
      'CUSTOMER_MATCHED',
      'VERIFIED',
      'REWARDED',
    ]);
    expect(row.transactionId).toBeTruthy();

    const ledger = await prisma.transaction.findMany({
      where: { businessId: businessA, referenceId: `payment:${row.id}` },
    });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ type: 'EARN', coins: 5, customerId: clientId });

    const walletA = await prisma.coinWallet.findUniqueOrThrow({
      where: { customerId_businessId: { customerId: clientId, businessId: businessA } },
    });
    expect(walletA.balance).toBe(5);
    // Cross-business wallet is untouched.
    const walletB = await prisma.coinWallet.findUniqueOrThrow({
      where: { customerId_businessId: { customerId: clientId, businessId: businessB } },
    });
    expect(walletB.balance).toBe(0);
  });

  it('never double-rewards duplicate or concurrently delivered SMS', async () => {
    const replay = await ingest({}).expect(201);
    expect(replay.body.duplicate).toBe(true);
    expect(replay.body.rewardCoins).toBe(5);

    const ref = '803054471199';
    const body = payload({ transactionRef: ref });
    const responses = await Promise.all([
      api().post(`/api/v1/businesses/${businessA}/payments`).set(as(owner1Token)).send(body),
      api().post(`/api/v1/businesses/${businessA}/payments`).set(as(owner1Token)).send(body),
    ]);
    for (const response of responses) expect([200, 201]).toContain(response.status);

    const rows = await prisma.paymentTransaction.findMany({
      where: { businessId: businessA, providerId: 'ebirr', transactionRef: ref },
    });
    const primary = rows.find((row) => row.status !== 'DUPLICATE');
    expect(primary).toBeTruthy();
    expect((await completeReward(primary!.id)).status).toBe('REWARDED');
    expect(
      await prisma.transaction.count({
        where: { businessId: businessA, referenceId: `payment:${primary!.id}`, type: 'EARN' },
      }),
    ).toBe(1);
    const wallet = await prisma.coinWallet.findUniqueOrThrow({
      where: { customerId_businessId: { customerId: clientId, businessId: businessA } },
    });
    expect(wallet.balance).toBe(10);
  });

  it('holds for review when receiver evidence or trusted device is missing', async () => {
    const noDevice = await ingest({
      transactionRef: '803054471211',
      receiverName: 'KAAFI',
      deviceId: undefined,
    }).expect(201);
    expect(noDevice.body.payment).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'EBIRR_DEVICE_NOT_TRUSTED',
    });
    expect(noDevice.body.rewardCoins).toBeNull();

    const wrongReceiver = await ingest({
      transactionRef: '803054471212',
      receiverAccount: '9999999999999',
    }).expect(201);
    expect(wrongReceiver.body.payment).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'RECEIVER_ACCOUNT_MISMATCH',
    });
    expect(wrongReceiver.body.rewardCoins).toBeNull();

    // A second active EBirr receiving account makes the account ambiguous.
    await prisma.paymentReceivingAccount.create({
      data: {
        businessId: businessB,
        providerId: 'ebirr',
        receiverName: 'KAAFI 2',
        accountNormalized: '100099996789',
        accountLast4: '6789',
        active: true,
      },
    });
    const ambiguous = await api()
      .post(`/api/v1/businesses/${businessB}/payments`)
      .set(as(owner2Token))
      .send(
        payload({ transactionRef: '803054471213', receiverName: 'KAAFI', deviceId: DEVICE_B }),
      )
      .expect(201);
    expect(ambiguous.body.payment).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'EBIRR_RECEIVER_ACCOUNT_AMBIGUOUS',
    });
    expect(
      (
        await prisma.paymentReceivingAccount.findFirstOrThrow({
          where: { businessId: businessB, accountNormalized: '100099996789' },
        })
      ).id,
    ).toBeTruthy();
    await prisma.paymentReceivingAccount.deleteMany({
      where: { businessId: businessB, accountNormalized: '100099996789' },
    });

    // No registered receiving account is missing receiver evidence, not ambiguity.
    const configuredB = await prisma.paymentReceivingAccount.findFirstOrThrow({
      where: { businessId: businessB, providerId: 'ebirr' },
    });
    await prisma.paymentReceivingAccount.delete({ where: { id: configuredB.id } });
    const noAccount = await api()
      .post(`/api/v1/businesses/${businessB}/payments`)
      .set(as(owner2Token))
      .send(
        payload({ transactionRef: '803054471220', receiverName: 'KAAFI', deviceId: DEVICE_B }),
      )
      .expect(201);
    expect(noAccount.body.payment).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
      failureReason: 'RECEIVER_ACCOUNT_NOT_CONFIGURED',
    });
    expect(noAccount.body.rewardCoins).toBeNull();
    await prisma.paymentReceivingAccount.create({
      data: {
        businessId: businessB,
        providerId: 'ebirr',
        receiverName: configuredB.receiverName,
        accountNormalized: configuredB.accountNormalized,
        accountLast4: configuredB.accountLast4,
        active: true,
      },
    });
  });

  it('rejects cross-tenant device/business access and keeps wallets isolated', async () => {
    await api()
      .post(`/api/v1/businesses/${businessA}/payments/devices`)
      .set(as(owner2Token))
      .send({ providerId: 'ebirr', deviceId: DEVICE_B })
      .expect(403);
    await api()
      .post(`/api/v1/businesses/${businessB}/payments`)
      .set(as(owner1Token))
      .send(payload({ transactionRef: '803054471214', deviceId: DEVICE_A }))
      .expect(403);
    // Same client's wallet at business B stays untouched by business A rewards.
    const walletB = await prisma.coinWallet.findUniqueOrThrow({
      where: { customerId_businessId: { customerId: clientId, businessId: businessB } },
    });
    expect(walletB.balance).toBe(0);
  });

  it('holds unknown customers for review instead of attaching the wrong customer', async () => {
    const res = await ingest({
      transactionRef: '803054471215',
      customerPhone: UNKNOWN_PHONE,
      customerName: 'Unknown Person',
    }).expect(201);
    expect(res.body.payment).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      matchStatus: 'UNMATCHED',
      customerId: null,
    });
    expect(res.body.rewardCoins).toBeNull();
    const row = await prisma.paymentTransaction.findUniqueOrThrow({
      where: { id: res.body.payment.id },
    });
    const meta = row.metadata as Record<string, Record<string, unknown>>;
    expect(meta.ebirr.workflowStage).toBe('CUSTOMER_EVIDENCE_REQUIRED');
  });

  it('does not auto-create a wallet or reward for an unjoined client without wallet', async () => {
    const res = await ingest({
      transactionRef: '803054471216',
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
    expect(res.body.rewardCoins).toBeNull();
    expect(
      await prisma.coinWallet.count({ where: { customerId: noWalletClientId, businessId: businessA } }),
    ).toBe(0);

    const replay = await ingest({
      transactionRef: '803054471216',
      customerPhone: NO_WALLET_PHONE,
      customerName: 'No Wallet Client',
    }).expect(201);
    expect(replay.body.duplicate).toBe(true);
  });

  it('keeps a verified EBirr payment VERIFIED with NO_REWARD when calculated coins are zero', async () => {
    const ruleBefore = await prisma.coinRule.findUniqueOrThrow({ where: { businessId: businessA } });
    const walletBefore = await prisma.coinWallet.findUniqueOrThrow({
      where: { customerId_businessId: { customerId: clientId, businessId: businessA } },
    });
    await prisma.coinRule.update({
      where: { businessId: businessA },
      data: { bonusMultiplier: '0.05' },
    });
    try {
      const res = await ingest({ transactionRef: '803054471230' }).expect(201);
      expect(res.body.payment.status).toBe('PENDING_CONFIRMATION');
      const completed = await completeReward(res.body.payment.id);
      expect(completed).toMatchObject({
        status: 'VERIFIED',
        verificationStatus: 'VERIFIED',
        matchStatus: 'MATCHED',
        rewardStatus: 'NO_REWARD',
        rewardReason: 'AMOUNT_TOO_SMALL',
        coinsAwarded: 0,
        failureReason: null,
        transactionId: null,
      });

      const row = await prisma.paymentTransaction.findUniqueOrThrow({
        where: { id: res.body.payment.id },
      });
      expect(row.status).toBe('VERIFIED');
      expect(row.rewardStatus).toBe('NO_REWARD');
      expect(row.rewardReason).toBe('AMOUNT_TOO_SMALL');
      expect(row.failureReason).toBeNull();
      expect(row.coinsAwarded).toBe(0);
      expect(row.transactionId).toBeNull();
      const metadata = row.metadata as Record<string, Record<string, unknown>>;
      expect(metadata.ebirr).toMatchObject({
        workflowStage: 'NO_REWARD',
        autoVerified: true,
        autoRewarded: false,
        verificationReason: 'EBIRR_TRUSTED_OWNER_DEVICE_REGISTERED_ACCOUNT',
      });
      expect(
        await prisma.transaction.count({
          where: { businessId: businessA, referenceId: `payment:${row.id}`, type: 'EARN' },
        }),
      ).toBe(0);
      expect(
        (await prisma.coinWallet.findUniqueOrThrow({
          where: { customerId_businessId: { customerId: clientId, businessId: businessA } },
        })).balance,
      ).toBe(walletBefore.balance);

      // NO_REWARD is not a payment failure and is not endlessly retried.
      await api()
        .post(`/api/v1/businesses/${businessA}/payments/${row.id}/process`)
        .set(as(owner1Token))
        .send({})
        .expect(409)
        .expect((processRes) => expect(processRes.body.code).toBe('REWARD_NOT_ELIGIBLE'));

      // Duplicate SMS delivery never changes the verified payment or rewards it.
      const replay = await ingest({ transactionRef: '803054471230' }).expect(201);
      expect(replay.body).toMatchObject({ duplicate: true, rewardCoins: null });
      expect(replay.body.payment).toMatchObject({
        status: 'VERIFIED',
        verificationStatus: 'VERIFIED',
        matchStatus: 'MATCHED',
        rewardStatus: 'NO_REWARD',
        rewardReason: 'AMOUNT_TOO_SMALL',
        coinsAwarded: 0,
      });
      expect(
        await prisma.transaction.count({
          where: { businessId: businessA, referenceId: `payment:${row.id}`, type: 'EARN' },
        }),
      ).toBe(0);
    } finally {
      await prisma.coinRule.update({
        where: { businessId: businessA },
        data: {
          bonusMultiplier: ruleBefore.bonusMultiplier,
          active: ruleBefore.active,
        },
      });
    }
  });

  it('keeps a technical reward failure VERIFIED + REWARD_FAILED and retries once with idempotency', async () => {
    const ruleBefore = await prisma.coinRule.findUniqueOrThrow({ where: { businessId: businessA } });
    const walletBefore = await prisma.coinWallet.findUniqueOrThrow({
      where: { customerId_businessId: { customerId: clientId, businessId: businessA } },
    });
    await prisma.coinRule.update({
      where: { businessId: businessA },
      data: { active: false },
    });
    let paymentId = '';
    try {
      const res = await ingest({ transactionRef: '803054471231' }).expect(201);
      paymentId = res.body.payment.id as string;
      expect(res.body.payment.status).toBe('PENDING_CONFIRMATION');
      const completed = await completeReward(paymentId);
      expect(completed).toMatchObject({
        status: 'VERIFIED',
        verificationStatus: 'VERIFIED',
        matchStatus: 'MATCHED',
        rewardStatus: 'REWARD_FAILED',
        rewardReason: 'COIN_RULE_NOT_CONFIGURED',
        coinsAwarded: 0,
        failureReason: null,
      });

      const failedRow = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: paymentId } });
      expect(failedRow.status).toBe('VERIFIED');
      expect(failedRow.verificationStatus).toBe('VERIFIED');
      expect(failedRow.matchStatus).toBe('MATCHED');
      expect(failedRow.rewardStatus).toBe('REWARD_FAILED');
      expect(failedRow.rewardReason).toBe('COIN_RULE_NOT_CONFIGURED');
      expect(failedRow.failureReason).toBeNull();
      expect(
        await prisma.transaction.count({
          where: { businessId: businessA, referenceId: `payment:${paymentId}`, type: 'EARN' },
        }),
      ).toBe(0);

      // Recoverable failure may be retried, but still stays verified on failure.
      await api()
        .post(`/api/v1/businesses/${businessA}/payments/${paymentId}/process`)
        .set(as(owner1Token))
        .send({})
        .expect(422)
        .expect((retryRes) => expect(retryRes.body.code).toBe('COIN_RULE_NOT_CONFIGURED'));
      expect((await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: paymentId } })).status)
        .toBe('VERIFIED');

      await prisma.coinRule.update({
        where: { businessId: businessA },
        data: { active: true },
      });
      const retried = await api()
        .post(`/api/v1/businesses/${businessA}/payments/${paymentId}/process`)
        .set(as(owner1Token))
        .send({});
      expect([200, 201]).toContain(retried.status);
      expect(retried.body).toMatchObject({
        coinsAwarded: 5,
        alreadyRewarded: false,
      });
      expect(retried.body.payment).toMatchObject({
        status: 'REWARDED',
        verificationStatus: 'VERIFIED',
        matchStatus: 'MATCHED',
        rewardStatus: 'REWARDED',
        rewardReason: null,
        coinsAwarded: 5,
      });

      const secondRetry = await api()
        .post(`/api/v1/businesses/${businessA}/payments/${paymentId}/process`)
        .set(as(owner1Token))
        .send({});
      expect([200, 201]).toContain(secondRetry.status);
      expect(secondRetry.body).toMatchObject({ coinsAwarded: 5, alreadyRewarded: true });
      expect(
        await prisma.transaction.count({
          where: { businessId: businessA, referenceId: `payment:${paymentId}`, type: 'EARN' },
        }),
      ).toBe(1);
      expect(
        (await prisma.coinWallet.findUniqueOrThrow({
          where: { customerId_businessId: { customerId: clientId, businessId: businessA } },
        })).balance,
      ).toBe(walletBefore.balance + 5);
    } finally {
      await prisma.coinRule.update({
        where: { businessId: businessA },
        data: {
          bonusMultiplier: ruleBefore.bonusMultiplier,
          active: ruleBefore.active,
        },
      });
    }
  });

  it('rejects sender-side outgoing SMS and verifies receiver-side SMS once for the same reference', async () => {
    const paymentCountBefore = await prisma.paymentTransaction.count({ where: { businessId: businessA } });
    const walletBefore = await prisma.coinWallet.findUniqueOrThrow({
      where: { customerId_businessId: { customerId: clientId, businessId: businessA } },
    });
    const outgoing = await api()
      .post('/api/v1/sms/ingest')
      .set(as(owner1Token))
      .send({
        businessId: businessA,
        sender: 'EBIRR',
        body:
          'EBIRR: You have successfully transferred ETB 5.00 to Ibrahim Kamil (0980030903) ' +
          'on 30/12/26 18:14:35 Ref: 803054471250',
        receivedAt: '2026-12-30T15:14:35.000Z',
        deviceId: DEVICE_A,
      })
      .expect(422);
    expect(outgoing.body.code).toBe('SMS_NOT_INCOMING_PAYMENT');
    expect(await prisma.paymentTransaction.count({ where: { businessId: businessA } })).toBe(
      paymentCountBefore,
    );
    expect(
      (await prisma.coinWallet.findUniqueOrThrow({
        where: { customerId_businessId: { customerId: clientId, businessId: businessA } },
      })).balance,
    ).toBe(walletBefore.balance);

    const receiverBody =
      'EBIRR: ETB 5.00 credited to KAAFI account 1000123456789 from Ibrahim Kamil Ibrahim ' +
      '(980030903) on 30/12/26 18:14:35 Ref: 803054471250';
    const incoming = await api()
      .post('/api/v1/sms/ingest')
      .set(as(owner1Token))
      .send({
        businessId: businessA,
        sender: 'EBIRR',
        body: receiverBody,
        receivedAt: '2026-12-30T15:15:00.000Z',
        deviceId: DEVICE_A,
      })
      .expect(200);
    expect(incoming.body.payment).toMatchObject({
      transactionRef: '803054471250',
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      matchStatus: 'MATCHED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
    });
    expect(incoming.body.rewardCoins).toBeNull();
    const incomingCompleted = await completeReward(incoming.body.payment.id);
    expect(incomingCompleted).toMatchObject({
      status: 'REWARDED',
      verificationStatus: 'VERIFIED',
      rewardStatus: 'REWARDED',
      coinsAwarded: 5,
    });

    const duplicate = await api()
      .post('/api/v1/sms/ingest')
      .set(as(owner1Token))
      .send({
        businessId: businessA,
        sender: 'EBIRR',
        body: receiverBody,
        receivedAt: '2026-12-30T15:15:05.000Z',
        deviceId: DEVICE_A,
      })
      .expect(200);
    expect(duplicate.body.duplicate).toBe(true);
    expect(duplicate.body.rewardCoins).toBe(5);
    const payment = await prisma.paymentTransaction.findFirstOrThrow({
      where: { businessId: businessA, transactionRef: '803054471250', status: { not: 'DUPLICATE' } },
    });
    expect(
      await prisma.transaction.count({
        where: { businessId: businessA, referenceId: `payment:${payment.id}`, type: 'EARN' },
      }),
    ).toBe(1);
    expect(
      (await prisma.coinWallet.findUniqueOrThrow({
        where: { customerId_businessId: { customerId: clientId, businessId: businessA } },
      })).balance,
    ).toBe(walletBefore.balance + 5);
  });

  it('verifies and rewards a valid late-arriving EBirr SMS exactly once', async () => {
    const res = await ingest({
      transactionRef: '803054471251',
      transactionAt: '2026-12-20T15:14:35.000Z',
      receivedAt: '2026-12-31T06:00:00.000Z',
    }).expect(201);
    expect(res.body.payment).toMatchObject({
      transactionRef: '803054471251',
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      matchStatus: 'MATCHED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
    });
    const lateCompleted = await completeReward(res.body.payment.id);
    expect(lateCompleted).toMatchObject({
      status: 'REWARDED',
      verificationStatus: 'VERIFIED',
      rewardStatus: 'REWARDED',
      coinsAwarded: 5,
    });
    const replay = await ingest({
      transactionRef: '803054471251',
      transactionAt: '2026-12-20T15:14:35.000Z',
      receivedAt: '2026-12-31T06:01:00.000Z',
    }).expect(201);
    expect(replay.body.duplicate).toBe(true);
    const row = await prisma.paymentTransaction.findFirstOrThrow({
      where: { businessId: businessA, transactionRef: '803054471251', status: { not: 'DUPLICATE' } },
    });
    expect(
      await prisma.transaction.count({
        where: { businessId: businessA, referenceId: `payment:${row.id}`, type: 'EARN' },
      }),
    ).toBe(1);
  });

  it('applies EBirr trusted-device auto verification when a matching scan exists first', async () => {
    const scan = await api()
      .post(`/api/v1/businesses/${businessA}/payments/scan`)
      .set(as(owner1Token))
      .send({
        captureType: 'MANUAL',
        providerId: 'ebirr',
        transactionRef: '803054471252',
        amountEtb: '5.00',
        transactionAt: '2026-12-30T15:14:35.000Z',
        payerName: 'Ibrahim kamil Ibrahim',
        receiverName: 'KAAFI',
        receiverAccount: '1*******6789',
        customerId: clientId,
        idempotencyKey: 'ebirr-scan-auto-1',
      })
      .expect(201);
    expect(scan.body.payment).toMatchObject({ source: 'MANUAL', status: 'PENDING' });
    const scanId = scan.body.payment.id as string;

    const reconciled = await ingest({
      transactionRef: '803054471252',
      transactionAt: '2026-12-30T15:14:35.000Z',
      customerPhone: CLIENT_PHONE,
      customerName: 'Ibrahim kamil Ibrahim',
    }).expect(201);
    expect(reconciled.body.payment).toMatchObject({
      id: scanId,
      status: 'PENDING_CONFIRMATION',
      verificationStatus: 'UNVERIFIED',
      rewardStatus: 'NOT_PROCESSED',
      coinsAwarded: 0,
      transactionRef: '803054471252',
    });
    expect(reconciled.body.rewardCoins).toBeNull();
    const scanCompleted = await completeReward(scanId);
    expect(scanCompleted).toMatchObject({
      id: scanId,
      status: 'REWARDED',
      verificationStatus: 'VERIFIED',
      rewardStatus: 'REWARDED',
      coinsAwarded: 5,
    });
    const row = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: scanId } });
    const metadata = row.metadata as Record<string, Record<string, unknown>>;
    expect(metadata.ebirr).toMatchObject({
      workflowStage: 'REWARDED',
      autoVerified: true,
      autoRewarded: true,
    });
    expect(
      await prisma.transaction.count({
        where: { businessId: businessA, referenceId: `payment:${scanId}`, type: 'EARN' },
      }),
    ).toBe(1);
    const replay = await ingest({
      transactionRef: '803054471252',
      transactionAt: '2026-12-30T15:14:35.000Z',
      customerPhone: CLIENT_PHONE,
      customerName: 'Ibrahim kamil Ibrahim',
    }).expect(201);
    expect(replay.body.duplicate).toBe(true);
    expect(
      await prisma.transaction.count({
        where: { businessId: businessA, referenceId: `payment:${scanId}`, type: 'EARN' },
      }),
    ).toBe(1);
  });

  it('rejects outgoing/failed/reversed cues, missing references and supports reversal', async () => {
    await ingest({ transactionRef: '803054471217', direction: 'DEBIT' }).expect(422);
    await ingest({ transactionRef: '803054471218', statusHint: 'FAILED' }).expect(422);
    await ingest({ transactionRef: '803054471219', statusHint: 'REVERSED' }).expect(422);

    const missingRef = await ingest({ transactionRef: undefined }).expect(201);
    expect(missingRef.body.payment).toMatchObject({
      status: 'PENDING',
      verificationStatus: 'UNVERIFIED',
    });
    expect(missingRef.body.rewardCoins).toBeNull();

    // Reversal of the first rewarded EBirr payment creates a negative ADJUST.
    const first = await prisma.paymentTransaction.findFirstOrThrow({
      where: { businessId: businessA, transactionRef: '803054471133', status: { not: 'DUPLICATE' } },
    });
    const reversed = await api()
      .post(`/api/v1/businesses/${businessA}/payments/${first.id}/reverse`)
      .set(as(owner1Token))
      .send({ reason: 'Test EBirr reversal' })
      .expect(201);
    expect(reversed.body.status).toBe('REVERSED');
    expect(
      await prisma.transaction.count({
        where: { businessId: businessA, referenceId: `payment-reversal:${first.id}`, type: 'ADJUST' },
      }),
    ).toBe(1);
    const row = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: first.id } });
    const meta = row.metadata as Record<string, Record<string, unknown>>;
    expect(meta.ebirr.workflowStage).toBe('REVERSED');

    // Replayed SMS after reversal never rewards again.
    const replay = await ingest({}).expect(201);
    expect(replay.body.duplicate).toBe(true);
    expect(replay.body.payment.status).toBe('REVERSED');
  });

  it('provides the admin EBirr monitoring summary and transaction list', async () => {
    const summary = await api()
      .get('/api/v1/admin/ebirr-payments/summary')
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
    expect(summary.body.autoVerified).toBeGreaterThanOrEqual(3);
    expect(summary.body.autoRewarded).toBeGreaterThanOrEqual(2);
    expect(summary.body.noReward).toBeGreaterThanOrEqual(1);

    const noRewardList = await api()
      .get('/api/v1/admin/ebirr-payments?tab=NO_REWARD&limit=20')
      .set(as(superAdminToken))
      .expect(200);
    expect(noRewardList.body.data).toHaveLength(1);
    expect(noRewardList.body.data[0]).toMatchObject({
      status: 'VERIFIED',
      rewardStatus: 'NO_REWARD',
      rewardReason: 'AMOUNT_TOO_SMALL',
      coinsAwarded: 0,
    });

    const list = await api()
      .get('/api/v1/admin/ebirr-payments?tab=AUTO_VERIFIED&limit=20')
      .set(as(superAdminToken))
      .expect(200);
    expect(list.body.data.length).toBeGreaterThanOrEqual(1);
    expect(list.body.data[0]).toMatchObject({
      transactionRef: expect.any(String),
      amountEtb: expect.any(String),
    });
    const refs = list.body.data.map((row: { transactionRef: string }) => row.transactionRef);
    expect(refs).toContain('803054471133');
  });
});
