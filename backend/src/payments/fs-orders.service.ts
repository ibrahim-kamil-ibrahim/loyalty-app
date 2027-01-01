import { HttpStatus, Injectable } from '@nestjs/common';
import { auditData, AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../common/auth.types.js';
import { apiError } from '../common/api-error.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import type {
  CreateFsOrderInput,
  FsOrderQuery,
  ImportFsOrdersInput,
  UpdateFsOrderInput,
} from './dto/fs-order.dto.js';

const INELIGIBLE_ORDER_STATUSES = new Set(['CANCELLED', 'CANCELED', 'VOID', 'CLOSED', 'INACTIVE']);

export function isFsOrderEligible(order: {
  active: boolean;
  orderStatus: string;
}): boolean {
  return (
    order.active === true &&
    !INELIGIBLE_ORDER_STATUSES.has(order.orderStatus.trim().toUpperCase())
  );
}

function normalizeFsNo(raw: string): { display: string; normalized: string } {
  const display = raw.replace(/\s+/g, ' ').trim();
  if (!display || display.length > 80 || /[\u0000-\u001f\u007f]/.test(display)) {
    throw apiError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'INVALID_FS_NO',
      'Enter a valid FS No (Order ID), up to 80 characters.',
    );
  }
  return { display, normalized: display.toUpperCase() };
}

function normalizeOptionalText(raw: string | undefined, max: number): string | null {
  if (raw == null) return null;
  const value = raw.replace(/\s+/g, ' ').trim();
  if (!value) return null;
  if (value.length > max) {
    throw apiError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'INVALID_FS_ORDER_FIELD',
      `Enter a value up to ${max} characters.`,
    );
  }
  return value;
}

function externalKeyFor(
  businessId: string,
  source: string | null | undefined,
  reference: string | null | undefined,
): string | null {
  const ref = reference?.trim();
  if (!ref) return null;
  const src = (source?.trim() || 'MANUAL').toUpperCase();
  return `${businessId}:${src}:${ref}`.slice(0, 300);
}

