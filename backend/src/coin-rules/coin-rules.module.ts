import { Module } from '@nestjs/common';
import { CoinRulesController } from './coin-rules.controller.js';
import { CoinRulesService } from './coin-rules.service.js';

@Module({
  controllers: [CoinRulesController],
  providers: [CoinRulesService],
})
export class CoinRulesModule {}
