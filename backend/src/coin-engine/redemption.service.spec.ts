import type { AuthUser } from '../common/auth.types.js';
import { expectApiError } from '../common/testing/expect-api-error.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RedemptionService } from './redemption.service.js';
import type { PushService } from '../push/push.service.js';

const serviceFindUnique = vi.fn();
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
const transactionRunner = vi.fn();

const txMock = {
  redemption: { updateMany: redemptionUpdateMany },
  coinWallet: { updateMany: walletUpdateMany, findUnique: walletFindUnique },
  service: { updateMany: serviceUpdateMany },
  transaction: { create: txCreate },
  auditLog: { create: auditCreate },
};

const prisma = {
  service: { findUnique: serviceFindUnique },
  redemption: {
    findUnique: redemptionFindUnique,
    create: redemptionCreate,
    updateMany: redemptionUpdateMany,
  },
  transaction: { findUnique: priorTxFindUnique },
  coinWallet: { findUnique: walletFindUnique, updateMany: walletUpdateMany },
  staff: { findFirst: staffFindFirst },
  $transaction: transactionRunner,
} as unknown as PrismaService;

const pushNotify = vi.fn();
const service = new RedemptionService(prisma, { notifyUser: pushNotify } as unknown as PushService);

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
  redemptionFindUnique.mockResolvedValue(null);
  walletFindUnique.mockResolvedValue({ balance: 30 });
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
