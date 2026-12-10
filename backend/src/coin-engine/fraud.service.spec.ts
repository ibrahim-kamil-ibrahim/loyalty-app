import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../prisma/prisma.service.js';
import { FraudService, type FraudContext } from './fraud.service.js';

const transactionCount = vi.fn();
const fraudCreate = vi.fn();

const prisma = {
  transaction: { count: transactionCount },
  fraudFlag: { create: fraudCreate },
} as unknown as PrismaService;

const settings: Record<string, string> = {
  FRAUD_EARN_VELOCITY_COUNT: '3',
  FRAUD_EARN_VELOCITY_WINDOW_MINUTES: '10',
  FRAUD_HIGH_EARN_ETB: '5000',
};
const config = {
  get: (key: string) => settings[key],
} as unknown as ConfigService;

const service = new FraudService(prisma, config);
const now = new Date('2026-12-10T06:00:00.000Z');

function context(overrides: Partial<FraudContext> = {}): FraudContext {
  return {
    businessId: 'business-1',
    customerId: 'client-1',
    staffUserId: 'staff-user-1',
    transactionId: 'tx-1',
    amountEtb: '100.00',
    now,
    ...overrides,
  };
}

beforeEach(() => {
  transactionCount.mockReset().mockResolvedValue(0);
  fraudCreate.mockReset().mockResolvedValue({});
});

describe('FraudService.evaluateEarn', () => {
  it('raises nothing below both thresholds', async () => {
    transactionCount.mockResolvedValue(3); // threshold is "more than 3"

    await expect(service.evaluateEarn(context())).resolves.toEqual([]);
    expect(fraudCreate).not.toHaveBeenCalled();
  });

  it('flags EARN_VELOCITY when the client earns too often in the window', async () => {
    transactionCount.mockResolvedValue(4);

    await expect(service.evaluateEarn(context())).resolves.toEqual(['EARN_VELOCITY']);

    expect(transactionCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          customerId: 'client-1',
          type: 'EARN',
          createdAt: { gte: new Date(now.getTime() - 10 * 60_000) },
        }),
      }),
    );
    expect(fraudCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'EARN_VELOCITY',
        businessId: 'business-1',
        customerId: 'client-1',
        staffId: 'staff-user-1',
        transactionId: 'tx-1',
        metadata: { earnCount: 4, windowMinutes: 10, threshold: 3 },
      }),
    });
  });

  it('flags HIGH_EARN_AMOUNT at or above the threshold', async () => {
    await expect(service.evaluateEarn(context({ amountEtb: '5000.00' }))).resolves.toEqual([
      'HIGH_EARN_AMOUNT',
    ]);
    expect(fraudCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'HIGH_EARN_AMOUNT' }),
    });
  });

  it('can raise both flags for one earn', async () => {
    transactionCount.mockResolvedValue(9);

    await expect(service.evaluateEarn(context({ amountEtb: '7500' }))).resolves.toEqual([
      'EARN_VELOCITY',
      'HIGH_EARN_AMOUNT',
    ]);
    expect(fraudCreate).toHaveBeenCalledTimes(2);
  });

  it('never throws when the check or the flag write fails (advisory only)', async () => {
    transactionCount.mockRejectedValue(new Error('db down'));
    await expect(service.evaluateEarn(context())).resolves.toEqual([]);

    transactionCount.mockResolvedValue(0);
    fraudCreate.mockRejectedValue(new Error('insert failed'));
    // A flag that could not be written is not reported as raised.
    await expect(service.evaluateEarn(context({ amountEtb: '9000' }))).resolves.toEqual([]);
  });
});
