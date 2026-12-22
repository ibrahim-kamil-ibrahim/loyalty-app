import { HttpStatus, Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import type { Language, Role, UserStatus } from '../generated/prisma/client.js';
import { apiError } from '../common/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CONSENT_VERSION } from '../privacy/consent.js';
import type { RegisterClientInput } from './dto/register-client.input.js';
import type { LoginInput } from './dto/login.input.js';
import { OtpRequestedResponse, TokenResponse } from './dto/token.response.js';
import { MeResponse, toUserResponse, type UserResponse } from './dto/user.response.js';
import { OtpService } from './otp.service.js';
import { TokenService } from './token.service.js';

/**
 * Hash of a random value. Verified against when the account has no password,
 * so a login attempt for a missing user costs the same as a wrong password and
 * email addresses cannot be enumerated by timing.
 */
const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$gREEtMbyum+XJfHwUSjtSQ$qc4LUbtgjKGeelzxD1fcnOafHUzEGIrPmVfmNvtPNm8';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly otp: OtpService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
  ) {}

  /** Self-service sign-up. Always creates a CLIENT — never trusts the body. */
  async registerClient(input: RegisterClientInput): Promise<UserResponse> {
    try {
      const user = await this.prisma.user.create({
        data: {
          phone: input.phone,
          fullName: input.fullName,
          email: input.email ?? null,
          language: input.language ?? 'EN',
          role: 'CLIENT',
          status: 'ACTIVE',
          passwordHash: await hash(input.password),
          // Consent is recorded, not just checked in the DTO.
          consentedAt: new Date(),
          consentVersion: CONSENT_VERSION,
        },
      });

      this.audit.record({
        actorId: user.id,
        action: 'user.registered',
        entity: 'user',
        entityId: user.id,
        metadata: { role: user.role, language: user.language },
      });

      return toUserResponse(user);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw apiError(
          HttpStatus.CONFLICT,
          'PHONE_ALREADY_REGISTERED',
          'An account with this phone number already exists.',
        );
      }
      throw error;
    }
  }

  /** Phone + OTP sign-in (clients and staff). Same response for every phone. */
  async requestOtp(phone: string): Promise<OtpRequestedResponse> {
    await this.otp.request(phone);
    return { sent: true };
  }

  /** Exchanges a valid code for a token pair, creating or claiming a CLIENT when needed. */
  async verifyOtp(
    phone: string,
    code: string,
    acceptedTerms?: boolean,
    language?: Language,
  ): Promise<TokenResponse> {
    await this.otp.verify(phone, code, 'LOGIN');

    const now = new Date();
    let user = await this.prisma.user.findUnique({ where: { phone } });
    let claimedExistingCoins: number | undefined;
    let claimedBusinessesCount: number | undefined;

    if (!user) {
      if (acceptedTerms !== true) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'TERMS_REQUIRED',
          'You must accept the Terms of Use and Privacy Policy to create an account.',
        );
      }

      user = await this.prisma.user.create({
        data: {
          phone,
          fullName: null,
          passwordHash: null,
          role: 'CLIENT',
          status: 'ACTIVE',
          language: language ?? 'EN',
          phoneVerifiedAt: now,
          claimedAt: now,
          consentedAt: now,
          consentVersion: CONSENT_VERSION,
        },
      });

      this.audit.record({
        actorId: user.id,
        action: 'user.registered',
        entity: 'user',
        entityId: user.id,
        metadata: { role: user.role, language: user.language, method: 'otp' },
      });
    } else if (user.status !== 'ACTIVE') {
      throw apiError(
        HttpStatus.FORBIDDEN,
        'ACCOUNT_UNAVAILABLE',
        'This account cannot sign in.',
      );
    } else if (user.claimedAt == null) {
      if (user.role !== 'CLIENT') {
        throw apiError(
          HttpStatus.FORBIDDEN,
          'ACCOUNT_UNAVAILABLE',
          'This account cannot sign in.',
        );
      }
      if (acceptedTerms !== true) {
        throw apiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'TERMS_REQUIRED',
          'You must accept the Terms of Use and Privacy Policy to claim your account.',
        );
      }

      user = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          claimedAt: now,
          phoneVerifiedAt: now,
          consentedAt: now,
          consentVersion: CONSENT_VERSION,
          ...(language ? { language } : {}),
        },
      });

      this.audit.record({
        actorId: user.id,
        action: 'user.claimed',
        entity: 'user',
        entityId: user.id,
        metadata: { method: 'otp', createdByBusinessId: user.createdByBusinessId },
      });

      const existingWallets = await this.prisma.coinWallet.findMany({
        where: { customerId: user.id },
        select: { balance: true },
      });
      claimedBusinessesCount = existingWallets.length;
      claimedExistingCoins = existingWallets.reduce((sum, w) => sum + w.balance, 0);

      if (claimedExistingCoins > 0) {
        await this.prisma.notification.create({
          data: {
            userId: user.id,
            title: 'Welcome! You already have coins',
            body: `Your account is now active with ${claimedExistingCoins} coins waiting across ${claimedBusinessesCount} business(es).`,
          },
        });
      }
    } else if (!user.phoneVerifiedAt) {
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: { phoneVerifiedAt: now },
      });
    }

    this.audit.record({
      actorId: user.id,
      action: 'auth.login',
      entity: 'user',
      entityId: user.id,
      metadata: { method: 'otp', role: user.role },
    });

    const tokens = await this.issue(user);
    if (claimedExistingCoins !== undefined) {
      tokens.claimedExistingCoins = claimedExistingCoins;
    }
    if (claimedBusinessesCount !== undefined) {
      tokens.claimedBusinessesCount = claimedBusinessesCount;
    }
    return tokens;
  }

  /** Phone (mobile) or email (web) + password sign-in, for every role. */
  async login(input: LoginInput): Promise<TokenResponse> {
    const user = await this.prisma.user.findFirst({
      where: input.phone ? { phone: input.phone } : { email: input.email },
    });

    let passwordOk = false;
    try {
      passwordOk = await verify(user?.passwordHash ?? DUMMY_PASSWORD_HASH, input.password);
    } catch {
      passwordOk = false;
    }

    if (!user || !user.passwordHash || !passwordOk) {
      this.audit.record({
        actorId: user?.id ?? null,
        action: 'auth.login_failed',
        entity: 'user',
        entityId: user?.id ?? null,
        metadata: { method: 'password', reason: 'INVALID_CREDENTIALS' },
      });
      throw apiError(
        HttpStatus.UNAUTHORIZED,
        'INVALID_CREDENTIALS',
        'The phone number, email or password is incorrect.',
      );
    }

    if (user.status !== 'ACTIVE') {
      this.audit.record({
        actorId: user.id,
        action: 'auth.login_failed',
        entity: 'user',
        entityId: user.id,
        metadata: { method: 'password', reason: 'ACCOUNT_SUSPENDED' },
      });
      throw apiError(HttpStatus.FORBIDDEN, 'ACCOUNT_SUSPENDED', 'This account is suspended.');
    }

    this.audit.record({
      actorId: user.id,
      action: 'auth.login',
      entity: 'user',
      entityId: user.id,
      metadata: { method: 'password', role: user.role },
    });

    return this.issue(user);
  }

  /** Rotates a refresh token: the presented row is revoked, a new pair issued. */
  async refresh(rawRefreshToken: string): Promise<TokenResponse> {
    const tokenHash = this.tokens.hashToken(rawRefreshToken);
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });

    if (!stored || stored.revokedAt || stored.expiresAt.getTime() <= Date.now()) {
      throw apiError(
        HttpStatus.UNAUTHORIZED,
        'INVALID_REFRESH_TOKEN',
        'Refresh token is invalid or expired.',
      );
    }

    const user = await this.prisma.user.findUnique({ where: { id: stored.userId } });
    if (!user || user.status !== 'ACTIVE') {
      throw apiError(
        HttpStatus.UNAUTHORIZED,
        'INVALID_REFRESH_TOKEN',
        'Refresh token is invalid or expired.',
      );
    }

    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });

    return this.issue(user);
  }

  /** GET /me — profile plus the businesses this user is bound to. */
  async me(userId: string): Promise<MeResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        ownedBusinesses: { select: { id: true, name: true, status: true } },
        staffProfiles: { select: { businessId: true, status: true } },
      },
    });

    if (!user) {
      throw apiError(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'User not found.');
    }

    const staffProfile = user.staffProfiles.find((row) => row.status === 'ACTIVE');

    return {
      ...toUserResponse(user),
      ownedBusinesses: user.ownedBusinesses.map((business) => ({
        id: business.id,
        name: business.name,
        status: business.status,
      })),
      staffBusinessId: staffProfile?.businessId ?? null,
    };
  }

  private async issue(user: {
    id: string;
    phone: string;
    email: string | null;
    fullName?: string | null;
    bio?: string | null;
    avatarUrl?: string | null;
    role: Role;
    status: UserStatus;
    language: Language;
    createdAt: Date;
  }): Promise<TokenResponse> {
    const pair = await this.tokens.issueTokens({ sub: user.id, role: user.role, phone: user.phone });

    return {
      ...pair,
      tokenType: 'Bearer',
      user: toUserResponse(user),
    };
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';
}
