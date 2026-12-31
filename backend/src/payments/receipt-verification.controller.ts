import {
  Body,
  Controller,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { Role } from '../generated/prisma/client.js';
import { MAX_EVIDENCE_BYTES } from '../uploads.js';
import {
  VerifyPaymentReceiptInput,
  VerifyPaymentReceiptResponse,
} from './dto/receipt-verification.dto.js';
import { ReceiptVerificationService } from './receipt-verification.service.js';

/**
 * Verify a payment from a photo/screenshot/shared SMS. Owner and staff may
 * submit; the endpoint never awards coins. Verified payments still require
 * the owner's existing Process action.
 */
@ApiTags('payments')
@ApiBearerAuth()
@Controller('businesses/:businessId/payments')
export class ReceiptVerificationController {
  constructor(private readonly verification: ReceiptVerificationService) {}

  @Post('receipt-verify')
  @Roles(Role.OWNER, Role.STAFF)
  @ApiOkResponse({ type: VerifyPaymentReceiptResponse })
  verify(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: VerifyPaymentReceiptInput,
  ): Promise<VerifyPaymentReceiptResponse> {
    return this.verification.verify(requireUser(request), businessId, input);
  }

  @Post('receipt-verify/photo')
  @Roles(Role.OWNER, Role.STAFF)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_EVIDENCE_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'captureType', 'amountEtb', 'idempotencyKey'],
      properties: {
        file: { type: 'string', format: 'binary' },
        captureType: { type: 'string', enum: ['QR', 'OCR', 'MANUAL'] },
        providerId: { type: 'string' },
        amountEtb: { type: 'string' },
        transactionRef: { type: 'string' },
        transactionAt: { type: 'string' },
        transactionDate: { type: 'string' },
        payerName: { type: 'string' },
        payerPhone: { type: 'string' },
        payerAccountMasked: { type: 'string' },
        receiverName: { type: 'string' },
        receiverAccount: { type: 'string' },
        receiptUrl: { type: 'string' },
        customerId: { type: 'string' },
        customerPhone: { type: 'string' },
        customerCode: { type: 'string' },
        inputSource: { type: 'string' },
        idempotencyKey: { type: 'string' },
      },
    },
  })
  @ApiOkResponse({ type: VerifyPaymentReceiptResponse })
  verifyPhoto(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: VerifyPaymentReceiptInput,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<VerifyPaymentReceiptResponse> {
    return this.verification.verify(requireUser(request), businessId, input, file);
  }
}
