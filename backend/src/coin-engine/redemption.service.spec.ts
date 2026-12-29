import type { AuthUser } from '../common/auth.types.js';
import { expectApiError } from '../common/testing/expect-api-error.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { OtpService } from '../auth/otp.service.js';
import type { SmsService } from '../sms/sms.service.js';
import { RedemptionService } from './redemption.service.js';
import type { PushService } from '../push/push.service.js';

const serviceFindUnique = vi.fn();
const serviceFindFirst = vi.fn();
const userFindUnique = vi.fn();
const businessFindUnique = vi.fn();
const redemptionFindUnique = vi.fn();
const redemptionCreate = vi.fn();
const redemptionUpdateMany = vi.fn();
const priorTxFindUnique = vi.fn();
const walletFindUnique = vi.fn();
const walletUpdateMany = vi.fn();
const serviceUpdateMany = vi.fn();
const txCreate = vi.fn();
const auditCreate = vi.fn();
const staffFindFirst = vi.fn();
const coinRuleFindUnique = vi.fn();
const transactionRunner = vi.fn();

const txMock = {
  coinRule: { findUnique: coinRuleFindUnique },
  redemption: { create: redemptionCreate, updateMany: redemptionUpdateMany },
  coinWallet: {
    updateMany: walletUpdateMany,
    findUnique: walletFindUnique,
    findUniqueOrThrow: walletFindUnique,
  },
  service: { updateMany: serviceUpdateMany },
  transaction: { create: txCreate },
  auditLog: { create: auditCreate },
};

const prisma = {
  service: { findUnique: serviceFindUnique, findFirst: serviceFindFirst },
  user: { findUnique: userFindUnique },
  business: { findUnique: businessFindUnique },
  coinRule: { findUnique: coinRuleFindUnique },
  redemption: {
    findUnique: redemptionFindUnique,
    create: redemptionCreate,
    updateMany: redemptionUpdateMany,
  },
  transaction: { findUnique: priorTxFindUnique },
  coinWallet: { findUnique: walletFindUnique, updateMany: walletUpdateMany },
  auditLog: { create: auditCreate },
  staff: { findFirst: staffFindFirst },
  $transaction: transactionRunner,
} as unknown as PrismaService;

const pushNotify = vi.fn();
const requestRedeemOtp = vi.fn();
const otpVerify = vi.fn();
const smsSend = vi.fn();
const service = new RedemptionService(
  prisma,
  { notifyUser: pushNotify } as unknown as PushService,
  { requestRedeemOtp, verify: otpVerify, ttlSeconds: 300 } as unknown as OtpService,
  { sendSMS: smsSend } as unknown as SmsService,
);

const client: AuthUser = { sub: 'client-1', role: 'CLIENT', phone: '+251911000011' };
const staff: AuthUser = { sub: 'staff-user-1', role: 'STAFF', phone: '+251911000003' };

const serviceRow = {
  id: 'service-1',
  name: 'Standard Room Night',
  priceCoins: 25,
  stock: null as number | null,
  status: 'ACTIVE',
  businessId: 'business-1',
  business: { id: 'business-1', status: 'ACTIVE' },
};

function redemptionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'redemption-1',
    customerId: 'client-1',
    businessId: 'business-1',
    serviceId: 'service-1',
    code: 'K7M2PQX4TA',
    priceCoins: 25,
    status: 'PENDING',
    expiresAt: new Date(Date.now() + 5 * 60_000),
    usedAt: null as Date | null,
    createdAt: new Date('2026-12-10T05:00:00.000Z'),
    service: { name: 'Standard Room Night', stock: 5 as number | null },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();

  serviceFindUnique.mockResolvedValue(serviceRow);
  coinRuleFindUnique.mockResolvedValue({ redeemActivationCoins: null });
  redemptionFindUnique.mockResolvedValue(null);
  walletFindUnique.mockResolvedValue({ balance: 30, activatedAt: null });
  redemptionCreate.mockResolvedValue(redemptionRow());

  staffFindFirst.mockResolvedValue({ businessId: 'business-1' });
  priorTxFindUnique.mockResolvedValue(null);
  redemptionUpdateMany.mockResolvedValue({ count: 1 });
  walletUpdateMany.mockResolvedValue({ count: 1 });
  serviceUpdateMany.mockResolvedValue({ count: 1 });
  txCreate.mockResolvedValue({ id: 'tx-redemption-1' });
  auditCreate.mockResolvedValue({});

  transactionRunner.mockImplementation(async (arg: unknown) =>
    typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(txMock) : arg,
  );
});

