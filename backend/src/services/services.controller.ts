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
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { Role } from '../generated/prisma/client.js';
import { apiError } from '../common/api-error.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { ALLOWED_IMAGE_TYPES, hasImageSignature, MAX_IMAGE_BYTES, UPLOADS_DIR } from '../uploads.js';
import { CreateServiceInput, UpdateServiceInput } from './dto/service.input.js';
import { ServiceQuery, ServiceResponse } from './dto/service.response.js';
import { ServicesService } from './services.service.js';

/** Owner: full service catalog management, including image upload. */
@ApiTags('services')
@Controller('businesses/:businessId/services')
export class ServicesController {
  constructor(private readonly services: ServicesService) {}

  @Get()
  @Roles(Role.OWNER)
  @ApiOkResponse({ description: 'Cursor-paginated services (all statuses).' })
  list(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: ServiceQuery,
  ) {
    return this.services.list(requireUser(request), businessId, query);
  }

  @Post()
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: ServiceResponse })
  create(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: CreateServiceInput,
  ): Promise<ServiceResponse> {
    return this.services.create(requireUser(request), businessId, input);
  }

  @Patch(':serviceId')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: ServiceResponse })
  update(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('serviceId', ParseUUIDPipe) serviceId: string,
    @Body() input: UpdateServiceInput,
  ): Promise<ServiceResponse> {
    return this.services.update(requireUser(request), businessId, serviceId, input);
  }

  @Delete(':serviceId')
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async remove(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('serviceId', ParseUUIDPipe) serviceId: string,
  ): Promise<void> {
    await this.services.remove(requireUser(request), businessId, serviceId);
  }

  @Post(':serviceId/image')
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: UPLOADS_DIR,
        filename: (_request, file, callback) => {
          callback(null, `${randomUUID()}${ALLOWED_IMAGE_TYPES[file.mimetype]}`);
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
  @ApiOkResponse({ type: ServiceResponse, description: 'imageUrl updated to /uploads/<file>.' })
  uploadImage(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('serviceId', ParseUUIDPipe) serviceId: string,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<ServiceResponse> {
    if (!file) throw apiError(400, 'FILE_REQUIRED', 'Attach an image in the "file" field.');

    return (async () => {
      // The declared MIME type is client input: verify the actual bytes.
      const valid = await hasImageSignature(file.path, file.mimetype);
      if (!valid) {
        await unlink(file.path).catch(() => undefined);
        throw apiError(
          400,
          'INVALID_IMAGE',
          'The file is not a valid PNG, JPEG or WebP image.',
        );
      }

      return this.services.setImage(
        requireUser(request),
        businessId,
        serviceId,
        `/uploads/${file.filename}`,
      );
    })();
  }
}
