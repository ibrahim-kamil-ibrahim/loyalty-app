import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '../../generated/prisma/client.js';
import { apiError } from '../api-error.js';
import type { AuthenticatedRequest } from '../auth.types.js';
import { ROLES_KEY } from '../decorators/roles.decorator.js';

/**
 * Global authorization guard: enforces `@Roles(...)`.
 *
 * A route without `@Roles` is reachable by any *authenticated* user; a route
 * with `@Roles` rejects everything else with 403 `ROLE_NOT_ALLOWED`.
 * Role checks are complementary to tenant checks (`TenantGuard`), never a
 * replacement for them.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) {
      throw apiError(401, 'AUTH_REQUIRED', 'Authentication required.');
    }

    if (!required.includes(request.user.role)) {
      throw apiError(
        403,
        'ROLE_NOT_ALLOWED',
        `Role ${request.user.role} cannot access this resource.`,
      );
    }

    return true;
  }
}
