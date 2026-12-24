import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import { AuditService } from '../audit/audit.service.js';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import {
  cursorWhere,
  decodeCursor,
  pageSize,
  toPage,
  type Page,
} from '../common/pagination.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import type { CreateStaffInput, UpdateStaffStatusInput } from './dto/staff.input.js';
import type { CreatedStaffResponse, StaffResponse } from './dto/staff.response.js';

const STAFF_SELECT = {
  id: true,
  businessId: true,
  status: true,
  createdAt: true,
  user: {
    select: { id: true, phone: true, email: true, language: true, status: true },
  },
} as const;

type StaffRow = {
  id: string;
  businessId: string;
  status: 'ACTIVE' | 'SUSPENDED';
  createdAt: Date;
  user: {
    id: string;
    phone: string;
    email: string | null;
    language: 'EN' | 'AM' | 'OM' | 'SO';
    status: 'ACTIVE' | 'SUSPENDED';
  };
};

function toStaffResponse(row: StaffRow): StaffResponse {
  return {
    id: row.id,
    businessId: row.businessId,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    user: row.user,
  };
}

/**
 * Owner-side staff onboarding: one user (role STAFF) + one `staff` row bound
 * to the owner's business. Deactivation flips `staff.status`, which the coin
 * engine's staff binding checks on every earn/redeem.
 */
@Injectable()
export class StaffManagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthUser, businessId: string, cursor?: string, limit?: number): Promise<Page<StaffResponse>> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const take = pageSize(limit);
    const position = cursor ? decodeCursor(cursor) : undefined;

    const rows = await this.prisma.staff.findMany({
      where: { businessId, ...cursorWhere(position) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      select: STAFF_SELECT,
    });

    return toPage(rows as StaffRow[], take, toStaffResponse) as Page<StaffResponse>;
  }

  async create(
    user: AuthUser,
    businessId: string,
    input: CreateStaffInput,
  ): Promise<CreatedStaffResponse> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const taken = await this.prisma.user.findFirst({
      where: { OR: [{ phone: input.phone }, ...(input.email ? [{ email: input.email }] : [])] },
      select: { id: true },
    });
    if (taken) {
      throw apiError(409, 'USER_ALREADY_EXISTS', 'A user with this phone or email already exists.');
    }

    const temporaryPassword = randomBytes(9).toString('base64url');
    const passwordHash = await hash(temporaryPassword);

    const staff = await this.prisma.$transaction(async (tx) => {
      const staffUser = await tx.user.create({
        data: {
          phone: input.phone,
          email: input.email ?? null,
          language: input.language ?? 'EN',
          role: 'STAFF',
          status: 'ACTIVE',
          passwordHash,
        },
      });

      return tx.staff.create({
        data: { userId: staffUser.id, businessId, status: 'ACTIVE' },
        select: STAFF_SELECT,
      });
    });

    this.audit.record({
      actorId: user.sub,
      action: 'staff.created',
      entity: 'staff',
      entityId: staff.id,
      metadata: { businessId, userId: staff.user.id, phone: staff.user.phone },
    });

    return Object.assign(toStaffResponse(staff as StaffRow), { temporaryPassword });
  }

  async setStatus(
    user: AuthUser,
    businessId: string,
    staffId: string,
    input: UpdateStaffStatusInput,
  ): Promise<StaffResponse> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const existing = await this.prisma.staff.findFirst({
      where: { id: staffId, businessId },
      select: { id: true },
    });
    if (!existing) throw apiError(404, 'STAFF_NOT_FOUND', 'Staff member not found for this business.');

    const staff = await this.prisma.staff.update({
      where: { id: staffId },
      data: { status: input.status },
      select: STAFF_SELECT,
    });

    this.audit.record({
      actorId: user.sub,
      action: input.status === 'SUSPENDED' ? 'staff.deactivated' : 'staff.reactivated',
      entity: 'staff',
      entityId: staffId,
      metadata: { businessId, status: input.status },
    });

    return toStaffResponse(staff as StaffRow);
  }

  /** Issues a new temporary password (shown once); staff usually still use OTP. */
  async resetPassword(
    user: AuthUser,
    businessId: string,
    staffId: string,
  ): Promise<{ temporaryPassword: string }> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const staff = await this.prisma.staff.findFirst({
      where: { id: staffId, businessId },
      select: { id: true, userId: true },
    });
    if (!staff) throw apiError(404, 'STAFF_NOT_FOUND', 'Staff member not found for this business.');

    const temporaryPassword = randomBytes(9).toString('base64url');
    await this.prisma.user.update({
      where: { id: staff.userId },
      data: { passwordHash: await hash(temporaryPassword) },
    });

    this.audit.record({
      actorId: user.sub,
      action: 'staff.password_reset',
      entity: 'staff',
      entityId: staffId,
      metadata: { businessId, userId: staff.userId },
    });

    return { temporaryPassword };
  }
}
