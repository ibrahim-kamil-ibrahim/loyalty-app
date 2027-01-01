import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { apiError } from '../common/api-error.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { isTrustedSender, PAYMENT_PROVIDERS } from '../payments/payment-providers.js';
import { parseEbirrSms } from '../payments/ebirr-sms-parser.js';
import { parseTelebirrSms } from '../payments/telebirr-sms-parser.js';
import { PaymentsService } from '../payments/payments.service.js';
import { IngestSmsInput } from './dto/ingest-sms.input.js';
import { parsePaymentSms } from './sms-payment-parser.js';

/**
 * POST /sms/ingest — legacy owner/staff SMS payment ingestion.
 *
 * Hardened to route every accepted SMS through the same secure Smart Payment
 * Rewards pipeline as the mobile app (provider validation, idempotency,
 * server-side coin calculation, append-only ledger, audit). Owner/Staff role
 * and business tenancy are enforced; direct ledger writes are gone.
 */
@ApiTags('sms')
@ApiBearerAuth()
@Controller('sms')
export class SmsIngestController {
  private readonly allowedSenders: string[];

  constructor(private readonly payments: PaymentsService) {
    const raw = process.env.PAYMENT_SMS_SENDERS || '';
    this.allowedSenders = raw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s): s is string => s.length > 0);
  }

  @Post('ingest')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.OWNER)
  @ApiOkResponse({ description: 'Owner SMS ingested through the payment pipeline. STAFF cannot submit trusted SMS.' })
  async ingestPaymentSms(@Req() request: AuthenticatedRequest, @Body() input: IngestSmsInput) {
    const actor = requireUser(request);

    // Allowlisted sender only.
    const senderUpper = input.sender.trim().toUpperCase();
    if (this.allowedSenders.length > 0 && !this.allowedSenders.includes(senderUpper)) {
      throw apiError(
        HttpStatus.FORBIDDEN,
        'UNALLOWED_SMS_SENDER',
        `SMS sender "${input.sender}" is not in the allowlisted payment senders.`,
      );
    }

    // Detect the provider from the trusted sender aliases. COOPay shares the
    // EBirr rail and sender ids can contain both names ("COOPayEBIRR"); check
    // COOPay first so it is never misclassified as ordinary EBirr.
    const coopayProvider = PAYMENT_PROVIDERS.find(
      (candidate) => candidate.id === 'coopay' && isTrustedSender(candidate, input.sender),
    );
    const provider =
      coopayProvider ??
      PAYMENT_PROVIDERS.find(
        (candidate) => candidate.id !== 'coopay' && isTrustedSender(candidate, input.sender),
      );
    if (!provider) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'UNSUPPORTED_PAYMENT_PROVIDER',
        'This SMS sender is not a supported payment provider.',
      );
    }

    const receivedAtIso = input.receivedAt ?? new Date().toISOString();
    if (provider.id === 'ebirr' || provider.id === 'coopay') {
      const parsedEbirr = parseEbirrSms(input.sender, input.body, receivedAtIso);
      if (parsedEbirr.classification !== 'INCOMING_PAYMENT') {
        if (parsedEbirr.classification === 'UNKNOWN') {
          await this.payments.createSmsReview(actor, input.businessId, {
            senderId: input.sender,
            rawSms: input.body,
            receivedAt: receivedAtIso,
            providerId: provider.id,
          });
        }
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'SMS_NOT_INCOMING_PAYMENT',
          `This ${provider.name} SMS is ${parsedEbirr.classification}; only incoming successful payments can be processed.`,
        );
      }
      if (!parsedEbirr.amountEtb || parsedEbirr.reason === 'INVALID_DATE') {
        await this.payments.createSmsReview(actor, input.businessId, {
          senderId: input.sender,
          rawSms: input.body,
          receivedAt: receivedAtIso,
          providerId: provider.id,
        });
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'UNMATCHED_SMS',
          parsedEbirr.reason === 'INVALID_DATE'
            ? `The ${provider.name} SMS transaction date is invalid.`
            : 'Could not read a valid payment amount.',
        );
      }
      const receivedDate = new Date(receivedAtIso);
      const fallbackTransactionAt = Number.isNaN(receivedDate.getTime())
        ? new Date().toISOString()
        : receivedDate.toISOString();
      return this.payments.ingest(actor, input.businessId, {
        providerId: provider.id,
        senderId: input.sender.trim(),
        transactionRef: parsedEbirr.transactionRef ?? undefined,
        amountEtb: parsedEbirr.amountEtb,
        transactionAt: parsedEbirr.transactionAt ?? fallbackTransactionAt,
        transactionDate: parsedEbirr.transactionDate ?? undefined,
        transactionTimeUnknown: parsedEbirr.transactionTimeUnknown,
        receivedAt: input.receivedAt,
        customerPhone: input.phone ?? parsedEbirr.customerPhone ?? undefined,
        customerName: input.fullName ?? parsedEbirr.customerName ?? undefined,
        payerAccountMasked: parsedEbirr.payerAccountMasked ?? undefined,
        receiverName: parsedEbirr.receiverName ?? undefined,
        receiverAccount: parsedEbirr.receiverAccount ?? undefined,
        receiptUrl: parsedEbirr.receiptUrl ?? undefined,
        rawSms: input.body,
        direction: 'CREDIT',
        statusHint: 'SUCCESS',
        autoProcess: false,
        parserVersion: parsedEbirr.parserVersion,
        classification: parsedEbirr.classification,
        parserTemplate: parsedEbirr.parserTemplate,
        parserConfidence: parsedEbirr.parserConfidence,
        parserReason: parsedEbirr.reason ?? undefined,
        currency: parsedEbirr.currency ?? 'ETB',
        deviceId: input.deviceId,
      });
    }

    if (provider.id === 'telebirr') {
      const parsedTelebirr = parseTelebirrSms(input.sender, input.body, receivedAtIso);
      if (parsedTelebirr.classification !== 'INCOMING_PAYMENT') {
        if (parsedTelebirr.classification === 'UNKNOWN') {
          await this.payments.createSmsReview(actor, input.businessId, {
            senderId: input.sender,
            rawSms: input.body,
            receivedAt: receivedAtIso,
            providerId: 'telebirr',
          });
        }
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'SMS_NOT_INCOMING_PAYMENT',
          `This Telebirr SMS is ${parsedTelebirr.classification}; only incoming successful payments can be processed.`,
        );
      }
      if (!parsedTelebirr.amountEtb || parsedTelebirr.reason === 'INVALID_DATE') {
        await this.payments.createSmsReview(actor, input.businessId, {
          senderId: input.sender,
          rawSms: input.body,
          receivedAt: receivedAtIso,
          providerId: 'telebirr',
        });
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'UNMATCHED_SMS',
          parsedTelebirr.reason === 'INVALID_DATE'
            ? 'The Telebirr SMS transaction date is invalid.'
            : 'Could not read a valid payment amount.',
        );
      }
      const receivedDate = new Date(receivedAtIso);
      const fallbackTransactionAt = Number.isNaN(receivedDate.getTime())
        ? new Date().toISOString()
        : receivedDate.toISOString();
      return this.payments.ingest(actor, input.businessId, {
        providerId: 'telebirr',
        senderId: input.sender.trim(),
        transactionRef: parsedTelebirr.transactionRef ?? undefined,
        amountEtb: parsedTelebirr.amountEtb,
        transactionAt: parsedTelebirr.transactionAt ?? fallbackTransactionAt,
        transactionDate: parsedTelebirr.transactionDate ?? undefined,
        transactionTimeUnknown: parsedTelebirr.transactionTimeUnknown,
        receivedAt: input.receivedAt,
        customerPhone: input.phone ?? parsedTelebirr.customerPhone ?? undefined,
        customerName: input.fullName ?? parsedTelebirr.customerName ?? undefined,
        payerAccountMasked: parsedTelebirr.payerAccountMasked ?? undefined,
        receiverName: parsedTelebirr.receiverName ?? undefined,
        receiverAccount: parsedTelebirr.receiverAccount ?? undefined,
        receiptUrl: parsedTelebirr.receiptUrl ?? undefined,
        rawSms: input.body,
        direction: 'CREDIT',
        statusHint: 'SUCCESS',
        autoProcess: false,
        parserVersion: parsedTelebirr.parserVersion,
        classification: parsedTelebirr.classification === 'INCOMING_PAYMENT'
          ? 'INCOMING_PAYMENT'
          : undefined,
        parserTemplate: parsedTelebirr.parserTemplate,
        parserConfidence: parsedTelebirr.parserConfidence,
        parserReason: parsedTelebirr.reason ?? undefined,
        currency: parsedTelebirr.currency ?? 'ETB',
        deviceId: input.deviceId,
      });
    }

    const parsed = parsePaymentSms(
      input.sender,
      input.body,
      receivedAtIso,
    );
    const amount = input.amount ?? parsed?.amount;
    const txId = input.txId ?? parsed?.txId;
    if (amount == null || amount <= 0 || !Number.isFinite(amount)) {
      throw apiError(HttpStatus.BAD_REQUEST, 'UNMATCHED_SMS', 'Could not read a valid payment amount.');
    }

    return this.payments.ingest(actor, input.businessId, {
      providerId: provider.id,
      senderId: input.sender.trim(),
      transactionRef: txId,
      amountEtb: amount.toFixed(2),
      transactionAt: input.receivedAt ?? new Date().toISOString(),
      receivedAt: input.receivedAt,
      customerPhone: input.phone ?? parsed?.phone,
      customerName: input.fullName ?? parsed?.fullName,
      rawSms: input.body,
      direction: 'CREDIT',
      statusHint: 'SUCCESS',
      autoProcess: false,
      parserVersion: 'sms-ingest-legacy',
    });
  }
}
