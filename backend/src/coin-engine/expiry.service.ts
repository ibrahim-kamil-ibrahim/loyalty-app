import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { auditData } from '../audit/audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PushService } from '../push/push.service.js';
import { formatCoinsExpiringSms } from '../sms/sms-templates.js';
import { formatAddisDate } from './addis-time.js';
import { expiringWithin, expiredRemaining, nextExpiryDate } from './coin-lots.js';

export type ExpirySummary = { expiredCoins: number; walletsTouched: number };

const DAY_MS = 86_400_000;
/** Coins expiring inside this window trigger a warning notification. */
export const EXPIRY_WARNING_DAYS = 7;
export const EXPIRY_WARNING_TITLE = 'Coins expiring soon';

/**
 * Expires coins per `coin_rules.coin_expiry_days`.
 *
 * The ledger has no lot table, so each wallet's ledger is replayed FIFO
 * (see `expiredRemaining`) to find unspent coins older than the cutoff, then an
 * EXPIRE row is written and the cached wallet debited in one transaction.
 * The conditional debit means a concurrent redeem can never push the wallet
 * negative; a lost race is simply retried on the next run.
 */
@Injectable()
export class ExpiryService {
  private readonly logger = new Logger(ExpiryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly push: PushService,
  ) {}

  @Cron(process.env.COIN_EXPIRY_CRON ?? '0 3 * * *', { timeZone: 'Africa/Addis_Ababa' })
  async handleCron(): Promise<void> {
    const summary = await this.expireAll(new Date());
    this.logger.log(
      `coin expiry: ${summary.expiredCoins} coins expired across ${summary.walletsTouched} wallets`,
    );
  }

  /** Runs the expiry for every business with an active rule; safe to re-run. */
  async expireAll(now: Date): Promise<ExpirySummary> {
    const rules = await this.prisma.coinRule.findMany({
      where: { active: true, coinExpiryDays: { gt: 0 } },
      select: {
        businessId: true,
        coinExpiryDays: true,
        business: { select: { name: true } },
      },
    });

    let expiredCoins = 0;
    let walletsTouched = 0;

    for (const rule of rules) {
      const cutoff = new Date(now.getTime() - rule.coinExpiryDays * DAY_MS);

      const wallets = await this.prisma.coinWallet.findMany({
        where: { businessId: rule.businessId, balance: { gt: 0 } },
        select: { customerId: true, balance: true },
      });

      for (const wallet of wallets) {
        const entries = await this.prisma.transaction.findMany({
          where: { businessId: rule.businessId, customerId: wallet.customerId },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { coins: true, createdAt: true },
        });

        await this.warnIfExpiringSoon(
          wallet.customerId,
          rule.businessId,
          rule.business?.name,
          rule.coinExpiryDays,
          entries,
          wallet.balance,
          now,
        );

        const amount = Math.min(expiredRemaining(entries, cutoff), wallet.balance);
        if (amount <= 0) continue;

        const applied = await this.prisma.$transaction(async (tx) => {
          const debited = await tx.coinWallet.updateMany({
            where: {
              customerId: wallet.customerId,
              businessId: rule.businessId,
              balance: { gte: amount },
            },
            data: { balance: { decrement: amount } },
          });
          if (debited.count !== 1) return 0;

          const transaction = await tx.transaction.create({
            data: {
              type: 'EXPIRE',
              customerId: wallet.customerId,
              businessId: rule.businessId,
              coins: -amount,
            },
          });

          await tx.auditLog.create({
            data: auditData({
              action: 'coins.expired',
              entity: 'transaction',
              entityId: transaction.id,
              metadata: {
                businessId: rule.businessId,
                customerId: wallet.customerId,
                coins: -amount,
                expiryDays: rule.coinExpiryDays,
                cutoff: cutoff.toISOString(),
              },
            }),
          });

          return amount;
        });

        if (applied > 0) {
          expiredCoins += applied;
          walletsTouched += 1;
        }
      }
    }

    return { expiredCoins, walletsTouched };
  }

  /**
   * "Coins about to expire" notice (inbox + push), at most once per warning
   * window per customer, deduped on the notifications table.
   */
  private async warnIfExpiringSoon(
    customerId: string,
    businessId: string,
    businessName: string | undefined,
    expiryDays: number,
    entries: { coins: number; createdAt: Date }[],
    balance: number,
    now: Date,
  ): Promise<void> {
    const expiringSoon = Math.min(
      expiringWithin(entries, now, expiryDays, EXPIRY_WARNING_DAYS),
      balance,
    );
    if (expiringSoon <= 0) return;

    const recent = await this.prisma.notification.count({
      where: {
        userId: customerId,
        title: EXPIRY_WARNING_TITLE,
        createdAt: { gte: new Date(now.getTime() - EXPIRY_WARNING_DAYS * DAY_MS) },
      },
    });
    if (recent > 0) return;

    const expiryDate = nextExpiryDate(entries, now, expiryDays, EXPIRY_WARNING_DAYS) ?? now;
    await this.prisma.notification.create({
      data: {
        userId: customerId,
        title: EXPIRY_WARNING_TITLE,
        body: `${expiringSoon} coins expire within ${EXPIRY_WARNING_DAYS} days.`,
      },
    });
    void this.push.notifyUser(customerId, {
      title: EXPIRY_WARNING_TITLE,
      body: `${expiringSoon} coins expire soon`,
      data: { type: 'coins_expiring', businessId },
      sms: formatCoinsExpiringSms({
        businessName,
        expiringSoon,
        expiryDate: formatAddisDate(expiryDate),
      }),
    });
  }
}
