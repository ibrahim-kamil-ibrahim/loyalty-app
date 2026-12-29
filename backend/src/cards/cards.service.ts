import { HttpStatus, Injectable } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { AuditService, auditData } from '../audit/audit.service.js';
import { computeEarnCoins, decimalToScaled } from '../coin-engine/coin-math.js';
import type { AuthUser } from '../common/auth.types.js';
import { apiError } from '../common/api-error.js';
import { allocateCustomerCode } from '../common/customer-code.js';
import { normalizeEthiopianPhone } from '../common/phone.js';
import { Prisma, Role, TransactionType } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SmsService } from '../sms/sms.service.js';
import {
  coinLabel,
  formatCardAssignedSms,
  formatTransferSenderName,
  formatTransferReceivedSms,
} from '../sms/sms-templates.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import type {
  AssignCardInput,
  AssignCardResponse,
  DeleteCardsResponse,
  GenerateCardsInput,
  PhysicalCardResponse,
  TransferCoinsInput,
  TransferCoinsResponse,
  UpdateAdminCardInput,
  UpdateCardAmountInput,
  UpdateCardAmountResponse,
  UpdateCardStatusInput,
} from './dto/cards.dto.js';

const SERIALIZABLE = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable } as const;
/** Client-to-client coin transfer fee, charged on top of the sent amount. */
const TRANSFER_FEE_PERCENT = 10;

// Re-exported for existing imports/tests; defined in sms-templates.ts.
export { formatTransferSenderName };
export const transferCoinLabel = coinLabel;

