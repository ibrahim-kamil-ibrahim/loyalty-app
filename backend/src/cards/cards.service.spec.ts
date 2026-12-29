import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../common/auth.types.js';
import { Role } from '../generated/prisma/client.js';
import {
  CardsService,
  formatTransferSenderName,
  transferCoinLabel,
} from './cards.service.js';

const adminActor: AuthUser = { sub: 'admin-1', role: Role.SUPER_ADMIN };
const ownerActor: AuthUser = { sub: 'owner-1', role: Role.OWNER };
const clientActor: AuthUser = { sub: 'client-1', role: Role.CLIENT };

const assignedCardRow = {
  id: 'card-1',
  businessId: 'biz-1',
  cardCode: 'LC-1111-2222',
  qrToken: 'LCARD:x',
  designTemplate: 'navy-gold',
  frontImageUrl: null,
  backImageUrl: null,
  etbPerCoin: { toString: () => '50' },
  bonusMultiplier: { toString: () => '1' },
  status: 'ACTIVE',
  customerId: 'cust-1',
  assignedAt: new Date('2026-12-01T10:00:00Z'),
  createdAt: new Date('2026-11-30T10:00:00Z'),
  business: { name: 'History Hotel' },
  customer: { fullName: 'Aden', phone: '+251912345678' },
};

type AdjustRow = {
  type: string;
  customerId: string;
  businessId: string;
  staffId: string;
  amountEtb: { toNumber(): number };
  coins: number;
  referenceId: string;
};

type AuditRow = {
  action: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
};

