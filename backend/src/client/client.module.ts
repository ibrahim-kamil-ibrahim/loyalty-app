import { Module } from '@nestjs/common';
import { ClientAppController } from './client.controller.js';
import { ClientService } from './client.service.js';

@Module({
  controllers: [ClientAppController],
  providers: [ClientService],
})
export class ClientModule {}
