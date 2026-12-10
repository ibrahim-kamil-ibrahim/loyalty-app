import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import type { ClientQrResponse } from './dto/coin-engine.responses.js';

/** Distinguishes identity-QR tokens from ordinary access tokens. */
export const CLIENT_QR_PURPOSE = 'client-qr';
export const CLIENT_QR_TTL_SECONDS = 120;

/**
 * EARN accepts a client QR up to this long after it expired, so an earn
 * captured offline can sync later. The token is still server-signed and names
 * the client; only authenticated staff of the business can submit it. The
 * redemption path stays strict (no grace).
 */
export const EARN_QR_GRACE_SECONDS = 24 * 60 * 60;

/**
 * The client identity QR: a JWT signed with its own secret, naming the client
 * and nothing else (no balances, no role). It expires after 2 minutes, so a
 * photographed QR is useless almost immediately.
 *
 * Within its 2-minute life the token may be scanned more than once (identity,
 * not an action) — every EARN it authorizes is still server-computed and
 * audited. After `exp` it is rejected, which is the "cannot be reused" rule.
 */
@Injectable()
export class ClientQrService {
  private readonly secret: string;

  constructor(
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    this.secret =
      config.get<string>('CLIENT_QR_SECRET') ?? config.getOrThrow<string>('JWT_ACCESS_SECRET');
  }

  issue(user: AuthUser): ClientQrResponse {
    const token = this.jwt.sign(
      { purpose: CLIENT_QR_PURPOSE },
      { subject: user.sub, secret: this.secret, expiresIn: CLIENT_QR_TTL_SECONDS, algorithm: 'HS256' },
    );

    return {
      token,
      expiresIn: CLIENT_QR_TTL_SECONDS,
      expiresAt: new Date(Date.now() + CLIENT_QR_TTL_SECONDS * 1_000).toISOString(),
    };
  }

  /** Returns the client id, or throws 401 for expired/invalid/forged tokens. */
  verify(token: string, options: { graceSeconds?: number } = {}): { clientId: string } {
    const graceSeconds = options.graceSeconds ?? 0;
    let payload: Record<string, unknown>;

    try {
      payload = this.jwt.verify<Record<string, unknown>>(token, {
        secret: this.secret,
        algorithms: ['HS256'],
        // With a grace window we check `exp + grace` ourselves below.
        ignoreExpiration: graceSeconds > 0,
      });
    } catch (error) {
      const expired = error instanceof Error && error.name === 'TokenExpiredError';
      throw expired
        ? apiError(401, 'CLIENT_TOKEN_EXPIRED', 'Client QR code has expired. Ask the client to refresh it.')
        : apiError(401, 'CLIENT_TOKEN_INVALID', 'Client QR code is invalid.');
    }

    if (
      graceSeconds > 0 &&
      typeof payload.exp === 'number' &&
      Date.now() > (payload.exp + graceSeconds) * 1000
    ) {
      throw apiError(401, 'CLIENT_TOKEN_EXPIRED', 'Client QR code has expired. Ask the client to refresh it.');
    }

    if (payload.purpose !== CLIENT_QR_PURPOSE || typeof payload.sub !== 'string' || !payload.sub) {
      throw apiError(401, 'CLIENT_TOKEN_INVALID', 'Client QR code is invalid.');
    }

    return { clientId: payload.sub };
  }
}
