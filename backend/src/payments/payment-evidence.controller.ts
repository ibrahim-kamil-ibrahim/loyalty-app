import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { createReadStream } from 'node:fs';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { Role } from '../generated/prisma/client.js';
import {
  ALLOWED_EVIDENCE_IMAGE_TYPES,
  MAX_EVIDENCE_BYTES,
} from '../uploads.js';
import {
  CropPaymentEvidenceInput,
  ProcessPaymentEvidenceInput,
  UploadPaymentEvidenceInput,
  type PaymentEvidenceListResponse,
  type PaymentEvidenceResponse,
  type UploadPaymentEvidenceResponse,
} from './dto/payment-evidence.dto.js';
import { PaymentEvidenceService } from './payment-evidence.service.js';

/**
 * Optional customer-side EBirr RECEIVED-SMS screenshot evidence.
 * Owner/Admin-only: CLIENT and STAFF roles are rejected by RolesGuard before
 * reaching the service. These routes never create payments and never change
 * payment or reward status.
 */
@ApiTags('payments')
@ApiBearerAuth()
@Controller('businesses/:businessId/payments')
export class PaymentEvidenceController {
  constructor(private readonly evidence: PaymentEvidenceService) {}

  @Post(':paymentId/evidence')
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_EVIDENCE_BYTES },
      fileFilter: (_request, file, callback) => {
        if (!ALLOWED_EVIDENCE_IMAGE_TYPES[file.mimetype]) {
          callback(new BadRequestException('Only PNG or JPEG screenshots are allowed.'), false);
          return;
        }
        callback(null, true);
      },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        evidenceRole: {
          type: 'string',
          enum: ['CUSTOMER_PAYER_EVIDENCE', 'OWNER_RECEIVER_EVIDENCE'],
        },
      },
    },
  })
  @ApiOkResponse({ description: 'Stores an optional customer screenshot evidence row.' })
  upload(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() input: UploadPaymentEvidenceInput,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<UploadPaymentEvidenceResponse> {
    return this.evidence.upload(requireUser(request), businessId, paymentId, file, input ?? {});
  }

  @Get(':paymentId/evidence')
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Evidence history and aggregate evidence status.' })
  list(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ): Promise<PaymentEvidenceListResponse> {
    return this.evidence.list(requireUser(request), businessId, paymentId);
  }

  @Post(':paymentId/evidence/process')
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Runs OCR and comparison on the uploaded screenshot.' })
  process(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() input: ProcessPaymentEvidenceInput,
  ): Promise<PaymentEvidenceResponse> {
    return this.evidence.process(requireUser(request), businessId, paymentId, input ?? {});
  }

  @Post(':paymentId/evidence/:evidenceId/crop')
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Crops the stored evidence image in place and reruns OCR.' })
  crop(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Param('evidenceId', ParseUUIDPipe) evidenceId: string,
    @Body() input: CropPaymentEvidenceInput,
  ): Promise<PaymentEvidenceResponse> {
    return this.evidence.crop(requireUser(request), businessId, paymentId, evidenceId, input);
  }

  @Get(':paymentId/evidence/:evidenceId/image')
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Authenticated private screenshot bytes.' })
  async image(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Param('evidenceId', ParseUUIDPipe) evidenceId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const image = await this.evidence.getImage(
      requireUser(request),
      businessId,
      paymentId,
      evidenceId,
    );
    response.setHeader('Content-Type', image.mimeType);
    response.setHeader('Content-Length', String(image.size));
    response.setHeader('Content-Disposition', `inline; filename="${image.filename}"`);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(createReadStream(image.streamPath));
  }
}
