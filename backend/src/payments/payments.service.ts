import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomUUID } from 'node:crypto';
import { auditData, AuditService } from '../audit/audit.service.js';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import { maskPhone } from '../common/phone.js';
import {
  decodeCursor,
  encodeCursor,
  pageSize,
  type Page,
} from '../common/pagination.js';
import { startOfDayAddis } from '../coin-engine/addis-time.js';
import { evaluateEarn } from '../coin-engine/coin-math.js';
import {
  isSerializationFailure,
  isUniqueViolation,
} from '../coin-engine/prisma-errors.js';
import { Prisma, PaymentStatus, Role, TransactionType } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PushService } from '../push/push.service.js';
import { formatPaymentRewardSms } from '../sms/sms-templates.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import {
  findPaymentProvider,
  PAYMENT_PROVIDERS,
  type PaymentProviderDef,
} from './payment-providers.js';
import {
  buildPaymentIdempotencyKey,
  normalizeCustomerPhone,
  normalizePaymentAmount,
  normalizeTransactionRef,
  verifyPaymentPayload,
} from './payment-utils.js';
import type {
  IgnorePaymentInput,
  IngestPaymentInput,
  MatchPaymentInput,
  PaymentIngestResponse,
  PaymentQuery,
  PaymentResponse,
  PaymentRewardResponse,
  VerifyPaymentInput,
} from './dto/payment.dto.js';

const SERIALIZABLE = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable } as const;
const MAX_SERIALIZABLE_ATTEMPTS = 3;

type ProcessOutcome = {
  payment: PaymentRow;
  coinsAwarded: number;
  balanceAfter: number;
  alreadyRewarded: boolean;
  rejection?: string;
};

const REJECTION_MESSAGES: Record<string, string> = {
  BUSINESS_NOT_ACTIVE: 'This business is not active.',
  CLIENT_NOT_ACTIVE: 'This customer account is not active.',
  COIN_RULE_NOT_CONFIGURED: 'This business has no active coin rule.',
  EARN_BELOW_MIN_PURCHASE: 'This payment is below the minimum purchase for earning coins.',
  AMOUNT_TOO_SMALL: 'The payment amount is too small to earn a coin.',
  EARN_WALLET_FULL: 'The customer wallet reached its maximum balance.',
  DAILY_LIMIT_REACHED: 'The customer reached the daily coin limit.',
};

type PaymentRow = Prisma.PaymentTransactionGetPayload<{
  include: { customer: { select: { id: true; fullName: true; phone: true } } };
}>;

