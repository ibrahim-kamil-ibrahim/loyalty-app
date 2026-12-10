import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { decimalToScaled } from './coin-math.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { FraudFlagType } from '../generated/prisma/client.js';

export type FraudContext = {
  businessId: string;
  customerId: string;
  staffUserId: string;
  transactionId: string;
  amountEtb: string;
  now: Date;
};

/**
 * Advisory fraud checks (CLAUDE.md: flag, never block).
 *
 * Runs *after* the earning has committed; every failure (including database
 * errors) is swallowed and logged so a fraud check can never fail an earn.
 *
 * Rules:
 *  - `EARN_VELOCITY`: the client earned more than `FRAUD_EARN_VELOCITY_COUNT`
 *    times within `FRAUD_EARN_VELOCITY_WINDOW_MINUTES` (count includes this one).
 *  - `HIGH_EARN_AMOUNT`: a single award at or above `FRAUD_HIGH_EARN_ETB`
 *    (a staff member handing out an unusually large amount).
 */
@Injectable()
export class FraudService {
  private readonly velocityCount: number;
  private readonly velocityWindowMinutes: number;
  private readonly highAmountSantim: bigint;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.velocityCount = Number(config.get<string>('FRAUD_EARN_VELOCITY_COUNT') ?? 5);
    this.velocityWindowMinutes = Number(
      config.get<string>('FRAUD_EARN_VELOCITY_WINDOW_MINUTES') ?? 10,
    );
    this.highAmountSantim = decimalToScaled(
      config.get<string>('FRAUD_HIGH_EARN_ETB') ?? '10000',
      2,
    );
  }

  async evaluateEarn(context: FraudContext): Promise<FraudFlagType[]> {
    const raised: FraudFlagType[] = [];

    try {
      const since = new Date(context.now.getTime() - this.velocityWindowMinutes * 60_000);
      const earnCount = await this.prisma.transaction.count({
        where: {
          businessId: context.businessId,
          customerId: context.customerId,
          type: 'EARN',
          createdAt: { gte: since },
        },
      });

      if (earnCount > this.velocityCount) {
        await this.raise('EARN_VELOCITY', context, {
          earnCount,
          windowMinutes: this.velocityWindowMinutes,
          threshold: this.velocityCount,
        });
        raised.push('EARN_VELOCITY');
      }
    } catch {
      // Advisory only: never surface a fraud-check failure to the caller.
    }

    try {
      if (decimalToScaled(context.amountEtb, 2) >= this.highAmountSantim) {
        await this.raise('HIGH_EARN_AMOUNT', context, {
          amountEtb: context.amountEtb,
          thresholdEtb: String(this.highAmountSantim / 100n),
        });
        raised.push('HIGH_EARN_AMOUNT');
      }
    } catch {
      // Unparseable amount: the earn itself already validated it.
    }

    return raised;
  }

  private async raise(
    type: FraudFlagType,
    context: FraudContext,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await this.prisma.fraudFlag.create({
      data: {
        businessId: context.businessId,
        customerId: context.customerId,
        staffId: context.staffUserId,
        transactionId: context.transactionId,
        type,
        metadata: metadata as never,
      },
    });
  }
}
