import { Injectable, Optional } from '@nestjs/common';
import { auditData } from '../audit/audit.service.js';
import { OtpService } from '../auth/otp.service.js';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import { maskPhone } from '../common/phone.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SmsService } from '../sms/sms.service.js';
import { formatRedemptionSuccessSms } from '../sms/sms-templates.js';
import type {
  PhoneRedemptionOtpResponse,
  RedemptionConfirmResponse,
  RedemptionRequestResponse,
} from './dto/coin-engine.responses.js';
import type {
  PhoneRedemptionConfirmInput,
  PhoneRedemptionRequestInput,
  RedemptionConfirmInput,
  RedemptionRequestInput,
} from './dto/redemption.input.js';
import { isUniqueViolation, uniqueViolationTarget } from './prisma-errors.js';
import { generateRedemptionCode } from './redemption-code.js';
import { requireStaffBinding } from './staff-binding.js';
import { PushService } from '../push/push.service.js';

export const REDEMPTION_TTL_MS = 5 * 60 * 1_000;
const CODE_ATTEMPTS = 3;

type RedemptionRow = {
  id: string;
  customerId: string;
  businessId: string;
  serviceId: string;
  code: string;
  priceCoins: number;
  status: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
};

/**
 * REDEEM, in two steps.
 *
 * **Request** (client) only *checks* balance and stock and stores a PENDING
 * code with a price snapshot. Coins are **not** deducted and not held.
 * Why: a hold needs its own ledger semantics (hold/release/expire entries) and
 * can strand coins whenever a code is abandoned; with a 5-minute TTL and an
 * atomic confirm, the exposure window is tiny and the wallet can never go
 * negative anyway (the confirm's conditional debit proves it).
 *
 * **Confirm** (staff) is the only place coins move: conditional claim of the
 * code, conditional wallet debit, stock decrement and the REDEEM ledger row
 * commit together or not at all.
 */
