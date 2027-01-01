import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator';
import {
  EVIDENCE_ROLES,
  type EvidenceComparisonField,
  type EvidenceExtractedData,
  type EvidenceRole,
} from '../payment-evidence-matcher.js';

export const PAYMENT_EVIDENCE_STATUSES = [
  'NOT_PROVIDED',
  'PENDING',
  'PROCESSING',
  'MATCHED',
  'MISMATCHED',
  'MANUAL_REVIEW',
  'OCR_FAILED',
] as const;

export type PaymentEvidenceStatusValue = (typeof PAYMENT_EVIDENCE_STATUSES)[number];

/** POST /businesses/:businessId/payments/:paymentId/evidence (multipart) */
export class UploadPaymentEvidenceInput {
  @ApiPropertyOptional({
    enum: EVIDENCE_ROLES,
    description:
      'Optional explicit evidence role. When omitted, the backend classifies the OCR direction (OUTGOING => CUSTOMER_PAYER_EVIDENCE, INCOMING => OWNER_RECEIVER_EVIDENCE).',
  })
  @IsOptional()
  @IsIn(EVIDENCE_ROLES)
  evidenceRole?: EvidenceRole;
}

/** POST /businesses/:businessId/payments/:paymentId/evidence/process */
export class ProcessPaymentEvidenceInput {
  @ApiPropertyOptional({ description: 'Evidence row to process; defaults to the latest upload.' })
  @IsOptional()
  @IsUUID()
  evidenceId?: string;
}

/** POST /businesses/:businessId/payments/:paymentId/evidence/:evidenceId/crop */
export class CropPaymentEvidenceInput {
  @IsNumber()
  @Min(0)
  @Max(1)
  left!: number;

  @IsNumber()
  @Min(0)
  @Max(1)
  top!: number;

  @IsNumber()
  @Min(0.05)
  @Max(1)
  width!: number;

  @IsNumber()
  @Min(0.05)
  @Max(1)
  height!: number;
}

export type PaymentEvidenceResponse = {
  id: string;
  paymentId: string;
  businessId: string;
  evidenceMatchStatus: PaymentEvidenceStatusValue;
  /** Dual-SMS role: customer payer proof vs (untrusted) owner receiver proof. */
  evidenceRole: EvidenceRole | null;
  imageUrl: string;
  imageMimeType: string;
  imageSize: number;
  ocrExtractedData: EvidenceExtractedData | null;
  /** Raw OCR text from the last OCR pass (owner/admin-only evidence). */
  ocrText: string | null;
  ocrConfidence: number | null;
  mismatchReasons: string[];
  missingFields: string[];
  comparisonResults: EvidenceComparisonField[];
  createdAt: string;
  updatedAt: string;
};

export type PaymentEvidenceListResponse = {
  paymentId: string;
  evidenceStatus: PaymentEvidenceStatusValue;
  data: PaymentEvidenceResponse[];
};

export type UploadPaymentEvidenceResponse = {
  evidence: PaymentEvidenceResponse;
  duplicate: boolean;
};

export type PaymentEvidenceImage = {
  streamPath: string;
  mimeType: string;
  size: number;
  filename: string;
};
