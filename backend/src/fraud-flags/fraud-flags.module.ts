import { Module } from '@nestjs/common';
import { FraudFlagsController } from './fraud-flags.controller.js';
import { FraudFlagsService } from './fraud-flags.service.js';

@Module({
  controllers: [FraudFlagsController],
  providers: [FraudFlagsService],
})
export class FraudFlagsModule {}
