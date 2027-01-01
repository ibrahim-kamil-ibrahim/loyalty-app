import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { normalizeEthiopianPhone } from '../../common/phone.js';
import { PaginationQuery } from '../../common/dto/pagination.query.js';
import { Role } from '../../generated/prisma/client.js';
import {
  CreateFsOrderInput,
  ImportFsOrdersInput,
} from '../../payments/dto/fs-order.dto.js';

/** Blank form fields ("", null, undefined) mean "not provided" for optional inputs. */
function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}

/** POST /admin/owners */
export class RegisterOwnerInput {
  @ApiProperty({ example: 'Ibrahim Kamil', maxLength: 120 })
  @IsString()
  @Length(2, 120)
  fullName!: string;

  @ApiProperty({ example: '+251911000002', description: 'E.164 Ethiopian number.' })
  @Transform(({ value }) => normalizeEthiopianPhone(value))
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an Ethiopian number, e.g. +251911123456 or 0911123456',
  })
  phone!: string;

  @ApiProperty({ example: 'owner@historyhotel.et', description: 'Used to sign in to the web portal.' })
  @IsEmail()
  email!: string;

  @ApiPropertyOptional({
    example: '********',
    minLength: 6,
    maxLength: 128,
    description: 'Optional. When omitted a password is generated and returned once.',
  })
  @IsOptional()
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  password?: string;
}

/**
 * POST /admin/customers — a customer can be registered with the phone number
 * alone; full name and email are optional (the owner "add customer" flow is
 * phone-only too). Empty strings are treated as "not provided" so web forms
 * can post their fields unconditionally.
 *
 * Customers have **no password**: they sign in on mobile with phone + OTP, so
 * no password is generated and none can be supplied here.
 */
export class RegisterCustomerInput {
  @ApiPropertyOptional({ example: 'Ibrahim Kamil', maxLength: 120 })
  @Transform(({ value }) => (isBlank(value) ? undefined : String(value).trim()))
  @IsOptional()
  @IsString()
  @Length(2, 120)
  fullName?: string;

  @ApiProperty({ example: '+251911000002', description: 'E.164 Ethiopian number.' })
  @Transform(({ value }) => normalizeEthiopianPhone(value))
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an Ethiopian number, e.g. +251911123456 or 0911123456',
  })
  phone!: string;

  @ApiPropertyOptional({ example: 'client@example.et' })
  @Transform(({ value }) => (isBlank(value) ? undefined : String(value).trim()))
  @IsOptional()
  @IsEmail()
  email?: string;
}

/** PATCH /admin/owners/:ownerId */
export class UpdateOwnerInput {
  @ApiPropertyOptional({ example: 'Ibrahim Kamil' })
  @IsOptional()
  @IsString()
  @Length(2, 120)
  fullName?: string;

  @ApiPropertyOptional({ example: '+251911000002' })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' && value.length > 0 ? normalizeEthiopianPhone(value) : value,
  )
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an Ethiopian number, e.g. +251911123456 or 0911123456',
  })
  phone?: string;

  @ApiPropertyOptional({ example: 'owner@historyhotel.et' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({
    example: '********',
    minLength: 6,
    maxLength: 128,
    description: 'Sets a new password when provided.',
  })
  @IsOptional()
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  password?: string;

  @ApiPropertyOptional({
    enum: ['ACTIVE', 'SUSPENDED'],
    description: 'Suspending blocks sign-in without touching the ledger.',
  })
  @IsOptional()
  @IsIn(['ACTIVE', 'SUSPENDED'])
  status?: 'ACTIVE' | 'SUSPENDED';
}

/** GET /admin/customers */
export class AdminCustomerQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: Role, description: 'Defaults to CLIENT.' })
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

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

/** GET /admin/fs-orders */
export class AdminFsOrderQuery {
  @ApiPropertyOptional({ format: 'uuid', description: 'Filter to one business.' })
  @IsOptional()
  @IsUUID()
  businessId?: string;

  @ApiPropertyOptional({ description: 'FS No, guest/customer name, phone or order info.' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional({ example: 'OPEN' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

/** POST /admin/fs-orders */
export class AdminCreateFsOrderInput extends CreateFsOrderInput {
  @ApiProperty({ format: 'uuid', description: 'Business that owns this FS No.' })
  @IsUUID()
  businessId!: string;
}

/** POST /admin/fs-orders/import */
export class AdminImportFsOrdersInput extends ImportFsOrdersInput {
  @ApiProperty({ format: 'uuid', description: 'Business that owns these FS No records.' })
  @IsUUID()
  businessId!: string;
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
