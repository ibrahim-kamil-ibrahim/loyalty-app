import { Injectable } from '@nestjs/common';
import { verify } from '@node-rs/argon2';
import { AuditService } from '../audit/audit.service.js';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { deleteUploadedFile } from '../uploads.js';
import type { DeleteAccountInput } from './dto/delete-account.input.js';

/**
 * Account deletion = **anonymization**, not row removal.
 *
 * The ledger is append-only and the wallet/transaction rows must stay
 * consistent, so the user row is kept under a pseudonymous id while all
 * personal data is erased (phone tombstone, email, password, sessions,
 * notifications, device tokens, staff binding). Audit metadata that stored the
 * phone number is scrubbed too.
 */
@Injectable()
export class PrivacyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async deleteAccount(user: AuthUser, input: DeleteAccountInput): Promise<{ deleted: true }> {
    const row = await this.prisma.user.findUnique({ where: { id: user.sub } });
    if (!row || row.deletedAt) {
      throw apiError(404, 'USER_NOT_FOUND', 'User not found.');
    }

    // Password accounts must re-prove ownership; OTP accounts rely on the
    // short-lived access token + typed confirmation.
    if (row.passwordHash) {
      const ok = input.password
        ? await verify(row.passwordHash, input.password).catch(() => false)
        : false;
      if (!ok) {
        throw apiError(401, 'INVALID_CREDENTIALS', 'Password is required to delete this account.');
      }
    }

    const ownedBusinesses = await this.prisma.business.count({ where: { ownerId: user.sub } });
    if (ownedBusinesses > 0) {
      throw apiError(
        409,
        'TRANSFER_BUSINESS_FIRST',
        'Transfer or close your businesses before deleting your account.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.deviceToken.deleteMany({ where: { userId: user.sub } });
      await tx.refreshToken.deleteMany({ where: { userId: user.sub } });
      await tx.notification.deleteMany({ where: { userId: user.sub } });
      await tx.staff.updateMany({ where: { userId: user.sub }, data: { status: 'SUSPENDED' } });
      // Personal income/expense data (entries + private history cascade).
      // Business accounts stay with their businesses.
      await tx.incomeExpenseAccount.deleteMany({
        where: { ownerUserId: user.sub, scope: 'PERSONAL' },
      });

      await tx.user.update({
        where: { id: user.sub },
        data: {
          phone: `deleted:${user.sub}`,
          email: null,
          fullName: null,
          bio: null,
          avatarUrl: null,
          passwordHash: null,
          status: 'DELETED',
          deletedAt: new Date(),
          language: 'EN',
        },
      });

      // Top-level phone fields in this user's audit entries are personal data.
      await tx.$executeRaw`UPDATE audit_logs SET metadata = metadata - 'phone' WHERE actor_id = ${user.sub}::uuid`;
    });

    await deleteUploadedFile(row.avatarUrl);

    this.audit.record({
      actorId: user.sub,
      action: 'account.deleted',
      entity: 'user',
      entityId: user.sub,
      metadata: { retained: ['pseudonymous ledger', 'audit trail'] },
    });

    return { deleted: true };
  }
}