describe('RedemptionService.request', () => {
  const input = { serviceId: 'service-1', idempotencyKey: 'redeem-key-1' };

  it('creates a PENDING 5-minute code without deducting coins', async () => {
    const result = await service.request(client, input);

    expect(result).toMatchObject({
      redemptionId: 'redemption-1',
      code: 'K7M2PQX4TA',
      serviceName: 'Standard Room Night',
      priceCoins: 25,
      balance: 30,
    });
    expect(redemptionCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        customerId: 'client-1',
        serviceId: 'service-1',
        businessId: 'business-1',
        priceCoins: 25,
        idempotencyKey: 'redeem-key-1',
      }),
    });
    const created = redemptionCreate.mock.calls[0][0].data as { expiresAt: Date };
    expect(created.expiresAt.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
    // No coins move at request time.
    expect(walletUpdateMany).not.toHaveBeenCalled();
    expect(txCreate).not.toHaveBeenCalled();
  });

  it('rejects when the balance is too low', async () => {
    walletFindUnique.mockResolvedValue({ balance: 10 });

    await expectApiError(() => service.request(client, input), 422, 'INSUFFICIENT_BALANCE');
    expect(redemptionCreate).not.toHaveBeenCalled();
  });

  it('rejects when the service is out of stock', async () => {
    serviceFindUnique.mockResolvedValue({ ...serviceRow, stock: 0 });

    await expectApiError(() => service.request(client, input), 422, 'OUT_OF_STOCK');
  });

  it('rejects an unknown or inactive service', async () => {
    serviceFindUnique.mockResolvedValue(null);
    await expectApiError(() => service.request(client, input), 404, 'SERVICE_NOT_FOUND');

    serviceFindUnique.mockResolvedValue({ ...serviceRow, status: 'INACTIVE' });
    await expectApiError(() => service.request(client, input), 404, 'SERVICE_NOT_FOUND');
  });

  it('rejects services of a non-active business', async () => {
    serviceFindUnique.mockResolvedValue({
      ...serviceRow,
      business: { id: 'business-1', status: 'SUSPENDED' },
    });

    await expectApiError(() => service.request(client, input), 422, 'BUSINESS_NOT_ACTIVE');
  });

  it('returns the same code for a retried idempotency key', async () => {
    redemptionFindUnique.mockResolvedValue(redemptionRow());

    const result = await service.request(client, input);

    expect(result.code).toBe('K7M2PQX4TA');
    expect(redemptionCreate).not.toHaveBeenCalled();
  });

  it('rejects a key reused by another client', async () => {
    redemptionFindUnique.mockResolvedValue(redemptionRow({ customerId: 'somebody-else' }));

    await expectApiError(() => service.request(client, input), 409, 'IDEMPOTENCY_KEY_CONFLICT');
  });

  it('retries with a new code on a code collision', async () => {
    redemptionCreate
      .mockRejectedValueOnce({ code: 'P2002', meta: { target: ['code'] } })
      .mockResolvedValueOnce(redemptionRow());

    await expect(service.request(client, input)).resolves.toMatchObject({ code: 'K7M2PQX4TA' });
    expect(redemptionCreate).toHaveBeenCalledTimes(2);
  });
});

