import { createHash, randomInt } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { apiError } from '../common/api-error.js';
import { durationToSeconds } from '../common/duration.js';
import { startOfDayAddis } from '../coin-engine/addis-time.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { formatLoginOtpSms, formatRedeemOtpSms } from '../sms/sms-templates.js';
import { SMS_PROVIDER, type SmsProvider } from './sms/sms.provider.js';

export type OtpPurpose = 'LOGIN' | 'REDEEM';

export type RedeemOtpContext = {
  businessName?: string | null;
  priceCoins: number;
  serviceName: string;
};

/** Wrong guesses a code survives before it is burned. */
export const MAX_OTP_ATTEMPTS = 5;
/** Codes a phone number may request per window (silently ignored beyond). */
export const OTP_REQUESTS_PER_WINDOW = 5;
export const OTP_REQUEST_WINDOW_MS = 10 * 60 * 1_000;
/** Redeem-by-phone OTP cooldown and hourly cap. */
export const REDEEM_OTP_COOLDOWN_MS = 60 * 1_000;
export const REDEEM_OTP_HOURLY_CAP = 5;
export const REDEEM_OTP_HOUR_MS = 60 * 60 * 1_000;

/**
 * Phone + one-time-code flow used by clients and staff.
 *
 * Codes are 6 digits, TTL 5 minutes by default, stored **hashed**
 * (`otp_codes.code_hash`) and single-use: claiming is a conditional update, so
 * a concurrent replay loses the race and gets 422 `OTP_INVALID`.
 */
