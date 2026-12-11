import { Injectable } from '@nestjs/common';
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
   * Creates an OWNER account (web portal sign-in with email + password).
   *
   * When the admin does not supply a password one is generated and returned
   * **once** so it can be handed to the owner; only its hash is stored. The
   * admin can set a new password later with `updateOwner`.
   */
  async registerOwner(
    admin: AuthUser,
    input: RegisterOwnerInput,
  ): Promise<OwnerCreatedResponse> {
    const generated = input.password ? null : randomBytes(9).toString('base64url');

    try {
      const user = await this.prisma.user.create({
        data: {
          phone: input.phone,
          email: input.email,
          fullName: input.fullName,
          role: 'OWNER',
          status: 'ACTIVE',
          passwordHash: await hash(input.password ?? generated!),
        },
      });

      this.audit.record({
        actorId: admin.sub,
        action: 'user.owner_created',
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
  async updateOwner(
    admin: AuthUser,
    ownerId: string,
    input: UpdateOwnerInput,
  ): Promise<UserResponse> {
    await this.assertOwner(ownerId);

    try {
      const user = await this.prisma.user.update({
        where: { id: ownerId },
        data: {
          ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.email !== undefined ? { email: input.email } : {}),
          ...(input.password !== undefined ? { passwordHash: await hash(input.password) } : {}),
        },
      });

      this.audit.record({
        actorId: admin.sub,
        action: 'user.owner_updated',
        entity: 'user',
        entityId: ownerId,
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
  async removeOwner(admin: AuthUser, ownerId: string): Promise<void> {
    await this.assertOwner(ownerId);

    const owned = await this.prisma.business.count({ where: { ownerId } });
    if (owned > 0) {
      throw apiError(
        409,
        'TRANSFER_BUSINESS_FIRST',
        'This owner still owns a business. Delete or transfer it first.',
      );
    }

    try {
      await this.prisma.user.delete({ where: { id: ownerId } });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw apiError(
          409,
          'OWNER_HAS_HISTORY',
          'This owner has linked records and cannot be deleted. Suspend them instead.',
        );
      }
      throw error;
    }

    this.audit.record({
      actorId: admin.sub,
      action: 'user.owner_deleted',
      entity: 'user',
      entityId: ownerId,
      metadata: {},
    });
  }

  /** Generates a new password for an OWNER and returns it once. */
  async resetOwnerPassword(
    admin: AuthUser,
    ownerId: string,
  ): Promise<{ temporaryPassword: string }> {
    await this.assertOwner(ownerId);

    const temporaryPassword = randomBytes(9).toString('base64url');
    await this.prisma.user.update({
      where: { id: ownerId },
      data: { passwordHash: await hash(temporaryPassword) },
    });

    this.audit.record({
      actorId: admin.sub,
      action: 'user.owner_password_reset',
      entity: 'user',
      entityId: ownerId,
      metadata: {},
    });

    return { temporaryPassword };
  }

  private async assertOwner(ownerId: string): Promise<void> {
    const target = await this.prisma.user.findUnique({
      where: { id: ownerId },
      select: { role: true, status: true },
    });
    if (!target || target.role !== 'OWNER' || target.status === 'DELETED') {
      throw apiError(404, 'OWNER_NOT_FOUND', 'Owner not found.');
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
}