describe('RedemptionService.confirm', () => {
  it('deducts coins, marks USED and reduces stock atomically', async () => {
    redemptionFindUnique.mockResolvedValue(redemptionRow());
    walletFindUnique.mockResolvedValue({ balance: 5 });

    const result = await service.confirm(staff, { code: 'K7M2PQX4TA' });

    expect(result).toMatchObject({
      redemptionId: 'redemption-1',
      transactionId: 'tx-redemption-1',
      coins: -25,
      serviceName: 'Standard Room Night',
      balanceAfter: 5,
    });

    expect(redemptionUpdateMany).toHaveBeenCalledWith({
      where: { id: 'redemption-1', status: 'PENDING', expiresAt: { gt: expect.any(Date) } },
      data: { status: 'USED', usedAt: expect.any(Date), staffId: 'staff-user-1' },
    });
    expect(walletUpdateMany).toHaveBeenCalledWith({
      where: { customerId: 'client-1', businessId: 'business-1', balance: { gte: 25 } },
      data: { balance: { decrement: 25 } },
    });
    expect(serviceUpdateMany).toHaveBeenCalledWith({
      where: { id: 'service-1', stock: { gt: 0 } },
      data: { stock: { decrement: 1 } },
    });
    expect(txCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'REDEEM',
        coins: -25,
        customerId: 'client-1',
        businessId: 'business-1',
        staffId: 'staff-user-1',
        referenceId: 'redemption-1',
      }),
    });
    expect(auditCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'redemption.confirmed', entityId: 'redemption-1' }),
    });
  });

  it('does not touch stock for unlimited services (stock = null)', async () => {
    redemptionFindUnique.mockResolvedValue(redemptionRow({ service: { name: 'Room', stock: null } }));

    await service.confirm(staff, { code: 'K7M2PQX4TA' });

    expect(serviceUpdateMany).not.toHaveBeenCalled();
  });

  it('refuses codes of another business (tenant isolation)', async () => {
    redemptionFindUnique.mockResolvedValue(redemptionRow({ businessId: 'business-2' }));

    await expectApiError(() => service.confirm(staff, { code: 'K7M2PQX4TA' }), 403, 'TENANT_ISOLATION');
    expect(transactionRunner).not.toHaveBeenCalled();
  });

  it('refuses a staff account with no business binding', async () => {
    staffFindFirst.mockResolvedValue(null);

    await expectApiError(() => service.confirm(staff, { code: 'K7M2PQX4TA' }), 403, 'STAFF_NOT_BOUND');
  });

  it('rejects an unknown code with 404', async () => {
    redemptionFindUnique.mockResolvedValue(null);

    await expectApiError(() => service.confirm(staff, { code: 'NOPE' }), 404, 'REDEMPTION_NOT_FOUND');
  });

  it('marks an expired code EXPIRED and rejects it', async () => {
    redemptionFindUnique.mockResolvedValue(
      redemptionRow({ expiresAt: new Date(Date.now() - 1_000) }),
    );

    await expectApiError(() => service.confirm(staff, { code: 'K7M2PQX4TA' }), 422, 'REDEMPTION_EXPIRED');
    expect(redemptionUpdateMany).toHaveBeenCalledWith({
      where: { id: 'redemption-1', status: 'PENDING' },
      data: { status: 'EXPIRED' },
    });
    expect(transactionRunner).not.toHaveBeenCalled();
  });

  it('rejects used, cancelled and expired codes', async () => {
    redemptionFindUnique.mockResolvedValue(redemptionRow({ status: 'USED' }));
    await expectApiError(() => service.confirm(staff, { code: 'K7M2PQX4TA' }), 409, 'REDEMPTION_ALREADY_USED');

    redemptionFindUnique.mockResolvedValue(redemptionRow({ status: 'CANCELLED' }));
    await expectApiError(() => service.confirm(staff, { code: 'K7M2PQX4TA' }), 409, 'REDEMPTION_CANCELLED');

    redemptionFindUnique.mockResolvedValue(redemptionRow({ status: 'EXPIRED' }));
    await expectApiError(() => service.confirm(staff, { code: 'K7M2PQX4TA' }), 422, 'REDEMPTION_EXPIRED');
  });

  it('rejects when the balance can no longer cover the price (lost the balance race)', async () => {
    redemptionFindUnique.mockResolvedValue(redemptionRow());
    walletUpdateMany.mockResolvedValue({ count: 0 });

    await expectApiError(() => service.confirm(staff, { code: 'K7M2PQX4TA' }), 422, 'INSUFFICIENT_BALANCE');
  });

  it('rejects when the stock ran out between request and confirm', async () => {
    redemptionFindUnique.mockResolvedValue(redemptionRow());
    serviceUpdateMany.mockResolvedValue({ count: 0 });

    await expectApiError(() => service.confirm(staff, { code: 'K7M2PQX4TA' }), 422, 'OUT_OF_STOCK');
  });

  it('a second confirm of the same code loses the claim (single use)', async () => {
    redemptionFindUnique
      .mockResolvedValueOnce(redemptionRow())
      .mockResolvedValueOnce({ status: 'USED' });
    redemptionUpdateMany.mockResolvedValue({ count: 0 });

    await expectApiError(() => service.confirm(staff, { code: 'K7M2PQX4TA' }), 409, 'REDEMPTION_ALREADY_USED');
    expect(txCreate).not.toHaveBeenCalled();
  });

  it('marks the code EXPIRED when it expires between the pre-check and the claim', async () => {
    redemptionFindUnique
      .mockResolvedValueOnce(redemptionRow())
      .mockResolvedValueOnce({ status: 'PENDING' });
    redemptionUpdateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });

    await expectApiError(() => service.confirm(staff, { code: 'K7M2PQX4TA' }), 422, 'REDEMPTION_EXPIRED');
    expect(redemptionUpdateMany).toHaveBeenLastCalledWith({
      where: { id: 'redemption-1', status: 'PENDING' },
      data: { status: 'EXPIRED' },
    });
  });

  it('replays the original result for a retried idempotency key', async () => {
    redemptionFindUnique.mockResolvedValue(redemptionRow());
    priorTxFindUnique.mockResolvedValue({
      id: 'tx-8',
      coins: -25,
      referenceId: 'redemption-1',
      createdAt: new Date('2026-12-10T05:30:00.000Z'),
    });
    walletFindUnique.mockResolvedValue({ balance: 5 });

    const result = await service.confirm(staff, { code: 'K7M2PQX4TA', idempotencyKey: 'confirm-key-1' });

    expect(result).toMatchObject({ transactionId: 'tx-8', coins: -25, balanceAfter: 5 });
    expect(transactionRunner).not.toHaveBeenCalled();
  });

  it('rejects a key reused for a different redemption', async () => {
    redemptionFindUnique.mockResolvedValue(redemptionRow());
    priorTxFindUnique.mockResolvedValue({
      id: 'tx-8',
      coins: -25,
      referenceId: 'some-other-redemption',
      createdAt: new Date(),
    });

    await expectApiError(
      () => service.confirm(staff, { code: 'K7M2PQX4TA', idempotencyKey: 'confirm-key-1' }),
      409,
      'IDEMPOTENCY_KEY_CONFLICT',
    );
  });

  it('returns the winner when two identical confirms race on the unique key', async () => {
    redemptionFindUnique.mockResolvedValue(redemptionRow());
    priorTxFindUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'tx-winner',
      coins: -25,
      referenceId: 'redemption-1',
      createdAt: new Date(),
    });
    transactionRunner.mockRejectedValue({ code: 'P2002' });
    walletFindUnique.mockResolvedValue({ balance: 5 });

    const result = await service.confirm(staff, { code: 'K7M2PQX4TA', idempotencyKey: 'confirm-key-1' });

    expect(result).toMatchObject({ transactionId: 'tx-winner', coins: -25 });
  });
});

