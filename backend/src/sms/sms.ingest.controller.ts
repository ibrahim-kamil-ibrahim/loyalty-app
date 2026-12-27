import {
  Body,
  Controller,
  HttpCode,
  Post,
  Request,
} from '@nestjs/common';
import { ApiTags, ApiOkResponse, ApiBadRequestResponse, ApiForbiddenResponse } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { IsUUID } from 'class-validator';
import { IngestSmsInput } from './dto/ingest-sms.input.js';
import { parsePaymentSms, normalizeEthPhone } from '../sms/sms-payment-parser.js';
import { CustomersService } from '../customers/customers.service.js';
import { EarnService } from '../coin-engine/earn.service.js';
import { apiError } from '../common/api-error.js';
import { HttpStatus } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * POST /sms/ingest
 *
 * Owner/Staff SMS payment ingestion.
 *
 * - Owner pays via SMS (e.g. "ETB 500.00 sent to +251911123456 - tx:ABC123")
 * - System auto-resolves customer by phone, awards WAFA coins
 * - If phone not found, auto-registers customer with 0 initial coins
 * - If only name present (no phone), returns pending_confirm (no coins auto-awarded)
 * - Deduplication via idempotencyKey scoped to businessId
 * - Only allowlisted SMS senders accepted
 */
@Controller('sms')
@ApiTags('sms')
export class SmsIngestController {
  private readonly allowedSenders: string[];

  constructor(private readonly prisma: PrismaService) {
    const raw = process.env.PAYMENT_SMS_SENDERS || '';
    this.allowedSenders = raw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s): s is string => s.length > 0);
  }

  @Post('ingest')
  @HttpCode(HttpStatus.OK)
  // Tenant/role checks come from the global guard stack (JwtAuthGuard ->
  // RolesGuard -> TenantGuard). TenancyService is not a guard: it has no
  // canActivate, and @UseGuards(TenancyService) crashed app.init() for every
  // AppModule suite. Route-level role restriction is still TODO in this WIP.
  @ApiOkResponse({ description: 'SMS ingested and processed' })
  @ApiBadRequestResponse({ description: 'Validation error or unmatched SMS' })
  @ApiForbiddenResponse({ description: 'Non-owner/staff access or unallowlisted sender' })
  async ingestPaymentSms(
    @Request() request: { user: { sub: string; role: string } },
    @Body() input: IngestSmsInput,
  ) {
    const { sub, role } = request.user;

    // ---- 1. Enforce allowlisted senders ----
    const senderUpper = input.sender.trim().toUpperCase();
    if (!this.allowedSenders.includes(senderUpper)) {
      throw apiError(
        HttpStatus.FORBIDDEN,
        'UNALLOWED_SMS_SENDER',
        `SMS sender "${input.sender}" is not in the allowlisted payment senders.`,
      );
    }

    // ---- 2. Parse the SMS body ----
    const parsed = parsePaymentSms(input.sender, input.body, input.receivedAt ?? new Date().toISOString());
    if (!parsed) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'UNMATCHED_SMS',
        'Could not parse payment details from SMS body. Check the format.',
      );
    }

    // ---- 2.5. Check for duplicate using idempotencyKey scoped to businessId ----
    const existingTx = await this.prisma.transaction.findFirst({
      where: {
        businessId: input.businessId,
        idempotencyKey: parsed.idempotencyKey,
      },
    });

    if (existingTx) {
      return {
        status: 'duplicate',
        idempotencyKey: parsed.idempotencyKey,
        message: 'This SMS was already processed. No duplicate coins awarded.',
      };
    }

    // ---- 5. Resolve customer & award logic ----
    // Case A: Phone present in parsed SMS
    if (parsed.phone) {
      const normalizedPhone = normalizeEthPhone(parsed.phone) || parsed.phone;
      // Look up customer by normalized phone
      const customer = await this.prisma.user.findFirst({
        where: { phone: normalizedPhone },
        select: { id: true, phone: true, fullName: true, role: true },
      });

      if (customer && customer.role === 'CLIENT') {
        // Customer exists and is CLIENT -> award coins via transaction
        const amountToUse = parsed.amount ?? 0;

        await this.prisma.transaction.create({
          data: {
            type: 'ADJUST',
            customerId: customer.id,
            businessId: input.businessId,
            staffId: sub,
            coins: amountToUse,
            referenceId: 'sms_auto',
            idempotencyKey: parsed.idempotencyKey,
          },
        });

        return {
          status: 'awarded',
          customerId: customer.id,
          phone: normalizedPhone,
          amount: parsed.amount,
          coinsAwarded: amountToUse,
          idempotencyKey: parsed.idempotencyKey,
        };
      }

      // Customer not found by phone -> auto-register with 0 initial coins
      const fullName = parsed.fullName || 'WAFA Customer';
      const newCustomer = await this.prisma.user.create({
        data: {
          phone: normalizedPhone,
          fullName,
          role: 'CLIENT',
          language: 'EN',
          createdByBusinessId: input.businessId,
          createdByUserId: sub,
        },
        select: { id: true, phone: true, fullName: true, role: true },
      });

      // Now award coins via transaction
      const amountToUse = parsed.amount ?? 0;

      await this.prisma.transaction.create({
        data: {
          type: 'ADJUST',
          customerId: newCustomer.id,
          businessId: input.businessId,
          staffId: sub,
          coins: amountToUse,
          referenceId: 'sms_auto',
          idempotencyKey: parsed.idempotencyKey,
        },
      });

      return {
        status: 'registered_and_awarded',
        customerId: newCustomer.id,
        phone: normalizedPhone,
        amount: parsed.amount,
        coinsAwarded: amountToUse,
        idempotencyKey: parsed.idempotencyKey,
        fullName: newCustomer.fullName,
      };
    }

    // Case B: No phone, but Full Name present
    if (parsed.fullName) {
      // Do NOT auto-award coins (avoid wrong-person awards from duplicate names)
      // Search matching customers in businessId by name among those with coin wallets
      const candidateCustomerIds = await this.prisma.coinWallet.findMany({
        where: { businessId: input.businessId },
        select: { customerId: true },
      }).then((w) => w.map((w) => w.customerId));

      const candidates = await this.prisma.user.findMany({
        where: {
          id: { in: candidateCustomerIds },
          fullName: { contains: parsed.fullName, mode: 'insensitive' },
        },
        select: { id: true, phone: true, fullName: true, role: true },
      });

      if (candidates.length > 0) {
        return {
          status: 'pending_owner_confirm',
          reason: 'name_only_no_phone',
          fullName: parsed.fullName,
          amount: parsed.amount,
          candidates: candidates.map((c) => ({
            id: c.id,
            phone: c.phone,
            fullName: c.fullName,
          })),
          idempotencyKey: parsed.idempotencyKey,
        };
      }

      // No matching customer found by name -> unmatched
      return {
        status: 'unmatched',
        reason: 'name_only_no_phone_no_customer_found',
        fullName: parsed.fullName,
        amount: parsed.amount,
        idempotencyKey: parsed.idempotencyKey,
      };
    }

    // Case C: No phone and no name, or no valid amount
    return {
      status: 'ignored',
      reason: 'no_phone_no_name_or_amount',
      idempotencyKey: parsed.idempotencyKey,
    };
  }
}