import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service.js';
import { durationToSeconds } from '../common/duration.js';
import type { AuthUser } from '../common/auth.types.js';
import { Role } from '../generated/prisma/client.js';

export type TokenPair = {
  accessToken: string;
  /** Opaque, 256-bit random. Only its SHA-256 hash is stored. */
  refreshToken: string;
  /** Access-token lifetime in seconds (for clients' countdown UI). */
  expiresIn: number;
};

export type IssueableUser = Pick<AuthUser, 'sub' | 'role' | 'phone'>;

/**
 * Access tokens are signed JWTs (15 min by default); refresh tokens are opaque
 * random strings stored hashed in `refresh_tokens` so they can be revoked and
 * rotated (CLAUDE.md §Security and auth).
 */
@Injectable()
export class TokenService {
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlSeconds: number;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.accessTtlSeconds = durationToSeconds(config.get<string>('JWT_ACCESS_TTL'), 900);
    this.refreshTtlSeconds = durationToSeconds(config.get<string>('JWT_REFRESH_TTL'), 2_592_000);
  }

  signAccessToken(user: IssueableUser): string {
    return this.jwt.sign({ role: user.role, phone: user.phone }, { subject: user.sub });
  }

  /** Throws `JsonWebTokenError` on a bad signature or an expired token. */
  verifyAccessToken(token: string): AuthUser {
    const payload = this.jwt.verify<Record<string, unknown>>(token);

    const sub = payload.sub;
    const role = payload.role;
    const phone = payload.phone;

    if (typeof sub !== 'string' || !sub) throw new Error('token has no subject');
    if (typeof role !== 'string' || !isRole(role)) throw new Error('token has no valid role');
    if (typeof phone !== 'string' || !phone) throw new Error('token has no phone');

    return { sub, role, phone };
  }

  /** Mints a new access token and a fresh refresh token row. */
  async issueTokens(user: IssueableUser): Promise<TokenPair> {
    const refreshToken = randomBytes(32).toString('base64url');

    await this.prisma.refreshToken.create({
      data: {
        userId: user.sub,
        tokenHash: this.hashToken(refreshToken),
        expiresAt: new Date(Date.now() + this.refreshTtlSeconds * 1_000),
      },
    });

    return {
      accessToken: this.signAccessToken(user),
      refreshToken,
      expiresIn: this.accessTtlSeconds,
    };
  }

  /** SHA-256 hex — the only form a refresh token is ever persisted in. */
  hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }
}

function isRole(value: string): value is Role {
  return value === Role.CLIENT || value === Role.STAFF || value === Role.OWNER || value === Role.SUPER_ADMIN;
}