describe('RedemptionService — redeem activation threshold', () => {
  it('request rejects with REDEEM_WALLET_LOCKED and coinsNeeded when wallet is locked and below threshold', async () => {
    coinRuleFindUnique.mockResolvedValue({ redeemActivationCoins: 200 });
    walletFindUnique.mockResolvedValue({ balance: 50, activatedAt: null });

    let caught: unknown;
    try {
      await service.request(client, { serviceId: 'service-1', idempotencyKey: 'locked-1' });
    } catch (e) {
      caught = e;
    }
    expect((caught as { getStatus: () => number }).getStatus()).toBe(422);
    expect((caught as { getResponse: () => unknown }).getResponse()).toMatchObject({
      code: 'REDEEM_WALLET_LOCKED',
      coinsNeeded: 150,
      balance: 50,
      threshold: 200,
    });
    expect(redemptionCreate).not.toHaveBeenCalled();
  });

  it('request auto-activates and succeeds when threshold was lowered below current balance', async () => {
    coinRuleFindUnique.mockResolvedValue({ redeemActivationCoins: 20 });
    walletFindUnique.mockResolvedValue({ balance: 30, activatedAt: null });
    walletUpdateMany.mockResolvedValue({ count: 1 });

    const result = await service.request(client, {
      serviceId: 'service-1',
      idempotencyKey: 'lowered-1',
    });

    expect(result).toMatchObject({ code: 'K7M2PQX4TA', balance: 30 });
    expect(walletUpdateMany).toHaveBeenCalledWith({
      where: { customerId: 'client-1', businessId: 'business-1', activatedAt: null },
      data: { activatedAt: expect.any(Date) },
    });
    expect(auditCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'wallet.activated',
        entity: 'customer',
        entityId: 'client-1',
      }),
    });
  });

  it('request succeeds when wallet is already activated even if balance is below threshold (sticky)', async () => {
    coinRuleFindUnique.mockResolvedValue({ redeemActivationCoins: 200 });
    walletFindUnique.mockResolvedValue({
      balance: 30,
      activatedAt: new Date('2026-12-01T00:00:00.000Z'),
    });

    const result = await service.request(client, {
      serviceId: 'service-1',
      idempotencyKey: 'sticky-1',
    });

    expect(result).toMatchObject({ code: 'K7M2PQX4TA', balance: 30 });
  });

  it('confirm rejects with REDEEM_WALLET_LOCKED and leaves code PENDING when wallet is locked', async () => {
    redemptionFindUnique.mockResolvedValue(redemptionRow());
    coinRuleFindUnique.mockResolvedValue({ redeemActivationCoins: 200 });
    walletFindUnique.mockResolvedValue({ balance: 50, activatedAt: null });

    let caught: unknown;
    try {
      await service.confirm(staff, { code: 'K7M2PQX4TA' });
    } catch (e) {
      caught = e;
    }
    expect((caught as { getStatus: () => number }).getStatus()).toBe(422);
    expect((caught as { getResponse: () => unknown }).getResponse()).toMatchObject({
      code: 'REDEEM_WALLET_LOCKED',
      coinsNeeded: 150,
    });
    expect(redemptionUpdateMany).not.toHaveBeenCalled();
    expect(txCreate).not.toHaveBeenCalled();
  });

  it('confirm auto-activates and succeeds when threshold was lowered below current balance', async () => {
    redemptionFindUnique.mockResolvedValue(redemptionRow());
    coinRuleFindUnique.mockResolvedValue({ redeemActivationCoins: 20 });
    walletFindUnique
      .mockResolvedValueOnce({ balance: 30, activatedAt: null })
      .mockResolvedValueOnce({ balance: 5 });

    const result = await service.confirm(staff, { code: 'K7M2PQX4TA' });

    expect(result).toMatchObject({ coins: -25, balanceAfter: 5 });
    expect(auditCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'wallet.activated' }),
    });
  });

  describe('phone redemption (unclaimed / no-app customer)', () => {
    it('requestPhoneRedemption enforces tenant isolation (404 when customer has no wallet at staff business)', async () => {
      serviceFindFirst.mockResolvedValue(serviceRow);
      userFindUnique.mockResolvedValue({
        id: 'client-other',
        role: 'CLIENT',
        status: 'ACTIVE',
      });
      walletFindUnique.mockResolvedValue(null);

      await expectApiError(
        () =>
          service.requestPhoneRedemption(staff, {
            phone: '+251911223344',
            serviceId: 'service-1',
          }),
        404,
        'CUSTOMER_NOT_FOUND',
      );
      expect(requestRedeemOtp).not.toHaveBeenCalled();
    });

    it('requestPhoneRedemption rejects locked wallet with REDEEM_WALLET_LOCKED', async () => {
      serviceFindFirst.mockResolvedValue(serviceRow);
      userFindUnique.mockResolvedValue({
        id: 'client-1',
        role: 'CLIENT',
        status: 'ACTIVE',
      });
      walletFindUnique.mockResolvedValue({ balance: 120, activatedAt: null });
      coinRuleFindUnique.mockResolvedValue({ redeemActivationCoins: 200 });

      await expectApiError(
        () =>
          service.requestPhoneRedemption(staff, {
            phone: '+251911000011',
            serviceId: 'service-1',
          }),
        422,
        'REDEEM_WALLET_LOCKED',
        { coinsNeeded: 80, balance: 120, threshold: 200 },
      );
      expect(requestRedeemOtp).not.toHaveBeenCalled();
    });

    it('confirmPhoneRedemption verifies REDEEM OTP, debits wallet, and sends SMS unless opted out', async () => {
      priorTxFindUnique.mockResolvedValue(null);
      serviceFindFirst.mockResolvedValue(serviceRow);
      userFindUnique.mockResolvedValue({
        id: 'client-1',
        role: 'CLIENT',
        status: 'ACTIVE',
        smsOptOut: false,
        claimedAt: null,
      });
      otpVerify.mockResolvedValue(undefined);
      walletFindUnique
        .mockResolvedValueOnce({ balance: 100, activatedAt: new Date() })
        .mockResolvedValueOnce({ balance: 75 });
      coinRuleFindUnique.mockResolvedValue({ redeemActivationCoins: null });
      walletUpdateMany.mockResolvedValue({ count: 1 });
      redemptionCreate.mockResolvedValue({ id: 'redemption-phone-1' });
      txCreate.mockResolvedValue({ id: 'tx-phone-1' });
      businessFindUnique.mockResolvedValue({ name: 'History Hotel' });
      smsSend.mockResolvedValue(undefined);

      const result = await service.confirmPhoneRedemption(staff, {
        phone: '+251911000011',
        serviceId: 'service-1',
        code: '123456',
        idempotencyKey: 'phone-confirm-1',
      });

      expect(otpVerify).toHaveBeenCalledWith('+251911000011', '123456', 'REDEEM');
      expect(result).toMatchObject({
        redemptionId: 'redemption-phone-1',
        transactionId: 'tx-phone-1',
        coins: -25,
        balanceAfter: 75,
      });
      await new Promise((r) => setTimeout(r, 0));
      expect(smsSend).toHaveBeenCalledTimes(1);
      expect(smsSend).toHaveBeenCalledWith(
        '+251911000011',
        'History Hotel: Standard Room Night redeemed for 25 coins. Balance: 75 coins.',
      );
      // Mirror suppressed so phone-OTP redemption never sends two SMS.
      expect(pushNotify).toHaveBeenCalledWith(
        'client-1',
        expect.objectContaining({ title: 'Service redeemed', sms: false }),
      );
    });

    it('requestPhoneRedemption passes business/service context to the redeem OTP SMS', async () => {
      serviceFindFirst.mockResolvedValue(serviceRow);
      userFindUnique.mockResolvedValue({
        id: 'client-1',
        role: 'CLIENT',
        status: 'ACTIVE',
      });
      walletFindUnique.mockResolvedValue({ balance: 100, activatedAt: new Date() });
      coinRuleFindUnique.mockResolvedValue({ redeemActivationCoins: null });
      businessFindUnique.mockResolvedValue({ name: 'History Hotel' });
      requestRedeemOtp.mockResolvedValue(undefined);

      await service.requestPhoneRedemption(staff, {
        phone: '+251911000011',
        serviceId: 'service-1',
      });

      expect(requestRedeemOtp).toHaveBeenCalledWith('+251911000011', {
        businessName: 'History Hotel',
        priceCoins: 25,
        serviceName: 'Standard Room Night',
      });
    });

    it('confirmPhoneRedemption skips SMS when customer has smsOptOut = true', async () => {
      priorTxFindUnique.mockResolvedValue(null);
      serviceFindFirst.mockResolvedValue(serviceRow);
      userFindUnique.mockResolvedValue({
        id: 'client-1',
        role: 'CLIENT',
        status: 'ACTIVE',
        smsOptOut: true,
        claimedAt: null,
      });
      otpVerify.mockResolvedValue(undefined);
      walletFindUnique
        .mockResolvedValueOnce({ balance: 100, activatedAt: new Date() })
        .mockResolvedValueOnce({ balance: 75 });
      coinRuleFindUnique.mockResolvedValue({ redeemActivationCoins: null });
      walletUpdateMany.mockResolvedValue({ count: 1 });
      redemptionCreate.mockResolvedValue({ id: 'redemption-phone-2' });
      txCreate.mockResolvedValue({ id: 'tx-phone-2' });

      await service.confirmPhoneRedemption(staff, {
        phone: '+251911000011',
        serviceId: 'service-1',
        code: '123456',
        idempotencyKey: 'phone-confirm-2',
      });

      await new Promise((r) => setTimeout(r, 0));
      expect(smsSend).not.toHaveBeenCalled();
      expect(pushNotify).toHaveBeenCalledWith(
        'client-1',
        expect.objectContaining({ title: 'Service redeemed', sms: false }),
      );
    });
  });
});
