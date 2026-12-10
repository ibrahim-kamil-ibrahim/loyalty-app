import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { TransactionType } from '../../generated/prisma/client.js';

export class TransactionParty {
  @ApiProperty() id!: string;
  @ApiProperty() phone!: string;
}

export class TransactionResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['EARN', 'REDEEM', 'ADJUST', 'EXPIRE'] }) type!: TransactionType;
  @ApiProperty({ example: 20, description: 'Signed coins.' }) coins!: number;
  @ApiPropertyOptional({ nullable: true, example: '2000.00' }) amountEtb!: string | null;
  @ApiProperty({ type: TransactionParty }) customer!: TransactionParty;
  @ApiPropertyOptional({ type: TransactionParty, nullable: true }) staff!: TransactionParty | null;
  @ApiPropertyOptional({ nullable: true }) referenceId!: string | null;
  @ApiProperty() createdAt!: string;
}
