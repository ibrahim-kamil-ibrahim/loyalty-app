import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TenancyService } from '../../tenancy/tenancy.service.js';
import { apiError } from '../api-error.js';
import type { AuthenticatedRequest } from '../auth.types.js';
import { SKIP_TENANT_KEY } from '../decorators/skip-tenant.decorator.js';

type RequestWithBusiness = {
  params?: unknown;
  body?: unknown;
  query?: unknown;
  [key: string]: unknown;
};

/**
 * Global tenant guard: whenever a request carries a `businessId` (route param,
 * body or query), the caller must be allowed to act for that business.
 *
 * Routes without a `businessId` are not business-scoped and pass through —
 * those are covered by `@Roles` and by service-layer checks on `user.sub`.
 * Services must still call `TenancyService.assertBusinessAccess` for any query
 * they scope by `businessId` (CLAUDE.md §6, rule 6).
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tenancy: TenancyService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const skipped = this.reflector.getAllAndOverride<boolean | undefined>(SKIP_TENANT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skipped) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const businessId = extractBusinessId(request);
    if (!businessId) return true;

    if (!request.user) {
      throw apiError(401, 'AUTH_REQUIRED', 'Authentication required.');
    }

    await this.tenancy.assertBusinessAccess(request.user, businessId);
    return true;
  }
}

/** First `businessId` found in params, then body, then query string. */
function extractBusinessId(request: AuthenticatedRequest): string | undefined {
  const sources: RequestWithBusiness[] = [request.params, request.body, request.query];

  for (const source of sources) {
    const value = source?.businessId;
    if (typeof value === 'string' && value.length > 0) return value;
  }

  return undefined;
}
