import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../common/auth.types.js';
import { Role } from '../generated/prisma/client.js';
import { BusinessesService } from './businesses.service.js';

const adminActor: AuthUser = { sub: 'admin-1', role: Role.SUPER_ADMIN };

describe('BusinessesService.adminRemove', () => {
  it('deletes redemptions, transactions, and the business in one transaction', async () => {
    const tx = {
      redemption: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
      transaction: { deleteMany: vi.fn().mockResolvedValue({ count: 5 }) },
      business: { delete: vi.fn().mockResolvedValue({ id: 'biz-1' }) },
    };
    const prisma = {
      business: {
        findUnique: vi.fn().mockResolvedValue({ id: 'biz-1', name: 'IKI SUPAER MARKET' }),
      },
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    };
    const tenancy = { assertBusinessAccess: vi.fn() };
    const audit = { record: vi.fn() };

    const service = new BusinessesService(prisma as never, tenancy as never, audit as never);

    await service.adminRemove(adminActor, 'biz-1');

    expect(tx.redemption.deleteMany).toHaveBeenCalledWith({ where: { businessId: 'biz-1' } });
    expect(tx.transaction.deleteMany).toHaveBeenCalledWith({ where: { businessId: 'biz-1' } });
    expect(tx.business.delete).toHaveBeenCalledWith({ where: { id: 'biz-1' } });
    expect(audit.record).toHaveBeenCalledWith({
      actorId: 'admin-1',
      action: 'business.deleted',
      entity: 'business',
      entityId: 'biz-1',
      metadata: {
        name: 'IKI SUPAER MARKET',
        deletedTransactions: 5,
        deletedRedemptions: 2,
      },
    });
  });

  it('throws 404 when the business does not exist', async () => {
    const prisma = {
      business: { findUnique: vi.fn().mockResolvedValue(null) },
      $transaction: vi.fn(),
    };
    const service = new BusinessesService(
      prisma as never,
      { assertBusinessAccess: vi.fn() } as never,
      { record: vi.fn() } as never,
    );

    await expect(service.adminRemove(adminActor, 'missing')).rejects.toMatchObject({
      status: 404,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
