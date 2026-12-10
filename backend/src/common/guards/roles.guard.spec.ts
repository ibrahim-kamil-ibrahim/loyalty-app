import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { Role } from '../../generated/prisma/client.js';
import { expectApiError } from '../testing/expect-api-error.js';
import { fakeContext, fakeRequest } from '../testing/execution-context.js';
import type { AuthUser } from '../auth.types.js';
import { Public } from '../decorators/public.decorator.js';
import { Roles } from '../decorators/roles.decorator.js';
import { RolesGuard } from './roles.guard.js';

class SampleController {
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  ownerDashboard(): void {}

  @Roles(Role.SUPER_ADMIN)
  adminOnly(): void {}

  @Roles(Role.STAFF)
  staffScan(): void {}

  @Roles(Role.CLIENT)
  clientWallet(): void {}

  anyAuthenticatedUser(): void {}

  @Public()
  @Roles(Role.SUPER_ADMIN)
  publicButAdminOnly(): void {}
}

const guard = new RolesGuard(new Reflector());

function run(handler: keyof SampleController, user?: AuthUser): boolean {
  return guard.canActivate(
    fakeContext(SampleController.prototype[handler], fakeRequest({ user }), SampleController),
  );
}

const owner: AuthUser = { sub: 'owner-1', role: Role.OWNER, phone: '+251911111111' };
const admin: AuthUser = { sub: 'admin-1', role: Role.SUPER_ADMIN, phone: '+251911111112' };
const staff: AuthUser = { sub: 'staff-1', role: Role.STAFF, phone: '+251911111113' };
const client: AuthUser = { sub: 'client-1', role: Role.CLIENT, phone: '+251911111114' };

describe('RolesGuard', () => {
  it('lets a listed role through', () => {
    expect(run('ownerDashboard', owner)).toBe(true);
    expect(run('ownerDashboard', admin)).toBe(true);
    expect(run('staffScan', staff)).toBe(true);
    expect(run('clientWallet', client)).toBe(true);
  });

  it('rejects a client calling an owner endpoint', async () => {
    await expectApiError(() => run('ownerDashboard', client), 403, 'ROLE_NOT_ALLOWED');
  });

  it('rejects staff calling an owner endpoint', async () => {
    await expectApiError(() => run('ownerDashboard', staff), 403, 'ROLE_NOT_ALLOWED');
  });

  it('rejects an owner calling a super-admin endpoint', async () => {
    await expectApiError(() => run('adminOnly', owner), 403, 'ROLE_NOT_ALLOWED');
    await expectApiError(() => run('publicButAdminOnly', owner), 403, 'ROLE_NOT_ALLOWED');
  });

  it('rejects an owner calling a staff endpoint', async () => {
    await expectApiError(() => run('staffScan', owner), 403, 'ROLE_NOT_ALLOWED');
  });

  it('rejects staff calling a client endpoint', async () => {
    await expectApiError(() => run('clientWallet', staff), 403, 'ROLE_NOT_ALLOWED');
  });

  it('allows any authenticated role on a route without @Roles', () => {
    expect(run('anyAuthenticatedUser', client)).toBe(true);
    expect(run('anyAuthenticatedUser', staff)).toBe(true);
    expect(run('anyAuthenticatedUser', owner)).toBe(true);
    expect(run('anyAuthenticatedUser', admin)).toBe(true);
  });

  it('requires a user when the route declares roles', async () => {
    await expectApiError(() => run('ownerDashboard'), 401, 'AUTH_REQUIRED');
  });
});
