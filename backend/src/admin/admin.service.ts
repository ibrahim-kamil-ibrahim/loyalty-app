import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../common/auth.types.js';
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
} from './dto/admin.input.js';
import type {
  AdminCustomerResponse,
  AdminStatsResponse,
  AuditLogResponse,
  BroadcastResponse,
} from './dto/admin.response.js';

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
        role: 'CLIENT',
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
      language: user.language,
      status: user.status,
      createdAt: user.createdAt.toISOString(),
      wallets: byCustomer.get(user.id)?._count._all ?? 0,
      totalCoins: byCustomer.get(user.id)?._sum.balance ?? 0,
    })) as Page<AdminCustomerResponse>;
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
