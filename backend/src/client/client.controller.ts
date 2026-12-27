import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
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
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { diskStorage } from 'multer';
import { apiError } from '../common/api-error.js';
import {
  ALLOWED_IMAGE_TYPES,
  hasImageSignature,
  MAX_AVATAR_BYTES,
  UPLOADS_DIR,
} from '../uploads.js';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { SkipTenant } from '../common/decorators/skip-tenant.decorator.js';
import { PaginationQuery } from '../common/dto/pagination.query.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { UserResponse } from '../auth/dto/user.response.js';
import { ClientService } from './client.service.js';
import {
  ClientBusinessQuery,
  ClientCatalogQuery,
  UpdateProfileInput,
} from './dto/client.input.js';
import {
  ClientWalletResponse,
  ClientCategoryResponse,
  JoinedBusinessResponse,
} from './dto/client.response.js';

/** Client app: browse, join, wallet, history, notifications, profile. */
@ApiTags('client-app')
@Controller('client')
export class ClientAppController {
  constructor(private readonly client: ClientService) {}

  @Get('businesses')
  @Roles(Role.CLIENT)
  @ApiOkResponse({
    description:
      'Cursor-paginated ACTIVE businesses with public fields, coin rules and active services (search/category/joined/affordable filters + sorting).',
  })
  businesses(@Req() request: AuthenticatedRequest, @Query() query: ClientBusinessQuery) {
    return this.client.listBusinesses(requireUser(request), query);
  }

  @Get('businesses/categories')
  @Roles(Role.CLIENT)
  @ApiOkResponse({
    type: [ClientCategoryResponse],
    description: 'Canonical business categories with counts among ACTIVE businesses.',
  })
  categories() {
    return this.client.categories();
  }

  @Post('businesses/:businessId/join')
  @Roles(Role.CLIENT)
  @SkipTenant()
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({
    type: JoinedBusinessResponse,
    description: 'Idempotent: joining twice returns the existing wallet.',
  })
  join(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<JoinedBusinessResponse> {
    return this.client.joinBusiness(requireUser(request), businessId);
  }

  @Get('businesses/:businessId/services')
  @Roles(Role.CLIENT)
  @SkipTenant()
  @ApiOkResponse({ description: 'Cursor-paginated ACTIVE services of an active business.' })
  catalog(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: ClientCatalogQuery,
  ) {
    return this.client.catalog(businessId, query);
  }

  @Get('wallets')
  @Roles(Role.CLIENT)
  @ApiOkResponse({ type: [ClientWalletResponse], description: 'Balance per joined business.' })
  wallets(@Req() request: AuthenticatedRequest): Promise<ClientWalletResponse[]> {
    return this.client.wallets(requireUser(request));
  }

  @Get('redemptions')
  @Roles(Role.CLIENT)
  @ApiOkResponse({ description: 'My redemption codes, newest first.' })
  redemptions(@Req() request: AuthenticatedRequest, @Query() query: PaginationQuery) {
    return this.client.redemptions(requireUser(request), query.cursor, query.limit);
  }

  @Get('transactions')
  @Roles(Role.CLIENT)
  @ApiOkResponse({ description: 'My coin history across businesses.' })
  transactions(@Req() request: AuthenticatedRequest, @Query() query: PaginationQuery) {
    return this.client.transactions(requireUser(request), query.cursor, query.limit);
  }

  @Get('notifications')
  @Roles(Role.CLIENT)
  @ApiOkResponse({ description: 'My notifications, newest first.' })
  notifications(@Req() request: AuthenticatedRequest, @Query() query: PaginationQuery) {
    return this.client.notifications(requireUser(request), query.cursor, query.limit);
  }

  @Patch('profile')
  @Roles(Role.CLIENT)
  @ApiOkResponse({ type: UserResponse, description: 'Profile updated.' })
  updateProfile(
    @Req() request: AuthenticatedRequest,
    @Body() input: UpdateProfileInput,
  ) {
    return this.client.updateProfile(requireUser(request), input);
  }

  @Post('profile/avatar')
  @Roles(Role.CLIENT)
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: UPLOADS_DIR,
        filename: (_request, file, callback) => {
          callback(null, `${randomUUID()}${ALLOWED_IMAGE_TYPES[file.mimetype]}`);
        },
      }),
      limits: { fileSize: MAX_AVATAR_BYTES },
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
  @ApiOkResponse({ type: UserResponse, description: 'avatarUrl updated to /uploads/<file>.' })
  async uploadAvatar(
    @Req() request: AuthenticatedRequest,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw apiError(400, 'FILE_REQUIRED', 'Attach an image in the "file" field.');

    const valid = await hasImageSignature(file.path, file.mimetype);
    if (!valid) {
      await unlink(file.path).catch(() => undefined);
      throw apiError(
        400,
        'INVALID_IMAGE',
        'The file is not a valid PNG, JPEG or WebP image.',
      );
    }

    return this.client.setAvatar(requireUser(request), `/uploads/${file.filename}`);
  }

  @Delete('profile/avatar')
  @Roles(Role.CLIENT)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: UserResponse, description: 'Avatar removed.' })
  deleteAvatar(@Req() request: AuthenticatedRequest) {
    return this.client.deleteAvatar(requireUser(request));
  }
}
