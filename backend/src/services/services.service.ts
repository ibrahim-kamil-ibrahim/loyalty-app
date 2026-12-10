import { Injectable } from '@nestjs/common';
import { unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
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
import { UPLOADS_DIR } from '../uploads.js';
import type { CreateServiceInput, UpdateServiceInput } from './dto/service.input.js';
import type { ServiceQuery } from './dto/service.response.js';
import { toServiceResponse, type ServiceResponse } from './dto/service.response.js';

@Injectable()
export class ServicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthUser, businessId: string, query: ServiceQuery): Promise<Page<ServiceResponse>> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const limit = pageSize(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;

    const rows = await this.prisma.service.findMany({
      where: {
        businessId,
        ...(query.status ? { status: query.status } : {}),
        ...(query.search ? { name: { contains: query.search, mode: 'insensitive' } } : {}),
        ...cursorWhere(cursor),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    return toPage(rows, limit, toServiceResponse) as Page<ServiceResponse>;
  }

  async create(
    user: AuthUser,
    businessId: string,
    input: CreateServiceInput,
  ): Promise<ServiceResponse> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const service = await this.prisma.service.create({
      data: {
        businessId,
        name: input.name,
        description: input.description ?? null,
        priceCoins: input.priceCoins,
        stock: input.stock ?? null,
        imageUrl: input.imageUrl ?? null,
        ...(input.status ? { status: input.status } : {}),
      },
    });

    this.audit.record({
      actorId: user.sub,
      action: 'service.created',
      entity: 'service',
      entityId: service.id,
      metadata: { businessId, name: service.name, priceCoins: service.priceCoins },
    });

    return toServiceResponse(service);
  }

  async update(
    user: AuthUser,
    businessId: string,
    serviceId: string,
    input: UpdateServiceInput,
  ): Promise<ServiceResponse> {
    await this.tenancy.assertBusinessAccess(user, businessId);
    await this.requireService(businessId, serviceId);

    const service = await this.prisma.service.update({ where: { id: serviceId }, data: input });

    this.audit.record({
      actorId: user.sub,
      action: 'service.updated',
      entity: 'service',
      entityId: serviceId,
      metadata: { businessId, fields: Object.keys(input) },
    });

    return toServiceResponse(service);
  }

  async remove(user: AuthUser, businessId: string, serviceId: string): Promise<void> {
    await this.tenancy.assertBusinessAccess(user, businessId);
    await this.requireService(businessId, serviceId);

    // Redemptions reference services (Restrict): deactivate instead of deleting
    // once the service has history.
    const used = await this.prisma.redemption.count({ where: { serviceId } });
    if (used > 0) {
      throw apiError(
        409,
        'SERVICE_IN_USE',
        'This service has redemptions; set its status to INACTIVE instead of deleting it.',
      );
    }

    await this.prisma.service.delete({ where: { id: serviceId } });

    this.audit.record({
      actorId: user.sub,
      action: 'service.deleted',
      entity: 'service',
      entityId: serviceId,
      metadata: { businessId },
    });
  }

  async setImage(
    user: AuthUser,
    businessId: string,
    serviceId: string,
    imageUrl: string,
  ): Promise<ServiceResponse> {
    await this.tenancy.assertBusinessAccess(user, businessId);
    const existing = await this.requireService(businessId, serviceId);

    const service = await this.prisma.service.update({
      where: { id: serviceId },
      data: { imageUrl },
    });

    // Best-effort cleanup of the previous locally-stored image.
    if (existing.imageUrl?.startsWith('/uploads/')) {
      await unlink(join(UPLOADS_DIR, basename(existing.imageUrl))).catch(() => undefined);
    }

    this.audit.record({
      actorId: user.sub,
      action: 'service.image_uploaded',
      entity: 'service',
      entityId: serviceId,
      metadata: { businessId, imageUrl },
    });

    return toServiceResponse(service);
  }

  private async requireService(
    businessId: string,
    serviceId: string,
  ): Promise<{ imageUrl: string | null }> {
    const service = await this.prisma.service.findFirst({
      where: { id: serviceId, businessId },
      select: { id: true, imageUrl: true },
    });
    if (!service) throw apiError(404, 'SERVICE_NOT_FOUND', 'Service not found for this business.');
    return service;
  }
}
