import { Module } from '@nestjs/common';
import { StaffManagementController } from './staff-management.controller.js';
import { StaffManagementService } from './staff-management.service.js';

@Module({
  controllers: [StaffManagementController],
  providers: [StaffManagementService],
})
export class StaffManagementModule {}
