import { HttpStatus, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../common/auth.types.js';
import { apiError } from '../common/api-error.js';
import { isForeignKeyViolation, isUniqueViolation } from '../coin-engine/prisma-errors.js';
import {
  cursorWhere,
  decodeCursor,
  pageSize,
  toPage,
  type Page,
} from '../common/pagination.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PushService } from '../push/push.service.js';
import type {
  AdminCustomerQuery,
  AuditLogQuery,
  BroadcastNotificationInput,
  RegisterCustomerInput,
  RegisterOwnerInput,
  UpdateOwnerInput,
} from './dto/admin.input.js';
import type {
  AdminCustomerResponse,
  AdminStatsResponse,
  AuditLogResponse,
  BroadcastResponse,
  OwnerCreatedResponse,
} from './dto/admin.response.js';
import { toUserResponse, type UserResponse } from '../auth/dto/user.response.js';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly push: PushService,
  ) {}

  /** Global counters for the super-admin dashboard. */
  async stats(): Promise<AdminStatsResponse> {
    const [
      businesses,
      clients,
      staff,
      owners,
      superAdmins,
      issued,
      redeemed,
      expired,
      outstanding,
      pendingRedemptions,
      usedRedemptions,
      cancelledRedemptions,
      expiredRedemptions,
      openFlags,
      resolvedFlags,
    ] = await Promise.all([
      this.prisma.business.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.user.count({ where: { role: 'CLIENT' } }),
      this.prisma.user.count({ where: { role: 'STAFF' } }),
      this.prisma.user.count({ where: { role: 'OWNER' } }),
      this.prisma.user.count({ where: { role: 'SUPER_ADMIN' } }),
      this.prisma.transaction.aggregate({ _sum: { coins: true }, where: { type: 'EARN' } }),
      this.prisma.transaction.aggregate({ _sum: { coins: true }, where: { type: 'REDEEM' } }),
      this.prisma.transaction.aggregate({ _sum: { coins: true }, where: { type: 'EXPIRE' } }),
      this.prisma.coinWallet.aggregate({ _sum: { balance: true } }),
      this.prisma.redemption.count({ where: { status: 'PENDING' } }),
      this.prisma.redemption.count({ where: { status: 'USED' } }),
      this.prisma.redemption.count({ where: { status: 'CANCELLED' } }),
      this.prisma.redemption.count({ where: { status: 'EXPIRED' } }),
      this.prisma.fraudFlag.count({ where: { resolvedAt: null } }),
      this.prisma.fraudFlag.count({ where: { resolvedAt: { not: null } } }),
    ]);

    const byStatus = (status: string): number =>
      businesses.find((row) => row.status === status)?._count._all ?? 0;

    return {
      businesses: {
        total: businesses.reduce((sum, row) => sum + row._count._all, 0),
        pending: byStatus('PENDING'),
        active: byStatus('ACTIVE'),
        suspended: byStatus('SUSPENDED'),
      },
      users: {
        total: clients + staff + owners + superAdmins,
        clients,
        staff,
        owners,
        superAdmins,
      },
      coins: {
        issued: issued._sum.coins ?? 0,
        redeemed: -(redeemed._sum.coins ?? 0),
        expired: -(expired._sum.coins ?? 0),
        outstanding: outstanding._sum.balance ?? 0,
      },
      redemptions: {
        pending: pendingRedemptions,
        used: usedRedemptions,
        cancelled: cancelledRedemptions,
        expired: expiredRedemptions,
      },
      fraudFlags: { open: openFlags, resolved: resolvedFlags },
    };
  }

  async customers(query: AdminCustomerQuery): Promise<Page<AdminCustomerResponse>> {
    const limit = pageSize(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;

    const users = await this.prisma.user.findMany({
      where: {
        role: query.role ?? 'CLIENT',
        ...(query.search
          ? {
              OR: [
                { phone: { contains: query.search, mode: 'insensitive' } },
                { email: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...cursorWhere(cursor),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        phone: true,
        email: true,
        fullName: true,
        role: true,
        language: true,
        status: true,
        createdAt: true,
      },
    });

    const pageUsers = users.slice(0, limit);
    const wallets = await this.prisma.coinWallet.groupBy({
      by: ['customerId'],
      where: { customerId: { in: pageUsers.map((user) => user.id) } },
      _count: { _all: true },
      _sum: { balance: true },
    });
    const byCustomer = new Map(wallets.map((row) => [row.customerId, row]));

    return toPage(users, limit, (user) => ({
      id: user.id,
      phone: user.phone,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      language: user.language,
      status: user.status,
      createdAt: user.createdAt.toISOString(),
      wallets: byCustomer.get(user.id)?._count._all ?? 0,
      totalCoins: byCustomer.get(user.id)?._sum.balance ?? 0,
    })) as Page<AdminCustomerResponse>;
  }

  /**
   * Creates a managed account (OWNER or CLIENT).
   *
   * Owners sign in to the web portal with a password: when the admin does not
   * supply one it is generated and returned **once** so it can be handed over;
   * only its hash is stored, and the admin can set a new password later with
   * the update method or the reset endpoint.
   *
   * Customers have **no password** — they sign in on mobile with phone + OTP —
   * so `passwordHash` stays null and no temporary password is returned.
   */
  registerOwner(admin: AuthUser, input: RegisterOwnerInput): Promise<OwnerCreatedResponse> {
    return this.registerManagedUser(admin, 'OWNER', input);
  }

  registerCustomer(
    admin: AuthUser,
    input: RegisterCustomerInput,
  ): Promise<OwnerCreatedResponse> {
    return this.registerManagedUser(admin, 'CLIENT', input);
  }

  private async registerManagedUser(
    admin: AuthUser,
    role: 'OWNER' | 'CLIENT',
    input: RegisterOwnerInput | RegisterCustomerInput,
  ): Promise<OwnerCreatedResponse> {
    const supplied = role === 'OWNER' ? (input as RegisterOwnerInput).password : undefined;
    const generated = role === 'OWNER' && !supplied ? randomBytes(9).toString('base64url') : null;
    const passwordHash = supplied ? await hash(supplied) : generated ? await hash(generated) : null;

    try {
      const user = await this.prisma.user.create({
        data: {
          phone: input.phone,
          email: input.email,
          fullName: input.fullName,
          role,
          status: 'ACTIVE',
          passwordHash,
        },
      });

      this.audit.record({
        actorId: admin.sub,
        action: role === 'OWNER' ? 'user.owner_created' : 'user.customer_created',
        entity: 'user',
        entityId: user.id,
        metadata: { role: user.role, generatedPassword: generated !== null },
      });

      return {
        ...toUserResponse(user),
        ...(generated ? { temporaryPassword: generated } : {}),
      };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw apiError(
          409,
          'ACCOUNT_ALREADY_EXISTS',
          'An account with this phone number or email already exists.',
        );
      }
      throw error;
    }
  }

  /** Edits an OWNER account; `password` re-hashes only when provided. */
  updateOwner(admin: AuthUser, ownerId: string, input: UpdateOwnerInput): Promise<UserResponse> {
    return this.updateManagedUser(admin, ownerId, 'OWNER', input);
  }

  updateCustomer(
    admin: AuthUser,
    customerId: string,
    input: UpdateOwnerInput,
  ): Promise<UserResponse> {
    return this.updateManagedUser(admin, customerId, 'CLIENT', input);
  }

  private async updateManagedUser(
    admin: AuthUser,
    userId: string,
    role: 'OWNER' | 'CLIENT',
    input: UpdateOwnerInput,
  ): Promise<UserResponse> {
    await this.assertRole(userId, role);

    try {
      const user = await this.prisma.user.update({
        where: { id: userId },
        data: {
          ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.email !== undefined ? { email: input.email } : {}),
          ...(input.password !== undefined ? { passwordHash: await hash(input.password) } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
      });

      this.audit.record({
        actorId: admin.sub,
        action: role === 'OWNER' ? 'user.owner_updated' : 'user.customer_updated',
        entity: 'user',
        entityId: userId,
        metadata: { fields: Object.keys(input).filter((field) => field !== 'password') },
      });

      return toUserResponse(user);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw apiError(
          409,
          'ACCOUNT_ALREADY_EXISTS',
          'An account with this phone number or email already exists.',
        );
      }
      throw error;
    }
  }

  /** Deletes an OWNER that no longer owns a business. */
  removeOwner(admin: AuthUser, ownerId: string): Promise<void> {
    return this.removeManagedUser(admin, ownerId, 'OWNER');
  }

  /** Deletes a CLIENT that has no coin history. */
  removeCustomer(admin: AuthUser, customerId: string): Promise<void> {
    return this.removeManagedUser(admin, customerId, 'CLIENT');
  }

  private async removeManagedUser(
    admin: AuthUser,
    userId: string,
    role: 'OWNER' | 'CLIENT',
  ): Promise<void> {
    await this.assertRole(userId, role);

    if (role === 'OWNER') {
      const owned = await this.prisma.business.count({ where: { ownerId: userId } });
      if (owned > 0) {
        throw apiError(
          409,
          'TRANSFER_BUSINESS_FIRST',
          'This owner still owns a business. Delete or transfer it first.',
        );
      }
    } else {
      // The coin ledger is append-only: a customer with history is never deleted.
      const [wallets, transactions, redemptions] = await Promise.all([
        this.prisma.coinWallet.count({ where: { customerId: userId } }),
        this.prisma.transaction.count({ where: { customerId: userId } }),
        this.prisma.redemption.count({ where: { customerId: userId } }),
      ]);
      if (wallets + transactions + redemptions > 0) {
        throw apiError(
          409,
          'CUSTOMER_HAS_HISTORY',
          'This customer has coin history and cannot be deleted.',
        );
      }
    }

    try {
      await this.prisma.user.delete({ where: { id: userId } });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw apiError(
          409,
          role === 'OWNER' ? 'OWNER_HAS_HISTORY' : 'CUSTOMER_HAS_HISTORY',
          'This account has linked records and cannot be deleted.',
        );
      }
      throw error;
    }

    this.audit.record({
      actorId: admin.sub,
      action: role === 'OWNER' ? 'user.owner_deleted' : 'user.customer_deleted',
      entity: 'user',
      entityId: userId,
      metadata: {},
    });
  }

  /** Generates a new password for an OWNER and returns it once. */
  resetOwnerPassword(
    admin: AuthUser,
    ownerId: string,
  ): Promise<{ temporaryPassword: string }> {
    return this.resetManagedUserPassword(admin, ownerId, 'OWNER');
  }

  resetCustomerPassword(
    admin: AuthUser,
    customerId: string,
  ): Promise<{ temporaryPassword: string }> {
    return this.resetManagedUserPassword(admin, customerId, 'CLIENT');
  }

  private async resetManagedUserPassword(
    admin: AuthUser,
    userId: string,
    role: 'OWNER' | 'CLIENT',
  ): Promise<{ temporaryPassword: string }> {
    await this.assertRole(userId, role);

    const temporaryPassword = randomBytes(9).toString('base64url');
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: await hash(temporaryPassword) },
    });

    this.audit.record({
      actorId: admin.sub,
      action: role === 'OWNER' ? 'user.owner_password_reset' : 'user.customer_password_reset',
      entity: 'user',
      entityId: userId,
      metadata: {},
    });

    return { temporaryPassword };
  }

  private async assertRole(userId: string, role: 'OWNER' | 'CLIENT'): Promise<void> {
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, status: true },
    });
    if (!target || target.role !== role || target.status === 'DELETED') {
      throw apiError(
        404,
        role === 'OWNER' ? 'OWNER_NOT_FOUND' : 'CUSTOMER_NOT_FOUND',
        role === 'OWNER' ? 'Owner not found.' : 'Customer not found.',
      );
    }
  }

  /** Creates one notification per recipient. Returns how many were sent. */
  async broadcast(
    admin: AuthUser,
    input: BroadcastNotificationInput,
  ): Promise<BroadcastResponse> {
    const recipients = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', ...(input.role ? { role: input.role } : {}) },
      select: { id: true },
    });

    if (recipients.length > 0) {
      await this.prisma.notification.createMany({
        data: recipients.map((recipient) => ({
          userId: recipient.id,
          title: input.title,
          body: input.body,
        })),
      });

      // Same audience gets the push; failures never block the broadcast.
      void this.push.notifyUsers(
        recipients.map((recipient) => recipient.id),
        { title: input.title, body: input.body, data: { type: 'broadcast' } },
      );
    }

    this.audit.record({
      actorId: admin.sub,
      action: 'notification.broadcast',
      entity: 'notification',
      metadata: { title: input.title, role: input.role ?? 'ALL', sent: recipients.length },
    });

    return { sent: recipients.length };
  }

  async auditLogs(query: AuditLogQuery): Promise<Page<AuditLogResponse>> {
    const limit = pageSize(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;

    const rows = await this.prisma.auditLog.findMany({
      where: {
        ...(query.actorId ? { actorId: query.actorId } : {}),
        ...(query.action ? { action: query.action } : {}),
        ...(query.entity ? { entity: query.entity } : {}),
        ...cursorWhere(cursor),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    return toPage(rows, limit, (row) => ({
      id: row.id,
      actorId: row.actorId,
      action: row.action,
      entity: row.entity,
      entityId: row.entityId,
      metadata: (row.metadata ?? {}) as Record<string, unknown>,
      createdAt: row.createdAt.toISOString(),
    })) as Page<AuditLogResponse>;
  }

  async fsOrderBusinessId(orderId: string): Promise<string> {
    const row = await this.prisma.paymentFsOrder.findUnique({
      where: { id: orderId },
      select: { businessId: true },
    });
    if (!row) {
      throw apiError(HttpStatus.NOT_FOUND, 'FS_ORDER_NOT_FOUND', 'FS No record not found.');
    }
    return row.businessId;
  }

  async listFsOrders(query: {
    businessId?: string;
    search?: string;
    active?: boolean;
    status?: string;
    limit?: number;
  }) {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const search = query.search?.trim();
    const rows = await this.prisma.paymentFsOrder.findMany({
      where: {
        ...(query.businessId ? { businessId: query.businessId } : {}),
        ...(query.active !== undefined ? { active: query.active } : {}),
        ...(query.status?.trim()
          ? { orderStatus: { equals: query.status.trim(), mode: 'insensitive' } }
          : {}),
        ...(search
          ? {
              OR: [
                { fsNo: { contains: search, mode: 'insensitive' } },
                { guestName: { contains: search, mode: 'insensitive' } },
                { orderInfo: { contains: search, mode: 'insensitive' } },
                { externalReference: { contains: search, mode: 'insensitive' } },
                { business: { name: { contains: search, mode: 'insensitive' } } },
                {
                  customer: {
                    OR: [
                      { fullName: { contains: search, mode: 'insensitive' } },
                      { phone: { contains: search, mode: 'insensitive' } },
                    ],
                  },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ active: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      include: {
        business: { select: { name: true } },
        customer: { select: { id: true, fullName: true, phone: true } },
        payment: {
          select: {
            id: true,
            status: true,
            verificationStatus: true,
            rewardStatus: true,
            transactionRef: true,
            amountEtb: true,
            customerId: true,
            customerName: true,
            customerPhone: true,
            coinsAwarded: true,
            createdAt: true,
          },
        },
      },
    });
    return {
      data: rows.map((row) => ({
        id: row.id,
        businessId: row.businessId,
        businessName: row.business.name,
        fsNo: row.fsNo,
        customerId: row.customerId,
        customerName: row.customer?.fullName ?? null,
        customerPhone: row.customer?.phone ?? null,
        guestName: row.guestName,
        orderInfo: row.orderInfo,
        orderStatus: row.orderStatus,
        active: row.active,
        eligible: row.active && !['CANCELLED', 'CANCELED', 'VOID', 'CLOSED', 'INACTIVE'].includes(row.orderStatus.trim().toUpperCase()),
        externalSource: row.externalSource,
        externalReference: row.externalReference,
        linkedPayment: row.payment
          ? {
              id: row.payment.id,
              status: row.payment.status,
              verificationStatus: row.payment.verificationStatus,
              rewardStatus: row.payment.rewardStatus,
              transactionRef: row.payment.transactionRef,
              amountEtb: row.payment.amountEtb.toFixed(2),
              customerId: row.payment.customerId,
              customerName: row.payment.customerName,
              customerPhone: row.payment.customerPhone,
              coinsAwarded: row.payment.coinsAwarded,
              createdAt: row.payment.createdAt.toISOString(),
            }
          : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
    };
  }

  async ebirrSummary(providerId: 'ebirr' | 'telebirr' = 'ebirr'): Promise<{
    autoVerified: number;
    autoRewarded: number;
    pendingReview: number;
    unmatchedCustomers: number;
    duplicates: number;
    failed: number;
    noReward: number;
    rewardFailed: number;
    evidenceMatched: number;
    evidenceMismatched: number;
    totalRevenueEtb: string;
    totalCoinsDistributed: number;
  }> {
    const base = { providerId } as const;
    const autoVerifiedWhere = {
      ...base,
      metadata: { path: [providerId, 'autoVerified'], equals: true },
    };
    const autoRewardedWhere = {
      ...base,
      metadata: { path: [providerId, 'autoRewarded'], equals: true },
    };
    const [
      autoVerified,
      autoRewarded,
      pendingReview,
      unmatchedCustomers,
      duplicates,
      failed,
      noReward,
      rewardFailed,
      evidenceMatched,
      evidenceMismatched,
      revenue,
      coins,
    ] = await Promise.all([
      this.prisma.paymentTransaction.count({ where: autoVerifiedWhere }),
      this.prisma.paymentTransaction.count({ where: autoRewardedWhere }),
      this.prisma.paymentTransaction.count({
        where: {
          ...base,
          status: {
            in: [
              'PENDING',
              'PENDING_CUSTOMER_MATCH',
              'PENDING_CONFIRMATION',
              'MANUAL_REVIEW',
              'MISMATCHED',
            ],
          },
        },
      }),
      this.prisma.paymentTransaction.count({
        where: {
          ...base,
          matchStatus: 'UNMATCHED',
          status: { notIn: ['IGNORED', 'DUPLICATE', 'REWARDED', 'FAILED', 'REVERSED'] },
        },
      }),
      this.prisma.paymentTransaction.count({ where: { ...base, status: 'DUPLICATE' } }),
      this.prisma.paymentTransaction.count({ where: { ...base, status: 'FAILED' } }),
      this.prisma.paymentTransaction.count({ where: { ...base, rewardStatus: 'NO_REWARD' } }),
      this.prisma.paymentTransaction.count({
        where: { ...base, rewardStatus: 'REWARD_FAILED' },
      }),
      this.prisma.paymentTransaction.count({
        where: { ...base, evidenceStatus: 'MATCHED' },
      }),
      this.prisma.paymentTransaction.count({
        where: { ...base, evidenceStatus: 'MISMATCHED' },
      }),
      this.prisma.paymentTransaction.aggregate({
        where: { ...base, rewardStatus: 'REWARDED' },
        _sum: { amountEtb: true },
      }),
      this.prisma.paymentTransaction.aggregate({
        where: { ...base, rewardStatus: 'REWARDED' },
        _sum: { coinsAwarded: true },
      }),
    ]);
    return {
      autoVerified,
      autoRewarded,
      pendingReview,
      unmatchedCustomers,
      duplicates,
      failed,
      noReward,
      rewardFailed,
      evidenceMatched,
      evidenceMismatched,
      totalRevenueEtb: revenue._sum.amountEtb?.toFixed(2) ?? '0.00',
      totalCoinsDistributed: coins._sum.coinsAwarded ?? 0,
    };
  }

  async ebirrPayments(query: {
    tab?: string;
    status?: string;
    evidenceStatus?: string;
    search?: string;
    cursor?: string;
    limit?: number;
    providerId?: 'ebirr' | 'telebirr';
  }): Promise<Page<Record<string, unknown>>> {
    const limit = pageSize(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;
    const search = query.search?.trim();
    const providerId = query.providerId === 'telebirr' ? 'telebirr' : 'ebirr';
    const allowedStatuses = new Set([
      'PENDING',
      'VERIFIED',
      'PENDING_CUSTOMER_MATCH',
      'PENDING_CONFIRMATION',
      'MANUAL_REVIEW',
      'MISMATCHED',
      'REWARDED',
      'IGNORED',
      'DUPLICATE',
      'FAILED',
      'REVERSED',
    ]);
    if (query.status && !allowedStatuses.has(query.status.toUpperCase())) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_PAYMENT_STATUS',
        'Unsupported EBirr payment status filter.',
      );
    }
    const allowedEvidenceStatuses = new Set([
      'NOT_PROVIDED',
      'PENDING',
      'PROCESSING',
      'MATCHED',
      'MISMATCHED',
      'MANUAL_REVIEW',
      'OCR_FAILED',
    ]);
    const evidenceStatus = query.evidenceStatus?.trim().toUpperCase() || undefined;
    if (evidenceStatus && !allowedEvidenceStatuses.has(evidenceStatus)) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_EVIDENCE_STATUS',
        'Unsupported EBirr evidence status filter.',
      );
    }
    const tab = query.tab?.toUpperCase();
    const tabWhere: Record<string, unknown> =
      tab === 'AUTO_VERIFIED'
        ? { metadata: { path: [providerId, 'autoVerified'], equals: true } }
        : tab === 'AUTO_REWARDED'
          ? { metadata: { path: [providerId, 'autoRewarded'], equals: true } }
          : tab === 'PENDING'
            ? {
                status: {
                  in: [
                    'PENDING',
                    'PENDING_CUSTOMER_MATCH',
                    'PENDING_CONFIRMATION',
                    'MANUAL_REVIEW',
                    'MISMATCHED',
                  ],
                },
              }
            : tab === 'UNMATCHED'
              ? {
                  matchStatus: 'UNMATCHED',
                  status: { notIn: ['REWARDED', 'IGNORED', 'DUPLICATE', 'FAILED', 'REVERSED'] },
                }
              : tab === 'DUPLICATE'
                ? { status: 'DUPLICATE' }
                : tab === 'FAILED'
                  ? { status: 'FAILED' }
                  : tab === 'NO_REWARD'
                    ? { rewardStatus: 'NO_REWARD' }
                    : tab === 'REWARD_FAILED'
                      ? { rewardStatus: 'REWARD_FAILED' }
                      : tab === 'REVERSED'
                        ? { OR: [{ status: 'REVERSED' }, { rewardStatus: 'REVERSED' }] }
                        : {};
    const rows = await this.prisma.paymentTransaction.findMany({
      where: {
        providerId,
        ...(query.status ? { status: query.status.toUpperCase() as never } : {}),
        ...(evidenceStatus
          ? evidenceStatus === 'PENDING'
            ? { evidenceStatus: { in: ['PENDING', 'PROCESSING'] } }
            : { evidenceStatus: evidenceStatus as never }
          : {}),
        ...(tabWhere as object),
        ...(search
          ? {
              OR: [
                { transactionRef: { contains: search, mode: 'insensitive' as const } },
                { customerName: { contains: search, mode: 'insensitive' as const } },
                { customerPhone: { contains: search, mode: 'insensitive' as const } },
                { business: { name: { contains: search, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
        ...cursorWhere(cursor),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: {
        business: { select: { name: true } },
        customer: { select: { fullName: true, phone: true } },
        _count: { select: { evidence: true } },
      },
    });
    return toPage(rows, limit, (row) => {
      const metadata =
        typeof row.metadata === 'object' && row.metadata !== null && !Array.isArray(row.metadata)
          ? (row.metadata as Record<string, unknown>)
          : {};
      const providerMeta =
        typeof metadata[providerId] === 'object' && metadata[providerId] !== null
          ? (metadata[providerId] as Record<string, unknown>)
          : {};
      return {
        id: row.id,
        businessId: row.businessId,
        businessName: row.business.name,
        transactionRef: row.transactionRef,
        amountEtb: row.amountEtb.toFixed(2),
        transactionAt: row.transactionAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        status: row.status,
        verificationStatus: row.verificationStatus,
        matchStatus: row.matchStatus,
        rewardStatus: row.rewardStatus,
        rewardReason: row.rewardReason,
        evidenceStatus: row.evidenceStatus,
        evidenceCount: row._count.evidence,
        failureReason: row.failureReason,
        coinsAwarded: row.coinsAwarded,
        customerName: row.customer?.fullName ?? row.customerName,
        customerPhone: row.customer?.phone ?? row.customerPhone,
        workflowStage:
          typeof providerMeta.workflowStage === 'string' ? providerMeta.workflowStage : null,
        fsOrderId: row.fsOrderId,
        fsNo: row.fsNo,
        autoVerified: providerMeta.autoVerified === true,
        autoRewarded: providerMeta.autoRewarded === true,
        verificationReason:
          typeof providerMeta.verificationReason === 'string'
            ? providerMeta.verificationReason
            : row.failureReason,
      };
    }) as Page<Record<string, unknown>>;
  }

  async ebirrPaymentDetail(
    paymentId: string,
    providerId: 'ebirr' | 'telebirr' = 'ebirr',
  ): Promise<Record<string, unknown>> {
    const row = await this.prisma.paymentTransaction.findFirst({
      where: { id: paymentId, providerId },
      include: {
        business: { select: { name: true } },
        customer: { select: { fullName: true, phone: true } },
        evidence: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] },
      },
    });
    if (!row) {
      throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', `${providerId} payment not found.`);
    }
    const auditHistory = await this.prisma.auditLog.findMany({
      where: { entity: 'payment', entityId: row.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    const asStrings = (value: unknown): string[] =>
      Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
    return {
      payment: {
        id: row.id,
        businessId: row.businessId,
        businessName: row.business.name,
        transactionRef: row.transactionRef,
        amountEtb: row.amountEtb.toFixed(2),
        transactionAt: row.transactionAt.toISOString(),
        receivedAt: row.receivedAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        status: row.status,
        verificationStatus: row.verificationStatus,
        matchStatus: row.matchStatus,
        rewardStatus: row.rewardStatus,
        rewardReason: row.rewardReason,
        evidenceStatus: row.evidenceStatus,
        coinsAwarded: row.coinsAwarded,
        failureReason: row.failureReason,
        fsOrderId: row.fsOrderId,
        fsNo: row.fsNo,
        workflowStage:
          typeof (row.metadata as Record<string, unknown>)?.ebirr === 'object'
            ? ((row.metadata as Record<string, unknown>).ebirr as Record<string, unknown>)
                ?.workflowStage ?? null
            : typeof (row.metadata as Record<string, unknown>)?.telebirr === 'object'
              ? ((row.metadata as Record<string, unknown>).telebirr as Record<string, unknown>)
                  ?.workflowStage ?? null
              : null,
        ownerEvidenceTrusted:
          typeof ((row.metadata as Record<string, unknown>)?.ownerEvidence as Record<string, unknown>)
            ?.trusted === 'boolean'
            ? ((row.metadata as Record<string, unknown>).ownerEvidence as Record<string, unknown>)
                .trusted
            : null,
        customerEvidenceMatched: row.evidence.some(
          (item) =>
            item.evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' &&
            item.evidenceMatchStatus === 'MATCHED',
        ),
        ownerSms: {
          senderId: row.senderId,
          transactionRef: row.transactionRef,
          amountEtb: row.amountEtb.toFixed(2),
          customerPhone: row.customerPhone,
          customerName: row.customer?.fullName ?? row.customerName,
          receiverName: row.receiverName,
          receiverAccountMasked: row.receiverAccountMasked,
          classification:
            typeof (row.metadata as Record<string, unknown>)?.classification === 'string'
              ? (row.metadata as Record<string, unknown>).classification
              : null,
          parserTemplate:
            typeof (row.metadata as Record<string, unknown>)?.parserTemplate === 'string'
              ? (row.metadata as Record<string, unknown>).parserTemplate
              : null,
          parserConfidence:
            typeof (row.metadata as Record<string, unknown>)?.parserConfidence === 'number'
              ? (row.metadata as Record<string, unknown>).parserConfidence
              : null,
          source: row.source,
        },
      },
      evidence: row.evidence.map((item) => ({
        id: item.id,
        paymentId: item.paymentId,
        businessId: item.businessId,
        evidenceRole: item.evidenceRole,
        evidenceMatchStatus: item.evidenceMatchStatus,
        imageUrl: `/api/v1/admin/payment-evidence/${item.id}/image`,
        imageMimeType: item.imageMimeType,
        imageSize: item.imageSize,
        imageHash: item.imageHash,
        ocrExtractedData: item.ocrExtractedData,
        ocrConfidence: item.ocrConfidence,
        mismatchReasons: asStrings(item.mismatchReasons),
        missingFields: asStrings(item.missingFields),
        comparisonResults: Array.isArray(item.comparisonResults) ? item.comparisonResults : [],
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      })),
      auditHistory: auditHistory.map((entry) => ({
        id: entry.id,
        actorId: entry.actorId,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId,
        metadata: entry.metadata,
        createdAt: entry.createdAt.toISOString(),
      })),
    };
  }
}
