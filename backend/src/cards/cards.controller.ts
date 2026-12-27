import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { diskStorage } from 'multer';
import { apiError } from '../common/api-error.js';
import { requireUser } from '../coin-engine/client.controller.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { SkipTenant } from '../common/decorators/skip-tenant.decorator.js';
import { Role } from '../generated/prisma/client.js';
import { ALLOWED_IMAGE_TYPES, hasImageSignature, MAX_IMAGE_BYTES, UPLOADS_DIR } from '../uploads.js';
import { CardsService } from './cards.service.js';
import {
  AssignCardInput,
  AssignCardResponse,
  DeleteCardsResponse,
  GenerateCardsInput,
  PhysicalCardResponse,
  TransferCoinsInput,
  TransferCoinsResponse,
  UpdateAdminCardInput,
  UpdateBusinessLogoInput,
  UpdateCardAmountInput,
  UpdateCardAmountResponse,
  UpdateCardStatusInput,
  UploadCardDesignResponse,
} from './dto/cards.dto.js';

@ApiTags('cards')
@Controller()
export class CardsController {
  constructor(private readonly cards: CardsService) {}

  @Post('admin/businesses/:businessId/cards/generate')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: [PhysicalCardResponse] })
  generate(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: GenerateCardsInput,
  ): Promise<PhysicalCardResponse[]> {
    return this.cards.generateBatch(requireUser(request), businessId, input);
  }

  @Post('admin/cards/upload-design')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: UPLOADS_DIR,
        filename: (_request, file, callback) => {
          callback(null, `card-${randomUUID()}${ALLOWED_IMAGE_TYPES[file.mimetype]}`);
        },
      }),
      limits: { fileSize: MAX_IMAGE_BYTES },
      fileFilter: (_request, file, callback) => {
        if (!ALLOWED_IMAGE_TYPES[file.mimetype]) {
          callback(new BadRequestException('Only PNG, JPEG or WebP images are allowed.'), false);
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
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: UploadCardDesignResponse })
  async uploadDesign(
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<UploadCardDesignResponse> {
    if (!file) throw apiError(400, 'FILE_REQUIRED', 'Attach an image in the "file" field.');
    const valid = await hasImageSignature(file.path, file.mimetype);
    if (!valid) {
      await unlink(file.path).catch(() => undefined);
      throw apiError(400, 'INVALID_IMAGE', 'The file is not a valid PNG, JPEG or WebP image.');
    }
    return { imageUrl: `/uploads/${file.filename}` };
  }

  @Get('admin/businesses/:businessId/cards')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: [PhysicalCardResponse] })
  listForAdmin(
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<PhysicalCardResponse[]> {
    return this.cards.listForAdmin(businessId);
  }

  @Patch('admin/businesses/:businessId/cards/logo')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Updates the business logo displayed on physical cards.' })
  updateBusinessLogo(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: UpdateBusinessLogoInput,
  ): Promise<{ logoUrl: string | null }> {
    return this.cards.updateBusinessLogo(requireUser(request), businessId, input.logoUrl ?? null);
  }

  @Patch('admin/businesses/:businessId/cards/:cardId')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: PhysicalCardResponse })
  updateAdminCard(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('cardId', ParseUUIDPipe) cardId: string,
    @Body() input: UpdateAdminCardInput,
  ): Promise<PhysicalCardResponse> {
    return this.cards.updateAdminCard(requireUser(request), businessId, cardId, input);
  }

  @Delete('admin/businesses/:businessId/cards/:cardId')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: DeleteCardsResponse })
  deleteAdminCard(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('cardId', ParseUUIDPipe) cardId: string,
  ): Promise<DeleteCardsResponse> {
    return this.cards.deleteAdminCard(requireUser(request), businessId, cardId);
  }

  @Delete('admin/businesses/:businessId/cards')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: DeleteCardsResponse })
  deleteAllAdminCards(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<DeleteCardsResponse> {
    return this.cards.deleteAllAdminCards(requireUser(request), businessId);
  }

  @Get('businesses/:businessId/cards')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: [PhysicalCardResponse] })
  listForOwner(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<PhysicalCardResponse[]> {
    return this.cards.listForOwner(requireUser(request), businessId);
  }

  @Post('businesses/:businessId/cards/assign')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: AssignCardResponse })
  assign(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: AssignCardInput,
  ): Promise<AssignCardResponse> {
    return this.cards.assignCard(requireUser(request), businessId, input);
  }

  @Patch('businesses/:businessId/cards/:cardId/status')
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @ApiOkResponse({ type: PhysicalCardResponse })
  updateStatus(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('cardId', ParseUUIDPipe) cardId: string,
    @Body() input: UpdateCardStatusInput,
  ): Promise<PhysicalCardResponse> {
    return this.cards.updateStatus(requireUser(request), businessId, cardId, input);
  }

  @Patch('businesses/:businessId/cards/:cardId/amount')
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @ApiOkResponse({ type: UpdateCardAmountResponse })
  updateAmount(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('cardId', ParseUUIDPipe) cardId: string,
    @Body() input: UpdateCardAmountInput,
  ): Promise<UpdateCardAmountResponse> {
    return this.cards.updateAmount(requireUser(request), businessId, cardId, input);
  }

  @Post('client/transfers')
  @Roles(Role.CLIENT)
  // The client acts only on their own wallet rows (every query in
  // transferCoins is scoped by user.sub), so — like join/catalog — this route
  // skips the global business-ownership check: canAccessBusiness is false for
  // every CLIENT by design and would reject the route before it runs.
  @SkipTenant()
  @ApiOkResponse({ type: TransferCoinsResponse })
  transfer(
    @Req() request: AuthenticatedRequest,
    @Body() input: TransferCoinsInput,
  ): Promise<TransferCoinsResponse> {
    return this.cards.transferCoins(requireUser(request), input);
  }
}
