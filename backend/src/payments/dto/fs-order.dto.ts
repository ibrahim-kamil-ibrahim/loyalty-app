import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

/** POST /businesses/:businessId/fs-orders */
export class CreateFsOrderInput {
  @ApiProperty({ example: 'FS-2027-0001', description: 'Hotel-system FS No (Order ID).' })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  fsNo!: string;

  @ApiPropertyOptional({ example: 'Abebe Kebede' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  guestName?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Optional linked WAFA client customer.' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ example: 'Room 204 / 2 nights' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  orderInfo?: string;

  @ApiPropertyOptional({ example: 'OPEN' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  orderStatus?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional({ example: 'MANUAL', description: 'Source/system identifier for future hotel integrations.' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  externalSource?: string;

  @ApiPropertyOptional({ example: 'HMS-ORDER-12345', description: 'Stable external order reference for idempotent import.' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  externalReference?: string;

  @ApiPropertyOptional({ description: 'Optional integration metadata.' })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

/** POST /businesses/:businessId/fs-orders/import */
export class ImportFsOrdersInput {
  @ApiProperty({ type: [CreateFsOrderInput] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => CreateFsOrderInput)
  orders!: CreateFsOrderInput[];
}

/** PATCH /businesses/:businessId/fs-orders/:orderId */
export class UpdateFsOrderInput {
  @ApiPropertyOptional({ example: 'FS-2027-0001' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  fsNo?: string;

  @ApiPropertyOptional({ example: 'Abebe Kebede' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  guestName?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ example: 'Room 204 / 2 nights' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  orderInfo?: string;

  @ApiPropertyOptional({ example: 'OPEN' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  orderStatus?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional({ example: 'HMS-ORDER-12345' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  externalReference?: string;
}

/** GET /businesses/:businessId/fs-orders */
export class FsOrderQuery {
  @ApiPropertyOptional({ description: 'Search by FS No, guest/customer name, phone, order info or external reference.' })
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

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/** POST /businesses/:businessId/payments/:paymentId/fs-order */
export class SelectFsOrderInput {
  @ApiProperty({ format: 'uuid', description: 'Selected FS No record database id.' })
  @IsUUID()
  fsOrderId!: string;
}
