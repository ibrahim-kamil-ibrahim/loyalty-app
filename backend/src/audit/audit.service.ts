import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export type AuditEntry = {
  /** Acting user id. Null for system/anonymous events. */
  actorId?: string | null;
  /** Dotted event name, e.g. `auth.login`, `business.approved`. */
  action: string;
  /** Entity type the event describes, e.g. `user`, `business`. */
  entity: string;
  entityId?: string | null;
  /** Free-form context: before/after, IP, user agent, requestId, reason. */
  metadata?: Record<string, unknown>;
};

/** Field mapping shared by the fire-and-forget writer and in-transaction audit. */
export function auditData(entry: AuditEntry): Prisma.AuditLogCreateInput {
  return {
    actorId: entry.actorId ?? null,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId ?? null,
    metadata: (entry.metadata ?? {}) as Prisma.InputJsonValue,
  };
}

/**
 * One audit writer for the whole API (CLAUDE.md §Audit helper).
 *
 * `record` is fire-and-forget: an audit failure must never break the business
 * flow, so it logs and swallows the error. Coin movements are the exception:
 * inside their ledger transaction they write the audit row directly with
 * `auditData(...)` so both commit or neither does.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  record(entry: AuditEntry): void {
    void this.prisma.auditLog.create({ data: auditData(entry) }).catch((error: unknown) => {
      this.logger.error(
        `audit write failed: ${entry.action}`,
        error instanceof Error ? error.stack : String(error),
      );
    });
  }
}
