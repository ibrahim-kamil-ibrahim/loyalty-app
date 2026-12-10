import { SetMetadata } from '@nestjs/common';

export const SKIP_TENANT_KEY = 'skipTenant';

/**
 * Opt a route out of `TenantGuard` when it carries a `businessId` but is not
 * acting *inside* that business. Use it only for client-facing catalog/join
 * routes whose service re-checks the business itself (active status, etc.).
 */
export const SkipTenant = (): MethodDecorator & ClassDecorator =>
  SetMetadata(SKIP_TENANT_KEY, true);
