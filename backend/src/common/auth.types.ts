import type { Request } from 'express';
import type { Role } from '../generated/prisma/client.js';

/** What a verified access token contributes to the request. */
export type AuthUser = {
  /** User id (JWT `sub`). */
  sub: string;
  role: Role;
  phone: string;
};

/** Express request with the authenticated user attached by `JwtAuthGuard`. */
export type AuthenticatedRequest = Request & { user?: AuthUser };