@Injectable()
export class CardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
    private readonly audit: AuditService,
    private readonly sms: SmsService,
  ) {}

  async generateBatch(
    actor: AuthUser,
    businessId: string,
    input: GenerateCardsInput,
  ): Promise<PhysicalCardResponse[]> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { id: true, name: true },
    });
    if (!business) {
      throw apiError(HttpStatus.NOT_FOUND, 'BUSINESS_NOT_FOUND', 'Business not found.');
    }

    const designTemplate = input.designTemplate ?? 'navy-gold';
    const frontImageUrl = input.frontImageUrl ?? null;
    const backImageUrl = input.backImageUrl ?? null;
    const etbPerCoin = input.etbPerCoin?.trim() || '100.00';
    const bonusMultiplier = input.bonusMultiplier?.trim() || '1.00';
    if (decimalToScaled(etbPerCoin, 2) <= 0n || decimalToScaled(bonusMultiplier, 2) <= 0n) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_CARD_RULE',
        'etbPerCoin and bonusMultiplier must be greater than zero.',
      );
    }

    const rows = Array.from({ length: input.count }, () => {
      const suffix = randomBytes(4).toString('hex').toUpperCase();
      return {
        id: randomUUID(),
        businessId: business.id,
        cardCode: `LC-${suffix.slice(0, 4)}-${suffix.slice(4, 8)}`,
        qrToken: `LCARD:${randomBytes(18).toString('hex')}`,
        designTemplate,
        frontImageUrl,
        backImageUrl,
        etbPerCoin: new Prisma.Decimal(etbPerCoin),
        bonusMultiplier: new Prisma.Decimal(bonusMultiplier),
        createdById: actor.sub,
      };
    });

    await this.prisma.physicalCard.createMany({ data: rows });

    this.audit.record({
      actorId: actor.sub,
      action: 'card.batch_generated',
      entity: 'business',
      entityId: business.id,
      metadata: { count: input.count, designTemplate, etbPerCoin, bonusMultiplier },
    });

    const created = await this.prisma.physicalCard.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      orderBy: { createdAt: 'desc' },
      include: {
        business: { select: { name: true, logoUrl: true } },
        customer: { select: { fullName: true, phone: true } },
      },
    });

    return created.map((c) => toCardResponse(c, null));
  }

  async updateBusinessLogo(
    actor: AuthUser,
    businessId: string,
    logoUrl: string | null,
  ): Promise<{ logoUrl: string | null }> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { id: true },
    });
    if (!business) {
      throw apiError(HttpStatus.NOT_FOUND, 'BUSINESS_NOT_FOUND', 'Business not found.');
    }

    const updated = await this.prisma.business.update({
      where: { id: businessId },
      data: { logoUrl },
      select: { logoUrl: true },
    });

    this.audit.record({
      actorId: actor.sub,
      action: 'business.logo_updated',
      entity: 'business',
      entityId: businessId,
      metadata: { logoUrl: updated.logoUrl },
    });

    return { logoUrl: updated.logoUrl };
  }

  async listForAdmin(businessId: string): Promise<PhysicalCardResponse[]> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { id: true },
    });
    if (!business) {
      throw apiError(HttpStatus.NOT_FOUND, 'BUSINESS_NOT_FOUND', 'Business not found.');
    }
    return this.listCards(businessId);
  }

  async listForOwner(actor: AuthUser, businessId: string): Promise<PhysicalCardResponse[]> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    return this.listCards(businessId);
  }

  async updateAdminCard(
    actor: AuthUser,
    businessId: string,
    cardId: string,
    input: UpdateAdminCardInput,
  ): Promise<PhysicalCardResponse> {
    const existing = await this.prisma.physicalCard.findUnique({
      where: { id: cardId },
      select: { id: true, businessId: true },
    });
    if (!existing || existing.businessId !== businessId) {
      throw apiError(HttpStatus.NOT_FOUND, 'CARD_NOT_FOUND', 'Physical card not found.');
    }

    if (
      (input.etbPerCoin !== undefined && decimalToScaled(input.etbPerCoin, 2) <= 0n) ||
      (input.bonusMultiplier !== undefined && decimalToScaled(input.bonusMultiplier, 2) <= 0n)
    ) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_CARD_RULE',
        'etbPerCoin and bonusMultiplier must be greater than zero.',
      );
    }

    const updated = await this.prisma.physicalCard.update({
      where: { id: cardId },
      data: {
        ...(input.designTemplate !== undefined ? { designTemplate: input.designTemplate } : {}),
        ...(input.frontImageUrl !== undefined ? { frontImageUrl: input.frontImageUrl } : {}),
        ...(input.backImageUrl !== undefined ? { backImageUrl: input.backImageUrl } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.etbPerCoin !== undefined
          ? { etbPerCoin: new Prisma.Decimal(input.etbPerCoin.trim()) }
          : {}),
        ...(input.bonusMultiplier !== undefined
          ? { bonusMultiplier: new Prisma.Decimal(input.bonusMultiplier.trim()) }
          : {}),
      },
      include: {
        business: { select: { name: true, logoUrl: true } },
        customer: { select: { fullName: true, phone: true } },
      },
    });

    this.audit.record({
      actorId: actor.sub,
      action: 'card.admin_updated',
      entity: 'physical_card',
      entityId: cardId,
      metadata: {
        designTemplate: updated.designTemplate,
        status: updated.status,
      },
    });

    return toCardResponse(updated, null);
  }

  async deleteAdminCard(
    actor: AuthUser,
    businessId: string,
    cardId: string,
  ): Promise<DeleteCardsResponse> {
    const existing = await this.prisma.physicalCard.findUnique({
      where: { id: cardId },
      select: { id: true, businessId: true, status: true, customerId: true },
    });
    if (!existing || existing.businessId !== businessId) {
      throw apiError(HttpStatus.NOT_FOUND, 'CARD_NOT_FOUND', 'Physical card not found.');
    }

    await this.prisma.physicalCard.delete({ where: { id: cardId } });

    this.audit.record({
      actorId: actor.sub,
      action: 'card.deleted',
      entity: 'physical_card',
      entityId: cardId,
      metadata: { businessId },
    });

    return { deletedCount: 1 };
  }

  async deleteAllAdminCards(actor: AuthUser, businessId: string): Promise<DeleteCardsResponse> {
    const result = await this.prisma.physicalCard.deleteMany({
      where: { businessId },
    });

    this.audit.record({
      actorId: actor.sub,
      action: 'card.batch_deleted',
      entity: 'business',
      entityId: businessId,
      metadata: { deletedCount: result.count },
    });

    return { deletedCount: result.count };
  }

  async assignCard(
    actor: AuthUser,
    businessId: string,
    input: AssignCardInput,
  ): Promise<AssignCardResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);

    const cardCode = input.cardCode.trim().toUpperCase();
    const fullName = input.fullName.trim();
    const phone = normalizeEthiopianPhone(input.phone);
    if (!/^\+251[79]\d{8}$/.test(phone)) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_PHONE',
        'Use a valid Ethiopian phone number (e.g. 0911223344 or +251911223344).',
      );
    }

    const amountNum = Number(input.amountEtb);
    if (!Number.isFinite(amountNum) || amountNum < 0) {
      throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_AMOUNT', 'Amount must be 0 or greater.');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const card = await tx.physicalCard.findUnique({
        where: { cardCode },
        include: { business: { select: { id: true, name: true, status: true } } },
      });
      if (!card || card.businessId !== businessId) {
        throw apiError(HttpStatus.NOT_FOUND, 'CARD_NOT_FOUND', 'Physical card not found for this business.');
      }
      if (card.status !== 'GENERATED') {
        throw apiError(
          HttpStatus.CONFLICT,
          'CARD_ALREADY_ASSIGNED',
          'This card has already been assigned or disabled.',
        );
      }

      let customer = await tx.user.findUnique({
        where: { phone },
        select: { id: true, fullName: true, phone: true, role: true },
      });
      if (!customer) {
        customer = await tx.user.create({
          data: {
            phone,
            fullName,
            role: Role.CLIENT,
            createdByBusinessId: businessId,
            createdByUserId: actor.sub,
          },
          select: { id: true, fullName: true, phone: true, role: true },
        });
      } else if (!customer.fullName && fullName) {
        customer = await tx.user.update({
          where: { id: customer.id },
          data: { fullName },
          select: { id: true, fullName: true, phone: true, role: true },
        });
      }

      const existingWallet = await tx.coinWallet.findUnique({
        where: { customerId_businessId: { customerId: customer.id, businessId } },
        select: { balance: true, activatedAt: true },
      });

      const cardEtbPerCoin = card.etbPerCoin?.toString() ?? '100.00';
      const cardMultiplier = card.bonusMultiplier?.toString() ?? '1.00';
      const coinsLoaded =
        amountNum > 0
          ? computeEarnCoins(input.amountEtb, cardEtbPerCoin, cardMultiplier)
          : 0;

      const now = new Date();
      // Prepaid physical card: customer paid upfront, so wallet activates immediately.
      const shouldActivate = true;

      const customerCode = existingWallet
        ? undefined
        : await allocateCustomerCode(tx, businessId);

      const wallet = await tx.coinWallet.upsert({
        where: { customerId_businessId: { customerId: customer.id, businessId } },
        create: {
          customerId: customer.id,
          businessId,
          balance: coinsLoaded,
          customerCode,
          activatedAt: shouldActivate ? now : null,
        },
        update: {
          balance: { increment: coinsLoaded },
          ...(existingWallet?.activatedAt == null && shouldActivate ? { activatedAt: now } : {}),
        },
        select: { balance: true },
      });

      if (coinsLoaded > 0) {
        await tx.transaction.create({
          data: {
            type: TransactionType.EARN,
            customerId: customer.id,
            businessId,
            staffId: actor.sub,
            amountEtb: new Prisma.Decimal(input.amountEtb),
            coins: coinsLoaded,
            referenceId: `card:${card.cardCode}`,
            idempotencyKey: `card-assign:${card.id}`,
          },
        });
      }

      const updatedCard = await tx.physicalCard.update({
        where: { id: card.id },
        data: {
          status: 'ACTIVE',
          customerId: customer.id,
          assignedAt: now,
          assignedById: actor.sub,
        },
        include: {
          business: { select: { name: true, logoUrl: true } },
          customer: { select: { fullName: true, phone: true } },
        },
      });

      await tx.notification.create({
        data: {
          userId: customer.id,
          title: `${card.business.name} Card Activated`,
          body:
            coinsLoaded > 0
              ? `Card ${card.cardCode} is active with ${coinsLoaded} coins (balance: ${wallet.balance}).`
              : `Card ${card.cardCode} is now linked to your account.`,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.sub,
          action: 'card.assigned',
          entity: 'physical_card',
          entityId: card.id,
          metadata: {
            businessId,
            cardCode: card.cardCode,
            customerId: customer.id,
            coinsLoaded,
            walletBalance: wallet.balance,
          },
        },
      });

      return {
        card: toCardResponse(updatedCard, wallet.balance, input.amountEtb),
        customerPhone: customer.phone,
        businessName: card.business.name,
        coinsLoaded,
        walletBalance: wallet.balance,
      };
    }, SERIALIZABLE);

    const smsBody = formatCardAssignedSms({
      businessName: result.businessName,
      cardCode: result.card.cardCode,
      coinsLoaded: result.coinsLoaded,
      walletBalance: result.walletBalance,
    });

    const smsResult = await this.sms.sendSMS(result.customerPhone, smsBody);

    return {
      card: result.card,
      coinsLoaded: result.coinsLoaded,
      walletBalance: result.walletBalance,
      smsStatus: smsResult.status,
    };
  }

  /**
   * Edit the loaded ETB amount of an assigned card.
   *
   * Money rule: amount and wallet must stay consistent, so the coin-rule value
   * of the difference moves with it — one append-only ADJUST ledger row plus an
   * in-transaction audit row (never UPDATE/DELETE on transactions). Decreases
   * are guarded by the wallet balance; all math is exact integer santim.
   */
  async updateAmount(
    actor: AuthUser,
    businessId: string,
    cardId: string,
    input: UpdateCardAmountInput,
  ): Promise<UpdateCardAmountResponse> {
    if (actor.role !== Role.SUPER_ADMIN) {
      await this.tenancy.assertBusinessAccess(actor, businessId);
    }

    const newAmount = decimalToScaled(input.amountEtb, 2);

    return this.prisma.$transaction(async (tx) => {
      const card = await tx.physicalCard.findUnique({
        where: { id: cardId },
        include: {
          business: { select: { name: true, logoUrl: true } },
          customer: { select: { fullName: true, phone: true } },
        },
      });
      if (!card || card.businessId !== businessId) {
        throw apiError(
          HttpStatus.NOT_FOUND,
          'CARD_NOT_FOUND',
          'Physical card not found for this business.',
        );
      }
      if (card.assignedAt == null || card.customerId == null) {
        throw apiError(
          HttpStatus.CONFLICT,
          'CARD_NOT_ASSIGNED',
          'Only cards connected to a customer have an amount to edit.',
        );
      }
      const customerId = card.customerId;
      const walletWhere = { customerId_businessId: { customerId, businessId } };

      // Current amount = assign EARN row + every amount adjustment so far.
      const ledgerRows = await tx.transaction.findMany({
        where: {
          businessId,
          customerId,
          OR: [
            { idempotencyKey: `card-assign:${card.id}` },
            { referenceId: `card-amount-adjust:${card.id}` },
          ],
        },
        select: { amountEtb: true },
      });
      const currentAmount = ledgerRows.reduce(
        (sum, row) =>
          sum + (row.amountEtb == null ? 0n : decimalToScaled(row.amountEtb.toString(), 2)),
        0n,
      );

      const delta = newAmount - currentAmount;
      if (delta === 0n) {
        const wallet = await tx.coinWallet.findUnique({
          where: walletWhere,
          select: { balance: true },
        });
        return {
          card: toCardResponse(card, wallet?.balance ?? 0, formatSantim(newAmount)),
          coinsDelta: 0,
        };
      }

      const cardEtbPerCoin = card.etbPerCoin?.toString() ?? '100.00';
      const cardMultiplier = card.bonusMultiplier?.toString() ?? '1.00';

      // Prepaid physical card rule value of the difference.
      const magnitude = delta > 0n ? delta : -delta;
      const coins = computeEarnCoins(
        formatSantim(magnitude),
        cardEtbPerCoin,
        cardMultiplier,
      );
      const coinsDelta = delta > 0n ? coins : -coins;

      const wallet = await tx.coinWallet.findUnique({
        where: walletWhere,
        select: { balance: true, activatedAt: true },
      });
      if (!wallet) {
        throw apiError(
          HttpStatus.CONFLICT,
          'WALLET_NOT_FOUND',
          'This customer has no wallet for this business.',
        );
      }
      if (coinsDelta < 0 && wallet.balance < -coinsDelta) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'INSUFFICIENT_BALANCE',
          `The customer only has ${wallet.balance} coins; removing ${-coinsDelta} would overdraw the wallet.`,
        );
      }

      const shouldActivate = coinsDelta > 0 && wallet.activatedAt == null;

      const updatedWallet =
        coinsDelta !== 0
          ? await tx.coinWallet.update({
              where: walletWhere,
              data: {
                balance: { increment: coinsDelta },
                ...(shouldActivate ? { activatedAt: new Date() } : {}),
              },
              select: { balance: true },
            })
          : wallet;

      // Append-only adjustment row: the new amount lives in the ledger.
      await tx.transaction.create({
        data: {
          type: TransactionType.ADJUST,
          customerId,
          businessId,
          staffId: actor.sub,
          amountEtb: new Prisma.Decimal(formatSantim(delta)),
          coins: coinsDelta,
          referenceId: `card-amount-adjust:${card.id}`,
        },
      });

      // Coin movement: audit inside the transaction so both commit or neither.
      await tx.auditLog.create({
        data: auditData({
          actorId: actor.sub,
          action: 'card.amount_edited',
          entity: 'physical_card',
          entityId: card.id,
          metadata: {
            businessId,
            cardCode: card.cardCode,
            customerId,
            previousAmountEtb: formatSantim(currentAmount),
            amountEtb: formatSantim(newAmount),
            coinsDelta,
            walletBalance: updatedWallet.balance,
          },
        }),
      });

      return {
        card: toCardResponse(card, updatedWallet.balance, formatSantim(newAmount)),
        coinsDelta,
      };
    }, SERIALIZABLE);
  }

  async updateStatus(
    actor: AuthUser,
    businessId: string,
    cardId: string,
    input: UpdateCardStatusInput,
  ): Promise<PhysicalCardResponse> {
    if (actor.role !== Role.SUPER_ADMIN) {
      await this.tenancy.assertBusinessAccess(actor, businessId);
    }

    const existing = await this.prisma.physicalCard.findUnique({
      where: { id: cardId },
      select: { id: true, businessId: true, status: true },
    });
    if (!existing || existing.businessId !== businessId) {
      throw apiError(HttpStatus.NOT_FOUND, 'CARD_NOT_FOUND', 'Physical card not found.');
    }

    const updated = await this.prisma.physicalCard.update({
      where: { id: cardId },
      data: { status: input.status },
      include: {
        business: { select: { name: true, logoUrl: true } },
        customer: { select: { fullName: true, phone: true } },
      },
    });

    this.audit.record({
      actorId: actor.sub,
      action: 'card.status_updated',
      entity: 'physical_card',
      entityId: cardId,
      metadata: { before: existing.status, after: input.status },
    });

    return toCardResponse(updated, null);
  }

  /**
   * Client-to-client coin transfer within a single business by recipient phone.
   * Uses two balanced ADJUST rows in the append-only ledger so SUM(transactions.coins)
   * remains exact and coins never cross business boundaries.
   */
  async transferCoins(
    actor: AuthUser,
    input: TransferCoinsInput,
  ): Promise<TransferCoinsResponse> {
    const recipientPhone = normalizeEthiopianPhone(input.recipientPhone);
    if (!/^\+251[79]\d{8}$/.test(recipientPhone)) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_PHONE',
        'Use a valid Ethiopian phone number.',
      );
    }

    const transferId = `xfer-${randomUUID()}`;
    const fee = Math.ceil((input.coins * TRANSFER_FEE_PERCENT) / 100);
    const totalDebited = input.coins + fee;

    const outcome = await this.prisma.$transaction(async (tx) => {
      const business = await tx.business.findUnique({
        where: { id: input.businessId },
        select: { id: true, name: true, status: true },
      });
      if (!business || business.status !== 'ACTIVE') {
        throw apiError(HttpStatus.NOT_FOUND, 'BUSINESS_NOT_FOUND', 'Active business not found.');
      }

      const senderWallet = await tx.coinWallet.findUnique({
        where: { customerId_businessId: { customerId: actor.sub, businessId: business.id } },
        select: { balance: true, activatedAt: true },
      });
      if (!senderWallet) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'INSUFFICIENT_BALANCE',
          'You do not have a wallet at this business.',
        );
      }

      const sender = await tx.user.findUnique({
        where: { id: actor.sub },
        select: { fullName: true, phone: true },
      });

      const rule = await tx.coinRule.findUnique({
        where: { businessId: business.id },
        select: { redeemActivationCoins: true, maxWalletBalance: true },
      });
      if (rule?.redeemActivationCoins != null && senderWallet.activatedAt == null) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'WALLET_NOT_ACTIVATED',
          'Reach the activation threshold before transferring coins.',
        );
      }

      const debited = await tx.coinWallet.updateMany({
        where: {
          customerId: actor.sub,
          businessId: business.id,
          balance: { gte: totalDebited },
        },
        data: { balance: { decrement: totalDebited } },
      });
      if (debited.count === 0) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'INSUFFICIENT_BALANCE',
          'Insufficient coins for this transfer.',
        );
      }

      let recipient = await tx.user.findUnique({
        where: { phone: recipientPhone },
        select: { id: true, phone: true },
      });
      if (recipient?.id === actor.sub) {
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'SELF_TRANSFER_NOT_ALLOWED',
          'You cannot transfer coins to your own phone number.',
        );
      }
      if (!recipient) {
        recipient = await tx.user.create({
          data: {
            phone: recipientPhone,
            role: Role.CLIENT,
            createdByBusinessId: business.id,
            createdByUserId: actor.sub,
          },
          select: { id: true, phone: true },
        });
      }

      const now = new Date();
      const existingRecipientWallet = await tx.coinWallet.findUnique({
        where: { customerId_businessId: { customerId: recipient.id, businessId: business.id } },
        select: { customerId: true, balance: true },
      });
      // A transfer must not be a way around maxWalletBalance: earns cap the
      // incoming coins, but a transfer's debit and credit must stay equal, so
      // the whole transfer is rejected instead. The check runs inside the
      // SERIALIZABLE transaction, so concurrent credits cannot race past it.
      if (
        rule?.maxWalletBalance != null &&
        (existingRecipientWallet?.balance ?? 0) + input.coins > rule.maxWalletBalance
      ) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'TRANSFER_WALLET_FULL',
          'This transfer would exceed the wallet balance limit at this business.',
        );
      }
      const recipientCode = existingRecipientWallet
        ? undefined
        : await allocateCustomerCode(tx, business.id);
      await tx.coinWallet.upsert({
        where: { customerId_businessId: { customerId: recipient.id, businessId: business.id } },
        create: {
          customerId: recipient.id,
          businessId: business.id,
          balance: input.coins,
          customerCode: recipientCode,
          activatedAt: rule?.redeemActivationCoins == null ? now : null,
        },
        update: { balance: { increment: input.coins } },
      });
      const recipientBalanceAfter = (existingRecipientWallet?.balance ?? 0) + input.coins;
      const senderDisplayName = formatTransferSenderName(sender?.fullName, sender?.phone ?? actor.phone);
      const coinsLabel = transferCoinLabel(input.coins);

      await tx.transaction.createMany({
        data: [
          {
            type: TransactionType.ADJUST,
            customerId: actor.sub,
            businessId: business.id,
            coins: -input.coins,
            referenceId: transferId,
          },
          {
            type: TransactionType.ADJUST,
            customerId: actor.sub,
            businessId: business.id,
            coins: -fee,
            referenceId: `${transferId}-fee`,
          },
          {
            type: TransactionType.ADJUST,
            customerId: recipient.id,
            businessId: business.id,
            coins: input.coins,
            referenceId: transferId,
          },
        ],
      });

      const updatedSender = await tx.coinWallet.findUnique({
        where: { customerId_businessId: { customerId: actor.sub, businessId: business.id } },
        select: { balance: true },
      });

      await tx.notification.create({
        data: {
          userId: recipient.id,
          title: `${business.name}: Coins Received`,
          body: `${senderDisplayName} sent you ${coinsLabel} at ${business.name}. Balance: ${recipientBalanceAfter}.`,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.sub,
          action: 'coin.transferred',
          entity: 'business',
          entityId: business.id,
          metadata: {
            transferId,
            recipientId: recipient.id,
            coins: input.coins,
            fee,
            feePercent: TRANSFER_FEE_PERCENT,
            totalDebited,
          },
        },
      });

      return {
        transferId,
        businessId: business.id,
        businessName: business.name,
        recipientPhone: recipient.phone,
        coins: input.coins,
        fee,
        totalDebited,
        senderBalance: updatedSender?.balance ?? 0,
        recipientBalanceAfter,
        senderDisplayName,
      };
    }, SERIALIZABLE);

    // SMS is sent once, after commit. A gateway failure never rolls back or
    // fails the already-committed transfer.
    const smsBody = formatTransferReceivedSms({
      businessName: outcome.businessName,
      senderDisplayName: outcome.senderDisplayName,
      coins: outcome.coins,
      balanceAfter: outcome.recipientBalanceAfter,
    });
    try {
      void Promise.resolve(this.sms.sendSMS(outcome.recipientPhone, smsBody)).catch(
        () => undefined,
      );
    } catch {
      // Ignore synchronous provider errors too.
    }

    return {
      transferId: outcome.transferId,
      businessId: outcome.businessId,
      recipientPhone: outcome.recipientPhone,
      coins: outcome.coins,
      fee: outcome.fee,
      totalDebited: outcome.totalDebited,
      senderBalance: outcome.senderBalance,
    };
  }

  private async listCards(businessId: string): Promise<PhysicalCardResponse[]> {
    const cards = await this.prisma.physicalCard.findMany({
      where: { businessId },
      orderBy: { createdAt: 'desc' },
      take: 250,
      include: {
        business: { select: { name: true, logoUrl: true } },
        customer: { select: { fullName: true, phone: true } },
      },
    });

    const customerIds = [
      ...new Set(cards.map((c) => c.customerId).filter((id): id is string => id != null)),
    ];
    const wallets =
      customerIds.length > 0
        ? await this.prisma.coinWallet.findMany({
            where: { businessId, customerId: { in: customerIds } },
            select: { customerId: true, balance: true },
          })
        : [];
    const balanceMap = new Map(wallets.map((w) => [w.customerId, w.balance]));

    // Loaded ETB amount: the assign EARN row plus every amount adjustment.
    // The ledger is append-only — rows are summed per card, never rewritten.
    const assignedIds = cards.filter((c) => c.assignedAt != null).map((c) => c.id);
    const loadRows =
      assignedIds.length > 0
        ? await this.prisma.transaction.findMany({
            where: {
              businessId,
              OR: [
                { idempotencyKey: { in: assignedIds.map((id) => `card-assign:${id}`) } },
                { referenceId: { in: assignedIds.map((id) => `card-amount-adjust:${id}`) } },
              ],
            },
            select: { idempotencyKey: true, referenceId: true, amountEtb: true },
          })
        : [];

    const amountByCard = new Map<string, bigint>();
    for (const row of loadRows) {
      const cardId = row.idempotencyKey?.startsWith('card-assign:')
        ? row.idempotencyKey.slice('card-assign:'.length)
        : row.referenceId?.startsWith('card-amount-adjust:')
          ? row.referenceId.slice('card-amount-adjust:'.length)
          : null;
      if (!cardId) continue;
      const santim = row.amountEtb == null ? 0n : decimalToScaled(row.amountEtb.toString(), 2);
      amountByCard.set(cardId, (amountByCard.get(cardId) ?? 0n) + santim);
    }

    return cards.map((c) =>
      toCardResponse(
        c,
        c.customerId ? (balanceMap.get(c.customerId) ?? 0) : null,
        c.assignedAt ? formatSantim(amountByCard.get(c.id) ?? 0n) : null,
      ),
    );
  }
}

