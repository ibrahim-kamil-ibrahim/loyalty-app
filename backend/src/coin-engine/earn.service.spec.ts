import type { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../common/auth.types.js';
import { expectApiError } from '../common/testing/expect-api-error.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SmsService } from '../sms/sms.service.js';
import type { ClientQrService } from './client-qr.service.js';
import { EarnService } from './earn.service.js';
import type { FraudService } from './fraud.service.js';
import type { PushService } from '../push/push.service.js';

const staffFindFirst = vi.fn();
const userFindUnique = vi.fn();
const userCreate = vi.fn();
const userCount = vi.fn();
const txFindUnique = vi.fn();
const walletFindUnique = vi.fn();
const businessFindUnique = vi.fn();
const transactionRunner = vi.fn();

const coinRuleFindUnique = vi.fn();
const campaignFindFirst = vi.fn();
const txCreate = vi.fn();
const txAggregate = vi.fn();
const walletUpsert = vi.fn();
const txWalletFindUnique = vi.fn();
const auditCreate = vi.fn();
const auditFindFirst = vi.fn();

const verify = vi.fn();
const evaluateEarn = vi.fn();
const pushNotify = vi.fn();
const smsSend = vi.fn();

const txMock = {
  business: {
    update: vi.fn().mockResolvedValue({
      name: 'History Hotel',
      customerIdPrefix: 'HH',
      nextCustomerSeq: 1,
    }),
  },
  coinRule: { findUnique: coinRuleFindUnique },
  campaign: { findFirst: campaignFindFirst },
  transaction: { create: txCreate, aggregate: txAggregate },
  coinWallet: { upsert: walletUpsert, findUnique: txWalletFindUnique },
  auditLog: { create: auditCreate },
  // Staff Award Coins performs Scan Payment double-earn checks (Decision C).
  paymentTransaction: {
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    update: vi.fn().mockResolvedValue({}),
  },
};

const prisma = {
  staff: { findFirst: staffFindFirst },
  user: { findUnique: userFindUnique, create: userCreate, count: userCount },
  transaction: { findUnique: txFindUnique },
  coinWallet: { findUnique: walletFindUnique },
  business: { findUnique: businessFindUnique },
  auditLog: { findFirst: auditFindFirst, create: auditCreate },
  $transaction: transactionRunner,
} as unknown as PrismaService;

const service = new EarnService(
  prisma,
  { verify } as unknown as ClientQrService,
  { evaluateEarn } as unknown as FraudService,
  { notifyUser: pushNotify } as unknown as PushService,
  { sendSMS: smsSend } as unknown as SmsService,
  { get: () => undefined } as unknown as ConfigService,
);

const staff: AuthUser = { sub: 'staff-user-1', role: 'STAFF', phone: '+251911000003' };

beforeEach(() => {
  vi.clearAllMocks();

  staffFindFirst.mockResolvedValue({ businessId: 'business-1' });
  verify.mockReturnValue({ clientId: 'client-1' });
  userFindUnique.mockResolvedValue({
    id: 'client-1',
    role: 'CLIENT',
    status: 'ACTIVE',
    phone: '+251911000009',
    claimedAt: new Date('2026-01-01T00:00:00.000Z'),
    smsOptOut: false,
  });
  userCount.mockResolvedValue(0);
  businessFindUnique.mockResolvedValue({ name: 'History Hotel' });
  smsSend.mockResolvedValue(undefined);
  txFindUnique.mockResolvedValue(null);
  walletFindUnique.mockResolvedValue({ balance: 20 });

  coinRuleFindUnique.mockResolvedValue({
    active: true,
    etbPerCoin: '100.00',
    bonusMultiplier: '1.00',
    dailyLimitPerCustomer: 0,
    minPurchaseEtb: null,
    maxCoinsPerTransaction: null,
    maxWalletBalance: null,
  });
  campaignFindFirst.mockResolvedValue(null);
  txAggregate.mockResolvedValue({ _sum: { coins: 0 } });
  walletUpsert.mockResolvedValue({ balance: 20 });
  txWalletFindUnique.mockResolvedValue({ balance: 0 });
  txCreate.mockResolvedValue({ id: 'tx-1' });
  auditCreate.mockResolvedValue({});
  auditFindFirst.mockResolvedValue(null);
  evaluateEarn.mockResolvedValue([]);

  transactionRunner.mockImplementation(async (arg: unknown) =>
    typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(txMock) : arg,
  );
});

const input = {
  clientToken: 'client.qr.token',
  amountEtb: '2000.00',
  idempotencyKey: 'earn-key-1',
};

describe('EarnService', () => {
  it('awards coins, updates the wallet cache and writes the ledger + audit in one transaction', async () => {
    const result = await service.earn(staff, input);

    expect(result).toMatchObject({
      transactionId: 'tx-1',
      coins: 20,
      amountEtb: '2000.00',
      multiplier: '1.00',
      balanceAfter: 20,
      cappedBy: null,
      fraudFlags: [],
    });

    expect(walletUpsert).toHaveBeenCalledWith({
      where: { customerId_businessId: { customerId: 'client-1', businessId: 'business-1' } },
      create: expect.objectContaining({
        customerId: 'client-1',
        businessId: 'business-1',
        balance: 20,
      }),
      update: { balance: { increment: 20 } },
    });
    expect(txCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'EARN',
        customerId: 'client-1',
        businessId: 'business-1',
        staffId: 'staff-user-1',
        amountEtb: '2000.00',
        coins: 20,
        idempotencyKey: 'earn-key-1',
      }),
    });
    expect(auditCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'coins.earned', entity: 'transaction', entityId: 'tx-1' }),
    });
    expect(transactionRunner).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
  });

  it('applies the active campaign multiplier', async () => {
    campaignFindFirst.mockResolvedValue({ multiplier: '1.50' });

    const result = await service.earn(staff, { ...input, amountEtb: '250.00' });

    expect(result.coins).toBe(3); // 2.5 coins x 1.5 = 3.75 -> 3
    expect(result.multiplier).toBe('1.50');
  });

  it('caps the award at the remaining daily limit', async () => {
    coinRuleFindUnique.mockResolvedValue({
      active: true,
      etbPerCoin: '100.00',
      bonusMultiplier: '1.00',
      dailyLimitPerCustomer: 100,
    });
    txAggregate.mockResolvedValue({ _sum: { coins: 95 } });

    const result = await service.earn(staff, input);

    expect(result.coins).toBe(5);
    expect(result.cappedBy).toBe('dailyLimit');
    expect(txAggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ customerId: 'client-1', type: 'EARN' }),
      }),
    );
  });

  it('rejects with DAILY_LIMIT_REACHED when nothing is left', async () => {
    coinRuleFindUnique.mockResolvedValue({
      active: true,
      etbPerCoin: '100.00',
      bonusMultiplier: '1.00',
      dailyLimitPerCustomer: 100,
    });
    txAggregate.mockResolvedValue({ _sum: { coins: 100 } });

    await expectApiError(() => service.earn(staff, input), 422, 'DAILY_LIMIT_REACHED');
    expect(walletUpsert).not.toHaveBeenCalled();
  });

  it('rejects amounts that earn zero coins', async () => {
    await expectApiError(
      () => service.earn(staff, { ...input, amountEtb: '0.50' }),
      422,
      'AMOUNT_TOO_SMALL',
    );
  });

  // --- optional earn limits (minPurchaseEtb / maxCoinsPerTransaction / maxWalletBalance) ---

  it('rejects EARN_BELOW_MIN_PURCHASE when the amount is under the minimum (no ledger row)', async () => {
    coinRuleFindUnique.mockResolvedValue({
      active: true,
      etbPerCoin: '100.00',
      bonusMultiplier: '1.00',
      dailyLimitPerCustomer: 0,
      minPurchaseEtb: '500.00',
      maxCoinsPerTransaction: null,
      maxWalletBalance: null,
    });

    await expectApiError(
      () => service.earn(staff, { ...input, amountEtb: '100.00' }),
      422,
      'EARN_BELOW_MIN_PURCHASE',
    );
    expect(txCreate).not.toHaveBeenCalled();
    expect(walletUpsert).not.toHaveBeenCalled();
  });

  it('allows an earn exactly at the minimum purchase', async () => {
    coinRuleFindUnique.mockResolvedValue({
      active: true,
      etbPerCoin: '100.00',
      bonusMultiplier: '1.00',
      dailyLimitPerCustomer: 0,
      minPurchaseEtb: '100.00',
      maxCoinsPerTransaction: null,
      maxWalletBalance: null,
    });

    const result = await service.earn(staff, { ...input, amountEtb: '100.00' });
    expect(result.coins).toBe(1);
    expect(result.cappedBy).toBeNull();
  });

  it('caps the award at maxCoinsPerTransaction', async () => {
    coinRuleFindUnique.mockResolvedValue({
      active: true,
      etbPerCoin: '100.00',
      bonusMultiplier: '1.00',
      dailyLimitPerCustomer: 0,
      minPurchaseEtb: null,
      maxCoinsPerTransaction: 5,
      maxWalletBalance: null,
    });

    const result = await service.earn(staff, input); // 2000 ETB -> 20 coins

    expect(result.coins).toBe(5);
    expect(result.cappedBy).toBe('maxCoinsPerTransaction');
    expect(txCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ coins: 5 }) }),
    );
  });

  it('rejects EARN_WALLET_FULL when the wallet has no room left', async () => {
    coinRuleFindUnique.mockResolvedValue({
      active: true,
      etbPerCoin: '100.00',
      bonusMultiplier: '1.00',
      dailyLimitPerCustomer: 0,
      minPurchaseEtb: null,
      maxCoinsPerTransaction: null,
      maxWalletBalance: 20,
    });
    txWalletFindUnique.mockResolvedValue({ balance: 20 });

    await expectApiError(() => service.earn(staff, input), 422, 'EARN_WALLET_FULL');
    expect(txCreate).not.toHaveBeenCalled();
    expect(walletUpsert).not.toHaveBeenCalled();
  });

  it('caps the award to the remaining room under maxWalletBalance', async () => {
    coinRuleFindUnique.mockResolvedValue({
      active: true,
      etbPerCoin: '100.00',
      bonusMultiplier: '1.00',
      dailyLimitPerCustomer: 0,
      minPurchaseEtb: null,
      maxCoinsPerTransaction: null,
      maxWalletBalance: 25,
    });
    txWalletFindUnique.mockResolvedValue({ balance: 20 });

    const result = await service.earn(staff, input); // 20 coins, but only 5 room left

    expect(result.coins).toBe(5);
    expect(result.cappedBy).toBe('maxWalletBalance');
  });

  it('applies the caps after the campaign multiplier', async () => {
    campaignFindFirst.mockResolvedValue({ multiplier: '1.50' });
    coinRuleFindUnique.mockResolvedValue({
      active: true,
      etbPerCoin: '100.00',
      bonusMultiplier: '1.00',
      dailyLimitPerCustomer: 0,
      minPurchaseEtb: null,
      maxCoinsPerTransaction: 5,
      maxWalletBalance: null,
    });

    const result = await service.earn(staff, { ...input, amountEtb: '500.00' }); // 500*1.5/100 = 7.5 -> 7

    expect(result.multiplier).toBe('1.50');
    expect(result.coins).toBe(5); // capped from 7
    expect(result.cappedBy).toBe('maxCoinsPerTransaction');
  });

  it('reports the original cappedBy on an idempotent replay', async () => {
    txFindUnique.mockResolvedValue({
      id: 'tx-0',
      type: 'EARN',
      coins: 5,
      customerId: 'client-1',
      amountEtb: '2000.00',
    });
    auditFindFirst.mockResolvedValue({ metadata: { cappedBy: 'maxCoinsPerTransaction' } });

    const result = await service.earn(staff, input);

    expect(result).toMatchObject({
      transactionId: 'tx-0',
      coins: 5,
      multiplier: 'replayed',
      cappedBy: 'maxCoinsPerTransaction',
    });
    expect(transactionRunner).not.toHaveBeenCalled();
  });

  it('rejects when the business has no active coin rule', async () => {
    coinRuleFindUnique.mockResolvedValue(null);

    await expectApiError(() => service.earn(staff, input), 422, 'COIN_RULE_NOT_CONFIGURED');
  });

  it('rejects a staff account with no active business binding', async () => {
    staffFindFirst.mockResolvedValue(null);

    await expectApiError(() => service.earn(staff, input), 403, 'STAFF_NOT_BOUND');
    expect(transactionRunner).not.toHaveBeenCalled();
  });

  it('rejects a suspended client', async () => {
    userFindUnique.mockResolvedValue({ role: 'CLIENT', status: 'SUSPENDED' });

    await expectApiError(() => service.earn(staff, input), 403, 'ACCOUNT_SUSPENDED');
    expect(transactionRunner).not.toHaveBeenCalled();
  });

  it('replays the original result for a retried idempotency key', async () => {
    txFindUnique.mockResolvedValue({
      id: 'tx-0',
      type: 'EARN',
      coins: 20,
      customerId: 'client-1',
      amountEtb: '2000.00',
    });

    const result = await service.earn(staff, input);

    expect(result).toMatchObject({
      transactionId: 'tx-0',
      coins: 20,
      multiplier: 'replayed',
      balanceAfter: 20,
    });
    expect(transactionRunner).not.toHaveBeenCalled();
    expect(walletUpsert).not.toHaveBeenCalled();
  });

  it('rejects a key reused for a different client', async () => {
    txFindUnique.mockResolvedValue({
      id: 'tx-0',
      type: 'EARN',
      coins: 20,
      customerId: 'somebody-else',
      amountEtb: '2000.00',
    });

    await expectApiError(() => service.earn(staff, input), 409, 'IDEMPOTENCY_KEY_CONFLICT');
  });

  it('returns the winner when two identical submissions race on the unique key', async () => {
    txFindUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'tx-winner',
        type: 'EARN',
        coins: 20,
        customerId: 'client-1',
        amountEtb: '2000.00',
      });
    transactionRunner.mockRejectedValue({ code: 'P2002' });

    const result = await service.earn(staff, input);

    expect(result).toMatchObject({ transactionId: 'tx-winner', multiplier: 'replayed' });
  });

  it('retries once on a serialization failure (concurrent earns, same day limit)', async () => {
    transactionRunner
      .mockRejectedValueOnce({ code: 'P2034' })
      .mockImplementationOnce(async (arg: unknown) =>
        (arg as (tx: unknown) => unknown)(txMock),
      );

    await expect(service.earn(staff, input)).resolves.toMatchObject({ coins: 20 });
    expect(transactionRunner).toHaveBeenCalledTimes(2);
  });

  it('gives up after three serialization failures', async () => {
    transactionRunner.mockRejectedValue({ code: 'P2034' });

    await expect(service.earn(staff, input)).rejects.toMatchObject({ code: 'P2034' });
    expect(transactionRunner).toHaveBeenCalledTimes(3);
  });

  it('still returns the earn when the advisory fraud check fails', async () => {
    evaluateEarn.mockRejectedValue(new Error('fraud db down'));

    await expect(service.earn(staff, input)).resolves.toMatchObject({
      coins: 20,
      fraudFlags: [],
      activatedNow: false,
    });
  });

  it('unlocks redeeming (activatedNow: true) and writes wallet.activated audit when balance reaches threshold', async () => {
    coinRuleFindUnique.mockResolvedValue({
      active: true,
      etbPerCoin: '100.00',
      bonusMultiplier: '1.00',
      dailyLimitPerCustomer: 0,
      minPurchaseEtb: null,
      maxCoinsPerTransaction: null,
      maxWalletBalance: null,
      redeemActivationCoins: 200,
    });
    txWalletFindUnique.mockResolvedValue({ balance: 180, activatedAt: null });
    walletUpsert.mockResolvedValue({ balance: 200 });

    const result = await service.earn(staff, input);

    expect(result).toMatchObject({ coins: 20, balanceAfter: 200, activatedNow: true });
    expect(walletUpsert).toHaveBeenCalledWith({
      where: { customerId_businessId: { customerId: 'client-1', businessId: 'business-1' } },
      create: {
        customerId: 'client-1',
        businessId: 'business-1',
        balance: 20,
        activatedAt: expect.any(Date),
      },
      update: {
        balance: { increment: 20 },
        activatedAt: expect.any(Date),
      },
    });
    expect(auditCreate).toHaveBeenCalledTimes(2);
    expect(auditCreate).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'wallet.activated',
          entity: 'customer',
          entityId: 'client-1',
        }),
      }),
    );
  });

  it('stays locked (activatedNow: false) when balance is threshold - 1', async () => {
    coinRuleFindUnique.mockResolvedValue({
      active: true,
      etbPerCoin: '100.00',
      bonusMultiplier: '1.00',
      dailyLimitPerCustomer: 0,
      minPurchaseEtb: null,
      maxCoinsPerTransaction: null,
      maxWalletBalance: null,
      redeemActivationCoins: 200,
    });
    txWalletFindUnique.mockResolvedValue({ balance: 179, activatedAt: null });
    walletUpsert.mockResolvedValue({ balance: 199 });

    const result = await service.earn(staff, input);

    expect(result).toMatchObject({ coins: 20, balanceAfter: 199, activatedNow: false });
    expect(auditCreate).toHaveBeenCalledTimes(1);
  });

  it('does not re-activate an already activated wallet even if balance dropped to 0', async () => {
    coinRuleFindUnique.mockResolvedValue({
      active: true,
      etbPerCoin: '100.00',
      bonusMultiplier: '1.00',
      dailyLimitPerCustomer: 0,
      minPurchaseEtb: null,
      maxCoinsPerTransaction: null,
      maxWalletBalance: null,
      redeemActivationCoins: 200,
    });
    txWalletFindUnique.mockResolvedValue({
      balance: 0,
      activatedAt: new Date('2026-12-01T00:00:00.000Z'),
    });
    walletUpsert.mockResolvedValue({ balance: 20 });

    const result = await service.earn(staff, input);

    expect(result).toMatchObject({ coins: 20, balanceAfter: 20, activatedNow: false });
    expect(auditCreate).toHaveBeenCalledTimes(1);
  });

  it('idempotent earn replay preserves activatedNow: true without re-activating', async () => {
    txFindUnique.mockResolvedValue({
      id: 'tx-0',
      type: 'EARN',
      coins: 20,
      customerId: 'client-1',
      amountEtb: '2000.00',
    });
    walletFindUnique.mockResolvedValue({ balance: 200 });
    auditFindFirst.mockResolvedValue({ metadata: { cappedBy: null, activatedNow: true } });

    const result = await service.earn(staff, input);

    expect(result).toMatchObject({
      transactionId: 'tx-0',
      multiplier: 'replayed',
      activatedNow: true,
    });
    expect(transactionRunner).not.toHaveBeenCalled();
  });

  it('earns by phone for a new customer, creating an unclaimed CLIENT and sending welcome SMS', async () => {
    userFindUnique.mockResolvedValue(null);
    userCreate.mockResolvedValue({
      id: 'client-unclaimed-1',
      role: 'CLIENT',
      status: 'ACTIVE',
      phone: '+251911223344',
      claimedAt: null,
      smsOptOut: false,
    });

    const result = await service.earn(staff, {
      phone: '+251911223344',
      amountEtb: '2000.00',
      idempotencyKey: 'earn-phone-1',
    });

    expect(result).toMatchObject({ coins: 20, transactionId: 'tx-1' });
    expect(userCreate).toHaveBeenCalledWith({
      data: {
        phone: '+251911223344',
        fullName: null,
        passwordHash: null,
        role: 'CLIENT',
        status: 'ACTIVE',
        claimedAt: null,
        createdByBusinessId: 'business-1',
        createdByUserId: 'staff-user-1',
      },
      select: { id: true, role: true, status: true, phone: true, claimedAt: true, smsOptOut: true },
    });
    // Wait a microtask for fire-and-forget sendEarnSms
    await new Promise((r) => setTimeout(r, 0));
    expect(smsSend).toHaveBeenCalledWith(
      '+251911223344',
      expect.stringContaining('You earned 20 coins'),
    );
  });

  it('rejects earn by phone if the phone belongs to a non-CLIENT role', async () => {
    userFindUnique.mockResolvedValue({
      id: 'staff-2',
      role: 'STAFF',
      status: 'ACTIVE',
      phone: '+251911223344',
      claimedAt: new Date(),
      smsOptOut: false,
    });

    await expectApiError(
      () =>
        service.earn(staff, {
          phone: '+251911223344',
          amountEtb: '2000.00',
          idempotencyKey: 'earn-phone-non-client',
        }),
      422,
      'INVALID_CUSTOMER_PHONE',
    );
    expect(userCreate).not.toHaveBeenCalled();
  });

  it('enforces STAFF_NEW_PHONES_PER_DAY cap when creating unclaimed users', async () => {
    userFindUnique.mockResolvedValue(null);
    userCount.mockResolvedValue(50);

    await expectApiError(
      () =>
        service.earn(staff, {
          phone: '+251911223344',
          amountEtb: '2000.00',
          idempotencyKey: 'earn-phone-cap',
        }),
      429,
      'STAFF_NEW_PHONES_DAILY_CAP',
    );
    expect(userCreate).not.toHaveBeenCalled();
  });

  it('sends exactly one SMS for coins earned (direct SMS; mirror suppressed)', async () => {
    userFindUnique.mockResolvedValue({
      id: 'client-unclaimed-3',
      role: 'CLIENT',
      status: 'ACTIVE',
      phone: '+251911223344',
      claimedAt: null,
      smsOptOut: false,
    });

    await service.earn(staff, {
      phone: '+251911223344',
      amountEtb: '2000.00',
      idempotencyKey: 'earn-phone-once',
    });
    await new Promise((r) => setTimeout(r, 0));

    expect(smsSend).toHaveBeenCalledTimes(1);
    expect(smsSend).toHaveBeenCalledWith(
      '+251911223344',
      'History Hotel: +20 coins. Balance: 20.',
    );
    expect(pushNotify).toHaveBeenCalledWith(
      'client-unclaimed-3',
      expect.objectContaining({ title: 'Coins earned', sms: false }),
    );
  });

  it('does not send SMS when an unclaimed customer has smsOptOut enabled', async () => {
    userFindUnique.mockResolvedValue({
      id: 'client-unclaimed-2',
      role: 'CLIENT',
      status: 'ACTIVE',
      phone: '+251911223344',
      claimedAt: null,
      smsOptOut: true,
    });

    await service.earn(staff, {
      phone: '+251911223344',
      amountEtb: '2000.00',
      idempotencyKey: 'earn-phone-optout',
    });

    expect(smsSend).not.toHaveBeenCalled();
    expect(pushNotify).toHaveBeenCalledWith(
      'client-unclaimed-2',
      expect.objectContaining({ title: 'Coins earned', sms: false }),
    );
  });
});
