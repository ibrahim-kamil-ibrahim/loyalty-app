import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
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

  @ApiPropertyOptional({
    example: '2026-12-28',
    description: 'Addis calendar date when the SMS has a date but no clock time.',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'transactionDate must be YYYY-MM-DD' })
  transactionDate?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'True when the SMS has a date but no clock time; compare calendar date only.',
  })
  @IsOptional()
  @IsBoolean()
  transactionTimeUnknown?: boolean;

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

  @ApiPropertyOptional({
    example: '1*******9123',
    description: 'Masked payer account digits parsed from the SMS when present.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  payerAccountMasked?: string;

  @ApiPropertyOptional({ example: 'History Hotel' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  receiverName?: string;

  @ApiPropertyOptional({
    example: '1*******6789',
    description: 'Full or masked receiving account parsed from the SMS/receipt.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  receiverAccount?: string;

  @ApiPropertyOptional({
    example: 'TEST HOTEL',
    description:
      'Optional "by <name>" sender hint. Never used as a customer identity; only checked against business names.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  senderName?: string;

  @ApiPropertyOptional({
    example: 'https://receipt.zamzambank.com.et/...',
    description:
      'Official receipt link found in the SMS. Only the backend may fetch it, and only when the provider host is confirmed and enabled.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  receiptUrl?: string;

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

  @ApiPropertyOptional({
    enum: ['CREDIT', 'DEBIT'],
    description:
      'Older app versions may omit this. Omitted is treated as legacy CREDIT; explicit DEBIT is rejected.',
  })
  @IsOptional()
  @IsIn(['CREDIT', 'DEBIT'])
  direction?: 'CREDIT' | 'DEBIT';

  @ApiPropertyOptional({
    enum: ['SUCCESS', 'FAILED', 'REVERSED', 'PENDING'],
    description:
      'Older app versions may omit this. Omitted is treated as legacy SUCCESS; explicit FAILED/REVERSED/PENDING is rejected.',
  })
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
    example: 'a3f1...64 hex chars',
    description:
      'SHA-256 of normalized sender id + normalized SMS body from the phone for reference-less payments. Only the hash is uploaded.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[a-fA-F0-9]{64}$/, { message: 'smsFingerprint must be a 64-character SHA-256 hex digest' })
  smsFingerprint?: string;

  @ApiPropertyOptional({
    description:
      'True when the SMS contains a timestamp, balance or other distinguishing value so identical texts cannot represent two different payments.',
  })
  @IsOptional()
  @IsBoolean()
  smsDistinctive?: boolean;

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

  @ApiPropertyOptional({
    enum: ['INCOMING_PAYMENT', 'OUTGOING_PAYMENT', 'PAYMENT_REVERSAL', 'PAYMENT_FAILED', 'UNKNOWN'],
    description: 'Client parser classification; only INCOMING_PAYMENT may enter the reward workflow.',
  })
  @IsOptional()
  @IsIn(['INCOMING_PAYMENT', 'OUTGOING_PAYMENT', 'PAYMENT_REVERSAL', 'PAYMENT_FAILED', 'UNKNOWN'])
  classification?:
    | 'INCOMING_PAYMENT'
    | 'OUTGOING_PAYMENT'
    | 'PAYMENT_REVERSAL'
    | 'PAYMENT_FAILED'
    | 'UNKNOWN';

  @ApiPropertyOptional({ example: 'ebirr-kaafi-ref-confirmed-v1' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  parserTemplate?: string;

  @ApiPropertyOptional({ example: 0.99, minimum: 0, maximum: 1 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  parserConfidence?: number;

  @ApiPropertyOptional({ example: 'MISSING_DATE' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  parserReason?: string;

  @ApiPropertyOptional({ example: 'ETB' })
  @IsOptional()
  @IsString()
  @MaxLength(8)
  currency?: string;

  @ApiPropertyOptional({
    description:
      'Registered owner-app device id. Required for automatic EBirr/Telebirr receiver/device evidence.',
  })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  deviceId?: string;
}

/** POST /businesses/:businessId/payments/devices */
export class RegisterPaymentDeviceInput {
  @ApiProperty({ example: 'telebirr', enum: ['ebirr', 'telebirr'] })
  @IsIn(['ebirr', 'telebirr'])
  providerId!: 'ebirr' | 'telebirr';

  @ApiProperty({ example: 'device-uuid-or-random-hex' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  deviceId!: string;
}

export class PaymentDeviceResponse {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  providerId!: string;

  @ApiProperty()
  active!: boolean;

  @ApiProperty()
  registeredAt!: string;
}

/** POST /businesses/:businessId/payments/sms-reviews */
export class CreateSmsReviewInput {
  @ApiProperty({ example: 'EBIRR' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  senderId!: string;

  @ApiProperty({ description: 'Original SMS body held for owner review (max 2000 chars).' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  rawSms!: string;

  @ApiPropertyOptional({ example: '2026-12-30T15:14:35.000Z' })
  @IsOptional()
  @IsDateString()
  receivedAt?: string;

  @ApiPropertyOptional({ example: 'ebirr' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  providerId?: string;
}

export class ResolveSmsReviewInput {
  @ApiProperty({ enum: ['REVIEWED', 'IGNORED'] })
  @IsIn(['REVIEWED', 'IGNORED'])
  status!: 'REVIEWED' | 'IGNORED';

  @ApiPropertyOptional({ example: 'Owner reviewed and logged manually.' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class SmsReviewResponse {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiPropertyOptional({ nullable: true }) providerId!: string | null;
  @ApiProperty() senderId!: string;
  @ApiProperty() rawSms!: string;
  @ApiProperty() receivedAt!: string;
  @ApiProperty() classification!: string;
  @ApiPropertyOptional({ nullable: true }) reason!: string | null;
  @ApiPropertyOptional({ nullable: true }) matchedTemplate!: string | null;
  @ApiPropertyOptional({ nullable: true }) parserConfidence!: number | null;
  @ApiProperty() status!: string;
  @ApiPropertyOptional({ nullable: true }) resolutionNote!: string | null;
  @ApiPropertyOptional({ nullable: true }) reviewedById!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
}

export class SmsReviewListResponse {
  @ApiProperty({ type: [SmsReviewResponse] })
  data!: SmsReviewResponse[];
}

/** POST /businesses/:businessId/payments/scan */
export class ScanPaymentInput {
  @ApiProperty({ enum: ['QR', 'OCR', 'MANUAL'] })
  @IsIn(['QR', 'OCR', 'MANUAL'])
  captureType!: 'QR' | 'OCR' | 'MANUAL';

  @ApiProperty({ example: 'cbe' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  providerId!: string;

  @ApiPropertyOptional({ example: 'FT261229ABCD' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  transactionRef?: string;

  @ApiProperty({ example: '500.00' })
  @Matches(/^\d{1,10}(\.\d{1,2})?$/, { message: 'amountEtb must be a decimal like 500 or 500.50' })
  amountEtb!: string;

  @ApiPropertyOptional({ example: '2026-12-29T10:28:00.000Z' })
  @IsOptional()
  @IsDateString()
  transactionAt?: string;

  @ApiPropertyOptional({ example: 'Abebe Kebede' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  payerName?: string;

  @ApiPropertyOptional({ example: '0911223344' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  payerPhone?: string;

  @ApiPropertyOptional({ example: '1*******9123' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  payerAccountMasked?: string;

  @ApiPropertyOptional({ example: 'History Hotel' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  receiverName?: string;

  @ApiPropertyOptional({ example: '1*******1234' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  receiverAccount?: string;

  @ApiPropertyOptional({
    example: 'https://mbreciept.cbe.com.et/v2-TESTTOKEN',
    description:
      'Receipt link taken from SMS/photo/QR. Stored for owner display only; the app never opens it automatically.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  receiptUrl?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ example: '0911223344', description: 'Customer phone instead of customerId.' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  customerPhone?: string;

  @ApiPropertyOptional({ example: 'HH-AA001', description: 'Customer code instead of customerId.' })
  @IsOptional()
  @IsString()
  @MaxLength(24)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  customerCode?: string;

  @ApiPropertyOptional({
    enum: ['SHARE', 'PASTE'],
    description:
      'Optional client input channel for scan-form submissions. Content remains untrusted SCAN/MANUAL input; no SMS match is implied.',
  })
  @IsOptional()
  @IsIn(['SHARE', 'PASTE'])
  inputSource?: 'SHARE' | 'PASTE';

  @ApiPropertyOptional({
    enum: ['CUSTOMER_PAYER_EVIDENCE', 'OWNER_RECEIVER_EVIDENCE'],
    description:
      'Dual-SMS evidence role. Customer outgoing payer screenshots are accepted as pending evidence, never verified or rewarded on their own.',
  })
  @IsOptional()
  @IsIn(['CUSTOMER_PAYER_EVIDENCE', 'OWNER_RECEIVER_EVIDENCE'])
  evidenceRole?: 'CUSTOMER_PAYER_EVIDENCE' | 'OWNER_RECEIVER_EVIDENCE';

  @ApiPropertyOptional({
    default: false,
    description: 'Owner auto-process setting accepted by scan submissions; off by default.',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  autoProcess?: boolean;

  @ApiProperty({ example: 'scan-9f1c2f7e-8b3a-4d1e-9c55' })
  @IsString()
  @MinLength(8)
  @MaxLength(80)
  idempotencyKey!: string;
}

export class PaymentCandidateResponse {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty() providerId!: string;
  @ApiProperty() providerName!: string;
  @ApiPropertyOptional({ nullable: true }) transactionRef!: string | null;
  @ApiProperty() amountEtb!: string;
  @ApiProperty() transactionAt!: string;
  @ApiProperty() receivedAt!: string;
  @ApiPropertyOptional({ nullable: true }) customerId!: string | null;
  @ApiPropertyOptional({ nullable: true }) customerName!: string | null;
  @ApiProperty() status!: string;
  @ApiProperty() verificationStatus!: string;
  @ApiProperty() source!: string;
  @ApiProperty() smsMatched!: boolean;
  @ApiProperty() scanStatus!: string;
}

/** POST /businesses/:businessId/payments/:paymentId/link-candidate */
export class LinkPaymentCandidateInput {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  targetPaymentId!: string;
}

/** Receiving account configuration */
export class ReceivingAccountInput {
  @ApiProperty({ example: 'cbe' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  providerId!: string;

  @ApiProperty({ example: 'History Hotel' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  receiverName!: string;

  @ApiProperty({ example: '1000123456789' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  accountNumber!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateReceivingAccountInput {
  @ApiPropertyOptional({ example: 'telebirr' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  providerId?: string;

  @ApiPropertyOptional({ example: 'History Hotel' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  receiverName?: string;

  @ApiPropertyOptional({ example: '1000123456789' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  accountNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class ReceivingAccountResponse {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty() providerId!: string;
  @ApiProperty() receiverName!: string;
  @ApiProperty({ example: '****6789' }) accountMasked!: string;
  @ApiProperty() active!: boolean;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
}

/** GET /businesses/:businessId/payments */
export class PaymentQuery {
  @ApiPropertyOptional({ enum: PaymentStatus })
  @IsOptional()
  @IsIn(Object.values(PaymentStatus))
  status?: PaymentStatus;

  @ApiPropertyOptional({
    enum: [
      'NOT_PROVIDED',
      'PENDING',
      'PROCESSING',
      'MATCHED',
      'MISMATCHED',
      'MANUAL_REVIEW',
      'OCR_FAILED',
    ],
    description: 'Optional evidence status filter for owner evidence review.',
  })
  @IsOptional()
  @IsIn([
    'NOT_PROVIDED',
    'PENDING',
    'PROCESSING',
    'MATCHED',
    'MISMATCHED',
    'MANUAL_REVIEW',
    'OCR_FAILED',
  ])
  evidenceStatus?: string;

  @ApiPropertyOptional({
    description: 'When true, returns only payments with uploaded evidence.',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  hasEvidence?: boolean;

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

  @ApiPropertyOptional({
    description:
      'Owner-retyped transaction reference from their bank/wallet account. Required when approving a SCAN/MANUAL payment with no SMS match.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  confirmedReference?: string;

  @ApiPropertyOptional({
    example: '500.00',
    description:
      'Owner-retyped exact amount from their bank/wallet account. Required when approving a SCAN/MANUAL payment with no SMS match.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(24)
  confirmedAmountEtb?: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'Explicit confirmation that this is a separate payment from the same customer\'s rewarded payment(s) within 30 days.',
  })
  @IsOptional()
  @IsBoolean()
  confirmPriorRewardedPayment?: boolean;
}

/** POST /businesses/:businessId/payments/:paymentId/process */
export class ProcessPaymentInput {
  @ApiPropertyOptional({
    default: false,
    description:
      'Explicit owner confirmation that this held SMS is a separate payment from a similar scan. Required when the payment was held with SIMILAR_SCAN_PAYMENT_FOUND.',
  })
  @IsOptional()
  @IsBoolean()
  confirmSeparatePayment?: boolean;
}

/** POST /businesses/:businessId/payments/:paymentId/ignore */
export class IgnorePaymentInput {
  @ApiProperty({ example: 'Personal transfer, not a customer payment.' })
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason!: string;
}

/** POST /businesses/:businessId/payments/:paymentId/reverse */
export class ReversePaymentInput {
  @ApiProperty({ example: 'Matched to wrong customer.' })
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason!: string;
}

/** PATCH /businesses/:businessId/payments/settings */
export class UpdatePaymentSettingsInput {
  @ApiProperty({ example: '1000.00' })
  @Matches(/^\d{1,10}(\.\d{1,2})?$/, {
    message: 'maxNameMatchAmountEtb must be a decimal like 1000 or 1000.00',
  })
  maxNameMatchAmountEtb!: string;
}

export class PaymentSettingsResponse {
  @ApiProperty({ example: '1000.00' })
  maxNameMatchAmountEtb!: string;
}

export class PaymentPayerAliasResponse {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty() providerId!: string;
  @ApiProperty() normalizedName!: string;
  @ApiProperty() displayName!: string;
  @ApiProperty({ enum: ['ACTIVE', 'AMBIGUOUS'] }) status!: 'ACTIVE' | 'AMBIGUOUS';
  @ApiPropertyOptional({ nullable: true }) customerId!: string | null;
  @ApiPropertyOptional({ nullable: true }) customerName!: string | null;
  @ApiPropertyOptional({ nullable: true }) customerPhone!: string | null;
  @ApiPropertyOptional({ nullable: true }) payerAccountMasked!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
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
  @ApiPropertyOptional({ nullable: true }) payerAccountMasked!: string | null;
  @ApiPropertyOptional({ nullable: true }) merchantInfo!: string | null;
  @ApiProperty({ enum: PaymentStatus }) status!: PaymentStatus;
  @ApiProperty() verificationStatus!: string;
  @ApiProperty() matchStatus!: string;
  @ApiProperty() rewardStatus!: string;
  @ApiPropertyOptional({ nullable: true }) rewardReason!: string | null;
  @ApiProperty() evidenceStatus!: string;
  @ApiPropertyOptional({ nullable: true }) customerId!: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Detected payer name from SMS/OCR (not proof of matched customer).' })
  payerName?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Detected payer phone from SMS/OCR.' })
  payerPhone?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Matched WAFA customer id, if any.' })
  matchedCustomerId?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Matched WAFA customer name.' })
  matchedCustomerName?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Matched WAFA customer phone.' })
  matchedCustomerPhone?: string | null;
  @ApiPropertyOptional({ nullable: true }) customerCode!: string | null;
  @ApiPropertyOptional({ nullable: true }) walletBalance!: number | null;
  @ApiPropertyOptional({ nullable: true }) transactionId!: string | null;
  @ApiProperty() coinsAwarded!: number;
  @ApiPropertyOptional({ nullable: true }) duplicateOfId!: string | null;
  @ApiPropertyOptional({ nullable: true }) failureReason!: string | null;
  @ApiPropertyOptional({ nullable: true }) resolutionNote!: string | null;
  @ApiProperty({ description: 'True when matched automatically through a learned CBE payer name.' })
  autoMatchedByName!: boolean;
  @ApiPropertyOptional({ nullable: true }) payerAliasId!: string | null;
  @ApiProperty({ enum: ['SMS', 'SCAN', 'MANUAL'] }) source!: string;
  @ApiPropertyOptional({ nullable: true }) scannedByUserId!: string | null;
  @ApiPropertyOptional({ nullable: true }) scannedByName!: string | null;
  @ApiPropertyOptional({ nullable: true }) scannedAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) receiverName!: string | null;
  @ApiPropertyOptional({ nullable: true }) receiverAccountMasked!: string | null;
  @ApiPropertyOptional({ nullable: true }) smsMatchedAt!: string | null;
  @ApiProperty() smsMatched!: boolean;
  @ApiPropertyOptional({ nullable: true, description: 'Linked FS No record id (mandatory before reward).' })
  fsOrderId?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Selected FS No (hotel Order ID).' })
  fsNo?: string | null;
  @ApiPropertyOptional({ nullable: true }) fsOrderStatus?: string | null;
  @ApiPropertyOptional({ nullable: true }) fsOrderGuestName?: string | null;
  @ApiPropertyOptional({ nullable: true }) fsOrderCustomerId?: string | null;
  @ApiPropertyOptional({ nullable: true }) fsOrderOrderInfo?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Explicit workflow stage for UI.' })
  workflowStage?: string | null;
  @ApiPropertyOptional({ description: 'True when matched customer payer evidence exists.' })
  customerEvidenceMatched?: boolean;
  @ApiPropertyOptional({ nullable: true, description: 'True when trusted owner incoming SMS exists.' })
  ownerEvidenceTrusted?: boolean;
  @ApiPropertyOptional({
    description:
      'Authoritative owner receiver evidence derived from trusted owner SMS ingestion (never from a customer screenshot).',
  })
  ownerReceiverEvidence?: {
    role: 'OWNER_RECEIVER_EVIDENCE';
    trusted: boolean;
    direction: 'RECEIVED' | null;
    source: 'TRUSTED_OWNER_SMS' | null;
    senderName: string | null;
    senderPhone: string | null;
    amountEtb: string;
    transactionRef: string | null;
    receiverName: string | null;
    receiverAccountMasked: string | null;
    receivedAt: string;
    verificationStatus: string;
    status: 'TRUSTED_VERIFIED' | 'TRUSTED_PENDING' | 'AWAITING_TRUSTED_OWNER_SMS';
  };
  @ApiPropertyOptional({
    description: 'Customer payer evidence summary linked to this payment.',
  })
  customerPayerEvidence?: {
    role: 'CUSTOMER_PAYER_EVIDENCE';
    present: boolean;
    status: string;
    verified: boolean;
    awaitingOwnerConfirmation: boolean;
  };
  @ApiPropertyOptional({ nullable: true }) receiverMatchStatus!: string | null;
  @ApiPropertyOptional({ nullable: true }) parserVersion!: string | null;
  @ApiPropertyOptional({ nullable: true }) classification!: string | null;
  @ApiPropertyOptional({ nullable: true }) parserTemplate!: string | null;
  @ApiPropertyOptional({ nullable: true }) parserConfidence!: number | null;
  @ApiPropertyOptional({ nullable: true }) parserReason!: string | null;
  @ApiPropertyOptional({ nullable: true }) currency!: string | null;
  @ApiProperty() scanStatus!: string;
  @ApiPropertyOptional({ nullable: true, description: 'MISSING | FUTURE | TOO_OLD for scan date issues.' })
  scanDateIssue?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Addis calendar date YYYY-MM-DD for date-only scans.' })
  transactionDate?: string | null;
  @ApiPropertyOptional({ description: 'True when the payment message only had a calendar date.' })
  transactionTimeUnknown?: boolean;
  @ApiPropertyOptional({
    nullable: true,
    description:
      'Receipt link taken from SMS/photo/QR for owner display. Opening it is always an explicit owner action and never verifies or rewards by itself.',
  })
  receiptUrl?: string | null;
  @ApiPropertyOptional({
    description:
      'Last official-receipt verification result (outcome, reasons, receipt host/hash metadata).',
  })
  receiptVerification?: {
    outcome: string;
    reasonCode: string | null;
    reasons: string[];
    receipt: { status: string; host?: string | null; urlHash?: string | null; sourceKey?: string | null; code?: string | null };
    verifiedAt: string;
  };
  @ApiPropertyOptional({ type: [PaymentCandidateResponse] })
  similarPayments?: PaymentCandidateResponse[];
  @ApiPropertyOptional({ type: [PaymentCandidateResponse] })
  priorRewardedPayments?: PaymentCandidateResponse[];
  @ApiProperty() hasRawSms!: boolean;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
}

export class ScanPaymentResponse {
  @ApiProperty({ type: PaymentResponse })
  payment!: PaymentResponse;
  @ApiProperty({
    enum: ['WAITING_FOR_SMS', 'NEEDS_OWNER_REVIEW', 'REWARDED', 'ALREADY_REWARDED', 'REJECTED'],
  })
  scanStatus!: string;
  @ApiProperty() duplicate!: boolean;
  @ApiProperty({ type: [PaymentCandidateResponse] })
  candidates!: PaymentCandidateResponse[];
  @ApiProperty({ type: [String] })
  conflicts!: string[];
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
