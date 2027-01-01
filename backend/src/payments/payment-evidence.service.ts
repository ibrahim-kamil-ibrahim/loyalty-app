import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { auditData, AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../common/auth.types.js';
import { apiError } from '../common/api-error.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import {
  ALLOWED_EVIDENCE_IMAGE_TYPES,
  EVIDENCE_PRIVATE_DIR,
  hasImageSignatureBuffer,
  MAX_EVIDENCE_BYTES,
} from '../uploads.js';
import type {
  PaymentEvidenceImage,
  PaymentEvidenceListResponse,
  PaymentEvidenceResponse,
  PaymentEvidenceStatusValue,
  ProcessPaymentEvidenceInput,
  UploadPaymentEvidenceResponse,
} from './dto/payment-evidence.dto.js';
import { PAYMENT_EVIDENCE_OCR, type PaymentEvidenceOcr } from './payment-evidence-ocr.js';
import {
  evaluatePaymentEvidence,
  extractEvidenceFromOcr,
} from './payment-evidence-matcher.js';

type EvidenceRow = {
  id: string;
  paymentId: string;
  businessId: string;
  originalImagePath: string;
  imageMimeType: string;
  imageSize: number;
  imageHash: string;
  ocrExtractedData: unknown;
  ocrConfidence: number | null;
  evidenceMatchStatus: PaymentEvidenceStatusValue;
  mismatchReasons: unknown;
  missingFields: unknown;
  comparisonResults: unknown;
  createdAt: Date;
  updatedAt: Date;
};

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

@Injectable()
export class PaymentEvidenceService {
  private readonly logger = new Logger(PaymentEvidenceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
    private readonly audit: AuditService,
    @Inject(PAYMENT_EVIDENCE_OCR)
    private readonly ocr: PaymentEvidenceOcr,
  ) {}

