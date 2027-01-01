import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PaymentResponse, PaymentCandidateResponse } from './payment.dto.js';

export const RECEIPT_VERIFICATION_OUTCOMES = [
  'VERIFIED',
  'MISMATCH',
  'DUPLICATE',
  'MANUAL_REVIEW',
] as const;
export type ReceiptVerificationOutcome = (typeof RECEIPT_VERIFICATION_OUTCOMES)[number];

/**
 * Verify a payment from a photo / screenshot / shared SMS / QR.
 * Every field is untrusted extracted data; the official receipt link is only
 * opened by the backend and photo/OCR alone can never verify a payment.
 */
export class VerifyPaymentReceiptInput {
  @ApiPropertyOptional({ example: 'telebirr', description: 'Provider detected or selected by the user.' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  providerId?: string;

  @ApiProperty({ enum: ['QR', 'OCR', 'MANUAL'] })
  @IsIn(['QR', 'OCR', 'MANUAL'])
  captureType!: 'QR' | 'OCR' | 'MANUAL';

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
  @IsString()
  @MaxLength(40)
  transactionAt?: string;

  @ApiPropertyOptional({ example: '2026-12-29', description: 'Addis calendar date when time is unknown.' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'transactionDate must be YYYY-MM-DD' })
  transactionDate?: string;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  transactionTimeUnknown?: boolean;

  @ApiPropertyOptional({ enum: ['CREDIT', 'OUTGOING'] })
  @IsOptional()
  @IsIn(['CREDIT', 'OUTGOING'])
  direction?: 'CREDIT' | 'OUTGOING';

  @ApiPropertyOptional({
    enum: ['INCOMING_PAYMENT', 'OUTGOING_PAYMENT', 'PAYMENT_REVERSAL', 'PAYMENT_FAILED', 'OTP_ONLY', 'UNKNOWN'],
    description: 'Client-side payment classification when available. Only INCOMING_PAYMENT can auto-verify.',
  })
  @IsOptional()
  @IsIn(['INCOMING_PAYMENT', 'OUTGOING_PAYMENT', 'PAYMENT_REVERSAL', 'PAYMENT_FAILED', 'OTP_ONLY', 'UNKNOWN'])
  classification?:
    | 'INCOMING_PAYMENT'
    | 'OUTGOING_PAYMENT'
    | 'PAYMENT_REVERSAL'
    | 'PAYMENT_FAILED'
    | 'OTP_ONLY'
    | 'UNKNOWN';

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
    example: 'https://transactioninfo.ethiotelecom.et/receipt/...',
    description:
      'Official receipt link found in the SMS/photo/QR. The app never opens it; only the backend fetches allowlisted hosts.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  receiptUrl?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ example: '0911223344' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  customerPhone?: string;

  @ApiPropertyOptional({ example: 'HH-AA001' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @MaxLength(24)
  customerCode?: string;

  @ApiPropertyOptional({
    enum: ['SHARE', 'PASTE', 'PHOTO', 'SCREENSHOT'],
    description: 'How the photo/SMS was obtained. Untrusted input either way.',
  })
  @IsOptional()
  @IsIn(['SHARE', 'PASTE', 'PHOTO', 'SCREENSHOT'])
  inputSource?: 'SHARE' | 'PASTE' | 'PHOTO' | 'SCREENSHOT';

  @ApiPropertyOptional({
    enum: ['CUSTOMER_PAYER_EVIDENCE', 'OWNER_RECEIVER_EVIDENCE'],
    description:
      'Optional evidence role. Customer outgoing payer messages are accepted as untrusted supplementary evidence and wait for trusted owner SMS confirmation.',
  })
  @IsOptional()
  @IsIn(['CUSTOMER_PAYER_EVIDENCE', 'OWNER_RECEIVER_EVIDENCE'])
  evidenceRole?: 'CUSTOMER_PAYER_EVIDENCE' | 'OWNER_RECEIVER_EVIDENCE';

  @ApiProperty({ example: 'verify-9f1c2f7e-8b3a-4d1e-9c55' })
  @IsString()
  @MinLength(8)
  @MaxLength(80)
  idempotencyKey!: string;
}

export class ReceiptVerificationReceiptResponse {
  @ApiProperty({ enum: ['PARSED', 'FAILED', 'NOT_CHECKED'] })
  status!: 'PARSED' | 'FAILED' | 'NOT_CHECKED';

  @ApiPropertyOptional({ nullable: true })
  host?: string | null;

  @ApiPropertyOptional({ nullable: true })
  urlHash?: string | null;

  @ApiPropertyOptional({ nullable: true })
  sourceKey?: string | null;

  @ApiPropertyOptional({ nullable: true })
  code?: string | null;
}

export class ReceiptVerificationResponse {
  @ApiProperty({ enum: RECEIPT_VERIFICATION_OUTCOMES })
  outcome!: ReceiptVerificationOutcome;

  @ApiPropertyOptional({ nullable: true })
  reasonCode!: string | null;

  @ApiProperty({ type: [String] })
  reasons!: string[];

  @ApiProperty({ type: ReceiptVerificationReceiptResponse })
  receipt!: ReceiptVerificationReceiptResponse;

  @ApiProperty()
  verifiedAt!: string;
}

export class VerifyPaymentReceiptResponse {
  @ApiProperty({ type: PaymentResponse })
  payment!: PaymentResponse;

  @ApiProperty({
    enum: ['WAITING_FOR_SMS', 'NEEDS_OWNER_REVIEW', 'REWARDED', 'ALREADY_REWARDED', 'REJECTED'],
  })
  scanStatus!: string;

  @ApiProperty()
  duplicate!: boolean;

  @ApiProperty({ type: [PaymentCandidateResponse] })
  candidates!: PaymentCandidateResponse[];

  @ApiProperty({ type: [String] })
  conflicts!: string[];

  @ApiProperty({ type: ReceiptVerificationResponse })
  receiptVerification!: ReceiptVerificationResponse;
}
