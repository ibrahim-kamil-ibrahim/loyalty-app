import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { apiError } from '../common/api-error.js';
import { allocateCustomerCode } from '../common/customer-code.js';
import { auditData } from '../audit/audit.service.js';
import type { AuthUser } from '../common/auth.types.js';
import { maskPhone } from '../common/phone.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SmsService } from '../sms/sms.service.js';
import {
  formatExistingCustomerSms,
  formatNewUnclaimedCustomerSms,
} from '../sms/sms-templates.js';
import { startOfDayAddis } from './addis-time.js';
import { evaluateEarn, type EarnRejectionCode } from './coin-math.js';
import { ClientQrService, EARN_QR_GRACE_SECONDS } from './client-qr.service.js';
import type { EarnInput } from './dto/earn.input.js';
import type { EarnResponse } from './dto/coin-engine.responses.js';
import { FraudService } from './fraud.service.js';
import { isSerializationFailure, isUniqueViolation } from './prisma-errors.js';
import { requireStaffBinding } from './staff-binding.js';
import { PushService } from '../push/push.service.js';
import { Prisma } from '../generated/prisma/client.js';

const MAX_SERIALIZABLE_ATTEMPTS = 3;
const DOUBLE_EARN_WINDOW_MS = 30 * 60 * 1000;

const REJECTION_MESSAGES: Record<EarnRejectionCode, string> = {
  EARN_BELOW_MIN_PURCHASE: 'This sale is below the minimum purchase needed to earn coins.',
  AMOUNT_TOO_SMALL: 'Amount is too small to earn a coin.',
  EARN_WALLET_FULL: 'This client already reached the coin balance limit for this business.',
  DAILY_LIMIT_REACHED: 'This client reached the daily coin limit for this business.',
};

/**
 * EARN: staff scans a client's QR and enters an ETB amount.
 *
 * Everything that moves coins happens in one serializable DB transaction:
 * coin rule + campaign multiplier + daily-limit check + wallet cache update +
 * ledger insert + audit row. Serializable isolation makes two concurrent earns
 * respect the daily limit (the loser is retried), and the composite
 * `(business_id, idempotency_key)` unique index makes blind retries safe.
 */