@Injectable()
export class OtpService {
  readonly ttlSeconds: number;
  private readonly dailyCap: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
    config: ConfigService,
  ) {
    this.ttlSeconds = durationToSeconds(config.get<string>('OTP_TTL_SECONDS'), 300);
    const rawCap = Number(config.get<string>('SMS_OTP_DAILY_CAP') ?? '1000');
    this.dailyCap = Number.isFinite(rawCap) && rawCap > 0 ? Math.floor(rawCap) : 1000;
  }

  /**
   * Issues and sends a LOGIN/SIGNUP code. Always resolves for unknown/suspended
   * accounts — callers must not be able to probe which phone numbers exist.
   */
  async request(phone: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { phone },
      select: { status: true },
    });

    if (user && user.status !== 'ACTIVE') {
      // Deliberately silent: no row, no message, same response as success.
      return;
    }

    // Per-phone cap on top of the per-IP throttling: stops SMS bombing a
    // number from many IPs. Silent for the same enumeration-safety reason.
    const recent = await this.prisma.otpCode.count({
      where: {
        phone,
        purpose: 'LOGIN',
        createdAt: { gte: new Date(Date.now() - OTP_REQUEST_WINDOW_MS) },
      },
    });
    if (recent >= OTP_REQUESTS_PER_WINDOW) return;

    const todayCount = await this.prisma.otpCode.count({
      where: { createdAt: { gte: startOfDayAddis(new Date()) } },
    });
    if (todayCount >= this.dailyCap) return;

    await this.issueAndSend(phone, 'LOGIN');
  }

  /**
   * Issues and sends a transactional REDEEM OTP for an app-less/unclaimed
   * customer. Enforces 60s cooldown, 5/hour per phone, and global daily cap.
   */
  async requestRedeemOtp(phone: string, context: RedeemOtpContext): Promise<void> {
    const now = Date.now();
    const latest = await this.prisma.otpCode.findFirst({
      where: { phone, purpose: 'REDEEM' },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (latest && now - latest.createdAt.getTime() < REDEEM_OTP_COOLDOWN_MS) {
      throw apiError(
        HttpStatus.TOO_MANY_REQUESTS,
        'OTP_COOLDOWN',
        'Please wait 60 seconds before requesting another redemption code.',
      );
    }

    const hourlyCount = await this.prisma.otpCode.count({
      where: {
        phone,
        purpose: 'REDEEM',
        createdAt: { gte: new Date(now - REDEEM_OTP_HOUR_MS) },
      },
    });
    if (hourlyCount >= REDEEM_OTP_HOURLY_CAP) {
      throw apiError(
        HttpStatus.TOO_MANY_REQUESTS,
        'OTP_RATE_LIMITED',
        'Too many redemption code requests for this phone. Try again later.',
      );
    }

    const todayCount = await this.prisma.otpCode.count({
      where: { createdAt: { gte: startOfDayAddis(new Date()) } },
    });
    if (todayCount >= this.dailyCap) {
      throw apiError(
        HttpStatus.TOO_MANY_REQUESTS,
        'SMS_DAILY_CAP_REACHED',
        'Daily SMS OTP limit reached. Try again tomorrow.',
      );
    }

    await this.issueAndSend(phone, 'REDEEM', context);
  }

  private async issueAndSend(
    phone: string,
    purpose: OtpPurpose,
    context?: RedeemOtpContext,
  ): Promise<void> {
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');

    await this.prisma.otpCode.create({
      data: {
        phone,
        purpose,
        codeHash: this.hash(phone, code),
        expiresAt: new Date(Date.now() + this.ttlSeconds * 1_000),
      },
    });

    const minutes = Math.round(this.ttlSeconds / 60);
    let body: string;
    if (purpose === 'REDEEM') {
      if (!context) {
        throw new Error('Redeem OTP requires businessName/priceCoins/serviceName context.');
      }
      body = formatRedeemOtpSms({
        businessName: context.businessName,
        code,
        priceCoins: context.priceCoins,
        serviceName: context.serviceName,
        minutes,
      });
    } else {
      body = formatLoginOtpSms({ code, minutes });
    }

    await this.sms.send(phone, body);
  }

  /** Validates and burns the newest code for `phone` and `purpose`. Throws 422 on failure. */
  async verify(phone: string, code: string, purpose: OtpPurpose = 'LOGIN'): Promise<void> {
    const latest = await this.prisma.otpCode.findFirst({
      where: { phone, purpose, used: false },
      orderBy: { createdAt: 'desc' },
    });

    if (!latest) {
      throw apiError(422, 'OTP_INVALID', 'Verification code is invalid or already used.');
    }

    if (latest.expiresAt.getTime() <= Date.now()) {
      throw apiError(422, 'OTP_EXPIRED', 'Verification code has expired.');
    }

    if (latest.codeHash !== this.hash(phone, code)) {
      // Brute-force protection: a code dies after a handful of wrong guesses,
      // so 6 digits cannot be enumerated within the 5-minute window.
      const updated = await this.prisma.otpCode.update({
        where: { id: latest.id },
        data: { attempts: { increment: 1 } },
      });
      if (updated.attempts >= MAX_OTP_ATTEMPTS) {
        await this.prisma.otpCode.updateMany({
          where: { phone, purpose, used: false },
          data: { used: true },
        });
        throw apiError(
          422,
          'OTP_TOO_MANY_ATTEMPTS',
          'Too many wrong attempts. Request a new code.',
        );
      }
      throw apiError(422, 'OTP_INVALID', 'Verification code is invalid or already used.');
    }

    // Conditional claim: only one concurrent verifier can win this update.
    const claimed = await this.prisma.otpCode.updateMany({
      where: { id: latest.id, used: false },
      data: { used: true },
    });
    if (claimed.count !== 1) {
      throw apiError(422, 'OTP_INVALID', 'Verification code is invalid or already used.');
    }

    // Burn any older outstanding codes for this phone and purpose.
    await this.prisma.otpCode.updateMany({
      where: { phone, purpose, used: false },
      data: { used: true },
    });
  }

  private hash(phone: string, code: string): string {
    return createHash('sha256').update(`${phone}:${code}`).digest('hex');
  }
}
