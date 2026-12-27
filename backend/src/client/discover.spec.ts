import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../common/auth.types.js';
import {
  BUSINESS_CATEGORIES,
  businessCategoryKey,
  normalizeBusinessCategory,
} from '../common/categories.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientService } from './client.service.js';
import { ClientBusinessQuery } from './dto/client.input.js';

const user: AuthUser = { sub: 'client-1', role: 'CLIENT', phone: '+251911000001' };
const otherUser: AuthUser = { sub: 'client-2', role: 'CLIENT', phone: '+251911000002' };

const audit = { record: vi.fn() } as unknown as AuditService;

function rule(overrides: Record<string, unknown> = {}) {
  return {
    active: true,
    etbPerCoin: 100,
    bonusMultiplier: 1,
    minPurchaseEtb: null,
    dailyLimitPerCustomer: 0,
    maxCoinsPerTransaction: null,
    maxWalletBalance: null,
    redeemActivationCoins: null,
    joinBonusCoins: 0,
    coinExpiryDays: 0,
    ...overrides,
  };
}

function service(overrides: Record<string, unknown> = {}) {
  return {
    id: 'svc-1',
    businessId: 'biz-1',
    name: 'Buna',
    description: 'Coffee',
    priceCoins: 10,
    stock: 5,
    imageUrl: null,
    status: 'ACTIVE',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function row(overrides: Record<string, unknown> = {}) {
  const id = (overrides.id as string | undefined) ?? 'biz-1';
  return {
    id,
    ownerId: 'owner-secret',
    name: 'Cafe X',
    logoUrl: null,
    category: 'cafe',
    description: 'A cafe',
    address: 'Bole',
    city: 'Addis Ababa',
    customerIdPrefix: 'CX',
    nextCustomerSeq: 7,
    status: 'ACTIVE',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    coinRule: rule(),
    services: [service({ id: `${id}-svc`, businessId: id })],
    wallets: [{ balance: 25 }],
    ...overrides,
  };
}

function serviceFor(rows: unknown[]) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const prisma = { business: { findMany } } as unknown as PrismaService;
  return { service: new ClientService(prisma, audit), findMany };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('business category helper', () => {
  it('normalizes legacy variants and maps unknown values to other', () => {
    expect(normalizeBusinessCategory('Hotel')).toBe('hotel');
    expect(normalizeBusinessCategory('  Café ')).toBe('cafe');
    expect(normalizeBusinessCategory('Coffee')).toBe('cafe');
    expect(normalizeBusinessCategory('Restaurants')).toBe('restaurant');
    expect(normalizeBusinessCategory('Store')).toBe('shop');
    expect(normalizeBusinessCategory('not-a-category')).toBeNull();
    expect(businessCategoryKey('not-a-category')).toBe('other');
    expect(businessCategoryKey(null)).toBe('other');
  });
});

describe('ClientBusinessQuery DTO', () => {
  it('normalizes category and boolean query strings', async () => {
    const query = plainToInstance(ClientBusinessQuery, {
      category: 'Cafe',
      joined: 'true',
      affordable: 'false',
      sortBy: 'etbPerCoin',
      sortDir: 'desc',
      limit: '5',
    });
    expect(query.category).toBe('cafe');
    expect(query.joined).toBe(true);
    expect(query.affordable).toBe(false);
    expect(query.sortBy).toBe('etbPerCoin');
    expect(query.sortDir).toBe('desc');
    expect(query.limit).toBe(5);
    expect(await validate(query)).toHaveLength(0);
  });

  it('rejects unknown categories and sort fields', async () => {
    const invalidCategory = plainToInstance(ClientBusinessQuery, { category: 'spaceship' });
    expect((await validate(invalidCategory)).length).toBeGreaterThan(0);

    const invalidSort = plainToInstance(ClientBusinessQuery, { sortBy: 'ownerBalance' });
    expect((await validate(invalidSort)).length).toBeGreaterThan(0);
  });
});

describe('ClientService.listBusinesses', () => {
  it('returns only public fields with active coin rule and active services', async () => {
    const { service: client, findMany } = serviceFor([
      row({
        wallets: [{ balance: 999, customerId: user.sub }],
        services: [
          service({ id: 'svc-1', priceCoins: 10 }),
          service({ id: 'svc-2', priceCoins: 30, name: 'Cake' }),
        ],
        coinRule: rule({
          etbPerCoin: 125.5,
          bonusMultiplier: 1.5,
          minPurchaseEtb: 50,
          dailyLimitPerCustomer: 4,
          maxCoinsPerTransaction: 3,
          maxWalletBalance: 500,
          joinBonusCoins: 20,
          redeemActivationCoins: 100,
          coinExpiryDays: 30,
        }),
      }),
    ]);

    const page = await client.listBusinesses(user, {});

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'ACTIVE' },
        include: expect.objectContaining({
          coinRule: true,
          services: expect.objectContaining({
            where: { status: 'ACTIVE' },
            orderBy: [{ priceCoins: 'asc' }, { name: 'asc' }],
          }),
          wallets: { where: { customerId: user.sub }, select: { balance: true } },
        }),
      }),
    );
    expect(page.nextCursor).toBeNull();
    expect(page.data).toEqual([
      {
        id: 'biz-1',
        name: 'Cafe X',
        logoUrl: null,
        category: 'cafe',
        description: 'A cafe',
        address: 'Bole',
        city: 'Addis Ababa',
        coinRule: {
          etbPerCoin: '125.5',
          bonusMultiplier: '1.5',
          minPurchaseEtb: '50',
          dailyLimitPerCustomer: 4,
          maxCoinsPerTransaction: 3,
          maxWalletBalance: 500,
          joinBonusCoins: 20,
          redeemActivationCoins: 100,
          coinExpiryDays: 30,
        },
        services: [
          {
            id: 'svc-1',
            businessId: 'biz-1',
            name: 'Buna',
            description: 'Coffee',
            priceCoins: 10,
            stock: 5,
            imageUrl: null,
          },
          {
            id: 'svc-2',
            businessId: 'biz-1',
            name: 'Cake',
            description: 'Coffee',
            priceCoins: 30,
            stock: 5,
            imageUrl: null,
          },
        ],
      },
    ]);
    const serialized = JSON.stringify(page.data);
    expect(serialized).not.toContain('ownerId');
    expect(serialized).not.toContain('owner-secret');
    expect(serialized).not.toContain('customerIdPrefix');
    expect(serialized).not.toContain('wallets');
    expect(serialized).not.toContain('balance');
    expect(serialized).not.toContain('nextCustomerSeq');
  });

  it('hides inactive coin rules and returns no services if none are active', async () => {
    const { service: client } = serviceFor([
      row({ coinRule: rule({ active: false }), services: [] }),
    ]);

    const page = await client.listBusinesses(user, {});

    expect(page.data[0].coinRule).toBeNull();
    expect(page.data[0].services).toEqual([]);
  });

  it('filters by case-insensitive name search and normalized category', async () => {
    const { service: client } = serviceFor([
      row({ id: 'biz-1', name: 'Sunrise Cafe', category: 'CAFÉ' }),
      row({ id: 'biz-2', name: 'Sunrise Hotel', category: 'Hotel' }),
      row({ id: 'biz-3', name: 'Legacy Shop', category: 'store' }),
      row({ id: 'biz-4', name: 'Mystery', category: 'weird old value' }),
    ]);

    const search = await client.listBusinesses(user, { search: '  sunrise ' });
    expect(search.data.map((b) => b.id)).toEqual(['biz-1', 'biz-2']);

    const cafe = await client.listBusinesses(user, { category: 'cafe' });
    expect(cafe.data.map((b) => b.id)).toEqual(['biz-1']);

    const shop = await client.listBusinesses(user, { category: 'shop' });
    expect(shop.data.map((b) => b.id)).toEqual(['biz-3']);

    const other = await client.listBusinesses(user, { category: 'other' });
    expect(other.data.map((b) => b.id)).toEqual(['biz-4']);
  });

  it('filters joined/not joined using only the caller wallets', async () => {
    const { service: client, findMany } = serviceFor([
      row({ id: 'joined', wallets: [{ balance: 25 }] }),
      row({ id: 'not-joined', wallets: [] }),
    ]);

    const joined = await client.listBusinesses(user, { joined: true });
    expect(joined.data.map((b) => b.id)).toEqual(['joined']);

    const notJoined = await client.listBusinesses(user, { joined: false });
    expect(notJoined.data.map((b) => b.id)).toEqual(['not-joined']);

    // Wallet lookup is scoped to the caller, never another customer.
    await client.listBusinesses(otherUser, {});
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          wallets: { where: { customerId: otherUser.sub }, select: { balance: true } },
        }),
      }),
    );
  });

  it('computes affordability per business from the caller balance at that business', async () => {
    const { service: client } = serviceFor([
      row({
        id: 'affordable',
        wallets: [{ balance: 60 }],
        services: [service({ id: 's1', priceCoins: 20 }), service({ id: 's2', priceCoins: 50 })],
      }),
      row({
        id: 'short',
        wallets: [{ balance: 60 }],
        services: [service({ id: 's3', priceCoins: 100 })],
      }),
      row({
        id: 'unjoined',
        wallets: [],
        services: [service({ id: 's4', priceCoins: 1 })],
      }),
      row({
        id: 'no-services',
        wallets: [{ balance: 500 }],
        services: [],
      }),
    ]);

    const affordable = await client.listBusinesses(user, { affordable: true });
    expect(affordable.data.map((b) => b.id)).toEqual(['affordable']);

    const notAffordable = await client.listBusinesses(user, { affordable: false });
    expect(notAffordable.data.map((b) => b.id)).toEqual([
      'no-services',
      'short',
      'unjoined',
    ]);
  });

  it('sorts by cheapest active service price ascending and descending, nulls last', async () => {
    const rows = [
      row({
        id: 'b-mid',
        name: 'Mid',
        services: [service({ id: 's1', priceCoins: 30 }), service({ id: 's2', priceCoins: 10 })],
      }),
      row({ id: 'b-high', name: 'High', services: [service({ id: 's3', priceCoins: 50 })] }),
      row({ id: 'b-none', name: 'None', services: [] }),
      row({ id: 'b-low', name: 'Low', services: [service({ id: 's4', priceCoins: 20 })] }),
    ];

    const asc = await serviceFor(rows).service.listBusinesses(user, {
      sortBy: 'servicePrice',
      sortDir: 'asc',
    });
    expect(asc.data.map((b) => b.id)).toEqual(['b-mid', 'b-low', 'b-high', 'b-none']);

    const desc = await serviceFor(rows).service.listBusinesses(user, {
      sortBy: 'servicePrice',
      sortDir: 'desc',
    });
    expect(desc.data.map((b) => b.id)).toEqual(['b-high', 'b-low', 'b-mid', 'b-none']);
  });

  it('sorts by ETB per coin and join bonus with missing rules last', async () => {
    const rows = [
      row({
        id: 'b-200',
        name: 'Two Hundred',
        coinRule: rule({ etbPerCoin: 200, joinBonusCoins: 5 }),
      }),
      row({
        id: 'b-50',
        name: 'Fifty',
        coinRule: rule({ etbPerCoin: 50, joinBonusCoins: 20 }),
      }),
      row({ id: 'b-none', name: 'No Rule', coinRule: null }),
      row({
        id: 'b-100',
        name: 'Hundred',
        coinRule: rule({ etbPerCoin: 100, joinBonusCoins: 0 }),
      }),
    ];

    const etbAsc = await serviceFor(rows).service.listBusinesses(user, {
      sortBy: 'etbPerCoin',
      sortDir: 'asc',
    });
    expect(etbAsc.data.map((b) => b.id)).toEqual(['b-50', 'b-100', 'b-200', 'b-none']);

    const etbDesc = await serviceFor(rows).service.listBusinesses(user, {
      sortBy: 'etbPerCoin',
      sortDir: 'desc',
    });
    expect(etbDesc.data.map((b) => b.id)).toEqual(['b-200', 'b-100', 'b-50', 'b-none']);

    const bonusDesc = await serviceFor(rows).service.listBusinesses(user, {
      sortBy: 'joinBonus',
      sortDir: 'desc',
    });
    expect(bonusDesc.data.map((b) => b.id)).toEqual([
      'b-50',
      'b-200',
      'b-100',
      'b-none',
    ]);
  });

  it('sorts by name ascending/descending and ties deterministically by id', async () => {
    const rows = [
      row({ id: 'b-2', name: 'beta' }),
      row({ id: 'b-1', name: 'Beta' }),
      row({ id: 'b-3', name: 'Alpha' }),
    ];

    const asc = await serviceFor(rows).service.listBusinesses(user, { sortBy: 'name' });
    expect(asc.data.map((b) => b.id)).toEqual(['b-3', 'b-1', 'b-2']);

    const desc = await serviceFor(rows).service.listBusinesses(user, {
      sortBy: 'name',
      sortDir: 'desc',
    });
    expect(desc.data.map((b) => b.id)).toEqual(['b-1', 'b-2', 'b-3']);
  });

  it('paginates with an opaque cursor without duplicates or gaps', async () => {
    const rows = [
      row({ id: 'b-2', name: 'Second', services: [service({ id: 's1', priceCoins: 20 })] }),
      row({ id: 'b-1', name: 'First', services: [service({ id: 's2', priceCoins: 10 })] }),
      row({ id: 'b-3', name: 'Third', services: [service({ id: 's3', priceCoins: 30 })] }),
    ];

    const first = await serviceFor(rows).service.listBusinesses(user, {
      sortBy: 'servicePrice',
      sortDir: 'asc',
      limit: 2,
    });
    expect(first.data.map((b) => b.id)).toEqual(['b-1', 'b-2']);
    expect(first.nextCursor).toEqual(expect.any(String));

    const second = await serviceFor(rows).service.listBusinesses(user, {
      sortBy: 'servicePrice',
      sortDir: 'asc',
      limit: 2,
      cursor: first.nextCursor!,
    });
    expect(second.data.map((b) => b.id)).toEqual(['b-3']);
    expect(second.nextCursor).toBeNull();
  });

  it('throws INVALID_CURSOR for malformed discovery cursors', async () => {
    const { service: client } = serviceFor([row()]);

    await expect(client.listBusinesses(user, { cursor: 'not-a-cursor' })).rejects.toThrow(
      'INVALID_CURSOR',
    );
  });

  it('allows only the canonical category set through the DTO', () => {
    expect([...BUSINESS_CATEGORIES]).toEqual([
      'hotel',
      'restaurant',
      'cafe',
      'shop',
      'other',
    ]);
  });
});

describe('ClientService.categories', () => {
  it('returns canonical categories with counts over ACTIVE businesses only', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { category: 'Hotel' },
        { category: 'hotel' },
        { category: 'CAFÉ' },
        { category: 'weird legacy' },
      ]);
    const client = new ClientService(
      { business: { findMany } } as unknown as PrismaService,
      audit,
    );

    const result = await client.categories();

    expect(findMany).toHaveBeenCalledWith({
      where: { status: 'ACTIVE' },
      select: { category: true },
    });
    expect(result).toEqual([
      { key: 'hotel', businessCount: 2 },
      { key: 'restaurant', businessCount: 0 },
      { key: 'cafe', businessCount: 1 },
      { key: 'shop', businessCount: 0 },
      { key: 'other', businessCount: 1 },
    ]);
  });
});
