import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import type { PrismaService } from '../prisma/prisma.service.js';

export type StaffBinding = {
  /** The staff member's user id (transactions.staff_id references users). */
  staffUserId: string;
  businessId: string;
};

/**
 * Resolve the single business a staff member works for.
 *
 * The token only says "STAFF"; the `staff` row is the authority on *which*
 * business (CLAUDE.md rule 6). A suspended staff row means no access at all.
 */
export async function requireStaffBinding(
  prisma: PrismaService,
  user: AuthUser,
): Promise<StaffBinding> {
  const staff = await prisma.staff.findFirst({
    where: { userId: user.sub, status: 'ACTIVE' },
    select: { businessId: true },
  });

  if (!staff) {
    throw apiError(403, 'STAFF_NOT_BOUND', 'Staff account is not linked to an active business.');
  }

  return { staffUserId: user.sub, businessId: staff.businessId };
}
