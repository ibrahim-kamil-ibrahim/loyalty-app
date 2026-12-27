import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { apiError } from '../common/api-error.js';
import {
  BUSINESS_CATEGORIES,
  businessCategoryKey,
  normalizeBusinessCategory,
} from '../common/categories.js';
import { allocateCustomerCode } from '../common/customer-code.js';
import type { AuthUser } from '../common/auth.types.js';
import { pageSize, toPage, decodeCursor, cursorWhere, type Page } from '../common/pagination.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toUserResponse, type UserProfile } from '../auth/dto/user.response.js';
import { deleteUploadedFile } from '../uploads.js';
import type {
  ClientBusinessQuery,
  ClientCatalogQuery,
  DiscoverSortField,
  UpdateProfileInput,
} from './dto/client.input.js';
import type {
  ClientCategoryResponse,
  ClientCoinRuleResponse,
  ClientDiscoverBusinessResponse,
  ClientRedemptionResponse,
  ClientServiceResponse,
  ClientTransactionResponse,
  ClientWalletResponse,
  JoinedBusinessResponse,
  NotificationResponse,
} from './dto/client.response.js';
import { toNotificationResponse } from './dto/client.response.js';

/**
 * Everything a CLIENT can do with their own data. The user always comes from
 * the access token (`user.sub`) — never from a path or body parameter.
 */
