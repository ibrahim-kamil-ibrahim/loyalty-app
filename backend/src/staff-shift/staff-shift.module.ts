import { Module } from '@nestjs/common';
import { StaffShiftController } from './staff-shift.controller.js';
import { StaffShiftService } from './staff-shift.service.js';

@Module({
  controllers: [StaffShiftController],
  providers: [StaffShiftService],
})
export class StaffShiftModule {}
