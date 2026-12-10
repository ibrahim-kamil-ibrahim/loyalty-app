import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length, Matches } from 'class-validator';

/** POST /staff/earn — award coins for an ETB amount after scanning a client QR. */
export class EarnInput {
  @ApiProperty({
    description: 'Short-lived client QR token (GET /client/qr), valid for 2 minutes.',
  })
  @IsString()
  @Length(20, 2048)
  clientToken!: string;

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
}
