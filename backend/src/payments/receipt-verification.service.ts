import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { auditData } from '../audit/audit.service.js';
import type { AuthUser } from '../common/auth.types.js';
import { apiError } from '../common/api-error.js';
import { isUniqueViolation } from '../coin-engine/prisma-errors.js';
import { Prisma, Role } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import {
  ALLOWED_EVIDENCE_IMAGE_TYPES,
  EVIDENCE_PRIVATE_DIR,
  hasImageSignatureBuffer,
  MAX_EVIDENCE_BYTES,
} from '../uploads.js';
import {
  PAYMENT_EVIDENCE_OCR,
  type PaymentEvidenceOcr,
} from './payment-evidence-ocr.js';
import {
  EVIDENCE_OCR_MIN_CONFIDENCE,
  evaluatePaymentEvidence,
  extractEvidenceFromOcr,
  inferEvidenceRole,
  redactSensitivePaymentText,
  type EvidenceExtractedData,
  type EvidenceRole,
} from './payment-evidence-matcher.js';
import {
  findPaymentProvider,
  providerFamilyIds,
  type PaymentProviderDef,
} from './payment-providers.js';
import { formatAddisDate } from '../coin-engine/addis-time.js';
import {
  buildPaymentIdempotencyKey,
  normalizeAccountIdentifier,
  normalizeCustomerPhone,
  normalizeFullPayerName,
  normalizePaymentAmount,
  normalizeReceiptUrl,
  normalizeTransactionRef,
  type ConfiguredReceivingAccount,
} from './payment-utils.js';
import { PaymentsService } from './payments.service.js';
import {
  RECEIPT_LINK_VERIFIER,
  type ReceiptEvidence,
  type ReceiptLinkVerifier,
} from './receipt-link-verifier.js';
import {
  compareReceiptEvidence,
  type ReceiptVerificationExtracted,
} from './receipt-verification-rules.js';
import {
  extractReceiptFieldsFromOcr,
  type ReceiptOcrExtraction,
} from './receipt-verification-ocr.js';
import type {
  ReceiptVerificationOutcome,
  ReceiptVerificationResponse,
  VerifyPaymentReceiptInput,
  VerifyPaymentReceiptResponse,
} from './dto/receipt-verification.dto.js';
import type {
  PaymentResponse,
  ScanPaymentInput,
  ScanPaymentResponse,
} from './dto/payment.dto.js';

type StoredReceiptVerification = ReceiptVerificationResponse;

type PreparedImage = {
  extension: string;
  mimeType: string;
  size: number;
  hash: string;
  buffer: Buffer;
  tempPath: string | null;
};

function metadataObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/**
 * Verify a payment from a photo / screenshot / shared SMS / QR.
 *
 * - Photo OCR and shared text are untrusted extracted data only.
 * - Only the backend opens the official receipt link through the SSRF-hardened
 *   ReceiptLinkVerifier (allowlisted host:port disabled by default).
 * - Verified payments still require the owner's explicit existing Process
 *   action; this service never awards coins or writes the ledger.
 */
@Injectable()
export class ReceiptVerificationService {
  private readonly logger = new Logger(ReceiptVerificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
    private readonly payments: PaymentsService,
    @Inject(RECEIPT_LINK_VERIFIER)
    private readonly receiptVerifier: ReceiptLinkVerifier,
    @Inject(PAYMENT_EVIDENCE_OCR)
    private readonly ocr: PaymentEvidenceOcr,
  ) {}

