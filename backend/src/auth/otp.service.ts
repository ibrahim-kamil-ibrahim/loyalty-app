import { createHash, randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { apiError } from '../common/api-error.js';
import { durationToSeconds } from '../common/duration.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SMS_PROVIDER, type SmsProvider } from './sms/sms.provider.js';

/** Wrong guesses a code survives before it is burned. */
export const MAX_OTP_ATTEMPTS = 5;
/** Codes a phone number may request per window (silently ignored beyond). */
export const OTP_REQUESTS_PER_WINDOW = 5;
export const OTP_REQUEST_WINDOW_MS = 10 * 60 * 1_000;

/**
 * Phone + one-time-code flow used by clients and staff.
 *
 * Codes are 6 digits, TTL 5 minutes by default, stored **hashed**
 * (`otp_codes.code_hash`) and single-use: claiming is a conditional update, so
 * a concurrent replay loses the race and gets 422 `OTP_INVALID`.
 */
@Injectable()
export class OtpService {
  private readonly ttlSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
    config: ConfigService,
  ) {
    this.ttlSeconds = durationToSeconds(config.get<string>('OTP_TTL_SECONDS'), 300);
  }

  /**
   * Issues and sends a code. Always resolves for unknown/suspended accounts —
   * callers must not be able to probe which phone numbers are registered.
   */
  async request(phone: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { phone },
      select: { status: true },
    });

    if (!user || user.status !== 'ACTIVE') {
      // Deliberately silent: no row, no message, same response as success.
      return;
    }

    // Per-phone cap on top of the per-IP throttling: stops SMS bombing a
    // number from many IPs. Silent for the same enumeration-safety reason.
    const recent = await this.prisma.otpCode.count({
      where: { phone, createdAt: { gte: new Date(Date.now() - OTP_REQUEST_WINDOW_MS) } },
    });
    if (recent >= OTP_REQUESTS_PER_WINDOW) return;

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');

    await this.prisma.otpCode.create({
      data: {
        phone,
        codeHash: this.hash(phone, code),
        expiresAt: new Date(Date.now() + this.ttlSeconds * 1_000),
      },
    });

    await this.sms.send(
      phone,
      `Your loyalty verification code is ${code}. Valid for ${Math.round(this.ttlSeconds / 60)} minutes.`,
    );
  }

  /** Validates and burns the newest code for `phone`. Throws 422 on failure. */
  async verify(phone: string, code: string): Promise<void> {
    const latest = await this.prisma.otpCode.findFirst({
      where: { phone, used: false },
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
          where: { phone, used: false },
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

    // Burn any older outstanding codes for this phone.
    await this.prisma.otpCode.updateMany({
      where: { phone, used: false },
      data: { used: true },
    });
  }

  private hash(phone: string, code: string): string {
    return createHash('sha256').update(`${phone}:${code}`).digest('hex');
  }
}