  private toResponse(row: EvidenceRow): PaymentEvidenceResponse {
    const extracted =
      typeof row.ocrExtractedData === 'object' && row.ocrExtractedData !== null
        ? (row.ocrExtractedData as PaymentEvidenceResponse['ocrExtractedData'])
        : null;
    return {
      id: row.id,
      paymentId: row.paymentId,
      businessId: row.businessId,
      evidenceMatchStatus: row.evidenceMatchStatus,
      imageUrl: `/api/v1/businesses/${row.businessId}/payments/${row.paymentId}/evidence/${row.id}/image`,
      imageMimeType: row.imageMimeType,
      imageSize: row.imageSize,
      ocrExtractedData: extracted,
      ocrConfidence: row.ocrConfidence,
      mismatchReasons: stringArray(row.mismatchReasons),
      missingFields: stringArray(row.missingFields),
      comparisonResults: Array.isArray(row.comparisonResults)
        ? (row.comparisonResults as PaymentEvidenceResponse['comparisonResults'])
        : [],
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async assertEvidencePayment(actor: AuthUser, businessId: string, paymentId: string) {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const payment = await this.prisma.paymentTransaction.findFirst({
      where: { id: paymentId, businessId },
    });
    if (!payment) {
      throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'Payment not found.');
    }
    return payment;
  }

  private evidenceFilePath(originalImagePath: string): string {
    return join(EVIDENCE_PRIVATE_DIR, basename(originalImagePath));
  }

  async upload(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    file: Express.Multer.File | undefined,
  ): Promise<UploadPaymentEvidenceResponse> {
    const payment = await this.assertEvidencePayment(actor, businessId, paymentId);
    if (!file) {
      throw apiError(HttpStatus.BAD_REQUEST, 'FILE_REQUIRED', 'Attach a screenshot in the "file" field.');
    }
    const extension = ALLOWED_EVIDENCE_IMAGE_TYPES[file.mimetype];
    if (!extension) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_IMAGE_TYPE',
        'Only PNG or JPEG screenshots are allowed.',
      );
    }
    if (!file.buffer || file.buffer.length === 0) {
      throw apiError(HttpStatus.BAD_REQUEST, 'EMPTY_IMAGE', 'The uploaded screenshot is empty.');
    }
    if (file.size > MAX_EVIDENCE_BYTES) {
      throw apiError(
        HttpStatus.PAYLOAD_TOO_LARGE,
        'IMAGE_TOO_LARGE',
        'The screenshot must be 10 MB or smaller.',
      );
    }
    if (!hasImageSignatureBuffer(file.buffer, file.mimetype)) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_IMAGE',
        'The file is not a valid PNG or JPEG image.',
      );
    }

    const imageHash = createHash('sha256').update(file.buffer).digest('hex');
    const existing = await this.prisma.paymentEvidence.findUnique({
      where: { paymentId_imageHash: { paymentId, imageHash } },
    });
    if (existing) {
      return { evidence: this.toResponse(existing), duplicate: true };
    }

    await mkdir(EVIDENCE_PRIVATE_DIR, { recursive: true });
    const storedName = `${randomUUID()}${extension}`;
    const filePath = join(EVIDENCE_PRIVATE_DIR, storedName);
    await writeFile(filePath, file.buffer, { mode: 0o600 });

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const evidence = await tx.paymentEvidence.create({
          data: {
            paymentId,
            businessId,
            uploadedById: actor.sub,
            originalImagePath: storedName,
            imageMimeType: file.mimetype,
            imageSize: file.size,
            imageHash,
            evidenceMatchStatus: 'PENDING',
          },
        });
        await tx.paymentTransaction.update({
          where: { id: paymentId },
          data: { evidenceStatus: 'PENDING' },
        });
        await tx.auditLog.create({
          data: auditData({
            actorId: actor.sub,
            action: 'payment.evidence_uploaded',
            entity: 'payment',
            entityId: paymentId,
            metadata: {
              businessId,
              paymentId,
              evidenceId: evidence.id,
              imageHash,
              imageMimeType: file.mimetype,
              imageSize: file.size,
              evidenceStatus: 'PENDING',
              paymentStatusPreserved: payment.status,
              rewardStatusPreserved: payment.rewardStatus,
            },
          }),
        });
        return evidence;
      });
      this.logger.log(
        `payment.evidence.uploaded evidence=${created.id} payment=${paymentId} businessId=${businessId} bytes=${file.size} status=${payment.status}`,
      );
      return { evidence: this.toResponse(created), duplicate: false };
    } catch (error) {
      await unlink(filePath).catch(() => undefined);
      const raced = await this.prisma.paymentEvidence.findUnique({
        where: { paymentId_imageHash: { paymentId, imageHash } },
      });
      if (raced) return { evidence: this.toResponse(raced), duplicate: true };
      throw error;
    }
  }

  async list(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
  ): Promise<PaymentEvidenceListResponse> {
    const payment = await this.assertEvidencePayment(actor, businessId, paymentId);
    const rows = await this.prisma.paymentEvidence.findMany({
      where: { paymentId, businessId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return {
      paymentId,
      evidenceStatus: payment.evidenceStatus as PaymentEvidenceStatusValue,
      data: rows.map((row) => this.toResponse(row)),
    };
  }

  async process(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    input: ProcessPaymentEvidenceInput = {},
  ): Promise<PaymentEvidenceResponse> {
    const payment = await this.assertEvidencePayment(actor, businessId, paymentId);
    const evidence = input.evidenceId
      ? await this.prisma.paymentEvidence.findFirst({
          where: { id: input.evidenceId, paymentId, businessId },
        })
      : await this.prisma.paymentEvidence.findFirst({
          where: { paymentId, businessId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        });
    if (!evidence) {
      throw apiError(HttpStatus.NOT_FOUND, 'EVIDENCE_NOT_FOUND', 'No screenshot evidence has been uploaded.');
    }
    if (evidence.evidenceMatchStatus === 'PROCESSING') {
      throw apiError(
        HttpStatus.CONFLICT,
        'EVIDENCE_PROCESSING',
        'This screenshot is already being processed.',
      );
    }
    // Re-processing a finalized result is an idempotent no-op.
    if (
      evidence.evidenceMatchStatus === 'MATCHED' ||
      evidence.evidenceMatchStatus === 'MISMATCHED'
    ) {
      return this.toResponse(evidence);
    }

    // Atomically claim the row so two concurrent OCR requests cannot both run.
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.paymentEvidence.updateMany({
        where: {
          id: evidence.id,
          evidenceMatchStatus: { in: ['PENDING', 'OCR_FAILED', 'MANUAL_REVIEW'] },
        },
        data: { evidenceMatchStatus: 'PROCESSING' },
      });
      if (claimed.count === 0) {
        throw apiError(
          HttpStatus.CONFLICT,
          'EVIDENCE_PROCESSING',
          'This screenshot is already being processed.',
        );
      }
      await tx.paymentTransaction.update({
        where: { id: paymentId },
        data: { evidenceStatus: 'PROCESSING' },
      });
      await tx.auditLog.create({
        data: auditData({
          actorId: actor.sub,
          action: 'payment.evidence_processing',
          entity: 'payment',
          entityId: paymentId,
          metadata: { businessId, paymentId, evidenceId: evidence.id },
        }),
      });
    });

    let ocrResult: Awaited<ReturnType<PaymentEvidenceOcr['recognize']>>;
    let extracted: ReturnType<typeof extractEvidenceFromOcr>;
    try {
      ocrResult = await this.ocr.recognize(this.evidenceFilePath(evidence.originalImagePath));
      extracted = extractEvidenceFromOcr(ocrResult.text, payment.providerId);
    } catch (error) {
      this.logger.warn(
        `payment.evidence.ocr_failed evidence=${evidence.id} payment=${paymentId} businessId=${businessId} ` +
          `error=${error instanceof Error ? error.message : String(error)}`,
      );
      const failed = await this.prisma.$transaction(async (tx) => {
        const marked = await tx.paymentEvidence.updateMany({
          where: { id: evidence.id, evidenceMatchStatus: 'PROCESSING' },
          data: {
            ocrExtractedData: Prisma.JsonNull,
            ocrConfidence: null,
            evidenceMatchStatus: 'OCR_FAILED',
            mismatchReasons: ['OCR_FAILED'],
            missingFields: [],
            comparisonResults: [],
          },
        });
        const row = await tx.paymentEvidence.findUniqueOrThrow({ where: { id: evidence.id } });
        if (marked.count > 0) {
          await tx.paymentTransaction.update({
            where: { id: paymentId },
            data: { evidenceStatus: 'OCR_FAILED' },
          });
          await tx.auditLog.create({
            data: auditData({
              actorId: actor.sub,
              action: 'payment.evidence_ocr_failed',
              entity: 'payment',
              entityId: paymentId,
              metadata: {
                businessId,
                paymentId,
                evidenceId: evidence.id,
                evidenceStatus: 'OCR_FAILED',
                paymentStatusPreserved: payment.status,
                rewardStatusPreserved: payment.rewardStatus,
              },
            }),
          });
        }
        return row;
      });
      return this.toResponse(failed);
    }

    try {
      const configuredAccounts = await this.prisma.paymentReceivingAccount.findMany({
        where: { businessId, providerId: payment.providerId, active: true },
        select: { receiverName: true, accountNormalized: true },
      });
      const match = evaluatePaymentEvidence({
        extracted,
        ocrConfidence: ocrResult.confidence,
        payment: {
          transactionRef: payment.transactionRef,
          amountEtb: payment.amountEtb.toString(),
          customerPhone: payment.customerPhone,
          customerName: payment.customerName,
          receiverName: payment.receiverName,
          receiverAccountMasked: payment.receiverAccountMasked,
          transactionAt: payment.transactionAt,
          metadata: payment.metadata,
        },
        configuredAccounts,
      });
      const updated = await this.prisma.$transaction(async (tx) => {
        const row = await tx.paymentEvidence.update({
          where: { id: evidence.id },
          data: {
            ocrExtractedData: extracted as object,
            ocrConfidence: ocrResult.confidence,
            evidenceMatchStatus: match.status,
            mismatchReasons: match.mismatchReasons,
            missingFields: match.missingFields,
            comparisonResults: match.comparisonResults as object,
          },
        });
        await tx.paymentTransaction.update({
          where: { id: paymentId },
          data: { evidenceStatus: match.status },
        });
        await tx.auditLog.create({
          data: auditData({
            actorId: actor.sub,
            action: 'payment.evidence_processed',
            entity: 'payment',
            entityId: paymentId,
            metadata: {
              businessId,
              paymentId,
              evidenceId: evidence.id,
              evidenceStatus: match.status,
              ocrConfidence: ocrResult.confidence,
              mismatchReasons: match.mismatchReasons,
              missingFields: match.missingFields,
              paymentStatusPreserved: payment.status,
              rewardStatusPreserved: payment.rewardStatus,
            },
          }),
        });
        if (extracted.direction === 'OUTGOING') {
          await tx.auditLog.create({
            data: auditData({
              actorId: actor.sub,
              action: 'payment.evidence_outgoing_rejected',
              entity: 'payment',
              entityId: paymentId,
              metadata: {
                businessId,
                paymentId,
                evidenceId: evidence.id,
                direction: 'OUTGOING',
                mismatchReasons: match.mismatchReasons,
                paymentStatusPreserved: payment.status,
                rewardStatusPreserved: payment.rewardStatus,
              },
            }),
          });
        }
        if (match.status === 'MISMATCHED') {
          await tx.auditLog.create({
            data: auditData({
              actorId: actor.sub,
              action: 'payment.evidence_mismatch_alert',
              entity: 'payment',
              entityId: paymentId,
              metadata: {
                businessId,
                paymentId,
                evidenceId: evidence.id,
                risk: true,
                mismatchReasons: match.mismatchReasons,
                paymentStatusPreserved: payment.status,
                rewardStatusPreserved: payment.rewardStatus,
              },
            }),
          });
        }
        return row;
      });
      this.logger.log(
        `payment.evidence.processed evidence=${updated.id} payment=${paymentId} businessId=${businessId} status=${match.status}`,
      );
      return this.toResponse(updated);
    } catch (error) {
      // A technical DB/matcher error is not an OCR failure. Return the claimed
      // row to PENDING so the owner can safely retry later.
      await this.prisma.$transaction(async (tx) => {
        await tx.paymentEvidence.updateMany({
          where: { id: evidence.id, evidenceMatchStatus: 'PROCESSING' },
          data: { evidenceMatchStatus: 'PENDING' },
        });
        const latest = await tx.paymentEvidence.findFirst({
          where: { paymentId, businessId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { id: true, evidenceMatchStatus: true },
        });
        await tx.paymentTransaction.update({
          where: { id: paymentId },
          data: { evidenceStatus: latest?.id === evidence.id ? 'PENDING' : latest?.evidenceMatchStatus ?? 'PENDING' },
        });
      }).catch(() => undefined);
      throw error;
    }
  }

  async getImage(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    evidenceId: string,
  ): Promise<PaymentEvidenceImage> {
    await this.assertEvidencePayment(actor, businessId, paymentId);
    const evidence = await this.prisma.paymentEvidence.findFirst({
      where: { id: evidenceId, paymentId, businessId },
    });
    if (!evidence) {
      throw apiError(HttpStatus.NOT_FOUND, 'EVIDENCE_NOT_FOUND', 'Evidence not found.');
    }
    return this.toImage(evidence);
  }

  async getImageForAdmin(evidenceId: string): Promise<PaymentEvidenceImage> {
    const evidence = await this.prisma.paymentEvidence.findUnique({ where: { id: evidenceId } });
    if (!evidence) {
      throw apiError(HttpStatus.NOT_FOUND, 'EVIDENCE_NOT_FOUND', 'Evidence not found.');
    }
    return this.toImage(evidence);
  }

  private async toImage(evidence: {
    id: string;
    originalImagePath: string;
    imageMimeType: string;
    imageSize: number;
  }): Promise<PaymentEvidenceImage> {
    const streamPath = this.evidenceFilePath(evidence.originalImagePath);
    try {
      await stat(streamPath);
    } catch {
      throw apiError(HttpStatus.NOT_FOUND, 'EVIDENCE_IMAGE_MISSING', 'Evidence image file is missing.');
    }
    const extension = ALLOWED_EVIDENCE_IMAGE_TYPES[evidence.imageMimeType] ?? '.img';
    return {
      streamPath,
      mimeType: evidence.imageMimeType,
      size: evidence.imageSize,
      filename: `evidence-${evidence.id}${extension}`,
    };
  }
}
