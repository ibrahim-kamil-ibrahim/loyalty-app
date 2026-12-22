import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import { decodeCursor, encodeCursor, pageSize, type Page } from '../common/pagination.js';
import { maskPhone } from '../common/phone.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import type {
  ActivateWalletInput,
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
  ) {}

  async list(
    user: AuthUser,
    businessId: string,
    query: CustomerQuery,
  ): Promise<Page<CustomerWalletResponse>> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const limit = pageSize(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;

    const rows = await this.prisma.coinWallet.findMany({
      where: {
        businessId,
        ...(query.search
          ? {
              OR: [
                { customer: { phone: { contains: query.search, mode: 'insensitive' } } },
                { customerCode: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, customerId: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { customerId: 'desc' }],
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
          ? encodeCursor({ createdAt: last.createdAt, id: last.customerId })
          : null,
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
