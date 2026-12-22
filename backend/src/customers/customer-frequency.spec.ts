import { frequencyConditions } from './customer-frequency.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-22T12:00:00Z');

describe('frequencyConditions', () => {
  it('WEEKLY keeps only customers with an EARN transaction in the last 7 days', () => {
    const conditions = frequencyConditions('biz-1', 'WEEKLY', NOW);

    expect(conditions).toHaveLength(1);
    expect(conditions[0]).toEqual({
      transactions: {
        some: {
          businessId: 'biz-1',
          type: 'EARN',
          createdAt: { gte: new Date(NOW.getTime() - 7 * DAY_MS) },
        },
      },
    });
  });

  it('MONTHLY requires an EARN in the last 30 days but none in the last 7', () => {
    const conditions = frequencyConditions('biz-1', 'MONTHLY', NOW);

    expect(conditions).toHaveLength(2);
    expect(conditions[0]).toEqual({
      transactions: {
        some: {
          businessId: 'biz-1',
          type: 'EARN',
          createdAt: { gte: new Date(NOW.getTime() - 30 * DAY_MS) },
        },
      },
    });
    expect(conditions[1]).toEqual({
      transactions: {
        none: {
          businessId: 'biz-1',
          type: 'EARN',
          createdAt: { gte: new Date(NOW.getTime() - 7 * DAY_MS) },
        },
      },
    });
  });

  it('INACTIVE keeps only customers with no EARN in the last 30 days', () => {
    const conditions = frequencyConditions('biz-1', 'INACTIVE', NOW);

    expect(conditions).toHaveLength(1);
    expect(conditions[0]).toEqual({
      transactions: {
        none: {
          businessId: 'biz-1',
          type: 'EARN',
          createdAt: { gte: new Date(NOW.getTime() - 30 * DAY_MS) },
        },
      },
    });
  });
});
