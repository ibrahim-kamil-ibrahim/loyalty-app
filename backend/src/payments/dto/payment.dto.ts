import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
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
  MinLength,
} from 'class-validator';
import { PaymentStatus } from '../../generated/prisma/client.js';

/** POST /businesses/:businessId/payments */
export class IngestPaymentInput {
  @ApiProperty({ example: 'telebirr', description: 'Registered provider id.' })
  @IsString()
  @MaxLength(40)
  providerId!: string;

  @ApiPropertyOptional({ example: 'Telebirr' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  providerName?: string;

  @ApiProperty({ example: 'Telebirr', description: 'SMS sender id / short code.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  senderId!: string;

  @ApiPropertyOptional({ example: 'TB123456789', description: 'Provider transaction reference.' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  transactionRef?: string;

  @ApiProperty({ example: '500.00', description: 'Exact ETB amount (positive, <= 2 decimals).' })
  @Matches(/^\d{1,10}(\.\d{1,2})?$/, { message: 'amountEtb must be a decimal like 500 or 500.50' })
  amountEtb!: string;

  @ApiProperty({ example: '2026-12-28T10:15:00.000Z' })
  @IsDateString()
  transactionAt!: string;

  @ApiPropertyOptional({ example: '2026-12-28T10:15:05.000Z' })
  @IsOptional()
  @IsDateString()
  receivedAt?: string;

  @ApiPropertyOptional({ example: '0911223344' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  customerPhone?: string;

  @ApiPropertyOptional({ example: 'Abebe Kebede' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  customerName?: string;

  @ApiPropertyOptional({ example: 'History Hotel / 1000123456789' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  merchantInfo?: string;

  @ApiPropertyOptional({ description: 'Optional SMS text for audit; keep retained briefly.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  rawSms?: string;

  @ApiPropertyOptional({ enum: ['CREDIT', 'DEBIT'], default: 'CREDIT' })
  @IsOptional()
  @IsIn(['CREDIT', 'DEBIT'])
  direction?: 'CREDIT' | 'DEBIT';

  @ApiPropertyOptional({ enum: ['SUCCESS', 'FAILED', 'REVERSED', 'PENDING'], default: 'SUCCESS' })
  @IsOptional()
  @IsIn(['SUCCESS', 'FAILED', 'REVERSED', 'PENDING'])
  statusHint?: 'SUCCESS' | 'FAILED' | 'REVERSED' | 'PENDING';

  @ApiPropertyOptional({
    description:
      'Client-generated per-notification id used when no transaction reference exists. Never used for auto-reward.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  clientKey?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'When true and the payment is VERIFIED + matched, reward immediately.',
  })
  @IsOptional()
  @IsBoolean()
  autoProcess?: boolean;

  @ApiPropertyOptional({ description: 'Parser version for audit metadata.' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  parserVersion?: string;
}

/** GET /businesses/:businessId/payments */
export class PaymentQuery {
  @ApiPropertyOptional({ enum: PaymentStatus })
  @IsOptional()
  @IsIn(Object.values(PaymentStatus))
  status?: PaymentStatus;

  @ApiPropertyOptional({ enum: ['VERIFIED', 'PENDING', 'UNMATCHED', 'FAILED', 'DUPLICATE', 'IGNORED'] })
  @IsOptional()
  @IsIn(['VERIFIED', 'PENDING', 'UNMATCHED', 'FAILED', 'DUPLICATE', 'IGNORED'])
  tab?: 'VERIFIED' | 'PENDING' | 'UNMATCHED' | 'FAILED' | 'DUPLICATE' | 'IGNORED';

  @ApiPropertyOptional({ description: 'Matches customer name/phone, ref, provider name, amount.' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  providerId?: string;

  @ApiPropertyOptional({ description: 'ISO date-time lower bound on receivedAt.' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'ISO date-time upper bound on receivedAt.' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/** POST /businesses/:businessId/payments/:paymentId/match */
export class MatchPaymentInput {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ example: '0911223344' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'When true and the payment is already VERIFIED, reward immediately after matching.',
  })
  @IsOptional()
  @IsBoolean()
  autoProcess?: boolean;
}

/** POST /businesses/:businessId/payments/:paymentId/verify */
export class VerifyPaymentInput {
  @ApiProperty({ description: 'Owner decision after manual review.' })
  @IsBoolean()
  approved!: boolean;

  @ApiPropertyOptional({ example: 'Checked bank statement.' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'When true and the payment is already matched, reward immediately after approval.',
  })
  @IsOptional()
  @IsBoolean()
  autoProcess?: boolean;
}

/** POST /businesses/:businessId/payments/:paymentId/ignore */
export class IgnorePaymentInput {
  @ApiProperty({ example: 'Personal transfer, not a customer payment.' })
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason!: string;
}

export class PaymentResponse {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty() providerId!: string;
  @ApiProperty() providerName!: string;
  @ApiProperty() senderId!: string;
  @ApiPropertyOptional({ nullable: true }) transactionRef!: string | null;
  @ApiProperty({ example: '500.00' }) amountEtb!: string;
  @ApiProperty() transactionAt!: string;
  @ApiProperty() receivedAt!: string;
  @ApiPropertyOptional({ nullable: true }) customerPhone!: string | null;
  @ApiPropertyOptional({ nullable: true }) customerName!: string | null;
  @ApiPropertyOptional({ nullable: true }) merchantInfo!: string | null;
  @ApiProperty({ enum: PaymentStatus }) status!: PaymentStatus;
  @ApiProperty() verificationStatus!: string;
  @ApiProperty() matchStatus!: string;
  @ApiProperty() rewardStatus!: string;
  @ApiPropertyOptional({ nullable: true }) customerId!: string | null;
  @ApiPropertyOptional({ nullable: true }) customerCode!: string | null;
  @ApiPropertyOptional({ nullable: true }) walletBalance!: number | null;
  @ApiPropertyOptional({ nullable: true }) transactionId!: string | null;
  @ApiProperty() coinsAwarded!: number;
  @ApiPropertyOptional({ nullable: true }) duplicateOfId!: string | null;
  @ApiPropertyOptional({ nullable: true }) failureReason!: string | null;
  @ApiPropertyOptional({ nullable: true }) resolutionNote!: string | null;
  @ApiProperty() hasRawSms!: boolean;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
}

export class PaymentIngestResponse {
  @ApiProperty({ type: PaymentResponse }) payment!: PaymentResponse;
  @ApiProperty() duplicate!: boolean;
  @ApiPropertyOptional({ nullable: true }) rewardCoins!: number | null;
  @ApiPropertyOptional({ nullable: true }) rewardError!: string | null;
}

export class PaymentRewardResponse {
  @ApiProperty({ type: PaymentResponse }) payment!: PaymentResponse;
  @ApiProperty() coinsAwarded!: number;
  @ApiProperty({ example: '5' }) balanceAfter!: string;
  @ApiProperty() alreadyRewarded!: boolean;
}
