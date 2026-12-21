import {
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
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { BusinessesService } from './businesses.service.js';
import { AdminBusinessQuery } from './dto/admin-business.query.js';
import { BusinessResponse } from './dto/business.response.js';
import { RegisterBusinessInput } from './dto/register-business.input.js';
import { UpdateBusinessInput } from './dto/update-business.input.js';

/** Super admin: register, approve, suspend and browse businesses. */
@ApiTags('admin-businesses')
@Controller('admin/businesses')
export class AdminBusinessesController {
  constructor(private readonly businesses: BusinessesService) {}

  @Post()
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: BusinessResponse, description: 'Business registered as PENDING.' })
  register(
    @Req() request: AuthenticatedRequest,
    @Body() input: RegisterBusinessInput,
  ): Promise<BusinessResponse> {
    return this.businesses.register(requireUser(request), input);
  }

  @Get()
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Cursor-paginated list of all businesses.' })
  list(@Query() query: AdminBusinessQuery) {
    return this.businesses.list(query);
  }

  @Patch(':businessId')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: BusinessResponse })
  adminUpdate(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: UpdateBusinessInput,
  ): Promise<BusinessResponse> {
    return this.businesses.adminUpdate(requireUser(request), businessId, input);
  }

  @Delete(':businessId')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description: 'Business deleted along with its transactions and related records.',
  })
  adminRemove(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<void> {
    return this.businesses.adminRemove(requireUser(request), businessId);
  }

  @Post(':businessId/approve')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BusinessResponse })
  approve(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<BusinessResponse> {
    return this.businesses.approve(requireUser(request), businessId);
  }

  @Post(':businessId/suspend')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BusinessResponse })
  suspend(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<BusinessResponse> {
    return this.businesses.suspend(requireUser(request), businessId);
  }
}
