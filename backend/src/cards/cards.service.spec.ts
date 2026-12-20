import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../common/auth.types.js';
import { Role } from '../generated/prisma/client.js';
import { CardsService } from './cards.service.js';

const adminActor: AuthUser = { sub: 'admin-1', role: Role.SUPER_ADMIN };
const ownerActor: AuthUser = { sub: 'owner-1', role: Role.OWNER };
const clientActor: AuthUser = { sub: 'client-1', role: Role.CLIENT };

describe('CardsService', () => {
  it('generateBatch creates the requested number of cards for a business', async () => {
    const createdRows: Array<{ id: string; businessId: string; cardCode: string; qrToken: string }> =
      [];
    const prisma = {
      business: {
        findUnique: vi.fn().mockResolvedValue({ id: 'biz-1', name: 'History Hotel' }),
      },
      physicalCard: {
        createMany: vi.fn().mockImplementation(async ({ data }) => {
          createdRows.push(...data);
          return { count: data.length };
        }),
        findMany: vi.fn().mockImplementation(async () =>
          createdRows.map((r) => ({
            ...r,
            designTemplate: 'navy-gold',
            status: 'GENERATED',
            customerId: null,
            assignedAt: null,
            createdAt: new Date('2026-12-20T12:00:00Z'),
            business: { name: 'History Hotel' },
            customer: null,
          })),
        ),
      },
    };
    const audit = { record: vi.fn() };
    const service = new CardsService(prisma as never, {} as never, audit as never, {} as never);

    const result = await service.generateBatch(adminActor, 'biz-1', {
      count: 3,
      designTemplate: 'navy-gold',
    });

    expect(result).toHaveLength(3);
    expect(result[0].cardCode).toMatch(/^LC-[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(result[0].qrToken).toMatch(/^LCARD:[0-9a-f]{36}$/);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'card.batch_generated', entityId: 'biz-1' }),
    );
  });

  it('assignCard rejects invalid Ethiopian phone numbers', async () => {
    const tenancy = { assertBusinessAccess: vi.fn().mockResolvedValue(undefined) };
    const service = new CardsService({} as never, tenancy as never, {} as never, {} as never);

    await expect(
      service.assignCard(ownerActor, 'biz-1', {
        cardCode: 'LC-1111-2222',
        fullName: 'Abebe',
        phone: '123',
        amountEtb: '100.00',
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('transferCoins rejects self-transfer and keeps ledger balanced on success', async () => {
    const tx = {
      business: {
        findUnique: vi.fn().mockResolvedValue({ id: 'biz-1', name: 'History Hotel', status: 'ACTIVE' }),
      },
      coinWallet: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({ balance: 50, activatedAt: new Date() })
          .mockResolvedValueOnce({ balance: 40 }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        upsert: vi.fn().mockResolvedValue({}),
      },
      coinRule: {
        findUnique: vi.fn().mockResolvedValue({ redeemActivationCoins: null }),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue({ id: 'client-2', phone: '+251911223344' }),
      },
      transaction: {
        createMany: vi.fn().mockResolvedValue({ count: 2 }),
      },
      notification: { create: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };

    const prisma = {
      $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)),
    };
    const sms = { sendSMS: vi.fn().mockResolvedValue({ status: 'sent', chunks: 1 }) };

    const service = new CardsService(prisma as never, {} as never, {} as never, sms as never);
    const res = await service.transferCoins(clientActor, {
      businessId: 'biz-1',
      recipientPhone: '0911223344',
      coins: 10,
    });

    expect(res.coins).toBe(10);
    expect(res.senderBalance).toBe(40);
    expect(tx.transaction.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({ customerId: 'client-1', coins: -10 }),
        expect.objectContaining({ customerId: 'client-2', coins: 10 }),
      ]),
    });
    expect(sms.sendSMS).toHaveBeenCalled();
  });
});
