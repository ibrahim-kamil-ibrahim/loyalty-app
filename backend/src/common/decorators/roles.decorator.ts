import { SetMetadata } from '@nestjs/common';
import type { Role } from '../../generated/prisma/client.js';

export const ROLES_KEY = 'roles';

/**
 * Restrict a route to the given roles, e.g.
 * `@Roles(Role.OWNER, Role.SUPER_ADMIN)`.
 *
 * Roles are checked by the global `RolesGuard`. No `@Roles` means "any
 * authenticated user" — never "public".
 */
export const Roles = (...roles: Role[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);
