import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import type {
  EvidenceComparisonField,
  EvidenceExtractedData,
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

/** POST /businesses/:businessId/payments/:paymentId/evidence/process */
export class ProcessPaymentEvidenceInput {
  @ApiPropertyOptional({ description: 'Evidence row to process; defaults to the latest upload.' })
  @IsOptional()
  @IsUUID()
  evidenceId?: string;
}

export type PaymentEvidenceResponse = {
  id: string;
  paymentId: string;
  businessId: string;
  evidenceMatchStatus: PaymentEvidenceStatusValue;
  imageUrl: string;
  imageMimeType: string;
  imageSize: number;
  ocrExtractedData: EvidenceExtractedData | null;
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
