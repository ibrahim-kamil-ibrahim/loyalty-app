import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
import { normalizeEthiopianPhone } from '../../common/phone.js';

/** POST /client/redemptions — reserve a service and get a 5-minute code. */
export class RedemptionRequestInput {
  @ApiProperty({ example: '3f0b9a52-6f0e-4b7a-9a1e-2c8d5e4f7b11' })
  @IsUUID()
  serviceId!: string;

  @ApiProperty({
    example: 'b7d2a1c9-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
    description: 'Client-generated retry key; a repeat returns the same code.',
  })
  @IsString()
  @Length(8, 80)
  idempotencyKey!: string;
}

/** POST /staff/redemptions/confirm — staff turns a code into a real deduction. */
export class RedemptionConfirmInput {
  @ApiProperty({ example: 'K7M2PQX4TA', description: 'Code shown on the client device.' })
  @IsString()
  @Length(6, 32)
  code!: string;

  @ApiPropertyOptional({
    description: 'Optional retry key: a repeated confirm returns the original result.',
  })
  @IsOptional()
  @IsString()
  @Length(8, 80)
  idempotencyKey?: string;
}

/** POST /staff/redemptions/phone-request — send a 6-digit redeem OTP to a phone or customerCode customer. */
export class PhoneRedemptionRequestInput {
  @ApiPropertyOptional({ example: '+251911123456' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' && value.trim() ? normalizeEthiopianPhone(value) : undefined))
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an Ethiopian number, e.g. +251911234567 or 0911234567',
  })
  phone?: string;

  @ApiPropertyOptional({ example: 'HH-AA001', description: 'Per-business customer ID' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z]{2}-[A-Z]{2}\d{3}$/, {
    message: 'customerCode must match e.g. HH-AA001',
  })
  customerCode?: string;

  @ApiProperty({ example: '3f0b9a52-6f0e-4b7a-9a1e-2c8d5e4f7b11' })
  @IsUUID()
  serviceId!: string;
}

/** POST /staff/redemptions/phone-confirm — verify OTP and debit coins for a phone or customerCode customer. */
export class PhoneRedemptionConfirmInput {
  @ApiPropertyOptional({ example: '+251911123456' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' && value.trim() ? normalizeEthiopianPhone(value) : undefined))
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an Ethiopian number, e.g. +251911234567 or 0911234567',
  })
  phone?: string;

  @ApiPropertyOptional({ example: 'HH-AA001', description: 'Per-business customer ID' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z]{2}-[A-Z]{2}\d{3}$/, {
    message: 'customerCode must match e.g. HH-AA001',
  })
  customerCode?: string;

  @ApiProperty({ example: '3f0b9a52-6f0e-4b7a-9a1e-2c8d5e4f7b11' })
  @IsUUID()
  serviceId!: string;

  @ApiProperty({ example: '483921', description: 'Six-digit SMS code read by the customer.' })
  @Matches(/^\d{6}$/, { message: 'code must be exactly 6 digits' })
  code!: string;

  @ApiProperty({ example: 'b7d2a1c9-5e4f-4a3b-8c2d-1e0f9a8b7c6d' })
  @IsString()
  @Length(8, 80)
  idempotencyKey!: string;
}
