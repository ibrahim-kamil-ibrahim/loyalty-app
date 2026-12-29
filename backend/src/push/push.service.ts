import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { SmsService } from '../sms/sms.service.js';
import { PUSH_PROVIDER, type PushProvider } from './push.provider.js';

export type PushPayload = {
  title: string;
  body: string;
  data?: Record<string, string>;
  /**
   * Optional SMS mirror override. Omit for the default `"{title}: {body}"`
   * mirror; pass an exact string for a dedicated template; pass `false` to
   * suppress the SMS mirror entirely (push + in-app notifications still run).
   */
  sms?: string | false;
};

/**
 * Delivery helper used by the coin engine, campaigns, the expiry job and the
 * admin broadcast. It **never throws**: a push failure must not affect the
 * business action that triggered it (same rule as the audit writer).
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PUSH_PROVIDER) private readonly provider: PushProvider,
    private readonly sms: SmsService,
  ) {}

  async notifyUser(userId: string, payload: PushPayload): Promise<void> {
    await this.notifyUsers([userId], payload);
  }

  async notifyUsers(userIds: string[], payload: PushPayload): Promise<void> {
    if (userIds.length === 0) return;

    // Mirror the event over SMS independently of push: a user without a
    // registered device still gets the text. Fire and forget; SmsService never
    // throws and skips itself when unconfigured. Events that already send a
    // direct SMS pass `sms: false` so each user gets at most one SMS.
    if (payload.sms !== false) {
      void this.sms.notifyUsers(
        userIds,
        typeof payload.sms === 'string'
          ? { text: payload.sms }
          : { title: payload.title, body: payload.body },
      );
    }

    try {
      const devices = await this.prisma.deviceToken.findMany({
        where: { userId: { in: userIds } },
        select: { token: true },
      });
      if (devices.length === 0) return;

      const result = await this.provider.send(
        devices.map((device) => ({ token: device.token, ...payload })),
      );

      if (result.invalidTokens.length > 0) {
        await this.prisma.deviceToken.deleteMany({
          where: { token: { in: result.invalidTokens } },
        });
      }
    } catch (error) {
      this.logger.warn(
        `push delivery failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** Devices are per user; the unique token is re-pointed on account switch. */
  async registerDevice(
    userId: string,
    input: { token: string; platform: string },
  ): Promise<void> {
    await this.prisma.deviceToken.upsert({
      where: { token: input.token },
      create: { userId, token: input.token, platform: input.platform },
      update: { userId, platform: input.platform },
    });
  }

  async unregisterDevice(userId: string, token: string): Promise<void> {
    await this.prisma.deviceToken.deleteMany({ where: { token, userId } });
  }
}
