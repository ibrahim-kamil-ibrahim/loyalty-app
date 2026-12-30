import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsNumber,
  Min,
  MinLength,
  MaxLength,
  IsUppercase,
  IsUUID,
} from 'class-validator';

/**
 * POST /sms/ingest
 * Owner/Staff SMS payment ingestion endpoint.
 *
 * DTO fields:
 * - businessId: UUID of the business owner is acting for
 * - sender: Raw SMS sender phone number (validated against allowlist in service)
 * - body: Raw SMS body text
 * - receivedAt: ISO timestamp when the SMS was received
 * - amount: Optional pre-parsed ETB amount (validated in service)
 * - phone: Optional pre-normalized E.164 phone number
 * - fullName: Optional pre-extracted full name
 * - txId: Optional pre-extracted transaction ID
 */
export class IngestSmsInput {
  @ApiProperty({ description: 'UUID of the business this SMS applies to' })
  @IsUUID()
  businessId!: string;

  @ApiProperty({ description: 'Raw SMS sender phone number or short code' })
  @IsString()
  sender!: string;

  @ApiProperty({ description: 'Raw SMS body text from the provider' })
  @IsString()
  body!: string;

  @ApiPropertyOptional({ description: 'ISO 8601 timestamp when SMS was received' })
  @IsOptional()
  @IsString()
  receivedAt?: string;

  @ApiPropertyOptional({ description: 'Pre-parsed ETB amount, if already extracted' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  amount?: number;

  @ApiPropertyOptional({ description: 'Pre-normalized E.164 phone number (+2519... / +2517...)' })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional({ description: 'Pre-extracted full name, if present in SMS' })
  @IsOptional()
  @IsString()
  fullName?: string;

  @ApiPropertyOptional({ description: 'Pre-extracted transaction/reference ID' })
  @IsOptional()
  @IsUppercase()
  @IsString()
  txId?: string;

  @ApiPropertyOptional({
    description:
      'Registered owner-app device id (required for automatic EBirr verification).',
  })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  deviceId?: string;
}