import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, Length } from 'class-validator';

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
