import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { apiError } from '../common/api-error.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { isTrustedSender, PAYMENT_PROVIDERS } from '../payments/payment-providers.js';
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

    // Detect the provider from the trusted sender aliases.
    const provider = PAYMENT_PROVIDERS.find((candidate) => isTrustedSender(candidate, input.sender));
    if (!provider) {
      throw apiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'UNSUPPORTED_PAYMENT_PROVIDER',
        'This SMS sender is not a supported payment provider.',
      );
    }

    const parsed = parsePaymentSms(
      input.sender,
      input.body,
      input.receivedAt ?? new Date().toISOString(),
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
      autoProcess: true,
      parserVersion: 'sms-ingest-legacy',
    });
  }
}
