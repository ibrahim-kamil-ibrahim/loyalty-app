import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { PaginationQuery } from '../../common/dto/pagination.query.js';
import { Role } from '../../generated/prisma/client.js';

/** GET /admin/customers */
export class AdminCustomerQuery extends PaginationQuery {
  @ApiPropertyOptional({ description: 'Matches phone or email.' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

/** GET /admin/audit-logs */
export class AuditLogQuery extends PaginationQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  actorId?: string;

  @ApiPropertyOptional({ example: 'coins.earned' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  action?: string;

  @ApiPropertyOptional({ example: 'transaction' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  entity?: string;
}

/** POST /admin/notifications/broadcast */
export class BroadcastNotificationInput {
  @ApiProperty({ example: 'Holiday bonus' })
  @IsString()
  @Length(2, 160)
  title!: string;

  @ApiProperty({ example: 'Earn double History Coins this weekend!' })
  @IsString()
  @Length(1, 2_000)
  body!: string;

  @ApiPropertyOptional({
    enum: Role,
    description: 'Only this role receives it. Omit to notify every active user.',
  })
  @IsOptional()
  @IsEnum(Role)
  role?: Role;
}