@Injectable()
export class FsOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
    private readonly audit: AuditService,
  ) {}

  private toResponse(row: {
    id: string;
    businessId: string;
    fsNo: string;
    customerId: string | null;
    guestName: string | null;
    orderInfo: string | null;
    orderStatus: string;
    active: boolean;
    externalSource: string;
    externalReference: string | null;
    metadata: unknown;
    createdById: string | null;
    updatedById: string | null;
    createdAt: Date;
    updatedAt: Date;
    customer?: { id: string; fullName: string | null; phone: string } | null;
    payment?: {
      id: string;
      status: string;
      verificationStatus: string;
      rewardStatus: string;
      transactionRef: string | null;
      amountEtb: Prisma.Decimal;
      customerId: string | null;
      customerName: string | null;
      customerPhone: string | null;
      createdAt: Date;
    } | null;
  }) {
    return {
      id: row.id,
      businessId: row.businessId,
      fsNo: row.fsNo,
      customerId: row.customerId,
      customerName: row.customer?.fullName ?? null,
      customerPhone: row.customer?.phone ?? null,
      guestName: row.guestName,
      orderInfo: row.orderInfo,
      orderStatus: row.orderStatus,
      active: row.active,
      eligible: isFsOrderEligible(row),
      externalSource: row.externalSource,
      externalReference: row.externalReference,
      metadata: row.metadata,
      createdById: row.createdById,
      updatedById: row.updatedById,
      linkedPayment: row.payment
        ? {
            id: row.payment.id,
            status: row.payment.status,
            verificationStatus: row.payment.verificationStatus,
            rewardStatus: row.payment.rewardStatus,
            transactionRef: row.payment.transactionRef,
            amountEtb: row.payment.amountEtb.toString(),
            customerId: row.payment.customerId,
            customerName: row.payment.customerName,
            customerPhone: row.payment.customerPhone,
            createdAt: row.payment.createdAt.toISOString(),
          }
        : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async assertCustomer(
    businessId: string,
    customerId: string | undefined,
  ): Promise<string | null> {
    if (!customerId) return null;
    const customer = await this.prisma.user.findFirst({
      where: { id: customerId, role: 'CLIENT', status: 'ACTIVE' },
      select: { id: true, wallets: { where: { businessId }, select: { customerId: true } } },
    });
    if (!customer || customer.wallets.length === 0) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'FS_ORDER_CUSTOMER_INVALID',
        'Selected customer is not an active customer of this business.',
      );
    }
    return customer.id;
  }

  async list(actor: AuthUser, businessId: string, query: FsOrderQuery) {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const search = query.search?.trim();
    const limit = query.limit ?? 50;
    const rows = await this.prisma.paymentFsOrder.findMany({
      where: {
        businessId,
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
            createdAt: true,
          },
        },
      },
    });
    return { data: rows.map((row) => this.toResponse(row)) };
  }

  async get(actor: AuthUser, businessId: string, orderId: string) {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const row = await this.prisma.paymentFsOrder.findFirst({
      where: { id: orderId, businessId },
      include: {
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
            createdAt: true,
          },
        },
      },
    });
    if (!row) {
      throw apiError(HttpStatus.NOT_FOUND, 'FS_ORDER_NOT_FOUND', 'FS No record not found.');
    }
    const paymentId = row.payment?.id ?? null;
    const auditRows = await this.prisma.auditLog.findMany({
      where: {
        OR: [
          { entity: 'fs_order', entityId: row.id },
          ...(paymentId ? [{ entity: 'payment', entityId: paymentId }] : []),
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
      select: { id: true, action: true, entity: true, entityId: true, metadata: true, createdAt: true },
    });
    return {
      ...this.toResponse(row),
      audit: auditRows.map((audit) => ({
        id: audit.id,
        action: audit.action,
        entity: audit.entity,
        entityId: audit.entityId,
        metadata: audit.metadata,
        createdAt: audit.createdAt.toISOString(),
      })),
    };
  }

  async create(actor: AuthUser, businessId: string, input: CreateFsOrderInput) {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const { display, normalized } = normalizeFsNo(input.fsNo);
    const customerId = await this.assertCustomer(businessId, input.customerId);
    const externalSource = (input.externalSource?.trim() || 'MANUAL').toUpperCase().slice(0, 60);
    const externalReference = normalizeOptionalText(input.externalReference, 160);
    const externalKey = externalKeyFor(businessId, externalSource, externalReference);
    const existing = await this.prisma.paymentFsOrder.findFirst({
      where: {
        businessId,
        ...(externalKey
          ? { OR: [{ fsNoNormalized: normalized }, { externalKey }] }
          : { fsNoNormalized: normalized }),
      },
      select: { id: true, fsNo: true },
    });
    if (existing) {
      throw apiError(
        HttpStatus.CONFLICT,
        'FS_ORDER_ALREADY_EXISTS',
        'This FS No or external order reference already exists for this business.',
      );
    }
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const row = await tx.paymentFsOrder.create({
          data: {
            businessId,
            fsNo: display,
            fsNoNormalized: normalized,
            customerId,
            guestName: normalizeOptionalText(input.guestName, 160),
            orderInfo: normalizeOptionalText(input.orderInfo, 300),
            orderStatus: (input.orderStatus?.trim() || 'OPEN').toUpperCase().slice(0, 40),
            active: input.active ?? true,
            externalSource,
            externalReference,
            externalKey,
            metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
            createdById: actor.sub,
            updatedById: actor.sub,
          },
          include: {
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
                createdAt: true,
              },
            },
          },
        });
        await tx.auditLog.create({
          data: auditData({
            actorId: actor.sub,
            action: 'fs_order.created',
            entity: 'fs_order',
            entityId: row.id,
            metadata: {
              businessId,
              fsNo: row.fsNo,
              customerId: row.customerId,
              orderStatus: row.orderStatus,
              active: row.active,
              externalSource: row.externalSource,
              externalReference: row.externalReference,
            },
          }),
        });
        return row;
      });
      return this.toResponse(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw apiError(
          HttpStatus.CONFLICT,
          'FS_ORDER_ALREADY_EXISTS',
          'This FS No or external order reference already exists for this business.',
        );
      }
      throw error;
    }
  }

  async update(
    actor: AuthUser,
    businessId: string,
    orderId: string,
    input: UpdateFsOrderInput,
  ) {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const existing = await this.prisma.paymentFsOrder.findFirst({
      where: { id: orderId, businessId },
    });
    if (!existing) {
      throw apiError(HttpStatus.NOT_FOUND, 'FS_ORDER_NOT_FOUND', 'FS No record not found.');
    }
    let fsNo = existing.fsNo;
    let fsNoNormalized = existing.fsNoNormalized;
    if (input.fsNo !== undefined) {
      const normalized = normalizeFsNo(input.fsNo);
      fsNo = normalized.display;
      fsNoNormalized = normalized.normalized;
      if (fsNoNormalized !== existing.fsNoNormalized) {
        const duplicate = await this.prisma.paymentFsOrder.findFirst({
          where: { businessId, fsNoNormalized, id: { not: orderId } },
          select: { id: true },
        });
        if (duplicate) {
          throw apiError(
            HttpStatus.CONFLICT,
            'FS_ORDER_ALREADY_EXISTS',
            'Another FS No record already uses this FS No.',
          );
        }
      }
    }
    const customerId =
      input.customerId !== undefined
        ? await this.assertCustomer(businessId, input.customerId)
        : existing.customerId;
    const linkedPayment = await this.prisma.paymentTransaction.findFirst({
      where: { businessId, fsOrderId: orderId },
      select: { id: true, customerId: true },
    });
    if (linkedPayment) {
      if (fsNoNormalized !== existing.fsNoNormalized) {
        throw apiError(
          HttpStatus.CONFLICT,
          'FS_ORDER_LINKED_IMMUTABLE',
          'This FS No is already linked to a payment and cannot be renamed.',
        );
      }
      if (
        customerId &&
        linkedPayment.customerId &&
        customerId !== linkedPayment.customerId
      ) {
        throw apiError(
          HttpStatus.CONFLICT,
          'FS_ORDER_CUSTOMER_MISMATCH',
          'The FS No is linked to a payment for a different customer.',
        );
      }
    }
    const externalReference =
      input.externalReference !== undefined
        ? normalizeOptionalText(input.externalReference, 160)
        : existing.externalReference;
    const externalKey = externalKeyFor(businessId, existing.externalSource, externalReference);
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const row = await tx.paymentFsOrder.update({
          where: { id: orderId },
          data: {
            fsNo,
            fsNoNormalized,
            customerId,
            ...(input.guestName !== undefined
              ? { guestName: normalizeOptionalText(input.guestName, 160) }
              : {}),
            ...(input.orderInfo !== undefined
              ? { orderInfo: normalizeOptionalText(input.orderInfo, 300) }
              : {}),
            ...(input.orderStatus !== undefined
              ? { orderStatus: input.orderStatus.trim().toUpperCase().slice(0, 40) || 'OPEN' }
              : {}),
            ...(input.active !== undefined ? { active: input.active } : {}),
            ...(input.externalReference !== undefined
              ? { externalReference, externalKey }
              : {}),
            updatedById: actor.sub,
          },
          include: {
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
                createdAt: true,
              },
            },
          },
        });
        await tx.auditLog.create({
          data: auditData({
            actorId: actor.sub,
            action: 'fs_order.updated',
            entity: 'fs_order',
            entityId: row.id,
            metadata: {
              businessId,
              before: {
                fsNo: existing.fsNo,
                guestName: existing.guestName,
                orderStatus: existing.orderStatus,
                active: existing.active,
                customerId: existing.customerId,
              },
              after: {
                fsNo: row.fsNo,
                guestName: row.guestName,
                orderStatus: row.orderStatus,
                active: row.active,
                customerId: row.customerId,
              },
            },
          }),
        });
        return row;
      });
      return this.toResponse(updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw apiError(
          HttpStatus.CONFLICT,
          'FS_ORDER_ALREADY_EXISTS',
          'This FS No or external order reference already exists for this business.',
        );
      }
      throw error;
    }
  }

  async importOrders(actor: AuthUser, businessId: string, input: ImportFsOrdersInput) {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    let created = 0;
    let updated = 0;
    const resultIds: string[] = [];
    for (const item of input.orders) {
      const normalized = normalizeFsNo(item.fsNo);
      const customerId = await this.assertCustomer(businessId, item.customerId);
      const externalSource = (item.externalSource?.trim() || 'MANUAL').toUpperCase().slice(0, 60);
      const externalReference = normalizeOptionalText(item.externalReference, 160);
      const externalKey = externalKeyFor(businessId, externalSource, externalReference);
      try {
        const outcome = await this.prisma.$transaction(async (tx) => {
          const existing =
            (externalKey
              ? await tx.paymentFsOrder.findFirst({
                  where: { businessId, externalKey },
                })
              : null) ??
            (await tx.paymentFsOrder.findFirst({
              where: { businessId, fsNoNormalized: normalized.normalized },
            }));
          if (existing) {
            if (
              normalized.normalized !== existing.fsNoNormalized &&
              (await tx.paymentFsOrder.findFirst({
                where: {
                  businessId,
                  fsNoNormalized: normalized.normalized,
                  id: { not: existing.id },
                },
                select: { id: true },
              }))
            ) {
              throw apiError(
                HttpStatus.CONFLICT,
                'FS_ORDER_ALREADY_EXISTS',
                'Another FS No record already uses this FS No.',
              );
            }
            const row = await tx.paymentFsOrder.update({
              where: { id: existing.id },
              data: {
                fsNo: normalized.display,
                fsNoNormalized: normalized.normalized,
                customerId: customerId ?? existing.customerId,
                ...(item.guestName !== undefined
                  ? { guestName: normalizeOptionalText(item.guestName, 160) }
                  : {}),
                ...(item.orderInfo !== undefined
                  ? { orderInfo: normalizeOptionalText(item.orderInfo, 300) }
                  : {}),
                ...(item.orderStatus !== undefined
                  ? { orderStatus: item.orderStatus.trim().toUpperCase().slice(0, 40) || 'OPEN' }
                  : {}),
                ...(item.active !== undefined ? { active: item.active } : {}),
                externalSource,
                externalReference: externalReference ?? existing.externalReference,
                externalKey: externalKey ?? existing.externalKey,
                ...(item.metadata !== undefined
                  ? { metadata: item.metadata as Prisma.InputJsonValue }
                  : {}),
                updatedById: actor.sub,
              },
            });
            await tx.auditLog.create({
              data: auditData({
                actorId: actor.sub,
                action: 'fs_order.imported_updated',
                entity: 'fs_order',
                entityId: row.id,
                metadata: {
                  businessId,
                  fsNo: row.fsNo,
                  externalSource: row.externalSource,
                  externalReference: row.externalReference,
                },
              }),
            });
            return { row, created: false };
          }
          const row = await tx.paymentFsOrder.create({
            data: {
              businessId,
              fsNo: normalized.display,
              fsNoNormalized: normalized.normalized,
              customerId,
              guestName: normalizeOptionalText(item.guestName, 160),
              orderInfo: normalizeOptionalText(item.orderInfo, 300),
              orderStatus: (item.orderStatus?.trim() || 'OPEN').toUpperCase().slice(0, 40),
              active: item.active ?? true,
              externalSource,
              externalReference,
              externalKey,
              metadata: (item.metadata ?? {}) as Prisma.InputJsonValue,
              createdById: actor.sub,
              updatedById: actor.sub,
            },
          });
          await tx.auditLog.create({
            data: auditData({
              actorId: actor.sub,
              action: 'fs_order.imported_created',
              entity: 'fs_order',
              entityId: row.id,
              metadata: {
                businessId,
                fsNo: row.fsNo,
                externalSource: row.externalSource,
                externalReference: row.externalReference,
              },
            }),
          });
          return { row, created: true };
        });
        if (outcome.created) created += 1;
        else updated += 1;
        resultIds.push(outcome.row.id);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw apiError(
            HttpStatus.CONFLICT,
            'FS_ORDER_ALREADY_EXISTS',
            'This FS No or external order reference already exists for this business.',
          );
        }
        throw error;
      }
    }
    return { created, updated, total: resultIds.length };
  }
}