type PaymentExtras = { customerCode?: string | null; walletBalance?: number | null };

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
    private readonly audit: AuditService,
    private readonly push: PushService,
  ) {}

  /**
   * Raw SMS retention: any optional `raw_sms` text is cleared after 7 days.
   * Parsed, structured payment fields stay for the business ledger/audit; the
   * raw message body is the sensitive part and is never returned by the API.
   */
  @Cron('0 4 * * *', { timeZone: 'Africa/Addis_Ababa' })
  async purgeExpiredRawSms(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - 7 * 86_400_000);
    const result = await this.prisma.paymentTransaction.updateMany({
      where: { rawSms: { not: null }, receivedAt: { lt: cutoff } },
      data: { rawSms: null },
    });
    if (result.count > 0) {
      this.logger.log(`payment raw SMS retention: cleared ${result.count} expired message bodies`);
    }
    return result.count;
  }

  providers(): { data: Array<PaymentProviderDef & { supported: boolean }> } {
    return {
      data: PAYMENT_PROVIDERS.map((provider) => ({ ...provider, supported: true })),
    };
  }

  async summary(
    actor: AuthUser,
    businessId: string,
  ): Promise<{
    todayDetected: number;
    todayVerified: number;
    pendingReview: number;
    unmatched: number;
    todayCoinsAwarded: number;
    lastSyncedAt: string | null;
  }> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const today = startOfDayAddis(new Date());
    const [
      todayDetected,
      todayVerified,
      pendingReview,
      unmatched,
      awarded,
      latest,
    ] = await Promise.all([
      this.prisma.paymentTransaction.count({
        where: { businessId, receivedAt: { gte: today } },
      }),
      this.prisma.paymentTransaction.count({
        where: { businessId, receivedAt: { gte: today }, verificationStatus: 'VERIFIED' },
      }),
      this.prisma.paymentTransaction.count({
        where: {
          businessId,
          status: { in: ['PENDING', 'PENDING_CUSTOMER_MATCH', 'VERIFIED'] },
        },
      }),
      this.prisma.paymentTransaction.count({
        where: { businessId, matchStatus: 'UNMATCHED', status: { notIn: ['IGNORED', 'DUPLICATE', 'REWARDED'] } },
      }),
      this.prisma.paymentTransaction.aggregate({
        where: { businessId, rewardStatus: 'AWARDED', receivedAt: { gte: today } },
        _sum: { coinsAwarded: true },
      }),
      this.prisma.paymentTransaction.findFirst({
        where: { businessId },
        orderBy: { updatedAt: 'desc' },
        select: { updatedAt: true },
      }),
    ]);

    return {
      todayDetected,
      todayVerified,
      pendingReview,
      unmatched,
      todayCoinsAwarded: awarded._sum.coinsAwarded ?? 0,
      lastSyncedAt: latest?.updatedAt.toISOString() ?? null,
    };
  }

  async list(
    actor: AuthUser,
    businessId: string,
    query: PaymentQuery,
  ): Promise<Page<PaymentResponse>> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const limit = pageSize(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;
    const search = query.search?.trim();

    const where: Prisma.PaymentTransactionWhereInput = {
      businessId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.tab ? this.tabWhere(query.tab) : {}),
      ...(query.providerId ? { providerId: query.providerId.trim().toLowerCase() } : {}),
      ...(query.from || query.to
        ? {
            receivedAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { customerName: { contains: search, mode: 'insensitive' } },
              { customerPhone: { contains: search, mode: 'insensitive' } },
              { transactionRef: { contains: search, mode: 'insensitive' } },
              { providerName: { contains: search, mode: 'insensitive' } },
              { id: { equals: search } },
            ],
          }
        : {}),
      ...(cursor
        ? {
            AND: [
              {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                ],
              },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.paymentTransaction.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const extras = await this.loadWalletExtras(businessId, items);
    const last = items.at(-1);

    return {
      data: items.map((row) => this.toResponse(row, extras.get(row.customerId ?? ''))),
      nextCursor:
        hasMore && last
          ? encodeCursor({ createdAt: last.createdAt, id: last.id })
          : null,
    };
  }

  async get(actor: AuthUser, businessId: string, paymentId: string): Promise<PaymentResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const row = await this.findPayment(businessId, paymentId);
    const extras = await this.loadWalletExtras(businessId, [row]);
    return this.toResponse(row, extras.get(row.customerId ?? ''));
  }

  async ingest(
    actor: AuthUser,
    businessId: string,
    input: IngestPaymentInput,
  ): Promise<PaymentIngestResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);

    const decision = verifyPaymentPayload({
      providerId: input.providerId,
      senderId: input.senderId,
      transactionRef: normalizeTransactionRef(input.transactionRef),
      amountEtb: input.amountEtb,
      direction: input.direction,
      statusHint: input.statusHint,
      transactionAt: input.transactionAt,
    });
    if ('error' in decision) {
      const map: Record<string, string> = {
        UNSUPPORTED_PAYMENT_PROVIDER: 'This payment provider is not supported yet.',
        PAYMENT_NOT_CREDIT: 'Only incoming credit payments can be rewarded.',
        PAYMENT_NOT_SUCCESSFUL: 'Failed, reversed or pending payments cannot be rewarded.',
        MISSING_SENDER_ID: 'The SMS sender id is missing.',
        INVALID_PAYMENT_AMOUNT: 'The payment amount is invalid.',
        INVALID_TRANSACTION_DATE: 'The transaction date is invalid.',
      };
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        decision.error,
        map[decision.error] ?? 'Invalid payment payload.',
      );
    }

    const provider = findPaymentProvider(input.providerId)!;
    const amount = normalizePaymentAmount(input.amountEtb);
    if (!amount.ok) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_PAYMENT_AMOUNT', 'Invalid payment amount.');
    }
    const ref = normalizeTransactionRef(input.transactionRef);
    const phone = normalizeCustomerPhone(input.customerPhone);
    const transactionAt = new Date(input.transactionAt);
    const receivedAt = input.receivedAt ? new Date(input.receivedAt) : new Date();
    if (Number.isNaN(receivedAt.getTime())) {
      throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_RECEIVED_AT', 'receivedAt is not a valid date.');
    }

    const idempotencyKey = buildPaymentIdempotencyKey({
      providerId: provider.id,
      transactionRef: ref,
      clientKey: input.clientKey,
    });

    const existing = await this.prisma.paymentTransaction.findUnique({
      where: { businessId_idempotencyKey: { businessId, idempotencyKey } },
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });
    if (existing) {
      this.logger.log(
        `payment.ingest.duplicate payment=${existing.id} businessId=${businessId} provider=${provider.id} status=${existing.status}`,
      );
      const extras = await this.loadWalletExtras(businessId, [existing]);
      return {
        payment: this.toResponse(existing, extras.get(existing.customerId ?? '')),
        duplicate: true,
        rewardCoins: existing.rewardStatus === 'AWARDED' ? existing.coinsAwarded : null,
        rewardError: null,
      };
    }

    // Same provider reference seen before under another key → record duplicate.
    if (ref) {
      const sameRef = await this.prisma.paymentTransaction.findFirst({
        where: { businessId, providerId: provider.id, transactionRef: ref },
        include: { customer: { select: { id: true, fullName: true, phone: true } } },
      });
      if (sameRef) {
        const duplicate = await this.prisma.paymentTransaction.create({
          data: {
            businessId,
            providerId: provider.id,
            providerName: decision.providerName,
            senderId: input.senderId.trim(),
            transactionRef: ref,
            amountEtb: new Prisma.Decimal(amount.amount),
            transactionAt,
            receivedAt,
            customerPhone: phone,
            customerName: input.customerName?.trim() || null,
            merchantInfo: input.merchantInfo?.trim() || null,
            rawSms: input.rawSms ?? null,
            status: 'DUPLICATE',
            verificationStatus: 'VERIFIED',
            matchStatus: sameRef.matchStatus,
            rewardStatus: 'NOT_AWARDED',
            customerId: sameRef.customerId,
            duplicateOfId: sameRef.id,
            failureReason: 'DUPLICATE_REFERENCE',
            idempotencyKey: `pay:dup:${randomUUID()}`,
            createdById: actor.sub,
            metadata: { parserVersion: input.parserVersion ?? null },
          },
          include: { customer: { select: { id: true, fullName: true, phone: true } } },
        });
        this.logger.warn(
          `payment.duplicate payment=${duplicate.id} duplicateOf=${sameRef.id} businessId=${businessId} provider=${provider.id} ref=${ref}`,
        );
        this.audit.record({
          actorId: actor.sub,
          action: 'payment.duplicate_detected',
          entity: 'payment',
          entityId: duplicate.id,
          metadata: { businessId, providerId: provider.id, transactionRef: ref, duplicateOfId: sameRef.id },
        });
        const extras = await this.loadWalletExtras(businessId, [duplicate]);
        return {
          payment: this.toResponse(duplicate, extras.get(duplicate.customerId ?? '')),
          duplicate: true,
          rewardCoins: null,
          rewardError: null,
        };
      }
    }

    // Customer matching: only an exact normalized phone that belongs to a
    // CLIENT with a wallet at this business. Names are never auto-matched.
    let customerId: string | null = null;
    let matchStatus: 'UNMATCHED' | 'MATCHED' = 'UNMATCHED';
    if (phone) {
      const customer = await this.prisma.user.findUnique({
        where: { phone },
        select: { id: true, role: true, status: true },
      });
      if (customer && customer.role === Role.CLIENT && customer.status === 'ACTIVE') {
        const wallet = await this.prisma.coinWallet.findUnique({
          where: { customerId_businessId: { customerId: customer.id, businessId } },
          select: { customerId: true },
        });
        if (wallet) {
          customerId = customer.id;
          matchStatus = 'MATCHED';
        }
      }
    }

    const verified = decision.verification === 'VERIFIED';
    const status: PaymentStatus = !verified
      ? 'PENDING'
      : matchStatus === 'MATCHED'
        ? 'VERIFIED'
        : 'PENDING_CUSTOMER_MATCH';

    const created = await this.prisma.paymentTransaction.create({
      data: {
        businessId,
        providerId: provider.id,
        providerName: decision.providerName,
        senderId: input.senderId.trim(),
        transactionRef: ref,
        amountEtb: new Prisma.Decimal(amount.amount),
        transactionAt,
        receivedAt,
        customerPhone: phone ?? input.customerPhone?.trim() ?? null,
        customerName: input.customerName?.trim() || null,
        merchantInfo: input.merchantInfo?.trim() || null,
        rawSms: input.rawSms ?? null,
        status,
        verificationStatus: decision.verification,
        matchStatus,
        rewardStatus: 'NOT_AWARDED',
        customerId,
        idempotencyKey,
        createdById: actor.sub,
        failureReason: decision.reason,
        metadata: { parserVersion: input.parserVersion ?? null },
      },
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });

    this.logger.log(
      `payment.detected payment=${created.id} businessId=${businessId} provider=${provider.id} ` +
        `verification=${decision.verification}${decision.reason ? `(${decision.reason})` : ''} ` +
        `match=${matchStatus} status=${status} amount=${amount.amount} ` +
        `phone=${phone ? maskPhone(phone) : 'none'} ref=${ref ?? 'none'} autoProcess=${Boolean(input.autoProcess)}`,
    );
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.detected',
      entity: 'payment',
      entityId: created.id,
      metadata: {
        businessId,
        providerId: provider.id,
        transactionRef: ref,
        verificationStatus: decision.verification,
        matchStatus,
        amountEtb: amount.amount,
      },
    });

    let rewardCoins: number | null = null;
    let rewardError: string | null = null;
    if (input.autoProcess && status === 'VERIFIED' && matchStatus === 'MATCHED') {
      try {
        const rewarded = await this.process(actor, businessId, created.id);
        rewardCoins = rewarded.coinsAwarded;
      } catch (error) {
        rewardError = error instanceof Error ? error.message : 'Reward failed';
        this.logger.warn(
          `payment.auto_process_failed payment=${created.id} businessId=${businessId} error=${rewardError}`,
        );
      }
    }

    const fresh = await this.findPayment(businessId, created.id);
    const extras = await this.loadWalletExtras(businessId, [fresh]);
    return {
      payment: this.toResponse(fresh, extras.get(fresh.customerId ?? '')),
      duplicate: false,
      rewardCoins,
      rewardError,
    };
  }

  async matchCustomer(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    input: MatchPaymentInput,
  ): Promise<PaymentResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const payment = await this.findPayment(businessId, paymentId);
    if (payment.status === 'REWARDED') {
      throw apiError(HttpStatus.CONFLICT, 'PAYMENT_ALREADY_REWARDED', 'This payment was already rewarded.');
    }

    let customer: { id: string } | null = null;
    if (input.customerId) {
      customer = await this.prisma.user.findFirst({
        where: { id: input.customerId, role: Role.CLIENT, status: 'ACTIVE' },
        select: { id: true },
      });
    } else if (input.phone) {
      const phone = normalizeCustomerPhone(input.phone);
      if (!phone) {
        throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_PHONE', 'Use a valid Ethiopian phone number.');
      }
      const found = await this.prisma.user.findUnique({
        where: { phone },
        select: { id: true, role: true, status: true },
      });
      customer =
        found && found.role === Role.CLIENT && found.status === 'ACTIVE' ? { id: found.id } : null;
    } else {
      throw apiError(HttpStatus.BAD_REQUEST, 'CUSTOMER_REQUIRED', 'Provide customerId or phone.');
    }

    if (!customer) {
      throw apiError(
        HttpStatus.NOT_FOUND,
        'CUSTOMER_NOT_FOUND',
        'Customer not found. Register the customer first.',
      );
    }
    const wallet = await this.prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId: customer.id, businessId } },
      select: { customerId: true },
    });
    if (!wallet) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'CUSTOMER_NOT_IN_BUSINESS',
        'This customer has not joined this business. Add the customer first.',
      );
    }

    const nextStatus =
      payment.verificationStatus === 'VERIFIED'
        ? 'VERIFIED'
        : payment.status === 'PENDING_CUSTOMER_MATCH'
          ? 'PENDING'
          : payment.status;

    const updated = await this.prisma.paymentTransaction.update({
      where: { id: payment.id },
      data: {
        customerId: customer.id,
        matchStatus: 'MANUAL',
        status: nextStatus,
      },
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });

    this.logger.log(
      `payment.matched payment=${payment.id} businessId=${businessId} customerId=${customer.id} verification=${updated.verificationStatus} status=${updated.status}`,
    );
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.customer_matched',
      entity: 'payment',
      entityId: payment.id,
      metadata: { businessId, customerId: customer.id, matchStatus: 'MANUAL' },
    });

    if (input.autoProcess && updated.verificationStatus === 'VERIFIED' && updated.status === 'VERIFIED') {
      try {
        await this.process(actor, businessId, payment.id);
      } catch (error) {
        this.logger.warn(
          `payment.match_auto_process_failed payment=${payment.id} error=${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const fresh = input.autoProcess ? await this.findPayment(businessId, payment.id) : updated;
    const extras = await this.loadWalletExtras(businessId, [fresh]);
    return this.toResponse(fresh, extras.get(fresh.customerId ?? ''));
  }

  async verify(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    input: VerifyPaymentInput,
  ): Promise<PaymentResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const payment = await this.findPayment(businessId, paymentId);
    if (payment.status === 'REWARDED') {
      throw apiError(HttpStatus.CONFLICT, 'PAYMENT_ALREADY_REWARDED', 'This payment was already rewarded.');
    }
    if (payment.status === 'DUPLICATE' || payment.status === 'IGNORED') {
      throw apiError(HttpStatus.CONFLICT, 'PAYMENT_NOT_PROCESSABLE', 'This payment cannot be verified.');
    }

    const now = new Date();
    const updated = await this.prisma.paymentTransaction.update({
      where: { id: payment.id },
      data: input.approved
        ? {
            verificationStatus: 'VERIFIED',
            failureReason: null,
            resolutionNote: input.note?.trim() || null,
            status: payment.customerId ? 'VERIFIED' : 'PENDING_CUSTOMER_MATCH',
          }
        : {
            verificationStatus: 'REJECTED',
            status: 'FAILED',
            failureReason: 'REJECTED_BY_OWNER',
            resolutionNote: input.note?.trim() || null,
            processedAt: now,
          },
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });

    this.logger.log(
      `payment.verify payment=${payment.id} businessId=${businessId} approved=${input.approved} status=${updated.status}`,
    );
    this.audit.record({
      actorId: actor.sub,
      action: input.approved ? 'payment.verified' : 'payment.rejected',
      entity: 'payment',
      entityId: payment.id,
      metadata: { businessId, note: input.note?.trim() || null },
    });

    if (
      input.approved &&
      input.autoProcess &&
      updated.verificationStatus === 'VERIFIED' &&
      updated.status === 'VERIFIED'
    ) {
      try {
        await this.process(actor, businessId, payment.id);
      } catch (error) {
        this.logger.warn(
          `payment.verify_auto_process_failed payment=${payment.id} error=${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const fresh = input.approved && input.autoProcess ? await this.findPayment(businessId, payment.id) : updated;
    const extras = await this.loadWalletExtras(businessId, [fresh]);
    return this.toResponse(fresh, extras.get(fresh.customerId ?? ''));
  }

  async ignore(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    input: IgnorePaymentInput,
  ): Promise<PaymentResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const payment = await this.findPayment(businessId, paymentId);
    if (payment.status === 'REWARDED') {
      throw apiError(HttpStatus.CONFLICT, 'PAYMENT_ALREADY_REWARDED', 'Rewarded payments cannot be ignored.');
    }
    const updated = await this.prisma.paymentTransaction.update({
      where: { id: payment.id },
      data: { status: 'IGNORED', resolutionNote: input.reason.trim(), processedAt: new Date() },
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });
    this.logger.log(`payment.ignored payment=${payment.id} businessId=${businessId}`);
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.ignored',
      entity: 'payment',
      entityId: payment.id,
      metadata: { businessId, reason: input.reason.trim() },
    });
    const extras = await this.loadWalletExtras(businessId, [updated]);
    return this.toResponse(updated, extras.get(updated.customerId ?? ''));
  }

  /**
   * Award coins for a verified + matched payment. Idempotent: re-running returns
   * the original result. Coins are always computed server-side from the active
   * coin rule and campaign; the ledger stays append-only.
   */
  async process(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
  ): Promise<PaymentRewardResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    this.logger.log(`payment.process.start payment=${paymentId} businessId=${businessId} attempt=1`);

    for (let attempt = 1; ; attempt++) {
      try {
        const outcome = await this.processOnce(actor, businessId, paymentId);
        if (outcome.rejection) {
          this.logger.warn(
            `payment.reward_rejected payment=${paymentId} businessId=${businessId} reason=${outcome.rejection}`,
          );
          throw apiError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            outcome.rejection,
            REJECTION_MESSAGES[outcome.rejection] ?? 'The reward could not be processed.',
          );
        }
        this.logger.log(
          `payment.rewarded payment=${paymentId} businessId=${businessId} ` +
            `coins=${outcome.coinsAwarded} balanceAfter=${outcome.balanceAfter} alreadyRewarded=${outcome.alreadyRewarded}`,
        );
        const extras = await this.loadWalletExtras(businessId, [outcome.payment]);
        try {
          void this.push.notifyUser(outcome.payment.customerId!, {
            title: 'Payment reward received',
            body: `+${outcome.coinsAwarded} coins from ${outcome.payment.providerName}.`,
            data: { type: 'payment_rewarded', businessId },
            sms: formatPaymentRewardSms({
              coinsAwarded: outcome.coinsAwarded,
              providerName: outcome.payment.providerName,
              balanceAfter: outcome.balanceAfter,
            }),
          });
        } catch {
          // push is best-effort and must never fail a rewarded payment
        }
        return {
          payment: this.toResponse(outcome.payment, extras.get(outcome.payment.customerId ?? '')),
          coinsAwarded: outcome.coinsAwarded,
          balanceAfter: String(outcome.balanceAfter),
          alreadyRewarded: outcome.alreadyRewarded,
        };
      } catch (error) {
        if (isSerializationFailure(error) && attempt < MAX_SERIALIZABLE_ATTEMPTS) continue;
        this.logger.warn(
          `payment.process.failed payment=${paymentId} businessId=${businessId} ` +
            `error=${error instanceof Error ? error.message : String(error)}`,
        );
        throw error;
      }
    }
  }

  private async processOnce(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
  ): Promise<ProcessOutcome> {
    try {
      return await this.prisma.$transaction(async (tx): Promise<ProcessOutcome> => {
        const payment = await tx.paymentTransaction.findFirst({
          where: { id: paymentId, businessId },
          include: { customer: { select: { id: true, fullName: true, phone: true } } },
        });
        if (!payment) {
          throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'Payment not found.');
        }
        if (payment.status === 'DUPLICATE') {
          throw apiError(HttpStatus.CONFLICT, 'PAYMENT_DUPLICATE', 'This payment is a duplicate.');
        }
        if (payment.status === 'IGNORED') {
          throw apiError(HttpStatus.CONFLICT, 'PAYMENT_IGNORED', 'This payment was ignored.');
        }
        if (payment.rewardStatus === 'AWARDED') {
          const wallet = await tx.coinWallet.findUnique({
            where: {
              customerId_businessId: { customerId: payment.customerId!, businessId },
            },
            select: { balance: true },
          });
          return {
            payment,
            coinsAwarded: payment.coinsAwarded,
            balanceAfter: wallet?.balance ?? 0,
            alreadyRewarded: true,
          };
        }
        if (payment.verificationStatus !== 'VERIFIED') {
          throw apiError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'PAYMENT_NOT_VERIFIED',
            'Verify this payment manually before awarding coins.',
          );
        }
        if (!payment.customerId || payment.matchStatus === 'UNMATCHED') {
          throw apiError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'CUSTOMER_NOT_MATCHED',
            'Match or register the customer before awarding coins.',
          );
        }

        const now = new Date();
        const business = await tx.business.findUnique({
          where: { id: businessId },
          select: { status: true },
        });
        if (!business || business.status !== 'ACTIVE') {
          await this.markFailed(tx, payment.id, 'BUSINESS_NOT_ACTIVE', actor.sub);
          return {
            payment: await this.reload(tx, payment.id),
            coinsAwarded: 0,
            balanceAfter: 0,
            alreadyRewarded: false,
            rejection: 'BUSINESS_NOT_ACTIVE',
          };
        }
        const customer = await tx.user.findUnique({
          where: { id: payment.customerId },
          select: { role: true, status: true },
        });
        if (!customer || customer.role !== Role.CLIENT || customer.status !== 'ACTIVE') {
          await this.markFailed(tx, payment.id, 'CLIENT_NOT_ACTIVE', actor.sub);
          return {
            payment: await this.reload(tx, payment.id),
            coinsAwarded: 0,
            balanceAfter: 0,
            alreadyRewarded: false,
            rejection: 'CLIENT_NOT_ACTIVE',
          };
        }
        const rule = await tx.coinRule.findUnique({ where: { businessId } });
        if (!rule || !rule.active) {
          await this.markFailed(tx, payment.id, 'COIN_RULE_NOT_CONFIGURED', actor.sub);
          return {
            payment: await this.reload(tx, payment.id),
            coinsAwarded: 0,
            balanceAfter: 0,
            alreadyRewarded: false,
            rejection: 'COIN_RULE_NOT_CONFIGURED',
          };
        }

        const campaign = await tx.campaign.findFirst({
          where: {
            businessId,
            type: 'MULTIPLIER',
            status: 'ACTIVE',
            startsAt: { lte: now },
            endsAt: { gte: now },
          },
          orderBy: { multiplier: 'desc' },
          select: { multiplier: true },
        });
        const multiplier = campaign ? String(campaign.multiplier) : String(rule.bonusMultiplier);

        const existingWallet = await tx.coinWallet.findUnique({
          where: {
            customerId_businessId: { customerId: payment.customerId, businessId },
          },
          select: { balance: true, activatedAt: true },
        });
        if (!existingWallet) {
          throw apiError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'CUSTOMER_NOT_IN_BUSINESS',
            'Customer has no wallet at this business.',
          );
        }
        const walletBalance =
          rule.maxWalletBalance != null ? existingWallet.balance : null;
        const earnedToday =
          rule.dailyLimitPerCustomer > 0
            ? (
                await tx.transaction.aggregate({
                  _sum: { coins: true },
                  where: {
                    businessId,
                    customerId: payment.customerId,
                    type: 'EARN',
                    createdAt: { gte: startOfDayAddis(now) },
                  },
                })
              )._sum.coins ?? 0
            : 0;

        const evaluation = evaluateEarn({
          amountEtb: payment.amountEtb.toString(),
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
          await this.markFailed(tx, payment.id, evaluation.code, actor.sub);
          const fresh = await this.reload(tx, payment.id);
          return {
            payment: fresh,
            coinsAwarded: 0,
            balanceAfter: existingWallet.balance,
            alreadyRewarded: false,
            rejection: evaluation.code,
          };
        }

        const { coins, cappedBy } = evaluation;
        const balanceAfter = existingWallet.balance + coins;
        const activatedNow =
          rule.redeemActivationCoins != null &&
          existingWallet.activatedAt == null &&
          balanceAfter >= rule.redeemActivationCoins;

        const wallet = await tx.coinWallet.update({
          where: {
            customerId_businessId: { customerId: payment.customerId, businessId },
          },
          data: {
            balance: { increment: coins },
            ...(activatedNow ? { activatedAt: now } : {}),
          },
          select: { balance: true },
        });

        const ledger = await tx.transaction.create({
          data: {
            type: TransactionType.EARN,
            customerId: payment.customerId,
            businessId,
            staffId: null,
            amountEtb: payment.amountEtb,
            coins,
            referenceId: `payment:${payment.id}`,
            idempotencyKey: `payment-reward:${payment.id}`,
          },
        });

        const updated = await tx.paymentTransaction.update({
          where: { id: payment.id },
          data: {
            status: 'REWARDED',
            rewardStatus: 'AWARDED',
            coinsAwarded: coins,
            transactionId: ledger.id,
            processedAt: now,
            failureReason: null,
            metadata: {
              ...(typeof payment.metadata === 'object' && payment.metadata !== null
                ? (payment.metadata as Record<string, unknown>)
                : {}),
              multiplier,
              cappedBy,
              activatedNow,
            } as Prisma.InputJsonValue,
          },
          include: { customer: { select: { id: true, fullName: true, phone: true } } },
        });

        await tx.auditLog.create({
          data: auditData({
            actorId: actor.sub,
            action: 'payment.rewarded',
            entity: 'payment',
            entityId: payment.id,
            metadata: {
              businessId,
              customerId: payment.customerId,
              providerId: payment.providerId,
              transactionRef: payment.transactionRef,
              amountEtb: payment.amountEtb.toString(),
              coins,
              transactionId: ledger.id,
              multiplier,
              cappedBy,
            },
          }),
        });
        await tx.auditLog.create({
          data: auditData({
            actorId: actor.sub,
            action: 'coins.earned',
            entity: 'transaction',
            entityId: ledger.id,
            metadata: {
              businessId,
              customerId: payment.customerId,
              method: 'smart_payment',
              providerId: payment.providerId,
              transactionRef: payment.transactionRef,
              coins,
              amountEtb: payment.amountEtb.toString(),
              multiplier,
              cappedBy,
            },
          }),
        });

        return {
          payment: updated,
          coinsAwarded: coins,
          balanceAfter: wallet.balance,
          alreadyRewarded: false,
        };
      }, SERIALIZABLE);
    } catch (error) {
      if (isUniqueViolation(error)) {
        const existing = await this.prisma.paymentTransaction.findFirst({
          where: { id: paymentId, businessId, rewardStatus: 'AWARDED' },
          include: { customer: { select: { id: true, fullName: true, phone: true } } },
        });
        if (existing) {
          const wallet = await this.prisma.coinWallet.findUnique({
            where: {
              customerId_businessId: { customerId: existing.customerId!, businessId },
            },
            select: { balance: true },
          });
          return {
            payment: existing,
            coinsAwarded: existing.coinsAwarded,
            balanceAfter: wallet?.balance ?? 0,
            alreadyRewarded: true,
          };
        }
      }
      throw error;
    }
  }

  private async markFailed(
    tx: Prisma.TransactionClient,
    paymentId: string,
    reason: string,
    actorId: string,
  ): Promise<void> {
    this.logger.warn(`payment.reward_failed payment=${paymentId} reason=${reason}`);
    const now = new Date();
    await tx.paymentTransaction.update({
      where: { id: paymentId },
      data: {
        status: 'FAILED',
        rewardStatus: 'FAILED',
        failureReason: reason,
        processedAt: now,
      },
    });
    await tx.auditLog.create({
      data: auditData({
        actorId,
        action: 'payment.reward_failed',
        entity: 'payment',
        entityId: paymentId,
        metadata: { reason },
      }),
    });
  }

  private reload(tx: Prisma.TransactionClient, paymentId: string): Promise<PaymentRow> {
    return tx.paymentTransaction.findUniqueOrThrow({
      where: { id: paymentId },
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });
  }

  private findPayment(businessId: string, paymentId: string): Promise<PaymentRow> {
    return this.prisma.paymentTransaction
      .findFirst({
        where: { id: paymentId, businessId },
        include: { customer: { select: { id: true, fullName: true, phone: true } } },
      })
      .then((row) => {
        if (!row) {
          throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'Payment not found.');
        }
        return row;
      });
  }

  private async loadWalletExtras(
    businessId: string,
    rows: PaymentRow[],
  ): Promise<Map<string, PaymentExtras>> {
    const ids = [...new Set(rows.map((row) => row.customerId).filter((id): id is string => !!id))];
    if (ids.length === 0) return new Map();
    const wallets = await this.prisma.coinWallet.findMany({
      where: { businessId, customerId: { in: ids } },
      select: { customerId: true, customerCode: true, balance: true },
    });
    return new Map(
      wallets.map((wallet) => [
        wallet.customerId,
        { customerCode: wallet.customerCode, walletBalance: wallet.balance },
      ]),
    );
  }

  private tabWhere(tab: NonNullable<PaymentQuery['tab']>): Prisma.PaymentTransactionWhereInput {
    switch (tab) {
      case 'VERIFIED':
        return { status: { in: ['VERIFIED', 'REWARDED'] } };
      case 'PENDING':
        return { status: { in: ['PENDING', 'PENDING_CUSTOMER_MATCH', 'VERIFIED'] } };
      case 'UNMATCHED':
        return { matchStatus: 'UNMATCHED', status: { notIn: ['IGNORED', 'DUPLICATE'] } };
      case 'FAILED':
        return { status: 'FAILED' };
      case 'DUPLICATE':
        return { status: 'DUPLICATE' };
      case 'IGNORED':
        return { status: 'IGNORED' };
    }
  }

  private toResponse(row: PaymentRow, extras?: PaymentExtras): PaymentResponse {
    return {
      id: row.id,
      businessId: row.businessId,
      providerId: row.providerId,
      providerName: row.providerName,
      senderId: row.senderId,
      transactionRef: row.transactionRef,
      amountEtb: row.amountEtb.toString(),
      transactionAt: row.transactionAt.toISOString(),
      receivedAt: row.receivedAt.toISOString(),
      customerPhone: row.customerPhone,
      customerName: row.customerName ?? row.customer?.fullName ?? null,
      merchantInfo: row.merchantInfo,
      status: row.status,
      verificationStatus: row.verificationStatus,
      matchStatus: row.matchStatus,
      rewardStatus: row.rewardStatus,
      customerId: row.customerId,
      customerCode: extras?.customerCode ?? null,
      walletBalance: extras?.walletBalance ?? null,
      transactionId: row.transactionId,
      coinsAwarded: row.coinsAwarded,
      duplicateOfId: row.duplicateOfId,
      failureReason: row.failureReason,
      resolutionNote: row.resolutionNote,
      hasRawSms: row.rawSms != null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
