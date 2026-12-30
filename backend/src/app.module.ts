import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminModule } from './admin/admin.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { BusinessesModule } from './businesses/businesses.module.js';
import { CampaignsModule } from './campaigns/campaigns.module.js';
import { CardsModule } from './cards/cards.module.js';
import { ClientModule } from './client/client.module.js';
import { CoinEngineModule } from './coin-engine/coin-engine.module.js';
import { CoinRulesModule } from './coin-rules/coin-rules.module.js';
import { TranslationsModule } from './translations/translations.module.js';
import { ThrottlerExceptionFilter } from './common/filters/throttler-exception.filter.js';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard.js';
import { RolesGuard } from './common/guards/roles.guard.js';
import { TenantGuard } from './common/guards/tenant.guard.js';
import { CustomersModule } from './customers/customers.module.js';
import { FraudFlagsModule } from './fraud-flags/fraud-flags.module.js';
import { HealthModule } from './health/health.module.js';
import { IncomeExpenseModule } from './income-expense/income-expense.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { PrivacyModule } from './privacy/privacy.module.js';
import { PushModule } from './push/push.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { ServicesModule } from './services/services.module.js';
import { SmsModule } from './sms/sms.module.js';
import { StaffManagementModule } from './staff-management/staff-management.module.js';
import { StaffShiftModule } from './staff-shift/staff-shift.module.js';
import { SubscriptionsModule } from './subscriptions/subscriptions.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';
import { TransactionsModule } from './transactions/transactions.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['.env'],
    }),
    ThrottlerModule.forRoot({ throttlers: [{ name: 'default', limit: 100, ttl: 60_000 }] }),
    PrismaModule,
    AuditModule,
    TenancyModule,
    SmsModule,
    PushModule,
    AuthModule,
    CoinEngineModule,
    BusinessesModule,
    CoinRulesModule,
    CardsModule,
    ServicesModule,
    CampaignsModule,
    StaffManagementModule,
    StaffShiftModule,
    CustomersModule,
    TransactionsModule,
    ReportsModule,
    SubscriptionsModule,
    FraudFlagsModule,
    AdminModule,
    ClientModule,
    PrivacyModule,
    PaymentsModule,
    IncomeExpenseModule,
    HealthModule,
    TranslationsModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: ThrottlerExceptionFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: TenantGuard },
  ],
})
export class AppModule {}