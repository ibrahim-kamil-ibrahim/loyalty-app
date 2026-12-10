import { Body, Controller, Delete, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { RegisterDeviceInput, UnregisterDeviceInput } from './dto/device.input.js';
import { PushService } from './push.service.js';

/** Device registration for push notifications (any signed-in user). */
@ApiTags('notifications')
@Controller('notifications/devices')
export class DeviceController {
  constructor(private readonly push: PushService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ description: 'Device token registered for this user.' })
  async register(
    @Req() request: AuthenticatedRequest,
    @Body() input: RegisterDeviceInput,
  ): Promise<{ registered: true }> {
    await this.push.registerDevice(requireUser(request).sub, input);
    return { registered: true };
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Token removed (call it on sign-out).' })
  async unregister(
    @Req() request: AuthenticatedRequest,
    @Body() input: UnregisterDeviceInput,
  ): Promise<void> {
    await this.push.unregisterDevice(requireUser(request).sub, input.token);
  }
}
