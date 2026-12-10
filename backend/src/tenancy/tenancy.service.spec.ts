import { TenancyService } from './tenancy.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AuthUser } from '../common/auth.types.js';
import { Role } from '../generated/prisma/client.js';
import { expectApiError } from '../common/testing/expect-api-error.js';

const businessFindFirst = vi.fn();
const staffFindFirst = vi.fn();

const prisma = {
  business: { findFirst: businessFindFirst },
  staff: { findFirst: staffFindFirst },
} as unknown as PrismaService;

const service = new TenancyService(prisma);

const owner: AuthUser = { sub: 'owner-a', role: Role.OWNER, phone: '+251911111111' };
const otherOwner: AuthUser = { sub: 'owner-b', role: Role.OWNER, phone: '+251911111112' };
const staffMember: AuthUser = { sub: 'staff-a', role: Role.STAFF, phone: '+251911111113' };
const client: AuthUser = { sub: 'client-a', role: Role.CLIENT, phone: '+251911111114' };
const admin: AuthUser = { sub: 'admin-1', role: Role.SUPER_ADMIN, phone: '+251911111115' };

const ownBusiness = 'business-a';
const foreignBusiness = 'business-b';

beforeEach(() => {
  businessFindFirst.mockReset();
  staffFindFirst.mockReset();
});

describe('TenancyService — owner', () => {
  it('allows the owner of the business', async () => {
    businessFindFirst.mockResolvedValue({ ownerId: owner.sub });

    await expect(service.canAccessBusiness(owner, ownBusiness)).resolves.toBe(true);
    await expect(service.assertBusinessAccess(owner, ownBusiness)).resolves.toBeUndefined();
    expect(businessFindFirst).toHaveBeenCalledWith({
      where: { id: ownBusiness },
      select: { ownerId: true },
    });
  });

  it('denies another owner 403 TENANT_ISOLATION', async () => {
    businessFindFirst.mockResolvedValue({ ownerId: owner.sub });

    await expect(service.canAccessBusiness(otherOwner, ownBusiness)).resolves.toBe(false);
    await expectApiError(
      () => service.assertBusinessAccess(otherOwner, ownBusiness),
      403,
      'TENANT_ISOLATION',
    );
  });

  it('answers 404 when the business does not exist at all', async () => {
    businessFindFirst.mockResolvedValue(null);

    await expect(service.canAccessBusiness(owner, 'missing')).resolves.toBe(false);
    await expectApiError(() => service.assertBusinessAccess(owner, 'missing'), 404, 'BUSINESS_NOT_FOUND');
  });
});

describe('TenancyService — staff', () => {
  it('allows staff for their own business only', async () => {
    staffFindFirst.mockResolvedValue({ id: 'staff-row-1' });

    await expect(service.canAccessBusiness(staffMember, ownBusiness)).resolves.toBe(true);
    await expect(service.assertBusinessAccess(staffMember, ownBusiness)).resolves.toBeUndefined();
    expect(staffFindFirst).toHaveBeenCalledWith({
      where: { businessId: ownBusiness, userId: staffMember.sub, status: 'ACTIVE' },
      select: { id: true },
    });
  });

  it('denies staff access to another business', async () => {
    // Their own staff row matches only for `ownBusiness`.
    staffFindFirst.mockImplementation(
      async (args: { where: { businessId: string } }) =>
        args.where.businessId === ownBusiness ? { id: 'staff-row-1' } : null,
    );
    businessFindFirst.mockResolvedValue({ id: foreignBusiness });

    await expect(service.canAccessBusiness(staffMember, foreignBusiness)).resolves.toBe(false);
    await expectApiError(
      () => service.assertBusinessAccess(staffMember, foreignBusiness),
      403,
      'TENANT_ISOLATION',
    );
  });

  it('denies suspended staff', async () => {
    staffFindFirst.mockResolvedValue(null);
    businessFindFirst.mockResolvedValue({ id: ownBusiness });

    await expect(service.canAccessBusiness(staffMember, ownBusiness)).resolves.toBe(false);
    await expectApiError(
      () => service.assertBusinessAccess(staffMember, ownBusiness),
      403,
      'TENANT_ISOLATION',
    );
  });
});

describe('TenancyService — other roles', () => {
  it('gives super admins access to any business without touching the database', async () => {
    await expect(service.canAccessBusiness(admin, foreignBusiness)).resolves.toBe(true);
    await expect(service.assertBusinessAccess(admin, foreignBusiness)).resolves.toBeUndefined();
    expect(businessFindFirst).not.toHaveBeenCalled();
    expect(staffFindFirst).not.toHaveBeenCalled();
  });

  it('never gives a client access to a business-scoped resource', async () => {
    businessFindFirst.mockResolvedValue({ id: ownBusiness });

    await expect(service.canAccessBusiness(client, ownBusiness)).resolves.toBe(false);
    await expectApiError(
      () => service.assertBusinessAccess(client, ownBusiness),
      403,
      'TENANT_ISOLATION',
    );
  });
});
