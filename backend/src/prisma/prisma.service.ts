import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * Single Prisma client for the process.
 *
 * Prisma 7 has no Rust query engine: the pg driver adapter is required.
 * The generated client lives in src/generated/prisma (see prisma/schema.prisma)
 * and is git-ignored — run `npm run prisma:generate` after cloning.
 *
 * Connections are opened lazily on the first query so the API can boot while
 * Docker is still starting.
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleDestroy
{
  constructor(config: ConfigService) {
    const connectionString = config.getOrThrow<string>('DATABASE_URL');
    super({ adapter: new PrismaPg({ connectionString }) });
  }

  /** Cheap database round-trip for health/readiness checks. */
  async ping(): Promise<void> {
    await this.$queryRaw`SELECT 1`;
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