/** Format integer santim (1 ETB = 100 santim) as a 2-decimal ETB string. */
function formatSantim(value: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

function toCardResponse(
  card: {
    id: string;
    businessId: string;
    cardCode: string;
    qrToken: string;
    designTemplate: string;
    frontImageUrl: string | null;
    backImageUrl: string | null;
    etbPerCoin?: { toString(): string } | string;
    bonusMultiplier?: { toString(): string } | string;
    status: string;
    customerId: string | null;
    assignedAt: Date | null;
    createdAt: Date;
    business: { name: string; logoUrl?: string | null };
    customer: { fullName: string | null; phone: string } | null;
  },
  walletBalance: number | null,
  loadedAmountEtb: string | null = null,
): PhysicalCardResponse {
  return {
    id: card.id,
    businessId: card.businessId,
    businessName: card.business.name,
    businessLogoUrl: card.business.logoUrl ?? null,
    cardCode: card.cardCode,
    qrToken: card.qrToken,
    designTemplate: card.designTemplate,
    frontImageUrl: card.frontImageUrl,
    backImageUrl: card.backImageUrl,
    etbPerCoin: card.etbPerCoin ? card.etbPerCoin.toString() : '100.00',
    bonusMultiplier: card.bonusMultiplier ? card.bonusMultiplier.toString() : '1.00',
    status: card.status,
    customerId: card.customerId,
    customerName: card.customer?.fullName ?? null,
    customerPhone: card.customer?.phone ?? null,
    walletBalance,
    loadedAmountEtb,
    assignedAt: card.assignedAt ? card.assignedAt.toISOString() : null,
    createdAt: card.createdAt.toISOString(),
  };
}
