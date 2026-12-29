import { HttpStatus, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import { allocateCustomerCode } from '../common/customer-code.js';
import { decodeCursor, encodeCursor, pageSize, type Page } from '../common/pagination.js';
import { frequencyConditions } from './customer-frequency.js';
import { maskPhone, normalizeEthiopianPhone } from '../common/phone.js';
import { Role } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SmsService } from '../sms/sms.service.js';
import { formatOwnerAddedCustomerSms } from '../sms/sms-templates.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import type {
  ActivateWalletInput,
  AddCustomerInput,
  CustomerQuery,
  CustomerWalletResponse,
  CustomerWalletState,
  SmsOptOutInput,
} from './dto/customer.query.js';

/**
 * A customer "belongs" to a business when they have a `coin_wallets` row for
 * it (a join creates the wallet with balance 0). The balance column is the
 * cache; `SUM(transactions.coins)` stays authoritative.
 */
@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
    private readonly audit: AuditService,
    private readonly sms: SmsService,
  ) {}

  async addCustomer(
    user: AuthUser,
    businessId: string,
    input: AddCustomerInput,
  ): Promise<CustomerWalletResponse> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const phone = normalizeEthiopianPhone(input.phone);
    if (!/^\+251[79]\d{8}$/.test(phone)) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_PHONE',
        'Use a valid Ethiopian phone number (e.g. 0911223344 or +251911223344).',
      );
    }

    const fullName = input.fullName?.trim() || null;
    const initialCoins = input.initialCoins ?? 0;

    const result = await this.prisma.$transaction(async (tx) => {
      const business = await tx.business.findUnique({
        where: { id: businessId },
        select: { id: true, name: true },
      });
      if (!business) {
        throw apiError(HttpStatus.NOT_FOUND, 'BUSINESS_NOT_FOUND', 'Business not found.');
      }

      let customer = await tx.user.findUnique({
        where: { phone },
        select: {
          id: true,
          phone: true,
          fullName: true,
          email: true,
          language: true,
          claimedAt: true,
          smsOptOut: true,
          role: true,
        },
      });

      if (customer && customer.role !== Role.CLIENT) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'INVALID_CUSTOMER_PHONE',
          'Cannot award coins to this phone number.',
        );
      }

      if (!customer) {
        customer = await tx.user.create({
          data: {
            phone,
            fullName,
            role: Role.CLIENT,
            language: input.language ?? 'EN',
            createdByBusinessId: businessId,
            createdByUserId: user.sub,
          },
          select: {
            id: true,
            phone: true,
            fullName: true,
            email: true,
            language: true,
            claimedAt: true,
            smsOptOut: true,
            role: true,
          },
        });
      } else if (!customer.fullName && fullName) {
        customer = await tx.user.update({
          where: { id: customer.id },
          data: { fullName },
          select: {
            id: true,
            phone: true,
            fullName: true,
            email: true,
            language: true,
            claimedAt: true,
            smsOptOut: true,
            role: true,
          },
        });
      }

      const existingWallet = await tx.coinWallet.findUnique({
        where: { customerId_businessId: { customerId: customer.id, businessId } },
        select: { customerId: true },
      });
      if (existingWallet) {
        throw apiError(
          HttpStatus.CONFLICT,
          'CUSTOMER_ALREADY_JOINED',
          'This customer is already registered with your business.',
        );
      }

      const rule = await tx.coinRule.findUnique({
        where: { businessId },
        select: { active: true, joinBonusCoins: true, redeemActivationCoins: true },
      });
      const bonus = rule?.active && rule.joinBonusCoins > 0 ? rule.joinBonusCoins : 0;
      const startingBalance = bonus + initialCoins;
      const now = new Date();
      const threshold = rule?.redeemActivationCoins ?? null;
      const activatedAt = threshold == null || startingBalance >= threshold ? now : null;
      const customerCode = await allocateCustomerCode(tx, businessId);

      const wallet = await tx.coinWallet.create({
        data: {
          customerId: customer.id,
          businessId,
          balance: startingBalance,
          customerCode,
          activatedAt,
        },
      });

      if (bonus > 0) {
        await tx.transaction.create({
          data: {
            type: 'ADJUST',
            customerId: customer.id,
            businessId,
            staffId: user.sub,
            coins: bonus,
            referenceId: 'join-bonus',
            idempotencyKey: `join-bonus:${businessId}:${customer.id}`,
          },
        });
      }

      if (initialCoins > 0) {
        await tx.transaction.create({
          data: {
            type: 'ADJUST',
            customerId: customer.id,
            businessId,
            staffId: user.sub,
            coins: initialCoins,
            referenceId: 'owner-add-customer',
            idempotencyKey: `owner-add:${businessId}:${customer.id}`,
          },
        });
      }

      await tx.notification.create({
        data: {
          userId: customer.id,
          title: `Welcome to ${business.name}`,
          body:
            startingBalance > 0
              ? `Your Customer ID is ${customerCode} with ${startingBalance} coins waiting in your wallet.`
              : `Your Customer ID at ${business.name} is ${customerCode}.`,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.sub,
          action: 'customer.owner_added',
          entity: 'coin_wallet',
          entityId: `${businessId}:${customer.id}`,
          metadata: {
            businessId,
            customerId: customer.id,
            customerCode,
            joinBonusCoins: bonus,
            initialCoins,
            startingBalance,
          },
        },
      });

      return {
        businessName: business.name,
        smsOptOut: customer.smsOptOut,
        response: {
          customer: {
            id: customer.id,
            phone: customer.phone,
            fullName: customer.fullName,
            displayName: customer.fullName ?? maskPhone(customer.phone),
            email: customer.email,
            language: customer.language,
            claimed: customer.claimedAt != null,
            smsOptOut: customer.smsOptOut,
          },
          balance: wallet.balance,
          customerCode: wallet.customerCode ?? null,
          joinedAt: wallet.createdAt.toISOString(),
          wallet: buildWalletState(wallet, threshold),
        } satisfies CustomerWalletResponse,
      };
    });

    if (!result.smsOptOut) {
      const msg = formatOwnerAddedCustomerSms({
        businessName: result.businessName,
        customerCode: result.response.customerCode ?? '',
        coins: result.response.balance,
      });
      await this.sms.sendSMS(phone, msg).catch(() => {});
    }

    return result.response;
  }

  async list(
    user: AuthUser,
    businessId: string,
    query: CustomerQuery,
  ): Promise<Page<CustomerWalletResponse>> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const limit = pageSize(query.limit);
    const sort = query.sort ?? 'newest';
    const isOffsetCursor = query.cursor?.startsWith('offset:') ?? false;
    const offset = isOffsetCursor ? Math.max(0, Number(query.cursor!.slice('offset:'.length)) || 0) : 0;
    const cursor = !isOffsetCursor && query.cursor ? decodeCursor(query.cursor) : undefined;

    const search = query.search?.trim();
    const balanceFilter: { gte?: number; lte?: number } = {};
    if (query.minBalance !== undefined) balanceFilter.gte = query.minBalance;
    if (query.maxBalance !== undefined) balanceFilter.lte = query.maxBalance;

    const createdAtFilter: { gte?: Date; lte?: Date } = {};
    if (query.from) createdAtFilter.gte = new Date(query.from);
    if (query.to) {
      const end = new Date(query.to);
      if (query.to.length <= 10) {
        end.setUTCHours(23, 59, 59, 999);
      }
      createdAtFilter.lte = end;
    }

    const customerWhere: Record<string, unknown> = {};
    if (query.claimed === 'CLAIMED') customerWhere.claimedAt = { not: null };
    if (query.claimed === 'UNCLAIMED') customerWhere.claimedAt = null;
    if (query.language) customerWhere.language = query.language;
    if (query.smsOptOut === 'ENABLED') customerWhere.smsOptOut = false;
    if (query.smsOptOut === 'OPTED_OUT') customerWhere.smsOptOut = true;
    if (query.frequency) {
      const existing = Array.isArray(customerWhere.AND) ? customerWhere.AND : [];
      customerWhere.AND = [
        ...existing,
        ...frequencyConditions(businessId, query.frequency),
      ];
    }

    const orderBy =
      sort === 'oldest'
        ? [{ createdAt: 'asc' as const }, { customerId: 'asc' as const }]
        : sort === 'highest_balance'
          ? [{ balance: 'desc' as const }, { createdAt: 'desc' as const }, { customerId: 'desc' as const }]
          : sort === 'lowest_balance'
            ? [{ balance: 'asc' as const }, { createdAt: 'desc' as const }, { customerId: 'desc' as const }]
            : sort === 'name_asc'
              ? [{ customer: { fullName: 'asc' as const } }, { customerId: 'asc' as const }]
              : [{ createdAt: 'desc' as const }, { customerId: 'desc' as const }];

    const rows = await this.prisma.coinWallet.findMany({
      where: {
        businessId,
        ...(query.status === 'ACTIVE'
          ? { activatedAt: { not: null } }
          : query.status === 'LOCKED'
            ? { activatedAt: null }
            : {}),
        ...(Object.keys(balanceFilter).length > 0 ? { balance: balanceFilter } : {}),
        ...(Object.keys(createdAtFilter).length > 0 ? { createdAt: createdAtFilter } : {}),
        ...(Object.keys(customerWhere).length > 0 ? { customer: customerWhere } : {}),
        ...(search
          ? {
              OR: [
                { customer: { phone: { contains: search, mode: 'insensitive' } } },
                { customer: { fullName: { contains: search, mode: 'insensitive' } } },
                { customer: { email: { contains: search, mode: 'insensitive' } } },
                { customerCode: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(cursor && sort === 'newest'
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, customerId: { lt: cursor.id } },
              ],
            }
          : {}),
        ...(cursor && sort === 'oldest'
          ? {
              OR: [
                { createdAt: { gt: cursor.createdAt } },
                { createdAt: cursor.createdAt, customerId: { gt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy,
      ...(sort !== 'newest' && sort !== 'oldest' ? { skip: offset } : {}),
      take: limit + 1,
      include: {
        customer: {
          select: {
            id: true,
            phone: true,
            fullName: true,
            email: true,
            language: true,
            claimedAt: true,
            smsOptOut: true,
          },
        },
      },
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items.at(-1);

    const threshold = await this.redeemActivationThreshold(businessId);

    return {
      data: items.map((row) => ({
        customer: {
          id: row.customer.id,
          phone: row.customer.phone,
          fullName: row.customer.fullName,
          displayName: row.customer.fullName ?? maskPhone(row.customer.phone),
          email: row.customer.email,
          language: row.customer.language,
          claimed: row.customer.claimedAt != null,
          smsOptOut: row.customer.smsOptOut,
        },
        balance: row.balance,
        customerCode: row.customerCode ?? null,
        joinedAt: row.createdAt.toISOString(),
        wallet: buildWalletState(row, threshold),
      })),
      nextCursor:
        hasMore && last
          ? sort === 'newest' || sort === 'oldest'
            ? encodeCursor({ createdAt: last.createdAt, id: last.customerId })
            : `offset:${offset + limit}`
          : null,
    };
  }

  async analytics(user: AuthUser, businessId: string) {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const wallets = await this.prisma.coinWallet.findMany({
      where: { businessId },
      orderBy: [{ balance: 'desc' }, { createdAt: 'asc' }],
      select: {
        balance: true,
        customerCode: true,
        activatedAt: true,
        createdAt: true,
        customer: {
          select: {
            id: true,
            phone: true,
            fullName: true,
            language: true,
            claimedAt: true,
            smsOptOut: true,
          },
        },
      },
    });

    const totalCustomers = wallets.length;
    let activeWallets = 0;
    let lockedWallets = 0;
    let claimedCustomers = 0;
    let unclaimedCustomers = 0;
    let smsEnabledCount = 0;
    let smsOptOutCount = 0;
    let totalCoins = 0;
    let newLast7Days = 0;
    let newLast30Days = 0;
    const languages = { EN: 0, OM: 0, AM: 0 };

    for (const w of wallets) {
      if (w.activatedAt != null) activeWallets += 1;
      else lockedWallets += 1;

      if (w.customer.claimedAt != null) claimedCustomers += 1;
      else unclaimedCustomers += 1;

      if (w.customer.smsOptOut) smsOptOutCount += 1;
      else smsEnabledCount += 1;

      totalCoins += w.balance;
      if (w.createdAt >= sevenDaysAgo) newLast7Days += 1;
      if (w.createdAt >= thirtyDaysAgo) newLast30Days += 1;

      if (w.customer.language === 'OM') languages.OM += 1;
      else if (w.customer.language === 'AM') languages.AM += 1;
      else languages.EN += 1;
    }

    const avgBalance = totalCustomers > 0 ? Math.round((totalCoins / totalCustomers) * 10) / 10 : 0;

    const topCustomers = wallets.slice(0, 5).map((w) => ({
      id: w.customer.id,
      displayName: w.customer.fullName ?? maskPhone(w.customer.phone),
      phone: w.customer.phone,
      customerCode: w.customerCode ?? null,
      balance: w.balance,
      activated: w.activatedAt != null,
    }));

    return {
      totalCustomers,
      activeWallets,
      lockedWallets,
      claimedCustomers,
      unclaimedCustomers,
      smsEnabledCount,
      smsOptOutCount,
      totalCoins,
      avgBalance,
      newLast7Days,
      newLast30Days,
      languages,
      topCustomers,
    };
  }

  /**
   * Manually mark one customer's wallet as redeem-active. Sets `activatedAt`
   * only — it never writes a ledger row and never moves coins. Requires a
   * reason (audit-logged) and is tenant-checked to the owner's business.
   */
  async activateWallet(
    user: AuthUser,
    businessId: string,
    customerId: string,
    input: ActivateWalletInput,
  ): Promise<CustomerWalletResponse> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const reason = input.reason.trim();
    if (!reason) {
      throw apiError(422, 'INVALID_REASON', 'A reason is required to activate a wallet.');
    }

    const wallet = await this.prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
      include: { customer: { select: { id: true, phone: true, email: true, language: true } } },
    });
    if (!wallet) {
      throw apiError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found for this business.');
    }

    const activatedAt = new Date();
    const updated = await this.prisma.coinWallet.update({
      where: { customerId_businessId: { customerId, businessId } },
      data: { activatedAt },
      include: { customer: { select: { id: true, phone: true, email: true, language: true } } },
    });

    this.audit.record({
      actorId: user.sub,
      action: 'wallet.activated',
      entity: 'customer',
      entityId: customerId,
      metadata: {
        businessId,
        customerId,
        reason,
        activatedAt: activatedAt.toISOString(),
        previouslyActivated: wallet.activatedAt != null,
        balance: wallet.balance,
      },
    });

    const threshold = await this.redeemActivationThreshold(businessId);

    return {
      customer: {
        id: updated.customer.id,
        phone: updated.customer.phone,
        email: updated.customer.email,
        language: updated.customer.language,
      },
      customerCode: updated.customerCode,
      balance: updated.balance,
      joinedAt: updated.createdAt.toISOString(),
      wallet: buildWalletState(updated, threshold),
    };
  }

  async setSmsOptOut(
    user: AuthUser,
    businessId: string,
    customerId: string,
    input: SmsOptOutInput,
  ): Promise<{ customerId: string; smsOptOut: boolean }> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const wallet = await this.prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
      select: { customerId: true },
    });
    if (!wallet) {
      throw apiError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found for this business.');
    }

    await this.prisma.user.update({
      where: { id: customerId },
      data: { smsOptOut: input.optOut },
    });

    this.audit.record({
      actorId: user.sub,
      action: 'customer.sms_opt_out',
      entity: 'customer',
      entityId: customerId,
      metadata: { businessId, optOut: input.optOut },
    });

    return { customerId, smsOptOut: input.optOut };
  }

  /** The business's redeem-activation threshold (null = none / no rule). */
  private async redeemActivationThreshold(businessId: string): Promise<number | null> {
    const rule = await this.prisma.coinRule.findUnique({
      where: { businessId },
      select: { redeemActivationCoins: true },
    });
    return rule?.redeemActivationCoins ?? null;
  }
}

/**
 * Derive the owner-visible wallet state. `activated` mirrors the stored sticky
 * flag; `coinsToActivate` is how far the balance is from the threshold (0 once
 * activated, null when there is no threshold).
 */
function buildWalletState(
  wallet: { balance: number; activatedAt: Date | null },
  threshold: number | null,
): CustomerWalletState {
  const activated = wallet.activatedAt != null;
  const coinsToActivate =
    threshold == null ? null : activated ? 0 : Math.max(0, threshold - wallet.balance);

  return { balance: wallet.balance, activated, threshold, coinsToActivate };
}
