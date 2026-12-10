import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import type { TenancyService } from '../../tenancy/tenancy.service.js';
import { Role } from '../../generated/prisma/client.js';
import { expectApiError } from '../testing/expect-api-error.js';
import { fakeContext, fakeRequest } from '../testing/execution-context.js';
import type { AuthUser } from '../auth.types.js';
import { TenantGuard } from './tenant.guard.js';

const assertBusinessAccess = vi.fn();
const guard = new TenantGuard(new Reflector(), {
  assertBusinessAccess,
} as unknown as TenancyService);

const staff: AuthUser = { sub: 'staff-1', role: Role.STAFF, phone: '+251911111113' };
const businessId = 'business-a';

function run(request: Parameters<typeof fakeRequest>[0]) {
  return guard.canActivate(fakeContext(class {}, fakeRequest(request)));
}

beforeEach(() => {
  assertBusinessAccess.mockReset();
  assertBusinessAccess.mockResolvedValue(undefined);
});

describe('TenantGuard', () => {
  it('passes through requests that are not business-scoped', async () => {
    await expect(run({ user: staff })).resolves.toBe(true);
    expect(assertBusinessAccess).not.toHaveBeenCalled();
  });

  it('checks a businessId in the route params', async () => {
    await expect(run({ user: staff, params: { businessId } })).resolves.toBe(true);
    expect(assertBusinessAccess).toHaveBeenCalledWith(staff, businessId);
  });

  it('checks a businessId in the request body', async () => {
    await expect(run({ user: staff, body: { businessId, amountEtb: '500' } })).resolves.toBe(true);
    expect(assertBusinessAccess).toHaveBeenCalledWith(staff, businessId);
  });

  it('checks a businessId in the query string', async () => {
    await expect(run({ user: staff, query: { businessId } })).resolves.toBe(true);
    expect(assertBusinessAccess).toHaveBeenCalledWith(staff, businessId);
  });

  it('refuses a business-scoped request without a user', async () => {
    await expectApiError(() => run({ params: { businessId } }), 401, 'AUTH_REQUIRED');
    expect(assertBusinessAccess).not.toHaveBeenCalled();
  });

  it('propagates the tenant violation', async () => {
    const { apiError } = await import('../api-error.js');
    assertBusinessAccess.mockRejectedValue(apiError(403, 'TENANT_ISOLATION', 'nope'));

    await expectApiError(() => run({ user: staff, params: { businessId } }), 403, 'TENANT_ISOLATION');
  });
});
