import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash, randomUUID } from 'node:crypto';
import { auditData, AuditService } from '../audit/audit.service.js';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import { maskPhone } from '../common/phone.js';
import {
  decodeCursor,
  encodeCursor,
  pageSize,
  type Page,
} from '../common/pagination.js';
import { formatAddisDate, startOfDayAddis } from '../coin-engine/addis-time.js';
import { decimalToScaled, evaluateEarn } from '../coin-engine/coin-math.js';
import { requireStaffBinding } from '../coin-engine/staff-binding.js';
import { allocateCustomerCode } from '../common/customer-code.js';
import {
  isSerializationFailure,
  isUniqueViolation,
} from '../coin-engine/prisma-errors.js';
import { Prisma, PaymentStatus, Role, TransactionType } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PushService } from '../push/push.service.js';
import { formatPaymentRewardSms } from '../sms/sms-templates.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import {
  findPaymentProvider,
  isTrustedSender,
  PAYMENT_PROVIDERS,
  providerFamilyIds,
  type PaymentProviderDef,
} from './payment-providers.js';
import {
  buildPaymentIdempotencyKey,
  compareReceivingAccount,
  DEFAULT_NAME_MATCH_MAX_AMOUNT_ETB,
  evaluateLearnedNameMatch,
  evaluateReceiverMatch,
  normalizeAccountIdentifier,
  normalizeCustomerPhone,
  normalizeFullPayerName,
  normalizePaymentAmount,
  normalizePayerAccountMasked,
  normalizeReceiptUrl,
  normalizeReceiverName,
  normalizeSmsFingerprint,
  normalizeTransactionRef,
  verifyPaymentPayload,
  type ConfiguredReceivingAccount,
  type PayerAliasResolution,
  type PayerJoinedCustomerMatch,
} from './payment-utils.js';
import { parseEbirrSms } from './ebirr-sms-parser.js';
import { parseTelebirrSms } from './telebirr-sms-parser.js';
import {
  evaluatePaymentEvidence,
  inferEvidenceRole,
  type EvidenceExtractedData,
  type EvidenceRole,
} from './payment-evidence-matcher.js';
import { isFsOrderEligible } from './fs-orders.service.js';
import {
  RECEIPT_LINK_VERIFIER,
  type ReceiptEvidence,
  type ReceiptLinkVerification,
  type ReceiptLinkVerifier,
} from './receipt-link-verifier.js';
import type {
  CreateSmsReviewInput,
  IgnorePaymentInput,
  IngestPaymentInput,
  LinkPaymentCandidateInput,
  MatchPaymentInput,
  PaymentCandidateResponse,
  PaymentDeviceResponse,
  PaymentIngestResponse,
  PaymentPayerAliasResponse,
  PaymentQuery,
  RegisterPaymentDeviceInput,
  PaymentResponse,
  PaymentRewardResponse,
  PaymentSettingsResponse,
  ProcessPaymentInput,
  ReceivingAccountInput,
  UpdateReceivingAccountInput,
  ReceivingAccountResponse,
  ResolveSmsReviewInput,
  ReversePaymentInput,
  ScanPaymentInput,
  ScanPaymentResponse,
  SmsReviewListResponse,
  SmsReviewResponse,
  UpdatePaymentSettingsInput,
  VerifyPaymentInput,
} from './dto/payment.dto.js';

const SERIALIZABLE = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable } as const;
const MAX_SERIALIZABLE_ATTEMPTS = 3;
const SIMILAR_PAYMENT_WINDOW_MS = 60 * 60 * 1000;
// Approved similar-payment hold rules for an incoming SMS against non-terminal
// SCAN/MANUAL records with no trusted SMS match. All windows use payment time
// (transactionAt), except a bad-date scan uses its upload time as fallback.
const SCAN_HOLD_NEAR_REF_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const SCAN_HOLD_SAME_AMOUNT_ANY_CUSTOMER_WINDOW_MS = 2 * 60 * 60 * 1000;
const SCAN_HOLD_SAME_AMOUNT_CUSTOMER_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const SCAN_HOLD_REWARDED_SAME_CUSTOMER_WINDOW_MS = 24 * 60 * 60 * 1000;
const SCAN_HOLD_MAX_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const SCAN_DATE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const PRIOR_REWARDED_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const DOUBLE_EARN_WINDOW_MS = 30 * 60 * 1000;
const RECEIPT_TIME_TOLERANCE_MS = 15 * 60 * 1000;
const EBIRR_MIN_AUTO_VERIFY_CONFIDENCE = 0.75;
const TELEBIRR_MIN_AUTO_VERIFY_CONFIDENCE = 0.75;
const AUTO_DEVICE_PROVIDERS = new Set(['ebirr', 'telebirr']);