  private async assertAccess(actor: AuthUser, businessId: string): Promise<void> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
  }

  private validateImage(file: Express.Multer.File): PreparedImage {
    if (!file) {
      throw apiError(HttpStatus.BAD_REQUEST, 'FILE_REQUIRED', 'Attach a screenshot in the "file" field.');
    }
    const extension = ALLOWED_EVIDENCE_IMAGE_TYPES[file.mimetype];
    if (!extension) {
      throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_IMAGE_TYPE', 'Only PNG or JPEG images are allowed.');
    }
    if (!file.buffer || file.buffer.length === 0) {
      throw apiError(HttpStatus.BAD_REQUEST, 'EMPTY_IMAGE', 'The uploaded image is empty.');
    }
    if (file.size > MAX_EVIDENCE_BYTES) {
      throw apiError(
        HttpStatus.PAYLOAD_TOO_LARGE,
        'IMAGE_TOO_LARGE',
        'The image must be 10 MB or smaller.',
      );
    }
    if (!hasImageSignatureBuffer(file.buffer, file.mimetype)) {
      throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_IMAGE', 'The file is not a valid PNG or JPEG image.');
    }
    return {
      extension,
      mimeType: file.mimetype,
      size: file.size,
      hash: createHash('sha256').update(file.buffer).digest('hex'),
      buffer: file.buffer,
      tempPath: null,
    };
  }

  private async storeTemporaryImage(image: PreparedImage): Promise<string> {
    await mkdir(EVIDENCE_PRIVATE_DIR, { recursive: true });
    const path = join(EVIDENCE_PRIVATE_DIR, `${randomUUID()}${image.extension}`);
    await writeFile(path, image.buffer, { mode: 0o600 });
    image.tempPath = path;
    return path;
  }

  private async safestUnlink(path: string | null): Promise<void> {
    if (!path) return;
    await unlink(path).catch(() => undefined);
  }

  private async resolveSelectedCustomerId(
    businessId: string,
    input: { customerId?: string; customerPhone?: string; customerCode?: string },
  ): Promise<string | null> {
    try {
      if (input.customerId) {
        const customer = await this.prisma.user.findFirst({
          where: { id: input.customerId, role: Role.CLIENT, status: 'ACTIVE' },
          select: { id: true },
        });
        if (!customer) return null;
        const wallet = await this.prisma.coinWallet.findUnique({
          where: { customerId_businessId: { customerId: customer.id, businessId } },
          select: { customerId: true },
        });
        return wallet ? customer.id : null;
      }
      if (input.customerPhone) {
        const phone = normalizeCustomerPhone(input.customerPhone);
        if (!phone) return null;
        const found = await this.prisma.user.findUnique({
          where: { phone },
          select: { id: true, role: true, status: true },
        });
        if (!found || found.role !== Role.CLIENT || found.status !== 'ACTIVE') return null;
        const wallet = await this.prisma.coinWallet.findUnique({
          where: { customerId_businessId: { customerId: found.id, businessId } },
          select: { customerId: true },
        });
        return wallet ? found.id : null;
      }
      if (input.customerCode) {
        const wallet = await this.prisma.coinWallet.findUnique({
          where: {
            businessId_customerCode: {
              businessId,
              customerCode: input.customerCode.trim().toUpperCase(),
            },
          },
          include: { customer: { select: { id: true, role: true, status: true } } },
        });
        if (
          wallet &&
          wallet.customer.role === Role.CLIENT &&
          wallet.customer.status === 'ACTIVE'
        ) {
          return wallet.customer.id;
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  private expectedIdempotencyKey(
    providerId: string,
    ref: string | null,
    clientKey: string,
  ): string {
    return ref
      ? buildPaymentIdempotencyKey({ providerId, transactionRef: ref })
      : `pay:${providerId}:scan:${clientKey}`.slice(0, 140);
  }

  private async isExactReplay(
    actor: AuthUser,
    businessId: string,
    existing: {
      id: string;
      idempotencyKey: string;
      scannedById: string | null;
      source: string;
      amountEtb: Prisma.Decimal;
      receiverName: string | null;
      receiverAccountMasked: string | null;
      customerId: string | null;
      transactionRef: string | null;
    },
    scanInput: ScanPaymentInput,
    providerId: string,
    ref: string | null,
  ): Promise<boolean> {
    const selectedCustomerId = await this.resolveSelectedCustomerId(businessId, scanInput);
    const receiverAccount = normalizeAccountIdentifier(scanInput.receiverAccount);
    const receiverMasked = receiverAccount?.masked ?? null;
    const receiverName = scanInput.receiverName?.trim() || null;
    const source = scanInput.captureType === 'MANUAL' ? 'MANUAL' : 'SCAN';
    return (
      existing.idempotencyKey === this.expectedIdempotencyKey(providerId, ref, scanInput.idempotencyKey) &&
      existing.scannedById === actor.sub &&
      existing.source === source &&
      new Prisma.Decimal(existing.amountEtb).equals(scanInput.amountEtb) &&
      (existing.receiverName ?? null) === receiverName &&
      (existing.receiverAccountMasked ?? null) === receiverMasked &&
      (existing.customerId ?? null) === selectedCustomerId &&
      (existing.transactionRef ?? null) === ref
    );
  }

  private storedVerification(metadata: unknown): StoredReceiptVerification | null {
    const meta = metadataObject(metadata);
    const raw = metadataObject(meta.receiptVerification);
    if (typeof raw.outcome !== 'string') return null;
    const receipt = metadataObject(raw.receipt);
    const outcome = raw.outcome as ReceiptVerificationOutcome;
    if (!['VERIFIED', 'MISMATCH', 'DUPLICATE', 'MANUAL_REVIEW'].includes(outcome)) return null;
    return {
      outcome,
      reasonCode: typeof raw.reasonCode === 'string' ? raw.reasonCode : null,
      reasons: stringArray(raw.reasons),
      receipt: {
        status:
          receipt.status === 'PARSED' || receipt.status === 'FAILED'
            ? receipt.status
            : 'NOT_CHECKED',
        host: typeof receipt.host === 'string' ? receipt.host : null,
        urlHash: typeof receipt.urlHash === 'string' ? receipt.urlHash : null,
        sourceKey: typeof receipt.sourceKey === 'string' ? receipt.sourceKey : null,
        code: typeof receipt.code === 'string' ? receipt.code : null,
      },
      verifiedAt:
        typeof raw.verifiedAt === 'string' ? raw.verifiedAt : new Date().toISOString(),
    };
  }

  private async buildStoredReplay(
    actor: AuthUser,
    businessId: string,
    row: { id: string; metadata: unknown },
    verification: StoredReceiptVerification,
  ): Promise<VerifyPaymentReceiptResponse> {
    const payment = await this.payments.get(actor, businessId, row.id);
    return {
      payment,
      scanStatus: payment.scanStatus,
      duplicate: false,
      candidates: [],
      conflicts: verification.reasons,
      receiptVerification: verification,
    };
  }

  /**
   * Match the official receipt's payer evidence to a joined active customer.
   * Phone is authoritative when present; a unique exact full-name match is
   * allowed only when the receipt has no valid phone. Never guesses on
   * mismatch/ambiguity: those payments stay in owner review.
   */
  private async resolvePayerCustomer(
    businessId: string,
    evidence: ReceiptEvidence,
    explicitCustomerId: string | null,
  ): Promise<{
    customerId: string | null;
    matched: boolean;
    matchedBy: 'SELECTED' | 'PHONE' | 'NAME' | null;
    reason: string | null;
  }> {
    const receiptPhone = normalizeCustomerPhone(evidence.payerPhone);
    const receiptName = normalizeFullPayerName(evidence.payerName);

    const matchesCustomer = (
      customer: { fullName: string | null; phone: string },
    ): { matched: boolean; reason: string | null } => {
      const customerPhone = normalizeCustomerPhone(customer.phone);
      const customerName = normalizeFullPayerName(customer.fullName);
      let compared = false;
      if (receiptPhone) {
        if (!customerPhone || customerPhone !== receiptPhone) {
          return { matched: false, reason: 'PAYER_NOT_MATCHED' };
        }
        compared = true;
      }
      if (receiptName && customerName) {
        if (receiptName.normalized !== customerName.normalized) {
          return { matched: false, reason: 'PAYER_NOT_MATCHED' };
        }
        compared = true;
      } else if (receiptName && !customerName && !receiptPhone) {
        return { matched: false, reason: 'PAYER_NOT_MATCHED' };
      }
      return compared
        ? { matched: true, reason: null }
        : { matched: false, reason: 'PAYER_NOT_IDENTIFIED' };
    };

    if (explicitCustomerId) {
      const customer = await this.prisma.user.findFirst({
        where: { id: explicitCustomerId, role: Role.CLIENT, status: 'ACTIVE' },
        select: { id: true, fullName: true, phone: true },
      });
      const wallet = customer
        ? await this.prisma.coinWallet.findUnique({
            where: { customerId_businessId: { customerId: customer.id, businessId } },
            select: { customerId: true },
          })
        : null;
      if (!customer || !wallet) {
        return {
          customerId: null,
          matched: false,
          matchedBy: null,
          reason: 'PAYER_NOT_IDENTIFIED',
        };
      }
      const result = matchesCustomer(customer);
      return result.matched
        ? {
            customerId: customer.id,
            matched: true,
            matchedBy: 'SELECTED',
            reason: null,
          }
        : {
            customerId: null,
            matched: false,
            matchedBy: null,
            reason: result.reason,
          };
    }

    if (receiptPhone) {
      const customer = await this.prisma.user.findUnique({
        where: { phone: receiptPhone },
        select: { id: true, fullName: true, phone: true, role: true, status: true },
      });
      if (!customer || customer.role !== Role.CLIENT || customer.status !== 'ACTIVE') {
        return {
          customerId: null,
          matched: false,
          matchedBy: null,
          reason: 'PAYER_NOT_IDENTIFIED',
        };
      }
      const wallet = await this.prisma.coinWallet.findUnique({
        where: { customerId_businessId: { customerId: customer.id, businessId } },
        select: { customerId: true },
      });
      if (!wallet) {
        return {
          customerId: null,
          matched: false,
          matchedBy: null,
          reason: 'PAYER_NOT_IDENTIFIED',
        };
      }
      const result = matchesCustomer(customer);
      return result.matched
        ? {
            customerId: customer.id,
            matched: true,
            matchedBy: 'PHONE',
            reason: null,
          }
        : {
            customerId: null,
            matched: false,
            matchedBy: null,
            reason: result.reason,
          };
    }

    // A detected payer name is never proof that a registered WAFA customer
    // matched. Without an exact payer phone (or an owner-selected customer),
    // leave the payment for owner Match/Register Customer.
    return {
      customerId: null,
      matched: false,
      matchedBy: null,
      reason: 'PAYER_NOT_IDENTIFIED',
    };
  }

  private receiptTimeCompatible(
    trustedSms: { transactionAt: Date; metadata: unknown },
    extracted: {
      transactionAt: Date | null;
      transactionDate: string | null;
      transactionTimeUnknown: boolean;
    },
  ): boolean {
    if (extracted.transactionAt) {
      return (
        Math.abs(trustedSms.transactionAt.getTime() - extracted.transactionAt.getTime()) <=
        2 * 60 * 60 * 1000
      );
    }
    if (extracted.transactionTimeUnknown && extracted.transactionDate) {
      return formatAddisDate(trustedSms.transactionAt) === extracted.transactionDate;
    }
    return false;
  }

  /**
   * Trusted incoming SMS is the primary evidence. A receipt scan with the same
   * reference in the same provider family (e.g. COOPay SMS + EBirr receipt) is
   * attached as supplementary metadata to that existing payment instead of
   * creating a second payment record. Amount/time conflicts never auto-merge.
   */
  private async tryLinkTrustedSms(params: {
    actor: AuthUser;
    businessId: string;
    provider: PaymentProviderDef;
    ref: string | null;
    amount: string;
    extracted: {
      transactionAt: Date | null;
      transactionDate: string | null;
      transactionTimeUnknown: boolean;
      payerName: string | null;
      payerPhone: string | null;
      receiverName: string | null;
      receiverAccount: string | null;
    };
    storedReceiptUrl: string | null;
    input: VerifyPaymentReceiptInput;
    ocrConfidence: number | null;
    image: PreparedImage | null;
    evidenceRole?: EvidenceRole;
    customerEvidence?: EvidenceExtractedData | null;
    ocrText?: string | null;
    ocrPreprocessing?: unknown;
  }): Promise<VerifyPaymentReceiptResponse | null> {
    if (!params.ref) return null;
    const family = providerFamilyIds(params.provider.id);
    const rows = await this.prisma.paymentTransaction.findMany({
      where: {
        businessId: params.businessId,
        providerId: { in: family },
        transactionRef: params.ref,
        status: { not: 'DUPLICATE' },
      },
    });
    const trusted = rows.find((row) => row.source === 'SMS' || row.smsMatchedAt != null);
    if (!trusted) return null;

    const nowIso = new Date().toISOString();
    const trustedMetaAtStart = metadataObject(trusted.metadata);
    const ownerFlag = metadataObject(trustedMetaAtStart.ownerEvidence).trusted;
    const trustedOwner =
      ownerFlag === true ||
      (ownerFlag !== false &&
        (trusted.verificationStatus === 'VERIFIED' || trusted.smsMatchedAt != null));
    const terminalPreserve =
      trusted.rewardStatus === 'REWARDED' ||
      trusted.rewardStatus === 'REVERSED' ||
      trusted.status === 'REWARDED' ||
      trusted.status === 'REVERSED' ||
      trusted.status === 'DUPLICATE' ||
      trusted.status === 'IGNORED';
    const evidenceRole: EvidenceRole =
      params.evidenceRole ?? inferEvidenceRole(params.customerEvidence ?? { direction: 'RECEIVED', classification: 'INCOMING_PAYMENT' });
    const amountMatch = new Prisma.Decimal(trusted.amountEtb).equals(params.amount);
    const timeMatch = this.receiptTimeCompatible(trusted, params.extracted);
    if (!amountMatch || !timeMatch) {
      const reason = !amountMatch ? 'RECEIPT_AMOUNT_MISMATCH' : 'RECEIPT_TIME_MISMATCH';
      const tempMismatchPath = params.image?.tempPath ?? null;
      const mismatchMeta = {
        ...trustedMetaAtStart,
        ...(evidenceRole === 'CUSTOMER_PAYER_EVIDENCE'
          ? {
              evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
              dualEvidence: {
                ...metadataObject(trustedMetaAtStart.dualEvidence),
                customerPayerEvidence: {
                  role: 'CUSTOMER_PAYER_EVIDENCE',
                  present: true,
                  status: 'MISMATCHED',
                  mismatchReasons: [reason],
                  missingFields: [],
                  trustedOwnerSms: trustedOwner,
                  checkedAt: nowIso,
                },
                ownerReceiverEvidence: {
                  role: 'OWNER_RECEIVER_EVIDENCE',
                  trusted: trustedOwner,
                  source: trustedOwner ? 'TRUSTED_OWNER_SMS' : null,
                  direction: trustedOwner ? 'RECEIVED' : null,
                  transactionRef: trusted.transactionRef,
                  amountEtb: trusted.amountEtb.toString(),
                  matchedAt: nowIso,
                },
              },
            }
          : {}),
      } as Prisma.InputJsonValue;
      if (
        evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' &&
        params.image &&
        tempMismatchPath &&
        params.customerEvidence
      ) {
        const trustedMeta = metadataObject(trusted.metadata);
        const mismatchPayload = {
          ...params.customerEvidence,
          providerId: params.customerEvidence.providerId ?? params.provider.id,
          evidenceRole,
          ...(params.ocrText ? { ocrText: redactSensitivePaymentText(params.ocrText) } : {}),
          ...(params.ocrPreprocessing ? { preprocessing: params.ocrPreprocessing } : {}),
        } as Prisma.InputJsonValue;
        await this.prisma.$transaction(async (tx) => {
          const existing = await tx.paymentEvidence.findUnique({
            where: {
              paymentId_imageHash: { paymentId: trusted.id, imageHash: params.image!.hash },
            },
          });
          if (existing) {
            await tx.paymentEvidence.update({
              where: { id: existing.id },
              data: {
                evidenceRole,
                ocrExtractedData: mismatchPayload,
                ocrConfidence: params.ocrConfidence,
                evidenceMatchStatus: 'MISMATCHED',
                mismatchReasons: [reason] as Prisma.InputJsonValue,
                missingFields: [] as Prisma.InputJsonValue,
                comparisonResults: [] as Prisma.InputJsonValue,
              },
            });
          } else {
            await tx.paymentEvidence.create({
              data: {
                paymentId: trusted.id,
                businessId: params.businessId,
                uploadedById: params.actor.sub,
                originalImagePath: tempMismatchPath.split(/[\\/]/).pop()!,
                imageMimeType: params.image!.mimeType,
                imageSize: params.image!.size,
                imageHash: params.image!.hash,
                evidenceRole,
                ocrExtractedData: mismatchPayload,
                ocrConfidence: params.ocrConfidence,
                evidenceMatchStatus: 'MISMATCHED',
                mismatchReasons: [reason] as Prisma.InputJsonValue,
                missingFields: [] as Prisma.InputJsonValue,
                comparisonResults: [] as Prisma.InputJsonValue,
              },
            });
          }
          await tx.paymentTransaction.update({
            where: { id: trusted.id },
            data: {
              evidenceStatus: 'MISMATCHED',
              ...(!terminalPreserve && evidenceRole === 'CUSTOMER_PAYER_EVIDENCE'
                ? {
                    status: 'MISMATCHED',
                    verificationStatus: 'UNVERIFIED',
                    failureReason: reason,
                  }
                : {}),
              metadata: mismatchMeta,
            },
          });
          await tx.auditLog.create({
            data: auditData({
              actorId: params.actor.sub,
              action: 'payment.evidence_mismatch_alert',
              entity: 'payment',
              entityId: trusted.id,
              metadata: {
                businessId: params.businessId,
                paymentId: trusted.id,
                evidenceRole,
                risk: true,
                mismatchReasons: [reason],
                paymentStatusPreserved: trusted.status,
                rewardStatusPreserved: trusted.rewardStatus,
              },
            }),
          });
        });
        params.image.tempPath = null;
      } else if (evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' && !terminalPreserve) {
        await this.prisma.paymentTransaction.update({
          where: { id: trusted.id },
          data: {
            evidenceStatus: tempMismatchPath ? 'MISMATCHED' : trusted.evidenceStatus,
            status: 'MISMATCHED',
            verificationStatus: 'UNVERIFIED',
            failureReason: reason,
            metadata: mismatchMeta,
          },
        });
      }
      const payment = await this.payments.get(params.actor, params.businessId, trusted.id);
      await this.persistAudit(params.actor, params.businessId, trusted.id, 'MISMATCH', {
        providerId: params.provider.id,
        primaryProviderId: trusted.providerId,
        reasonCode: reason,
        reasons: [reason],
        linkedTrustedSms: false,
        evidenceRole,
        captureType: params.input.captureType,
        hasImage: Boolean(params.image),
      });
      if (params.image?.tempPath) await this.safestUnlink(params.image.tempPath);
      if (params.image) params.image.tempPath = null;
      return {
        payment,
        scanStatus: payment.scanStatus,
        duplicate: false,
        candidates: [],
        conflicts: [reason],
        receiptVerification: {
          outcome: 'MISMATCH',
          reasonCode: reason,
          reasons: [reason],
          receipt: { status: 'NOT_CHECKED' },
          verifiedAt: nowIso,
        },
      };
    }

    const attachmentKey = createHash('sha256')
      .update(
        [
          params.provider.id,
          trusted.providerId,
          params.ref,
          params.storedReceiptUrl ??
            params.image?.hash ??
            `${params.input.captureType}:${params.input.idempotencyKey}`,
        ].join('|'),
      )
      .digest('hex')
      .slice(0, 24);
    const meta = metadataObject(trusted.metadata);
    const configuredAccounts = await this.prisma.paymentReceivingAccount.findMany({
      where: { businessId: params.businessId, providerId: trusted.providerId, active: true },
      select: { receiverName: true, accountNormalized: true },
    });
    const evidenceMatch =
      params.customerEvidence != null
        ? evaluatePaymentEvidence({
            extracted: params.customerEvidence,
            ocrConfidence: params.image ? params.ocrConfidence ?? 0 : 1,
            evidenceRole,
            payment: {
              providerId: trusted.providerId,
              transactionRef: trusted.transactionRef,
              amountEtb: trusted.amountEtb.toString(),
              customerPhone: trusted.customerPhone,
              customerName: trusted.customerName,
              receiverName: trusted.receiverName,
              receiverAccountMasked: trusted.receiverAccountMasked,
              transactionAt: trusted.transactionAt,
              metadata: trusted.metadata,
            },
            configuredAccounts,
          })
        : null;
    const evidenceStatus = evidenceMatch
      ? evidenceMatch.status
      : 'MANUAL_REVIEW';
    const evidenceMismatchReasons = evidenceMatch?.mismatchReasons ?? [];
    const evidenceMissingFields = evidenceMatch?.missingFields ?? [];
    const evidenceComparison = (evidenceMatch?.comparisonResults ?? []) as object;
    const existingAttachments = Array.isArray(meta.receiptAttachments)
      ? (meta.receiptAttachments as unknown[]).filter(
          (row): row is Record<string, unknown> =>
            typeof row === 'object' && row !== null && !Array.isArray(row),
        )
      : [];
    const alreadyAttached = existingAttachments.some((row) => row.key === attachmentKey);
    const nextAttachments = alreadyAttached
      ? existingAttachments
      : [
          ...existingAttachments,
          {
            key: attachmentKey,
            scanProviderId: params.provider.id,
            primaryProviderId: trusted.providerId,
            transactionRef: params.ref,
            amountEtb: params.amount,
            receiptUrl: params.storedReceiptUrl,
            captureType: params.input.captureType,
            inputSource: params.input.inputSource ?? null,
            classification:
              evidenceRole === 'CUSTOMER_PAYER_EVIDENCE'
                ? 'OUTGOING_PAYMENT'
                : 'INCOMING_PAYMENT',
            evidenceRole,
            payerName: params.extracted.payerName,
            payerPhone: params.extracted.payerPhone,
            receiverName: params.extracted.receiverName,
            receiverAccount: params.extracted.receiverAccount,
            transactionAt: params.extracted.transactionAt?.toISOString() ?? null,
            transactionDate: params.extracted.transactionDate,
            ocrConfidence: params.ocrConfidence,
            linkedAt: nowIso,
            linkedById: params.actor.sub,
          },
        ];
    const tempImagePath = params.image?.tempPath ?? null;
    const nextDualEvidence = {
      ...metadataObject(meta.dualEvidence),
      ownerReceiverEvidence: {
        role: 'OWNER_RECEIVER_EVIDENCE',
        trusted: true,
        source: 'TRUSTED_OWNER_SMS',
        direction: 'RECEIVED',
        transactionRef: trusted.transactionRef,
        amountEtb: trusted.amountEtb.toString(),
        matchedAt: nowIso,
      },
      ...(evidenceRole === 'CUSTOMER_PAYER_EVIDENCE'
        ? {
            customerPayerEvidence: {
              role: evidenceRole,
              present: true,
              status: evidenceStatus,
              mismatchReasons: evidenceMismatchReasons,
              missingFields: evidenceMissingFields,
              trustedOwnerSms: true,
              matchedAt: nowIso,
            },
          }
        : {}),
    };
    const linkedEvidenceData = {
      ...(params.customerEvidence ?? {}),
      ...(params.customerEvidence
        ? { providerId: params.customerEvidence.providerId ?? params.provider.id }
        : {}),
      evidenceRole,
      ...(params.ocrText ? { ocrText: redactSensitivePaymentText(params.ocrText) } : {}),
      ...(params.ocrPreprocessing ? { preprocessing: params.ocrPreprocessing } : {}),
    } as Prisma.InputJsonValue;
    const customerLinkedFields =
      evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' && !terminalPreserve
        ? evidenceStatus === 'MATCHED' && trustedOwner
          ? {
              status: trusted.customerId ? ('VERIFIED' as const) : ('PENDING_CUSTOMER_MATCH' as const),
              verificationStatus: 'VERIFIED' as const,
              failureReason: trusted.customerId ? null : 'CUSTOMER_IDENTIFICATION_PENDING',
            }
          : evidenceStatus === 'MISMATCHED'
            ? {
                status: 'MISMATCHED' as const,
                verificationStatus: 'UNVERIFIED' as const,
                failureReason: evidenceMismatchReasons[0] ?? 'EVIDENCE_MISMATCH',
              }
            : {
                status: 'MANUAL_REVIEW' as const,
                verificationStatus: 'UNVERIFIED' as const,
                failureReason:
                  evidenceMissingFields[0] ?? 'CUSTOMER_EVIDENCE_MANUAL_REVIEW',
              }
        : {};
    await this.prisma.$transaction(async (tx) => {
      await tx.paymentTransaction.update({
        where: { id: trusted.id },
        data: {
          metadata: {
            ...meta,
            ...(params.storedReceiptUrl && !meta.receiptUrl
              ? { receiptUrl: params.storedReceiptUrl }
              : {}),
            ...(evidenceRole === 'CUSTOMER_PAYER_EVIDENCE'
              ? { evidenceRole: 'CUSTOMER_PAYER_EVIDENCE' }
              : {}),
            ...(trustedOwner
              ? {
                  ownerEvidence: {
                    ...metadataObject(meta.ownerEvidence),
                    trusted: true,
                    source: 'TRUSTED_OWNER_SMS',
                    receivedAt: trusted.receivedAt.toISOString(),
                    transactionRef: trusted.transactionRef,
                    amountEtb: trusted.amountEtb.toString(),
                    senderId: trusted.senderId,
                  },
                }
              : {}),
            dualEvidence: nextDualEvidence,
            receiptAttachments: nextAttachments,
          } as Prisma.InputJsonValue,
          ...customerLinkedFields,
          ...(params.image && tempImagePath && !alreadyAttached
            ? { evidenceStatus }
            : {}),
        },
      });
      if (params.image && tempImagePath && !alreadyAttached) {
        const existingEvidence = await tx.paymentEvidence.findUnique({
          where: {
            paymentId_imageHash: { paymentId: trusted.id, imageHash: params.image.hash },
          },
        });
        if (!existingEvidence) {
          await tx.paymentEvidence.create({
            data: {
              paymentId: trusted.id,
              businessId: params.businessId,
              uploadedById: params.actor.sub,
              originalImagePath: tempImagePath.split(/[\\/]/).pop()!,
              imageMimeType: params.image.mimeType,
              imageSize: params.image.size,
              imageHash: params.image.hash,
              evidenceRole,
              ocrExtractedData: linkedEvidenceData,
              ocrConfidence: params.ocrConfidence,
              evidenceMatchStatus: evidenceStatus,
              mismatchReasons: evidenceMismatchReasons as Prisma.InputJsonValue,
              missingFields: evidenceMissingFields as Prisma.InputJsonValue,
              comparisonResults: evidenceComparison,
            },
          });
        } else if (params.customerEvidence) {
          await tx.paymentEvidence.update({
            where: { id: existingEvidence.id },
            data: {
              evidenceRole,
              ocrExtractedData: linkedEvidenceData,
              ocrConfidence: params.ocrConfidence,
              evidenceMatchStatus: evidenceStatus,
              mismatchReasons: evidenceMismatchReasons as Prisma.InputJsonValue,
              missingFields: evidenceMissingFields as Prisma.InputJsonValue,
              comparisonResults: evidenceComparison,
            },
          });
        }
      }
      await tx.auditLog.create({
        data: auditData({
          actorId: params.actor.sub,
          action: alreadyAttached
            ? 'payment.receipt_attachment_replayed'
            : evidenceRole === 'CUSTOMER_PAYER_EVIDENCE'
              ? 'payment.customer_payer_evidence_linked'
              : 'payment.receipt_linked_to_trusted_sms',
          entity: 'payment',
          entityId: trusted.id,
          metadata: {
            businessId: params.businessId,
            paymentId: trusted.id,
            scanProviderId: params.provider.id,
            primaryProviderId: trusted.providerId,
            transactionRef: params.ref,
            amountEtb: params.amount,
            evidenceRole,
            evidenceStatus,
            mismatchReasons: evidenceMismatchReasons,
            attachmentKey,
            alreadyAttached,
          },
        }),
      });
    });
    if (params.image && tempImagePath && !alreadyAttached) params.image.tempPath = null;
    await this.safestUnlink(params.image?.tempPath ?? null);
    if (params.image) params.image.tempPath = null;

    if (
      evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' &&
      trustedOwner &&
      evidenceStatus === 'MATCHED'
    ) {
      await this.payments.autoIdentifyAndReward(params.actor, params.businessId, trusted.id);
    }
    const payment = await this.payments.get(params.actor, params.businessId, trusted.id);
    const outcome: ReceiptVerificationOutcome =
      payment.status === 'MISMATCHED' ||
      (evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' &&
        evidenceStatus === 'MISMATCHED' &&
        payment.verificationStatus !== 'VERIFIED')
        ? 'MISMATCH'
        : payment.verificationStatus === 'VERIFIED' &&
            (payment.status === 'VERIFIED' || payment.status === 'PENDING_CUSTOMER_MATCH')
          ? 'VERIFIED'
          : 'MANUAL_REVIEW';
    const reasonCode =
      outcome === 'VERIFIED'
        ? null
        : outcome === 'MISMATCH'
          ? evidenceMismatchReasons[0] ?? trusted.failureReason ?? 'EVIDENCE_MISMATCH'
          : payment.failureReason ?? trusted.failureReason ?? 'TRUSTED_SMS_PENDING_REVIEW';
    const reasons = reasonCode ? [reasonCode] : [];
    return {
      payment,
      scanStatus: payment.scanStatus,
      duplicate: false,
      candidates: [],
      conflicts: reasons,
      receiptVerification: {
        outcome,
        reasonCode,
        reasons,
        receipt: { status: 'NOT_CHECKED' },
        verifiedAt: nowIso,
      },
    };
  }

  async verify(
    actor: AuthUser,
    businessId: string,
    input: VerifyPaymentReceiptInput,
    file?: Express.Multer.File,
  ): Promise<VerifyPaymentReceiptResponse> {
    await this.assertAccess(actor, businessId);
    const outgoingMessage =
      'This is a debit/outgoing payment, not a customer payment. Please upload the incoming payment confirmation.';
    const ownerOnlyRole = input.evidenceRole === 'OWNER_RECEIVER_EVIDENCE';
    // Customer payer evidence may legitimately be an outgoing "You sent..."
    // message. Only explicit owner-receiver evidence with outgoing/debit
    // direction is rejected as an owner debit.
    if (ownerOnlyRole && input.direction && input.direction !== 'CREDIT') {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'PAYMENT_NOT_CREDIT', outgoingMessage);
    }
    if (input.classification) {
      if (input.classification === 'OUTGOING_PAYMENT' && ownerOnlyRole) {
        throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'PAYMENT_NOT_CREDIT', outgoingMessage);
      }
      if (
        input.classification !== 'INCOMING_PAYMENT' &&
        input.classification !== 'OUTGOING_PAYMENT'
      ) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'SMS_NOT_INCOMING_PAYMENT',
          'Only successful payment confirmations can be used.',
        );
      }
    }

    let image: PreparedImage | null = null;
    let ocrFailure: string | null = null;
    let ocrConfidence: number | null = null;
    let ocrText: string | null = null;
    let ocrPreprocessing: unknown = undefined;
    let serverExtract: ReceiptOcrExtraction | null = null;
    let providerId = input.providerId?.trim().toLowerCase() || null;

    try {
      if (file) {
        image = this.validateImage(file);
        const tempPath = await this.storeTemporaryImage(image);
        try {
          const ocrResult = await this.ocr.recognize(tempPath);
          ocrConfidence = ocrResult.confidence;
          ocrText = redactSensitivePaymentText(ocrResult.text);
          ocrPreprocessing = ocrResult.preprocessing;
          const detected = extractReceiptFieldsFromOcr(ocrResult.text, null);
          serverExtract = detected.providerId
            ? detected
            : extractReceiptFieldsFromOcr(ocrResult.text, providerId);
          if (!providerId && detected.providerId) providerId = detected.providerId;
          if (
            serverExtract.classification === 'OUTGOING_PAYMENT' &&
            ownerOnlyRole
          ) {
            throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'PAYMENT_NOT_CREDIT', outgoingMessage);
          }
          if (
            serverExtract.classification === 'PAYMENT_REVERSAL' ||
            serverExtract.classification === 'PAYMENT_FAILED' ||
            serverExtract.classification === 'OTP_ONLY'
          ) {
            throw apiError(
              HttpStatus.UNPROCESSABLE_ENTITY,
              'SMS_NOT_INCOMING_PAYMENT',
              'Only successful payment confirmations can be used.',
            );
          }
          if (ocrResult.confidence < EVIDENCE_OCR_MIN_CONFIDENCE) {
            ocrFailure = 'LOW_OCR_CONFIDENCE';
          } else if (
            serverExtract.classification !== 'INCOMING_PAYMENT' &&
            serverExtract.classification !== 'OUTGOING_PAYMENT'
          ) {
            ocrFailure = serverExtract.reason ?? 'OCR_UNREADABLE';
          } else if (!serverExtract.amountEtb) {
            ocrFailure = serverExtract.reason ?? 'OCR_UNREADABLE';
          }
        } catch (error) {
          if (error instanceof Error && 'getStatus' in error) throw error;
          ocrFailure = 'OCR_FAILED';
          this.logger.warn(
            `payment.receipt_ocr_failed businessId=${businessId} error=${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }

      // Server-side OCR provider detection is authoritative over the app hint
      // (COOPay must win over generic EBirr when the text/URL identifies COOPay).
      if (serverExtract?.providerId) providerId = serverExtract.providerId;
      if (!providerId) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'UNSUPPORTED_PAYMENT_PROVIDER',
          'This payment provider is not supported yet.',
        );
      }
      const provider = findPaymentProvider(providerId);
      if (!provider) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'UNSUPPORTED_PAYMENT_PROVIDER',
          'This payment provider is not supported yet.',
        );
      }

      // Merge server-extracted OCR fields over app-supplied untrusted fields.
      const rawRef = (serverExtract?.transactionRef ?? input.transactionRef)?.trim() || null;
      const ref = rawRef ? normalizeTransactionRef(rawRef) : null;
      if (rawRef && !ref) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'INVALID_TRANSACTION_REFERENCE',
          'The transaction reference is not valid.',
        );
      }

      let amount = input.amountEtb;
      if (serverExtract?.amountEtb) {
        const fromOcr = normalizePaymentAmount(serverExtract.amountEtb);
        if (fromOcr.ok) amount = fromOcr.amount;
      }
      const normalizedAmount = normalizePaymentAmount(amount);
      if (!normalizedAmount.ok) {
        throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_PAYMENT_AMOUNT', 'Invalid payment amount.');
      }
      amount = normalizedAmount.amount;

      const transactionAtIso = serverExtract?.transactionAt ?? input.transactionAt ?? null;
      if (transactionAtIso) {
        const parsed = new Date(transactionAtIso);
        if (Number.isNaN(parsed.getTime())) {
          throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_TRANSACTION_DATE', 'Invalid transaction date.');
        }
      }
      const transactionDate = serverExtract?.transactionDate ?? input.transactionDate ?? null;
      const transactionTimeUnknown = serverExtract
        ? serverExtract.transactionTimeUnknown
        : input.transactionTimeUnknown === true;

      const payerName = serverExtract?.payerName ?? input.payerName ?? null;
      const payerPhone = serverExtract?.payerPhone ?? input.payerPhone ?? null;
      const payerAccountMasked = serverExtract?.payerAccountMasked ?? input.payerAccountMasked ?? null;
      const receiverName = serverExtract?.receiverName ?? input.receiverName ?? null;
      const receiverAccount = serverExtract?.receiverAccount ?? input.receiverAccount ?? null;
      const receiptUrl = serverExtract?.receiptUrl ?? input.receiptUrl?.trim() ?? null;
      const storedReceiptUrl = normalizeReceiptUrl(receiptUrl);

      if (file && serverExtract?.providerId == null && serverExtract && !ocrFailure) {
        ocrFailure = 'OCR_PROVIDER_UNKNOWN';
      }

      const outgoingEvidenceCue =
        input.evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' ||
        input.direction === 'OUTGOING' ||
        input.classification === 'OUTGOING_PAYMENT' ||
        serverExtract?.classification === 'OUTGOING_PAYMENT';
      const evidenceRole: EvidenceRole =
        input.evidenceRole === 'OWNER_RECEIVER_EVIDENCE'
          ? 'OWNER_RECEIVER_EVIDENCE'
          : outgoingEvidenceCue
            ? 'CUSTOMER_PAYER_EVIDENCE'
            : 'OWNER_RECEIVER_EVIDENCE';
      const isCustomerPayerEvidence = evidenceRole === 'CUSTOMER_PAYER_EVIDENCE';

      let customerEvidence: EvidenceExtractedData | null = null;
      if (isCustomerPayerEvidence) {
        const base =
          file && ocrText
            ? extractEvidenceFromOcr(ocrText, provider.id)
            : extractEvidenceFromOcr('', provider.id);
        const explicitOutgoing =
          input.direction === 'OUTGOING' || input.classification === 'OUTGOING_PAYMENT';
        const direction =
          base.direction !== 'UNKNOWN'
            ? base.direction
            : explicitOutgoing
              ? 'OUTGOING'
              : 'UNKNOWN';
        const transactionStatus =
          base.transactionStatus !== 'UNKNOWN'
            ? base.transactionStatus
            : explicitOutgoing
              ? 'CONFIRMED'
              : 'UNKNOWN';
        customerEvidence = {
          ...base,
          providerId: base.providerId ?? provider.id,
          transactionRef: base.transactionRef ?? ref,
          amountEtb: base.amountEtb ?? amount,
          senderName: base.senderName ?? (payerName?.trim() || null),
          senderPhone:
            base.senderPhone ?? (payerPhone ? normalizeCustomerPhone(payerPhone) : null),
          receiverName: base.receiverName ?? (receiverName?.trim() || null),
          receiverAccount: base.receiverAccount ?? (receiverAccount?.trim() || null),
          transactionAt: base.transactionAt ?? transactionAtIso ?? null,
          transactionDate: base.transactionDate ?? transactionDate,
          transactionTimeUnknown: base.transactionTimeUnknown || transactionTimeUnknown,
          transactionStatus,
          direction,
          classification:
            base.classification !== 'UNKNOWN'
              ? base.classification
              : direction === 'OUTGOING'
                ? 'OUTGOING_PAYMENT'
                : 'UNKNOWN',
          evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
        };
      }

      const extracted: ReceiptVerificationExtracted = {
        providerId: provider.id,
        transactionRef: ref,
        amountEtb: amount,
        transactionAt: transactionAtIso ? new Date(transactionAtIso) : null,
        transactionDate,
        transactionTimeUnknown,
        payerName,
        payerPhone,
        receiverName,
        receiverAccount,
        receiptUrl,
      };

      const scanInput: ScanPaymentInput = {
        captureType: input.captureType,
        providerId: provider.id,
        ...(ref ? { transactionRef: ref } : {}),
        amountEtb: amount,
        ...(transactionAtIso ? { transactionAt: new Date(transactionAtIso).toISOString() } : {}),
        ...(payerName?.trim() ? { payerName: payerName.trim() } : {}),
        ...(payerPhone?.trim() ? { payerPhone: payerPhone.trim() } : {}),
        ...(payerAccountMasked?.trim() ? { payerAccountMasked: payerAccountMasked.trim() } : {}),
        ...(receiverName?.trim() ? { receiverName: receiverName.trim() } : {}),
        ...(receiverAccount?.trim() ? { receiverAccount: receiverAccount.trim() } : {}),
        ...(storedReceiptUrl ? { receiptUrl: storedReceiptUrl } : {}),
        ...(input.customerId ? { customerId: input.customerId } : {}),
        ...(input.customerPhone ? { customerPhone: input.customerPhone } : {}),
        ...(input.customerCode ? { customerCode: input.customerCode } : {}),
        ...(input.inputSource === 'SHARE' || input.inputSource === 'PASTE'
          ? { inputSource: input.inputSource }
          : {}),
        ...(isCustomerPayerEvidence ? { evidenceRole: 'CUSTOMER_PAYER_EVIDENCE' } : {}),
        idempotencyKey: input.idempotencyKey,
      };

      const linked = await this.tryLinkTrustedSms({
        actor,
        businessId,
        provider,
        ref,
        amount,
        extracted,
        storedReceiptUrl,
        input,
        ocrConfidence,
        image,
        evidenceRole,
        customerEvidence,
        ocrText,
        ocrPreprocessing,
      });
      if (linked) return linked;

      const familyProviderIds = providerFamilyIds(provider.id);
      const existingByRef = ref
        ? await this.prisma.paymentTransaction.findFirst({
            where: {
              businessId,
              providerId: { in: familyProviderIds },
              transactionRef: ref,
              status: { not: 'DUPLICATE' },
            },
          })
        : null;
      if (existingByRef && !isCustomerPayerEvidence) {
        if (await this.isExactReplay(actor, businessId, existingByRef, scanInput, provider.id, ref)) {
          const stored = this.storedVerification(existingByRef.metadata);
          if (stored) {
            await this.safestUnlink(image?.tempPath ?? null);
            return this.buildStoredReplay(actor, businessId, existingByRef, stored);
          }
        }
        const payment = await this.payments.get(actor, businessId, existingByRef.id);
        await this.persistAudit(actor, businessId, existingByRef.id, 'DUPLICATE', {
          providerId: provider.id,
          reasonCode: 'DUPLICATE_REFERENCE',
          reasons: ['DUPLICATE_REFERENCE'],
          captureType: input.captureType,
          hasImage: Boolean(file),
        });
        await this.safestUnlink(image?.tempPath ?? null);
        return {
          payment,
          scanStatus: payment.scanStatus,
          duplicate: true,
          candidates: [],
          conflicts: ['DUPLICATE_REFERENCE'],
          receiptVerification: {
            outcome: 'DUPLICATE',
            reasonCode: 'DUPLICATE_REFERENCE',
            reasons: ['DUPLICATE_REFERENCE'],
            receipt: { status: 'NOT_CHECKED' },
            verifiedAt: new Date().toISOString(),
          },
        };
      }

      const scan: ScanPaymentResponse = await this.payments.scanPayment(actor, businessId, scanInput);
      if (scan.duplicate && !isCustomerPayerEvidence) {
        const row = await this.prisma.paymentTransaction.findUnique({
          where: { id: scan.payment.id },
        });
        if (row && (await this.isExactReplay(actor, businessId, row, scanInput, provider.id, ref))) {
          const stored = this.storedVerification(row.metadata);
          if (stored) {
            await this.safestUnlink(image?.tempPath ?? null);
            return this.buildStoredReplay(actor, businessId, row, stored);
          }
        }
        await this.safestUnlink(image?.tempPath ?? null);
        await this.persistAudit(actor, businessId, scan.payment.id, 'DUPLICATE', {
          providerId: provider.id,
          reasonCode: 'DUPLICATE_REFERENCE',
          reasons: ['DUPLICATE_REFERENCE'],
          captureType: input.captureType,
          hasImage: Boolean(file),
        });
        return {
          payment: scan.payment,
          scanStatus: scan.scanStatus,
          duplicate: true,
          candidates: scan.candidates,
          conflicts: ['DUPLICATE_REFERENCE'],
          receiptVerification: {
            outcome: 'DUPLICATE',
            reasonCode: 'DUPLICATE_REFERENCE',
            reasons: ['DUPLICATE_REFERENCE'],
            receipt: { status: 'NOT_CHECKED' },
            verifiedAt: new Date().toISOString(),
          },
        };
      }

      const row = await this.prisma.paymentTransaction.findUniqueOrThrow({
        where: { id: scan.payment.id },
      });

      const configuredAccounts: ConfiguredReceivingAccount[] =
        await this.prisma.paymentReceivingAccount.findMany({
          where: { businessId, providerId: provider.id, active: true },
          select: { receiverName: true, accountNormalized: true },
        });

      const nowDate = new Date();
      const nowIso = nowDate.toISOString();
      let outcome: ReceiptVerificationOutcome;
      let reasons: string[];
      let receiptMeta: StoredReceiptVerification['receipt'] = { status: 'NOT_CHECKED' };
      let duplicateOfId: string | null = null;
      let receiptReference: string | null = null;
      let receiptEvidence: ReceiptEvidence | null = null;
      let customerEvidenceStatus:
        | 'MATCHED'
        | 'MISMATCHED'
        | 'MANUAL_REVIEW'
        | 'OCR_FAILED'
        | null = null;
      let customerMismatchReasons: string[] = [];
      let customerMissingFields: string[] = [];
      let customerComparisonResults: unknown[] = [];
      let nextCustomerStatus:
        | 'PENDING_CONFIRMATION'
        | 'MANUAL_REVIEW'
        | 'MISMATCHED'
        | null = null;

      if (isCustomerPayerEvidence) {
        // Customer outgoing/payer evidence is never verified from a screenshot
        // or customer-provided receipt link. It is stored and matched for dual
        // evidence, waiting for the trusted owner incoming SMS.
        const evidence = customerEvidence!;
        const match = evaluatePaymentEvidence({
          extracted: evidence,
          ocrConfidence: file ? ocrConfidence ?? 0 : 1,
          evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
          payment: {
            providerId: row.providerId,
            transactionRef: row.transactionRef,
            amountEtb: row.amountEtb.toString(),
            customerPhone: row.customerPhone,
            customerName: row.customerName,
            receiverName: row.receiverName,
            receiverAccountMasked: row.receiverAccountMasked,
            transactionAt: row.transactionAt,
            metadata: row.metadata,
          },
          configuredAccounts,
        });
        customerMismatchReasons = [...match.mismatchReasons];
        customerMissingFields = [...match.missingFields];
        customerComparisonResults = match.comparisonResults;
        const preserveExisting =
          row.verificationStatus === 'VERIFIED' ||
          row.rewardStatus === 'REWARDED' ||
          row.status === 'REWARDED' ||
          row.status === 'VERIFIED';
        if (ocrFailure) {
          outcome = 'MANUAL_REVIEW';
          reasons = [ocrFailure];
          customerEvidenceStatus = 'MANUAL_REVIEW';
          nextCustomerStatus = preserveExisting ? null : 'MANUAL_REVIEW';
        } else if (match.status === 'MISMATCHED') {
          outcome = 'MISMATCH';
          reasons =
            match.mismatchReasons.length > 0 ? match.mismatchReasons : ['EVIDENCE_MISMATCH'];
          customerEvidenceStatus = 'MISMATCHED';
          nextCustomerStatus = preserveExisting ? null : 'MISMATCHED';
        } else if (match.status === 'MANUAL_REVIEW') {
          outcome = 'MANUAL_REVIEW';
          reasons =
            match.missingFields.length > 0
              ? match.missingFields
              : ['EVIDENCE_MANUAL_REVIEW'];
          customerEvidenceStatus = 'MANUAL_REVIEW';
          nextCustomerStatus = preserveExisting ? null : 'MANUAL_REVIEW';
        } else {
          outcome = 'MANUAL_REVIEW';
          reasons = ['OWNER_RECEIVER_EVIDENCE_PENDING'];
          customerEvidenceStatus = 'MANUAL_REVIEW';
          nextCustomerStatus = preserveExisting ? null : 'PENDING_CONFIRMATION';
          if (!customerMissingFields.includes('OWNER_RECEIVER_EVIDENCE')) {
            customerMissingFields.push('OWNER_RECEIVER_EVIDENCE');
            customerMissingFields.sort();
          }
        }
      } else if (ocrFailure) {
        outcome = 'MANUAL_REVIEW';
        reasons = [ocrFailure];
      } else if (!extracted.transactionAt && !(transactionTimeUnknown && transactionDate)) {
        outcome = 'MANUAL_REVIEW';
        reasons = ['MISSING_DATE'];
      } else if (!receiptUrl) {
        outcome = 'MANUAL_REVIEW';
        reasons = ['RECEIPT_LINK_MISSING'];
      } else {
        const receiptResult = await this.receiptVerifier.verify(receiptUrl, {
          providerId: provider.id,
          businessId,
        });
        if (receiptResult.status === 'PARSED') {
          receiptReference = receiptResult.evidence.transactionRef;
          receiptEvidence = receiptResult.evidence;
          receiptMeta = {
            status: 'PARSED',
            host: receiptResult.host,
            urlHash: receiptResult.urlHash,
            sourceKey: receiptResult.sourceKey,
            code: null,
          };
          const other = await this.prisma.paymentTransaction.findFirst({
            where: {
              businessId,
              providerId: { in: familyProviderIds },
              transactionRef: receiptResult.evidence.transactionRef,
              status: { not: 'DUPLICATE' },
              id: { not: row.id },
            },
            select: { id: true },
          });
          duplicateOfId = other?.id ?? null;
        } else {
          receiptMeta = {
            status: 'FAILED',
            host: receiptResult.host,
            urlHash: receiptResult.urlHash,
            sourceKey: null,
            code: receiptResult.code,
          };
        }
        const decision = compareReceiptEvidence({
          extracted,
          receipt: receiptResult,
          configuredAccounts,
          duplicateReference: Boolean(duplicateOfId),
          now: nowDate,
        });
        outcome = decision.outcome;
        reasons = decision.reasons;
      }
      if (!isCustomerPayerEvidence && outcome === 'VERIFIED') {
        // A photo/receipt of an incoming payment is untrusted owner-receiver
        // evidence. Only trusted owner incoming SMS can establish that funds
        // arrived, so a photo alone must wait for the dual-evidence workflow.
        outcome = 'MANUAL_REVIEW';
        reasons = ['OWNER_RECEIVER_EVIDENCE_PENDING'];
      }
      const reasonCode = reasons.length > 0 ? reasons[0] : null;

      const verification: StoredReceiptVerification = {
        outcome,
        reasonCode,
        reasons,
        receipt: receiptMeta,
        verifiedAt: nowIso,
      };

      const payerMatch =
        !isCustomerPayerEvidence &&
        outcome === 'VERIFIED' &&
        receiptEvidence
          ? await this.resolvePayerCustomer(businessId, receiptEvidence, row.customerId)
          : null;
      const photoPayerMatch =
        !isCustomerPayerEvidence &&
        outcome === 'MANUAL_REVIEW' &&
        reasonCode === 'OWNER_RECEIVER_EVIDENCE_PENDING' &&
        receiptEvidence
          ? await this.resolvePayerCustomer(businessId, receiptEvidence, row.customerId)
          : null;
      const meta = metadataObject(row.metadata);
      const existingScan = metadataObject(meta.scan);
      const directionClassification = isCustomerPayerEvidence
        ? null
        : serverExtract?.classification ?? input.classification ?? null;
      const nextMeta: Record<string, unknown> = {
        ...meta,
        ...(storedReceiptUrl ? { receiptUrl: storedReceiptUrl } : {}),
        ...(isCustomerPayerEvidence
          ? {
              evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
              dualEvidence: {
                ...metadataObject(meta.dualEvidence),
                customerPayerEvidence: {
                  role: 'CUSTOMER_PAYER_EVIDENCE',
                  present: true,
                  status: customerEvidenceStatus,
                  mismatchReasons: customerMismatchReasons,
                  missingFields: customerMissingFields,
                  trustedOwnerSms: false,
                  checkedAt: nowIso,
                },
                ownerReceiverEvidence: {
                  role: 'OWNER_RECEIVER_EVIDENCE',
                  trusted: false,
                  direction: null,
                  status: 'AWAITING_TRUSTED_OWNER_SMS',
                },
              },
            }
          : {}),
        ...(directionClassification ? { classification: directionClassification } : {}),
        ...(payerMatch
          ? {
              payerMatch: {
                matched: payerMatch.matched,
                customerId: payerMatch.customerId,
                matchedBy: payerMatch.matchedBy,
                reason: payerMatch.reason,
                checkedAt: nowIso,
              },
            }
          : photoPayerMatch?.matched && photoPayerMatch.customerId
            ? {
                payerMatch: {
                  matched: photoPayerMatch.matched,
                  customerId: photoPayerMatch.customerId,
                  matchedBy: photoPayerMatch.matchedBy,
                  reason: photoPayerMatch.reason,
                  checkedAt: nowIso,
                },
              }
            : {}),
        receiptVerification: verification as unknown as Record<string, unknown>,
      };
      const dateOnlyProvided =
        transactionTimeUnknown && transactionDate != null && !transactionAtIso;
      const existingScanConflicts = stringArray(existingScan.conflicts);
      const adjustedScanConflicts = dateOnlyProvided
        ? existingScanConflicts.filter((code) => code !== 'SCAN_DATE_MISSING')
        : existingScanConflicts;
      if (Object.keys(existingScan).length > 0 && (outcome === 'VERIFIED' || dateOnlyProvided)) {
        nextMeta.scan = {
          ...existingScan,
          ...(transactionDate
            ? { transactionDate, transactionTimeUnknown }
            : {}),
          conflicts: outcome === 'VERIFIED' ? [] : adjustedScanConflicts,
          ...(dateOnlyProvided && existingScan.dateIssue === 'MISSING'
            ? { dateIssue: null }
            : {}),
        };
      }
      if (outcome === 'VERIFIED' && !isCustomerPayerEvidence) {
        nextMeta.receipt = {
          status: 'PARSED',
          host: receiptMeta.host,
          urlHash: receiptMeta.urlHash,
          sourceKey: receiptMeta.sourceKey,
          conflicts: [],
        };
      }

      const updateData: Prisma.PaymentTransactionUpdateInput = {
        metadata: nextMeta as Prisma.InputJsonValue,
      };
      if (isCustomerPayerEvidence) {
        updateData.evidenceStatus = customerEvidenceStatus ?? 'MANUAL_REVIEW';
        if (nextCustomerStatus) {
          updateData.status = nextCustomerStatus;
          updateData.failureReason =
            nextCustomerStatus === 'PENDING_CONFIRMATION'
              ? 'OWNER_RECEIVER_EVIDENCE_PENDING'
              : reasonCode;
        }
      } else if (outcome === 'VERIFIED') {
        updateData.verificationStatus = 'VERIFIED';
        if (!row.transactionRef && receiptReference) {
          updateData.transactionRef = receiptReference;
        }
        if (payerMatch?.matched && payerMatch.customerId) {
          if (row.customerId !== payerMatch.customerId) {
            updateData.customer = { connect: { id: payerMatch.customerId } };
            updateData.matchStatus = 'MATCHED';
          }
          updateData.status = 'VERIFIED';
          updateData.failureReason = null;
        } else if (row.customerId) {
          // Owner explicitly selected a customer in the scan form.
          updateData.status = 'VERIFIED';
          updateData.failureReason = null;
        } else {
          updateData.matchStatus = 'UNMATCHED';
          updateData.status = 'PENDING_CUSTOMER_MATCH';
          updateData.failureReason = payerMatch?.reason ?? 'CUSTOMER_NOT_MATCHED';
        }
      } else if (outcome === 'DUPLICATE') {
        updateData.status = 'DUPLICATE';
        updateData.failureReason = reasonCode ?? 'DUPLICATE_REFERENCE';
        if (duplicateOfId) updateData.duplicateOfId = duplicateOfId;
      } else {
        updateData.failureReason = reasonCode;
        if (reasonCode === 'OWNER_RECEIVER_EVIDENCE_PENDING') {
          updateData.status = 'PENDING_CONFIRMATION';
          updateData.verificationStatus = 'UNVERIFIED';
        }
      }

      let updatedRow = row;
      const tempImagePath = image?.tempPath ?? null;
      try {
        updatedRow = await this.prisma.$transaction(async (tx) => {
          if (image && tempImagePath) {
            const evidenceStatus = isCustomerPayerEvidence
              ? customerEvidenceStatus ?? 'MANUAL_REVIEW'
              : outcome === 'VERIFIED'
                ? 'MATCHED'
                : outcome === 'MISMATCH'
                  ? 'MISMATCHED'
                  : reasonCode === 'OCR_FAILED'
                    ? 'OCR_FAILED'
                    : 'MANUAL_REVIEW';
            const evidenceMismatch = isCustomerPayerEvidence
              ? customerMismatchReasons
              : reasons;
            const evidenceMissing = isCustomerPayerEvidence
              ? customerMissingFields
              : [];
            const evidenceComparison = isCustomerPayerEvidence
              ? (customerComparisonResults as object)
              : ([] as object);
            const extractedPayload = {
              ...(isCustomerPayerEvidence
                ? {
                    ...(customerEvidence ?? {}),
                    providerId: customerEvidence?.providerId ?? provider.id,
                  }
                : (serverExtract ?? {})),
              evidenceRole,
              ...(ocrText ? { ocrText: redactSensitivePaymentText(ocrText) } : {}),
              ...(ocrPreprocessing ? { preprocessing: ocrPreprocessing } : {}),
            } as Prisma.InputJsonValue;
            const existingEvidence = await tx.paymentEvidence.findUnique({
              where: { paymentId_imageHash: { paymentId: row.id, imageHash: image.hash } },
            });
            if (existingEvidence) {
              await tx.paymentEvidence.update({
                where: { id: existingEvidence.id },
                data: {
                  evidenceRole,
                  ocrExtractedData: extractedPayload,
                  ocrConfidence,
                  evidenceMatchStatus: evidenceStatus,
                  mismatchReasons: evidenceMismatch as Prisma.InputJsonValue,
                  missingFields: evidenceMissing as Prisma.InputJsonValue,
                  comparisonResults: evidenceComparison,
                },
              });
            } else {
              await tx.paymentEvidence.create({
                data: {
                  paymentId: row.id,
                  businessId,
                  uploadedById: actor.sub,
                  originalImagePath: tempImagePath.split(/[\\/]/).pop()!,
                  imageMimeType: image.mimeType,
                  imageSize: image.size,
                  imageHash: image.hash,
                  evidenceRole,
                  ocrExtractedData: extractedPayload,
                  ocrConfidence,
                  evidenceMatchStatus: evidenceStatus,
                  mismatchReasons: evidenceMismatch as Prisma.InputJsonValue,
                  missingFields: evidenceMissing as Prisma.InputJsonValue,
                  comparisonResults: evidenceComparison,
                },
              });
            }
            updateData.evidenceStatus = evidenceStatus;
          }
          return tx.paymentTransaction.update({
            where: { id: row.id },
            data: updateData,
          });
        });
        if (image && tempImagePath) image.tempPath = null; // owned by payment_evidence now
      } catch (error) {
        if (isUniqueViolation(error) && outcome === 'VERIFIED') {
          // A concurrent verification already claimed the official reference.
          outcome = 'DUPLICATE';
          reasons = ['DUPLICATE_REFERENCE'];
          const duplicateVerification: StoredReceiptVerification = {
            outcome: 'DUPLICATE',
            reasonCode: 'DUPLICATE_REFERENCE',
            reasons,
            receipt: receiptMeta,
            verifiedAt: nowIso,
          };
          updatedRow = await this.prisma.paymentTransaction.update({
            where: { id: row.id },
            data: {
              status: 'DUPLICATE',
              failureReason: 'DUPLICATE_REFERENCE',
              metadata: {
                ...meta,
                receiptVerification: duplicateVerification as unknown as Record<string, unknown>,
              } as Prisma.InputJsonValue,
            },
          });
          await this.safestUnlink(image?.tempPath ?? null);
          image = null;
        } else {
          throw error;
        }
      }
      await this.safestUnlink(image?.tempPath ?? null);
      image = null;

      const finalVerification =
        this.storedVerification(updatedRow.metadata) ?? verification;
      await this.persistAudit(actor, businessId, row.id, finalVerification.outcome, {
        providerId: provider.id,
        reasonCode: finalVerification.reasonCode,
        reasons: finalVerification.reasons,
        receiptStatus: finalVerification.receipt.status,
        receiptHost: finalVerification.receipt.host ?? null,
        receiptUrlHash: finalVerification.receipt.urlHash ?? null,
        receiptSourceKey: finalVerification.receipt.sourceKey ?? null,
        receiptCode: finalVerification.receipt.code ?? null,
        captureType: input.captureType,
        inputSource: input.inputSource ?? null,
        hasImage: Boolean(file),
        ocrConfidence,
        payerMatched: payerMatch?.matched ?? null,
        payerMatchReason: payerMatch?.reason ?? null,
        payerMatchedBy: payerMatch?.matchedBy ?? null,
      });
      if (payerMatch) {
        this.logger.log(
          `payment.receipt_payer_match payment=${row.id} businessId=${businessId} ` +
            `matched=${payerMatch.matched} by=${payerMatch.matchedBy ?? 'none'} ` +
            `reason=${payerMatch.reason ?? 'none'}`,
        );
      }
      if (isCustomerPayerEvidence) {
        await this.payments.autoIdentifyAndReward(actor, businessId, row.id);
      }

      const payment: PaymentResponse = await this.payments.get(actor, businessId, row.id);
      const conflicts =
        finalVerification.outcome === 'VERIFIED' && payment.failureReason
          ? [payment.failureReason]
          : finalVerification.reasons;
      return {
        payment,
        scanStatus: payment.scanStatus,
        duplicate: finalVerification.outcome === 'DUPLICATE',
        candidates: scan.candidates,
        conflicts,
        receiptVerification: finalVerification,
      };
    } catch (error) {
      if (image?.tempPath) await this.safestUnlink(image.tempPath);
      throw error;
    }
  }

  private async persistAudit(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    outcome: ReceiptVerificationOutcome,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const action =
      outcome === 'VERIFIED'
        ? 'payment.receipt_verified'
        : outcome === 'MISMATCH'
          ? 'payment.receipt_mismatch'
          : outcome === 'DUPLICATE'
            ? 'payment.receipt_duplicate'
            : 'payment.receipt_manual_review';
    try {
      await this.prisma.auditLog.create({
        data: auditData({
          actorId: actor.sub,
          action,
          entity: 'payment',
          entityId: paymentId,
          metadata: { businessId, paymentId, outcome, ...metadata },
        }),
      });
    } catch (error) {
      this.logger.warn(
        `payment.receipt_audit_failed action=${action} error=${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