@Injectable()
export class EarnService {
  private readonly maxNewPhonesPerStaffPerDay: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly qr: ClientQrService,
    private readonly fraud: FraudService,
    private readonly push: PushService,
    private readonly sms: SmsService,
    config: ConfigService,
  ) {
    const rawCap = Number(config.get<string>('STAFF_NEW_PHONES_PER_DAY') ?? '50');
    this.maxNewPhonesPerStaffPerDay =
      Number.isFinite(rawCap) && rawCap > 0 ? Math.floor(rawCap) : 50;
  }

  async earn(user: AuthUser, input: EarnInput): Promise<EarnResponse> {
    const binding = await requireStaffBinding(this.prisma, user);
    if (!input.clientToken && !input.phone && !input.customerCode) {
      throw apiError(
        422,
        'EARN_CLIENT_REQUIRED',
        'Provide clientToken, phone, or customerCode.',
      );
    }

    let clientId: string;
    let clientPhone: string;
    let clientSmsOptOut: boolean;
    let newlyCreatedUnclaimed = false;
    const method: 'qr' | 'phone' | 'customer_id' = input.clientToken
      ? 'qr'
      : input.customerCode
        ? 'customer_id'
        : 'phone';

    if (input.clientToken) {
      if (input.clientToken.startsWith('LCARD:')) {
        const card = await this.prisma.physicalCard.findUnique({
          where: { qrToken: input.clientToken },
          select: { businessId: true, status: true, customerId: true },
        });
        if (!card || card.businessId !== binding.businessId) {
          throw apiError(404, 'CARD_NOT_FOUND', 'Physical card not found for this business.');
        }
        if (card.status !== 'ACTIVE' || !card.customerId) {
          throw apiError(422, 'CARD_NOT_ACTIVE', 'This physical card is not assigned or active.');
        }
        clientId = card.customerId;
      } else {
        // Grace window: an earn captured offline still syncs after the 2-minute QR
        // expired (see EARN_QR_GRACE_SECONDS).
        const verified = this.qr.verify(input.clientToken, {
          graceSeconds: EARN_QR_GRACE_SECONDS,
        });
        clientId = verified.clientId;
      }

      const client = await this.prisma.user.findUnique({
        where: { id: clientId },
        select: { role: true, status: true, phone: true, claimedAt: true, smsOptOut: true },
      });
      if (!client || client.role !== 'CLIENT') {
        throw apiError(404, 'CLIENT_NOT_FOUND', 'Client not found.');
      }
      if (client.status !== 'ACTIVE') {
        throw apiError(403, 'ACCOUNT_SUSPENDED', 'Client account is suspended.');
      }
      clientPhone = client.phone;
      clientSmsOptOut = client.smsOptOut;
    } else if (input.customerCode) {
      const wallet = await this.prisma.coinWallet.findUnique({
        where: {
          businessId_customerCode: {
            businessId: binding.businessId,
            customerCode: input.customerCode,
          },
        },
        include: {
          customer: {
            select: { id: true, role: true, status: true, phone: true, claimedAt: true, smsOptOut: true },
          },
        },
      });
      if (!wallet || wallet.customer.role !== 'CLIENT') {
        throw apiError(404, 'CLIENT_NOT_FOUND', 'Customer ID not found for this business.');
      }
      if (wallet.customer.status !== 'ACTIVE') {
        throw apiError(403, 'ACCOUNT_SUSPENDED', 'Client account is suspended.');
      }
      clientId = wallet.customer.id;
      clientPhone = wallet.customer.phone;
      clientSmsOptOut = wallet.customer.smsOptOut;
    } else {
      const phone = input.phone!;
      let client = await this.prisma.user.findUnique({
        where: { phone },
        select: { id: true, role: true, status: true, phone: true, claimedAt: true, smsOptOut: true },
      });

      if (!client) {
        const createdToday = await this.prisma.user.count({
          where: {
            createdByUserId: binding.staffUserId,
            createdAt: { gte: startOfDayAddis(new Date()) },
          },
        });
        if (createdToday >= this.maxNewPhonesPerStaffPerDay) {
          throw apiError(
            429,
            'STAFF_NEW_PHONES_DAILY_CAP',
            'Daily new phone customer registration limit reached for this staff account.',
          );
        }

        client = await this.prisma.user.create({
          data: {
            phone,
            role: 'CLIENT',
            status: 'ACTIVE',
            passwordHash: null,
            fullName: null,
            claimedAt: null,
            createdByBusinessId: binding.businessId,
            createdByUserId: binding.staffUserId,
          },
          select: { id: true, role: true, status: true, phone: true, claimedAt: true, smsOptOut: true },
        });
        newlyCreatedUnclaimed = true;

        await this.prisma.auditLog.create({
          data: auditData({
            actorId: binding.staffUserId,
            action: 'user.unclaimed_created',
            entity: 'user',
            entityId: client.id,
            metadata: {
              businessId: binding.businessId,
              phone: maskPhone(phone),
            },
          }),
        });
      } else {
        if (client.role !== 'CLIENT') {
          throw apiError(
            422,
            'INVALID_CUSTOMER_PHONE',
            'Cannot award coins to this phone number.',
          );
        }
        if (client.status !== 'ACTIVE') {
          throw apiError(403, 'ACCOUNT_SUSPENDED', 'Client account is suspended.');
        }
      }

      clientId = client.id;
      clientPhone = client.phone;
      clientSmsOptOut = client.smsOptOut;
    }

    // Fast path: the request was retried after it had already committed.
    const existing = await this.findByIdempotencyKey(binding.businessId, input.idempotencyKey);
    if (existing) return this.replay(existing, binding.businessId, clientId);

    let outcome: {
      transactionId: string;
      coins: number;
      multiplier: string;
      balanceAfter: number;
      cappedBy: string | null;
      activatedNow: boolean;
      linkedPaymentId: string | null;
    };

    try {
      outcome = await this.withSerializableRetry(() =>
        this.prisma.$transaction(
          async (tx) => {
            const now = new Date();

            // Decision C: block a staff award unless the owner explicitly
            // approved a matching pending/scanned payment, or no matching
            // payment exists. This also prevents awarding via both paths.
            let linkedPayment: {
              id: string;
              metadata: Prisma.JsonValue;
            } | null = null;
            if (input.paymentId) {
              const payment = await tx.paymentTransaction.findFirst({
                where: { id: input.paymentId, businessId: binding.businessId },
                select: {
                  id: true,
                  customerId: true,
                  amountEtb: true,
                  status: true,
                  rewardStatus: true,
                  metadata: true,
                },
              });
              if (!payment) {
                throw apiError(404, 'PAYMENT_NOT_FOUND', 'Payment not found.');
              }
              if (
                ['IGNORED', 'REVERSED', 'DUPLICATE', 'REWARDED', 'FAILED'].includes(
                  payment.status,
                ) ||
                payment.rewardStatus === 'REWARDED' ||
                payment.rewardStatus === 'REVERSED'
              ) {
                throw apiError(
                  409,
                  'PAYMENT_DOUBLE_EARN_BLOCKED',
                  'This payment can no longer be used for a staff award.',
                );
              }
              if (payment.customerId && payment.customerId !== clientId) {
                throw apiError(
                  409,
                  'PAYMENT_CUSTOMER_MISMATCH',
                  'The selected customer does not match the payment customer.',
                );
              }
              if (!new Prisma.Decimal(payment.amountEtb).equals(input.amountEtb)) {
                throw apiError(
                  409,
                  'PAYMENT_AMOUNT_MISMATCH',
                  'The staff award amount must match the linked payment amount.',
                );
              }
              const alreadyLinked = await tx.transaction.findFirst({
                where: {
                  businessId: binding.businessId,
                  linkedPaymentId: payment.id,
                  type: 'EARN',
                },
                select: { id: true },
              });
              if (alreadyLinked) {
                throw apiError(
                  409,
                  'PAYMENT_DOUBLE_EARN_BLOCKED',
                  'This payment has already been awarded by a staff member.',
                );
              }
              if (!this.hasOwnerStaffEarnApproval(payment.metadata)) {
                throw apiError(
                  409,
                  'PAYMENT_OWNER_APPROVAL_REQUIRED',
                  'Owner approval is required before awarding coins for this payment.',
                );
              }
              linkedPayment = { id: payment.id, metadata: payment.metadata };
            } else {
              const from = new Date(now.getTime() - DOUBLE_EARN_WINDOW_MS);
              const to = new Date(now.getTime() + DOUBLE_EARN_WINDOW_MS);
              const candidates = await tx.paymentTransaction.findMany({
                where: {
                  businessId: binding.businessId,
                  customerId: clientId,
                  amountEtb: new Prisma.Decimal(input.amountEtb),
                  transactionAt: { gte: from, lte: to },
                  status: { in: ['PENDING', 'PENDING_CUSTOMER_MATCH', 'VERIFIED', 'REWARDED'] },
                },
                select: {
                  id: true,
                  status: true,
                  rewardStatus: true,
                  metadata: true,
                },
                orderBy: [{ transactionAt: 'desc' }],
                take: 5,
              });
              if (candidates.length > 0) {
                const approved = candidates.find(
                  (payment) =>
                    payment.status !== 'REWARDED' &&
                    payment.rewardStatus !== 'REWARDED' &&
                    this.hasOwnerStaffEarnApproval(payment.metadata),
                );
                if (!approved) {
                  throw apiError(
                    409,
                    'PAYMENT_DOUBLE_EARN_BLOCKED',
                    'A matching payment record exists. Owner approval is required before awarding coins.',
                  );
                }
                const alreadyLinked = await tx.transaction.findFirst({
                  where: {
                    businessId: binding.businessId,
                    linkedPaymentId: approved.id,
                    type: 'EARN',
                  },
                  select: { id: true },
                });
                if (alreadyLinked) {
                  throw apiError(
                    409,
                    'PAYMENT_DOUBLE_EARN_BLOCKED',
                    'This payment has already been awarded by a staff member.',
                  );
                }
                linkedPayment = { id: approved.id, metadata: approved.metadata };
              }
            }

            const rule = await tx.coinRule.findUnique({
              where: { businessId: binding.businessId },
            });
            if (!rule || !rule.active) {
              throw apiError(422, 'COIN_RULE_NOT_CONFIGURED', 'This business has no active coin rule.');
            }

            const campaign = await tx.campaign.findFirst({
              where: {
                businessId: binding.businessId,
                type: 'MULTIPLIER',
                status: 'ACTIVE',
                startsAt: { lte: now },
                endsAt: { gte: now },
              },
              orderBy: { multiplier: 'desc' },
              select: { multiplier: true },
            });
            const multiplier = campaign
              ? String(campaign.multiplier)
              : String(rule.bonusMultiplier);

            // Only read what the configured limits or activation threshold need
            // (null limit & null threshold = no read).
            const existingWallet =
              rule.maxWalletBalance != null || rule.redeemActivationCoins != null
                ? await tx.coinWallet.findUnique({
                    where: {
                      customerId_businessId: {
                        customerId: clientId,
                        businessId: binding.businessId,
                      },
                    },
                    select: { balance: true, activatedAt: true },
                  })
                : null;
            const walletBalance =
              rule.maxWalletBalance != null ? (existingWallet?.balance ?? 0) : null;

            const earnedToday =
              rule.dailyLimitPerCustomer > 0
                ? (
                    await tx.transaction.aggregate({
                      _sum: { coins: true },
                      where: {
                        businessId: binding.businessId,
                        customerId: clientId,
                        type: 'EARN',
                        createdAt: { gte: startOfDayAddis(now) },
                      },
                    })
                  )._sum.coins ?? 0
                : 0;

            // One shared pure function decides the award (coin-math.ts):
            // min purchase -> compute+multiplier -> caps -> daily limit.
            const evaluation = evaluateEarn({
              amountEtb: input.amountEtb,
              etbPerCoin: String(rule.etbPerCoin),
              multiplier,
              limits: {
                minPurchaseEtb: rule.minPurchaseEtb?.toString() ?? null,
                maxCoinsPerTransaction: rule.maxCoinsPerTransaction,
                maxWalletBalance: rule.maxWalletBalance,
                dailyLimitPerCustomer: rule.dailyLimitPerCustomer,
              },
              walletBalance,
              earnedToday,
            });
            if (!evaluation.ok) {
              // Rejected before any ledger/wallet write: no row, key not consumed.
              throw apiError(422, evaluation.code, REJECTION_MESSAGES[evaluation.code]);
            }
            const { coins, cappedBy } = evaluation;

            const balanceAfter = (existingWallet?.balance ?? 0) + coins;
            const activatedNow =
              rule.redeemActivationCoins != null &&
              existingWallet?.activatedAt == null &&
              balanceAfter >= rule.redeemActivationCoins;

            const customerCode = existingWallet
              ? undefined
              : await allocateCustomerCode(tx, binding.businessId);

            const wallet = await tx.coinWallet.upsert({
              where: {
                customerId_businessId: {
                  customerId: clientId,
                  businessId: binding.businessId,
                },
              },
              create: {
                customerId: clientId,
                businessId: binding.businessId,
                balance: coins,
                customerCode,
                ...(activatedNow ? { activatedAt: now } : {}),
              },
              update: {
                balance: { increment: coins },
                ...(activatedNow ? { activatedAt: now } : {}),
              },
            });

            const transaction = await tx.transaction.create({
              data: {
                type: 'EARN',
                customerId: clientId,
                businessId: binding.businessId,
                staffId: binding.staffUserId,
                amountEtb: input.amountEtb,
                coins,
                idempotencyKey: input.idempotencyKey,
                linkedPaymentId: linkedPayment?.id ?? null,
              },
            });

            if (linkedPayment) {
              const paymentMeta =
                typeof linkedPayment.metadata === 'object' &&
                linkedPayment.metadata !== null &&
                !Array.isArray(linkedPayment.metadata)
                  ? (linkedPayment.metadata as Record<string, unknown>)
                  : {};
              await tx.paymentTransaction.update({
                where: { id: linkedPayment.id },
                data: {
                  status: 'IGNORED',
                  customerId: clientId,
                  matchStatus: 'MANUAL',
                  processedAt: now,
                  resolutionNote: 'Staff award approved by owner',
                  metadata: {
                    ...paymentMeta,
                    staffEarnTransactionId: transaction.id,
                    staffEarnAwardedAt: now.toISOString(),
                  } as Prisma.InputJsonValue,
                },
              });
            }

            // Coin movements audit inside the transaction (CLAUDE.md §Audit).
            await tx.auditLog.create({
              data: auditData({
                actorId: binding.staffUserId,
                action: 'coins.earned',
                entity: 'transaction',
                entityId: transaction.id,
                metadata: {
                  businessId: binding.businessId,
                  customerId: clientId,
                  method,
                  ...(method === 'phone' ? { phone: maskPhone(clientPhone) } : {}),
                  coins,
                  amountEtb: input.amountEtb,
                  multiplier,
                  cappedBy,
                  activatedNow,
                  ...(linkedPayment ? { linkedPaymentId: linkedPayment.id } : {}),
                },
              }),
            });

            if (activatedNow) {
              await tx.auditLog.create({
                data: auditData({
                  actorId: binding.staffUserId,
                  action: 'wallet.activated',
                  entity: 'customer',
                  entityId: clientId,
                  metadata: {
                    businessId: binding.businessId,
                    customerId: clientId,
                    trigger: 'earn_threshold',
                    threshold: rule.redeemActivationCoins,
                    balanceAfter,
                    transactionId: transaction.id,
                    activatedAt: now.toISOString(),
                  },
                }),
              });
            }

            return {
              transactionId: transaction.id,
              coins,
              multiplier,
              balanceAfter: wallet.balance,
              cappedBy,
              activatedNow,
              linkedPaymentId: linkedPayment?.id ?? null,
            };
          },
          { isolationLevel: 'Serializable' },
        ),
      );
    } catch (error) {
      // Two identical submissions raced past the fast path: the loser
      // returns the winner's result instead of failing.
      if (isUniqueViolation(error)) {
        const winner = await this.findByIdempotencyKey(binding.businessId, input.idempotencyKey);
        if (winner) return this.replay(winner, binding.businessId, clientId);
      }
      throw error;
    }

    // Advisory, post-commit: flags are recorded but never change the outcome.
    let fraudFlags: string[] = [];
    try {
      fraudFlags = await this.fraud.evaluateEarn({
        businessId: binding.businessId,
        customerId: clientId,
        staffUserId: binding.staffUserId,
        transactionId: outcome.transactionId,
        amountEtb: input.amountEtb,
        now: new Date(),
      });
    } catch {
      // A fraud-check outage must never fail an earning (CLAUDE.md: flag, don't block).
    }

    // Fire-and-forget: never blocks or fails the earn. The SMS mirror is
    // suppressed here because this event sends its own direct SMS below, so
    // each user gets at most one SMS (none if they opted out).
    void this.push.notifyUser(clientId, {
      title: 'Coins earned',
      body: `+${outcome.coins} coins`,
      data: { type: 'coins_earned', businessId: binding.businessId },
      sms: false,
    });

    if (!clientSmsOptOut) {
      void this.sendEarnSms(
        clientPhone,
        binding.businessId,
        outcome.coins,
        outcome.balanceAfter,
        newlyCreatedUnclaimed,
      );
    }

    return { ...outcome, amountEtb: input.amountEtb, fraudFlags };
  }

  private hasOwnerStaffEarnApproval(metadata: Prisma.JsonValue): boolean {
    if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) {
      return false;
    }
    const approval = (metadata as Record<string, unknown>).staffEarnApproval;
    return typeof approval === 'object' && approval !== null && !Array.isArray(approval);
  }

  private async sendEarnSms(
    phone: string,
    businessId: string,
    coins: number,
    balanceAfter: number,
    welcome: boolean,
  ): Promise<void> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { name: true },
    });
    const message = welcome
      ? formatNewUnclaimedCustomerSms({ businessName: business?.name, coins })
      : formatExistingCustomerSms({
          businessName: business?.name,
          coins,
          balanceAfter,
        });
    await this.sms.sendSMS(phone, message);
  }

  private findByIdempotencyKey(businessId: string, idempotencyKey: string) {
    return this.prisma.transaction.findUnique({
      where: { businessId_idempotencyKey: { businessId, idempotencyKey } },
    });
  }

  private async replay(
    transaction: {
      id: string;
      type: string;
      coins: number;
      customerId: string;
      amountEtb: { toString(): string } | null;
    },
    businessId: string,
    clientId: string,
  ): Promise<EarnResponse> {
    if (transaction.type !== 'EARN' || transaction.customerId !== clientId) {
      throw apiError(
        409,
        'IDEMPOTENCY_KEY_CONFLICT',
        'This idempotency key was already used for a different request.',
      );
    }

    const wallet = await this.prisma.coinWallet.findUnique({
      where: {
        customerId_businessId: { customerId: transaction.customerId, businessId },
      },
      select: { balance: true },
    });

    // The original cappedBy was recorded in the coins.earned audit metadata,
    // so a replay reports exactly what the first attempt reported.
    const audit = await this.prisma.auditLog.findFirst({
      where: { action: 'coins.earned', entityId: transaction.id },
      select: { metadata: true },
    });
    const recorded = audit?.metadata as
      | { cappedBy?: unknown; activatedNow?: unknown }
      | null
      | undefined;

    return {
      transactionId: transaction.id,
      coins: transaction.coins,
      amountEtb: transaction.amountEtb?.toString() ?? '',
      multiplier: 'replayed',
      balanceAfter: wallet?.balance ?? 0,
      cappedBy: typeof recorded?.cappedBy === 'string' ? recorded.cappedBy : null,
      fraudFlags: [],
      activatedNow: recorded?.activatedNow === true,
    };
  }

  private async withSerializableRetry<T>(run: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await run();
      } catch (error) {
        if (isSerializationFailure(error) && attempt < MAX_SERIALIZABLE_ATTEMPTS) continue;
        throw error;
      }
    }
  }
}