@Injectable()
export class RedemptionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly push: PushService,
    @Optional() private readonly otp?: OtpService,
    @Optional() private readonly sms?: SmsService,
  ) {}

  async request(
    user: AuthUser,
    input: RedemptionRequestInput,
  ): Promise<RedemptionRequestResponse> {
    const service = await this.prisma.service.findUnique({
      where: { id: input.serviceId },
      include: { business: { select: { id: true, status: true } } },
    });
    if (!service || service.status !== 'ACTIVE') {
      throw apiError(404, 'SERVICE_NOT_FOUND', 'Service not found.');
    }
    if (service.business.status !== 'ACTIVE') {
      throw apiError(422, 'BUSINESS_NOT_ACTIVE', 'This business is not active.');
    }

    const existing = await this.findByKey(service.businessId, input.idempotencyKey);
    if (existing) return this.replayRequest(existing, user.sub, service.name);

    const [wallet, rule] = await Promise.all([
      this.prisma.coinWallet.findUnique({
        where: {
          customerId_businessId: { customerId: user.sub, businessId: service.businessId },
        },
        select: { balance: true, activatedAt: true },
      }),
      this.prisma.coinRule.findUnique({
        where: { businessId: service.businessId },
        select: { redeemActivationCoins: true },
      }),
    ]);
    const balance = wallet?.balance ?? 0;

    if (rule?.redeemActivationCoins != null && wallet?.activatedAt == null) {
      const threshold = rule.redeemActivationCoins;
      if (balance < threshold) {
        throw apiError(
          422,
          'REDEEM_WALLET_LOCKED',
          'Reach the coin threshold before redeeming at this business.',
          { coinsNeeded: threshold - balance, balance, threshold },
        );
      }

      // Threshold was lowered below this customer's existing balance: activate now.
      const activatedAt = new Date();
      const activated = await this.prisma.coinWallet.updateMany({
        where: { customerId: user.sub, businessId: service.businessId, activatedAt: null },
        data: { activatedAt },
      });
      if (activated.count === 1) {
        await this.prisma.auditLog.create({
          data: auditData({
            actorId: user.sub,
            action: 'wallet.activated',
            entity: 'customer',
            entityId: user.sub,
            metadata: {
              businessId: service.businessId,
              customerId: user.sub,
              trigger: 'threshold_check_on_redeem_request',
              threshold,
              balance,
              activatedAt: activatedAt.toISOString(),
            },
          }),
        });
      }
    }

    if (balance < service.priceCoins) {
      throw apiError(422, 'INSUFFICIENT_BALANCE', 'Not enough coins for this service.');
    }
    if (service.stock !== null && service.stock <= 0) {
      throw apiError(422, 'OUT_OF_STOCK', 'This service is out of stock.');
    }

    const redemption = await this.createWithCode({
      customerId: user.sub,
      serviceId: service.id,
      businessId: service.businessId,
      priceCoins: service.priceCoins,
      idempotencyKey: input.idempotencyKey,
    });

    if (redemption.customerId !== user.sub) {
      throw apiError(
        409,
        'IDEMPOTENCY_KEY_CONFLICT',
        'This idempotency key was already used for a different request.',
      );
    }

    return this.toRequestResponse(redemption, service.name, balance);
  }

  async confirm(
    user: AuthUser,
    input: RedemptionConfirmInput,
  ): Promise<RedemptionConfirmResponse> {
    const binding = await requireStaffBinding(this.prisma, user);

    const redemption = await this.prisma.redemption.findUnique({
      where: { code: input.code },
      include: { service: { select: { name: true, stock: true } } },
    });
    if (!redemption) {
      throw apiError(404, 'REDEMPTION_NOT_FOUND', 'Redemption code not found.');
    }

    // Same-business rule: staff can only confirm codes of their own business.
    if (redemption.businessId !== binding.businessId) {
      throw apiError(403, 'TENANT_ISOLATION', 'This redemption belongs to another business.');
    }

    // Retry after a successful confirm: return the original result, not an error.
    if (input.idempotencyKey) {
      const prior = await this.findConfirmByKey(binding.businessId, input.idempotencyKey);
      if (prior) return this.replayConfirm(prior, redemption, binding.businessId);
    }

    if (redemption.status === 'USED') {
      throw apiError(409, 'REDEMPTION_ALREADY_USED', 'This redemption code has already been used.');
    }
    if (redemption.status === 'CANCELLED') {
      throw apiError(409, 'REDEMPTION_CANCELLED', 'This redemption code was cancelled.');
    }
    if (redemption.status === 'EXPIRED') {
      throw apiError(422, 'REDEMPTION_EXPIRED', 'This redemption code has expired.');
    }

    const now = new Date();
    if (redemption.expiresAt.getTime() <= now.getTime()) {
      await this.prisma.redemption.updateMany({
        where: { id: redemption.id, status: 'PENDING' },
        data: { status: 'EXPIRED' },
      });
      throw apiError(422, 'REDEMPTION_EXPIRED', 'This redemption code has expired.');
    }

    const priceCoins = redemption.priceCoins;

    let outcome: {
      kind: 'ok';
      transactionId: string;
      balanceAfter: number;
    } | { kind: 'claim_lost' };

    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        const rule = await tx.coinRule.findUnique({
          where: { businessId: binding.businessId },
          select: { redeemActivationCoins: true },
        });
        if (rule?.redeemActivationCoins != null) {
          const threshold = rule.redeemActivationCoins;
          const walletCheck = await tx.coinWallet.findUnique({
            where: {
              customerId_businessId: {
                customerId: redemption.customerId,
                businessId: binding.businessId,
              },
            },
            select: { balance: true, activatedAt: true },
          });
          if (walletCheck?.activatedAt == null) {
            const currentBalance = walletCheck?.balance ?? 0;
            if (currentBalance < threshold) {
              throw apiError(
                422,
                'REDEEM_WALLET_LOCKED',
                'Reach the coin threshold before redeeming at this business.',
                { coinsNeeded: threshold - currentBalance, balance: currentBalance, threshold },
              );
            }

            const activated = await tx.coinWallet.updateMany({
              where: {
                customerId: redemption.customerId,
                businessId: binding.businessId,
                activatedAt: null,
              },
              data: { activatedAt: now },
            });
            if (activated.count === 1) {
              await tx.auditLog.create({
                data: auditData({
                  actorId: binding.staffUserId,
                  action: 'wallet.activated',
                  entity: 'customer',
                  entityId: redemption.customerId,
                  metadata: {
                    businessId: binding.businessId,
                    customerId: redemption.customerId,
                    trigger: 'threshold_check_on_redeem_confirm',
                    threshold,
                    balance: currentBalance,
                    redemptionId: redemption.id,
                    activatedAt: now.toISOString(),
                  },
                }),
              });
            }
          }
        }

        // Single-use: only one transaction can move PENDING -> USED.
        const claimed = await tx.redemption.updateMany({
          where: { id: redemption.id, status: 'PENDING', expiresAt: { gt: now } },
          data: { status: 'USED', usedAt: now, staffId: binding.staffUserId },
        });
        if (claimed.count !== 1) return { kind: 'claim_lost' as const };

        // Conditional debit: the wallet can never go below zero, even when
        // two confirms race for the same balance.
        const debited = await tx.coinWallet.updateMany({
          where: {
            customerId: redemption.customerId,
            businessId: binding.businessId,
            balance: { gte: priceCoins },
          },
          data: { balance: { decrement: priceCoins } },
        });
        if (debited.count !== 1) {
          throw apiError(422, 'INSUFFICIENT_BALANCE', 'Not enough coins for this service.');
        }

        if (redemption.service.stock !== null) {
          const stocked = await tx.service.updateMany({
            where: { id: redemption.serviceId, stock: { gt: 0 } },
            data: { stock: { decrement: 1 } },
          });
          if (stocked.count !== 1) {
            throw apiError(422, 'OUT_OF_STOCK', 'This service is out of stock.');
          }
        }

        const transaction = await tx.transaction.create({
          data: {
            type: 'REDEEM',
            customerId: redemption.customerId,
            businessId: binding.businessId,
            staffId: binding.staffUserId,
            coins: -priceCoins,
            referenceId: redemption.id,
            idempotencyKey: input.idempotencyKey ?? null,
          },
        });

        await tx.auditLog.create({
          data: auditData({
            actorId: binding.staffUserId,
            action: 'redemption.confirmed',
            entity: 'redemption',
            entityId: redemption.id,
            metadata: {
              businessId: binding.businessId,
              customerId: redemption.customerId,
              serviceId: redemption.serviceId,
              priceCoins,
              transactionId: transaction.id,
            },
          }),
        });

        const wallet = await tx.coinWallet.findUnique({
          where: {
            customerId_businessId: {
              customerId: redemption.customerId,
              businessId: binding.businessId,
            },
          },
          select: { balance: true },
        });

        return {
          kind: 'ok' as const,
          transactionId: transaction.id,
          balanceAfter: wallet?.balance ?? 0,
        };
      });
    } catch (error) {
      // Two identical submits with the same key: return the winner's result.
      if (isUniqueViolation(error) && input.idempotencyKey) {
        const prior = await this.findConfirmByKey(binding.businessId, input.idempotencyKey);
        if (prior) return this.replayConfirm(prior, redemption, binding.businessId);
      }
      throw error;
    }

    if (outcome.kind === 'claim_lost') {
      const fresh = await this.prisma.redemption.findUnique({
        where: { id: redemption.id },
        select: { status: true },
      });
      if (fresh?.status === 'PENDING') {
        // It expired between the pre-check and the claim.
        await this.prisma.redemption.updateMany({
          where: { id: redemption.id, status: 'PENDING' },
          data: { status: 'EXPIRED' },
        });
        throw apiError(422, 'REDEMPTION_EXPIRED', 'This redemption code has expired.');
      }
      throw apiError(409, 'REDEMPTION_ALREADY_USED', 'This redemption code has already been used.');
    }

    // Fire-and-forget receipt for the customer (SMS uses the WAFA template).
    const business = await this.prisma.business.findUnique({
      where: { id: binding.businessId },
      select: { name: true },
    });
    void this.push.notifyUser(redemption.customerId, {
      title: 'Redemption successful',
      body: `${redemption.service.name}: ${-priceCoins} coins`,
      data: { type: 'redemption_used', businessId: binding.businessId },
      sms: formatRedemptionSuccessSms({
        businessName: business?.name,
        serviceName: redemption.service.name,
        priceCoins,
        balanceAfter: outcome.balanceAfter,
      }),
    });

    return {
      redemptionId: redemption.id,
      transactionId: outcome.transactionId,
      coins: -priceCoins,
      serviceName: redemption.service.name,
      balanceAfter: outcome.balanceAfter,
      confirmedAt: now.toISOString(),
    };
  }

  private findByKey(businessId: string, idempotencyKey: string) {
    return this.prisma.redemption.findUnique({
      where: { businessId_idempotencyKey: { businessId, idempotencyKey } },
    });
  }

  private findConfirmByKey(businessId: string, idempotencyKey: string) {
    return this.prisma.transaction.findUnique({
      where: { businessId_idempotencyKey: { businessId, idempotencyKey } },
    });
  }

  private async createWithCode(data: {
    customerId: string;
    serviceId: string;
    businessId: string;
    priceCoins: number;
    idempotencyKey: string;
  }): Promise<RedemptionRow> {
    for (let attempt = 1; attempt <= CODE_ATTEMPTS; attempt++) {
      try {
        return await this.prisma.redemption.create({
          data: {
            ...data,
            code: generateRedemptionCode(),
            expiresAt: new Date(Date.now() + REDEMPTION_TTL_MS),
          },
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;

        const target = uniqueViolationTarget(error);
        if (target.some((column) => column.includes('idempotency'))) {
          const existing = await this.findByKey(data.businessId, data.idempotencyKey);
          if (existing) return existing;
        }
        // Otherwise a code collision: loop and generate another code.
      }
    }
    throw new Error('could not allocate a unique redemption code');
  }

  /**
   * POST /staff/redemptions/phone-request — sends a 6-digit OTP to an
   * app-less/unclaimed customer who has a wallet at this business.
   */
  async requestPhoneRedemption(
    user: AuthUser,
    input: PhoneRedemptionRequestInput,
  ): Promise<PhoneRedemptionOtpResponse> {
    const binding = await requireStaffBinding(this.prisma, user);
    if (!this.otp) throw new Error('OtpService is not configured.');

    if (!input.phone && !input.customerCode) {
      throw apiError(400, 'VALIDATION_ERROR', 'Provide either phone or customerCode.');
    }

    const [service, customer, business] = await Promise.all([
      this.prisma.service.findFirst({
        where: { id: input.serviceId, businessId: binding.businessId, status: 'ACTIVE' },
      }),
      this.resolveCustomerForRedeem(binding.businessId, input),
      this.prisma.business.findUnique({
        where: { id: binding.businessId },
        select: { name: true },
      }),
    ]);

    const phone = customer?.phone ?? input.phone;
    if (!service) throw apiError(404, 'SERVICE_NOT_FOUND', 'Service not found.');
    if (!customer || customer.role !== 'CLIENT' || !phone) {
      throw apiError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found for this business.');
    }
    if (customer.status !== 'ACTIVE') {
      throw apiError(403, 'ACCOUNT_SUSPENDED', 'Client account is suspended.');
    }

    const [wallet, rule] = await Promise.all([
      this.prisma.coinWallet.findUnique({
        where: {
          customerId_businessId: { customerId: customer.id, businessId: binding.businessId },
        },
        select: { balance: true, activatedAt: true },
      }),
      this.prisma.coinRule.findUnique({
        where: { businessId: binding.businessId },
        select: { redeemActivationCoins: true },
      }),
    ]);

    if (!wallet) {
      throw apiError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found for this business.');
    }

    if (rule?.redeemActivationCoins != null && wallet.activatedAt == null) {
      const threshold = rule.redeemActivationCoins;
      if (wallet.balance < threshold) {
        throw apiError(
          422,
          'REDEEM_WALLET_LOCKED',
          'Reach the coin threshold before redeeming at this business.',
          { coinsNeeded: threshold - wallet.balance, balance: wallet.balance, threshold },
        );
      }
      const activatedAt = new Date();
      await this.prisma.coinWallet.updateMany({
        where: { customerId: customer.id, businessId: binding.businessId, activatedAt: null },
        data: { activatedAt },
      });
    }

    if (wallet.balance < service.priceCoins) {
      throw apiError(
        422,
        'INSUFFICIENT_COINS',
        `Customer needs ${service.priceCoins} coins (balance is ${wallet.balance}).`,
      );
    }

    if (service.stock !== null && service.stock <= 0) {
      throw apiError(422, 'SERVICE_OUT_OF_STOCK', 'This service is out of stock.');
    }

    await this.otp.requestRedeemOtp(phone, {
      businessName: business?.name,
      priceCoins: service.priceCoins,
      serviceName: service.name,
    });

    await this.prisma.auditLog.create({
      data: auditData({
        actorId: binding.staffUserId,
        action: 'redemption.phone_otp_requested',
        entity: 'service',
        entityId: service.id,
        metadata: {
          businessId: binding.businessId,
          customerId: customer.id,
          phone: maskPhone(phone),
        },
      }),
    });

    return { sent: true, expiresInSeconds: this.otp.ttlSeconds };
  }

  /**
   * POST /staff/redemptions/phone-confirm — verifies the SMS OTP and atomically
   * debits coins + decrements stock + appends the REDEEM ledger row.
   */
  async confirmPhoneRedemption(
    user: AuthUser,
    input: PhoneRedemptionConfirmInput,
  ): Promise<RedemptionConfirmResponse> {
    const binding = await requireStaffBinding(this.prisma, user);
    if (!this.otp) throw new Error('OtpService is not configured.');

    const prior = await this.prisma.transaction.findUnique({
      where: {
        businessId_idempotencyKey: {
          businessId: binding.businessId,
          idempotencyKey: input.idempotencyKey,
        },
      },
      select: { id: true, coins: true, referenceId: true, createdAt: true, customerId: true },
    });
    if (prior && prior.referenceId) {
      const existingRedemption = await this.prisma.redemption.findUnique({
        where: { id: prior.referenceId },
        include: { service: { select: { name: true } } },
      });
      if (existingRedemption) {
        return this.replayConfirm(prior, existingRedemption, binding.businessId);
      }
    }

    if (!input.phone && !input.customerCode) {
      throw apiError(400, 'VALIDATION_ERROR', 'Provide either phone or customerCode.');
    }

    const [service, customer] = await Promise.all([
      this.prisma.service.findFirst({
        where: { id: input.serviceId, businessId: binding.businessId, status: 'ACTIVE' },
      }),
      this.resolveCustomerForRedeem(binding.businessId, input),
    ]);

    const phone = customer?.phone ?? input.phone;
    if (!service) throw apiError(404, 'SERVICE_NOT_FOUND', 'Service not found.');
    if (!customer || customer.role !== 'CLIENT' || !phone) {
      throw apiError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found for this business.');
    }
    if (customer.status !== 'ACTIVE') {
      throw apiError(403, 'ACCOUNT_SUSPENDED', 'Client account is suspended.');
    }

    await this.otp.verify(phone, input.code, 'REDEEM');

    const now = new Date();
    const outcome = await this.prisma.$transaction(async (tx) => {
      const [wallet, rule] = await Promise.all([
        tx.coinWallet.findUnique({
          where: {
            customerId_businessId: { customerId: customer.id, businessId: binding.businessId },
          },
          select: { balance: true, activatedAt: true },
        }),
        tx.coinRule.findUnique({
          where: { businessId: binding.businessId },
          select: { redeemActivationCoins: true },
        }),
      ]);

      if (!wallet) {
        throw apiError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found for this business.');
      }

      if (rule?.redeemActivationCoins != null && wallet.activatedAt == null) {
        const threshold = rule.redeemActivationCoins;
        if (wallet.balance < threshold) {
          throw apiError(
            422,
            'REDEEM_WALLET_LOCKED',
            'Reach the coin threshold before redeeming at this business.',
            { coinsNeeded: threshold - wallet.balance, balance: wallet.balance, threshold },
          );
        }
        await tx.coinWallet.updateMany({
          where: { customerId: customer.id, businessId: binding.businessId, activatedAt: null },
          data: { activatedAt: now },
        });
      }

      const debited = await tx.coinWallet.updateMany({
        where: {
          customerId: customer.id,
          businessId: binding.businessId,
          balance: { gte: service.priceCoins },
        },
        data: { balance: { decrement: service.priceCoins } },
      });
      if (debited.count !== 1) {
        throw apiError(
          422,
          'INSUFFICIENT_COINS',
          `Customer no longer has ${service.priceCoins} coins.`,
        );
      }

      if (service.stock !== null) {
        const decremented = await tx.service.updateMany({
          where: { id: service.id, stock: { gt: 0 } },
          data: { stock: { decrement: 1 } },
        });
        if (decremented.count !== 1) {
          throw apiError(422, 'SERVICE_OUT_OF_STOCK', 'This service is out of stock.');
        }
      }

      const redemption = await tx.redemption.create({
        data: {
          customerId: customer.id,
          businessId: binding.businessId,
          serviceId: service.id,
          staffId: binding.staffUserId,
          code: generateRedemptionCode(),
          priceCoins: service.priceCoins,
          status: 'USED',
          expiresAt: now,
          usedAt: now,
        },
      });

      const transaction = await tx.transaction.create({
        data: {
          type: 'REDEEM',
          customerId: customer.id,
          businessId: binding.businessId,
          staffId: binding.staffUserId,
          coins: -service.priceCoins,
          referenceId: redemption.id,
          idempotencyKey: input.idempotencyKey,
        },
      });

      const after = await tx.coinWallet.findUniqueOrThrow({
        where: {
          customerId_businessId: { customerId: customer.id, businessId: binding.businessId },
        },
        select: { balance: true },
      });

      await tx.auditLog.create({
        data: auditData({
          actorId: binding.staffUserId,
          action: 'redemption.used',
          entity: 'redemption',
          entityId: redemption.id,
          metadata: {
            businessId: binding.businessId,
            customerId: customer.id,
            serviceId: service.id,
            coins: service.priceCoins,
            method: 'phone_otp',
            phone: maskPhone(phone),
          },
        }),
      });

      return {
        redemptionId: redemption.id,
        transactionId: transaction.id,
        balanceAfter: after.balance,
      };
    });

    const business = await this.prisma.business.findUnique({
      where: { id: binding.businessId },
      select: { name: true },
    });
    const smsText = formatRedemptionSuccessSms({
      businessName: business?.name,
      serviceName: service.name,
      priceCoins: service.priceCoins,
      balanceAfter: outcome.balanceAfter,
    });

    // Push + in-app stay; the SMS mirror is suppressed because this event
    // sends its own direct SMS below (one SMS total per user).
    void this.push.notifyUser(customer.id, {
      title: 'Service redeemed',
      body: `${service.name} (-${service.priceCoins} coins)`,
      data: { type: 'redemption_used', businessId: binding.businessId },
      sms: false,
    });

    if (this.sms && !customer.smsOptOut) {
      void this.sms.sendSMS(phone, smsText).catch(() => undefined);
    }

    return {
      redemptionId: outcome.redemptionId,
      transactionId: outcome.transactionId,
      coins: -service.priceCoins,
      serviceName: service.name,
      balanceAfter: outcome.balanceAfter,
      confirmedAt: now.toISOString(),
    };
  }

  private async replayRequest(
    redemption: RedemptionRow,
    customerId: string,
    serviceName: string,
  ): Promise<RedemptionRequestResponse> {
    if (redemption.customerId !== customerId) {
      throw apiError(
        409,
        'IDEMPOTENCY_KEY_CONFLICT',
        'This idempotency key was already used for a different request.',
      );
    }

    const wallet = await this.prisma.coinWallet.findUnique({
      where: {
        customerId_businessId: { customerId, businessId: redemption.businessId },
      },
      select: { balance: true },
    });

    return this.toRequestResponse(redemption, serviceName, wallet?.balance ?? 0);
  }

  private async replayConfirm(
    prior: { id: string; coins: number; referenceId: string | null; createdAt: Date },
    redemption: RedemptionRow & { service: { name: string } },
    businessId: string,
  ): Promise<RedemptionConfirmResponse> {
    if (prior.referenceId !== redemption.id) {
      throw apiError(
        409,
        'IDEMPOTENCY_KEY_CONFLICT',
        'This idempotency key was already used for a different request.',
      );
    }

    const wallet = await this.prisma.coinWallet.findUnique({
      where: {
        customerId_businessId: {
          customerId: redemption.customerId,
          businessId,
        },
      },
      select: { balance: true },
    });

    return {
      redemptionId: redemption.id,
      transactionId: prior.id,
      coins: prior.coins,
      serviceName: redemption.service.name,
      balanceAfter: wallet?.balance ?? 0,
      confirmedAt: (redemption.usedAt ?? prior.createdAt).toISOString(),
    };
  }

  private async resolveCustomerForRedeem(
    businessId: string,
    input: { phone?: string; customerCode?: string },
  ) {
    const select = {
      id: true,
      phone: true,
      role: true,
      status: true,
      smsOptOut: true,
      claimedAt: true,
    } as const;

    if (input.phone) {
      return this.prisma.user.findUnique({ where: { phone: input.phone }, select });
    }
    if (input.customerCode) {
      const wallet = await this.prisma.coinWallet.findUnique({
        where: {
          businessId_customerCode: { businessId, customerCode: input.customerCode },
        },
        select: { customer: { select } },
      });
      return wallet?.customer ?? null;
    }
    return null;
  }

  private toRequestResponse(
    redemption: RedemptionRow,
    serviceName: string,
    balance: number,
  ): RedemptionRequestResponse {
    return {
      redemptionId: redemption.id,
      code: redemption.code,
      expiresAt: redemption.expiresAt.toISOString(),
      serviceId: redemption.serviceId,
      serviceName,
      priceCoins: redemption.priceCoins,
      balance,
    };
  }
}
