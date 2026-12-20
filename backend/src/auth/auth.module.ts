import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { durationToSeconds } from '../common/duration.js';
import { SmsService } from '../sms/sms.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { MeController } from './me.controller.js';
import { OtpService } from './otp.service.js';
import { ConsoleSmsProvider } from './sms/console-sms.provider.js';
import { GeezSmsProvider } from './sms/geezsms-sms.provider.js';
import { SMS_PROVIDER, type SmsProvider } from './sms/sms.provider.js';
import { TokenService } from './token.service.js';

@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        // Seconds: `ms`'s `StringValue` type is not worth a dependency here.
        signOptions: { expiresIn: durationToSeconds(config.get<string>('JWT_ACCESS_TTL'), 900), algorithm: 'HS256' },
        // Pin the algorithm so a token can never switch to "none"/RS256 tricks.
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  controllers: [AuthController, MeController],
  providers: [
    AuthService,
    OtpService,
    TokenService,
    {
      // The only place a concrete SMS sender is chosen. `console` logs the
      // code in development; `geezsms` sends through the shared SmsService.
      provide: SMS_PROVIDER,
      inject: [ConfigService, SmsService],
      useFactory: (config: ConfigService, sms: SmsService): SmsProvider => {
        const provider = (config.get<string>('SMS_PROVIDER') ?? 'console').toLowerCase();
        if (provider === 'console') return new ConsoleSmsProvider();
        if (provider === 'geezsms') return new GeezSmsProvider(sms);
        throw new Error(
          `Unknown SMS_PROVIDER "${provider}". Implemented: console, geezsms.`,
        );
      },
    },
  ],
  exports: [TokenService, OtpService],
})
export class AuthModule {}