@Injectable()
export class ClientService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listBusinesses(
    user: AuthUser,
    query: ClientBusinessQuery,
  ): Promise<Page<ClientDiscoverBusinessResponse>> {
    const limit = pageSize(query.limit);
    const sortBy: DiscoverSortField = query.sortBy ?? 'name';
    const sortDir: 'asc' | 'desc' = query.sortDir ?? 'asc';
    const search = query.search?.trim().toLowerCase();
    const city = query.city?.trim().toLowerCase();
    const requestedCategory = query.category
      ? normalizeBusinessCategory(query.category)
      : undefined;
    const joinedFilter = parseBoolean(query.joined);
    const affordableFilter = parseBoolean(query.affordable);

    // Discovery lists ACTIVE businesses only. Rule + services + the caller's
    // own wallet are fetched together, but balances stay scoped to each
    // (customer, business) pair — they are never summed or compared across
    // businesses.
    const rows = await this.prisma.business.findMany({
      where: { status: 'ACTIVE' },
      include: {
        coinRule: true,
        services: {
          where: { status: 'ACTIVE' },
          orderBy: [{ priceCoins: 'asc' }, { name: 'asc' }],
        },
        wallets: {
          where: { customerId: user.sub },
          select: { balance: true },
        },
      },
    });

    const items = rows
      .map((row) => {
        const joined = row.wallets.length > 0;
        const balance = row.wallets[0]?.balance ?? 0;
        const activeServices = [...row.services].sort(
          (a, b) =>
            a.priceCoins - b.priceCoins ||
            a.name.localeCompare(b.name) ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        );
        const cheapestService = activeServices[0]?.priceCoins ?? null;
        const affordable =
          joined && cheapestService !== null && balance >= cheapestService;
        const category = businessCategoryKey(row.category);
        const coinRule = row.coinRule?.active
          ? {
              etbPerCoin: row.coinRule.etbPerCoin.toString(),
              bonusMultiplier: row.coinRule.bonusMultiplier.toString(),
              minPurchaseEtb: row.coinRule.minPurchaseEtb?.toString() ?? null,
              dailyLimitPerCustomer: row.coinRule.dailyLimitPerCustomer,
              maxCoinsPerTransaction: row.coinRule.maxCoinsPerTransaction,
              maxWalletBalance: row.coinRule.maxWalletBalance,
              joinBonusCoins: row.coinRule.joinBonusCoins,
              redeemActivationCoins: row.coinRule.redeemActivationCoins,
              coinExpiryDays: row.coinRule.coinExpiryDays,
            }
          : null;

        const services: ClientServiceResponse[] = activeServices.map((service) => ({
          id: service.id,
          businessId: service.businessId,
          name: service.name,
          description: service.description,
          priceCoins: service.priceCoins,
          stock: service.stock,
          imageUrl: service.imageUrl,
        }));

        const response: ClientDiscoverBusinessResponse = {
          id: row.id,
          name: row.name,
          logoUrl: row.logoUrl,
          category,
          description: row.description,
          address: row.address,
          city: row.city,
          coinRule,
          services,
        };

        const sortValue = sortValueFor(sortBy, row.name, coinRule, cheapestService);

        return {
          response,
          id: row.id,
          joined,
          affordable,
          category,
          sortValue,
        };
      })
      .filter((item) => {
        if (search && !item.response.name.toLowerCase().includes(search)) return false;
        if (city && (item.response.city ?? '').toLowerCase() !== city) return false;
        if (query.category && (requestedCategory === null || item.category !== requestedCategory)) {
          return false;
        }
        if (joinedFilter !== undefined && item.joined !== joinedFilter) return false;
        if (affordableFilter !== undefined && item.affordable !== affordableFilter) {
          return false;
        }
        return true;
      });

    const compare = (a: SortableItem, b: SortableItem): number => compareItems(a, b, sortDir);
    items.sort(compare);

    const cursor = query.cursor ? decodeDiscoverCursor(query.cursor) : undefined;
    const afterCursor = cursor
      ? items.filter(
          (item) => compare(item, { id: cursor.i, sortValue: cursor.v }) > 0,
        )
      : items;

    const hasMore = afterCursor.length > limit;
    const pageItems = hasMore ? afterCursor.slice(0, limit) : afterCursor;
    const last = pageItems.at(-1);

    return {
      data: pageItems.map((item) => item.response),
      nextCursor:
        hasMore && last
          ? encodeDiscoverCursor({ i: last.id, v: last.sortValue })
          : null,
    };
  }

  async categories(): Promise<ClientCategoryResponse[]> {
    const rows = await this.prisma.business.findMany({
      where: { status: 'ACTIVE' },
      select: { category: true },
    });
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = businessCategoryKey(row.category);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return BUSINESS_CATEGORIES.map((key) => ({
      key,
      businessCount: counts.get(key) ?? 0,
    }));
  }

  async joinBusiness(user: AuthUser, businessId: string): Promise<JoinedBusinessResponse> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { id: true, name: true, status: true },
    });
    if (!business) throw apiError(404, 'BUSINESS_NOT_FOUND', 'Business not found.');
    if (business.status !== 'ACTIVE') {
      throw apiError(422, 'BUSINESS_NOT_ACTIVE', 'This business is not accepting members.');
    }

    const { wallet, bonusAwarded } = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.coinWallet.findUnique({
        where: { customerId_businessId: { customerId: user.sub, businessId } },
      });
      if (existing) {
        return { wallet: existing, bonusAwarded: 0 };
      }

      const rule = await tx.coinRule.findUnique({
        where: { businessId },
        select: { active: true, joinBonusCoins: true, redeemActivationCoins: true },
      });
      const bonus = rule?.active && rule.joinBonusCoins > 0 ? rule.joinBonusCoins : 0;
      const now = new Date();
      const activatedAt =
        rule?.redeemActivationCoins != null && bonus >= rule.redeemActivationCoins ? now : null;

      const customerCode = await allocateCustomerCode(tx, businessId);
      const created = await tx.coinWallet.create({
        data: { customerId: user.sub, businessId, balance: bonus, customerCode, activatedAt },
      });

      if (bonus > 0) {
        await tx.transaction.create({
          data: {
            type: 'ADJUST',
            customerId: user.sub,
            businessId,
            coins: bonus,
            referenceId: 'JOIN_BONUS',
            idempotencyKey: `JOIN_BONUS:${user.sub}`,
          },
        });
      }

      return { wallet: created, bonusAwarded: bonus };
    });

    this.audit.record({
      actorId: user.sub,
      action: 'client.joined_business',
      entity: 'business',
      entityId: businessId,
      metadata: {
        walletCreatedAt: wallet.createdAt.toISOString(),
        joinBonusCoins: bonusAwarded,
      },
    });

    return {
      businessId,
      businessName: business.name,
      businessStatus: business.status,
      balance: wallet.balance,
      customerCode: wallet.customerCode ?? null,
      joinedAt: wallet.createdAt.toISOString(),
    };
  }

  async wallets(user: AuthUser): Promise<ClientWalletResponse[]> {
    const rows = await this.prisma.coinWallet.findMany({
      where: { customerId: user.sub },
      orderBy: [{ createdAt: 'desc' }],
      include: {
        business: {
          select: {
            id: true,
            name: true,
            coinRule: { select: { redeemActivationCoins: true } },
          },
        },
      },
    });

    return rows.map((row) => {
      const threshold = row.business.coinRule?.redeemActivationCoins ?? null;
      const activated = threshold == null || row.activatedAt != null;
      const coinsToActivate =
        threshold == null ? null : activated ? 0 : Math.max(0, threshold - row.balance);

      return {
        businessId: row.businessId,
        businessName: row.business.name,
        balance: row.balance,
        customerCode: row.customerCode ?? null,
        joinedAt: row.createdAt.toISOString(),
        activated,
        threshold,
        coinsToActivate,
      };
    });
  }

  async catalog(
    businessId: string,
    query: ClientCatalogQuery,
  ): Promise<Page<ClientServiceResponse>> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { status: true },
    });
    if (!business) throw apiError(404, 'BUSINESS_NOT_FOUND', 'Business not found.');
    if (business.status !== 'ACTIVE') {
      throw apiError(422, 'BUSINESS_NOT_ACTIVE', 'This business is not active.');
    }

    const limit = pageSize(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;

    const rows = await this.prisma.service.findMany({
      where: {
        businessId,
        status: 'ACTIVE',
        ...(query.search ? { name: { contains: query.search, mode: 'insensitive' } } : {}),
        ...cursorWhere(cursor),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    return toPage(rows, limit, (row) => ({
      id: row.id,
      businessId: row.businessId,
      name: row.name,
      description: row.description,
      priceCoins: row.priceCoins,
      stock: row.stock,
      imageUrl: row.imageUrl,
    })) as Page<ClientServiceResponse>;
  }

  async redemptions(user: AuthUser, cursor?: string, limit?: number): Promise<Page<ClientRedemptionResponse>> {
    const take = pageSize(limit);
    const position = cursor ? decodeCursor(cursor) : undefined;

    const rows = await this.prisma.redemption.findMany({
      where: { customerId: user.sub, ...cursorWhere(position) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      include: {
        service: { select: { name: true } },
        business: { select: { name: true } },
      },
    });

    return toPage(rows, take, (row) => ({
      id: row.id,
      businessId: row.businessId,
      businessName: row.business.name,
      serviceId: row.serviceId,
      serviceName: row.service.name,
      code: row.code,
      status: row.status,
      priceCoins: row.priceCoins,
      expiresAt: row.expiresAt.toISOString(),
      usedAt: row.usedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    })) as Page<ClientRedemptionResponse>;
  }

  async transactions(user: AuthUser, cursor?: string, limit?: number): Promise<Page<ClientTransactionResponse>> {
    const take = pageSize(limit);
    const position = cursor ? decodeCursor(cursor) : undefined;

    const rows = await this.prisma.transaction.findMany({
      where: { customerId: user.sub, ...cursorWhere(position) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      include: { business: { select: { name: true } } },
    });

    return toPage(rows, take, (row) => ({
      id: row.id,
      type: row.type,
      businessId: row.businessId,
      businessName: row.business.name,
      coins: row.coins,
      amountEtb: row.amountEtb?.toString() ?? null,
      createdAt: row.createdAt.toISOString(),
    })) as Page<ClientTransactionResponse>;
  }

  async notifications(user: AuthUser, cursor?: string, limit?: number): Promise<Page<NotificationResponse>> {
    const take = pageSize(limit);
    const position = cursor ? decodeCursor(cursor) : undefined;

    const rows = await this.prisma.notification.findMany({
      where: { userId: user.sub, ...cursorWhere(position) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
    });

    return toPage(rows, take, toNotificationResponse) as Page<NotificationResponse>;
  }

  async updateProfile(user: AuthUser, input: UpdateProfileInput): Promise<UserProfile> {
    const fields = Object.entries(input)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);

    try {
      const updated = await this.prisma.user.update({
        where: { id: user.sub },
        data: {
          ...(input.language !== undefined ? { language: input.language } : {}),
          ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
          ...(input.email !== undefined ? { email: input.email } : {}),
          ...(input.bio !== undefined ? { bio: input.bio } : {}),
        },
      });

      this.audit.record({
        actorId: user.sub,
        action: 'user.profile_updated',
        entity: 'user',
        entityId: user.sub,
        metadata: { fields },
      });

      return toUserResponse(updated);
    } catch (error) {
      if (typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002') {
        throw apiError(409, 'EMAIL_ALREADY_REGISTERED', 'This email is already in use.');
      }
      throw error;
    }
  }

  async setAvatar(user: AuthUser, avatarUrl: string): Promise<UserProfile> {
    const previous = await this.prisma.user.findUnique({
      where: { id: user.sub },
      select: { avatarUrl: true },
    });

    const updated = await this.prisma.user.update({
      where: { id: user.sub },
      data: { avatarUrl },
    });

    if (previous?.avatarUrl && previous.avatarUrl !== avatarUrl) {
      await deleteUploadedFile(previous.avatarUrl);
    }

    this.audit.record({
      actorId: user.sub,
      action: 'user.avatar_updated',
      entity: 'user',
      entityId: user.sub,
      metadata: { hasAvatar: true },
    });

    return toUserResponse(updated);
  }

  async deleteAvatar(user: AuthUser): Promise<UserProfile> {
    const previous = await this.prisma.user.findUnique({
      where: { id: user.sub },
      select: { avatarUrl: true },
    });

    const updated = await this.prisma.user.update({
      where: { id: user.sub },
      data: { avatarUrl: null },
    });

    await deleteUploadedFile(previous?.avatarUrl);

    this.audit.record({
      actorId: user.sub,
      action: 'user.avatar_deleted',
      entity: 'user',
      entityId: user.sub,
      metadata: { hasAvatar: false },
    });

    return toUserResponse(updated);
  }
}

type SortValue = string | number | null;

type SortableItem = {
  id: string;
  sortValue: SortValue;
};

function parseBoolean(value: unknown): boolean | undefined {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return undefined;
}

function sortValueFor(
  sortBy: DiscoverSortField,
  name: string,
  coinRule: ClientCoinRuleResponse | null,
  cheapestService: number | null,
): SortValue {
  switch (sortBy) {
    case 'servicePrice':
      return cheapestService;
    case 'etbPerCoin':
      return coinRule ? Number(coinRule.etbPerCoin) : null;
    case 'joinBonus':
      return coinRule ? coinRule.joinBonusCoins : null;
    case 'name':
    default:
      return name.toLocaleLowerCase();
  }
}

/**
 * Compares two sortable rows. Null values always sort last regardless of
 * direction; non-null ties fall back to id so cursor pagination is stable.
 */
function compareItems(a: SortableItem, b: SortableItem, sortDir: 'asc' | 'desc'): number {
  const direction = sortDir === 'desc' ? -1 : 1;
  if (a.sortValue === null && b.sortValue === null) {
    // fall through to id tie-break
  } else if (a.sortValue === null) {
    return 1;
  } else if (b.sortValue === null) {
    return -1;
  } else {
    const cmp =
      typeof a.sortValue === 'string' && typeof b.sortValue === 'string'
        ? a.sortValue.localeCompare(b.sortValue)
        : Number(a.sortValue) - Number(b.sortValue);
    if (cmp !== 0) return cmp * direction;
  }
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

function encodeDiscoverCursor(cursor: { i: string; v: SortValue }): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function decodeDiscoverCursor(raw: string): { i: string; v: SortValue } {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      i?: unknown;
      v?: unknown;
    };
    if (typeof parsed.i !== 'string' || parsed.i.length === 0) throw new Error('shape');
    if (
      parsed.v !== null &&
      typeof parsed.v !== 'string' &&
      typeof parsed.v !== 'number'
    ) {
      throw new Error('value');
    }
    return { i: parsed.i, v: parsed.v as SortValue };
  } catch {
    throw new Error('INVALID_CURSOR');
  }
}