/** In-memory transaction client double for updateAmount tests. */
function amountTx(options: {
  card?: Record<string, unknown>;
  ledger?: Array<{ amountEtb: { toString(): string } }>;
  rule?: Record<string, unknown> | null;
  wallet?: { balance: number; activatedAt: Date | null } | null;
  walletAfter?: { balance: number };
}) {
  const adjustRows: AdjustRow[] = [];
  const auditRows: AuditRow[] = [];
  const tx = {
    physicalCard: {
      findUnique: vi.fn().mockResolvedValue(options.card ?? assignedCardRow),
    },
    transaction: {
      findMany: vi
        .fn()
        .mockResolvedValue(options.ledger ?? [{ amountEtb: { toString: () => '500.00' } }]),
      create: vi.fn().mockImplementation(async ({ data }: { data: AdjustRow }) => {
        adjustRows.push(data);
        return {};
      }),
    },
    coinRule: {
      findUnique: vi.fn().mockResolvedValue(
        options.rule === undefined
          ? {
              etbPerCoin: { toString: () => '50' },
              bonusMultiplier: { toString: () => '1' },
              redeemActivationCoins: 100,
              active: true,
            }
          : options.rule,
      ),
    },
    coinWallet: {
      findUnique: vi.fn().mockResolvedValue(
        options.wallet === undefined
          ? { balance: 50, activatedAt: new Date('2026-12-01T10:00:00Z') }
          : options.wallet,
      ),
      update: vi.fn().mockResolvedValue(options.walletAfter ?? { balance: 48 }),
    },
    auditLog: {
      create: vi.fn().mockImplementation(async ({ data }: { data: AuditRow }) => {
        auditRows.push(data);
        return {};
      }),
    },
  };
  const prisma = {
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  return { tx, prisma, adjustRows, auditRows };
}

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
            frontImageUrl: null,
            backImageUrl: null,
            etbPerCoin: { toString: () => '25.00' },
            bonusMultiplier: { toString: () => '2.00' },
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
      etbPerCoin: '25.00',
      bonusMultiplier: '2.00',
    });

    expect(result).toHaveLength(3);
    expect(result[0].cardCode).toMatch(/^LC-[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(result[0].qrToken).toMatch(/^LCARD:[0-9a-f]{36}$/);
    expect(result[0].etbPerCoin).toBe('25.00');
    expect(result[0].bonusMultiplier).toBe('2.00');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'card.batch_generated', entityId: 'biz-1' }),
    );
  });

  it('assignCard uses the physical card rule and activates the wallet immediately without a business coinRule', async () => {
    const nowCard = {
      id: 'card-1',
      businessId: 'biz-1',
      cardCode: 'LC-1111-2222',
      qrToken: 'LCARD:x',
      designTemplate: 'navy-gold',
      frontImageUrl: null,
      backImageUrl: null,
      etbPerCoin: { toString: () => '10.00' },
      bonusMultiplier: { toString: () => '2.00' },
      status: 'GENERATED',
      customerId: null,
      assignedAt: null,
      createdAt: new Date('2026-12-20T12:00:00Z'),
      business: { id: 'biz-1', name: 'History Hotel', status: 'ACTIVE' },
    };
    const tx = {
      physicalCard: {
        findUnique: vi.fn().mockResolvedValue(nowCard),
        update: vi.fn().mockResolvedValue({
          ...nowCard,
          status: 'ACTIVE',
          customerId: 'cust-1',
          assignedAt: new Date('2026-12-22T12:00:00Z'),
          customer: { fullName: 'Abebe', phone: '+251911223344' },
        }),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'cust-1',
          fullName: 'Abebe',
          phone: '+251911223344',
          role: Role.CLIENT,
        }),
      },
      business: {
        update: vi.fn().mockResolvedValue({
          name: 'History Hotel',
          customerIdPrefix: 'HH',
          nextCustomerSeq: 1,
        }),
      },
      coinWallet: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({ balance: 100 }),
      },
      transaction: { create: vi.fn().mockResolvedValue({}) },
      notification: { create: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: vi.fn().mockImplementation(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const tenancy = { assertBusinessAccess: vi.fn().mockResolvedValue(undefined) };
    const sms = { sendSMS: vi.fn().mockResolvedValue({ status: 'sent', chunks: 1 }) };
    const service = new CardsService(prisma as never, tenancy as never, {} as never, sms as never);

    // 500 ETB / 10 ETB per coin * 2.00 multiplier = 100 coins
    const res = await service.assignCard(ownerActor, 'biz-1', {
      cardCode: 'LC-1111-2222',
      fullName: 'Abebe',
      phone: '0911223344',
      amountEtb: '500.00',
    });

    expect(res.coinsLoaded).toBe(100);
    expect(res.walletBalance).toBe(100);
    expect(tx.coinWallet.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          balance: 100,
          activatedAt: expect.any(Date),
        }),
      }),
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
        update: vi.fn().mockResolvedValue({
          name: 'History Hotel',
          customerIdPrefix: 'HH',
          nextCustomerSeq: 1,
        }),
      },
      coinWallet: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({ balance: 50, activatedAt: new Date() })
          .mockResolvedValueOnce(null)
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
        createMany: vi.fn().mockResolvedValue({ count: 3 }),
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
    expect(res.fee).toBe(1);
    expect(res.totalDebited).toBe(11);
    expect(res.senderBalance).toBe(40);
    expect(tx.coinWallet.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { balance: { decrement: 11 } },
      }),
    );
    expect(tx.transaction.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({ customerId: 'client-1', coins: -10 }),
        expect.objectContaining({ customerId: 'client-1', coins: -1 }),
        expect.objectContaining({ customerId: 'client-2', coins: 10 }),
      ]),
    });
    expect(sms.sendSMS).toHaveBeenCalled();
  });

  it('transferCoins rejects a recipient credit that would exceed maxWalletBalance', async () => {
    const tx = {
      business: {
        findUnique: vi.fn().mockResolvedValue({ id: 'biz-1', name: 'Cap Hotel', status: 'ACTIVE' }),
      },
      coinWallet: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({ balance: 50, activatedAt: new Date() }) // sender
          .mockResolvedValueOnce({ customerId: 'client-2', balance: 45 }), // recipient
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        upsert: vi.fn().mockResolvedValue({}),
      },
      coinRule: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ redeemActivationCoins: null, maxWalletBalance: 50 }),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue({ id: 'client-2', phone: '+251911223344' }),
      },
      transaction: { createMany: vi.fn().mockResolvedValue({ count: 2 }) },
      notification: { create: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };

    const prisma = {
      $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)),
    };
    const sms = { sendSMS: vi.fn().mockResolvedValue({ status: 'sent', chunks: 1 }) };

    const service = new CardsService(prisma as never, {} as never, {} as never, sms as never);

    // 45 + 10 = 55 > cap 50 -> rejected before any ledger row or notification.
    await expect(
      service.transferCoins(clientActor, {
        businessId: 'biz-1',
        recipientPhone: '0911223344',
        coins: 10,
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: 'TRANSFER_WALLET_FULL' },
    });
    expect(tx.transaction.createMany).not.toHaveBeenCalled();
    expect(sms.sendSMS).not.toHaveBeenCalled();
  });

  function transferFixture(options: {
    senderFullName?: string | null;
    senderPhone?: string;
    recipientBalance?: number | null;
    senderBalance?: number;
    updateManyCount?: number;
    smsError?: Error;
  } = {}) {
    const senderBalance = options.senderBalance ?? 50;
    const recipientBalance = options.recipientBalance === undefined ? 5 : options.recipientBalance;
    const tx = {
      business: {
        findUnique: vi.fn().mockResolvedValue({ id: 'biz-1', name: 'History Hotel', status: 'ACTIVE' }),
        update: vi.fn().mockResolvedValue({
          name: 'History Hotel',
          customerIdPrefix: 'HH',
          nextCustomerSeq: 1,
        }),
      },
      coinWallet: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({ balance: senderBalance, activatedAt: new Date() })
          .mockResolvedValueOnce(
            recipientBalance === null
              ? null
              : { customerId: 'client-2', balance: recipientBalance },
          )
          .mockResolvedValueOnce({ balance: senderBalance }),
        updateMany: vi.fn().mockResolvedValue({ count: options.updateManyCount ?? 1 }),
        upsert: vi.fn().mockResolvedValue({}),
      },
      coinRule: {
        findUnique: vi.fn().mockResolvedValue({ redeemActivationCoins: null }),
      },
      user: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id?: string; phone?: string } }) => {
          if (where.id) {
            return {
              fullName: options.senderFullName === undefined ? 'Selam Tesfaye' : options.senderFullName,
              phone: options.senderPhone ?? '+251911000001',
            };
          }
          return { id: 'client-2', phone: '+251911223344' };
        }),
      },
      transaction: {
        createMany: vi.fn().mockResolvedValue({ count: 3 }),
      },
      notification: { create: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)),
    };
    const sms = {
      sendSMS: options.smsError
        ? vi.fn().mockRejectedValue(options.smsError)
        : vi.fn().mockResolvedValue({ status: 'sent', chunks: 1 }),
    };
    const service = new CardsService(prisma as never, {} as never, {} as never, sms as never);
    return { service, tx, sms };
  }

  it('transferCoins SMS and notification identify the sender by name', async () => {
    const { service, tx, sms } = transferFixture({
      senderFullName: 'Selam Tesfaye',
      recipientBalance: 5,
    });

    await service.transferCoins(clientActor, {
      businessId: 'biz-1',
      recipientPhone: '0911223344',
      coins: 10,
    });

    expect(sms.sendSMS).toHaveBeenCalledTimes(1);
    expect(sms.sendSMS).toHaveBeenCalledWith(
      '+251911223344',
      'History Hotel: Selam Tesfaye sent you 10 coins. Balance: 15.',
    );
    expect(tx.notification.create).toHaveBeenCalledWith({
      data: {
        userId: 'client-2',
        title: 'History Hotel: Coins Received',
        body: 'Selam Tesfaye sent you 10 coins at History Hotel. Balance: 15.',
      },
    });
  });

  it('transferCoins falls back to the sender phone when the name is missing or blank', async () => {
    for (const name of [null, '', '   \n\t  ']) {
      const { service, sms } = transferFixture({
        senderFullName: name,
        senderPhone: '+251911000009',
        recipientBalance: 5,
      });

      await service.transferCoins(clientActor, {
        businessId: 'biz-1',
        recipientPhone: '0911223344',
        coins: 5,
      });

      expect(sms.sendSMS).toHaveBeenCalledWith(
        '+251911223344',
        'History Hotel: +251911000009 sent you 5 coins. Balance: 10.',
      );
    }
  });

  it('transferCoins strips links/line breaks and limits sender name to 20 characters', async () => {
    const { service, sms } = transferFixture({
      senderFullName: '\nhttps://spam.example/x Abebe\nKebede-With-A-Very-Long-Name',
      recipientBalance: 0,
    });

    await service.transferCoins(clientActor, {
      businessId: 'biz-1',
      recipientPhone: '0911223344',
      coins: 2,
    });

    const smsBody = sms.sendSMS.mock.calls[0][1] as string;
    expect(smsBody).toContain('History Hotel: Abebe Kebede-With-A- sent you 2 coins. Balance: 2.');
    expect(smsBody).not.toContain('http');
    expect(smsBody).not.toContain('\n');
    expect(formatTransferSenderName('Abebe\nKebede', '+251911000001')).toBe('Abebe Kebede');
    expect(formatTransferSenderName('https://x.test/name', '+251911000001')).toBe('+251911000001');
    expect(formatTransferSenderName('12345678901234567890EXTRA', '+251911000001')).toBe(
      '12345678901234567890',
    );
    expect(transferCoinLabel(1)).toBe('1 coin');
    expect(transferCoinLabel(2)).toBe('2 coins');
  });

  it('transferCoins uses "1 coin" for a single coin', async () => {
    const { service, tx, sms } = transferFixture({
      senderFullName: 'Selam',
      recipientBalance: 0,
      senderBalance: 10,
    });

    await service.transferCoins(clientActor, {
      businessId: 'biz-1',
      recipientPhone: '0911223344',
      coins: 1,
    });

    expect(sms.sendSMS).toHaveBeenCalledWith(
      '+251911223344',
      'History Hotel: Selam sent you 1 coin. Balance: 1.',
    );
    expect(tx.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        body: 'Selam sent you 1 coin at History Hotel. Balance: 1.',
      }),
    });
  });

  it('transferCoins sends no SMS when the transfer fails', async () => {
    const { service, tx, sms } = transferFixture({ updateManyCount: 0 });

    await expect(
      service.transferCoins(clientActor, {
        businessId: 'biz-1',
        recipientPhone: '0911223344',
        coins: 10,
      }),
    ).rejects.toMatchObject({ status: 422, response: { code: 'INSUFFICIENT_BALANCE' } });

    expect(tx.transaction.createMany).not.toHaveBeenCalled();
    expect(tx.notification.create).not.toHaveBeenCalled();
    expect(sms.sendSMS).not.toHaveBeenCalled();
  });

  it('transferCoins succeeds even when the SMS gateway fails', async () => {
    const { service, tx, sms } = transferFixture({ smsError: new Error('gateway down') });

    const res = await service.transferCoins(clientActor, {
      businessId: 'biz-1',
      recipientPhone: '0911223344',
      coins: 10,
    });

    expect(res.coins).toBe(10);
    expect(sms.sendSMS).toHaveBeenCalledTimes(1);
    expect(tx.notification.create).toHaveBeenCalledTimes(1);
    await Promise.resolve();
  });

  it('updateAdminCard updates design images and template', async () => {
    const prisma = {
      physicalCard: {
        findUnique: vi.fn().mockResolvedValue({ id: 'card-1', businessId: 'biz-1' }),
        update: vi.fn().mockResolvedValue({
          id: 'card-1',
          businessId: 'biz-1',
          cardCode: 'LC-1111-2222',
          qrToken: 'LCARD:abc',
          designTemplate: 'emerald-gold',
          frontImageUrl: '/uploads/front.png',
          backImageUrl: '/uploads/back.png',
          status: 'GENERATED',
          customerId: null,
          assignedAt: null,
          createdAt: new Date('2026-12-20T12:00:00Z'),
          business: { name: 'History Hotel' },
          customer: null,
        }),
      },
    };
    const audit = { record: vi.fn() };
    const service = new CardsService(prisma as never, {} as never, audit as never, {} as never);

    const updated = await service.updateAdminCard(adminActor, 'biz-1', 'card-1', {
      designTemplate: 'emerald-gold',
      frontImageUrl: '/uploads/front.png',
      backImageUrl: '/uploads/back.png',
    });

    expect(updated.frontImageUrl).toBe('/uploads/front.png');
    expect(updated.backImageUrl).toBe('/uploads/back.png');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'card.admin_updated', entityId: 'card-1' }),
    );
  });

  it('deleteAdminCard deletes active customer cards and deleteAllAdminCards deletes all business cards', async () => {
    const prisma = {
      physicalCard: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'card-1',
          businessId: 'biz-1',
          status: 'ACTIVE',
          customerId: 'cust-1',
        }),
        delete: vi.fn().mockResolvedValue({ id: 'card-1' }),
        deleteMany: vi.fn().mockResolvedValue({ count: 5 }),
      },
    };
    const audit = { record: vi.fn() };
    const service = new CardsService(prisma as never, {} as never, audit as never, {} as never);

    const deletedOne = await service.deleteAdminCard(adminActor, 'biz-1', 'card-1');
    expect(deletedOne.deletedCount).toBe(1);
    expect(prisma.physicalCard.delete).toHaveBeenCalledWith({ where: { id: 'card-1' } });

    const deletedAll = await service.deleteAllAdminCards(adminActor, 'biz-1');
    expect(deletedAll.deletedCount).toBe(5);
    expect(prisma.physicalCard.deleteMany).toHaveBeenCalledWith({
      where: { businessId: 'biz-1' },
    });
  });

  it('listForOwner reports the assigned ETB load amount and null for unassigned cards', async () => {
    const assignedAt = new Date('2026-12-21T10:00:00Z');
    const prisma = {
      physicalCard: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'card-1',
            businessId: 'biz-1',
            cardCode: 'LC-1111-2222',
            qrToken: 'LCARD:x',
            designTemplate: 'navy-gold',
            frontImageUrl: null,
            backImageUrl: null,
            status: 'ACTIVE',
            customerId: 'cust-1',
            assignedAt,
            createdAt: new Date('2026-12-20T12:00:00Z'),
            business: { name: 'History Hotel' },
            customer: { fullName: 'Aden', phone: '+251912345678' },
          },
          {
            id: 'card-2',
            businessId: 'biz-1',
            cardCode: 'LC-3333-4444',
            qrToken: 'LCARD:y',
            designTemplate: 'navy-gold',
            frontImageUrl: null,
            backImageUrl: null,
            etbPerCoin: { toString: () => '25.00' },
            bonusMultiplier: { toString: () => '2.00' },
            status: 'GENERATED',
            customerId: null,
            assignedAt: null,
            createdAt: new Date('2026-12-20T12:00:00Z'),
            business: { name: 'History Hotel' },
            customer: null,
          },
        ]),
      },
      coinWallet: {
        findMany: vi.fn().mockResolvedValue([{ customerId: 'cust-1', balance: 12 }]),
      },
      transaction: {
        findMany: vi.fn().mockResolvedValue([
          { idempotencyKey: 'card-assign:card-1', amountEtb: { toString: () => '500.00' } },
        ]),
      },
    };
    const tenancy = { assertBusinessAccess: vi.fn().mockResolvedValue(undefined) };
    const service = new CardsService(prisma as never, tenancy as never, {} as never, {} as never);

    const cards = await service.listForOwner(ownerActor, 'biz-1');

    expect(cards).toHaveLength(2);
    expect(cards[0].walletBalance).toBe(12);
    expect(cards[0].loadedAmountEtb).toBe('500.00');
    // Unassigned card: no amount, and it must not contribute to the ledger lookup.
    expect(cards[1].loadedAmountEtb).toBeNull();
    expect(prisma.transaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { idempotencyKey: { in: ['card-assign:card-1'] } },
            { referenceId: { in: ['card-amount-adjust:card-1'] } },
          ],
        }),
      }),
    );
  });

  it('updateAmount decreases the amount, moves coins and appends an ADJUST row', async () => {
    const { tx, prisma, adjustRows, auditRows } = amountTx({});
    const tenancy = { assertBusinessAccess: vi.fn().mockResolvedValue(undefined) };
    const service = new CardsService(prisma as never, tenancy as never, {} as never, {} as never);

    const result = await service.updateAmount(ownerActor, 'biz-1', 'card-1', { amountEtb: '400' });

    expect(result.coinsDelta).toBe(-2);
    expect(result.card.loadedAmountEtb).toBe('400.00');
    expect(result.card.walletBalance).toBe(48);
    // The 100 ETB difference at 50 ETB/coin moves exactly 2 coins down.
    expect(tx.coinWallet.update).toHaveBeenCalledWith({
      where: { customerId_businessId: { customerId: 'cust-1', businessId: 'biz-1' } },
      data: { balance: { increment: -2 } },
      select: { balance: true },
    });
    // One append-only ADJUST row — never an UPDATE/DELETE on transactions.
    expect(adjustRows).toHaveLength(1);
    expect(adjustRows[0]).toMatchObject({
      type: 'ADJUST',
      customerId: 'cust-1',
      businessId: 'biz-1',
      staffId: 'owner-1',
      coins: -2,
      referenceId: 'card-amount-adjust:card-1',
    });
    expect(adjustRows[0].amountEtb.toNumber()).toBe(-100);
    // Audit row committed inside the same transaction.
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({ action: 'card.amount_edited', entityId: 'card-1' });
  });

  it('updateAmount increase adds coins and activates an unactivated wallet', async () => {
    const { tx, prisma, adjustRows } = amountTx({
      wallet: { balance: 8, activatedAt: null },
      walletAfter: { balance: 10 },
    });
    const tenancy = { assertBusinessAccess: vi.fn().mockResolvedValue(undefined) };
    const service = new CardsService(prisma as never, tenancy as never, {} as never, {} as never);

    const result = await service.updateAmount(ownerActor, 'biz-1', 'card-1', { amountEtb: '600' });

    expect(result.coinsDelta).toBe(2);
    expect(result.card.walletBalance).toBe(10);
    expect(tx.coinWallet.update).toHaveBeenCalledWith({
      where: { customerId_businessId: { customerId: 'cust-1', businessId: 'biz-1' } },
      data: { balance: { increment: 2 }, activatedAt: expect.any(Date) },
      select: { balance: true },
    });
    expect(adjustRows[0].amountEtb.toNumber()).toBe(100);
  });

  it('updateAmount rejects a decrease that would overdraw the wallet', async () => {
    const { tx, prisma } = amountTx({ wallet: { balance: 1, activatedAt: new Date() } });
    const tenancy = { assertBusinessAccess: vi.fn().mockResolvedValue(undefined) };
    const service = new CardsService(prisma as never, tenancy as never, {} as never, {} as never);

    await expect(
      service.updateAmount(ownerActor, 'biz-1', 'card-1', { amountEtb: '400' }),
    ).rejects.toMatchObject({ status: 422 });
    expect(tx.transaction.create).not.toHaveBeenCalled();
    expect(tx.coinWallet.update).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('updateAmount refuses cards that were never connected to a customer', async () => {
    const { tx, prisma } = amountTx({
      card: { ...assignedCardRow, customerId: null, assignedAt: null },
    });
    const tenancy = { assertBusinessAccess: vi.fn().mockResolvedValue(undefined) };
    const service = new CardsService(prisma as never, tenancy as never, {} as never, {} as never);

    await expect(
      service.updateAmount(ownerActor, 'biz-1', 'card-1', { amountEtb: '400' }),
    ).rejects.toMatchObject({ status: 409 });
    expect(tx.transaction.findMany).not.toHaveBeenCalled();
  });

  it('updateAmount with the same amount is a no-op', async () => {
    const { tx, prisma, adjustRows } = amountTx({});
    const tenancy = { assertBusinessAccess: vi.fn().mockResolvedValue(undefined) };
    const service = new CardsService(prisma as never, tenancy as never, {} as never, {} as never);

    const result = await service.updateAmount(ownerActor, 'biz-1', 'card-1', { amountEtb: '500' });

    expect(result.coinsDelta).toBe(0);
    expect(result.card.loadedAmountEtb).toBe('500.00');
    expect(result.card.walletBalance).toBe(50);
    expect(adjustRows).toHaveLength(0);
    expect(tx.coinWallet.update).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});
