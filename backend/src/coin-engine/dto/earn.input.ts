import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
import { normalizeEthiopianPhone } from '../../common/phone.js';

/** POST /staff/earn — award coins via client QR token, phone number, or Customer ID. */
export class EarnInput {
  @ApiPropertyOptional({
    description: 'Short-lived client QR token (GET /client/qr), valid for 2 minutes.',
  })
  @IsOptional()
  @IsString()
  @Length(20, 2048)
  clientToken?: string;

  @ApiPropertyOptional({
    example: '+251911123456',
    description: 'Customer Ethiopian phone number (used when customer has no app/QR).',
  })
  @IsOptional()
  @Transform(({ value }) => normalizeEthiopianPhone(value))
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an Ethiopian number, e.g. +251911234567 or 0911234567',
  })
  phone?: string;

  @ApiPropertyOptional({
    example: 'HH-AA001',
    description: 'Business-scoped Customer ID (used instead of QR or phone).',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z]{2}-[A-Z]{2}\d{3}$/, {
    message: 'customerCode must be a valid Customer ID like HH-AA001',
  })
  customerCode?: string;

  @ApiProperty({ example: '250.00', description: 'ETB amount, at most 2 decimals.' })
  @Matches(/^\d{1,10}(\.\d{1,2})?$/, { message: 'amountEtb must be a decimal amount like 250 or 250.50' })
  amountEtb!: string;

  @ApiProperty({
    example: '9f1c2f7e-8b3a-4d1e-9c55-0f7d2a6b1e44',
    description: 'Client-generated retry key; a repeat returns the original result.',
  })
  @IsString()
  @Length(8, 80)
  idempotencyKey!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Optional link to a scanned/manual payment. Requires explicit owner approval to avoid double-earning.',
  })
  @IsOptional()
  @IsUUID()
  paymentId?: string;
}
