import type { CustomerFrequencyOption } from './dto/customer.query.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Prisma where-fragments (each one applied to the `customer` relation) that
 * classify a wallet's customer by recent EARN activity for one business:
 *
 *  - WEEKLY:   has ≥1 EARN transaction in the last 7 days;
 *  - MONTHLY: has ≥1 EARN transaction in the last 30 days, none in the last 7;
 *  - INACTIVE: has no EARN transaction in the last 30 days.
 *
 * Redeem/EXPIRE/ADJUST rows are not visits. Pure function — unit-tested in
 * customer-frequency.spec.ts.
 */
export function frequencyConditions(
  businessId: string,
  frequency: CustomerFrequencyOption,
  now: Date = new Date(),
): unknown[] {
  if (frequency === 'WEEKLY') {
    return [
      {
        transactions: {
          some: {
            businessId,
            type: 'EARN',
            createdAt: { gte: new Date(now.getTime() - 7 * DAY_MS) },
          },
        },
      },
    ];
  }

  if (frequency === 'MONTHLY') {
    return [
      {
        transactions: {
          some: {
            businessId,
            type: 'EARN',
            createdAt: { gte: new Date(now.getTime() - 30 * DAY_MS) },
          },
        },
      },
      {
        transactions: {
          none: {
            businessId,
            type: 'EARN',
            createdAt: { gte: new Date(now.getTime() - 7 * DAY_MS) },
          },
        },
      },
    ];
  }

  return [
    {
      transactions: {
        none: {
          businessId,
          type: 'EARN',
          createdAt: { gte: new Date(now.getTime() - 30 * DAY_MS) },
        },
      },
    },
  ];
}
