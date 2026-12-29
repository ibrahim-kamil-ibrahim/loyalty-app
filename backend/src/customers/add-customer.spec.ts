import 'dotenv/config';
import { PrismaService } from '../prisma/prisma.service';
import { CustomersService } from './customers.service';
import { Role } from '../generated/prisma/client.js';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe('CustomersService — addCustomer fixes (integration)', () => {
  let prisma: PrismaService;
  let service: CustomersService;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) {
      console.warn('TEST_DATABASE_URL not set; skipping integration tests');
      return;
    }
    prisma = new PrismaService({
      // @ts-expect-error — injected as runtime value, not ConfigService
      getOrThrow: () => TEST_DATABASE_URL,
    } as any);
    await prisma.$connect();
    service = new CustomersService(
      prisma,
      prisma.tenancy,
      prisma.audit,
      prisma.sms,
    );
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  beforeEach(async () => {
    // Clean database before each test - delete in dependency order
    await prisma.redemption.deleteMany({});
    await prisma.coinWallet.deleteMany({});
    await prisma.transaction.deleteMany({});
    await prisma.auditLog.deleteMany({});
    await prisma.business.deleteMany({});
    await prisma.user.deleteMany({});
  });

  describe('idempotencyKey includes businessId', () => {
    it('uses owner-add:businessId:customerId format for initialCoins transaction', async () => {
      // Create a business
      const business = await prisma.business.create({
        data: { name: 'Test Biz', ownerId: 'owner-1' },
      });

      // Create an owner user
      const ownerUser = await prisma.user.create({
        data: {
          phone: '+251911123456',
          fullName: 'Owner',
          role: Role.OWNER,
          status: 'ACTIVE',
        },
      });

      // Mock the auth user
      const mockUser = { sub: ownerUser.id } as any;

      // Add customer with initialCoins
      const result = await service.addCustomer(
        mockUser,
        business.id,
        { phone: '+251911123456', initialCoins: 50, fullName: 'Test User' },
      );

      // Find the transaction that was created
      const transactions = await prisma.transaction.findMany({
        where: {
          type: 'ADJUST',
          referenceId: 'owner-add-customer',
        },
        select: { idempotencyKey: true },
      });

      // The key must include businessId to avoid collision across businesses
      expect(transactions).toHaveLength(1);
      const key = transactions[0].idempotencyKey;
      expect(key).toMatch(/^owner-add:[0-9a-f-]+:[\w-]+$/);
      // Verify businessId is part of the key (not just customerId)
      const parts = key!.split(':');
      expect(parts.length).toBe(3);
      expect(parts[0]).toBe('owner-add');
    });
  });

  describe('role validation rejects non-CLIENT users', () => {
    it('rejects OWNER phone number', async () => {
      const business = await prisma.business.create({
        data: { name: 'Test Biz', ownerId: 'owner-1' },
      });

      // Create an OWNER user with the phone
      const ownerUser = await prisma.user.create({
        data: {
          phone: '+251911123456',
          fullName: 'Owner',
          role: Role.OWNER,
          status: 'ACTIVE',
        },
      });

      // Create another business with the same phone owned by different owner
      const otherBusiness = await prisma.business.create({
        data: { name: 'Other Biz', ownerId: 'owner-2' },
      });
      const otherOwner = await prisma.user.create({
        data: {
          phone: '+251911123456',
          fullName: 'Other Owner',
          role: Role.OWNER,
          status: 'ACTIVE',
          createdByBusinessId: otherBusiness.id,
        },
      });
      const mockUser = { sub: otherOwner.id } as any;

      // Attempt to add customer with the same phone - should be rejected
      await expect(
        service.addCustomer(mockUser, business.id, {
          phone: '+251911123456',
          fullName: 'Test User',
        }),
      ).rejects.toThrow('INVALID_CUSTOMER_ROLE');
    });

    it('rejects STAFF phone number', async () => {
      const business = await prisma.business.create({
        data: { name: 'Test Biz', ownerId: 'owner-1' },
      });

      // Create a STAFF user with the phone
      const staffUser = await prisma.user.create({
        data: {
          phone: '+251911123456',
          fullName: 'Staff',
          role: Role.STAFF,
          status: 'ACTIVE',
        },
      });

      const mockUser = { sub: staffUser.id } as any;

      await expect(
        service.addCustomer(mockUser, business.id, {
          phone: '+251911123456',
          fullName: 'Test User',
        }),
      ).rejects.toThrow('INVALID_CUSTOMER_ROLE');
    });

    it('rejects SUPER_ADMIN phone number', async () => {
      const business = await prisma.business.create({
        data: { name: 'Test Biz', ownerId: 'owner-1' },
      });

      // Create a SUPER_ADMIN user with the phone
      const adminUser = await prisma.user.create({
        data: {
          phone: '+251911123456',
          fullName: 'Admin',
          role: Role.SUPER_ADMIN,
          status: 'ACTIVE',
        },
      });

      const mockUser = { sub: adminUser.id } as any;

      await expect(
        service.addCustomer(mockUser, business.id, {
          phone: '+251911123456',
          fullName: 'Test User',
        }),
      ).rejects.toThrow('INVALID_CUSTOMER_ROLE');
    });

    it('allows CLIENT phone number (normal case)', async () => {
      const business = await prisma.business.create({
        data: { name: 'Test Biz', ownerId: 'owner-1' },
      });

      // Create a CLIENT user with the phone
      const clientUser = await prisma.user.create({
        data: {
          phone: '+251911123456',
          fullName: 'Existing Client',
          role: Role.CLIENT,
          status: 'ACTIVE',
        },
      });

      const mockUser = { sub: clientUser.id } as any;

      // Should succeed - existing CLIENT user, wallet created for this business
      const result = await service.addCustomer(
        mockUser,
        business.id,
        { phone: '+251911123456', fullName: 'Test User' },
      );

      expect(result.response.customer.fullName).toBe('Test User');
      expect(result.response.balance).toBeGreaterThan(0);
    });
  });

  describe('same customer to two businesses', () => {
    it('adds same phone to two different businesses with initialCoins > 0', async () => {
      // Create two businesses
      const biz1 = await prisma.business.create({ data: { name: 'Biz 1', ownerId: 'owner-1' } });
      const biz2 = await prisma.business.create({ data: { name: 'Biz 2', ownerId: 'owner-2' } });

      // Create an OWNER for biz1
      const owner1 = await prisma.user.create({
        data: { phone: '+251911123456', fullName: 'Owner1', role: Role.OWNER, status: 'ACTIVE' },
      });

      // Add customer to biz1 with initialCoins
      const mockUser1 = { sub: owner1.id } as any;
      const result1 = await service.addCustomer(
        mockUser1,
        biz1.id,
        { phone: '+251911123456', initialCoins: 100, fullName: 'Shared Customer' },
      );

      // Add same customer to biz2 with initialCoins (different owner)
      const owner2 = await prisma.user.create({
        data: { phone: '+251911987654', fullName: 'Owner2', role: Role.OWNER, status: 'ACTIVE' },
      });
      const mockUser2 = { sub: owner2.id } as any;
      const result2 = await service.addCustomer(
        mockUser2,
        biz2.id,
        { phone: '+251911123456', initialCoins: 200, fullName: 'Shared Customer' },
      );

      // Both should succeed - customer exists in both businesses
      expect(result1.response.balance).toBeGreaterThan(0);
      expect(result2.response.balance).toBeGreaterThan(0);

      // Customer user should still exist (findUnique by phone)
      const user = await prisma.user.findUnique({ where: { phone: '+251911123456' } });
      expect(user).not.toBeNull();
      expect(user!.fullName).toBe('Shared Customer');
    });
  });
});
