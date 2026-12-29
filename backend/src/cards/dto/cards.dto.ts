import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const CARD_DESIGN_TEMPLATES = ['navy-gold', 'emerald-gold', 'obsidian-gold'] as const;
export type CardDesignTemplate = (typeof CARD_DESIGN_TEMPLATES)[number];

export class GenerateCardsInput {
  @ApiProperty({ minimum: 1, maximum: 200, example: 20 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  count!: number;

  @ApiPropertyOptional({ enum: CARD_DESIGN_TEMPLATES, default: 'navy-gold' })
  @IsOptional()
  @IsIn(CARD_DESIGN_TEMPLATES)
  designTemplate?: CardDesignTemplate;

  @ApiPropertyOptional({ description: 'Uploaded front design image path (/uploads/...).' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  frontImageUrl?: string;

  @ApiPropertyOptional({ description: 'Uploaded back design image path (/uploads/...).' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  backImageUrl?: string;

  @ApiPropertyOptional({ example: '1.00', description: 'ETB required per 1 coin on prepaid card load.' })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/, { message: 'etbPerCoin must be a positive decimal like 1 or 100.00.' })
  etbPerCoin?: string;

  @ApiPropertyOptional({ example: '1.00', description: 'Base multiplier applied to prepaid card load.' })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/, { message: 'bonusMultiplier must be a positive decimal like 1 or 1.50.' })
  bonusMultiplier?: string;
}

export class UpdateAdminCardInput {
  @ApiPropertyOptional({ enum: CARD_DESIGN_TEMPLATES })
  @IsOptional()
  @IsIn(CARD_DESIGN_TEMPLATES)
  designTemplate?: CardDesignTemplate;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  frontImageUrl?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  backImageUrl?: string | null;

  @ApiPropertyOptional({ enum: ['GENERATED', 'ACTIVE', 'DISABLED'] })
  @IsOptional()
  @IsIn(['GENERATED', 'ACTIVE', 'DISABLED'])
  status?: 'GENERATED' | 'ACTIVE' | 'DISABLED';

  @ApiPropertyOptional({ example: '1.00' })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/, { message: 'etbPerCoin must be a positive decimal like 1 or 100.00.' })
  etbPerCoin?: string;

  @ApiPropertyOptional({ example: '1.00' })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/, { message: 'bonusMultiplier must be a positive decimal like 1 or 1.50.' })
  bonusMultiplier?: string;
}

export class UpdateBusinessLogoInput {
  @ApiPropertyOptional({ nullable: true, description: 'Uploaded business logo path (/uploads/...).' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  logoUrl?: string | null;
}

export class UploadCardDesignResponse {
  @ApiProperty()
  imageUrl!: string;
}

export class DeleteCardsResponse {
  @ApiProperty()
  deletedCount!: number;
}

export class AssignCardInput {
  @ApiProperty({ example: 'LC-8F3A-9012' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  cardCode!: string;

  @ApiProperty({ example: 'Abebe Kebede' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  fullName!: string;

  @ApiProperty({ example: '0911223344' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  phone!: string;

  @ApiProperty({ example: '500.00', description: 'Initial purchase/load amount in ETB (0 or positive decimal).' })
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/, { message: 'amountEtb must be a non-negative decimal like 0 or 500.00.' })
  amountEtb!: string;
}

export class UpdateCardStatusInput {
  @ApiProperty({ enum: ['ACTIVE', 'DISABLED'] })
  @IsIn(['ACTIVE', 'DISABLED'])
  status!: 'ACTIVE' | 'DISABLED';
}

export class UpdateCardAmountInput {
  @ApiProperty({
    description:
      'New ETB amount loaded on the card. The coin difference is applied to the customer wallet.',
    example: '450.00',
  })
  @Matches(/^\d+(\.\d{1,2})?$/, {
    message: 'amountEtb must be a non-negative decimal like 0 or 500.00.',
  })
  amountEtb!: string;
}

export class TransferCoinsInput {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  businessId!: string;

  @ApiProperty({ example: '0911223344' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  recipientPhone!: string;

  @ApiProperty({ minimum: 1, maximum: 100000, example: 5 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  coins!: number;
}

export class PhysicalCardResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  businessId!: string;

  @ApiProperty()
  businessName!: string;

  @ApiPropertyOptional({ nullable: true })
  businessLogoUrl!: string | null;

  @ApiProperty()
  cardCode!: string;

  @ApiProperty()
  qrToken!: string;

  @ApiProperty({ enum: CARD_DESIGN_TEMPLATES })
  designTemplate!: string;

  @ApiPropertyOptional({ nullable: true })
  frontImageUrl!: string | null;

  @ApiPropertyOptional({ nullable: true })
  backImageUrl!: string | null;

  @ApiProperty({ example: '100.00' })
  etbPerCoin!: string;

  @ApiProperty({ example: '1.00' })
  bonusMultiplier!: string;

  @ApiProperty({ enum: ['GENERATED', 'ACTIVE', 'DISABLED'] })
  status!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  customerId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  customerName!: string | null;

  @ApiPropertyOptional({ nullable: true })
  customerPhone!: string | null;

  @ApiPropertyOptional({ nullable: true })
  walletBalance!: number | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'ETB amount loaded when the card was assigned; null while unassigned.',
  })
  loadedAmountEtb!: string | null;

  @ApiPropertyOptional({ nullable: true })
  assignedAt!: string | null;

  @ApiProperty()
  createdAt!: string;
}

export class AssignCardResponse {
  @ApiProperty({ type: PhysicalCardResponse })
  card!: PhysicalCardResponse;

  @ApiProperty()
  coinsLoaded!: number;

  @ApiProperty()
  walletBalance!: number;

  @ApiProperty()
  smsStatus!: string;
}

export class UpdateCardAmountResponse {
  @ApiProperty({ type: PhysicalCardResponse })
  card!: PhysicalCardResponse;

  @ApiProperty({
    description: 'Signed coin change applied to the customer wallet (0 when unchanged).',
    example: -2,
  })
  coinsDelta!: number;
}

export class TransferCoinsResponse {
  @ApiProperty()
  transferId!: string;

  @ApiProperty({ format: 'uuid' })
  businessId!: string;

  @ApiProperty()
  recipientPhone!: string;

  @ApiProperty()
  coins!: number;

  @ApiProperty({ description: '10% transfer fee charged to the sender.' })
  fee!: number;

  @ApiProperty({ description: 'Total coins debited from the sender (coins + fee).' })
  totalDebited!: number;

  @ApiProperty()
  senderBalance!: number;
}
