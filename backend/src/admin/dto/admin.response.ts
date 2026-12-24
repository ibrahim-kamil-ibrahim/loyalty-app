import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { Language, Role, UserStatus } from '../../generated/prisma/client.js';
import { UserResponse } from '../../auth/dto/user.response.js';

export class AdminStatsResponse {
  @ApiProperty({ example: { total: 3, pending: 1, active: 2, suspended: 0 } })
  businesses!: { total: number; pending: number; active: number; suspended: number };

  @ApiProperty({ example: { total: 8, clients: 4, staff: 2, owners: 1, superAdmins: 1 } })
  users!: { total: number; clients: number; staff: number; owners: number; superAdmins: number };

  @ApiProperty({ example: { issued: 320, redeemed: 75, expired: 10, outstanding: 235 } })
  coins!: { issued: number; redeemed: number; expired: number; outstanding: number };

  @ApiProperty({ example: { pending: 1, used: 2, cancelled: 0, expired: 1 } })
  redemptions!: { pending: number; used: number; cancelled: number; expired: number };

  @ApiProperty({ example: { open: 2, resolved: 5 } })
  fraudFlags!: { open: number; resolved: number };
}

export class AdminCustomerResponse {
  @ApiProperty() id!: string;
  @ApiProperty() phone!: string;
  @ApiPropertyOptional({ nullable: true }) email!: string | null;
  @ApiPropertyOptional({ nullable: true }) fullName!: string | null;
  @ApiProperty({ enum: ['CLIENT', 'STAFF', 'OWNER', 'SUPER_ADMIN'] }) role!: Role;
  @ApiProperty({ enum: ['EN', 'AM', 'OM', 'SO'] }) language!: Language;
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED'] }) status!: UserStatus;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ example: 2, description: 'Wallets (businesses joined).' }) wallets!: number;
  @ApiProperty({ example: 77, description: 'Sum of cached balances across businesses.' })
  totalCoins!: number;
}

export class BroadcastResponse {
  @ApiProperty({ example: 12, description: 'Notification rows created.' }) sent!: number;
}

/** POST /admin/owners/:ownerId/reset-password */
export class TemporaryPasswordResponse {
  @ApiProperty({ example: 'Xk3m9Qz1pL', description: 'Shown once; only the hash is stored.' })
  temporaryPassword!: string;
}

/** POST /admin/owners — the profile plus the generated password (shown once). */
export class OwnerCreatedResponse extends UserResponse {
  @ApiPropertyOptional({
    example: 'Xk3m9Qz1pL',
    description: 'Only present when the password was generated; it is never stored in plain text.',
  })
  temporaryPassword?: string;
}

export class AuditLogResponse {
  @ApiProperty() id!: string;
  @ApiPropertyOptional({ nullable: true }) actorId!: string | null;
  @ApiProperty() action!: string;
  @ApiProperty() entity!: string;
  @ApiPropertyOptional({ nullable: true }) entityId!: string | null;
  @ApiProperty() metadata!: Record<string, unknown>;
  @ApiProperty() createdAt!: string;
}

export class RoleSummary {
  @ApiProperty({ enum: ['CLIENT', 'STAFF', 'OWNER', 'SUPER_ADMIN'] }) role!: Role;
  @ApiProperty() count!: number;
}
