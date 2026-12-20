import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ScheduleModule } from '@nestjs/schedule';
import { AuthModule } from '../auth/auth.module.js';
import { ClientController } from './client.controller.js';
import { ClientQrService } from './client-qr.service.js';
import { EarnService } from './earn.service.js';
import { ExpiryService } from './expiry.service.js';
import { FraudService } from './fraud.service.js';
import { RedemptionService } from './redemption.service.js';
import { StaffController } from './staff.controller.js';

/**
 * The coin engine: everything that moves coins.
 *
 * Invariants it enforces: balances only change together with a `transactions`
 * row (same DB transaction), wallets never go negative, codes are single-use,
 * and every mutation writes an audit row.
 */
@Module({
  imports: [
    ScheduleModule.forRoot(),
    // No default secret: the QR service passes its own secret per call.
    JwtModule.register({}),
    AuthModule,
  ],
  controllers: [ClientController, StaffController],
  providers: [ClientQrService, EarnService, RedemptionService, FraudService, ExpiryService],
})
export class CoinEngineModule {}