type ReconcileAutoEvidence = {
  providerId: 'ebirr' | 'telebirr' | null;
  eligible: boolean;
  deviceTrusted: boolean;
};
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidDateOnly(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

type ProcessOutcome = {
  payment: PaymentRow;
  coinsAwarded: number;
  balanceAfter: number;
  alreadyRewarded: boolean;
  rejection?: string;
  noReward?: boolean;
};

const REJECTION_MESSAGES: Record<string, string> = {
  BUSINESS_NOT_ACTIVE: 'This business is not active.',
  CLIENT_NOT_ACTIVE: 'This customer account is not active.',
  COIN_RULE_NOT_CONFIGURED: 'This business has no active coin rule.',
  CUSTOMER_NOT_IN_BUSINESS: 'Customer has no wallet at this business.',
  EARN_BELOW_MIN_PURCHASE: 'This payment is below the minimum purchase for earning coins.',
  AMOUNT_TOO_SMALL: 'The payment amount is too small to earn a coin.',
  EARN_WALLET_FULL: 'The customer wallet reached its maximum balance.',
  DAILY_LIMIT_REACHED: 'The customer reached the daily coin limit.',
};

/** Valid verified payments that earn zero coins are NO_REWARD, never payment failures. */
const NO_REWARD_CODES = new Set([
  'AMOUNT_TOO_SMALL',
  'EARN_BELOW_MIN_PURCHASE',
  'EARN_WALLET_FULL',
  'DAILY_LIMIT_REACHED',
]);

/** Recoverable reward-processing failures that leave the verified payment intact. */
const REWARD_FAILURE_CODES = new Set([
  'BUSINESS_NOT_ACTIVE',
  'CLIENT_NOT_ACTIVE',
  'COIN_RULE_NOT_CONFIGURED',
  'CUSTOMER_NOT_IN_BUSINESS',
]);

/**
 * Caller/precondition errors for which reward processing never started. These
 * must not overwrite the payment's rewardStatus with REWARD_FAILED.
 */
const REWARD_PRECONDITION_CODES = new Set([
  'PAYMENT_NOT_FOUND',
  'PAYMENT_DUPLICATE',
  'PAYMENT_IGNORED',
  'PAYMENT_REVERSED',
  'PAYMENT_AWARDED_BY_STAFF',
  'PAYMENT_NOT_VERIFIED',
  'PAYMENT_NOT_CREDIT',
  'CUSTOMER_NOT_MATCHED',
  'SEPARATE_PAYMENT_CONFIRMATION_REQUIRED',
  'REWARD_NOT_ELIGIBLE',
  'PAYMENT_REWARD_WORKFLOW_INCOMPLETE',
]);

type PaymentRow = Prisma.PaymentTransactionGetPayload<{
  include: { customer: { select: { id: true; fullName: true; phone: true } } };
}> & {
  scannedBy?: { id: string; fullName: string | null; phone: string } | null;
};

type PaymentRowWithScanner = Prisma.PaymentTransactionGetPayload<{
  include: {
    customer: { select: { id: true; fullName: true; phone: true } };
    scannedBy: { select: { id: true; fullName: true; phone: true } };
  };
}>;

type ScanStatus =
  | 'WAITING_FOR_SMS'
  | 'NEEDS_OWNER_REVIEW'
  | 'REWARDED'
  | 'ALREADY_REWARDED'
  | 'REJECTED';

type PaymentMetadata = Record<string, unknown>;

type ScanContext = {
  actor: AuthUser;
  businessId: string;
  providerId: string;
  providerName: string;
  source: 'SCAN' | 'MANUAL';
  captureType: 'QR' | 'OCR' | 'MANUAL';
  ref: string | null;
  amountEtb: string;
  transactionAt: Date;
  payerName: string | null;
  payerPhone: string | null;
  payerAccountMasked: string | null;
  receiverName: string | null;
  receiverAccountMasked: string | null;
  receiptUrl: string | null;
  receiverMatchStatus: 'MATCHED_HINT' | 'MISMATCH' | 'MISSING_ACCOUNT' | 'NOT_CONFIGURED';
  scanDateIssue: 'MISSING' | 'FUTURE' | 'TOO_OLD' | null;
  inputSource: 'SHARE' | 'PASTE' | null;
  selectedCustomerId: string | null;
  conflicts: string[];
  idempotencyKey: string;
  evidenceRole: 'CUSTOMER_PAYER_EVIDENCE' | 'OWNER_RECEIVER_EVIDENCE' | null;
};

type DbClient = PrismaService | Prisma.TransactionClient;

type PaymentExtras = { customerCode?: string | null; walletBalance?: number | null };

type PayerEvidenceSummary = {
  rows: number;
  customerRows: number;
  allCustomerMatched: boolean;
  anyCustomerMismatched: boolean;
  worstStatus: string | null;
  mismatchReasons: string[];
  missingFields: string[];
};

type RewardWorkflowState = {
  payment: PaymentRow & {
    fsOrder?: {
      id: string;
      businessId: string;
      fsNo: string;
      active: boolean;
      orderStatus: string;
      customerId: string | null;
    } | null;
  };
  ownerEvidenceTrusted: boolean;
  customerEvidenceMatched: boolean;
  customerIdentified: boolean;
  fsOrderValid: boolean;
  ready: boolean;
  reason: string | null;
};

type ReceiptAssessment = {
  /** Minimal verification metadata; never contains the fetched page body. */
  metadata: Record<string, unknown> | null;
  conflicts: string[];
  /** True only when a link was present, fetched, parsed and matched every check. */
  verified: boolean | null;
  /** Fetch or parse failed, so verification must not be considered successful. */
  failed: boolean;
};

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
    private readonly audit: AuditService,
    private readonly push: PushService,
    @Inject(RECEIPT_LINK_VERIFIER)
    private readonly receiptVerifier: ReceiptLinkVerifier,
  ) {}

  /**
   * Raw SMS retention: any optional `raw_sms` text is cleared after 7 days.
   * Parsed, structured payment fields stay for the business ledger/audit; the
   * raw message body is the sensitive part and is never returned by the API.
   */
  @Cron('0 4 * * *', { timeZone: 'Africa/Addis_Ababa' })
  async purgeExpiredRawSms(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - 7 * 86_400_000);
    const result = await this.prisma.paymentTransaction.updateMany({
      where: { rawSms: { not: null }, receivedAt: { lt: cutoff } },
      data: { rawSms: null },
    });
    if (result.count > 0) {
      this.logger.log(`payment raw SMS retention: cleared ${result.count} expired message bodies`);
    }
    return result.count;
  }

  providers(): { data: Array<PaymentProviderDef & { supported: boolean }> } {
    return {
      data: PAYMENT_PROVIDERS.map((provider) => ({ ...provider, supported: true })),
    };
  }

  private hashDeviceId(deviceId: string): string {
    return createHash('sha256').update(deviceId.trim()).digest('hex');
  }

  /** Register the authenticated owner's app installation as a trusted EBirr/Telebirr SMS source. */
  async registerOwnerDevice(
    actor: AuthUser,
    businessId: string,
    input: RegisterPaymentDeviceInput,
  ): Promise<PaymentDeviceResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const providerId = input.providerId.trim().toLowerCase();
    if (!AUTO_DEVICE_PROVIDERS.has(providerId)) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'UNSUPPORTED_DEVICE_PROVIDER',
        'Automatic payment device registration is supported for EBirr and Telebirr only.',
      );
    }
    const now = new Date();
    const deviceIdHash = this.hashDeviceId(input.deviceId);
    const device = await this.prisma.ownerPaymentDevice.upsert({
      where: {
        businessId_ownerUserId_providerId_deviceIdHash: {
          businessId,
          ownerUserId: actor.sub,
          providerId,
          deviceIdHash,
        },
      },
      update: { active: true, lastSeenAt: now },
      create: {
        businessId,
        ownerUserId: actor.sub,
        providerId,
        deviceIdHash,
        active: true,
        lastSeenAt: now,
      },
    });
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.device_registered',
      entity: 'business',
      entityId: businessId,
      metadata: { providerId, deviceIdHash: deviceIdHash.slice(0, 12) },
    });
    return {
      id: device.id,
      providerId: device.providerId,
      active: device.active,
      registeredAt: device.createdAt.toISOString(),
    };
  }

  private async isTrustedPaymentDevice(
    businessId: string,
    ownerUserId: string,
    providerId: string,
    deviceId: string | undefined,
  ): Promise<boolean> {
    if (!deviceId || deviceId.trim().length < 8) return false;
    const row = await this.prisma.ownerPaymentDevice.findUnique({
      where: {
        businessId_ownerUserId_providerId_deviceIdHash: {
          businessId,
          ownerUserId,
          providerId,
          deviceIdHash: this.hashDeviceId(deviceId),
        },
      },
      select: { active: true },
    });
    return row?.active === true;
  }

  /**
   * Deterministic auto-join for an existing CLIENT matched by exact provider
   * sender phone. Uses the same unique wallet key and join-bonus ledger rule as
   * the normal client join workflow, so concurrent/duplicate SMS cannot create
   * duplicate wallets or bonuses.
   */
  private async ensureProviderCustomerWallet(
    customerId: string,
    businessId: string,
    providerId: 'ebirr' | 'telebirr',
  ): Promise<boolean> {
    const existing = await this.prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId, businessId } },
      select: { customerId: true },
    });
    if (existing) return false;
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { status: true },
    });
    if (!business || business.status !== 'ACTIVE') return false;
    try {
      await this.prisma.$transaction(async (tx) => {
        const again = await tx.coinWallet.findUnique({
          where: { customerId_businessId: { customerId, businessId } },
          select: { customerId: true },
        });
        if (again) return;
        const rule = await tx.coinRule.findUnique({
          where: { businessId },
          select: { active: true, joinBonusCoins: true, redeemActivationCoins: true },
        });
        const bonus = rule?.active && rule.joinBonusCoins > 0 ? rule.joinBonusCoins : 0;
        const now = new Date();
        const activatedAt =
          rule?.redeemActivationCoins != null && bonus >= rule.redeemActivationCoins ? now : null;
        const customerCode = await allocateCustomerCode(tx, businessId);
        await tx.coinWallet.create({
          data: { customerId, businessId, balance: bonus, customerCode, activatedAt },
        });
        if (bonus > 0) {
          await tx.transaction.create({
            data: {
              type: 'ADJUST',
              customerId,
              businessId,
              coins: bonus,
              referenceId: 'JOIN_BONUS',
              idempotencyKey: `JOIN_BONUS:${customerId}`,
            },
          });
        }
        await tx.auditLog.create({
          data: auditData({
            actorId: customerId,
            action: `client.auto_joined_via_${providerId}_payment`,
            entity: 'business',
            entityId: businessId,
            metadata: { customerId, joinBonusCoins: bonus, providerId },
          }),
        });
      });
      return true;
    } catch (error) {
      if (isUniqueViolation(error)) return false;
      throw error;
    }
  }

  /**
   * Queue an unknown/ambiguous SMS for owner review. Nothing is verified or
   * rewarded from this queue; it only preserves the original message and the
   * parser's non-authoritative decision for audit.
   */
  async createSmsReview(
    actor: AuthUser,
    businessId: string,
    input: CreateSmsReviewInput,
  ): Promise<SmsReviewResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const senderId = input.senderId.trim();
    const rawSms = input.rawSms.trim();
    if (!senderId || !rawSms) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'SMS_REVIEW_INVALID',
        'Sender and raw SMS are required.',
      );
    }
    const receivedAt = input.receivedAt ? new Date(input.receivedAt) : new Date();
    if (Number.isNaN(receivedAt.getTime())) {
      throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_RECEIVED_AT', 'receivedAt is not a valid date.');
    }
    const requestedProvider = input.providerId
      ? findPaymentProvider(input.providerId)
      : PAYMENT_PROVIDERS.find((candidate) => isTrustedSender(candidate, senderId));
    let providerId: string | null = requestedProvider?.id ?? null;
    let classification = 'UNKNOWN';
    let reason: string | null = 'UNSUPPORTED_OR_UNKNOWN_PROVIDER';
    let matchedTemplate: string | null = null;
    let parserConfidence: number | null = null;
    if (requestedProvider?.id === 'ebirr') {
      const parsed = parseEbirrSms(senderId, rawSms, receivedAt);
      providerId = 'ebirr';
      classification = parsed.classification;
      reason = parsed.reason;
      matchedTemplate = parsed.parserTemplate;
      parserConfidence = parsed.parserConfidence;
    } else if (requestedProvider?.id === 'telebirr') {
      const parsed = parseTelebirrSms(senderId, rawSms, receivedAt);
      providerId = 'telebirr';
      classification = parsed.classification;
      reason = parsed.reason;
      matchedTemplate = parsed.parserTemplate;
      parserConfidence = parsed.parserConfidence;
    }
    const smsHash = createHash('sha256')
      .update(`${senderId.toUpperCase()}|${rawSms.replace(/\s+/g, ' ').trim()}`)
      .digest('hex');
    const existing = await this.prisma.paymentSmsReview.findUnique({
      where: { businessId_smsHash: { businessId, smsHash } },
    });
    if (existing) return this.toSmsReviewResponse(existing);
    const created = await this.prisma.paymentSmsReview.create({
      data: {
        businessId,
        providerId,
        senderId,
        rawSms,
        smsHash,
        receivedAt,
        classification,
        reason,
        matchedTemplate,
        parserConfidence,
        status: 'PENDING',
        createdById: actor.sub,
      },
    });
    this.logger.log(
      `payment.sms_review.queued review=${created.id} businessId=${businessId} provider=${providerId ?? 'unknown'} classification=${classification}`,
    );
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.sms_review_queued',
      entity: 'payment_sms_review',
      entityId: created.id,
      metadata: {
        businessId,
        providerId,
        classification,
        reason,
        matchedTemplate,
        parserConfidence,
      },
    });
    return this.toSmsReviewResponse(created);
  }

  async listSmsReviews(
    actor: AuthUser,
    businessId: string,
    status?: string,
  ): Promise<SmsReviewListResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const allowed = new Set(['PENDING', 'REVIEWED', 'IGNORED']);
    const normalizedStatus = status?.trim().toUpperCase();
    const rows = await this.prisma.paymentSmsReview.findMany({
      where: {
        businessId,
        ...(normalizedStatus && allowed.has(normalizedStatus) ? { status: normalizedStatus } : {}),
      },
      orderBy: [{ receivedAt: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });
    return { data: rows.map((row) => this.toSmsReviewResponse(row)) };
  }

  async resolveSmsReview(
    actor: AuthUser,
    businessId: string,
    reviewId: string,
    input: ResolveSmsReviewInput,
  ): Promise<SmsReviewResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const existing = await this.prisma.paymentSmsReview.findFirst({
      where: { id: reviewId, businessId },
    });
    if (!existing) {
      throw apiError(HttpStatus.NOT_FOUND, 'SMS_REVIEW_NOT_FOUND', 'SMS review item not found.');
    }
    const updated = await this.prisma.paymentSmsReview.update({
      where: { id: existing.id },
      data: {
        status: input.status,
        resolutionNote: input.note?.trim() || null,
        reviewedById: actor.sub,
      },
    });
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.sms_review_resolved',
      entity: 'payment_sms_review',
      entityId: updated.id,
      metadata: {
        businessId,
        status: updated.status,
        note: updated.resolutionNote,
        classification: updated.classification,
      },
    });
    return this.toSmsReviewResponse(updated);
  }

  private toSmsReviewResponse(row: {
    id: string;
    businessId: string;
    providerId: string | null;
    senderId: string;
    rawSms: string;
    receivedAt: Date;
    classification: string;
    reason: string | null;
    matchedTemplate: string | null;
    parserConfidence: number | null;
    status: string;
    resolutionNote: string | null;
    reviewedById: string | null;
    createdAt: Date;
    updatedAt: Date;
  }): SmsReviewResponse {
    return {
      id: row.id,
      businessId: row.businessId,
      providerId: row.providerId,
      senderId: row.senderId,
      rawSms: row.rawSms,
      receivedAt: row.receivedAt.toISOString(),
      classification: row.classification,
      reason: row.reason,
      matchedTemplate: row.matchedTemplate,
      parserConfidence: row.parserConfidence,
      status: row.status,
      resolutionNote: row.resolutionNote,
      reviewedById: row.reviewedById,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async getSettings(
    actor: AuthUser,
    businessId: string,
  ): Promise<PaymentSettingsResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const row = await this.prisma.paymentSetting.findUnique({ where: { businessId } });
    return {
      maxNameMatchAmountEtb:
        row?.maxNameMatchAmountEtb.toFixed(2) ?? DEFAULT_NAME_MATCH_MAX_AMOUNT_ETB,
    };
  }

  async updateSettings(
    actor: AuthUser,
    businessId: string,
    input: UpdatePaymentSettingsInput,
  ): Promise<PaymentSettingsResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    let maxAmount: string;
    try {
      decimalToScaled(input.maxNameMatchAmountEtb, 2);
      maxAmount = new Prisma.Decimal(input.maxNameMatchAmountEtb).toFixed(2);
      if (new Prisma.Decimal(maxAmount).greaterThan('9999999999.99')) {
        throw new Error('too large');
      }
    } catch {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVALID_NAME_MATCH_AMOUNT',
        'Enter a valid non-negative ETB amount with up to 2 decimals.',
      );
    }

    const previous = await this.prisma.paymentSetting.findUnique({
      where: { businessId },
      select: { maxNameMatchAmountEtb: true },
    });
    const saved = await this.prisma.paymentSetting.upsert({
      where: { businessId },
      create: { businessId, maxNameMatchAmountEtb: maxAmount },
      update: { maxNameMatchAmountEtb: maxAmount },
    });
    this.logger.log(
      `payment.settings.updated businessId=${businessId} maxNameMatchAmountEtb=${saved.maxNameMatchAmountEtb.toFixed(2)}`,
    );
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.settings_updated',
      entity: 'payment_settings',
      entityId: businessId,
      metadata: {
        businessId,
        previousMaxNameMatchAmountEtb:
          previous?.maxNameMatchAmountEtb.toFixed(2) ?? DEFAULT_NAME_MATCH_MAX_AMOUNT_ETB,
        maxNameMatchAmountEtb: saved.maxNameMatchAmountEtb.toFixed(2),
      },
    });
    return { maxNameMatchAmountEtb: saved.maxNameMatchAmountEtb.toFixed(2) };
  }

  async listPayerAliases(
    actor: AuthUser,
    businessId: string,
  ): Promise<{ data: PaymentPayerAliasResponse[] }> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const rows = await this.prisma.paymentPayerAlias.findMany({
      where: { businessId },
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });
    return {
      data: rows.map((row) => ({
        id: row.id,
        businessId: row.businessId,
        providerId: row.providerId,
        normalizedName: row.normalizedName,
        displayName: row.displayName,
        status: row.status,
        customerId: row.customerId,
        customerName: row.customer?.fullName ?? null,
        customerPhone: row.customer?.phone ?? null,
        payerAccountMasked: row.payerAccountMasked,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
    };
  }

  async removePayerAlias(
    actor: AuthUser,
    businessId: string,
    aliasId: string,
  ): Promise<{ removed: true; id: string }> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const alias = await this.prisma.paymentPayerAlias.findFirst({
      where: { id: aliasId, businessId },
    });
    if (!alias) {
      throw apiError(
        HttpStatus.NOT_FOUND,
        'PAYER_ALIAS_NOT_FOUND',
        'Learned payer-name alias not found.',
      );
    }
    await this.prisma.paymentPayerAlias.delete({ where: { id: alias.id } });
    this.logger.log(
      `payment.payer_alias.removed alias=${alias.id} businessId=${businessId} provider=${alias.providerId} status=${alias.status}`,
    );
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.payer_alias_removed',
      entity: 'payment_payer_alias',
      entityId: alias.id,
      metadata: {
        businessId,
        providerId: alias.providerId,
        normalizedName: alias.normalizedName,
        displayName: alias.displayName,
        customerId: alias.customerId,
        status: alias.status,
      },
    });
    return { removed: true, id: alias.id };
  }

  async listReceivingAccounts(
    actor: AuthUser,
    businessId: string,
  ): Promise<ReceivingAccountResponse[]> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const rows = await this.prisma.paymentReceivingAccount.findMany({
      where: { businessId },
      orderBy: [{ providerId: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((row) => this.toReceivingAccountResponse(row));
  }

  async createReceivingAccount(
    actor: AuthUser,
    businessId: string,
    input: ReceivingAccountInput,
  ): Promise<ReceivingAccountResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const data = this.validateReceivingAccountInput(input);
    const created = await this.prisma.paymentReceivingAccount.create({
      data: {
        businessId,
        providerId: data.providerId,
        receiverName: data.receiverName,
        accountNormalized: data.account.normalized,
        accountLast4: data.account.last4,
        active: input.active ?? true,
      },
    });
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.receiving_account_created',
      entity: 'payment_receiving_account',
      entityId: created.id,
      metadata: {
        businessId,
        providerId: created.providerId,
        receiverName: created.receiverName,
        accountLast4: created.accountLast4,
      },
    });
    return this.toReceivingAccountResponse(created);
  }

  async updateReceivingAccount(
    actor: AuthUser,
    businessId: string,
    accountId: string,
    input: UpdateReceivingAccountInput,
  ): Promise<ReceivingAccountResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const existing = await this.prisma.paymentReceivingAccount.findFirst({
      where: { id: accountId, businessId },
    });
    if (!existing) {
      throw apiError(HttpStatus.NOT_FOUND, 'RECEIVING_ACCOUNT_NOT_FOUND', 'Receiving account not found.');
    }
    const data = this.validateReceivingAccountInput({
      providerId: input.providerId ?? existing.providerId,
      receiverName: input.receiverName ?? existing.receiverName,
      accountNumber: input.accountNumber ?? existing.accountNormalized,
      active: input.active ?? existing.active,
    });
    const updated = await this.prisma.paymentReceivingAccount.update({
      where: { id: existing.id },
      data: {
        providerId: data.providerId,
        receiverName: data.receiverName,
        accountNormalized: data.account.normalized,
        accountLast4: data.account.last4,
        active: input.active ?? existing.active,
      },
    });
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.receiving_account_updated',
      entity: 'payment_receiving_account',
      entityId: updated.id,
      metadata: {
        businessId,
        providerId: updated.providerId,
        receiverName: updated.receiverName,
        accountLast4: updated.accountLast4,
        active: updated.active,
      },
    });
    return this.toReceivingAccountResponse(updated);
  }

  async removeReceivingAccount(
    actor: AuthUser,
    businessId: string,
    accountId: string,
  ): Promise<{ removed: true; id: string }> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const existing = await this.prisma.paymentReceivingAccount.findFirst({
      where: { id: accountId, businessId },
    });
    if (!existing) {
      throw apiError(HttpStatus.NOT_FOUND, 'RECEIVING_ACCOUNT_NOT_FOUND', 'Receiving account not found.');
    }
    await this.prisma.paymentReceivingAccount.delete({ where: { id: existing.id } });
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.receiving_account_removed',
      entity: 'payment_receiving_account',
      entityId: existing.id,
      metadata: {
        businessId,
        providerId: existing.providerId,
        receiverName: existing.receiverName,
        accountLast4: existing.accountLast4,
      },
    });
    return { removed: true, id: existing.id };
  }

  async scanPayment(
    actor: AuthUser,
    businessId: string,
    input: ScanPaymentInput,
  ): Promise<ScanPaymentResponse> {
    await this.assertPaymentAccess(actor, businessId);
    const provider = findPaymentProvider(input.providerId);
    if (!provider) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'UNSUPPORTED_PAYMENT_PROVIDER',
        'This payment provider is not supported yet.',
      );
    }
    const amount = normalizePaymentAmount(input.amountEtb);
    if (!amount.ok) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_PAYMENT_AMOUNT', 'Invalid payment amount.');
    }
    const rawRef = input.transactionRef?.trim();
    const ref = rawRef ? normalizeTransactionRef(rawRef) : null;
    if (rawRef && !ref) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVALID_TRANSACTION_REFERENCE',
        'The transaction reference is not valid.',
      );
    }
    const uploadTime = new Date();
    let transactionAt: Date;
    let scanDateIssue: 'MISSING' | 'FUTURE' | 'TOO_OLD' | null = null;
    if (!input.transactionAt) {
      // Missing date: keep the upload time as the stored fallback date and
      // require owner review.
      scanDateIssue = 'MISSING';
      transactionAt = uploadTime;
    } else {
      transactionAt = new Date(input.transactionAt);
      if (Number.isNaN(transactionAt.getTime())) {
        throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_TRANSACTION_DATE', 'The transaction date is invalid.');
      }
      if (transactionAt.getTime() > uploadTime.getTime()) {
        scanDateIssue = 'FUTURE';
      } else if (uploadTime.getTime() - transactionAt.getTime() > SCAN_DATE_MAX_AGE_MS) {
        scanDateIssue = 'TOO_OLD';
      }
    }
    const payerPhone = normalizeCustomerPhone(input.payerPhone);
    const payerName = input.payerName?.trim() || null;
    const payerAccountMasked = normalizePayerAccountMasked(input.payerAccountMasked);
    const receiverName = input.receiverName?.trim() || null;
    const receiverAccountRaw = input.receiverAccount?.trim() || null;
    const receiverAccount = normalizeAccountIdentifier(receiverAccountRaw);
    const receiverAccountMasked = receiverAccount?.masked ?? null;
    const receiptUrl = normalizeReceiptUrl(input.receiptUrl);

    let selectedCustomerId: string | null = null;
    if (input.customerId) {
      const customer = await this.prisma.user.findFirst({
        where: { id: input.customerId, role: Role.CLIENT, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!customer) {
        throw apiError(HttpStatus.NOT_FOUND, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
      }
      const wallet = await this.prisma.coinWallet.findUnique({
        where: { customerId_businessId: { customerId: customer.id, businessId } },
        select: { customerId: true },
      });
      if (!wallet) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'CUSTOMER_NOT_IN_BUSINESS',
          'This customer has not joined this business. Add the customer first.',
        );
      }
      selectedCustomerId = customer.id;
    } else if (input.customerPhone || input.customerCode) {
      let customerId: string | null = null;
      if (input.customerPhone) {
        const phone = normalizeCustomerPhone(input.customerPhone);
        if (!phone) {
          throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_PHONE', 'Use a valid Ethiopian phone number.');
        }
        const found = await this.prisma.user.findUnique({
          where: { phone },
          select: { id: true, role: true, status: true },
        });
        if (found && found.role === Role.CLIENT && found.status === 'ACTIVE') {
          customerId = found.id;
        }
      } else if (input.customerCode) {
        const wallet = await this.prisma.coinWallet.findUnique({
          where: {
            businessId_customerCode: {
              businessId,
              customerCode: input.customerCode.trim().toUpperCase(),
            },
          },
          include: { customer: { select: { id: true, role: true, status: true } } },
        });
        if (wallet && wallet.customer.role === Role.CLIENT && wallet.customer.status === 'ACTIVE') {
          customerId = wallet.customer.id;
        }
      }
      if (!customerId) {
        throw apiError(HttpStatus.NOT_FOUND, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
      }
      const wallet = await this.prisma.coinWallet.findUnique({
        where: { customerId_businessId: { customerId, businessId } },
        select: { customerId: true },
      });
      if (!wallet) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'CUSTOMER_NOT_IN_BUSINESS',
          'This customer has not joined this business. Add the customer first.',
        );
      }
      selectedCustomerId = customerId;
    }

    const configuredAccounts = await this.prisma.paymentReceivingAccount.findMany({
      where: { businessId, providerId: provider.id, active: true },
      select: { receiverName: true, accountNormalized: true },
    });
    const receiverEvaluation = evaluateReceiverMatch({
      receiverName: input.receiverName,
      receiverAccount: input.receiverAccount,
      configured: configuredAccounts,
    });
    let receiverMatchStatus: 'MATCHED_HINT' | 'MISMATCH' | 'MISSING_ACCOUNT' | 'NOT_CONFIGURED';
    if (configuredAccounts.length === 0) {
      receiverMatchStatus = 'NOT_CONFIGURED';
    } else if (receiverEvaluation.status === 'MISMATCH') {
      receiverMatchStatus = 'MISMATCH';
    } else if (
      receiverEvaluation.status === 'VERIFIED' ||
      receiverEvaluation.status === 'MATCHED_HINT'
    ) {
      receiverMatchStatus = 'MATCHED_HINT';
    } else {
      receiverMatchStatus = 'MISSING_ACCOUNT';
    }
    const conflicts: string[] = [];
    if (scanDateIssue === 'MISSING') conflicts.push('SCAN_DATE_MISSING');
    if (scanDateIssue === 'FUTURE') conflicts.push('SCAN_DATE_IN_FUTURE');
    if (scanDateIssue === 'TOO_OLD') conflicts.push('SCAN_DATE_TOO_OLD');
    if (receiverEvaluation.status === 'NOT_CONFIGURED') {
      conflicts.push('RECEIVER_ACCOUNT_NOT_CONFIGURED');
    } else if (receiverEvaluation.status === 'MISMATCH') {
      for (const code of receiverEvaluation.conflicts) conflicts.push(code);
    } else if (receiverEvaluation.status === 'MISSING') {
      conflicts.push('RECEIVER_ACCOUNT_MISSING');
    }
    // MATCHED_HINT (masked/last-4 only) stays a hint and never verifies; the
    // scan still waits for a trusted SMS whose own receiver evidence must be strong.
    if (!ref) conflicts.push('NO_TRANSACTION_REFERENCE');

    const source = input.captureType === 'MANUAL' ? 'MANUAL' : 'SCAN';
    const idempotencyKey = ref
      ? buildPaymentIdempotencyKey({ providerId: provider.id, transactionRef: ref })
      : `pay:${provider.id}:scan:${input.idempotencyKey}`.slice(0, 140);

    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.$transaction(
          (tx) =>
            this.scanPaymentInTx(tx, {
              actor,
              businessId,
              providerId: provider.id,
              providerName: provider.name,
              source,
              captureType: input.captureType,
              ref,
              amountEtb: amount.amount,
              transactionAt,
              payerName,
              payerPhone,
              payerAccountMasked,
              receiverName,
              receiverAccountMasked,
              receiptUrl,
              receiverMatchStatus,
              scanDateIssue,
              inputSource: input.inputSource ?? null,
              selectedCustomerId,
              conflicts,
              idempotencyKey,
              evidenceRole: input.evidenceRole ?? null,
            }),
          SERIALIZABLE,
        );
      } catch (error) {
        if ((isSerializationFailure(error) || isUniqueViolation(error)) && attempt < MAX_SERIALIZABLE_ATTEMPTS) {
          continue;
        }
        if (isUniqueViolation(error)) {
          const existing = await this.prisma.paymentTransaction.findFirst({
            where: {
              businessId,
              providerId: { in: providerFamilyIds(provider.id) },
              ...(ref
                ? { transactionRef: ref, status: { not: 'DUPLICATE' as const } }
                : { idempotencyKey }),
            },
            include: {
              customer: { select: { id: true, fullName: true, phone: true } },
              scannedBy: { select: { id: true, fullName: true, phone: true } },
            },
          });
          if (existing) {
            const extras = await this.loadWalletExtras(businessId, [existing]);
            const conflicts = this.scanConflicts(existing);
            return {
              payment: this.toResponse(existing, extras.get(existing.customerId ?? '')),
              scanStatus: this.computeScanStatus(existing, conflicts),
              duplicate: true,
              candidates: [],
              conflicts,
            };
          }
        }
        throw error;
      }
    }
  }

  async listScanPayments(actor: AuthUser, businessId: string): Promise<PaymentResponse[]> {
    const access = await this.assertPaymentAccess(actor, businessId);
    const rows = await this.prisma.paymentTransaction.findMany({
      where: {
        businessId,
        ...(access.staffUserId ? { scannedById: access.staffUserId } : {}),
        OR: [
          { source: { in: ['SCAN', 'MANUAL'] } },
          { scannedAt: { not: null } },
        ],
      },
      orderBy: [{ scannedAt: 'desc' }, { createdAt: 'desc' }],
      take: 50,
      include: {
        customer: { select: { id: true, fullName: true, phone: true } },
        scannedBy: { select: { id: true, fullName: true, phone: true } },
      },
    });
    const extras = await this.loadWalletExtras(businessId, rows);
    return rows.map((row) => this.toResponse(row, extras.get(row.customerId ?? '')));
  }

  async getScanPayment(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
  ): Promise<PaymentResponse> {
    const access = await this.assertPaymentAccess(actor, businessId);
    const row = await this.prisma.paymentTransaction.findFirst({
      where: {
        id: paymentId,
        businessId,
        ...(access.staffUserId ? { scannedById: access.staffUserId } : {}),
        OR: [
          { source: { in: ['SCAN', 'MANUAL'] } },
          { scannedAt: { not: null } },
        ],
      },
      include: {
        customer: { select: { id: true, fullName: true, phone: true } },
        scannedBy: { select: { id: true, fullName: true, phone: true } },
      },
    });
    if (!row) {
      throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'Scan payment not found.');
    }
    const extras = await this.loadWalletExtras(businessId, [row]);
    const similar = await this.findSimilarPayments(businessId, row);
    return this.toResponse(row, extras.get(row.customerId ?? ''), { similarPayments: similar });
  }

  async linkCandidate(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    input: LinkPaymentCandidateInput,
  ): Promise<PaymentResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    if (paymentId === input.targetPaymentId) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_LINK_TARGET', 'Choose a different payment.');
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const include = {
        customer: { select: { id: true, fullName: true, phone: true } },
        scannedBy: { select: { id: true, fullName: true, phone: true } },
      } as const;
      const [source, target] = await Promise.all([
        tx.paymentTransaction.findFirst({
          where: { id: paymentId, businessId },
          include,
        }),
        tx.paymentTransaction.findFirst({
          where: { id: input.targetPaymentId, businessId },
          include,
        }),
      ]);
      if (!source || !target) {
        throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'Payment not found.');
      }
      const sourceIsTrustedSms = source.source === 'SMS' || source.smsMatchedAt != null;
      const targetIsTrustedSms = target.source === 'SMS' || target.smsMatchedAt != null;
      if (sourceIsTrustedSms && targetIsTrustedSms) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'INVALID_LINK_TARGET',
          'Choose a scanned payment to link to this trusted payment.',
        );
      }
      if (sourceIsTrustedSms) {
        if (['IGNORED', 'REVERSED', 'DUPLICATE', 'FAILED'].includes(source.status)) {
          throw apiError(
            HttpStatus.CONFLICT,
            'PAYMENT_NOT_PROCESSABLE',
            'This payment cannot be linked.',
          );
        }
        if (source.rewardStatus === 'REWARDED') {
          throw apiError(
            HttpStatus.CONFLICT,
            'PAYMENT_ALREADY_REWARDED',
            'This payment was already rewarded.',
          );
        }
        const sourceMeta = this.metadataObject(source.metadata);
        const targetMeta = this.metadataObject(target.metadata);
        const now = new Date();
        const targetIsRewarded =
          target.status === 'REWARDED' || target.rewardStatus === 'REWARDED';
        const targetIsTerminal = ['IGNORED', 'REVERSED', 'DUPLICATE', 'FAILED'].includes(
          target.status,
        );
        if (target.rewardStatus === 'REVERSED' || targetIsTerminal) {
          throw apiError(
            HttpStatus.CONFLICT,
            'PAYMENT_NOT_PROCESSABLE',
            'This target payment cannot be linked.',
          );
        }

        if (targetIsRewarded) {
          // Owner opened the held SMS and links it to an already rewarded
          // scan. Linking must NEVER award coins again: the SMS becomes a
          // duplicate of the rewarded scan and the scan's reward/ledger fields
          // stay untouched.
          await tx.paymentTransaction.update({
            where: { id: source.id },
            data: {
              status: 'DUPLICATE',
              duplicateOfId: target.id,
              failureReason: 'LINKED_TO_PAYMENT',
              processedAt: now,
              metadata: {
                ...sourceMeta,
                linkedToPaymentId: target.id,
                linkedToRewardedScan: true,
              } as Prisma.InputJsonValue,
            },
          });
          const updatedTarget = await tx.paymentTransaction.update({
            where: { id: target.id },
            data: {
              smsMatchedAt: target.smsMatchedAt ?? now,
              metadata: {
                ...targetMeta,
                linkedSms: {
                  smsPaymentId: source.id,
                  transactionRef: source.transactionRef,
                  amountEtb: source.amountEtb.toString(),
                  smsMatchedAt: now.toISOString(),
                  linkedByOwnerId: actor.sub,
                  linkedAt: now.toISOString(),
                  noRewardAwarded: true,
                },
              } as Prisma.InputJsonValue,
            },
            include,
          });
          await tx.auditLog.create({
            data: auditData({
              actorId: actor.sub,
              action: 'payment.scan_linked',
              entity: 'payment',
              entityId: target.id,
              metadata: {
                businessId,
                smsPaymentId: source.id,
                scanPaymentId: target.id,
                targetPaymentId: target.id,
                linkedByOwner: true,
                linkedToRewardedScan: true,
                noRewardAwarded: true,
              },
            }),
          });
          return updatedTarget;
        }

        // Owner opened the trusted SMS record and links a similar pending scan
        // to it. The scan becomes a duplicate of the SMS record; the SMS stays
        // the authoritative payment and the scan evidence is attached to it.
        const targetScan = this.objectValue(targetMeta.scan);
        const linkedScanIds = Array.isArray(sourceMeta.linkedScanIds)
          ? [...sourceMeta.linkedScanIds.filter((id): id is string => typeof id === 'string')]
          : [];
        if (!linkedScanIds.includes(target.id)) linkedScanIds.push(target.id);
        let nextSourceMeta: PaymentMetadata = {
          ...sourceMeta,
          linkedScanIds,
          linkedScan: {
            scanPaymentId: target.id,
            transactionRef: target.transactionRef,
            amountEtb: target.amountEtb.toString(),
            scannedAt: (target.scannedAt ?? now).toISOString(),
            linkedByOwnerId: actor.sub,
            linkedAt: now.toISOString(),
          },
          receiverMatchStatus:
            sourceMeta.receiverMatchStatus ??
            targetScan.receiverMatchStatus ??
            null,
        };
        let nextSourceStatus: PaymentStatus | undefined;
        let nextFailureReason: string | null | undefined;
        if (
          this.hasSimilarScanHold({
            failureReason: source.failureReason,
            metadata: source.metadata,
          })
        ) {
          // Linking resolves the similar-scan hold: this is the same payment,
          // not a separate payment requiring extra confirmation later.
          const cleaned = this.removeReviewReason(
            nextSourceMeta,
            'SIMILAR_SCAN_PAYMENT_FOUND',
          );
          nextSourceMeta = cleaned.metadata;
          if (cleaned.remaining.length > 0) {
            nextFailureReason = cleaned.remaining[0];
            nextSourceStatus = 'PENDING';
          } else {
            nextFailureReason = null;
            nextSourceStatus =
              source.verificationStatus === 'VERIFIED'
                ? source.customerId
                  ? 'VERIFIED'
                  : 'PENDING_CUSTOMER_MATCH'
                : 'PENDING';
          }
        }
        const updatedSource = await tx.paymentTransaction.update({
          where: { id: source.id },
          data: {
            scannedById: source.scannedById ?? target.scannedById,
            scannedAt: source.scannedAt ?? target.scannedAt,
            receiverName: source.receiverName ?? target.receiverName,
            receiverAccountMasked:
              source.receiverAccountMasked ?? target.receiverAccountMasked,
            ...(nextSourceStatus ? { status: nextSourceStatus } : {}),
            ...(nextFailureReason !== undefined
              ? { failureReason: nextFailureReason }
              : {}),
            metadata: nextSourceMeta as Prisma.InputJsonValue,
          },
          include,
        });
        await tx.paymentTransaction.update({
          where: { id: target.id },
          data: {
            status: 'DUPLICATE',
            duplicateOfId: source.id,
            failureReason: 'LINKED_TO_PAYMENT',
            processedAt: now,
            metadata: {
              ...targetMeta,
              linkedToPaymentId: source.id,
            } as Prisma.InputJsonValue,
          },
        });
        await tx.auditLog.create({
          data: auditData({
            actorId: actor.sub,
            action: 'payment.scan_linked',
            entity: 'payment',
            entityId: source.id,
            metadata: {
              businessId,
              scanPaymentId: target.id,
              targetPaymentId: source.id,
              linkedByOwner: true,
              linkedFromSms: true,
            },
          }),
        });
        return updatedSource;
      }
      if (source.status === 'REWARDED' || source.rewardStatus === 'REWARDED') {
        // A rewarded scan/manual payment must not be relinked as a duplicate
        // from this side; link the held SMS side instead so no reward moves
        // or duplicates.
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_ALREADY_REWARDED',
          'This payment was already rewarded.',
        );
      }
      if (['IGNORED', 'REVERSED', 'DUPLICATE'].includes(target.status)) {
        throw apiError(HttpStatus.CONFLICT, 'PAYMENT_NOT_PROCESSABLE', 'This target payment cannot be linked.');
      }
      const targetMeta = this.metadataObject(target.metadata);
      const targetScan = this.objectValue(targetMeta.scan);
      const linkedScanIds = Array.isArray(targetMeta.linkedScanIds)
        ? [...targetMeta.linkedScanIds.filter((id): id is string => typeof id === 'string')]
        : [];
      if (!linkedScanIds.includes(source.id)) linkedScanIds.push(source.id);
      let nextTargetMeta: PaymentMetadata = {
        ...targetMeta,
        linkedScanIds,
        receiverMatchStatus:
          targetMeta.receiverMatchStatus ?? targetScan.receiverMatchStatus ?? null,
      };
      let nextTargetStatus: PaymentStatus | undefined;
      let nextTargetFailureReason: string | null | undefined;
      if (
        this.hasSimilarScanHold({
          failureReason: target.failureReason,
          metadata: target.metadata,
        })
      ) {
        const cleaned = this.removeReviewReason(
          nextTargetMeta,
          'SIMILAR_SCAN_PAYMENT_FOUND',
        );
        nextTargetMeta = cleaned.metadata;
        if (cleaned.remaining.length > 0) {
          nextTargetFailureReason = cleaned.remaining[0];
          nextTargetStatus = 'PENDING';
        } else {
          nextTargetFailureReason = null;
          nextTargetStatus =
            target.verificationStatus === 'VERIFIED'
              ? target.customerId
                ? 'VERIFIED'
                : 'PENDING_CUSTOMER_MATCH'
              : 'PENDING';
        }
      }
      const updatedTarget = await tx.paymentTransaction.update({
        where: { id: target.id },
        data: {
          scannedById: target.scannedById ?? source.scannedById,
          scannedAt: target.scannedAt ?? source.scannedAt,
          receiverName: target.receiverName ?? source.receiverName,
          receiverAccountMasked: target.receiverAccountMasked ?? source.receiverAccountMasked,
          ...(nextTargetStatus ? { status: nextTargetStatus } : {}),
          ...(nextTargetFailureReason !== undefined
            ? { failureReason: nextTargetFailureReason }
            : {}),
          metadata: nextTargetMeta as Prisma.InputJsonValue,
        },
        include,
      });
      await tx.paymentTransaction.update({
        where: { id: source.id },
        data: {
          status: 'DUPLICATE',
          duplicateOfId: target.id,
          failureReason: 'LINKED_TO_PAYMENT',
          processedAt: new Date(),
          metadata: {
            ...this.metadataObject(source.metadata),
            linkedToPaymentId: target.id,
          } as Prisma.InputJsonValue,
        },
      });
      await tx.auditLog.create({
        data: auditData({
          actorId: actor.sub,
          action: 'payment.scan_linked',
          entity: 'payment',
          entityId: target.id,
          metadata: {
            businessId,
            scanPaymentId: source.id,
            targetPaymentId: target.id,
            linkedByOwner: true,
          },
        }),
      });
      return updatedTarget;
    }, SERIALIZABLE);
    const extras = await this.loadWalletExtras(businessId, [result]);
    const similar = await this.findSimilarPayments(businessId, result);
    return this.toResponse(result, extras.get(result.customerId ?? ''), { similarPayments: similar });
  }

  async approveStaffEarn(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
  ): Promise<PaymentResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const payment = await this.findPayment(businessId, paymentId);
    if (['IGNORED', 'REVERSED', 'DUPLICATE', 'REWARDED'].includes(payment.status)) {
      throw apiError(
        HttpStatus.CONFLICT,
        'PAYMENT_NOT_PROCESSABLE',
        'This payment cannot be approved for a staff award.',
      );
    }
    const metadata = this.metadataObject(payment.metadata);
    const updated = await this.prisma.paymentTransaction.update({
      where: { id: payment.id },
      data: {
        metadata: {
          ...metadata,
          staffEarnApproval: {
            approvedById: actor.sub,
            approvedAt: new Date().toISOString(),
          },
        } as Prisma.InputJsonValue,
      },
      include: {
        customer: { select: { id: true, fullName: true, phone: true } },
        scannedBy: { select: { id: true, fullName: true, phone: true } },
      },
    });
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.staff_earn_approved',
      entity: 'payment',
      entityId: payment.id,
      metadata: { businessId, paymentId: payment.id },
    });
    const extras = await this.loadWalletExtras(businessId, [updated]);
    return this.toResponse(updated, extras.get(updated.customerId ?? ''));
  }

  async summary(
    actor: AuthUser,
    businessId: string,
  ): Promise<{
    todayDetected: number;
    todayVerified: number;
    pendingReview: number;
    unmatched: number;
    todayCoinsAwarded: number;
    lastSyncedAt: string | null;
  }> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const today = startOfDayAddis(new Date());
    const [
      todayDetected,
      todayVerified,
      pendingReview,
      unmatched,
      awarded,
      latest,
    ] = await Promise.all([
      this.prisma.paymentTransaction.count({
        where: { businessId, receivedAt: { gte: today } },
      }),
      this.prisma.paymentTransaction.count({
        where: { businessId, receivedAt: { gte: today }, verificationStatus: 'VERIFIED' },
      }),
      this.prisma.paymentTransaction.count({
        where: {
          businessId,
          status: {
            in: [
              'PENDING',
              'PENDING_CUSTOMER_MATCH',
              'PENDING_CONFIRMATION',
              'MANUAL_REVIEW',
              'MISMATCHED',
              'VERIFIED',
            ],
          },
        },
      }),
      this.prisma.paymentTransaction.count({
        where: { businessId, matchStatus: 'UNMATCHED', status: { notIn: ['IGNORED', 'DUPLICATE', 'REWARDED'] } },
      }),
      this.prisma.paymentTransaction.aggregate({
        where: { businessId, rewardStatus: 'REWARDED', receivedAt: { gte: today } },
        _sum: { coinsAwarded: true },
      }),
      this.prisma.paymentTransaction.findFirst({
        where: { businessId },
        orderBy: { updatedAt: 'desc' },
        select: { updatedAt: true },
      }),
    ]);

    return {
      todayDetected,
      todayVerified,
      pendingReview,
      unmatched,
      todayCoinsAwarded: awarded._sum.coinsAwarded ?? 0,
      lastSyncedAt: latest?.updatedAt.toISOString() ?? null,
    };
  }

  async list(
    actor: AuthUser,
    businessId: string,
    query: PaymentQuery,
  ): Promise<Page<PaymentResponse>> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const limit = pageSize(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;
    const search = query.search?.trim();

    const where: Prisma.PaymentTransactionWhereInput = {
      businessId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.tab ? this.tabWhere(query.tab) : {}),
      ...(query.providerId ? { providerId: query.providerId.trim().toLowerCase() } : {}),
      ...(query.evidenceStatus
        ? { evidenceStatus: query.evidenceStatus.trim().toUpperCase() as never }
        : query.hasEvidence
          ? { evidenceStatus: { not: 'NOT_PROVIDED' } }
          : {}),
      ...(query.from || query.to
        ? {
            receivedAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { customerName: { contains: search, mode: 'insensitive' } },
              { customerPhone: { contains: search, mode: 'insensitive' } },
              { transactionRef: { contains: search, mode: 'insensitive' } },
              { providerName: { contains: search, mode: 'insensitive' } },
              { id: { equals: search } },
            ],
          }
        : {}),
      ...(cursor
        ? {
            AND: [
              {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                ],
              },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.paymentTransaction.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: {
        customer: { select: { id: true, fullName: true, phone: true } },
        scannedBy: { select: { id: true, fullName: true, phone: true } },
      },
    });
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const extras = await this.loadWalletExtras(businessId, items);
    const last = items.at(-1);

    return {
      data: items.map((row) => this.toResponse(row, extras.get(row.customerId ?? ''))),
      nextCursor:
        hasMore && last
          ? encodeCursor({ createdAt: last.createdAt, id: last.id })
          : null,
    };
  }

  async get(actor: AuthUser, businessId: string, paymentId: string): Promise<PaymentResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const row = await this.findPayment(businessId, paymentId);
    const extras = await this.loadWalletExtras(businessId, [row]);
    const similarPayments = await this.findSimilarPayments(businessId, row);
    const priorRewardedPayments = await this.findPriorRewardedPaymentsForPayment(businessId, row);
    return this.toResponse(row, extras.get(row.customerId ?? ''), {
      similarPayments,
      priorRewardedPayments,
    });
  }

  async ingest(
    actor: AuthUser,
    businessId: string,
    input: IngestPaymentInput,
  ): Promise<PaymentIngestResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    if (input.classification && input.classification !== 'INCOMING_PAYMENT') {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'SMS_NOT_INCOMING_PAYMENT',
        'Only incoming successful payments can enter the verification workflow.',
      );
    }

    const decision = verifyPaymentPayload({
      providerId: input.providerId,
      senderId: input.senderId,
      transactionRef: normalizeTransactionRef(input.transactionRef),
      amountEtb: input.amountEtb,
      // Compatibility with older app builds that predate these explicit cues.
      // Omitted fields mean legacy parsed CREDIT/SUCCESS; explicit non-credit
      // or non-success values are still rejected.
      direction: input.direction ?? 'CREDIT',
      statusHint: input.statusHint ?? 'SUCCESS',
      transactionAt: input.transactionAt,
    });
    if ('error' in decision) {
      const map: Record<string, string> = {
        UNSUPPORTED_PAYMENT_PROVIDER: 'This payment provider is not supported yet.',
        PAYMENT_NOT_CREDIT: 'Only incoming credit payments can be rewarded.',
        PAYMENT_NOT_SUCCESSFUL: 'Failed, reversed or pending payments cannot be rewarded.',
        MISSING_SENDER_ID: 'The SMS sender id is missing.',
        INVALID_PAYMENT_AMOUNT: 'The payment amount is invalid.',
        INVALID_TRANSACTION_DATE: 'The transaction date is invalid.',
      };
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        decision.error,
        map[decision.error] ?? 'Invalid payment payload.',
      );
    }

    const provider = findPaymentProvider(input.providerId)!;
    const legacyPayload = input.direction == null || input.statusHint == null;
    const amount = normalizePaymentAmount(input.amountEtb);
    if (!amount.ok) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_PAYMENT_AMOUNT', 'Invalid payment amount.');
    }
    const ref = normalizeTransactionRef(input.transactionRef);
    const receiptUrl = normalizeReceiptUrl(input.receiptUrl);
    const phone = normalizeCustomerPhone(input.customerPhone);
    const transactionAt = new Date(input.transactionAt);
    const receivedAt = input.receivedAt ? new Date(input.receivedAt) : new Date();
    if (Number.isNaN(receivedAt.getTime())) {
      throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_RECEIVED_AT', 'receivedAt is not a valid date.');
    }
    const transactionTimeUnknown = input.transactionTimeUnknown === true;
    const transactionDate = input.transactionDate?.trim() || null;
    if (transactionDate && !isValidDateOnly(transactionDate)) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVALID_TRANSACTION_DATE',
        'The transaction date is invalid.',
      );
    }
    if (transactionTimeUnknown && !transactionDate) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'TRANSACTION_DATE_REQUIRED',
        'A calendar date is required when the transaction time is unknown.',
      );
    }

    const smsFingerprint = ref ? null : normalizeSmsFingerprint(input.smsFingerprint);
    const payerAccountMasked = normalizePayerAccountMasked(input.payerAccountMasked);
    if (!ref && input.smsFingerprint && !smsFingerprint) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVALID_SMS_FINGERPRINT',
        'The SMS fingerprint must be a 64-character SHA-256 hex digest.',
      );
    }
    const idempotencyKey = buildPaymentIdempotencyKey({
      providerId: provider.id,
      transactionRef: ref,
      smsFingerprint,
      clientKey: input.clientKey,
    });

    const configuredAccounts = await this.prisma.paymentReceivingAccount.findMany({
      where: { businessId, providerId: provider.id, active: true },
      select: { receiverName: true, accountNormalized: true },
    });
    const receiverName = input.receiverName?.trim() || null;
    const receiverAccount = normalizeAccountIdentifier(input.receiverAccount);
    const receiverAccountMasked = receiverAccount?.masked ?? null;
    const receiverMatch = evaluateReceiverMatch({
      receiverName,
      receiverAccount: input.receiverAccount,
      configured: configuredAccounts,
    });
    const isEbirr = provider.id === 'ebirr';
    const isTelebirr = provider.id === 'telebirr';
    const deviceTrusted =
      isEbirr || isTelebirr
        ? await this.isTrustedPaymentDevice(businessId, actor.sub, provider.id, input.deviceId)
        : false;
    const ebirrDeviceTrusted = isEbirr && deviceTrusted;
    const telebirrDeviceTrusted = isTelebirr && deviceTrusted;
    const ebirrSingleReceivingAccount = isEbirr && configuredAccounts.length === 1;
    const parserReasonInput = input.parserReason?.trim() || null;
    const parserConfidenceInput =
      typeof input.parserConfidence === 'number' ? input.parserConfidence : null;
    const parserTemplateInput = input.parserTemplate?.trim() || null;
    const ebirrParserAutoAllowed =
      parserReasonInput !== 'MISSING_DATE' &&
      (parserConfidenceInput == null ||
        parserConfidenceInput >= EBIRR_MIN_AUTO_VERIFY_CONFIDENCE);
    const ebirrAutoEligible =
      isEbirr &&
      ebirrDeviceTrusted &&
      ebirrSingleReceivingAccount &&
      ebirrParserAutoAllowed &&
      receiverMatch.status !== 'MISMATCH' &&
      !legacyPayload &&
      decision.verification === 'VERIFIED' &&
      ref != null;
    const telebirrReceiverEval = isTelebirr
      ? this.evaluateTelebirrReceiver({
          receiverName,
          receiverAccount: input.receiverAccount,
          configured: configuredAccounts,
          deviceTrusted: telebirrDeviceTrusted,
        })
      : null;
    const telebirrParserAutoAllowed =
      parserReasonInput !== 'MISSING_DATE' &&
      parserReasonInput !== 'INVALID_DATE' &&
      parserReasonInput !== 'UNKNOWN_TEMPLATE' &&
      parserTemplateInput !== 'telebirr-unknown-v1' &&
      (parserConfidenceInput == null ||
        parserConfidenceInput >= TELEBIRR_MIN_AUTO_VERIFY_CONFIDENCE);
    const telebirrAutoEligible =
      isTelebirr &&
      telebirrDeviceTrusted &&
      telebirrReceiverEval?.conflict == null &&
      telebirrReceiverEval?.evidence != null &&
      telebirrParserAutoAllowed &&
      !legacyPayload &&
      decision.verification === 'VERIFIED' &&
      ref != null &&
      !transactionTimeUnknown;
    const ebirrDeviceReceiverEvidence = ebirrAutoEligible;
    const telebirrReceiverEvidence = telebirrAutoEligible
      ? telebirrReceiverEval?.evidence ?? null
      : null;
    const telebirrConflicts = isTelebirr
      ? [
          ...(!telebirrDeviceTrusted ? ['TELEBIRR_DEVICE_NOT_TRUSTED'] : []),
          ...(telebirrReceiverEval?.conflictList ?? []),
          ...(parserReasonInput === 'MISSING_DATE' ? ['TELEBIRR_MISSING_DATE'] : []),
          ...(parserReasonInput === 'UNKNOWN_TEMPLATE' ||
          parserTemplateInput === 'telebirr-unknown-v1'
            ? ['TELEBIRR_UNKNOWN_SMS_TEMPLATE']
            : []),
          ...(parserConfidenceInput != null &&
          parserConfidenceInput < TELEBIRR_MIN_AUTO_VERIFY_CONFIDENCE
            ? ['TELEBIRR_LOW_PARSER_CONFIDENCE']
            : []),
          ...(!ref ? ['TELEBIRR_MISSING_TRANSACTION_REFERENCE'] : []),
        ]
      : [];
    const autoEvidence: ReconcileAutoEvidence = {
      providerId: isEbirr ? 'ebirr' : isTelebirr ? 'telebirr' : null,
      eligible: isEbirr ? ebirrAutoEligible : telebirrAutoEligible,
      deviceTrusted,
    };
    const receiverConflicts = ebirrDeviceReceiverEvidence
      ? []
      : isTelebirr
        ? []
        : receiverMatch.status === 'MISSING'
          ? ['RECEIVER_NOT_IDENTIFIED']
          : receiverMatch.conflicts;
    const senderName = input.senderName?.trim() || null;
    const normalizedSender = normalizeReceiverName(senderName);
    const businessNames = new Set(
      [
        normalizeReceiverName(receiverName),
        ...configuredAccounts.map((row) => normalizeReceiverName(row.receiverName)),
      ].filter((name): name is string => name != null),
    );
    const senderIsBusiness =
      normalizedSender != null && businessNames.has(normalizedSender);
    let receiptAssessment: Promise<ReceiptAssessment> | null = null;
    const getReceiptAssessment = (): Promise<ReceiptAssessment> => {
      receiptAssessment ??= this.assessReceiptLink({
        businessId,
        providerId: provider.id,
        input,
        ref,
        amountEtb: amount.amount,
        transactionAt,
        transactionDate,
        transactionTimeUnknown,
        configuredAccounts,
      });
      return receiptAssessment;
    };

    const existing = await this.prisma.paymentTransaction.findUnique({
      where: { businessId_idempotencyKey: { businessId, idempotencyKey } },
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });
    if (existing) {
      // Scan-first record: the trusted SMS upgrades the same payment record
      // instead of being discarded as a plain duplicate.
      if (existing.source !== 'SMS' && existing.smsMatchedAt == null) {
        return this.reconcileScannedWithSms(
          actor,
          businessId,
          existing,
          input,
          decision,
          amount.amount,
          ref,
          phone,
          transactionAt,
          receivedAt,
          await getReceiptAssessment(),
          autoEvidence,
        );
      }
      this.logger.log(
        `payment.ingest.duplicate payment=${existing.id} businessId=${businessId} provider=${provider.id} status=${existing.status}`,
      );
      const extras = await this.loadWalletExtras(businessId, [existing]);
      return {
        payment: this.toResponse(existing, extras.get(existing.customerId ?? '')),
        duplicate: true,
        rewardCoins: existing.rewardStatus === 'REWARDED' ? existing.coinsAwarded : null,
        rewardError: null,
      };
    }

    // Same provider reference seen before under another key → record duplicate.
    // Same reference-less SMS fingerprint seen before (same or another phone,
    // retry, or app restart) is a duplicate and must never reward twice.
    if (smsFingerprint) {
      const sameFingerprint = await this.prisma.paymentTransaction.findFirst({
        where: { businessId, providerId: provider.id, smsFingerprint },
        include: { customer: { select: { id: true, fullName: true, phone: true } } },
      });
      if (sameFingerprint) {
        this.logger.log(
          `payment.ingest.duplicate_fingerprint payment=${sameFingerprint.id} businessId=${businessId} provider=${provider.id} status=${sameFingerprint.status}`,
        );
        const extras = await this.loadWalletExtras(businessId, [sameFingerprint]);
        return {
          payment: this.toResponse(sameFingerprint, extras.get(sameFingerprint.customerId ?? '')),
          duplicate: true,
          rewardCoins:
            sameFingerprint.rewardStatus === 'REWARDED' ? sameFingerprint.coinsAwarded : null,
          rewardError: null,
        };
      }
    }

    if (!ref) {
      // Scan-first reconciliation for a reference-less SMS: attach the SMS to
      // the single matching unrewarded scan instead of creating a second row.
      const matchedScan = await this.findReferenceLessSmsScanMatch(
        this.prisma,
        businessId,
        provider.id,
        input,
        amount.amount,
      );
      if (matchedScan) {
        return this.reconcileScannedWithSms(
          actor,
          businessId,
          matchedScan,
          input,
          decision,
          amount.amount,
          ref,
          phone,
          transactionAt,
          receivedAt,
          await getReceiptAssessment(),
          autoEvidence,
        );
      }
    }

    if (ref) {
      const sameRef = await this.prisma.paymentTransaction.findFirst({
        where: {
          businessId,
          providerId: { in: providerFamilyIds(provider.id) },
          transactionRef: ref,
        },
        include: { customer: { select: { id: true, fullName: true, phone: true } } },
      });
      if (sameRef) {
        if (sameRef.source !== 'SMS' && sameRef.smsMatchedAt == null) {
          return this.reconcileScannedWithSms(
            actor,
            businessId,
            sameRef,
            input,
            decision,
            amount.amount,
            ref,
            phone,
            transactionAt,
            receivedAt,
            await getReceiptAssessment(),
            autoEvidence,
          );
        }
        const duplicate = await this.prisma.paymentTransaction.create({
          data: {
            businessId,
            providerId: provider.id,
            providerName: decision.providerName,
            senderId: input.senderId.trim(),
            transactionRef: ref,
            amountEtb: new Prisma.Decimal(amount.amount),
            transactionAt,
            receivedAt,
            customerPhone: phone,
            customerName: input.customerName?.trim() || null,
            merchantInfo: input.merchantInfo?.trim() || null,
            rawSms: input.rawSms ?? null,
            status: 'DUPLICATE',
            verificationStatus: 'VERIFIED',
            matchStatus: sameRef.matchStatus,
            rewardStatus: 'NOT_PROCESSED',
            customerId: sameRef.customerId,
            duplicateOfId: sameRef.id,
            failureReason: isTelebirr ? 'TELEBIRR_DUPLICATE_TRANSACTION' : 'DUPLICATE_REFERENCE',
            idempotencyKey: `pay:dup:${randomUUID()}`,
            createdById: actor.sub,
            metadata: {
              parserVersion: input.parserVersion ?? null,
              ...(receiptUrl ? { receiptUrl } : {}),
              ...(isEbirr
                ? {
                    ebirr: {
                      workflowStage: 'DUPLICATE',
                      workflowStages: ['RECEIVED', 'PARSED', 'VALIDATED', 'DUPLICATE'],
                      verificationReason: 'DUPLICATE_REFERENCE',
                    },
                  }
                : {}),
              ...(isTelebirr
                ? {
                    telebirr: {
                      workflowStage: 'DUPLICATE',
                      workflowStages: ['RECEIVED', 'PARSED', 'VALIDATED', 'DUPLICATE'],
                      verificationReason: 'TELEBIRR_DUPLICATE_TRANSACTION',
                    },
                  }
                : {}),
            },
          },
          include: { customer: { select: { id: true, fullName: true, phone: true } } },
        });
        this.logger.warn(
          `payment.duplicate payment=${duplicate.id} duplicateOf=${sameRef.id} businessId=${businessId} provider=${provider.id} ref=${ref}`,
        );
        this.audit.record({
          actorId: actor.sub,
          action: 'payment.duplicate_detected',
          entity: 'payment',
          entityId: duplicate.id,
          metadata: { businessId, providerId: provider.id, transactionRef: ref, duplicateOfId: sameRef.id },
        });
        const extras = await this.loadWalletExtras(businessId, [duplicate]);
        return {
          payment: this.toResponse(duplicate, extras.get(duplicate.customerId ?? '')),
          duplicate: true,
          rewardCoins: null,
          rewardError: null,
        };
      }
    }

    // Customer matching: exact normalized phone first. Reference-less CBE
    // payments may additionally auto-match through a learned full payer name.
    let customerId: string | null = null;
    let matchStatus: 'UNMATCHED' | 'MATCHED' | 'LEARNED_NAME' = 'UNMATCHED';
    let autoJoined = false;
    if (phone) {
      const customer = await this.prisma.user.findUnique({
        where: { phone },
        select: { id: true, role: true, status: true },
      });
      if (customer && customer.role === Role.CLIENT && customer.status === 'ACTIVE') {
        let wallet = await this.prisma.coinWallet.findUnique({
          where: { customerId_businessId: { customerId: customer.id, businessId } },
          select: { customerId: true },
        });
        // Dual-SMS policy: only an existing WAFA customer joined to this
        // business is identified automatically. No wallet/account is created
        // from an SMS before the full evidence workflow is complete.
        if (wallet) {
          customerId = customer.id;
          matchStatus = 'MATCHED';
        }
      }
    }

    let verification = decision.verification;
    let failureReason = decision.reason;
    const parserTemplate = parserTemplateInput;
    const parserConfidence = parserConfidenceInput;
    const parserReason = parserReasonInput;
    const currency = input.currency?.trim().toUpperCase() || null;
    const metadata: Record<string, unknown> = {
      parserVersion: input.parserVersion ?? null,
      ...(input.classification ? { classification: input.classification } : {}),
      ...(parserTemplate ? { parserTemplate } : {}),
      ...(parserConfidence != null ? { parserConfidence } : {}),
      ...(parserReason ? { parserReason } : {}),
      ...(currency ? { currency } : {}),
      ...(legacyPayload ? { legacyPayload: true } : {}),
      ...(transactionDate ? { transactionDate } : {}),
      ...(transactionTimeUnknown ? { transactionTimeUnknown: true } : {}),
      ...(senderName ? { senderName } : {}),
      ...(receiptUrl ? { receiptUrl } : {}),
      receiverMatchStatus: receiverMatch.status,
      smsReceiver: {
        status: receiverMatch.status,
        conflicts: receiverMatch.conflicts,
      },
    };
    if (smsFingerprint) {
      metadata.smsFingerprint = smsFingerprint;
      metadata.smsDistinctive = input.smsDistinctive === true;
    }

    if (!ref && decision.reason === 'MISSING_TRANSACTION_REFERENCE') {
      const nameDecision = await this.evaluateLearnedNameSmsMatch(
        this.prisma,
        businessId,
        provider.id,
        input,
        ref,
        amount.amount,
        smsFingerprint,
        payerAccountMasked,
      );
      if (nameDecision.applicable && nameDecision.matched) {
        if (matchStatus === 'MATCHED' && customerId && customerId !== nameDecision.customerId) {
          failureReason = 'PAYER_NAME_PHONE_MISMATCH';
        } else {
          verification = 'VERIFIED';
          failureReason = null;
          matchStatus = 'LEARNED_NAME';
          customerId = nameDecision.customerId;
          metadata.nameMatch = {
            aliasId: nameDecision.aliasId,
            matchedBy: nameDecision.aliasId ? 'ALIAS' : 'CUSTOMER_NAME',
            normalizedName: nameDecision.normalizedName,
            displayName: nameDecision.displayName,
            maxAmountEtb: nameDecision.maxAmountEtb,
          };
        }
      } else if (nameDecision.applicable) {
        failureReason = nameDecision.reason;
      }
    }

    const receipt = await getReceiptAssessment();
    // Receipt fetching is optional for EBirr when trusted device + registered
    // receiving-account evidence is already sufficient. Never auto-add the
    // receipt host to the allowlist.
    const receiptConflicts = ebirrAutoEligible
      ? receipt.conflicts.filter(
          (code) =>
            ![
              'RECEIPT_HOST_NOT_ALLOWED',
              'RECEIPT_SOURCE_DISABLED',
              'RECEIPT_PAGE_PARSER_NOT_CONFIGURED',
            ].includes(code),
        )
      : receipt.conflicts;
    const lowParserConfidence =
      provider.id === 'ebirr' &&
      parserConfidence != null &&
      parserConfidence < EBIRR_MIN_AUTO_VERIFY_CONFIDENCE;
    const ebirrEvidenceConflicts = isEbirr
      ? [
          ...(!ebirrDeviceTrusted ? ['EBIRR_DEVICE_NOT_TRUSTED'] : []),
          ...(ebirrDeviceTrusted && configuredAccounts.length === 0
            ? ['EBIRR_RECEIVER_ACCOUNT_NOT_CONFIGURED']
            : []),
          ...(ebirrDeviceTrusted && configuredAccounts.length > 1
            ? ['EBIRR_RECEIVER_ACCOUNT_AMBIGUOUS']
            : []),
        ]
      : [];
    const hardConflicts = [
      ...new Set([
        ...(legacyPayload ? ['LEGACY_PAYLOAD_OWNER_REVIEW'] : []),
        ...(isTelebirr ? telebirrConflicts : []),
        ...(provider.id === 'ebirr' && parserReason === 'MISSING_DATE' ? ['MISSING_DATE'] : []),
        ...(lowParserConfidence ? ['LOW_PARSER_CONFIDENCE'] : []),
        ...(senderIsBusiness ? ['BUSINESS_NAME_PAYER_NOT_CUSTOMER'] : []),
        ...(transactionTimeUnknown ? ['TIME_UNKNOWN_OWNER_REVIEW'] : []),
        ...receiverConflicts,
        ...ebirrEvidenceConflicts,
        ...receiptConflicts,
      ]),
    ];
    metadata.receiver = isTelebirr
      ? {
          status: telebirrReceiverEvidence ? 'VERIFIED' : telebirrReceiverEval?.status ?? receiverMatch.status,
          conflicts: telebirrReceiverEval?.conflictList ?? [],
          ...(telebirrReceiverEvidence ? { evidence: telebirrReceiverEvidence } : {}),
        }
      : {
          status: ebirrDeviceReceiverEvidence ? 'VERIFIED' : receiverMatch.status,
          conflicts: receiverConflicts,
          ...(ebirrDeviceReceiverEvidence
            ? { evidence: 'TRUSTED_OWNER_DEVICE_SINGLE_ACCOUNT' }
            : {}),
        };
    if (senderIsBusiness) metadata.businessNamePayer = true;
    if (receipt.metadata) metadata.receipt = receipt.metadata;
    if (hardConflicts.length > 0) {
      verification = 'UNVERIFIED';
      failureReason = hardConflicts[0];
    }

    // Decision D: a trusted SMS arriving for a different reference than an
    // existing pending scan must be held for owner review, not auto-rewarded.
    const reviewReasons: string[] = [...hardConflicts];
    const similarPendingScans = await this.findSimilarPendingScans(
      this.prisma,
      businessId,
      amount.amount,
      transactionAt,
      ref,
      customerId,
    );
    if (similarPendingScans.length > 0) {
      reviewReasons.push('SIMILAR_SCAN_PAYMENT_FOUND');
      metadata.similarScanIds = similarPendingScans.map((row) => row.id);
    }
    // Decision C: a matching staff EARN for the same customer/amount within
    // 30 minutes holds payment auto-processing for owner review.
    if (customerId) {
      const staffEarn = await this.findStaffEarnForPayment(
        this.prisma,
        businessId,
        customerId,
        amount.amount,
        transactionAt,
      );
      if (staffEarn) {
        reviewReasons.push('POSSIBLE_STAFF_DOUBLE_EARN');
        metadata.staffDoubleEarnTransactionId = staffEarn.id;
      }
    }
    if (reviewReasons.length > 0) {
      metadata.reviewReasons = reviewReasons;
      failureReason = hardConflicts[0] ?? reviewReasons[0];
    }

    const verified = verification === 'VERIFIED';
    const ownerSmsTrusted =
      verified && reviewReasons.length === 0 && hardConflicts.length === 0;
    const status: PaymentStatus = ownerSmsTrusted ? 'PENDING_CONFIRMATION' : 'PENDING';
    if (ownerSmsTrusted) {
      failureReason = 'CUSTOMER_EVIDENCE_PENDING';
    }
    metadata.ownerEvidence = {
      trusted: ownerSmsTrusted,
      source: 'TRUSTED_OWNER_SMS',
      ownerSmsValid: verified,
      receivedAt: receivedAt.toISOString(),
      transactionRef: ref,
      amountEtb: amount.amount,
      senderId: input.senderId.trim(),
      deviceTrusted,
    };
    if (isEbirr || isTelebirr) {
      const reviewRequired = hardConflicts.length > 0 || reviewReasons.length > 0 || !verified;
      const workflowStage = reviewRequired
        ? 'PENDING_REVIEW'
        : 'CUSTOMER_EVIDENCE_REQUIRED';
      const workflowStages = ['RECEIVED', 'PARSED', 'VALIDATED'];
      if (matchStatus !== 'UNMATCHED') workflowStages.push('CUSTOMER_MATCHED');
      if (isEbirr) {
        metadata.ebirr = {
          workflowStage,
          workflowStages,
          autoVerified: ebirrAutoEligible,
          autoRewarded: false,
          deviceTrusted: ebirrDeviceTrusted,
          receiverEvidence: ebirrDeviceReceiverEvidence
            ? 'TRUSTED_OWNER_DEVICE_SINGLE_ACCOUNT'
            : null,
          customerAutoJoined: autoJoined,
          verificationReason: ebirrAutoEligible
            ? 'EBIRR_TRUSTED_OWNER_DEVICE_REGISTERED_ACCOUNT'
            : failureReason,
        };
      } else {
        metadata.telebirr = {
          workflowStage,
          workflowStages,
          autoVerified: telebirrAutoEligible,
          autoRewarded: false,
          deviceTrusted: telebirrDeviceTrusted,
          receiverEvidence: telebirrReceiverEvidence,
          customerAutoJoined: autoJoined,
          verificationReason: telebirrAutoEligible
            ? 'TELEBIRR_TRUSTED_OWNER_DEVICE_REGISTERED_ACCOUNT'
            : failureReason,
        };
      }
    }

    let created: PaymentRow;
    try {
      created = await this.prisma.paymentTransaction.create({
        data: {
          businessId,
          providerId: provider.id,
          providerName: decision.providerName,
          senderId: input.senderId.trim(),
          transactionRef: ref,
          amountEtb: new Prisma.Decimal(amount.amount),
          transactionAt,
          receivedAt,
          customerPhone: phone ?? input.customerPhone?.trim() ?? null,
          customerName: input.customerName?.trim() || null,
          merchantInfo: input.merchantInfo?.trim() || null,
          rawSms: input.rawSms ?? null,
          smsFingerprint,
          payerAccountMasked,
          receiverName,
          receiverAccountMasked,
          status,
          verificationStatus: 'UNVERIFIED',
          matchStatus,
          rewardStatus: 'NOT_PROCESSED',
          customerId,
          idempotencyKey,
          createdById: actor.sub,
          failureReason,
          metadata: metadata as Prisma.InputJsonValue,
        },
        include: { customer: { select: { id: true, fullName: true, phone: true } } },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const existing = await this.prisma.paymentTransaction.findFirst({
          where: {
            businessId,
            OR: [
              { idempotencyKey },
              ...(smsFingerprint ? [{ providerId: provider.id, smsFingerprint }] : []),
            ],
          },
          include: { customer: { select: { id: true, fullName: true, phone: true } } },
        });
        if (existing) {
          if (existing.source !== 'SMS' && existing.smsMatchedAt == null) {
            return this.reconcileScannedWithSms(
              actor,
              businessId,
              existing,
              input,
              decision,
              amount.amount,
              ref,
              phone,
              transactionAt,
              receivedAt,
              await getReceiptAssessment(),
              autoEvidence,
            );
          }
          this.logger.log(
            `payment.ingest.concurrent_duplicate payment=${existing.id} businessId=${businessId} provider=${provider.id}`,
          );
          const extras = await this.loadWalletExtras(businessId, [existing]);
          return {
            payment: this.toResponse(existing, extras.get(existing.customerId ?? '')),
            duplicate: true,
            rewardCoins:
              existing.rewardStatus === 'REWARDED' ? existing.coinsAwarded : null,
            rewardError: null,
          };
        }
      }
      throw error;
    }

    if (matchStatus === 'LEARNED_NAME' && customerId) {
      // Persist the matching alias (and masked payer account digits when the
      // SMS had them) even when the match came directly from joined customers.
      await this.learnPayerAlias(actor, businessId, created, customerId);
    }

    this.logger.log(
      `payment.detected payment=${created.id} businessId=${businessId} provider=${provider.id} ` +
        `verification=${verification}${failureReason ? `(${failureReason})` : ''} ` +
        `match=${matchStatus} status=${status} amount=${amount.amount} ` +
        `phone=${phone ? maskPhone(phone) : 'none'} ref=${ref ?? 'none'} ` +
        `fingerprint=${smsFingerprint ? 'yes' : 'no'} autoRewardGated=true`,
    );
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.detected',
      entity: 'payment',
      entityId: created.id,
      metadata: {
        businessId,
        providerId: provider.id,
        transactionRef: ref,
        verificationStatus: verification,
        matchStatus,
        failureReason,
        autoMatchedByName: matchStatus === 'LEARNED_NAME',
        amountEtb: amount.amount,
      },
    });

    const auto = await this.autoIdentifyAndReward(actor, businessId, created.id);
    const rewardCoins = auto.outcome?.coinsAwarded ?? null;
    const rewardError = auto.error;
    const fresh = await this.findPayment(businessId, created.id);
    const extras = await this.loadWalletExtras(businessId, [fresh]);
    return {
      payment: this.toResponse(fresh, extras.get(fresh.customerId ?? '')),
      duplicate: false,
      rewardCoins,
      rewardError,
    };
  }

  private isOwnerEvidenceTrusted(payment: { metadata: unknown; source: string; verificationStatus: string }): boolean {
    const meta = this.metadataObject(payment.metadata);
    const ownerEvidence = this.objectValue(meta.ownerEvidence);
    if (ownerEvidence.trusted === true) return true;
    if (ownerEvidence.trusted === false) return false;
    // Legacy records created before the explicit ownerEvidence metadata.
    return payment.source === 'SMS' && payment.verificationStatus === 'VERIFIED';
  }

  private async evaluateRewardWorkflow(
    businessId: string,
    paymentId: string,
    db: DbClient = this.prisma,
  ): Promise<RewardWorkflowState | null> {
    const payment = await db.paymentTransaction.findFirst({
      where: { id: paymentId, businessId },
      include: {
        customer: { select: { id: true, fullName: true, phone: true } },
        fsOrder: {
          select: {
            id: true,
            businessId: true,
            fsNo: true,
            active: true,
            orderStatus: true,
            customerId: true,
            guestName: true,
          },
        },
      },
    });
    if (!payment) return null;
    const ownerEvidenceTrusted =
      this.isOwnerEvidenceTrusted(payment) ||
      (payment.smsMatchedAt != null && payment.source === 'SMS');
    const customerEvidence = await db.paymentEvidence.findFirst({
      where: {
        paymentId,
        businessId,
        evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
        evidenceMatchStatus: 'MATCHED',
      },
      select: { id: true },
    });
    const customerEvidenceMatched = customerEvidence != null;
    const customerIdentified =
      payment.customerId != null && payment.matchStatus !== 'UNMATCHED';
    const fsOrder = payment.fsOrder ?? null;
    const fsOrderValid =
      fsOrder != null &&
      fsOrder.businessId === businessId &&
      isFsOrderEligible(fsOrder) &&
      (!fsOrder.customerId ||
        !payment.customerId ||
        fsOrder.customerId === payment.customerId);
    let reason: string | null = null;
    if (payment.status === 'REWARDED' || payment.rewardStatus === 'REWARDED') {
      reason = 'ALREADY_REWARDED';
    } else if (payment.status === 'DUPLICATE') reason = 'PAYMENT_DUPLICATE';
    else if (payment.status === 'IGNORED') reason = 'PAYMENT_IGNORED';
    else if (payment.status === 'REVERSED' || payment.rewardStatus === 'REVERSED') {
      reason = 'PAYMENT_REVERSED';
    } else if (payment.status === 'MANUAL_REVIEW') reason = 'MANUAL_REVIEW';
    else if (payment.status === 'MISMATCHED') reason = 'MISMATCHED';
    else if (!ownerEvidenceTrusted) reason = 'OWNER_RECEIVER_EVIDENCE_REQUIRED';
    else if (!customerEvidenceMatched) reason = 'CUSTOMER_PAYER_EVIDENCE_REQUIRED';
    else if (payment.verificationStatus !== 'VERIFIED' || payment.status !== 'VERIFIED') {
      reason = 'PAYMENT_NOT_VERIFIED';
    } else if (!customerIdentified) reason = 'CUSTOMER_NOT_MATCHED';
    else if (!fsOrder || !fsOrderValid) reason = 'FS_ORDER_REQUIRED';
    const ready = reason == null;
    return {
      payment,
      ownerEvidenceTrusted,
      customerEvidenceMatched,
      customerIdentified,
      fsOrderValid,
      ready,
      reason,
    };
  }

  private async assertRewardWorkflowComplete(
    businessId: string,
    paymentId: string,
    db: DbClient = this.prisma,
  ): Promise<void> {
    const workflow = await this.evaluateRewardWorkflow(businessId, paymentId, db);
    if (!workflow || !workflow.ready) {
      const message =
        workflow?.reason === 'CUSTOMER_PAYER_EVIDENCE_REQUIRED'
          ? 'Matched customer payment evidence is required before coins can be awarded.'
          : workflow?.reason === 'OWNER_RECEIVER_EVIDENCE_REQUIRED'
            ? 'Trusted owner incoming SMS evidence is required before coins can be awarded.'
            : workflow?.reason === 'FS_ORDER_REQUIRED' ||
                workflow?.reason === 'FS_ORDER_INACTIVE' ||
                workflow?.reason === 'FS_ORDER_NOT_ELIGIBLE'
              ? 'Select a valid FS No (Order ID) before coins can be awarded.'
              : workflow?.reason === 'CUSTOMER_NOT_MATCHED'
                ? 'Select the correct WAFA customer before coins can be awarded.'
                : 'The dual-evidence, customer identification and FS No workflow is not complete.';
      throw apiError(
        HttpStatus.CONFLICT,
        'PAYMENT_REWARD_WORKFLOW_INCOMPLETE',
        message,
        { reason: workflow?.reason ?? 'PAYMENT_NOT_FOUND' },
      );
    }
  }

  /**
   * Automatic customer identification from reliable payer identifiers once both
   * evidence sources are matched. Only an exact provider sender phone that
   * resolves to one active WAFA customer with a wallet in this business is
   * used; names are never used for automatic identification. If no reliable
   * match exists the payment stays waiting for owner selection.
   */
  private async tryAutoIdentifyCustomer(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
  ): Promise<void> {
    const payment = await this.prisma.paymentTransaction.findFirst({
      where: { id: paymentId, businessId },
      select: {
        id: true,
        status: true,
        verificationStatus: true,
        customerId: true,
        customerPhone: true,
        source: true,
        smsMatchedAt: true,
        metadata: true,
        fsOrderId: true,
      },
    });
    if (!payment) return;
    if (
      ['REWARDED', 'REVERSED', 'DUPLICATE', 'IGNORED', 'FAILED', 'MANUAL_REVIEW', 'MISMATCHED'].includes(
        payment.status,
      )
    ) {
      return;
    }
    if (payment.customerId) return;
    const ownerTrusted =
      this.isOwnerEvidenceTrusted(payment) ||
      (payment.source === 'SMS' && payment.smsMatchedAt != null);
    if (!ownerTrusted) return;
    const evidence = await this.prisma.paymentEvidence.findFirst({
      where: {
        paymentId,
        businessId,
        evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
        evidenceMatchStatus: 'MATCHED',
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, ocrExtractedData: true },
    });
    if (!evidence) return;
    const extracted = this.objectValue(evidence.ocrExtractedData);
    const ownerPhone = payment.customerPhone
      ? normalizeCustomerPhone(payment.customerPhone)
      : null;
    const evidencePhone =
      typeof extracted.senderPhone === 'string'
        ? normalizeCustomerPhone(extracted.senderPhone)
        : null;
    if (ownerPhone && evidencePhone && ownerPhone !== evidencePhone) return;
    const phone = ownerPhone ?? evidencePhone;
    if (!phone) return;
    const matchedBy = ownerPhone ? 'OWNER_SMS_PHONE' : 'CUSTOMER_PAYER_PHONE';

    const customer = await this.prisma.user.findUnique({
      where: { phone },
      select: { id: true, role: true, status: true },
    });
    if (!customer || customer.role !== Role.CLIENT || customer.status !== 'ACTIVE') return;
    const wallet = await this.prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId: customer.id, businessId } },
      select: { customerId: true },
    });
    if (!wallet) return;
    if (payment.fsOrderId) {
      const fsOrder = await this.prisma.paymentFsOrder.findFirst({
        where: { id: payment.fsOrderId, businessId },
        select: { customerId: true },
      });
      if (fsOrder?.customerId && fsOrder.customerId !== customer.id) return;
    }

    const nowIso = new Date().toISOString();
    let changed = false;
    await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.paymentTransaction.findFirst({
        where: { id: paymentId, businessId },
        select: { customerId: true, status: true, metadata: true },
      });
      if (!fresh || fresh.customerId) return;
      if (!['VERIFIED', 'PENDING_CUSTOMER_MATCH'].includes(fresh.status)) return;
      const meta = this.metadataObject(fresh.metadata);
      await tx.paymentTransaction.update({
        where: { id: paymentId },
        data: {
          customerId: customer.id,
          matchStatus: 'MATCHED',
          status: 'VERIFIED',
          verificationStatus: 'VERIFIED',
          failureReason: null,
          metadata: {
            ...meta,
            customerSelection: {
              customerId: customer.id,
              selectedById: actor.sub,
              selectedAt: nowIso,
              source: 'AUTO_IDENTIFIED',
              matchedBy,
            },
          } as Prisma.InputJsonValue,
        },
      });
      await tx.auditLog.create({
        data: auditData({
          actorId: actor.sub,
          action: 'payment.customer_auto_identified',
          entity: 'payment',
          entityId: paymentId,
          metadata: {
            businessId,
            paymentId,
            customerId: customer.id,
            matchedBy,
            evidenceId: evidence.id,
            selectedAt: nowIso,
            source: 'AUTO_IDENTIFIED',
          },
        }),
      });
      changed = true;
    });
    if (changed) {
      this.logger.log(
        `payment.customer_auto_identified payment=${paymentId} businessId=${businessId} customerId=${customer.id} matchedBy=${matchedBy}`,
      );
    }
  }

  /**
   * Completes automatic customer identification (when reliable payer phone is
   * available) and then awards coins only if the full dual-evidence, customer
   * and FS No workflow is satisfied. Safe no-op otherwise.
   */
  async autoIdentifyAndReward(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
  ): Promise<{ outcome: PaymentRewardResponse | null; error: string | null }> {
    await this.tryAutoIdentifyCustomer(actor, businessId, paymentId).catch((error) => {
      this.logger.warn(
        `payment.customer_auto_identify_failed payment=${paymentId} businessId=${businessId} error=${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
    return this.autoRewardIfReady(actor, businessId, paymentId);
  }

  /**
   * Automatic reward: called after every event that can complete the workflow
   * (owner SMS ingestion, customer evidence matching, customer selection, FS No
   * selection). Safe no-op until every required condition is satisfied.
   */
  async autoRewardIfReady(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
  ): Promise<{ outcome: PaymentRewardResponse | null; error: string | null }> {
    const workflow = await this.evaluateRewardWorkflow(businessId, paymentId);
    if (!workflow) return { outcome: null, error: null };
    if (workflow.payment.rewardStatus === 'REWARDED') {
      return { outcome: null, error: null };
    }
    if (!workflow.ready) return { outcome: null, error: null };
    try {
      const outcome = await this.process(actor, businessId, paymentId, {});
      await this.auditInTxOrRecord({
        actorId: actor.sub,
        action: 'payment.auto_reward_processed',
        entity: 'payment',
        entityId: paymentId,
        metadata: {
          businessId,
          paymentId,
          coinsAwarded: outcome.coinsAwarded,
          rewardStatus: outcome.payment.rewardStatus,
          alreadyRewarded: outcome.alreadyRewarded,
        },
      });
      return { outcome, error: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `payment.auto_reward_failed payment=${paymentId} businessId=${businessId} error=${message}`,
      );
      this.audit.record({
        actorId: actor.sub,
        action: 'payment.auto_reward_failed',
        entity: 'payment',
        entityId: paymentId,
        metadata: { businessId, paymentId, error: message },
      });
      return { outcome: null, error: message };
    }
  }

  private async auditInTxOrRecord(entry: {
    actorId?: string | null;
    action: string;
    entity: string;
    entityId?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.prisma.auditLog.create({ data: auditData(entry) });
    } catch (error) {
      this.logger.warn(
        `payment.audit_write_failed action=${entry.action} error=${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Mandatory FS No selection: accepts only the database id of an existing,
   * active/eligible FS No in the same business. Triggers automatic reward when
   * evidence, customer and order are complete.
   */
  async selectFsOrder(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    fsOrderId: string,
  ): Promise<PaymentResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const updated = await this.prisma.$transaction(async (tx) => {
      const payment = await tx.paymentTransaction.findFirst({
        where: { id: paymentId, businessId },
        include: { customer: { select: { id: true, fullName: true, phone: true } } },
      });
      if (!payment) {
        throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'Payment not found.');
      }
      this.assertNotOutgoingEvidence(payment);
      if (payment.status === 'REWARDED' || payment.rewardStatus === 'REWARDED') {
        if (payment.fsOrderId === fsOrderId) {
          return payment;
        }
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_ALREADY_REWARDED',
          'This payment is already rewarded; its FS No cannot be changed.',
        );
      }
      if (
        payment.status === 'DUPLICATE' ||
        payment.status === 'IGNORED' ||
        payment.status === 'REVERSED' ||
        payment.rewardStatus === 'REVERSED' ||
        payment.status === 'FAILED'
      ) {
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_NOT_PROCESSABLE',
          'This payment cannot be linked to an FS No.',
        );
      }
      const fsOrder = await tx.paymentFsOrder.findFirst({
        where: { id: fsOrderId, businessId },
      });
      if (!fsOrder) {
        throw apiError(
          HttpStatus.NOT_FOUND,
          'FS_ORDER_NOT_FOUND',
          'The selected FS No does not exist for this business.',
        );
      }
      if (!isFsOrderEligible(fsOrder)) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'FS_ORDER_NOT_ELIGIBLE',
          'The selected FS No is inactive or not eligible for reward.',
        );
      }
      const linkedOther = await tx.paymentTransaction.findFirst({
        where: { businessId, fsOrderId: fsOrder.id, id: { not: payment.id } },
        select: { id: true },
      });
      if (linkedOther) {
        throw apiError(
          HttpStatus.CONFLICT,
          'FS_ORDER_ALREADY_LINKED',
          'This FS No is already linked to another payment.',
        );
      }
      if (payment.fsOrderId && payment.fsOrderId !== fsOrder.id) {
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_FS_ORDER_CONFLICT',
          'This payment already has a different FS No selected.',
        );
      }
      if (
        fsOrder.customerId &&
        payment.customerId &&
        fsOrder.customerId !== payment.customerId
      ) {
        throw apiError(
          HttpStatus.CONFLICT,
          'FS_ORDER_CUSTOMER_MISMATCH',
          'The selected FS No belongs to a different customer.',
        );
      }
      const meta = this.metadataObject(payment.metadata);
      const nowIso = new Date().toISOString();
      return tx.paymentTransaction.update({
        where: { id: payment.id },
        data: {
          fsOrderId: fsOrder.id,
          fsNo: fsOrder.fsNo,
          metadata: {
            ...meta,
            fsOrderSelection: {
              fsOrderId: fsOrder.id,
              fsNo: fsOrder.fsNo,
              orderStatus: fsOrder.orderStatus,
              guestName: fsOrder.guestName,
              orderInfo: fsOrder.orderInfo,
              customerId: fsOrder.customerId,
              selectedById: actor.sub,
              selectedAt: nowIso,
              source: 'FS_ORDER_REGISTRY',
            },
          } as Prisma.InputJsonValue,
        },
        include: { customer: { select: { id: true, fullName: true, phone: true } } },
      });
    });
    await this.audit.record({
      actorId: actor.sub,
      action: 'payment.fs_order_selected',
      entity: 'payment',
      entityId: paymentId,
      metadata: {
        businessId,
        paymentId,
        fsOrderId: updated.fsOrderId,
        fsNo: updated.fsNo,
      },
    });
    await this.autoIdentifyAndReward(actor, businessId, paymentId);
    const fresh = await this.findPayment(businessId, paymentId);
    const extras = await this.loadWalletExtras(businessId, [fresh]);
    return this.toResponse(fresh, extras.get(fresh.customerId ?? ''));
  }

  async matchCustomer(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    input: MatchPaymentInput,
  ): Promise<PaymentResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const payment = await this.findPayment(businessId, paymentId);
    this.assertNotOutgoingEvidence(payment);
    if (payment.status === 'REWARDED') {
      throw apiError(HttpStatus.CONFLICT, 'PAYMENT_ALREADY_REWARDED', 'This payment was already rewarded.');
    }
    if (payment.status === 'REVERSED' || payment.rewardStatus === 'REVERSED') {
      throw apiError(HttpStatus.CONFLICT, 'PAYMENT_REVERSED', 'This payment reward was reversed.');
    }

    let customer: { id: string } | null = null;
    if (input.customerId) {
      customer = await this.prisma.user.findFirst({
        where: { id: input.customerId, role: Role.CLIENT, status: 'ACTIVE' },
        select: { id: true },
      });
    } else if (input.phone) {
      const phone = normalizeCustomerPhone(input.phone);
      if (!phone) {
        throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_PHONE', 'Use a valid Ethiopian phone number.');
      }
      const found = await this.prisma.user.findUnique({
        where: { phone },
        select: { id: true, role: true, status: true },
      });
      customer =
        found && found.role === Role.CLIENT && found.status === 'ACTIVE' ? { id: found.id } : null;
    } else {
      throw apiError(HttpStatus.BAD_REQUEST, 'CUSTOMER_REQUIRED', 'Provide customerId or phone.');
    }

    if (!customer) {
      throw apiError(
        HttpStatus.NOT_FOUND,
        'CUSTOMER_NOT_FOUND',
        'Customer not found. Register the customer first.',
      );
    }
    const wallet = await this.prisma.coinWallet.findUnique({
      where: { customerId_businessId: { customerId: customer.id, businessId } },
      select: { customerId: true },
    });
    if (!wallet) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'CUSTOMER_NOT_IN_BUSINESS',
        'This customer has not joined this business. Add the customer first.',
      );
    }

    if (payment.fsOrderId) {
      const fsOrder = await this.prisma.paymentFsOrder.findFirst({
        where: { id: payment.fsOrderId, businessId },
        select: { customerId: true, fsNo: true },
      });
      if (fsOrder?.customerId && fsOrder.customerId !== customer.id) {
        throw apiError(
          HttpStatus.CONFLICT,
          'FS_ORDER_CUSTOMER_MISMATCH',
          'The selected FS No belongs to a different customer.',
        );
      }
    }

    const matchMeta = this.metadataObject(payment.metadata);
    const ownerTrusted = this.isOwnerEvidenceTrusted(payment);
    const matchedEvidence = await this.prisma.paymentEvidence.findFirst({
      where: {
        paymentId: payment.id,
        businessId,
        evidenceRole: 'CUSTOMER_PAYER_EVIDENCE',
        evidenceMatchStatus: 'MATCHED',
      },
      select: { id: true },
    });
    const dualEvidenceReady =
      ownerTrusted &&
      matchedEvidence != null &&
      (payment.verificationStatus === 'VERIFIED' ||
        payment.status === 'PENDING_CUSTOMER_MATCH' ||
        payment.status === 'VERIFIED');
    const nextStatus = dualEvidenceReady
      ? 'VERIFIED'
      : payment.status === 'PENDING_CUSTOMER_MATCH' && payment.verificationStatus === 'VERIFIED'
        ? 'VERIFIED'
        : payment.status;
    const nextVerification = dualEvidenceReady ? 'VERIFIED' : payment.verificationStatus;
    const matchStage = nextStatus === 'VERIFIED' ? 'VERIFIED' : 'CUSTOMER_MATCH_REQUIRED';
    const nowIso = new Date().toISOString();
    const matchWorkflow = this.workflowMetaDelta(
      matchMeta,
      payment.providerId,
      (previous, stages) => ({
        ...previous,
        workflowStage: matchStage,
        workflowStages: [
          ...new Set([
            ...stages,
            'CUSTOMER_MATCHED',
            ...(matchStage === 'VERIFIED' ? ['VERIFIED'] : []),
          ]),
        ],
        autoVerified:false,
      }),
    );
    const updated = await this.prisma.paymentTransaction.update({
      where: { id: payment.id },
      data: {
        customerId: customer.id,
        matchStatus: 'MANUAL',
        status: nextStatus,
        verificationStatus: nextVerification,
        ...(nextStatus === 'VERIFIED' ? { failureReason: null } : {}),
        metadata: {
          ...matchMeta,
          ...matchWorkflow,
          customerSelection: {
            selectedById: actor.sub,
            selectedAt: nowIso,
            source: 'OWNER_SELECTION',
            customerId: customer.id,
          },
        } as Prisma.InputJsonValue,
      },
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });

    this.logger.log(
      `payment.matched payment=${payment.id} businessId=${businessId} customerId=${customer.id} verification=${updated.verificationStatus} status=${updated.status}`,
    );
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.customer_selected',
      entity: 'payment',
      entityId: payment.id,
      metadata: {
        businessId,
        paymentId: payment.id,
        customerId: customer.id,
        selectedById: actor.sub,
        selectedAt: nowIso,
        source: 'OWNER_SELECTION',
      },
    });
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.customer_matched',
      entity: 'payment',
      entityId: payment.id,
      metadata: { businessId, customerId: customer.id, matchStatus: 'MANUAL' },
    });

    if (
      updated.verificationStatus === 'VERIFIED' &&
      updated.matchStatus === 'MANUAL' &&
      updated.customerId
    ) {
      await this.learnPayerAlias(actor, businessId, payment, updated.customerId);
    }

    await this.autoIdentifyAndReward(actor, businessId, payment.id);
    const fresh = await this.findPayment(businessId, payment.id);
    const extras = await this.loadWalletExtras(businessId, [fresh]);
    return this.toResponse(fresh, extras.get(fresh.customerId ?? ''));
  }

  async verify(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    input: VerifyPaymentInput,
  ): Promise<PaymentResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const payment = await this.findPayment(businessId, paymentId);
    this.assertNotOutgoingEvidence(payment);
    if (this.isCustomerPayerEvidenceOnly(payment)) {
      throw apiError(
        HttpStatus.CONFLICT,
        'OWNER_RECEIVER_EVIDENCE_REQUIRED',
        'Customer payment evidence is received. A trusted owner incoming SMS is still required before verification.',
      );
    }
    if (payment.status === 'REWARDED') {
      throw apiError(HttpStatus.CONFLICT, 'PAYMENT_ALREADY_REWARDED', 'This payment was already rewarded.');
    }
    if (payment.status === 'REVERSED' || payment.rewardStatus === 'REVERSED') {
      throw apiError(HttpStatus.CONFLICT, 'PAYMENT_REVERSED', 'This payment reward was reversed.');
    }
    if (payment.status === 'DUPLICATE' || payment.status === 'IGNORED') {
      throw apiError(HttpStatus.CONFLICT, 'PAYMENT_NOT_PROCESSABLE', 'This payment cannot be verified.');
    }
    if (input.approved) {
      const workflow = await this.evaluateRewardWorkflow(businessId, paymentId);
      if (!workflow?.ownerEvidenceTrusted || !workflow.customerEvidenceMatched) {
        throw apiError(
          HttpStatus.CONFLICT,
          'PAYMENT_REWARD_WORKFLOW_INCOMPLETE',
          'Manual verification cannot bypass trusted owner SMS and matched customer evidence.',
          {
            reason: !workflow?.ownerEvidenceTrusted
              ? 'OWNER_RECEIVER_EVIDENCE_REQUIRED'
              : 'CUSTOMER_PAYER_EVIDENCE_REQUIRED',
          },
        );
      }
    }

    const now = new Date();
    const similarHold = this.hasSimilarScanHold(payment);
    const requiresManualConfirmation = this.requiresManualApprovalConfirmation(payment);
    let manualApproval: {
      typedReference: string;
      typedAmountEtb: string;
      scannedReference: string | null;
      scannedAmountEtb: string;
      referenceMatchesScan: boolean;
      amountMatchesScan: boolean;
      priorRewardedPaymentIds: string[];
      priorRewardedConfirmed: boolean;
    } | null = null;
    let priorRewardedPayments: PaymentCandidateResponse[] = [];
    if (requiresManualConfirmation && payment.customerId) {
      priorRewardedPayments = await this.findPriorRewardedPayments(
        businessId,
        payment.customerId,
        payment.id,
        payment.transactionAt,
      );
    }

    if (input.approved && requiresManualConfirmation) {
      const rawConfirmedRef = input.confirmedReference?.trim();
      if (!rawConfirmedRef) {
        this.audit.record({
          actorId: actor.sub,
          action: 'payment.owner_approval_blocked',
          entity: 'payment',
          entityId: payment.id,
          metadata: { businessId, paymentId: payment.id, reason: 'CONFIRMED_REFERENCE_REQUIRED' },
        });
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'CONFIRMED_REFERENCE_REQUIRED',
          'Retype the transaction reference from your bank or wallet account.',
        );
      }
      const typedReference = normalizeTransactionRef(rawConfirmedRef);
      if (!typedReference) {
        this.audit.record({
          actorId: actor.sub,
          action: 'payment.owner_approval_blocked',
          entity: 'payment',
          entityId: payment.id,
          metadata: { businessId, paymentId: payment.id, reason: 'INVALID_CONFIRMED_REFERENCE' },
        });
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'INVALID_CONFIRMED_REFERENCE',
          'Enter a valid transaction reference.',
        );
      }
      const rawConfirmedAmount = input.confirmedAmountEtb?.trim();
      if (!rawConfirmedAmount) {
        this.audit.record({
          actorId: actor.sub,
          action: 'payment.owner_approval_blocked',
          entity: 'payment',
          entityId: payment.id,
          metadata: { businessId, paymentId: payment.id, reason: 'CONFIRMED_AMOUNT_REQUIRED' },
        });
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'CONFIRMED_AMOUNT_REQUIRED',
          'Retype the amount from your bank or wallet account.',
        );
      }
      const typedAmount = normalizePaymentAmount(rawConfirmedAmount);
      if (!typedAmount.ok) {
        this.audit.record({
          actorId: actor.sub,
          action: 'payment.owner_approval_blocked',
          entity: 'payment',
          entityId: payment.id,
          metadata: { businessId, paymentId: payment.id, reason: 'INVALID_CONFIRMED_AMOUNT' },
        });
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'INVALID_CONFIRMED_AMOUNT',
          'Enter a valid amount greater than zero.',
        );
      }

      // Duplicate check on the owner-retyped reference across this business.
      const duplicate = await this.prisma.paymentTransaction.findFirst({
        where: {
          businessId,
          transactionRef: typedReference,
          status: { not: 'DUPLICATE' },
          id: { not: payment.id },
        },
        select: { id: true },
      });
      if (duplicate) {
        this.audit.record({
          actorId: actor.sub,
          action: 'payment.duplicate_reference_blocked',
          entity: 'payment',
          entityId: payment.id,
          metadata: {
            businessId,
            paymentId: payment.id,
            typedReference,
            typedAmountEtb: typedAmount.amount,
            duplicatePaymentId: duplicate.id,
          },
        });
        throw apiError(
          HttpStatus.CONFLICT,
          'DUPLICATE_PAYMENT_REFERENCE',
          'This reference already exists on another payment. Review that payment instead.',
          { duplicatePaymentId: duplicate.id },
        );
      }

      if (priorRewardedPayments.length > 0 && input.confirmPriorRewardedPayment !== true) {
        const priorIds = priorRewardedPayments.map((row) => row.id);
        this.audit.record({
          actorId: actor.sub,
          action: 'payment.prior_rewarded_confirmation_required',
          entity: 'payment',
          entityId: payment.id,
          metadata: { businessId, paymentId: payment.id, priorRewardedPaymentIds: priorIds },
        });
        throw apiError(
          HttpStatus.CONFLICT,
          'PRIOR_REWARDED_PAYMENT_CONFIRMATION_REQUIRED',
          'Confirm this is a separate payment from the customer\'s rewarded payment(s) within 30 days.',
          { priorRewardedPaymentIds: priorIds },
        );
      }

      const scannedReference = payment.transactionRef;
      const scannedAmountEtb = payment.amountEtb.toString();
      manualApproval = {
        typedReference,
        typedAmountEtb: typedAmount.amount,
        scannedReference,
        scannedAmountEtb,
        referenceMatchesScan: scannedReference === typedReference,
        amountMatchesScan: new Prisma.Decimal(scannedAmountEtb).equals(typedAmount.amount),
        priorRewardedPaymentIds: priorRewardedPayments.map((row) => row.id),
        priorRewardedConfirmed: priorRewardedPayments.length > 0,
      };
    }

    const existingMeta = this.metadataObject(payment.metadata);
    const existingScan = this.objectValue(existingMeta.scan);
    let approvedMeta: PaymentMetadata =
      Object.keys(existingScan).length > 0
        ? {
            ...existingMeta,
            scan: {
              ...existingScan,
              conflicts: [],
              ownerApprovedAt: now.toISOString(),
              ownerApprovedById: actor.sub,
            },
          }
        : existingMeta;
    if (manualApproval) {
      approvedMeta = {
        ...approvedMeta,
        manualApproval: {
          ...manualApproval,
          confirmedById: actor.sub,
          confirmedAt: now.toISOString(),
          duplicateReferenceChecked: true,
        },
      };
    }
    if (payment.providerId === 'ebirr' || payment.providerId === 'telebirr') {
      const manualStage = similarHold
        ? 'PENDING_REVIEW'
        : payment.customerId
          ? 'VERIFIED'
          : 'CUSTOMER_MATCH_REQUIRED';
      approvedMeta = {
        ...approvedMeta,
        ...this.workflowMetaDelta(
          existingMeta,
          payment.providerId,
          (previous, stages) =>
            input.approved
              ? {
                  ...previous,
                  workflowStage: manualStage,
                  workflowStages: [
                    ...new Set([
                      ...stages,
                      ...(manualStage === 'VERIFIED' ? ['VERIFIED'] : []),
                    ]),
                  ],
                  autoVerified: false,
                }
              : {
                  ...previous,
                  workflowStage: 'REJECTED',
                  workflowStages: [...new Set([...stages, 'REJECTED'])],
                  autoVerified: false,
                  verificationReason: 'REJECTED_BY_OWNER',
                },
        ),
      };
    }
    const updated = await this.prisma.paymentTransaction.update({
      where: { id: payment.id },
      data: input.approved
        ? {
            verificationStatus: 'VERIFIED',
            // A held SMS remains blocked from processing until the owner
            // explicitly confirms it is a separate payment via /process.
            failureReason: similarHold ? 'SIMILAR_SCAN_PAYMENT_FOUND' : null,
            resolutionNote: input.note?.trim() || null,
            status: similarHold
              ? 'PENDING'
              : payment.customerId
                ? 'VERIFIED'
                : 'PENDING_CUSTOMER_MATCH',
            ...(manualApproval
              ? {
                  transactionRef: manualApproval.typedReference,
                  amountEtb: new Prisma.Decimal(manualApproval.typedAmountEtb),
                }
              : {}),
            metadata: approvedMeta as Prisma.InputJsonValue,
          }
        : {
            verificationStatus: 'REJECTED',
            status: 'FAILED',
            failureReason: 'REJECTED_BY_OWNER',
            resolutionNote: input.note?.trim() || null,
            processedAt: now,
            metadata: approvedMeta as Prisma.InputJsonValue,
          },
      include: {
        customer: { select: { id: true, fullName: true, phone: true } },
        scannedBy: { select: { id: true, fullName: true, phone: true } },
      },
    });

    this.logger.log(
      `payment.verify payment=${payment.id} businessId=${businessId} approved=${input.approved} status=${updated.status}`,
    );
    this.audit.record({
      actorId: actor.sub,
      action: input.approved ? 'payment.verified' : 'payment.rejected',
      entity: 'payment',
      entityId: payment.id,
      metadata: {
        businessId,
        note: input.note?.trim() || null,
        manualApprovalConfirmed: manualApproval != null,
      },
    });
    if (manualApproval) {
      this.audit.record({
        actorId: actor.sub,
        action: 'payment.owner_approval_confirmed',
        entity: 'payment',
        entityId: payment.id,
        metadata: {
          businessId,
          paymentId: payment.id,
          typedReference: manualApproval.typedReference,
          typedAmountEtb: manualApproval.typedAmountEtb,
          scannedReference: manualApproval.scannedReference,
          scannedAmountEtb: manualApproval.scannedAmountEtb,
          referenceMatchesScan: manualApproval.referenceMatchesScan,
          amountMatchesScan: manualApproval.amountMatchesScan,
          priorRewardedPaymentIds: manualApproval.priorRewardedPaymentIds,
          priorRewardedConfirmed: manualApproval.priorRewardedConfirmed,
          duplicateReferenceChecked: true,
        },
      });
    }

    if (
      input.approved &&
      updated.verificationStatus === 'VERIFIED' &&
      updated.matchStatus === 'MANUAL' &&
      updated.customerId
    ) {
      await this.learnPayerAlias(actor, businessId, payment, updated.customerId);
    }

    if (input.approved && !similarHold) {
      await this.autoIdentifyAndReward(actor, businessId, payment.id);
    }

    const fresh = await this.findPayment(businessId, payment.id);
    const extras = await this.loadWalletExtras(businessId, [fresh]);
    const similarPayments = await this.findSimilarPayments(businessId, fresh);
    const priorForResponse = await this.findPriorRewardedPaymentsForPayment(businessId, fresh);
    return this.toResponse(fresh, extras.get(fresh.customerId ?? ''), {
      similarPayments,
      priorRewardedPayments: priorForResponse,
    });
  }

  async ignore(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    input: IgnorePaymentInput,
  ): Promise<PaymentResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const payment = await this.findPayment(businessId, paymentId);
    if (payment.status === 'REWARDED') {
      throw apiError(HttpStatus.CONFLICT, 'PAYMENT_ALREADY_REWARDED', 'Rewarded payments cannot be ignored.');
    }
    if (payment.status === 'REVERSED' || payment.rewardStatus === 'REVERSED') {
      throw apiError(HttpStatus.CONFLICT, 'PAYMENT_REVERSED', 'This payment reward was reversed.');
    }
    const ignoreMeta = this.metadataObject(payment.metadata);
    const ignoreWorkflow = this.workflowMetaDelta(
      ignoreMeta,
      payment.providerId,
      (previous, stages) => ({
        ...previous,
        workflowStage: 'IGNORED',
        workflowStages: [...new Set([...stages, 'IGNORED'])],
        verificationReason: input.reason.trim(),
      }),
    );
    const updated = await this.prisma.paymentTransaction.update({
      where: { id: payment.id },
      data: {
        status: 'IGNORED',
        resolutionNote: input.reason.trim(),
        processedAt: new Date(),
        ...(Object.keys(ignoreWorkflow).length > 0
          ? {
              metadata: {
                ...ignoreMeta,
                ...ignoreWorkflow,
              } as Prisma.InputJsonValue,
            }
          : {}),
      },
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });
    this.logger.log(`payment.ignored payment=${payment.id} businessId=${businessId}`);
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.ignored',
      entity: 'payment',
      entityId: payment.id,
      metadata: { businessId, reason: input.reason.trim() },
    });
    const extras = await this.loadWalletExtras(businessId, [updated]);
    return this.toResponse(updated, extras.get(updated.customerId ?? ''));
  }

  /**
   * Reverse a wrong award with an append-only negative ADJUST ledger row, a
   * wallet decrement and in-transaction audit records. Idempotent: repeating
   * the call returns the already-reversed payment without touching the ledger.
   */
  async reverseReward(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    input: ReversePaymentInput,
  ): Promise<PaymentResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    const reason = input.reason.trim();
    if (reason.length < 3) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'REVERSAL_REASON_REQUIRED',
        'Provide a reason for reversing this reward.',
      );
    }

    for (let attempt = 1; ; attempt++) {
      try {
        const reversed = await this.prisma.$transaction(async (tx): Promise<PaymentRow> => {
          const payment = await tx.paymentTransaction.findFirst({
            where: { id: paymentId, businessId },
            include: { customer: { select: { id: true, fullName: true, phone: true } } },
          });
          if (!payment) {
            throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'Payment not found.');
          }
          if (payment.status === 'REVERSED' || payment.rewardStatus === 'REVERSED') {
            return payment;
          }
          if (
            payment.rewardStatus !== 'REWARDED' ||
            payment.status !== 'REWARDED' ||
            !payment.customerId ||
            payment.coinsAwarded <= 0
          ) {
            throw apiError(
              HttpStatus.UNPROCESSABLE_ENTITY,
              'PAYMENT_NOT_REWARDED',
              'Only rewarded payments can be reversed.',
            );
          }

          const coins = payment.coinsAwarded;
          const walletWhere = {
            customerId_businessId: { customerId: payment.customerId, businessId },
          };
          const wallet = await tx.coinWallet.findUnique({
            where: walletWhere,
            select: { balance: true },
          });
          if (!wallet) {
            throw apiError(
              HttpStatus.UNPROCESSABLE_ENTITY,
              'CUSTOMER_NOT_IN_BUSINESS',
              'Customer has no wallet at this business.',
            );
          }
          if (wallet.balance < coins) {
            throw apiError(
              HttpStatus.UNPROCESSABLE_ENTITY,
              'INSUFFICIENT_BALANCE',
              `The customer only has ${wallet.balance} coins; reversing ${coins} would overdraw the wallet.`,
            );
          }

          const now = new Date();
          const updatedWallet = await tx.coinWallet.update({
            where: walletWhere,
            data: { balance: { decrement: coins } },
            select: { balance: true },
          });
          const reversal = await tx.transaction.create({
            data: {
              type: TransactionType.ADJUST,
              customerId: payment.customerId,
              businessId,
              staffId: actor.sub,
              amountEtb: null,
              coins: -coins,
              referenceId: `payment-reversal:${payment.id}`,
              idempotencyKey: `payment-reversal:${payment.id}`,
            },
            select: { id: true },
          });
          const previousMetadata =
            typeof payment.metadata === 'object' && payment.metadata !== null
              ? (payment.metadata as Record<string, unknown>)
              : {};
          const updated = await tx.paymentTransaction.update({
            where: { id: payment.id },
            data: {
              status: 'REVERSED',
              rewardStatus: 'REVERSED',
              resolutionNote: reason,
              processedAt: now,
              metadata: {
                ...previousMetadata,
                reversal: {
                  transactionId: reversal.id,
                  coins: -coins,
                  reason,
                  reversedAt: now.toISOString(),
                },
                ...this.workflowMetaDelta(
                  previousMetadata,
                  payment.providerId,
                  (previous, stages) => ({
                    ...previous,
                    workflowStage: 'REVERSED',
                    workflowStages: [...new Set([...stages, 'REVERSED'])],
                    verificationReason: reason,
                  }),
                ),
              } as Prisma.InputJsonValue,
            },
            include: { customer: { select: { id: true, fullName: true, phone: true } } },
          });

          await tx.auditLog.create({
            data: auditData({
              actorId: actor.sub,
              action: 'payment.reward_reversed',
              entity: 'payment',
              entityId: payment.id,
              metadata: {
                businessId,
                customerId: payment.customerId,
                providerId: payment.providerId,
                transactionRef: payment.transactionRef,
                coinsReversed: coins,
                originalTransactionId: payment.transactionId,
                reversalTransactionId: reversal.id,
                walletBalance: updatedWallet.balance,
                reason,
              },
            }),
          });
          await tx.auditLog.create({
            data: auditData({
              actorId: actor.sub,
              action: 'coins.reversed',
              entity: 'transaction',
              entityId: reversal.id,
              metadata: {
                businessId,
                customerId: payment.customerId,
                method: 'smart_payment_reversal',
                paymentId: payment.id,
                coins: -coins,
                reason,
              },
            }),
          });

          return updated;
        }, SERIALIZABLE);

        const extras = await this.loadWalletExtras(businessId, [reversed]);
        this.logger.log(
          `payment.reversed payment=${reversed.id} businessId=${businessId} ` +
            `coins=${reversed.coinsAwarded} status=${reversed.status}`,
        );
        return this.toResponse(reversed, extras.get(reversed.customerId ?? ''));
      } catch (error) {
        if (isSerializationFailure(error) && attempt < MAX_SERIALIZABLE_ATTEMPTS) continue;
        this.logger.warn(
          `payment.reverse.failed payment=${paymentId} businessId=${businessId} ` +
            `error=${error instanceof Error ? error.message : String(error)}`,
        );
        throw error;
      }
    }
  }

  /**
   * Award coins for a verified + matched payment. Idempotent: re-running returns
   * the original result. Coins are always computed server-side from the active
   * coin rule and campaign; the ledger stays append-only.
   */
  async process(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    input: ProcessPaymentInput = {},
  ): Promise<PaymentRewardResponse> {
    await this.tenancy.assertBusinessAccess(actor, businessId);
    this.logger.log(`payment.process.start payment=${paymentId} businessId=${businessId} attempt=1`);

    for (let attempt = 1; ; attempt++) {
      try {
        const outcome = await this.processOnce(
          actor,
          businessId,
          paymentId,
          input.confirmSeparatePayment === true,
        );
        if (outcome.rejection && !outcome.noReward) {
          this.logger.warn(
            `payment.reward_rejected payment=${paymentId} businessId=${businessId} reason=${outcome.rejection}`,
          );
          throw apiError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            outcome.rejection,
            REJECTION_MESSAGES[outcome.rejection] ?? 'The reward could not be processed.',
          );
        }
        if (outcome.noReward) {
          this.logger.log(
            `payment.reward_no_reward payment=${paymentId} businessId=${businessId} ` +
              `reason=${outcome.rejection ?? 'ZERO_COINS'} status=VERIFIED rewardStatus=NO_REWARD`,
          );
          const extras = await this.loadWalletExtras(businessId, [outcome.payment]);
          return {
            payment: this.toResponse(outcome.payment, extras.get(outcome.payment.customerId ?? '')),
            coinsAwarded: 0,
            balanceAfter: String(outcome.balanceAfter),
            alreadyRewarded: false,
          };
        }
        this.logger.log(
          `payment.rewarded payment=${paymentId} businessId=${businessId} ` +
            `coins=${outcome.coinsAwarded} balanceAfter=${outcome.balanceAfter} alreadyRewarded=${outcome.alreadyRewarded}`,
        );
        const extras = await this.loadWalletExtras(businessId, [outcome.payment]);
        try {
          void this.push.notifyUser(outcome.payment.customerId!, {
            title: 'Payment reward received',
            body: `+${outcome.coinsAwarded} coins from ${outcome.payment.providerName}.`,
            data: { type: 'payment_rewarded', businessId },
            sms: formatPaymentRewardSms({
              coinsAwarded: outcome.coinsAwarded,
              providerName: outcome.payment.providerName,
              balanceAfter: outcome.balanceAfter,
            }),
          });
        } catch {
          // push is best-effort and must never fail a rewarded payment
        }
        return {
          payment: this.toResponse(outcome.payment, extras.get(outcome.payment.customerId ?? '')),
          coinsAwarded: outcome.coinsAwarded,
          balanceAfter: String(outcome.balanceAfter),
          alreadyRewarded: outcome.alreadyRewarded,
        };
      } catch (error) {
        if (isSerializationFailure(error) && attempt < MAX_SERIALIZABLE_ATTEMPTS) continue;
        let code: string | undefined;
        if (error instanceof HttpException) {
          const response = error.getResponse();
          code =
            typeof response === 'object' && response !== null && 'code' in response
              ? (response as { code?: string }).code
              : undefined;
          if (code === 'SEPARATE_PAYMENT_CONFIRMATION_REQUIRED') {
            this.audit.record({
              actorId: actor.sub,
              action: 'payment.separate_payment_confirmation_blocked',
              entity: 'payment',
              entityId: paymentId,
              metadata: { businessId, paymentId },
            });
          }
        }
        const rewardOutcomeHandled =
          code != null && (NO_REWARD_CODES.has(code) || REWARD_FAILURE_CODES.has(code));
        const preconditionError = code != null && REWARD_PRECONDITION_CODES.has(code);
        if (!rewardOutcomeHandled && !preconditionError) {
          await this.markUnexpectedRewardFailure(businessId, paymentId, actor.sub, error);
        }
        this.logger.warn(
          `payment.process.failed payment=${paymentId} businessId=${businessId} ` +
            `error=${error instanceof Error ? error.message : String(error)}`,
        );
        throw error;
      }
    }
  }

  private async processOnce(
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    confirmSeparatePayment: boolean,
  ): Promise<ProcessOutcome> {
    try {
      return await this.prisma.$transaction(async (tx): Promise<ProcessOutcome> => {
        const payment = await tx.paymentTransaction.findFirst({
          where: { id: paymentId, businessId },
          include: { customer: { select: { id: true, fullName: true, phone: true } } },
        });
        if (!payment) {
          throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'Payment not found.');
        }
        this.assertNotOutgoingEvidence(payment);
        if (payment.status === 'DUPLICATE') {
          throw apiError(HttpStatus.CONFLICT, 'PAYMENT_DUPLICATE', 'This payment is a duplicate.');
        }
        if (payment.status === 'IGNORED') {
          throw apiError(HttpStatus.CONFLICT, 'PAYMENT_IGNORED', 'This payment was ignored.');
        }
        if (payment.status === 'REVERSED' || payment.rewardStatus === 'REVERSED') {
          throw apiError(HttpStatus.CONFLICT, 'PAYMENT_REVERSED', 'This reward was reversed.');
        }
        if (payment.rewardStatus === 'NO_REWARD') {
          throw apiError(
            HttpStatus.CONFLICT,
            'REWARD_NOT_ELIGIBLE',
            'This payment was verified, but its calculated reward is zero under the configured rule and is not retryable.',
          );
        }
        const linkedStaffEarn = await tx.transaction.findFirst({
          where: { businessId, linkedPaymentId: payment.id, type: 'EARN' },
          select: { id: true },
        });
        if (linkedStaffEarn) {
          throw apiError(
            HttpStatus.CONFLICT,
            'PAYMENT_AWARDED_BY_STAFF',
            'This purchase has already been awarded by a staff member.',
          );
        }
        if (payment.rewardStatus === 'REWARDED') {
          const wallet = await tx.coinWallet.findUnique({
            where: {
              customerId_businessId: { customerId: payment.customerId!, businessId },
            },
            select: { balance: true },
          });
          return {
            payment,
            coinsAwarded: payment.coinsAwarded,
            balanceAfter: wallet?.balance ?? 0,
            alreadyRewarded: true,
          };
        }
        await this.assertRewardWorkflowComplete(businessId, paymentId, tx);
        if (payment.verificationStatus !== 'VERIFIED') {
          throw apiError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'PAYMENT_NOT_VERIFIED',
            'Verify this payment manually before awarding coins.',
          );
        }
        if (!payment.customerId || payment.matchStatus === 'UNMATCHED') {
          throw apiError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'CUSTOMER_NOT_MATCHED',
            'Match or register the customer before awarding coins.',
          );
        }
        const separatePaymentHold = this.hasSimilarScanHold(payment);
        if (separatePaymentHold && !confirmSeparatePayment) {
          throw apiError(
            HttpStatus.CONFLICT,
            'SEPARATE_PAYMENT_CONFIRMATION_REQUIRED',
            'Confirm that this is a separate payment before awarding coins.',
          );
        }

        const now = new Date();
        await tx.paymentTransaction.update({
          where: { id: payment.id },
          data: { rewardStatus: 'PROCESSING', rewardReason: null },
        });
        const business = await tx.business.findUnique({
          where: { id: businessId },
          select: { status: true },
        });
        if (!business || business.status !== 'ACTIVE') {
          await this.markRewardOutcome(
            tx,
            payment.id,
            'REWARD_FAILED',
            'BUSINESS_NOT_ACTIVE',
            actor.sub,
          );
          return {
            payment: await this.reload(tx, payment.id),
            coinsAwarded: 0,
            balanceAfter: 0,
            alreadyRewarded: false,
            rejection: 'BUSINESS_NOT_ACTIVE',
          };
        }
        const customer = await tx.user.findUnique({
          where: { id: payment.customerId },
          select: { role: true, status: true },
        });
        if (!customer || customer.role !== Role.CLIENT || customer.status !== 'ACTIVE') {
          await this.markRewardOutcome(
            tx,
            payment.id,
            'REWARD_FAILED',
            'CLIENT_NOT_ACTIVE',
            actor.sub,
          );
          return {
            payment: await this.reload(tx, payment.id),
            coinsAwarded: 0,
            balanceAfter: 0,
            alreadyRewarded: false,
            rejection: 'CLIENT_NOT_ACTIVE',
          };
        }
        const rule = await tx.coinRule.findUnique({ where: { businessId } });
        if (!rule || !rule.active) {
          await this.markRewardOutcome(
            tx,
            payment.id,
            'REWARD_FAILED',
            'COIN_RULE_NOT_CONFIGURED',
            actor.sub,
          );
          return {
            payment: await this.reload(tx, payment.id),
            coinsAwarded: 0,
            balanceAfter: 0,
            alreadyRewarded: false,
            rejection: 'COIN_RULE_NOT_CONFIGURED',
          };
        }

        const campaign = await tx.campaign.findFirst({
          where: {
            businessId,
            type: 'MULTIPLIER',
            status: 'ACTIVE',
            startsAt: { lte: now },
            endsAt: { gte: now },
          },
          orderBy: { multiplier: 'desc' },
          select: { multiplier: true },
        });
        const multiplier = campaign ? String(campaign.multiplier) : String(rule.bonusMultiplier);

        const existingWallet = await tx.coinWallet.findUnique({
          where: {
            customerId_businessId: { customerId: payment.customerId, businessId },
          },
          select: { balance: true, activatedAt: true },
        });
        if (!existingWallet) {
          await this.markRewardOutcome(
            tx,
            payment.id,
            'REWARD_FAILED',
            'CUSTOMER_NOT_IN_BUSINESS',
            actor.sub,
          );
          return {
            payment: await this.reload(tx, payment.id),
            coinsAwarded: 0,
            balanceAfter: 0,
            alreadyRewarded: false,
            rejection: 'CUSTOMER_NOT_IN_BUSINESS',
          };
        }
        const walletBalance =
          rule.maxWalletBalance != null ? existingWallet.balance : null;
        const earnedToday =
          rule.dailyLimitPerCustomer > 0
            ? (
                await tx.transaction.aggregate({
                  _sum: { coins: true },
                  where: {
                    businessId,
                    customerId: payment.customerId,
                    type: 'EARN',
                    createdAt: { gte: startOfDayAddis(now) },
                  },
                })
              )._sum.coins ?? 0
            : 0;

        const evaluation = evaluateEarn({
          amountEtb: payment.amountEtb.toString(),
          etbPerCoin: String(rule.etbPerCoin),
          multiplier,
          limits: {
            minPurchaseEtb: rule.minPurchaseEtb?.toString() ?? null,
            maxCoinsPerTransaction: rule.maxCoinsPerTransaction,
            maxWalletBalance: rule.maxWalletBalance,
            dailyLimitPerCustomer: rule.dailyLimitPerCustomer,
          },
          walletBalance,
          earnedToday,
        });

        if (!evaluation.ok) {
          const noReward = NO_REWARD_CODES.has(evaluation.code);
          await this.markRewardOutcome(
            tx,
            payment.id,
            noReward ? 'NO_REWARD' : 'REWARD_FAILED',
            evaluation.code,
            actor.sub,
          );
          const fresh = await this.reload(tx, payment.id);
          return {
            payment: fresh,
            coinsAwarded: 0,
            balanceAfter: existingWallet.balance,
            alreadyRewarded: false,
            rejection: evaluation.code,
            noReward,
          };
        }

        const { coins, cappedBy } = evaluation;
        const balanceAfter = existingWallet.balance + coins;
        const activatedNow =
          rule.redeemActivationCoins != null &&
          existingWallet.activatedAt == null &&
          balanceAfter >= rule.redeemActivationCoins;

        const wallet = await tx.coinWallet.update({
          where: {
            customerId_businessId: { customerId: payment.customerId, businessId },
          },
          data: {
            balance: { increment: coins },
            ...(activatedNow ? { activatedAt: now } : {}),
          },
          select: { balance: true },
        });

        const ledger = await tx.transaction.create({
          data: {
            type: TransactionType.EARN,
            customerId: payment.customerId,
            businessId,
            staffId: null,
            amountEtb: payment.amountEtb,
            coins,
            referenceId: `payment:${payment.id}`,
            idempotencyKey: `payment-reward:${payment.id}`,
          },
        });

        const existingPaymentMeta = this.metadataObject(payment.metadata);
        const similarScanIds = this.similarScanIdsFromMetadata(payment.metadata);
        const rewardWorkflow = this.workflowMetaDelta(
          existingPaymentMeta,
          payment.providerId,
          (previous, stages) => ({
            ...previous,
            workflowStage: 'REWARDED',
            workflowStages: [
              ...new Set([
                ...(stages.length > 0
                  ? stages
                  : ['RECEIVED', 'PARSED', 'VALIDATED']),
                'VERIFIED',
                'REWARDED',
              ]),
            ],
            autoRewarded: previous.autoVerified === true,
            rewardedAt: now.toISOString(),
          }),
        );
        const updated = await tx.paymentTransaction.update({
          where: { id: payment.id },
          data: {
            status: 'REWARDED',
            rewardStatus: 'REWARDED',
            rewardReason: null,
            coinsAwarded: coins,
            transactionId: ledger.id,
            processedAt: now,
            failureReason: null,
            metadata: {
              ...existingPaymentMeta,
              multiplier,
              cappedBy,
              activatedNow,
              ...rewardWorkflow,
              ...(separatePaymentHold
                ? {
                    separatePaymentConfirmation: {
                      confirmedById: actor.sub,
                      confirmedAt: now.toISOString(),
                      reason: 'SIMILAR_SCAN_PAYMENT_FOUND',
                      similarScanIds,
                    },
                  }
                : {}),
            } as Prisma.InputJsonValue,
          },
          include: { customer: { select: { id: true, fullName: true, phone: true } } },
        });

        if (separatePaymentHold) {
          await tx.auditLog.create({
            data: auditData({
              actorId: actor.sub,
              action: 'payment.separate_payment_confirmed',
              entity: 'payment',
              entityId: payment.id,
              metadata: {
                businessId,
                paymentId: payment.id,
                similarScanIds,
                amountEtb: payment.amountEtb.toString(),
                coins,
                transactionRef: payment.transactionRef,
              },
            }),
          });
        }

        await tx.auditLog.create({
          data: auditData({
            actorId: actor.sub,
            action: 'payment.rewarded',
            entity: 'payment',
            entityId: payment.id,
            metadata: {
              businessId,
              customerId: payment.customerId,
              providerId: payment.providerId,
              transactionRef: payment.transactionRef,
              amountEtb: payment.amountEtb.toString(),
              coins,
              transactionId: ledger.id,
              multiplier,
              cappedBy,
              ...(separatePaymentHold ? { separatePaymentConfirmed: true } : {}),
            },
          }),
        });
        await tx.auditLog.create({
          data: auditData({
            actorId: actor.sub,
            action: 'coins.earned',
            entity: 'transaction',
            entityId: ledger.id,
            metadata: {
              businessId,
              customerId: payment.customerId,
              method: 'smart_payment',
              providerId: payment.providerId,
              transactionRef: payment.transactionRef,
              coins,
              amountEtb: payment.amountEtb.toString(),
              multiplier,
              cappedBy,
            },
          }),
        });

        return {
          payment: updated,
          coinsAwarded: coins,
          balanceAfter: wallet.balance,
          alreadyRewarded: false,
        };
      }, SERIALIZABLE);
    } catch (error) {
      if (isUniqueViolation(error)) {
        const existing = await this.prisma.paymentTransaction.findFirst({
          where: { id: paymentId, businessId, rewardStatus: 'REWARDED' },
          include: { customer: { select: { id: true, fullName: true, phone: true } } },
        });
        if (existing) {
          const wallet = await this.prisma.coinWallet.findUnique({
            where: {
              customerId_businessId: { customerId: existing.customerId!, businessId },
            },
            select: { balance: true },
          });
          return {
            payment: existing,
            coinsAwarded: existing.coinsAwarded,
            balanceAfter: wallet?.balance ?? 0,
            alreadyRewarded: true,
          };
        }
      }
      throw error;
    }
  }

  /**
   * Record a reward outcome without touching the verified payment status.
   * NO_REWARD is a valid verified payment that earned zero coins.
   * REWARD_FAILED is recoverable and may be retried with idempotency.
   */
  private async markRewardOutcome(
    tx: Prisma.TransactionClient,
    paymentId: string,
    rewardStatus: 'NO_REWARD' | 'REWARD_FAILED',
    reason: string,
    actorId: string,
  ): Promise<void> {
    const logPrefix =
      rewardStatus === 'NO_REWARD' ? 'payment.reward_no_reward' : 'payment.reward_failed';
    this.logger.warn(`${logPrefix} payment=${paymentId} reason=${reason}`);
    const now = new Date();
    const existing = await tx.paymentTransaction.findUnique({
      where: { id: paymentId },
      select: { providerId: true, metadata: true },
    });
    const existingMeta = this.metadataObject(existing?.metadata);
    const outcomeWorkflow = existing?.providerId
      ? this.workflowMetaDelta(
          existingMeta,
          existing.providerId,
          (previous, stages) => ({
            ...previous,
            workflowStage: rewardStatus,
            workflowStages: [...new Set([...stages, rewardStatus])],
          }),
        )
      : {};
    await tx.paymentTransaction.update({
      where: { id: paymentId },
      data: {
        rewardStatus,
        rewardReason: reason,
        coinsAwarded: 0,
        processedAt: now,
        ...(Object.keys(outcomeWorkflow).length > 0
          ? {
              metadata: {
                ...existingMeta,
                ...outcomeWorkflow,
              } as Prisma.InputJsonValue,
            }
          : {}),
      },
    });
    await tx.auditLog.create({
      data: auditData({
        actorId,
        action: rewardStatus === 'NO_REWARD' ? 'payment.reward_no_reward' : 'payment.reward_failed',
        entity: 'payment',
        entityId: paymentId,
        metadata: { reason, rewardStatus, paymentStatusPreserved: 'VERIFIED' },
      }),
    });
  }

  /**
   * Last-resort safety net for unexpected reward exceptions. It records
   * REWARD_FAILED only; it never changes the payment verification status.
   */
  private async markUnexpectedRewardFailure(
    businessId: string,
    paymentId: string,
    actorId: string,
    error: unknown,
  ): Promise<void> {
    let reason = 'REWARD_PROCESSING_ERROR';
    if (error instanceof HttpException) {
      const response = error.getResponse();
      if (typeof response === 'object' && response !== null && 'code' in response) {
        const code = (response as { code?: unknown }).code;
        if (typeof code === 'string' && code.length > 0) reason = code;
      }
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        const payment = await tx.paymentTransaction.findFirst({
          where: { id: paymentId, businessId },
          select: { status: true, rewardStatus: true },
        });
        if (!payment) return;
        if (
          ['IGNORED', 'REVERSED', 'DUPLICATE'].includes(payment.status) ||
          ['REWARDED', 'REVERSED'].includes(payment.rewardStatus)
        ) {
          return;
        }
        await this.markRewardOutcome(tx, paymentId, 'REWARD_FAILED', reason, actorId);
      });
    } catch (markError) {
      this.logger.error(
        `payment.reward_failure_record_failed payment=${paymentId} ` +
          `error=${markError instanceof Error ? markError.message : String(markError)}`,
      );
    }
  }

  /**
   * Server-only receipt link assessment. The raw URL is sent to the verifier
   * and never logged or audited; verification stores only host/hash/outcome.
   * The validated receipt link itself is stored separately for owner display.
   * Fetch/parse failure and every evidence conflict keep the payment pending.
   */
  private async assessReceiptLink(params: {
    businessId: string;
    providerId: string;
    input: IngestPaymentInput;
    ref: string | null;
    amountEtb: string;
    transactionAt: Date;
    transactionDate: string | null;
    transactionTimeUnknown: boolean;
    configuredAccounts: readonly ConfiguredReceivingAccount[];
  }): Promise<ReceiptAssessment> {
    const rawUrl = params.input.receiptUrl?.trim();
    if (!rawUrl) {
      return { metadata: null, conflicts: [], verified: null, failed: false };
    }
    const result: ReceiptLinkVerification = await this.receiptVerifier.verify(rawUrl, {
      providerId: params.providerId,
      businessId: params.businessId,
    });
    if (result.status !== 'PARSED') {
      return {
        metadata: {
          status: 'FAILED',
          code: result.code,
          host: result.host,
          urlHash: result.urlHash,
        },
        conflicts: [result.code],
        verified: false,
        failed: true,
      };
    }
    const evidence: ReceiptEvidence = result.evidence;
    const conflicts: string[] = [];
    if (params.ref && evidence.transactionRef !== params.ref) {
      conflicts.push('RECEIPT_REFERENCE_MISMATCH');
    }
    if (!new Prisma.Decimal(evidence.amountEtb).equals(params.amountEtb)) {
      conflicts.push('RECEIPT_AMOUNT_MISMATCH');
    }
    if (params.transactionTimeUnknown && params.transactionDate) {
      if (formatAddisDate(evidence.transactionAt) !== params.transactionDate) {
        conflicts.push('RECEIPT_DATE_MISMATCH');
      }
    } else if (
      Math.abs(evidence.transactionAt.getTime() - params.transactionAt.getTime()) >
      RECEIPT_TIME_TOLERANCE_MS
    ) {
      conflicts.push('RECEIPT_TIME_MISMATCH');
    }

    const smsPayerName = normalizeFullPayerName(params.input.customerName);
    const receiptPayerName = normalizeFullPayerName(evidence.payerName);
    if (
      smsPayerName &&
      receiptPayerName &&
      smsPayerName.normalized !== receiptPayerName.normalized
    ) {
      conflicts.push('RECEIPT_PAYER_MISMATCH');
    }
    const smsPhone = normalizeCustomerPhone(params.input.customerPhone);
    if (smsPhone && evidence.payerPhone && smsPhone !== evidence.payerPhone) {
      conflicts.push('RECEIPT_PAYER_MISMATCH');
    }

    const smsReceiverName = normalizeReceiverName(params.input.receiverName);
    const receiptReceiverName = normalizeReceiverName(evidence.receiverName);
    if (smsReceiverName && receiptReceiverName && smsReceiverName !== receiptReceiverName) {
      conflicts.push('RECEIPT_RECEIVER_MISMATCH');
    }
    const smsReceiverAccount = normalizeAccountIdentifier(params.input.receiverAccount);
    const receiptReceiverAccount = normalizeAccountIdentifier(evidence.receiverAccount);
    if (
      smsReceiverAccount &&
      receiptReceiverAccount &&
      compareReceivingAccount(smsReceiverAccount.normalized, receiptReceiverAccount.normalized) ===
        'MISMATCH'
    ) {
      conflicts.push('RECEIPT_RECEIVER_MISMATCH');
    }

    const receiptReceiver = evaluateReceiverMatch({
      receiverName: evidence.receiverName,
      receiverAccount: evidence.receiverAccount,
      configured: params.configuredAccounts,
    });
    if (!receiptReceiver.verified) {
      if (receiptReceiver.conflicts.length > 0) conflicts.push(...receiptReceiver.conflicts);
      else conflicts.push('RECEIPT_RECEIVER_MISSING');
    }

    const unique = [...new Set(conflicts)];
    return {
      metadata: {
        status: 'PARSED',
        host: result.host,
        urlHash: result.urlHash,
        sourceKey: result.sourceKey,
        conflicts: unique,
      },
      conflicts: unique,
      verified: unique.length === 0,
      failed: false,
    };
  }

  /**
   * The existing safe learned-name gate, shared by SMS ingest and scan-first
   * reconciliation so both paths apply identical rules (Decision A).
   */
  private async evaluateLearnedNameSmsMatch(
    db: DbClient,
    businessId: string,
    providerId: string,
    input: IngestPaymentInput,
    ref: string | null,
    amountEtb: string,
    smsFingerprint: string | null,
    payerAccountMasked: string | null,
  ): Promise<
    | { applicable: false }
    | {
        applicable: true;
        matched: true;
        customerId: string;
        aliasId: string | null;
        normalizedName: string;
        displayName: string;
        maxAmountEtb: string;
      }
    | { applicable: true; matched: false; reason: string }
  > {
    const decision = verifyPaymentPayload({
      providerId,
      senderId: input.senderId,
      transactionRef: normalizeTransactionRef(input.transactionRef),
      amountEtb: input.amountEtb,
      direction: input.direction ?? 'CREDIT',
      statusHint: input.statusHint ?? 'SUCCESS',
      transactionAt: input.transactionAt,
    });
    if (
      'error' in decision ||
      ref != null ||
      decision.reason !== 'MISSING_TRANSACTION_REFERENCE'
    ) {
      return { applicable: false };
    }
    const setting = await db.paymentSetting.findUnique({
      where: { businessId },
      select: { maxNameMatchAmountEtb: true },
    });
    const maxAmountEtb =
      setting?.maxNameMatchAmountEtb.toFixed(2) ?? DEFAULT_NAME_MATCH_MAX_AMOUNT_ETB;
    const normalizedPayer = normalizeFullPayerName(input.customerName);
    let alias: PayerAliasResolution = null;
    if (normalizedPayer) {
      const row = await db.paymentPayerAlias.findUnique({
        where: {
          businessId_providerId_normalizedName: {
            businessId,
            providerId,
            normalizedName: normalizedPayer.normalized,
          },
        },
        include: {
          customer: { select: { id: true, role: true, status: true } },
        },
      });
      if (row) {
        let customerActive = false;
        let walletExists = false;
        if (row.status === 'ACTIVE' && row.customerId && row.customer) {
          customerActive =
            row.customer.role === Role.CLIENT && row.customer.status === 'ACTIVE';
          if (customerActive) {
            const wallet = await db.coinWallet.findUnique({
              where: {
                customerId_businessId: { customerId: row.customerId, businessId },
              },
              select: { customerId: true },
            });
            walletExists = Boolean(wallet);
          }
        }
        alias = {
          id: row.id,
          status: row.status,
          customerId: row.customerId,
          customerActive,
          walletExists,
          payerAccountMasked: row.payerAccountMasked,
        };
      }
    }

    // Recheck EVERY customer who has joined this business at payment time.
    // A customer added after the alias was learned can make the name ambiguous.
    let joinedCustomerMatches: PayerJoinedCustomerMatch[] = [];
    if (normalizedPayer) {
      const joined = await db.coinWallet.findMany({
        where: { businessId },
        select: {
          customerId: true,
          customer: { select: { fullName: true, role: true, status: true } },
        },
      });
      joinedCustomerMatches = joined
        .filter(
          (row) =>
            row.customer.role === Role.CLIENT &&
            normalizeFullPayerName(row.customer.fullName)?.normalized ===
              normalizedPayer.normalized,
        )
        .map((row) => ({
          customerId: row.customerId,
          customerActive: row.customer.status === 'ACTIVE',
          walletExists: true,
        }));
    }

    const nameDecision = evaluateLearnedNameMatch({
      providerId,
      senderId: input.senderId,
      transactionRef: ref,
      amountEtb,
      maxAmountEtb,
      smsFingerprint,
      smsDistinctive: input.smsDistinctive === true,
      autoProcess: input.autoProcess === true,
      payerName: input.customerName ?? null,
      alias,
      joinedCustomerMatches,
      payerAccountMasked,
    });
    if (nameDecision.matched) {
      return {
        applicable: true,
        matched: true,
        customerId: nameDecision.customerId,
        aliasId: nameDecision.aliasId,
        normalizedName: nameDecision.normalizedName,
        displayName: nameDecision.displayName,
        maxAmountEtb,
      };
    }
    return { applicable: true, matched: false, reason: nameDecision.reason };
  }

  private metadataObject(value: unknown): PaymentMetadata {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as PaymentMetadata)
      : {};
  }

  private objectValue(value: unknown): PaymentMetadata {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as PaymentMetadata)
      : {};
  }

  /** Build the provider workflow metadata patch for EBirr or Telebirr. */
  private workflowMetaDelta(
    metadata: PaymentMetadata,
    providerId: string,
    update: (previous: PaymentMetadata, stages: string[]) => PaymentMetadata,
  ): PaymentMetadata {
    const key =
      providerId === 'ebirr' || providerId === 'telebirr' ? providerId : null;
    if (!key) return {};
    const previous = this.objectValue(metadata[key]);
    const stages = Array.isArray(previous.workflowStages)
      ? previous.workflowStages.filter(
          (stage): stage is string => typeof stage === 'string',
        )
      : [];
    return { [key]: update(previous, stages) };
  }

  private scanConflicts(row: { metadata: unknown }): string[] {
    const scan = this.objectValue(this.metadataObject(row.metadata).scan);
    const raw = scan.conflicts;
    return Array.isArray(raw)
      ? raw.filter((item): item is string => typeof item === 'string')
      : [];
  }

  private computeScanStatus(
    row: {
      status: string;
      rewardStatus: string;
      verificationStatus: string;
      source: string;
      transactionRef: string | null;
      smsMatchedAt: Date | null;
      failureReason: string | null;
      metadata: unknown;
    },
    conflictsOverride?: string[],
    opts: { alreadyRewarded?: boolean } = {},
  ): ScanStatus {
    if (
      row.status === 'IGNORED' ||
      row.status === 'REVERSED' ||
      row.rewardStatus === 'REVERSED' ||
      row.verificationStatus === 'REJECTED' ||
      row.status === 'DUPLICATE' ||
      row.status === 'FAILED'
    ) {
      return 'REJECTED';
    }
    if (row.status === 'REWARDED' || row.rewardStatus === 'REWARDED') {
      return opts.alreadyRewarded ? 'ALREADY_REWARDED' : 'REWARDED';
    }
    const conflicts = conflictsOverride ?? this.scanConflicts(row);
    if (conflicts.length > 0) return 'NEEDS_OWNER_REVIEW';
    const scan = this.objectValue(this.metadataObject(row.metadata).scan);
    const receiverMatch = typeof scan.receiverMatchStatus === 'string' ? scan.receiverMatchStatus : null;
    if (
      row.source !== 'SMS' &&
      row.verificationStatus === 'UNVERIFIED' &&
      row.smsMatchedAt == null &&
      row.transactionRef != null &&
      receiverMatch === 'MATCHED_HINT' &&
      row.failureReason == null
    ) {
      return 'WAITING_FOR_SMS';
    }
    return 'NEEDS_OWNER_REVIEW';
  }

  /**
   * A customer payer screenshot is valid supplementary evidence (its own
   * direction is OUTGOING from the customer phone), but it must never be
   * mistaken for an owner debit and must never establish verification alone.
   */
  private isCustomerPayerEvidenceOnly(payment: {
    source?: string;
    smsMatchedAt?: Date | null;
    verificationStatus?: string;
    metadata: unknown;
  }): boolean {
    const meta = this.metadataObject(payment.metadata);
    const scan = this.objectValue(meta.scan);
    const dual = this.objectValue(meta.dualEvidence);
    const hasCustomerEvidence =
      meta.evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' ||
      scan.evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' ||
      Object.keys(this.objectValue(dual.customerPayerEvidence)).length > 0;
    if (!hasCustomerEvidence) return false;
    if (payment.source === 'SMS' || payment.smsMatchedAt != null) return false;
    if (payment.verificationStatus === 'VERIFIED') return false;
    return true;
  }

  /** Outgoing/debit evidence must never be verified, matched, or rewarded. */
  private isOutgoingEvidence(payment: { metadata: unknown; failureReason?: string | null }): boolean {
    const meta = this.metadataObject(payment.metadata);
    const scan = this.objectValue(meta.scan);
    const receiptVerification = this.objectValue(meta.receiptVerification);
    const classification =
      typeof meta.classification === 'string' ? meta.classification : null;
    const customerPayerRole =
      meta.evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' ||
      scan.evidenceRole === 'CUSTOMER_PAYER_EVIDENCE';
    const scanDirection =
      typeof scan.direction === 'string'
        ? scan.direction
        : typeof scan.classification === 'string'
          ? scan.classification
          : null;
    const reason =
      typeof receiptVerification.reasonCode === 'string'
        ? receiptVerification.reasonCode
        : payment.failureReason;
    if (
      classification === 'OUTGOING_PAYMENT' ||
      (!customerPayerRole &&
        (scanDirection === 'OUTGOING_PAYMENT' || scanDirection === 'DEBIT')) ||
      reason === 'OUTGOING_PAYMENT' ||
      reason === 'SMS_NOT_INCOMING_PAYMENT' ||
      reason === 'PAYMENT_NOT_CREDIT' ||
      reason === 'DIRECTION_NOT_RECEIVED'
    ) {
      return true;
    }
    return false;
  }

  private assertNotOutgoingEvidence(payment: { metadata: unknown; failureReason?: string | null }): void {
    if (this.isOutgoingEvidence(payment)) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'PAYMENT_NOT_CREDIT',
        'This is a debit/outgoing payment, not a customer payment. Please upload the incoming payment confirmation.',
      );
    }
  }

  private async assertPaymentAccess(
    actor: AuthUser,
    businessId: string,
  ): Promise<{ staffUserId?: string }> {
    if (actor.role === Role.STAFF) {
      const binding = await requireStaffBinding(this.prisma, actor);
      if (binding.businessId !== businessId) {
        throw apiError(HttpStatus.FORBIDDEN, 'TENANT_ISOLATION', 'You do not have access to this business.');
      }
      await this.tenancy.assertBusinessAccess(actor, businessId);
      return { staffUserId: actor.sub };
    }
    await this.tenancy.assertBusinessAccess(actor, businessId);
    return {};
  }

  /**
   * Telebirr auto-verification receiver evidence. Requires either a unique
   * explicit match against an active Telebirr receiving account, or a trusted
   * owner device when the business has exactly one active Telebirr account.
   * Ambiguous or conflicting receiver evidence always stays pending.
   */
  private evaluateTelebirrReceiver(input: {
    receiverName?: string | null;
    receiverAccount?: string | null;
    configured: readonly ConfiguredReceivingAccount[];
    deviceTrusted: boolean;
  }): {
    status: ReturnType<typeof evaluateReceiverMatch>['status'];
    conflict: string | null;
    conflictList: string[];
    evidence: 'EXPLICIT_MATCH' | 'TRUSTED_OWNER_DEVICE_SINGLE_ACCOUNT' | null;
  } {
    const match = evaluateReceiverMatch({
      receiverName: input.receiverName,
      receiverAccount: input.receiverAccount,
      configured: input.configured,
    });
    const account = normalizeAccountIdentifier(input.receiverAccount);
    const receiverName = normalizeReceiverName(input.receiverName);
    const matches = input.configured.filter((row) => {
      const nameMatch =
        receiverName != null && normalizeReceiverName(row.receiverName) === receiverName;
      const accountMatch =
        account != null &&
        compareReceivingAccount(account.normalized, row.accountNormalized) === 'MATCHED_HINT';
      return nameMatch || accountMatch;
    });
    const conflictList: string[] = [];
    let evidence: 'EXPLICIT_MATCH' | 'TRUSTED_OWNER_DEVICE_SINGLE_ACCOUNT' | null = null;

    if (input.configured.length === 0) {
      conflictList.push('TELEBIRR_RECEIVER_ACCOUNT_MISSING');
    } else if (match.status === 'MISMATCH') {
      conflictList.push('TELEBIRR_RECEIVER_ACCOUNT_MISMATCH');
    } else if (match.status === 'NOT_CONFIGURED') {
      conflictList.push('TELEBIRR_RECEIVER_ACCOUNT_MISSING');
    } else if (match.status === 'MISSING') {
      if (input.configured.length === 1 && input.deviceTrusted) {
        evidence = 'TRUSTED_OWNER_DEVICE_SINGLE_ACCOUNT';
      } else if (input.configured.length > 1) {
        conflictList.push('TELEBIRR_RECEIVER_ACCOUNT_AMBIGUOUS');
      } else {
        conflictList.push('TELEBIRR_RECEIVER_ACCOUNT_MISSING');
      }
    } else if (match.status === 'MATCHED_HINT') {
      if (input.configured.length === 1 && input.deviceTrusted && matches.length <= 1) {
        evidence = 'TRUSTED_OWNER_DEVICE_SINGLE_ACCOUNT';
      } else if (input.configured.length > 1) {
        conflictList.push('TELEBIRR_RECEIVER_ACCOUNT_AMBIGUOUS');
      } else {
        conflictList.push('TELEBIRR_REQUIRES_MANUAL_REVIEW');
      }
    } else if (matches.length === 1) {
      evidence = 'EXPLICIT_MATCH';
    } else {
      conflictList.push('TELEBIRR_RECEIVER_ACCOUNT_AMBIGUOUS');
    }

    return {
      status: match.status,
      conflict: conflictList[0] ?? null,
      conflictList,
      evidence,
    };
  }

  private validateReceivingAccountInput(input: ReceivingAccountInput): {
    providerId: string;
    receiverName: string;
    account: { normalized: string; last4: string; masked: string };
  } {
    const provider = findPaymentProvider(input.providerId);
    if (!provider) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'UNSUPPORTED_PAYMENT_PROVIDER',
        'This payment provider is not supported yet.',
      );
    }
    const receiverName = input.receiverName.trim();
    if (!receiverName) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'RECEIVER_NAME_REQUIRED', 'Receiver name is required.');
    }
    const account = normalizeAccountIdentifier(input.accountNumber);
    if (!account) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVALID_RECEIVING_ACCOUNT',
        'Enter a valid receiving account number or masked account.',
      );
    }
    return { providerId: provider.id, receiverName, account };
  }

  private toReceivingAccountResponse(row: {
    id: string;
    businessId: string;
    providerId: string;
    receiverName: string;
    accountLast4: string;
    active: boolean;
    createdAt: Date;
    updatedAt: Date;
  }): ReceivingAccountResponse {
    return {
      id: row.id,
      businessId: row.businessId,
      providerId: row.providerId,
      receiverName: row.receiverName,
      accountMasked: `****${row.accountLast4}`,
      active: row.active,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toCandidate(row: PaymentRow): PaymentCandidateResponse {
    return {
      id: row.id,
      businessId: row.businessId,
      providerId: row.providerId,
      providerName: row.providerName,
      transactionRef: row.transactionRef,
      amountEtb: row.amountEtb.toString(),
      transactionAt: row.transactionAt.toISOString(),
      receivedAt: row.receivedAt.toISOString(),
      customerId: row.customerId,
      customerName: row.customerName ?? row.customer?.fullName ?? null,
      status: row.status,
      verificationStatus: row.verificationStatus,
      source: row.source,
      smsMatched: row.source === 'SMS' || row.smsMatchedAt != null,
      scanStatus: this.computeScanStatus(row),
    };
  }

  private async findSimilarPaymentsTx(
    db: DbClient,
    businessId: string,
    amountEtb: string,
    transactionAt: Date,
    excludeId?: string,
    excludeRef?: string | null,
  ): Promise<PaymentCandidateResponse[]> {
    const from = new Date(transactionAt.getTime() - SIMILAR_PAYMENT_WINDOW_MS);
    const to = new Date(transactionAt.getTime() + SIMILAR_PAYMENT_WINDOW_MS);
    const rows = await db.paymentTransaction.findMany({
      where: {
        businessId,
        ...(excludeId ? { id: { not: excludeId } } : {}),
        amountEtb: new Prisma.Decimal(amountEtb),
        transactionAt: { gte: from, lte: to },
        status: {
          in: [
            'PENDING',
            'PENDING_CUSTOMER_MATCH',
            'PENDING_CONFIRMATION',
            'MANUAL_REVIEW',
            'MISMATCHED',
            'VERIFIED',
            'REWARDED',
          ],
        },
        ...(excludeRef
          ? { OR: [{ transactionRef: null }, { transactionRef: { not: excludeRef } }] }
          : {}),
      },
      orderBy: [{ transactionAt: 'desc' }, { createdAt: 'desc' }],
      take: 10,
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });
    return rows.map((row) => this.toCandidate(row));
  }

  private async findSimilarPayments(
    businessId: string,
    row: PaymentRow,
  ): Promise<PaymentCandidateResponse[]> {
    const base = await this.findSimilarPaymentsTx(
      this.prisma,
      businessId,
      row.amountEtb.toString(),
      this.scanEffectivePaymentTime(row),
      row.id,
      row.transactionRef,
    );
    // A held SMS may reference a rewarded scan whose amount or payment time
    // differs (wrong OCR amount/reference, delayed upload). Always include the
    // explicitly recorded conflict ids so the owner can see/link them.
    const conflictIds = this.similarScanIdsFromMetadata(row.metadata).filter(
      (id) => id !== row.id,
    );
    if (conflictIds.length === 0) return base;
    const extraRows = await this.prisma.paymentTransaction.findMany({
      where: { businessId, id: { in: conflictIds } },
      orderBy: [{ transactionAt: 'desc' }, { createdAt: 'desc' }],
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });
    const seen = new Set(base.map((item) => item.id));
    const merged: PaymentCandidateResponse[] = [];
    for (const extra of extraRows) {
      if (seen.has(extra.id)) continue;
      seen.add(extra.id);
      merged.push(this.toCandidate(extra));
    }
    for (const item of base) {
      if (merged.length >= 10) break;
      merged.push(item);
    }
    return merged.slice(0, 10);
  }

  private scanDateIssueFromMetadata(metadata: unknown): string | null {
    const scan = this.objectValue(this.metadataObject(metadata).scan);
    return typeof scan.dateIssue === 'string' ? scan.dateIssue : null;
  }

  /** Bad-date scans fall back to their upload time for hold comparisons. */
  private scanEffectivePaymentTime(row: {
    transactionAt: Date;
    receivedAt: Date;
    metadata: unknown;
  }): Date {
    return this.scanDateIssueFromMetadata(row.metadata) ? row.receivedAt : row.transactionAt;
  }

  /** O/0 and I/1 OCR-confusable references are near-identical, not identical. */
  private isNearIdenticalReference(a: string | null, b: string | null): boolean {
    if (!a || !b) return false;
    const rawA = a.trim().toUpperCase();
    const rawB = b.trim().toUpperCase();
    if (rawA === rawB) return false;
    const canonical = (value: string) => value.replace(/O/g, '0').replace(/I/g, '1');
    return canonical(rawA) === canonical(rawB);
  }

  private matchesSimilarScanHold(
    row: {
      transactionAt: Date;
      receivedAt: Date;
      metadata: unknown;
      amountEtb: Prisma.Decimal;
      transactionRef: string | null;
      customerId: string | null;
      status: string;
      rewardStatus: string;
    },
    input: {
      amountEtb: Prisma.Decimal;
      transactionAt: Date;
      ref: string | null;
      customerId: string | null;
    },
  ): boolean {
    const effectiveTime = this.scanEffectivePaymentTime(row);
    const diff = Math.abs(input.transactionAt.getTime() - effectiveTime.getTime());
    const sameAmount = row.amountEtb.equals(input.amountEtb);
    const sameCustomer =
      input.customerId != null && row.customerId === input.customerId;
    const smsCustomerUnidentified = input.customerId == null;
    const rewarded = row.rewardStatus === 'REWARDED' || row.status === 'REWARDED';

    // a) near-identical reference (O/0, I/1), within 30 days.
    if (
      this.isNearIdenticalReference(input.ref, row.transactionRef) &&
      diff <= SCAN_HOLD_NEAR_REF_WINDOW_MS
    ) {
      return true;
    }
    // b) same amount, within 2 hours, any customer.
    if (sameAmount && diff <= SCAN_HOLD_SAME_AMOUNT_ANY_CUSTOMER_WINDOW_MS) {
      return true;
    }
    // c) same amount, within 30 days, SMS customer is the same or unidentified.
    if (
      sameAmount &&
      diff <= SCAN_HOLD_SAME_AMOUNT_CUSTOMER_WINDOW_MS &&
      (smsCustomerUnidentified || sameCustomer)
    ) {
      return true;
    }
    // d) scan already rewarded, same customer, any amount, within 24 hours.
    if (
      rewarded &&
      sameCustomer &&
      diff <= SCAN_HOLD_REWARDED_SAME_CUSTOMER_WINDOW_MS
    ) {
      return true;
    }
    return false;
  }

  /**
   * Conservative match for an SMS with no reference and a scanned receipt that
   * carries a reference. Requires the same provider/amount, compatible party
   * accounts and at least one exact normalized party-name match. There is no
   * SMS↔scan time limit; masked digits alone never qualify.
   */
  private paymentsLookLikeSameReferenceLessTransfer(
    a: {
      providerId: string;
      amountEtb: Prisma.Decimal;
      payerName: string | null;
      payerAccountMasked: string | null;
      receiverName: string | null;
      receiverAccountMasked: string | null;
      customerId: string | null;
    },
    b: {
      providerId: string;
      amountEtb: Prisma.Decimal;
      payerName: string | null;
      payerAccountMasked: string | null;
      receiverName: string | null;
      receiverAccountMasked: string | null;
      customerId: string | null;
    },
  ): boolean {
    if (a.providerId !== b.providerId) return false;
    if (!a.amountEtb.equals(b.amountEtb)) return false;
    if (a.customerId && b.customerId && a.customerId !== b.customerId) return false;

    const aPayer = normalizeReceiverName(a.payerName);
    const bPayer = normalizeReceiverName(b.payerName);
    if (aPayer && bPayer && aPayer !== bPayer) return false;
    const aReceiver = normalizeReceiverName(a.receiverName);
    const bReceiver = normalizeReceiverName(b.receiverName);
    if (aReceiver && bReceiver && aReceiver !== bReceiver) return false;

    const aPayerAccount = normalizeAccountIdentifier(a.payerAccountMasked);
    const bPayerAccount = normalizeAccountIdentifier(b.payerAccountMasked);
    if (
      aPayerAccount &&
      bPayerAccount &&
      compareReceivingAccount(aPayerAccount.normalized, bPayerAccount.normalized) ===
        'MISMATCH'
    ) {
      return false;
    }
    const aReceiverAccount = normalizeAccountIdentifier(a.receiverAccountMasked);
    const bReceiverAccount = normalizeAccountIdentifier(b.receiverAccountMasked);
    if (
      aReceiverAccount &&
      bReceiverAccount &&
      compareReceivingAccount(aReceiverAccount.normalized, bReceiverAccount.normalized) ===
        'MISMATCH'
    ) {
      return false;
    }

    const payerMatches = Boolean(aPayer && bPayer && aPayer === bPayer);
    const receiverMatches = Boolean(aReceiver && bReceiver && aReceiver === bReceiver);
    return payerMatches || receiverMatches;
  }

  private async findReferenceLessSmsScanMatch(
    db: DbClient,
    businessId: string,
    providerId: string,
    input: IngestPaymentInput,
    amountEtb: string,
  ): Promise<PaymentRowWithScanner | null> {
    const scans = await db.paymentTransaction.findMany({
      where: {
        businessId,
        providerId: { in: providerFamilyIds(providerId) },
        amountEtb: new Prisma.Decimal(amountEtb),
        source: { in: ['SCAN', 'MANUAL'] },
        smsMatchedAt: null,
        transactionRef: { not: null },
        status: 'PENDING',
        verificationStatus: 'UNVERIFIED',
        rewardStatus: 'NOT_PROCESSED',
      },
      include: {
        customer: { select: { id: true, fullName: true, phone: true } },
        scannedBy: { select: { id: true, fullName: true, phone: true } },
      },
    });
    const smsComparable = {
      providerId,
      amountEtb: new Prisma.Decimal(amountEtb),
      payerName: input.customerName?.trim() || null,
      payerAccountMasked: normalizePayerAccountMasked(input.payerAccountMasked),
      receiverName: input.receiverName?.trim() || null,
      receiverAccountMasked: normalizeAccountIdentifier(input.receiverAccount)?.masked ?? null,
      customerId: null,
    };
    const matching = scans.filter(
      (scan) =>
        this.scanConflicts(scan).length === 0 &&
        this.paymentsLookLikeSameReferenceLessTransfer(
          {
            providerId: scan.providerId,
            amountEtb: scan.amountEtb,
            payerName: scan.customerName,
            payerAccountMasked: scan.payerAccountMasked,
            receiverName: scan.receiverName,
            receiverAccountMasked: scan.receiverAccountMasked,
            customerId: scan.customerId,
          },
          smsComparable,
        ),
    );
    return matching.length === 1 ? matching[0] : null;
  }

  private async findReferenceLessSmsMatchForScan(
    tx: Prisma.TransactionClient,
    ctx: ScanContext,
  ): Promise<PaymentRowWithScanner | null> {
    if (!ctx.ref || ctx.conflicts.length > 0) return null;
    const rows = await tx.paymentTransaction.findMany({
      where: {
        businessId: ctx.businessId,
        providerId: { in: providerFamilyIds(ctx.providerId) },
        amountEtb: new Prisma.Decimal(ctx.amountEtb),
        source: 'SMS',
        transactionRef: null,
        scannedAt: null,
        status: {
          in: [
            'PENDING',
            'PENDING_CUSTOMER_MATCH',
            'PENDING_CONFIRMATION',
            'MANUAL_REVIEW',
            'MISMATCHED',
            'VERIFIED',
          ],
        },
        rewardStatus: 'NOT_PROCESSED',
      },
      include: {
        customer: { select: { id: true, fullName: true, phone: true } },
        scannedBy: { select: { id: true, fullName: true, phone: true } },
      },
    });
    const scanComparable = {
      providerId: ctx.providerId,
      amountEtb: new Prisma.Decimal(ctx.amountEtb),
      payerName: ctx.payerName,
      payerAccountMasked: ctx.payerAccountMasked,
      receiverName: ctx.receiverName,
      receiverAccountMasked: ctx.receiverAccountMasked,
      customerId: ctx.selectedCustomerId,
    };
    const matching = rows.filter((row) => {
      if (this.metadataObject(row.metadata).transactionTimeUnknown === true) return false;
      return this.paymentsLookLikeSameReferenceLessTransfer(
        {
          providerId: row.providerId,
          amountEtb: row.amountEtb,
          payerName: row.customerName,
          payerAccountMasked: row.payerAccountMasked,
          receiverName: row.receiverName,
          receiverAccountMasked: row.receiverAccountMasked,
          customerId: row.customerId,
        },
        scanComparable,
      );
    });
    return matching.length === 1 ? matching[0] : null;
  }

  private async findSimilarPendingScans(
    db: DbClient,
    businessId: string,
    amountEtb: string,
    transactionAt: Date,
    ref: string | null,
    customerId: string | null,
  ): Promise<PaymentRow[]> {
    const smsAmount = new Prisma.Decimal(amountEtb);
    const from = new Date(transactionAt.getTime() - SCAN_HOLD_MAX_WINDOW_MS);
    const to = new Date(transactionAt.getTime() + SCAN_HOLD_MAX_WINDOW_MS);
    const candidates = await db.paymentTransaction.findMany({
      where: {
        businessId,
        source: { in: ['SCAN', 'MANUAL'] },
        // Only SCAN/MANUAL records with no trusted SMS match are candidates.
        smsMatchedAt: null,
        status: {
          in: [
            'PENDING',
            'PENDING_CUSTOMER_MATCH',
            'PENDING_CONFIRMATION',
            'MANUAL_REVIEW',
            'MISMATCHED',
            'VERIFIED',
            'REWARDED',
          ],
        },
        OR: [
          { transactionAt: { gte: from, lte: to } },
          // Include bad-date scans whose effective upload time is in range.
          { receivedAt: { gte: from, lte: to } },
        ],
      },
      orderBy: [{ transactionAt: 'desc' }, { createdAt: 'desc' }],
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });
    return candidates.filter((row) =>
      this.matchesSimilarScanHold(row, {
        amountEtb: smsAmount,
        transactionAt,
        ref,
        customerId,
      }),
    );
  }

  private requiresManualApprovalConfirmation(payment: {
    source: string;
    smsMatchedAt: Date | null;
  }): boolean {
    return payment.source !== 'SMS' && payment.smsMatchedAt == null;
  }

  private async findPriorRewardedPayments(
    businessId: string,
    customerId: string,
    excludePaymentId: string,
    transactionAt: Date,
  ): Promise<PaymentCandidateResponse[]> {
    const from = new Date(transactionAt.getTime() - PRIOR_REWARDED_WINDOW_MS);
    const to = new Date(transactionAt.getTime() + PRIOR_REWARDED_WINDOW_MS);
    const rows = await this.prisma.paymentTransaction.findMany({
      where: {
        businessId,
        customerId,
        id: { not: excludePaymentId },
        status: 'REWARDED',
        rewardStatus: 'REWARDED',
        transactionAt: { gte: from, lte: to },
      },
      orderBy: [{ transactionAt: 'desc' }, { createdAt: 'desc' }],
      take: 10,
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });
    return rows.map((row) => this.toCandidate(row));
  }

  private async findPriorRewardedPaymentsForPayment(
    businessId: string,
    payment: PaymentRow,
  ): Promise<PaymentCandidateResponse[]> {
    if (!this.requiresManualApprovalConfirmation(payment) || !payment.customerId) {
      return [];
    }
    if (['IGNORED', 'REVERSED', 'DUPLICATE', 'FAILED'].includes(payment.status)) {
      return [];
    }
    return this.findPriorRewardedPayments(
      businessId,
      payment.customerId,
      payment.id,
      payment.transactionAt,
    );
  }

  private similarScanIdsFromMetadata(metadata: unknown): string[] {
    const meta = this.metadataObject(metadata);
    const raw = meta.similarScanIds;
    return Array.isArray(raw)
      ? raw.filter((id): id is string => typeof id === 'string')
      : [];
  }

  private hasSimilarScanHold(payment: { failureReason?: string | null; metadata?: unknown }): boolean {
    if (payment.failureReason === 'SIMILAR_SCAN_PAYMENT_FOUND') return true;
    const meta = this.metadataObject(payment.metadata);
    const reasons = meta.reviewReasons;
    return Array.isArray(reasons) && reasons.includes('SIMILAR_SCAN_PAYMENT_FOUND');
  }

  private removeReviewReason(
    metadata: PaymentMetadata,
    reason: string,
  ): { metadata: PaymentMetadata; remaining: string[] } {
    const raw = metadata.reviewReasons;
    const existing = Array.isArray(raw)
      ? raw.filter((item): item is string => typeof item === 'string')
      : [];
    const remaining = existing.filter((item) => item !== reason);
    const next: PaymentMetadata = { ...metadata };
    if (remaining.length > 0) {
      next.reviewReasons = remaining;
    } else {
      delete next.reviewReasons;
    }
    return { metadata: next, remaining };
  }

  private async findStaffEarnForPayment(
    db: DbClient,
    businessId: string,
    customerId: string,
    amountEtb: string,
    transactionAt: Date,
  ): Promise<{ id: string } | null> {
    const from = new Date(transactionAt.getTime() - DOUBLE_EARN_WINDOW_MS);
    const to = new Date(transactionAt.getTime() + DOUBLE_EARN_WINDOW_MS);
    return db.transaction.findFirst({
      where: {
        businessId,
        customerId,
        type: 'EARN',
        staffId: { not: null },
        referenceId: null,
        amountEtb: new Prisma.Decimal(amountEtb),
        createdAt: { gte: from, lte: to },
      },
      select: { id: true },
    });
  }

  private async scanPaymentInTx(
    tx: Prisma.TransactionClient,
    ctx: ScanContext,
  ): Promise<ScanPaymentResponse> {
    const include = {
      customer: { select: { id: true, fullName: true, phone: true } },
      scannedBy: { select: { id: true, fullName: true, phone: true } },
    } as const;
    const now = new Date();
    let existing = ctx.ref
      ? await tx.paymentTransaction.findFirst({
          where: {
            businessId: ctx.businessId,
            providerId: { in: providerFamilyIds(ctx.providerId) },
            transactionRef: ctx.ref,
            status: { not: 'DUPLICATE' },
          },
          include,
        })
      : null;
    if (!existing) {
      existing = await tx.paymentTransaction.findUnique({
        where: {
          businessId_idempotencyKey: {
            businessId: ctx.businessId,
            idempotencyKey: ctx.idempotencyKey,
          },
        },
        include,
      });
    }
    if (!existing) {
      // SMS-first reconciliation for a reference-less SMS: attach this scan to
      // the single matching unrewarded SMS instead of creating a second row.
      existing = await this.findReferenceLessSmsMatchForScan(tx, ctx);
    }

    if (existing) {
      const existingMeta = this.metadataObject(existing.metadata);
      const existingScan = this.objectValue(existingMeta.scan);
      const baseConflicts = this.scanConflicts(existing);
      if (
        existing.status === 'IGNORED' ||
        existing.status === 'REVERSED' ||
        existing.rewardStatus === 'REVERSED' ||
        existing.verificationStatus === 'REJECTED' ||
        existing.status === 'DUPLICATE' ||
        existing.status === 'FAILED'
      ) {
        const reason =
          existing.status === 'IGNORED'
            ? 'PAYMENT_IGNORED'
            : existing.status === 'REVERSED' || existing.rewardStatus === 'REVERSED'
              ? 'PAYMENT_REVERSED'
              : existing.status === 'DUPLICATE'
                ? 'PAYMENT_DUPLICATE'
                : 'PAYMENT_REJECTED';
        await tx.auditLog.create({
          data: auditData({
            actorId: ctx.actor.sub,
            action: 'payment.scanned',
            entity: 'payment',
            entityId: existing.id,
            metadata: {
              businessId: ctx.businessId,
              providerId: ctx.providerId,
              source: ctx.source,
              captureType: ctx.captureType,
              rejected: true,
              reason,
            },
          }),
        });
        await tx.auditLog.create({
          data: auditData({
            actorId: ctx.actor.sub,
            action: 'payment.scan_conflict',
            entity: 'payment',
            entityId: existing.id,
            metadata: {
              businessId: ctx.businessId,
              providerId: ctx.providerId,
              conflicts: [reason],
              existingStatus: existing.status,
            },
          }),
        });
        return {
          payment: this.toResponse(existing),
          scanStatus: 'REJECTED',
          duplicate: true,
          candidates: [],
          conflicts: [reason],
        };
      }

      if (
        existing.idempotencyKey === ctx.idempotencyKey &&
        existing.scannedById === ctx.actor.sub &&
        existing.source === ctx.source &&
        new Prisma.Decimal(existing.amountEtb).equals(ctx.amountEtb) &&
        (existing.receiverName ?? null) === ctx.receiverName &&
        (existing.receiverAccountMasked ?? null) === ctx.receiverAccountMasked &&
        (existing.customerId ?? null) === ctx.selectedCustomerId &&
        (existing.transactionRef ?? null) === ctx.ref
      ) {
        return {
          payment: this.toResponse(existing),
          scanStatus:
            existing.status === 'REWARDED' || existing.rewardStatus === 'REWARDED'
              ? 'ALREADY_REWARDED'
              : this.computeScanStatus(existing, baseConflicts),
          duplicate: true,
          candidates: ctx.ref
            ? []
            : await this.findSimilarPaymentsTx(
                tx,
                ctx.businessId,
                ctx.amountEtb,
                ctx.transactionAt,
                existing.id,
              ),
          conflicts: baseConflicts,
        };
      }

      const smsAlready = existing.source === 'SMS' || existing.smsMatchedAt != null;
      const conflicts = new Set<string>(baseConflicts);
      if (!new Prisma.Decimal(existing.amountEtb).equals(ctx.amountEtb)) {
        conflicts.add('AMOUNT_MISMATCH');
      }
      if (ctx.selectedCustomerId && existing.customerId && ctx.selectedCustomerId !== existing.customerId) {
        conflicts.add('CUSTOMER_MISMATCH');
      }
      for (const code of ctx.conflicts) {
        if (code.startsWith('RECEIVER_ACCOUNT_')) conflicts.add(code);
      }
      const conflictList = [...conflicts];
      const willBeRewarded = existing.status === 'REWARDED' || existing.rewardStatus === 'REWARDED';
      const customerPayerEvidence = ctx.evidenceRole === 'CUSTOMER_PAYER_EVIDENCE';
      const update: Prisma.PaymentTransactionUpdateInput = {
        scannedBy: { connect: { id: ctx.actor.sub } },
        scannedAt: now,
        ...(existing.transactionRef == null && ctx.ref ? { transactionRef: ctx.ref } : {}),
        receiverName: ctx.receiverName ?? existing.receiverName,
        receiverAccountMasked: ctx.receiverAccountMasked ?? existing.receiverAccountMasked,
        metadata: {
          ...existingMeta,
          ...(ctx.receiptUrl && !existingMeta.receiptUrl ? { receiptUrl: ctx.receiptUrl } : {}),
          ...(ctx.evidenceRole ? { evidenceRole: ctx.evidenceRole } : {}),
          ...(customerPayerEvidence
            ? { dualEvidence: { customerPayerEvidence: true } }
            : {}),
          scan: {
            ...existingScan,
            captureType: ctx.captureType,
            receiverMatchStatus: ctx.receiverMatchStatus,
            dateIssue: ctx.scanDateIssue ?? existingScan.dateIssue ?? null,
            ...(ctx.ref ? { scannedReference: ctx.ref } : {}),
            ...(ctx.inputSource ? { inputSource: ctx.inputSource } : {}),
            ...(ctx.evidenceRole ? { evidenceRole: ctx.evidenceRole } : {}),
            ...(customerPayerEvidence
              ? { classification: 'OUTGOING_PAYMENT', direction: 'OUTGOING' }
              : {}),
            conflicts: conflictList,
            scannedAmountEtb: existingScan.scannedAmountEtb ?? ctx.amountEtb,
            referenceProvided: Boolean(ctx.ref),
          },
        } as Prisma.InputJsonValue,
      };
      if (!smsAlready) {
        if (!existing.customerId && ctx.selectedCustomerId) {
          update.customer = { connect: { id: ctx.selectedCustomerId } };
          update.matchStatus = 'MANUAL';
        }
        if (!willBeRewarded) {
          update.status = customerPayerEvidence
            ? conflictList.length > 0
              ? 'MANUAL_REVIEW'
              : 'PENDING_CONFIRMATION'
            : conflictList.length > 0
              ? 'PENDING'
              : existing.status;
          update.failureReason = conflictList[0] ?? existing.failureReason;
        }
      } else {
        if (!existing.customerId && ctx.selectedCustomerId && !willBeRewarded) {
          update.customer = { connect: { id: ctx.selectedCustomerId } };
          update.matchStatus = 'MANUAL';
          if (existing.verificationStatus === 'VERIFIED') update.status = 'VERIFIED';
        }
        if (!willBeRewarded) {
          if (conflictList.length > 0) {
            update.status = 'PENDING';
            update.failureReason = conflictList[0];
          } else if (existing.failureReason && existing.failureReason.startsWith('RECEIVER_ACCOUNT_')) {
            update.failureReason = null;
            if (existing.verificationStatus === 'VERIFIED' && existing.customerId) {
              update.status = 'VERIFIED';
            }
          }
        }
      }
      const updated = await tx.paymentTransaction.update({
        where: { id: existing.id },
        data: update,
        include,
      });
      await tx.auditLog.create({
        data: auditData({
          actorId: ctx.actor.sub,
          action: 'payment.scanned',
          entity: 'payment',
          entityId: existing.id,
          metadata: {
            businessId: ctx.businessId,
            providerId: ctx.providerId,
            source: ctx.source,
            captureType: ctx.captureType,
            linkedToExisting: true,
            conflicts: conflictList,
          },
        }),
      });
      if (conflictList.length > 0) {
        await tx.auditLog.create({
          data: auditData({
            actorId: ctx.actor.sub,
            action: 'payment.scan_conflict',
            entity: 'payment',
            entityId: existing.id,
            metadata: {
              businessId: ctx.businessId,
              providerId: ctx.providerId,
              conflicts: conflictList,
              existingStatus: updated.status,
            },
          }),
        });
      } else {
        await tx.auditLog.create({
          data: auditData({
            actorId: ctx.actor.sub,
            action: 'payment.scan_linked',
            entity: 'payment',
            entityId: existing.id,
            metadata: {
              businessId: ctx.businessId,
              providerId: ctx.providerId,
              source: ctx.source,
              linkedToSms: smsAlready,
            },
          }),
        });
      }
      const scanStatus =
        conflictList.length > 0 && willBeRewarded
          ? 'NEEDS_OWNER_REVIEW'
          : this.computeScanStatus(updated, conflictList, { alreadyRewarded: willBeRewarded });
      return {
        payment: this.toResponse(updated),
        scanStatus,
        duplicate: true,
        candidates: ctx.ref
          ? []
          : await this.findSimilarPaymentsTx(
              tx,
              ctx.businessId,
              ctx.amountEtb,
              ctx.transactionAt,
              updated.id,
            ),
        conflicts: conflictList,
      };
    }

    const customerPayerEvidence = ctx.evidenceRole === 'CUSTOMER_PAYER_EVIDENCE';
    const metadata = {
      parserVersion: null,
      ...(ctx.receiptUrl ? { receiptUrl: ctx.receiptUrl } : {}),
      ...(ctx.evidenceRole ? { evidenceRole: ctx.evidenceRole } : {}),
      ...(customerPayerEvidence ? { dualEvidence: { customerPayerEvidence: true } } : {}),
      scan: {
        captureType: ctx.captureType,
        receiverMatchStatus: ctx.receiverMatchStatus,
        dateIssue: ctx.scanDateIssue,
        ...(ctx.inputSource ? { inputSource: ctx.inputSource } : {}),
        ...(ctx.evidenceRole ? { evidenceRole: ctx.evidenceRole } : {}),
        ...(customerPayerEvidence ? { classification: 'OUTGOING_PAYMENT', direction: 'OUTGOING' } : {}),
        conflicts: ctx.conflicts,
        scannedAmountEtb: ctx.amountEtb,
        referenceProvided: Boolean(ctx.ref),
      },
    };
    const created = await tx.paymentTransaction.create({
      data: {
        businessId: ctx.businessId,
        providerId: ctx.providerId,
        providerName: ctx.providerName,
        senderId: ctx.source,
        transactionRef: ctx.ref,
        amountEtb: new Prisma.Decimal(ctx.amountEtb),
        transactionAt: ctx.transactionAt,
        receivedAt: now,
        customerPhone: ctx.payerPhone,
        customerName: ctx.payerName,
        payerAccountMasked: ctx.payerAccountMasked,
        receiverName: ctx.receiverName,
        receiverAccountMasked: ctx.receiverAccountMasked,
        source: ctx.source,
        scannedById: ctx.actor.sub,
        scannedAt: now,
        status: customerPayerEvidence
          ? ctx.conflicts.length > 0
            ? 'MANUAL_REVIEW'
            : 'PENDING_CONFIRMATION'
          : 'PENDING',
        verificationStatus: 'UNVERIFIED',
        matchStatus: ctx.selectedCustomerId ? 'MANUAL' : 'UNMATCHED',
        rewardStatus: 'NOT_PROCESSED',
        customerId: ctx.selectedCustomerId,
        idempotencyKey: ctx.idempotencyKey,
        createdById: ctx.actor.sub,
        failureReason: ctx.conflicts[0] ?? null,
        metadata: metadata as Prisma.InputJsonValue,
      },
      include: {
        customer: { select: { id: true, fullName: true, phone: true } },
        scannedBy: { select: { id: true, fullName: true, phone: true } },
      },
    });
    await this.auditScanTx(tx, ctx.actor, ctx.businessId, created.id, 'payment.scanned', {
      providerId: ctx.providerId,
      source: ctx.source,
      captureType: ctx.captureType,
      hasReference: Boolean(ctx.ref),
      receiverMatchStatus: ctx.receiverMatchStatus,
    });
    if (ctx.conflicts.length > 0) {
      await this.auditScanTx(tx, ctx.actor, ctx.businessId, created.id, 'payment.scan_conflict', {
        providerId: ctx.providerId,
        conflicts: ctx.conflicts,
      });
    }
    const candidates = ctx.ref
      ? []
      : await this.findSimilarPaymentsTx(
          tx,
          ctx.businessId,
          ctx.amountEtb,
          ctx.transactionAt,
          created.id,
        );
    return {
      payment: this.toResponse(created),
      scanStatus: this.computeScanStatus(created, ctx.conflicts),
      duplicate: false,
      candidates,
      conflicts: ctx.conflicts,
    };
  }

  private auditScanTx(
    tx: Prisma.TransactionClient,
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    action: string,
    metadata: Record<string, unknown>,
  ) {
    return tx.auditLog.create({
      data: auditData({
        actorId: actor.sub,
        action,
        entity: 'payment',
        entityId: paymentId,
        metadata: { businessId, ...metadata },
      }),
    });
  }

  private async reconcileScannedWithSms(
    actor: AuthUser,
    businessId: string,
    existing: PaymentRow,
    input: IngestPaymentInput,
    decision: Awaited<ReturnType<typeof verifyPaymentPayload>>,
    amountEtb: string,
    ref: string | null,
    phone: string | null,
    transactionAt: Date,
    receivedAt: Date,
    receipt: ReceiptAssessment,
    autoEvidence: ReconcileAutoEvidence,
  ): Promise<PaymentIngestResponse> {
    if ('error' in decision) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, decision.error, 'Invalid payment payload.');
    }
    for (let attempt = 1; ; attempt++) {
      try {
        const result = await this.prisma.$transaction(
          (tx) =>
            this.reconcileScannedWithSmsInTx(
              tx,
              actor,
              businessId,
              existing.id,
              input,
              decision,
              amountEtb,
              ref,
              phone,
              transactionAt,
              receivedAt,
              receipt,
              autoEvidence,
            ),
          SERIALIZABLE,
        );
        let fresh = result.payment;
        let rewardCoins: number | null = null;
        let rewardError: string | null = null;
        if (
          !result.duplicate &&
          result.payment.matchStatus === 'LEARNED_NAME' &&
          result.payment.customerId
        ) {
          await this.learnPayerAlias(
            actor,
            businessId,
            result.payment,
            result.payment.customerId,
          );
        }
        const auto = await this.autoIdentifyAndReward(actor, businessId, result.payment.id);
        if (auto.outcome) {
          rewardCoins = auto.outcome.coinsAwarded;
          rewardError = auto.error;
        }
        fresh = await this.findPayment(businessId, result.payment.id);
        if (!auto.outcome && result.duplicate && fresh.rewardStatus === 'REWARDED') {
          rewardCoins = fresh.coinsAwarded;
        }
        if (auto.error) rewardError = auto.error;
        const extras = await this.loadWalletExtras(businessId, [fresh]);
        return {
          payment: this.toResponse(fresh, extras.get(fresh.customerId ?? '')),
          duplicate: result.duplicate,
          rewardCoins,
          rewardError,
        };
      } catch (error) {
        if (isSerializationFailure(error) && attempt < MAX_SERIALIZABLE_ATTEMPTS) continue;
        throw error;
      }
    }
  }

  private async reconcileScannedWithSmsInTx(
    tx: Prisma.TransactionClient,
    actor: AuthUser,
    businessId: string,
    paymentId: string,
    input: IngestPaymentInput,
    decision: Exclude<Awaited<ReturnType<typeof verifyPaymentPayload>>, { error: string }>,
    amountEtb: string,
    ref: string | null,
    phone: string | null,
    transactionAt: Date,
    receivedAt: Date,
    receipt: ReceiptAssessment,
    autoEvidence: ReconcileAutoEvidence = {
      providerId: null,
      eligible: false,
      deviceTrusted: false,
    },
  ): Promise<{ payment: PaymentRow; shouldAutoProcess: boolean; duplicate: boolean }> {
    const scan = await tx.paymentTransaction.findFirst({
      where: { id: paymentId, businessId },
      include: {
        customer: { select: { id: true, fullName: true, phone: true } },
        scannedBy: { select: { id: true, fullName: true, phone: true } },
      },
    });
    if (!scan) {
      throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'Payment not found.');
    }
    if (
      scan.status === 'IGNORED' ||
      scan.status === 'REVERSED' ||
      scan.rewardStatus === 'REVERSED' ||
      scan.verificationStatus === 'REJECTED' ||
      scan.status === 'DUPLICATE' ||
      scan.status === 'FAILED'
    ) {
      return { payment: scan, shouldAutoProcess: false, duplicate: true };
    }
    if (scan.smsMatchedAt != null) {
      return { payment: scan, shouldAutoProcess: false, duplicate: true };
    }
    if (scan.rewardStatus === 'REWARDED' || scan.status === 'REWARDED') {
      // The photo/receipt flow already rewarded this payment. Attach the later
      // owner SMS to the same record for audit/evidence, preserving the single
      // reward and all ledger/status fields.
      const rewardMeta = this.metadataObject(scan.metadata);
      const smsReceiptUrl = normalizeReceiptUrl(input.receiptUrl);
      const matchedAt = new Date();
      const linked = await tx.paymentTransaction.update({
        where: { id: scan.id },
        data: {
          senderId: input.senderId.trim(),
          rawSms: input.rawSms ?? scan.rawSms,
          customerPhone: scan.customerPhone ?? phone ?? input.customerPhone?.trim() ?? null,
          customerName: input.customerName?.trim() || scan.customerName,
          payerAccountMasked:
            scan.payerAccountMasked ?? normalizePayerAccountMasked(input.payerAccountMasked),
          receiverName: scan.receiverName ?? input.receiverName?.trim() ?? null,
          receiverAccountMasked:
            scan.receiverAccountMasked ??
            normalizeAccountIdentifier(input.receiverAccount)?.masked ??
            null,
          smsMatchedAt: matchedAt,
          metadata: {
            ...rewardMeta,
            ...(smsReceiptUrl ? { receiptUrl: smsReceiptUrl } : {}),
            ...(input.classification ? { classification: input.classification } : {}),
            ...(input.parserTemplate?.trim()
              ? { parserTemplate: input.parserTemplate.trim() }
              : {}),
            ...(typeof input.parserConfidence === 'number'
              ? { parserConfidence: input.parserConfidence }
              : {}),
            ...(input.parserReason?.trim() ? { parserReason: input.parserReason.trim() } : {}),
            ...(input.currency?.trim()
              ? { currency: input.currency.trim().toUpperCase() }
              : {}),
            smsMatch: {
              matchedAt: matchedAt.toISOString(),
              senderId: input.senderId.trim(),
              transactionRef: ref,
              amountEtb,
              linkedToRewardedPayment: true,
              rewardPreserved: true,
              conflicts: [],
            },
          } as Prisma.InputJsonValue,
        },
        include: {
          customer: { select: { id: true, fullName: true, phone: true } },
          scannedBy: { select: { id: true, fullName: true, phone: true } },
        },
      });
      await this.auditScanTx(tx, actor, businessId, linked.id, 'payment.scan_linked', {
        providerId: linked.providerId,
        source: linked.source,
        smsMatched: true,
        linkedToRewardedScan: true,
        noRewardAwarded: true,
      });
      return { payment: linked, shouldAutoProcess: false, duplicate: true };
    }

    const meta = this.metadataObject(scan.metadata);
    const scanMeta = this.objectValue(meta.scan);
    const smsReceiptUrl = normalizeReceiptUrl(input.receiptUrl);
    const conflicts = new Set<string>(this.scanConflicts(scan));
    const isEbirrScan = scan.providerId === 'ebirr';
    const isTelebirrScan = scan.providerId === 'telebirr';
    const customerEvidenceRows = await tx.paymentEvidence.count({
      where: { paymentId: scan.id, businessId, evidenceRole: 'CUSTOMER_PAYER_EVIDENCE' },
    });
    const hasCustomerPayerEvidence =
      scanMeta.evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' ||
      meta.evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' ||
      customerEvidenceRows > 0;
    const ebirrAutoEvidence = autoEvidence.providerId === 'ebirr' && autoEvidence.eligible;
    const telebirrDeviceTrusted =
      autoEvidence.providerId === 'telebirr' && autoEvidence.deviceTrusted;
    const telebirrAutoEvidence =
      autoEvidence.providerId === 'telebirr' && autoEvidence.eligible;
    if (scan.providerId !== input.providerId.trim().toLowerCase()) {
      conflicts.add('PROVIDER_MISMATCH');
    }
    if (scan.transactionRef && ref && scan.transactionRef !== ref) {
      conflicts.add('REFERENCE_MISMATCH');
    }
    if (!new Prisma.Decimal(scan.amountEtb).equals(amountEtb)) {
      conflicts.add(isTelebirrScan ? 'TELEBIRR_AMOUNT_MISMATCH' : 'AMOUNT_MISMATCH');
    }
    if (hasCustomerPayerEvidence) {
      const scanPhone = scan.customerPhone ? normalizeCustomerPhone(scan.customerPhone) : null;
      const smsPhone = phone ?? normalizeCustomerPhone(input.customerPhone);
      if (scanPhone && smsPhone && scanPhone !== smsPhone) {
        conflicts.add('CUSTOMER_MISMATCH');
      }
      const scanName = normalizeReceiverName(scan.customerName);
      const smsName = normalizeReceiverName(input.customerName);
      if (scanName && smsName && scanName !== smsName) {
        conflicts.add('CUSTOMER_MISMATCH');
      }
    }
    const transactionTimeUnknown = input.transactionTimeUnknown === true;
    const transactionDate = input.transactionDate?.trim() || null;
    if (transactionTimeUnknown && transactionDate) {
      if (formatAddisDate(scan.transactionAt) !== transactionDate) {
        conflicts.add('SCAN_DATE_MISMATCH');
      }
      conflicts.add('TIME_UNKNOWN_OWNER_REVIEW');
    }
    // SMS↔scan confirmation is time-unlimited; only provider, amount,
    // reference, receiver, customer and payment-date validity decide conflicts.
    const receiverStatus =
      typeof scanMeta.receiverMatchStatus === 'string'
        ? scanMeta.receiverMatchStatus
        : 'MISSING_ACCOUNT';
    if (receiverStatus !== 'MATCHED_HINT') {
      if (receiverStatus === 'MISMATCH') {
        conflicts.add(
          isTelebirrScan ? 'TELEBIRR_RECEIVER_ACCOUNT_MISMATCH' : 'RECEIVER_ACCOUNT_MISMATCH',
        );
      } else if (receiverStatus === 'NOT_CONFIGURED') {
        conflicts.add(
          isTelebirrScan
            ? 'TELEBIRR_RECEIVER_ACCOUNT_MISSING'
            : 'RECEIVER_ACCOUNT_NOT_CONFIGURED',
        );
      } else {
        conflicts.add(
          isTelebirrScan ? 'TELEBIRR_RECEIVER_ACCOUNT_MISSING' : 'RECEIVER_ACCOUNT_MISSING',
        );
      }
    }

    const configuredAccounts = await tx.paymentReceivingAccount.findMany({
      where: { businessId, providerId: scan.providerId, active: true },
      select: { receiverName: true, accountNormalized: true },
    });
    const smsReceiver = evaluateReceiverMatch({
      receiverName: input.receiverName,
      receiverAccount: input.receiverAccount,
      configured: configuredAccounts,
    });
    const telebirrReceiverEval = isTelebirrScan
      ? this.evaluateTelebirrReceiver({
          receiverName: input.receiverName,
          receiverAccount: input.receiverAccount,
          configured: configuredAccounts,
          deviceTrusted: telebirrDeviceTrusted,
        })
      : null;
    if (isTelebirrScan) {
      if (!telebirrDeviceTrusted) conflicts.add('TELEBIRR_DEVICE_NOT_TRUSTED');
      for (const code of telebirrReceiverEval?.conflictList ?? []) conflicts.add(code);
    } else if (smsReceiver.status === 'MISSING') {
      // A trusted owner device plus the single registered EBirr receiving
      // account establishes receiver/device evidence for the EBirr auto path,
      // exactly as in normal SMS ingestion. Any explicit mismatch still blocks.
      if (!ebirrAutoEvidence) conflicts.add('RECEIVER_NOT_IDENTIFIED');
    } else if (ebirrAutoEvidence && smsReceiver.status === 'MATCHED_HINT') {
      // Masked receiver hint matches; trusted device + single account completes evidence.
    } else {
      for (const code of smsReceiver.conflicts) conflicts.add(code);
    }

    const normalizedSender = normalizeReceiverName(input.senderName);
    const businessNames = new Set(
      [
        normalizeReceiverName(input.receiverName),
        ...configuredAccounts.map((row) => normalizeReceiverName(row.receiverName)),
      ].filter((name): name is string => name != null),
    );
    if (normalizedSender != null && businessNames.has(normalizedSender)) {
      conflicts.add('BUSINESS_NAME_PAYER_NOT_CUSTOMER');
    }

    const scanReceiverName = normalizeReceiverName(scan.receiverName);
    const smsReceiverName = normalizeReceiverName(input.receiverName);
    if (scanReceiverName && smsReceiverName && scanReceiverName !== smsReceiverName) {
      conflicts.add(
        isTelebirrScan ? 'TELEBIRR_RECEIVER_ACCOUNT_MISMATCH' : 'RECEIVER_NAME_MISMATCH',
      );
    }
    const scanReceiverAccount = normalizeAccountIdentifier(scan.receiverAccountMasked);
    const smsReceiverAccount = normalizeAccountIdentifier(input.receiverAccount);
    if (
      scanReceiverAccount &&
      smsReceiverAccount &&
      compareReceivingAccount(scanReceiverAccount.normalized, smsReceiverAccount.normalized) ===
        'MISMATCH'
    ) {
      conflicts.add(
        isTelebirrScan ? 'TELEBIRR_RECEIVER_ACCOUNT_MISMATCH' : 'RECEIVER_ACCOUNT_MISMATCH',
      );
    }
    for (const code of receipt.conflicts) {
      if (
        ebirrAutoEvidence &&
        [
          'RECEIPT_HOST_NOT_ALLOWED',
          'RECEIPT_SOURCE_DISABLED',
          'RECEIPT_PAGE_PARSER_NOT_CONFIGURED',
        ].includes(code)
      ) {
        continue;
      }
      conflicts.add(code);
    }
    const legacyPayload = input.direction == null || input.statusHint == null;
    if (legacyPayload) conflicts.add('LEGACY_PAYLOAD_OWNER_REVIEW');
    if (isEbirrScan && input.parserReason?.trim() === 'MISSING_DATE') {
      conflicts.add('MISSING_DATE');
    }
    if (
      isEbirrScan &&
      typeof input.parserConfidence === 'number' &&
      input.parserConfidence < EBIRR_MIN_AUTO_VERIFY_CONFIDENCE
    ) {
      conflicts.add('LOW_PARSER_CONFIDENCE');
    }
    if (isTelebirrScan) {
      if (input.parserReason?.trim() === 'MISSING_DATE') {
        conflicts.add('TELEBIRR_MISSING_DATE');
      }
      if (
        input.parserReason?.trim() === 'UNKNOWN_TEMPLATE' ||
        input.parserTemplate?.trim() === 'telebirr-unknown-v1'
      ) {
        conflicts.add('TELEBIRR_UNKNOWN_SMS_TEMPLATE');
      }
      if (
        typeof input.parserConfidence === 'number' &&
        input.parserConfidence < TELEBIRR_MIN_AUTO_VERIFY_CONFIDENCE
      ) {
        conflicts.add('TELEBIRR_LOW_PARSER_CONFIDENCE');
      }
      if (!ref) conflicts.add('TELEBIRR_MISSING_TRANSACTION_REFERENCE');
    }

    let smsCustomerId: string | null = null;
    let smsMatchStatus: 'MATCHED' | 'LEARNED_NAME' = 'MATCHED';
    if (phone) {
      const customer = await tx.user.findUnique({
        where: { phone },
        select: { id: true, role: true, status: true },
      });
      if (customer && customer.role === Role.CLIENT && customer.status === 'ACTIVE') {
        const wallet = await tx.coinWallet.findUnique({
          where: { customerId_businessId: { customerId: customer.id, businessId } },
          select: { customerId: true },
        });
        if (wallet) {
          smsCustomerId = customer.id;
          smsMatchStatus = 'MATCHED';
        }
      }
    }

    // Decision A: when the SMS phone does not identify a customer, apply the
    // same safe learned-name rules used by normal SMS ingestion.
    let learnedNameMeta: Record<string, unknown> | undefined;
    if (!smsCustomerId) {
      const smsFingerprint = ref ? null : normalizeSmsFingerprint(input.smsFingerprint);
      const nameDecision = await this.evaluateLearnedNameSmsMatch(
        tx,
        businessId,
        scan.providerId,
        input,
        ref,
        amountEtb,
        smsFingerprint,
        normalizePayerAccountMasked(input.payerAccountMasked),
      );
      if (nameDecision.applicable && nameDecision.matched) {
        smsCustomerId = nameDecision.customerId;
        smsMatchStatus = 'LEARNED_NAME';
        learnedNameMeta = {
          aliasId: nameDecision.aliasId,
          matchedBy: nameDecision.aliasId ? 'ALIAS' : 'CUSTOMER_NAME',
          normalizedName: nameDecision.normalizedName,
          displayName: nameDecision.displayName,
          maxAmountEtb: nameDecision.maxAmountEtb,
        };
      }
    }

    let resolvedCustomerId = scan.customerId;
    let resolvedMatchStatus: PaymentRow['matchStatus'] = scan.matchStatus;
    if (scan.customerId) {
      if (smsCustomerId === scan.customerId) {
        resolvedMatchStatus =
          smsMatchStatus === 'LEARNED_NAME' ? 'LEARNED_NAME' : scan.matchStatus;
      } else if (smsCustomerId && smsCustomerId !== scan.customerId) {
        conflicts.add(
          isTelebirrScan ? 'TELEBIRR_REQUIRES_MANUAL_REVIEW' : 'CUSTOMER_MISMATCH',
        );
      } else {
        conflicts.add(
          isTelebirrScan ? 'TELEBIRR_CUSTOMER_NOT_IDENTIFIED' : 'CUSTOMER_NOT_IDENTIFIED_BY_SMS',
        );
      }
    } else if (smsCustomerId) {
      resolvedCustomerId = smsCustomerId;
      resolvedMatchStatus = smsMatchStatus;
    } else if (!hasCustomerPayerEvidence) {
      conflicts.add(
        isTelebirrScan ? 'TELEBIRR_CUSTOMER_NOT_IDENTIFIED' : 'CUSTOMER_NOT_IDENTIFIED_BY_SMS',
      );
    }
    // When matched customer payer evidence carries a reliable payer phone, the
    // automatic identification step resolves the customer after verification;
    // a missing phone on the owner SMS is not a conflict in that case.
    if (conflicts.has('CUSTOMER_MISMATCH')) {
      // Customer payer evidence and owner SMS disagree on payer identity: do
      // not connect or reward an incorrect customer.
      resolvedCustomerId = null;
      resolvedMatchStatus = 'MANUAL';
    }

    let staffEarnId: string | null = null;
    if (resolvedCustomerId) {
      const staffEarn = await this.findStaffEarnForPayment(
        tx,
        businessId,
        resolvedCustomerId,
        amountEtb,
        transactionAt,
      );
      if (staffEarn) {
        conflicts.add('POSSIBLE_STAFF_DOUBLE_EARN');
        staffEarnId = staffEarn.id;
      }
    }

    const conflictList = [...conflicts];
    const now = new Date();
    const verified =
      !receipt.failed &&
      !legacyPayload &&
      !transactionTimeUnknown &&
      decision.verification === 'VERIFIED';
    let failureReason = conflictList.length > 0 ? conflictList[0] : decision.reason;
    const strongEvidenceMismatch = conflictList.some(
      (code) =>
        code === 'AMOUNT_MISMATCH' ||
        code === 'TELEBIRR_AMOUNT_MISMATCH' ||
        code === 'REFERENCE_MISMATCH' ||
        code === 'PROVIDER_MISMATCH' ||
        code === 'CUSTOMER_MISMATCH' ||
        code === 'RECEIVER_ACCOUNT_MISMATCH' ||
        code === 'RECEIVER_NAME_MISMATCH' ||
        code === 'RECEIVER_MISMATCH',
    );
    const verification = verified ? 'VERIFIED' : 'UNVERIFIED';
    const status: PaymentStatus = !verified
      ? hasCustomerPayerEvidence
        ? strongEvidenceMismatch
          ? 'MISMATCHED'
          : 'MANUAL_REVIEW'
        : 'PENDING'
      : hasCustomerPayerEvidence
        ? conflictList.length > 0
          ? strongEvidenceMismatch
            ? 'MISMATCHED'
            : 'MANUAL_REVIEW'
          : 'PENDING_CONFIRMATION'
        : conflictList.length > 0
          ? 'PENDING'
          : 'PENDING_CONFIRMATION';
    if (verified && !hasCustomerPayerEvidence && conflictList.length === 0) {
      failureReason = 'CUSTOMER_EVIDENCE_PENDING';
    }
    const shouldAutoProcess = false;
    const providerWorkflowStage =
      conflictList.length > 0 || !verified
        ? 'PENDING_REVIEW'
        : 'CUSTOMER_EVIDENCE_REQUIRED';

    const smsMatch = {
      matchedAt: now.toISOString(),
      senderId: input.senderId.trim(),
      transactionRef: ref,
      amountEtb,
      smsCustomerId,
      smsMatchStatus: smsCustomerId ? smsMatchStatus : null,
      conflicts: conflictList,
      ...(staffEarnId ? { staffEarnTransactionId: staffEarnId } : {}),
    };
    let updated = await tx.paymentTransaction.update({
      where: { id: scan.id },
      data: {
        senderId: input.senderId.trim(),
        amountEtb: new Prisma.Decimal(amountEtb),
        transactionAt,
        receivedAt,
        customerPhone: hasCustomerPayerEvidence
          ? phone ?? input.customerPhone?.trim() ?? scan.customerPhone
          : scan.customerPhone ?? phone ?? input.customerPhone?.trim() ?? null,
        customerName: input.customerName?.trim() || scan.customerName,
        rawSms: input.rawSms ?? scan.rawSms,
        payerAccountMasked:
          scan.payerAccountMasked ?? normalizePayerAccountMasked(input.payerAccountMasked),
        receiverName: hasCustomerPayerEvidence
          ? input.receiverName?.trim() || scan.receiverName
          : scan.receiverName ?? input.receiverName?.trim() ?? null,
        receiverAccountMasked: hasCustomerPayerEvidence
          ? normalizeAccountIdentifier(input.receiverAccount)?.masked ?? scan.receiverAccountMasked
          : scan.receiverAccountMasked ?? normalizeAccountIdentifier(input.receiverAccount)?.masked ?? null,
        verificationStatus: 'UNVERIFIED',
        matchStatus: resolvedMatchStatus,
        ...(resolvedCustomerId
          ? { customer: { connect: { id: resolvedCustomerId } } }
          : scan.customerId
            ? { customer: { disconnect: true } }
            : {}),
        status,
        failureReason,
        smsMatchedAt: now,
        metadata: {
          ...meta,
          ...(input.classification ? { classification: input.classification } : {}),
          ...(input.parserTemplate?.trim() ? { parserTemplate: input.parserTemplate.trim() } : {}),
          ...(typeof input.parserConfidence === 'number'
            ? { parserConfidence: input.parserConfidence }
            : {}),
          ...(input.parserReason?.trim() ? { parserReason: input.parserReason.trim() } : {}),
          ...(input.currency?.trim() ? { currency: input.currency.trim().toUpperCase() } : {}),
          ...(legacyPayload ? { legacyPayload: true } : {}),
          ...(transactionDate ? { transactionDate } : {}),
          ...(transactionTimeUnknown ? { transactionTimeUnknown: true } : {}),
          ...(input.senderName ? { senderName: input.senderName.trim() } : {}),
          ...(learnedNameMeta ? { nameMatch: learnedNameMeta } : {}),
          ...(smsReceiptUrl ? { receiptUrl: smsReceiptUrl } : {}),
          ownerEvidence: {
            trusted: verified,
            source: 'TRUSTED_OWNER_SMS',
            receivedAt: receivedAt.toISOString(),
            transactionRef: ref,
            amountEtb,
            senderId: input.senderId.trim(),
            deviceTrusted: telebirrDeviceTrusted || ebirrAutoEvidence,
            conflicts: conflictList,
          },
          ...(receipt.metadata ? { receipt: receipt.metadata } : {}),
          smsReceiver: {
            status: isTelebirrScan
              ? telebirrAutoEvidence
                ? 'VERIFIED'
                : telebirrReceiverEval?.status ?? smsReceiver.status
              : smsReceiver.status,
            conflicts: isTelebirrScan
              ? telebirrReceiverEval?.conflictList ?? []
              : smsReceiver.conflicts,
            ...(ebirrAutoEvidence
              ? { evidence: 'TRUSTED_OWNER_DEVICE_SINGLE_ACCOUNT' }
              : {}),
            ...(isTelebirrScan && (telebirrAutoEvidence || telebirrReceiverEval?.evidence)
              ? {
                  evidence:
                    telebirrAutoEvidence && telebirrReceiverEval?.evidence
                      ? telebirrReceiverEval.evidence
                      : telebirrReceiverEval?.evidence ?? 'TRUSTED_OWNER_DEVICE_SINGLE_ACCOUNT',
                }
              : {}),
          },
          scan: {
            ...scanMeta,
            conflicts: conflictList,
            scannedAmountEtb: scanMeta.scannedAmountEtb ?? scan.amountEtb.toString(),
          },
          smsMatch,
          ...(scan.providerId === 'ebirr'
            ? {
                ebirr: {
                  workflowStage: providerWorkflowStage,
                  autoVerified: ebirrAutoEvidence,
                  autoRewarded: false,
                  deviceTrusted: ebirrAutoEvidence,
                  receiverEvidence: ebirrAutoEvidence
                    ? 'TRUSTED_OWNER_DEVICE_SINGLE_ACCOUNT'
                    : null,
                  verificationReason:
                    ebirrAutoEvidence
                      ? 'EBIRR_TRUSTED_OWNER_DEVICE_REGISTERED_ACCOUNT'
                      : failureReason,
                },
              }
            : {}),
          ...(scan.providerId === 'telebirr'
            ? {
                telebirr: {
                  workflowStage: providerWorkflowStage,
                  workflowStages: [
                    'RECEIVED',
                    'PARSED',
                    'VALIDATED',
                    ...(resolvedCustomerId ? ['CUSTOMER_MATCHED'] : []),
                  ],
                  autoVerified: telebirrAutoEvidence,
                  autoRewarded: false,
                  deviceTrusted: telebirrDeviceTrusted,
                  receiverEvidence: telebirrReceiverEval?.evidence ?? null,
                  verificationReason:
                    telebirrAutoEvidence
                      ? 'TELEBIRR_TRUSTED_OWNER_DEVICE_REGISTERED_ACCOUNT'
                      : failureReason,
                },
              }
            : {}),
        } as Prisma.InputJsonValue,
      },
      include: {
        customer: { select: { id: true, fullName: true, phone: true } },
        scannedBy: { select: { id: true, fullName: true, phone: true } },
      },
    });
    if (hasCustomerPayerEvidence) {
      const summary = await this.reconcilePayerEvidenceRows(tx, actor, businessId, updated);
      let finalStatus: PaymentStatus = updated.status;
      let finalVerification: 'UNVERIFIED' | 'VERIFIED' | 'REJECTED' = updated.verificationStatus;
      let finalFailure = updated.failureReason;
      if (verified) {
        if (summary.anyCustomerMismatched || strongEvidenceMismatch) {
          finalStatus = 'MISMATCHED';
          finalVerification = 'UNVERIFIED';
          finalFailure =
            conflictList[0] ?? summary.mismatchReasons[0] ?? 'EVIDENCE_MISMATCH';
        } else if (
          summary.customerRows > 0 &&
          summary.allCustomerMatched &&
          conflictList.length === 0
        ) {
          finalStatus = resolvedCustomerId ? 'VERIFIED' : 'PENDING_CUSTOMER_MATCH';
          finalVerification = 'VERIFIED';
          finalFailure = resolvedCustomerId
            ? null
            : isTelebirrScan
              ? 'TELEBIRR_CUSTOMER_NOT_IDENTIFIED'
              : 'CUSTOMER_IDENTIFICATION_PENDING';
        } else if (summary.customerRows === 0) {
          finalStatus = 'PENDING_CONFIRMATION';
          finalVerification = 'UNVERIFIED';
          finalFailure = 'CUSTOMER_EVIDENCE_PENDING';
        } else {
          finalStatus = 'MANUAL_REVIEW';
          finalVerification = 'UNVERIFIED';
          finalFailure =
            conflictList[0] ??
            summary.missingFields[0] ??
            summary.mismatchReasons[0] ??
            'CUSTOMER_EVIDENCE_MANUAL_REVIEW';
        }
      } else {
        finalStatus = strongEvidenceMismatch ? 'MISMATCHED' : 'MANUAL_REVIEW';
        finalVerification = 'UNVERIFIED';
        finalFailure = failureReason;
      }
      updated = await tx.paymentTransaction.update({
        where: { id: updated.id },
        data: {
          status: finalStatus,
          verificationStatus: finalVerification,
          failureReason: finalFailure,
        },
        include: {
          customer: { select: { id: true, fullName: true, phone: true } },
          scannedBy: { select: { id: true, fullName: true, phone: true } },
        },
      });
    }
    await this.auditScanTx(tx, actor, businessId, updated.id, 'payment.scan_linked', {
      providerId: updated.providerId,
      source: updated.source,
      smsMatched: true,
      conflicts: conflictList,
      autoProcess: shouldAutoProcess,
    });
    if (conflictList.length > 0) {
      await this.auditScanTx(tx, actor, businessId, updated.id, 'payment.scan_conflict', {
        providerId: updated.providerId,
        conflicts: conflictList,
        smsMatched: true,
      });
    }
    return {
      payment: updated,
      shouldAutoProcess,
      duplicate: false,
    };
  }

  private evidenceExtractedFromStored(data: Record<string, unknown>): EvidenceExtractedData {
    const str = (key: string): string | null => {
      const value = data[key];
      return typeof value === 'string' && value.trim().length > 0 ? value : null;
    };
    const directionRaw = str('direction')?.toUpperCase();
    const direction: EvidenceExtractedData['direction'] =
      directionRaw === 'RECEIVED' || directionRaw === 'OUTGOING' ? directionRaw : 'UNKNOWN';
    const statusRaw = str('transactionStatus')?.toUpperCase();
    const transactionStatus: EvidenceExtractedData['transactionStatus'] =
      statusRaw === 'CONFIRMED' || statusRaw === 'FAILED' || statusRaw === 'REVERSED'
        ? statusRaw
        : 'UNKNOWN';
    return {
      providerId: str('providerId'),
      transactionRef: str('transactionRef'),
      amountEtb: str('amountEtb'),
      senderName: str('senderName'),
      senderPhone: str('senderPhone'),
      receiverName: str('receiverName'),
      receiverAccount: str('receiverAccount'),
      receiverPhone: str('receiverPhone'),
      transactionAt: str('transactionAt'),
      transactionDate: str('transactionDate'),
      transactionTimeUnknown: data.transactionTimeUnknown === true,
      transactionStatus,
      direction,
      classification: str('classification') ?? 'UNKNOWN',
      parserTemplate: str('parserTemplate'),
      parserConfidence:
        typeof data.parserConfidence === 'number' ? data.parserConfidence : null,
      parserReason: str('parserReason'),
      currency: str('currency'),
      evidenceRole:
        data.evidenceRole === 'OWNER_RECEIVER_EVIDENCE'
          ? 'OWNER_RECEIVER_EVIDENCE'
          : data.evidenceRole === 'CUSTOMER_PAYER_EVIDENCE'
            ? 'CUSTOMER_PAYER_EVIDENCE'
            : undefined,
    };
  }

  /**
   * Dual-SMS reconciliation: when the trusted owner incoming SMS arrives, link
   * every stored payer-side screenshot/photo on the same payment and update
   * its match status using the same secure matcher. Evidence status is
   * advisory; only the trusted SMS establishes payment verification.
   */
  private async reconcilePayerEvidenceRows(
    tx: Prisma.TransactionClient,
    actor: AuthUser,
    businessId: string,
    payment: PaymentRowWithScanner | PaymentRow,
  ): Promise<PayerEvidenceSummary> {
    const rows = await tx.paymentEvidence.findMany({
      where: { paymentId: payment.id, businessId },
    });
    if (rows.length === 0) {
      return {
        rows: 0,
        customerRows: 0,
        allCustomerMatched: false,
        anyCustomerMismatched: false,
        worstStatus: null,
        mismatchReasons: [],
        missingFields: [],
      };
    }
    const configuredAccounts = await tx.paymentReceivingAccount.findMany({
      where: { businessId, providerId: payment.providerId, active: true },
      select: { receiverName: true, accountNormalized: true },
    });
    const meta = this.metadataObject(payment.metadata);
    const existingDual = this.objectValue(meta.dualEvidence);
    const dual: Record<string, unknown> = { ...existingDual };
    const statuses: string[] = [];
    const customerStatuses: string[] = [];
    const allMismatchReasons = new Set<string>();
    const allMissingFields = new Set<string>();
    for (const row of rows) {
      const data = this.objectValue(row.ocrExtractedData);
      if (Object.keys(data).length === 0) continue;
      const stored = this.evidenceExtractedFromStored(data);
      const role: EvidenceRole =
        row.evidenceRole ??
        stored.evidenceRole ??
        inferEvidenceRole({
          direction: stored.direction,
          classification: stored.classification,
        });
      const match = evaluatePaymentEvidence({
        extracted: stored,
        ocrConfidence: row.ocrConfidence ?? 0,
        evidenceRole: role,
        payment: {
          providerId: payment.providerId,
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
      const trustedOwnerSms = payment.source === 'SMS' || payment.smsMatchedAt != null;
      let evidenceStatus: 'MATCHED' | 'MISMATCHED' | 'MANUAL_REVIEW' = match.status;
      const missingFields = [...match.missingFields];
      if (
        role === 'CUSTOMER_PAYER_EVIDENCE' &&
        !trustedOwnerSms &&
        match.status === 'MATCHED'
      ) {
        evidenceStatus = 'MANUAL_REVIEW';
        if (!missingFields.includes('OWNER_RECEIVER_EVIDENCE')) {
          missingFields.push('OWNER_RECEIVER_EVIDENCE');
          missingFields.sort();
        }
      }
      await tx.paymentEvidence.update({
        where: { id: row.id },
        data: {
          evidenceRole: role,
          evidenceMatchStatus: evidenceStatus,
          mismatchReasons: match.mismatchReasons as Prisma.InputJsonValue,
          missingFields: missingFields as Prisma.InputJsonValue,
          comparisonResults: match.comparisonResults as object,
        },
      });
      statuses.push(evidenceStatus);
      if (role === 'CUSTOMER_PAYER_EVIDENCE') {
        customerStatuses.push(evidenceStatus);
        for (const reason of match.mismatchReasons) allMismatchReasons.add(reason);
        for (const field of missingFields) allMissingFields.add(field);
        dual.customerPayerEvidence = {
          role,
          present: true,
          status: evidenceStatus,
          matchStatus: match.status,
          mismatchReasons: match.mismatchReasons,
          missingFields,
          trustedOwnerSms,
          matchedAt: new Date().toISOString(),
        };
        if (evidenceStatus === 'MATCHED') {
          await tx.auditLog.create({
            data: auditData({
              actorId: actor.sub,
              action: 'payment.evidence_dual_matched',
              entity: 'payment',
              entityId: payment.id,
              metadata: {
                businessId,
                paymentId: payment.id,
                evidenceId: row.id,
                evidenceRole: role,
                trustedOwnerSms: true,
                transactionRef: payment.transactionRef,
                amountEtb: payment.amountEtb.toString(),
                paymentStatusPreserved: payment.status,
                rewardStatusPreserved: payment.rewardStatus,
              },
            }),
          });
        } else if (evidenceStatus === 'MISMATCHED') {
          await tx.auditLog.create({
            data: auditData({
              actorId: actor.sub,
              action: 'payment.evidence_mismatch_alert',
              entity: 'payment',
              entityId: payment.id,
              metadata: {
                businessId,
                paymentId: payment.id,
                evidenceId: row.id,
                evidenceRole: role,
                risk: true,
                mismatchReasons: match.mismatchReasons,
                paymentStatusPreserved: payment.status,
                rewardStatusPreserved: payment.rewardStatus,
              },
            }),
          });
        }
      }
    }
    const rank = (value: string): number =>
      value === 'MISMATCHED' ? 4 : value === 'MANUAL_REVIEW' ? 3 : value === 'MATCHED' ? 1 : 0;
    const worst =
      [...statuses].sort((a, b) => rank(b) - rank(a))[0] ??
      (payment.evidenceStatus as string);
    if (Object.keys(dual).length > 0) {
      await tx.paymentTransaction.update({
        where: { id: payment.id },
        data: {
          evidenceStatus: worst as Prisma.PaymentTransactionUpdateInput['evidenceStatus'],
          metadata: {
            ...meta,
            dualEvidence: {
              ...dual,
              ownerReceiverEvidence: {
                role: 'OWNER_RECEIVER_EVIDENCE',
                trusted: this.isOwnerEvidenceTrusted(payment),
                source: 'TRUSTED_OWNER_SMS',
                direction: 'RECEIVED',
                transactionRef: payment.transactionRef,
                amountEtb: payment.amountEtb.toString(),
                matchedAt: new Date().toISOString(),
              },
            },
          } as Prisma.InputJsonValue,
        },
      });
    }
    return {
      rows: rows.length,
      customerRows: customerStatuses.length,
      allCustomerMatched:
        customerStatuses.length > 0 &&
        customerStatuses.every((status) => status === 'MATCHED'),
      anyCustomerMismatched: customerStatuses.includes('MISMATCHED'),
      worstStatus: worst,
      mismatchReasons: [...allMismatchReasons].sort(),
      missingFields: [...allMissingFields].sort(),
    };
  }

  private async learnPayerAlias(
    actor: AuthUser,
    businessId: string,
    payment: PaymentRow,
    customerId: string,
  ): Promise<void> {
    const payerName = normalizeFullPayerName(payment.customerName);
    if (!payerName) return;
    const payerAccountMasked = normalizePayerAccountMasked(payment.payerAccountMasked);
    const existing = await this.prisma.paymentPayerAlias.findUnique({
      where: {
        businessId_providerId_normalizedName: {
          businessId,
          providerId: payment.providerId,
          normalizedName: payerName.normalized,
        },
      },
    });
    if (!existing) {
      const created = await this.prisma.paymentPayerAlias.create({
        data: {
          businessId,
          providerId: payment.providerId,
          normalizedName: payerName.normalized,
          displayName: payerName.displayName,
          payerAccountMasked,
          customerId,
          status: 'ACTIVE',
        },
      });
      this.logger.log(
        `payment.payer_alias.learned alias=${created.id} businessId=${businessId} ` +
          `provider=${payment.providerId} customerId=${customerId} ` +
          `accountMasked=${payerAccountMasked ? 'yes' : 'no'}`,
      );
      this.audit.record({
        actorId: actor.sub,
        action: 'payment.payer_alias_learned',
        entity: 'payment_payer_alias',
        entityId: created.id,
        metadata: {
          businessId,
          providerId: payment.providerId,
          normalizedName: payerName.normalized,
          displayName: payerName.displayName,
          payerAccountMasked,
          customerId,
          paymentId: payment.id,
        },
      });
      return;
    }
    if (existing.status === 'AMBIGUOUS') {
      this.logger.log(
        `payment.payer_alias.ambiguous_kept alias=${existing.id} businessId=${businessId} ` +
          `provider=${payment.providerId}`,
      );
      return;
    }
    if (existing.customerId === customerId) {
      const data: Prisma.PaymentPayerAliasUpdateInput = {};
      if (existing.displayName !== payerName.displayName) {
        data.displayName = payerName.displayName;
      }
      // Keep the first stored masked account digits; a later conflicting
      // account is left for manual review rather than overwriting the alias.
      if (!existing.payerAccountMasked && payerAccountMasked) {
        data.payerAccountMasked = payerAccountMasked;
      }
      if (Object.keys(data).length > 0) {
        await this.prisma.paymentPayerAlias.update({
          where: { id: existing.id },
          data,
        });
      }
      return;
    }
    const updated = await this.prisma.paymentPayerAlias.update({
      where: { id: existing.id },
      data: {
        status: 'AMBIGUOUS',
        customerId: null,
        displayName: payerName.displayName,
      },
    });
    this.logger.warn(
      `payment.payer_alias.ambiguous alias=${updated.id} businessId=${businessId} ` +
        `provider=${payment.providerId} previousCustomerId=${existing.customerId} conflictingCustomerId=${customerId}`,
    );
    this.audit.record({
      actorId: actor.sub,
      action: 'payment.payer_alias_ambiguous',
      entity: 'payment_payer_alias',
      entityId: existing.id,
      metadata: {
        businessId,
        providerId: payment.providerId,
        normalizedName: payerName.normalized,
        displayName: payerName.displayName,
        previousCustomerId: existing.customerId,
        conflictingCustomerId: customerId,
        paymentId: payment.id,
      },
    });
  }

  private reload(tx: Prisma.TransactionClient, paymentId: string): Promise<PaymentRow> {
    return tx.paymentTransaction.findUniqueOrThrow({
      where: { id: paymentId },
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });
  }

  private findPayment(businessId: string, paymentId: string): Promise<PaymentRow> {
    return this.prisma.paymentTransaction
      .findFirst({
        where: { id: paymentId, businessId },
        include: {
          customer: { select: { id: true, fullName: true, phone: true } },
          scannedBy: { select: { id: true, fullName: true, phone: true } },
        },
      })
      .then((row) => {
        if (!row) {
          throw apiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'Payment not found.');
        }
        return row;
      });
  }

  private async loadWalletExtras(
    businessId: string,
    rows: PaymentRow[],
  ): Promise<Map<string, PaymentExtras>> {
    const ids = [...new Set(rows.map((row) => row.customerId).filter((id): id is string => !!id))];
    if (ids.length === 0) return new Map();
    const wallets = await this.prisma.coinWallet.findMany({
      where: { businessId, customerId: { in: ids } },
      select: { customerId: true, customerCode: true, balance: true },
    });
    return new Map(
      wallets.map((wallet) => [
        wallet.customerId,
        { customerCode: wallet.customerCode, walletBalance: wallet.balance },
      ]),
    );
  }

  private tabWhere(tab: NonNullable<PaymentQuery['tab']>): Prisma.PaymentTransactionWhereInput {
    switch (tab) {
      case 'VERIFIED':
        return { status: { in: ['VERIFIED', 'REWARDED'] } };
      case 'PENDING':
        return {
          status: {
            in: [
              'PENDING',
              'PENDING_CUSTOMER_MATCH',
              'PENDING_CONFIRMATION',
              'MANUAL_REVIEW',
              'MISMATCHED',
              'VERIFIED',
            ],
          },
        };
      case 'UNMATCHED':
        return { matchStatus: 'UNMATCHED', status: { notIn: ['IGNORED', 'DUPLICATE'] } };
      case 'FAILED':
        return { status: 'FAILED' };
      case 'DUPLICATE':
        return { status: 'DUPLICATE' };
      case 'IGNORED':
        return { status: 'IGNORED' };
    }
  }

  private toResponse(
    row: PaymentRow,
    extras?: PaymentExtras,
    opts: {
      similarPayments?: PaymentCandidateResponse[];
      priorRewardedPayments?: PaymentCandidateResponse[];
      scanStatus?: ScanStatus;
    } = {},
  ): PaymentResponse {
    const metadata = this.metadataObject(row.metadata);
    const nameMatch = this.objectValue(metadata.nameMatch);
    const scan = this.objectValue(metadata.scan);
    const payerAliasId =
      typeof nameMatch.aliasId === 'string' ? nameMatch.aliasId : null;
    const receiverMatchStatus =
      typeof scan.receiverMatchStatus === 'string'
        ? scan.receiverMatchStatus
        : typeof metadata.receiverMatchStatus === 'string'
          ? metadata.receiverMatchStatus
          : null;
    const smsMatched = row.source === 'SMS' || row.smsMatchedAt != null;
    const scanDateIssue = typeof scan.dateIssue === 'string' ? scan.dateIssue : null;
    const transactionDate = typeof scan.transactionDate === 'string' ? scan.transactionDate : null;
    const transactionTimeUnknown =
      scan.transactionTimeUnknown === true ||
      (transactionDate != null && scanDateIssue === 'MISSING');
    const receiptUrl = normalizeReceiptUrl(
      typeof metadata.receiptUrl === 'string' ? metadata.receiptUrl : null,
    );
    const rawReceiptVerification = this.objectValue(metadata.receiptVerification);
    const receiptVerification =
      typeof rawReceiptVerification.outcome === 'string'
        ? {
            outcome: rawReceiptVerification.outcome,
            reasonCode:
              typeof rawReceiptVerification.reasonCode === 'string'
                ? rawReceiptVerification.reasonCode
                : null,
            reasons: Array.isArray(rawReceiptVerification.reasons)
              ? rawReceiptVerification.reasons.filter((item): item is string => typeof item === 'string')
              : [],
            receipt: this.objectValue(rawReceiptVerification.receipt) as {
              status: string;
              host?: string | null;
              urlHash?: string | null;
              sourceKey?: string | null;
              code?: string | null;
            },
            verifiedAt:
              typeof rawReceiptVerification.verifiedAt === 'string'
                ? rawReceiptVerification.verifiedAt
                : row.updatedAt.toISOString(),
          }
        : undefined;
    const classification =
      typeof metadata.classification === 'string'
        ? metadata.classification
        : row.providerId === 'ebirr' && row.source === 'SMS' && smsMatched
          ? 'INCOMING_PAYMENT'
          : null;
    const parserVersion =
      typeof metadata.parserVersion === 'string' ? metadata.parserVersion : null;
    const parserTemplate =
      typeof metadata.parserTemplate === 'string' ? metadata.parserTemplate : null;
    const parserConfidence =
      typeof metadata.parserConfidence === 'number' ? metadata.parserConfidence : null;
    const parserReason = typeof metadata.parserReason === 'string' ? metadata.parserReason : null;
    const currency = typeof metadata.currency === 'string' ? metadata.currency : 'ETB';
    const scanner = row.scannedBy;
    const scannedByName = scanner
      ? scanner.fullName?.trim() || maskPhone(scanner.phone)
      : null;
    const dualEvidence = this.objectValue(metadata.dualEvidence);
    const customerPayerMeta = this.objectValue(dualEvidence.customerPayerEvidence);
    const hasCustomerPayerEvidence =
      Object.keys(customerPayerMeta).length > 0 ||
      metadata.evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' ||
      scan.evidenceRole === 'CUSTOMER_PAYER_EVIDENCE' ||
      row.evidenceStatus !== 'NOT_PROVIDED';
    const customerEvidenceMatched =
      customerPayerMeta.status === 'MATCHED' ||
      (customerPayerMeta.matchStatus === 'MATCHED' &&
        (row.status === 'VERIFIED' || row.status === 'PENDING_CUSTOMER_MATCH')) ||
      ((row.status === 'VERIFIED' ||
        row.status === 'PENDING_CUSTOMER_MATCH' ||
        row.status === 'REWARDED') &&
        row.source !== 'SMS' &&
        row.smsMatchedAt != null &&
        row.evidenceStatus === 'MATCHED');
    const trustedOwnerSms = this.isOwnerEvidenceTrusted(row);
    const ownerVerified =
      trustedOwnerSms && (row.verificationStatus === 'VERIFIED' || row.status === 'REWARDED');
    const fsSelection = this.objectValue(metadata.fsOrderSelection);
    const fsOrderId = row.fsOrderId ?? (typeof fsSelection.fsOrderId === 'string' ? fsSelection.fsOrderId : null);
    const fsNo = row.fsNo ?? (typeof fsSelection.fsNo === 'string' ? fsSelection.fsNo : null);
    const workflowStage = (() => {
      if (row.status === 'REWARDED' || row.rewardStatus === 'REWARDED') return 'REWARDED';
      if (row.rewardStatus === 'PROCESSING') return 'REWARD_PROCESSING';
      if (row.rewardStatus === 'REWARD_FAILED') return 'REWARD_FAILED_RETRYABLE';
      if (row.status === 'MANUAL_REVIEW') return 'MANUAL_REVIEW';
      if (row.status === 'MISMATCHED') return 'MISMATCHED_EVIDENCE';
      if (row.status === 'DUPLICATE') return 'DUPLICATE';
      if (row.status === 'IGNORED') return 'IGNORED';
      if (row.status === 'REVERSED' || row.rewardStatus === 'REVERSED') return 'REVERSED';
      if (row.status === 'FAILED') return 'FAILED';
      if (row.status === 'PENDING') return 'PENDING_REVIEW';
      if (row.status === 'PENDING_CONFIRMATION') {
        if (trustedOwnerSms) return 'WAITING_CUSTOMER_EVIDENCE';
        return 'WAITING_OWNER_EVIDENCE';
      }
      if (row.status === 'PENDING_CUSTOMER_MATCH') return 'WAITING_CUSTOMER_IDENTIFICATION';
      if (row.status === 'VERIFIED') {
        if (!row.customerId || row.matchStatus === 'UNMATCHED') {
          return 'WAITING_CUSTOMER_IDENTIFICATION';
        }
        if (!fsOrderId) return 'WAITING_FS_NO';
        if (row.rewardStatus === 'NOT_PROCESSED') return 'READY_FOR_REWARD';
        if (row.rewardStatus === 'NO_REWARD') return 'NO_REWARD';
        return 'VERIFIED';
      }
      return row.status;
    })();
    return {
      id: row.id,
      businessId: row.businessId,
      providerId: row.providerId,
      providerName: row.providerName,
      senderId: row.senderId,
      transactionRef: row.transactionRef,
      amountEtb: row.amountEtb.toString(),
      transactionAt: row.transactionAt.toISOString(),
      receivedAt: row.receivedAt.toISOString(),
      customerPhone: row.customerPhone,
      customerName: row.customerName ?? row.customer?.fullName ?? null,
      payerAccountMasked: row.payerAccountMasked,
      merchantInfo: row.merchantInfo,
      status: row.status,
      verificationStatus: row.verificationStatus,
      matchStatus: row.matchStatus,
      rewardStatus: row.rewardStatus,
      rewardReason: row.rewardReason,
      evidenceStatus: row.evidenceStatus,
      customerId: row.customerId,
      payerName: row.customerName,
      payerPhone: row.customerPhone,
      matchedCustomerId: row.customerId,
      matchedCustomerName: row.customer?.fullName ?? null,
      matchedCustomerPhone: row.customer?.phone ?? null,
      customerCode: extras?.customerCode ?? null,
      walletBalance: extras?.walletBalance ?? null,
      transactionId: row.transactionId,
      coinsAwarded: row.coinsAwarded,
      duplicateOfId: row.duplicateOfId,
      failureReason: row.failureReason,
      resolutionNote: row.resolutionNote,
      autoMatchedByName: row.matchStatus === 'LEARNED_NAME',
      payerAliasId,
      source: row.source,
      scannedByUserId: row.scannedById,
      scannedByName,
      scannedAt: row.scannedAt?.toISOString() ?? null,
      receiverName: row.receiverName,
      receiverAccountMasked: row.receiverAccountMasked,
      smsMatchedAt: row.smsMatchedAt?.toISOString() ?? null,
      smsMatched,
      fsOrderId,
      fsNo,
      fsOrderStatus:
        typeof fsSelection.orderStatus === 'string' ? fsSelection.orderStatus : null,
      fsOrderGuestName:
        typeof fsSelection.guestName === 'string' ? fsSelection.guestName : null,
      fsOrderCustomerId:
        typeof fsSelection.customerId === 'string' ? fsSelection.customerId : null,
      fsOrderOrderInfo:
        typeof fsSelection.orderInfo === 'string' ? fsSelection.orderInfo : null,
      workflowStage,
      customerEvidenceMatched,
      ownerEvidenceTrusted: trustedOwnerSms,
      ownerReceiverEvidence: {
        role: 'OWNER_RECEIVER_EVIDENCE',
        trusted: trustedOwnerSms,
        direction: trustedOwnerSms ? 'RECEIVED' : null,
        source: trustedOwnerSms ? 'TRUSTED_OWNER_SMS' : null,
        senderName: row.customerName,
        senderPhone: row.customerPhone,
        amountEtb: row.amountEtb.toString(),
        transactionRef: row.transactionRef,
        receiverName: row.receiverName,
        receiverAccountMasked: row.receiverAccountMasked,
        receivedAt: row.receivedAt.toISOString(),
        verificationStatus: row.verificationStatus,
        status: !trustedOwnerSms
          ? 'AWAITING_TRUSTED_OWNER_SMS'
          : ownerVerified
            ? 'TRUSTED_VERIFIED'
            : 'TRUSTED_PENDING',
      },
      customerPayerEvidence: {
        role: 'CUSTOMER_PAYER_EVIDENCE',
        present: hasCustomerPayerEvidence,
        status: row.evidenceStatus,
        verified: ownerVerified,
        awaitingOwnerConfirmation:
          hasCustomerPayerEvidence && !trustedOwnerSms && row.verificationStatus !== 'VERIFIED',
      },
      receiverMatchStatus,
      classification,
      parserVersion,
      parserTemplate,
      parserConfidence,
      parserReason,
      currency,
      scanStatus: opts.scanStatus ?? this.computeScanStatus(row),
      scanDateIssue,
      transactionDate,
      transactionTimeUnknown,
      receiptUrl: receiptUrl ?? null,
      ...(receiptVerification ? { receiptVerification } : {}),
      ...(opts.similarPayments !== undefined ? { similarPayments: opts.similarPayments } : {}),
      ...(opts.priorRewardedPayments !== undefined
        ? { priorRewardedPayments: opts.priorRewardedPayments }
        : {}),
      hasRawSms: row.rawSms != null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
